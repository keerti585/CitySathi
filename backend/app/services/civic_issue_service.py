import logging
import math
import os
import re
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

from bson import ObjectId
from bson.errors import InvalidId
from pymongo import ASCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

from app.db.mongodb import database
from app.services.complaint_assignment_service import (
    complaint_coordinates,
    normalize_category,
)
from app.services.complaint_event_notification_service import (
    notify_administrators_of_duplicate_reports,
)

logger = logging.getLogger(__name__)

civic_issues_collection = database["civic_issues"]
civic_issue_reports_collection = database["civic_issue_reports"]
civic_issue_locks_collection = database["civic_issue_locks"]
counters_collection = database["counters"]
complaints_collection = database["complaints"]

_indexes_ready = False
_indexes_lock = threading.Lock()
_LOCK_LEASE_SECONDS = 60
_LOCK_WAIT_SECONDS = 15
_CLOSED_STATUSES = {"resolved", "completed", "closed"}
_PRIORITY_RANK = {"low": 1, "medium": 2, "high": 3, "critical": 4}


def _ensure_indexes():
    global _indexes_ready
    if _indexes_ready:
        return
    with _indexes_lock:
        if _indexes_ready:
            return
        civic_issues_collection.create_index(
            [("issue_code", ASCENDING)],
            unique=True,
            name="civic_issues_issue_code_unique",
        )
        civic_issues_collection.create_index(
            [
                ("department_key", ASCENDING),
                ("region_key", ASCENDING),
                ("category_key", ASCENDING),
            ],
            name="civic_issues_matching_scope",
        )
        civic_issue_reports_collection.create_index(
            [("complaint_object_id", ASCENDING)],
            unique=True,
            name="civic_issue_report_complaint_unique",
        )
        civic_issue_reports_collection.create_index(
            [("civic_issue_id", ASCENDING), ("created_at", ASCENDING)],
            name="civic_issue_reports_issue_created",
        )
        _indexes_ready = True


def _key(value):
    if value is None:
        return None
    if isinstance(value, dict):
        value = value.get("id") or value.get("department_id") or value.get(
            "region_id"
        ) or value.get("name")
    if value is None:
        return None
    return str(value).strip() or None


def _department(complaint):
    value = (
        complaint.get("department_id")
        or complaint.get("assigned_department_id")
        or complaint.get("assigned_department")
        or complaint.get("department")
        or complaint.get("department_name")
    )
    return _key(value), (
        complaint.get("department_name")
        or complaint.get("assigned_department_name")
        or complaint.get("assigned_department")
        or complaint.get("department")
        or ""
    )


def _region(complaint):
    value = (
        complaint.get("region_id")
        or complaint.get("assigned_region_id")
        or complaint.get("region")
        or complaint.get("assigned_region")
        or complaint.get("region_name")
    )
    return _key(value), (
        complaint.get("region_name")
        or complaint.get("assigned_region")
        or complaint.get("region")
        or ""
    )


def _category_key(complaint):
    value = (
        complaint.get("category")
        or complaint.get("issue_type")
        or complaint.get("issueType")
        or complaint.get("type")
    )
    if not isinstance(value, str) or not value.strip():
        return None
    return normalize_category(value) or _normalize_label(value)


def _normalize_label(value):
    return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9 ]", " ", value.casefold())).strip()


def _issue_fingerprint(complaint):
    value = complaint.get("detected_issue")
    if not isinstance(value, str) or not value.strip():
        return None
    return _normalize_label(value)


def _address_key(complaint):
    location = complaint.get("location")
    if isinstance(location, dict):
        address = (
            location.get("address")
            or location.get("formatted_address")
            or location.get("name")
        )
    else:
        address = location or complaint.get("address")
    if not isinstance(address, str) or not address.strip():
        return None
    normalized = _normalize_label(address)
    return normalized or None


def _coordinates(complaint):
    latitude, longitude = complaint_coordinates(complaint)
    if (
        isinstance(latitude, bool)
        or isinstance(longitude, bool)
        or not isinstance(latitude, (int, float))
        or not isinstance(longitude, (int, float))
        or not math.isfinite(latitude)
        or not math.isfinite(longitude)
        or not -90 <= latitude <= 90
        or not -180 <= longitude <= 180
    ):
        return None
    return float(latitude), float(longitude)


def _distance_meters(first, second):
    first_lat, first_lon = map(math.radians, first)
    second_lat, second_lon = map(math.radians, second)
    latitude_delta = second_lat - first_lat
    longitude_delta = second_lon - first_lon
    haversine = (
        math.sin(latitude_delta / 2) ** 2
        + math.cos(first_lat)
        * math.cos(second_lat)
        * math.sin(longitude_delta / 2) ** 2
    )
    return 6_371_000 * 2 * math.atan2(
        math.sqrt(haversine),
        math.sqrt(max(0.0, 1 - haversine)),
    )


def proximity_radius_meters():
    raw_value = os.getenv("CIVIC_ISSUE_PROXIMITY_METERS", "50")
    try:
        radius = float(raw_value)
    except (TypeError, ValueError) as exc:
        raise ValueError(
            "CIVIC_ISSUE_PROXIMITY_METERS must be a number from 1 to 5000."
        ) from exc
    if not math.isfinite(radius) or not 1 <= radius <= 5000:
        raise ValueError(
            "CIVIC_ISSUE_PROXIMITY_METERS must be a number from 1 to 5000."
        )
    return radius


def _complaint_status(complaint):
    return str(complaint.get("status") or "Assigned").strip() or "Assigned"


def _is_open(status):
    return str(status or "").strip().casefold() not in _CLOSED_STATUSES


def _issue_scope_key(issue):
    if issue.get("department_key") and issue.get("region_key"):
        return (
            f"{issue['department_key']}:{issue['region_key']}:"
            f"{issue.get('category_key')}"
        )
    return f"issue:{issue['_id']}"


def _counter_code():
    try:
        counter = counters_collection.find_one_and_update(
            {"_id": "civic_issue_code"},
            {"$inc": {"sequence": 1}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        counter = counters_collection.find_one_and_update(
            {"_id": "civic_issue_code"},
            {"$inc": {"sequence": 1}},
            return_document=ReturnDocument.AFTER,
        )
    if counter is None:
        raise RuntimeError("Unable to allocate a civic issue code.")
    return f"ISS{counter['sequence']:06d}"


@contextmanager
def _serialized_scope(scope_key):
    token = uuid.uuid4().hex
    lock_id = f"scope:{scope_key}"
    epoch = datetime(1970, 1, 1, tzinfo=timezone.utc)
    try:
        civic_issue_locks_collection.update_one(
            {"_id": lock_id},
            {"$setOnInsert": {"lease_until": epoch}},
            upsert=True,
        )
    except DuplicateKeyError:
        pass
    deadline = time.monotonic() + _LOCK_WAIT_SECONDS
    while True:
        now = datetime.now(timezone.utc)
        result = civic_issue_locks_collection.update_one(
            {"_id": lock_id, "lease_until": {"$lte": now}},
            {
                "$set": {
                    "lease_token": token,
                    "lease_until": now
                    + timedelta(seconds=_LOCK_LEASE_SECONDS),
                }
            },
        )
        if result.matched_count == 1:
            break
        if time.monotonic() >= deadline:
            raise TimeoutError("Timed out waiting to group nearby civic reports.")
        time.sleep(0.025)
    try:
        yield
    finally:
        civic_issue_locks_collection.update_one(
            {"_id": lock_id, "lease_token": token},
            {
                "$set": {"lease_until": datetime.now(timezone.utc)},
                "$unset": {"lease_token": ""},
            },
        )


def _report_link(complaint_id):
    return civic_issue_reports_collection.find_one(
        {"complaint_object_id": complaint_id}
    )


def _find_complaint_by_reference(reference):
    if reference is None or reference == "":
        return None
    if isinstance(reference, ObjectId):
        return complaints_collection.find_one({"_id": reference})

    value = str(reference).strip()
    if not value:
        return None
    if ObjectId.is_valid(value):
        complaint = complaints_collection.find_one({"_id": ObjectId(value)})
        if complaint is not None:
            return complaint
    return complaints_collection.find_one(
        {
            "$or": [
                {"complaint_code": value},
                {"complaint_id": value},
                {"id": value},
            ]
        }
    )


def resolve_duplicate_root(complaint):
    current = complaint
    visited = {str(current["_id"])}
    while True:
        parent_ref = current.get("duplicate_of")
        if parent_ref is None or parent_ref == "":
            return current
        parent = _find_complaint_by_reference(parent_ref)
        if parent is None:
            return current
        parent_id = str(parent["_id"])
        if parent_id in visited:
            logger.error(
                "Cycle found in complaint duplicate_of chain for %s.",
                complaint["_id"],
            )
            return current
        visited.add(parent_id)
        current = parent


def canonical_civic_issue_report(reports):
    if not reports:
        return None
    roots = [
        report
        for report in reports
        if report.get("duplicate_of") is None or report.get("duplicate_of") == ""
    ]
    return (roots or reports)[0]


def _update_report_count(civic_issue_id):
    count = civic_issue_reports_collection.count_documents(
        {"civic_issue_id": civic_issue_id}
    )
    civic_issues_collection.update_one(
        {"_id": civic_issue_id},
        {"$set": {"report_count": count, "updated_at": datetime.now(timezone.utc)}},
    )
    complaints_collection.update_many(
        {"civic_issue_id": civic_issue_id},
        {"$set": {"civic_issue_report_count": count}},
    )
    return count


def _notify_admin_of_duplicate_link(issue, complaint, report_link):
    report_count = int(issue.get("report_count") or 0)
    if report_count < 2:
        return
    try:
        notify_administrators_of_duplicate_reports(
            civic_issue_id=issue["_id"],
            civic_issue_code=issue["issue_code"],
            master_complaint_code=(
                complaint.get("complaint_code")
                or complaint.get("complaint_id")
                or str(complaint["_id"])
            ),
            issue_type=issue.get("category") or "Complaint",
            location=issue.get("location"),
            report_count=report_count,
            new_report_code=(
                complaint.get("complaint_code")
                or complaint.get("complaint_id")
                or str(complaint["_id"])
            ),
            created_at=(
                report_link.get("created_at")
                if report_link is not None
                else issue.get("updated_at")
            ),
        )
    except PyMongoError:
        logger.exception(
            "Duplicate reports were linked, but Administrator notifications "
            "could not be saved."
        )


def _create_issue(complaint, department_key, department_name, region_key, region_name, category_key):
    location = complaint.get("location") or {}
    if not isinstance(location, dict):
        location = {"address": location}
    coordinates = _coordinates(complaint)
    officer_id = (
        complaint.get("assigned_officer_id")
        or complaint.get("assignedOfficerId")
        or complaint.get("assigned_to")
        or complaint.get("assignedToId")
    )
    officer_mongo_id = complaint.get("assigned_officer_mongo_id")
    if officer_id is None and officer_mongo_id is not None:
        officer_id = str(officer_mongo_id)
    created_at = complaint.get("created_at")
    if not isinstance(created_at, datetime):
        created_at = datetime.now(timezone.utc)
    issue = {
        "_id": ObjectId(),
        "issue_code": _counter_code(),
        "category": complaint.get("category")
        or complaint.get("issue_type")
        or complaint.get("issueType")
        or "Complaint",
        "category_key": category_key,
        "detected_issue": complaint.get("detected_issue"),
        "issue_fingerprint": _issue_fingerprint(complaint),
        "department_key": department_key,
        "department_id": _key(
            complaint.get("department_id")
            or complaint.get("assigned_department_id")
        ),
        "department_name": str(department_name or ""),
        "region_key": region_key,
        "region_id": _key(complaint.get("region_id")),
        "region_name": str(region_name or ""),
        "assigned_officer_id": officer_id,
        "assigned_officer_id_key": _key(officer_id),
        "assigned_officer_mongo_id": officer_mongo_id,
        "assigned_officer_mongo_id_key": _key(officer_mongo_id),
        "assigned_officer_name": (
            complaint.get("assigned_officer_name")
            or complaint.get("assignedOfficer")
            or ""
        ),
        "assignment_status": complaint.get("assignment_status"),
        "assignment_reason": complaint.get("assignment_reason"),
        "assigned_at": complaint.get("assigned_at"),
        "assignment_updated_at": complaint.get("assignment_updated_at"),
        "location": {
            "address": (
                location.get("address")
                or location.get("formatted_address")
                or location.get("name")
                or ""
            ),
            "assignment_status": complaint.get("assignment_status")
            or ("assigned" if officer_id else "pending_assignment"),
            "assignment_reason": complaint.get("assignment_reason"),
            "assigned_at": complaint.get("assigned_at"),
            "assignment_updated_at": complaint.get("assignment_updated_at"),
            "latitude": coordinates[0] if coordinates else None,
            "longitude": coordinates[1] if coordinates else None,
        },
        "status": _complaint_status(complaint),
        "priority": complaint.get("priority") or complaint.get("severity") or "Medium",
        "report_count": 0,
        "created_at": created_at,
        "updated_at": datetime.now(timezone.utc),
    }
    civic_issues_collection.insert_one(issue)
    return issue


def _choose_matching_issue(complaint, department_key, region_key, category_key):
    coordinates = _coordinates(complaint)
    address_key = _address_key(complaint)
    incoming_fingerprint = _issue_fingerprint(complaint)
    if (
        coordinates is None
        or address_key is None
        or incoming_fingerprint is None
        or department_key is None
        or region_key is None
    ):
        return None
    max_distance = proximity_radius_meters()
    candidates = civic_issues_collection.find(
        {
            "department_key": department_key,
            "region_key": region_key,
            "category_key": category_key,
            "report_count": {"$gt": 0},
            "status": {"$nin": ["Resolved", "resolved", "Completed", "completed"]},
        }
    )
    matching = []
    for candidate in candidates:
        if not _is_open(candidate.get("status")):
            continue
        current_fingerprint = candidate.get("issue_fingerprint")
        if current_fingerprint != incoming_fingerprint:
            continue
        candidate_address_key = _address_key(
            {"location": candidate.get("location")}
        )
        if candidate_address_key != address_key:
            continue
        location = candidate.get("location") or {}
        candidate_coordinates = _coordinates({"location": location})
        if candidate_coordinates is None:
            continue
        distance = _distance_meters(coordinates, candidate_coordinates)
        if distance <= max_distance:
            matching.append((distance, candidate))
    return min(matching, key=lambda match: match[0])[1] if matching else None


def _synchronize_report(complaint, issue):
    issue_status = _complaint_status(issue)
    complaint_status = _complaint_status(complaint)
    assigned_officer_id = (
        issue.get("assigned_officer_id")
        or complaint.get("assigned_officer_id")
    )
    assigned_officer_mongo_id = (
        issue.get("assigned_officer_mongo_id")
        or complaint.get("assigned_officer_mongo_id")
    )
    assigned_officer_name = (
        issue.get("assigned_officer_name")
        or complaint.get("assigned_officer_name")
        or ""
    )
    assignment_status = issue.get("assignment_status") or (
        "assigned"
        if assigned_officer_id or assigned_officer_mongo_id
        else complaint.get("assignment_status")
    )
    update = {
        "civic_issue_id": issue["_id"],
        "civic_issue_code": issue["issue_code"],
        "assigned_officer_id": assigned_officer_id,
        "assigned_officer_mongo_id": assigned_officer_mongo_id,
        "assigned_officer_name": assigned_officer_name,
        "assignment_status": assignment_status,
        "assignment_reason": issue.get("assignment_reason")
        or complaint.get("assignment_reason"),
        "assigned_at": issue.get("assigned_at") or complaint.get("assigned_at"),
        "assignment_updated_at": issue.get("assignment_updated_at")
        or complaint.get("assignment_updated_at"),
        "department_id": issue.get("department_id")
        or complaint.get("department_id"),
        "department_name": issue.get("department_name")
        or complaint.get("department_name"),
        "region_id": issue.get("region_id") or complaint.get("region_id"),
        "region_name": issue.get("region_name") or complaint.get("region_name"),
        "updated_at": datetime.now(timezone.utc),
    }
    update_doc = {"$set": update}
    if complaint_status.casefold() != issue_status.casefold():
        update["status"] = issue_status
        update_doc["$push"] = {
            "status_history": {
                "status": issue_status,
                "remarks": "Synchronized with the existing civic issue.",
                "actor_role": "system",
                "created_at": datetime.now(timezone.utc),
            }
        }
    if (
        complaint.get("assigned_officer_id") != assigned_officer_id
        or complaint.get("department_id") != update["department_id"]
        or complaint.get("region_id") != update["region_id"]
    ):
        update_doc.setdefault("$push", {})["assignment_history"] = {
            "department_id": update["department_id"],
            "department_name": update["department_name"],
            "region_id": update["region_id"],
            "region_name": update["region_name"],
            "officer_id": assigned_officer_id,
            "officer_name": assigned_officer_name,
            "assigned_officer_mongo_id": assigned_officer_mongo_id,
            "assigned_at": update["assigned_at"]
            or datetime.now(timezone.utc),
            "actor_role": "system",
            "previous_assignment": {
                "department_id": complaint.get("assigned_department_id"),
                "department_name": complaint.get("assigned_department_name"),
                "officer_id": complaint.get("assigned_officer_id"),
                "officer_name": complaint.get("assigned_officer_name"),
            },
        }
    complaints_collection.update_one({"_id": complaint["_id"]}, update_doc)


def ensure_civic_issue(complaint_id):
    _ensure_indexes()
    if not isinstance(complaint_id, ObjectId):
        try:
            complaint_id = ObjectId(str(complaint_id))
        except (InvalidId, TypeError) as exc:
            raise ValueError("Complaint ID is invalid.") from exc

    complaint = complaints_collection.find_one({"_id": complaint_id})
    if complaint is None:
        return None

    existing_link = _report_link(complaint_id)
    if existing_link is not None:
        issue = civic_issues_collection.find_one(
            {"_id": existing_link["civic_issue_id"]}
        )
        if issue is not None:
            with _serialized_scope(_issue_scope_key(issue)):
                complaint = complaints_collection.find_one({"_id": complaint_id})
                current_link = _report_link(complaint_id)
                current_issue = (
                    civic_issues_collection.find_one(
                        {"_id": current_link["civic_issue_id"]}
                    )
                    if current_link
                    else None
                )
                if complaint is not None and current_issue is not None:
                    _synchronize_report(complaint, current_issue)
                    _update_report_count(current_issue["_id"])
                    updated_issue = civic_issues_collection.find_one(
                        {"_id": current_issue["_id"]}
                    )
                    _notify_admin_of_duplicate_link(
                        updated_issue or current_issue,
                        complaint,
                        current_link,
                    )
                    return updated_issue

    department_key, department_name = _department(complaint)
    region_key, region_name = _region(complaint)
    category_key = _category_key(complaint) or f"uncategorized:{complaint_id}"
    officer_id = (
        complaint.get("assigned_officer_id")
        or complaint.get("assignedOfficerId")
        or complaint.get("assigned_to")
        or complaint.get("assignedToId")
        or complaint.get("assigned_officer_mongo_id")
    )
    if officer_id is None:
        return None

    duplicate_root = resolve_duplicate_root(complaint)
    duplicate_issue = None
    if duplicate_root["_id"] != complaint_id:
        parent_link = _report_link(duplicate_root["_id"])
        if parent_link is None and (
            duplicate_root.get("assigned_officer_id")
            or duplicate_root.get("assigned_officer_mongo_id")
        ):
            duplicate_issue = ensure_civic_issue(duplicate_root["_id"])
        elif parent_link is not None:
            duplicate_issue = civic_issues_collection.find_one(
                {"_id": parent_link["civic_issue_id"]}
            )

    if duplicate_issue is not None:
        scope_key = _issue_scope_key(duplicate_issue)
    elif department_key is None or region_key is None or _coordinates(complaint) is None:
        scope_key = f"singleton:{complaint_id}"
    else:
        scope_key = f"{department_key}:{region_key}:{category_key}"

    with _serialized_scope(scope_key):
        complaint = complaints_collection.find_one({"_id": complaint_id})
        if complaint is None:
            return None
        existing_link = _report_link(complaint_id)
        if existing_link is not None:
            issue = civic_issues_collection.find_one(
                {"_id": existing_link["civic_issue_id"]}
            )
            if issue is not None:
                _synchronize_report(complaint, issue)
                _update_report_count(issue["_id"])
                updated_issue = civic_issues_collection.find_one(
                    {"_id": issue["_id"]}
                )
                _notify_admin_of_duplicate_link(
                    updated_issue or issue,
                    complaint,
                    existing_link,
                )
                return updated_issue

        match = (
            duplicate_issue
            if duplicate_issue is not None and _is_open(duplicate_issue.get("status"))
            else _choose_matching_issue(
                complaint,
                department_key,
                region_key,
                category_key,
            )
        )
        issue = match or _create_issue(
            complaint,
            department_key,
            department_name,
            region_key,
            region_name,
            category_key,
        )
        link = {
            "civic_issue_id": issue["_id"],
            "complaint_object_id": complaint_id,
            "complaint_code": complaint.get("complaint_code")
            or complaint.get("complaint_id"),
            "created_at": complaint.get("created_at")
            if isinstance(complaint.get("created_at"), datetime)
            else datetime.now(timezone.utc),
        }
        try:
            civic_issue_reports_collection.insert_one(link)
            link_created = True
        except DuplicateKeyError:
            link_created = False
            existing_link = _report_link(complaint_id)
            if existing_link is None:
                raise
            issue = civic_issues_collection.find_one(
                {"_id": existing_link["civic_issue_id"]}
            )
            if issue is None:
                raise

        if match is not None:
            incoming_priority = str(
                complaint.get("priority") or complaint.get("severity") or "Medium"
            ).casefold()
            issue_priority = str(issue.get("priority") or "Medium").casefold()
            if _PRIORITY_RANK.get(incoming_priority, 0) > _PRIORITY_RANK.get(
                issue_priority, 0
            ):
                civic_issues_collection.update_one(
                    {"_id": issue["_id"]},
                    {"$set": {"priority": complaint.get("priority") or complaint.get("severity")}},
                )
                issue["priority"] = complaint.get("priority") or complaint.get("severity")
        _synchronize_report(complaint, issue)
        _update_report_count(issue["_id"])
        updated_issue = civic_issues_collection.find_one({"_id": issue["_id"]})
        if updated_issue is not None and (match is not None or not link_created):
            _notify_admin_of_duplicate_link(updated_issue, complaint, link)
        return updated_issue


def get_civic_issue(issue_code):
    _ensure_indexes()
    query = {"issue_code": issue_code}
    if ObjectId.is_valid(str(issue_code)):
        query = {"$or": [{"issue_code": issue_code}, {"_id": ObjectId(str(issue_code))}]}
    return civic_issues_collection.find_one(query)


def get_civic_issue_reports(issue_id):
    _ensure_indexes()
    links = list(
        civic_issue_reports_collection.find(
            {"civic_issue_id": issue_id}
        ).sort("created_at", ASCENDING)
    )
    complaint_ids = [link["complaint_object_id"] for link in links]
    reports = {
        report["_id"]: report
        for report in complaints_collection.find(
            {"_id": {"$in": complaint_ids}}
        )
    }
    return [reports[complaint_id] for complaint_id in complaint_ids if complaint_id in reports]


def sync_civic_issue_assignment(
    issue_id,
    *,
    assignment_fields,
    complaint_fields,
    assignment_event,
    additional_report_ids=None,
):
    issue = civic_issues_collection.find_one({"_id": issue_id})
    if issue is None:
        raise ValueError("Civic issue not found.")

    with _serialized_scope(_issue_scope_key(issue)):
        reports = get_civic_issue_reports(issue_id)
        report_ids = {report["_id"] for report in reports}
        report_ids.update(additional_report_ids or [])
        if not report_ids:
            raise ValueError(
                "A civic issue assignment requires at least one linked complaint."
            )

        with database.client.start_session() as session:
            with session.start_transaction():
                issue_result = civic_issues_collection.update_one(
                    {"_id": issue_id},
                    {"$set": assignment_fields},
                    session=session,
                )
                if issue_result.matched_count != 1:
                    raise ValueError("Civic issue not found.")
                complaints_result = complaints_collection.update_many(
                    {"_id": {"$in": list(report_ids)}},
                    {
                        "$set": complaint_fields,
                        "$push": {"assignment_history": assignment_event},
                    },
                    session=session,
                )
                if complaints_result.matched_count != len(report_ids):
                    raise RuntimeError(
                        "Not all linked complaints could be assigned to the civic issue."
                    )
    return civic_issues_collection.find_one({"_id": issue_id})


def _rollback_report_statuses(reports, update_fields, status_history_event):
    history_match = {
        "status": status_history_event["status"],
        "remarks": status_history_event["remarks"],
        "actor_role": status_history_event["actor_role"],
        "actor_id": status_history_event["actor_id"],
        "created_at": status_history_event["created_at"],
    }
    for report in reports:
        set_fields = {
            "updated_at": report.get("updated_at"),
            "status": report.get("status"),
        }
        unset_fields = {}
        for field in update_fields:
            if field in {"status", "updated_at"}:
                continue
            if field in report:
                set_fields[field] = report[field]
            else:
                unset_fields[field] = ""
        rollback = {
            "$set": set_fields,
            "$pull": {"status_history": history_match},
        }
        if unset_fields:
            rollback["$unset"] = unset_fields
        try:
            complaints_collection.update_one(
                {
                    "_id": report["_id"],
                    "status": update_fields["status"],
                    "updated_at": update_fields["updated_at"],
                },
                rollback,
            )
        except PyMongoError:
            logger.exception(
                "Unable to roll back a partially applied civic issue status update."
            )


def update_civic_issue_status(
    issue,
    *,
    ownership_filter,
    assigned_status,
    allowed_current_statuses,
    update_fields,
    status_history_event,
):
    with _serialized_scope(_issue_scope_key(issue)):
        current_issue = civic_issues_collection.find_one({"_id": issue["_id"]})
        if current_issue is None:
            return None, []
        linked_reports = get_civic_issue_reports(issue["_id"])
        if not linked_reports:
            return None, []
        report_ids = [report["_id"] for report in linked_reports]
        update_filter = {
            "$and": [
                {"_id": {"$in": report_ids}},
                ownership_filter,
                {"assignment_status": assigned_status},
                {"status": {"$in": allowed_current_statuses}},
            ]
        }
        eligible_reports = list(complaints_collection.find(update_filter))
        if len(eligible_reports) != len(report_ids):
            return None, eligible_reports
        try:
            result = complaints_collection.update_many(
                update_filter,
                {
                    "$set": update_fields,
                    "$push": {"status_history": status_history_event},
                },
            )
        except PyMongoError:
            _rollback_report_statuses(
                eligible_reports,
                update_fields,
                status_history_event,
            )
            raise
        if result.matched_count != len(report_ids):
            _rollback_report_statuses(
                eligible_reports,
                update_fields,
                status_history_event,
            )
            return None, eligible_reports

        issue_update = {
            "status": update_fields["status"],
            "updated_at": update_fields["updated_at"],
            "status_remarks": update_fields.get("status_remarks"),
        }
        for field in (
            "work_started_at",
            "resolution_remarks",
            "resolution_image_id",
            "resolution_date",
        ):
            if field in update_fields:
                issue_update[field] = update_fields[field]
        if update_fields["status"].casefold() in _CLOSED_STATUSES:
            issue_update["closed_at"] = update_fields["updated_at"]
        else:
            issue_update["closed_at"] = None
        try:
            issue_result = civic_issues_collection.update_one(
                {"_id": issue["_id"]},
                {
                    "$set": issue_update,
                    "$push": {"status_history": status_history_event},
                },
            )
            if issue_result.matched_count != 1:
                _rollback_report_statuses(
                    eligible_reports,
                    update_fields,
                    status_history_event,
                )
                return None, eligible_reports
        except PyMongoError:
            _rollback_report_statuses(
                eligible_reports,
                update_fields,
                status_history_event,
            )
            raise
        return current_issue, eligible_reports


def get_civic_issue_for_complaint(complaint_id):
    _ensure_indexes()
    if not isinstance(complaint_id, ObjectId):
        try:
            complaint_id = ObjectId(str(complaint_id))
        except (InvalidId, TypeError):
            return None
    link = _report_link(complaint_id)
    if link is None:
        return None
    return civic_issues_collection.find_one({"_id": link["civic_issue_id"]})


def list_civic_issues_for_complaints(complaints):
    issues_by_id = {}
    for complaint in complaints:
        link = _report_link(complaint["_id"])
        issue = (
            civic_issues_collection.find_one(
                {"_id": link["civic_issue_id"]}
            )
            if link is not None
            else ensure_civic_issue(complaint["_id"])
        )
        if issue is not None:
            issues_by_id[issue["_id"]] = issue
    result = []
    for issue in issues_by_id.values():
        reports = get_civic_issue_reports(issue["_id"])
        if not reports:
            continue
        if issue.get("report_count") != len(reports):
            _update_report_count(issue["_id"])
        issue["report_count"] = len(reports)
        result.append((issue, reports))
    return sorted(
        result,
        key=lambda item: item[0].get("updated_at") or datetime.min.replace(tzinfo=timezone.utc),
        reverse=True,
    )

