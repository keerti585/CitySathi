import base64
import binascii
import logging
import os
import re
import threading
from collections import Counter, defaultdict
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from math import cos, floor, isfinite, radians, sin, sqrt

from bson import Binary, ObjectId
from pymongo import ASCENDING, DESCENDING
from pymongo.errors import DuplicateKeyError, OperationFailure

from app.db.mongodb import database

logger = logging.getLogger(__name__)

complaints_collection = database["complaints"]
departments_collection = database["departments"]
officers_collection = database["officers"]
regions_collection = database["regions"]
counters_collection = database["counters"]

HOTSPOT_CELL_SIZE = 0.01
MAX_IMAGE_BYTES = 5 * 1024 * 1024
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
SUPPORTED_AI_CATEGORIES = {"pothole", "garbage", "streetlight", "water_issue"}
TERMINAL_COMPLAINT_STATUSES = {
    "resolved",
    "completed",
    "closed",
    "cancelled",
    "canceled",
}
OPEN_COMPLAINT_STATUS_FILTER = {
    "$not": re.compile(
        r"^(resolved|completed|closed|cancelled|canceled)$",
        re.IGNORECASE,
    )
}
try:
    DUPLICATE_COMPLAINT_DISTANCE_METERS = float(
        os.getenv("DUPLICATE_COMPLAINT_DISTANCE_METERS", "50")
    )
except ValueError:
    DUPLICATE_COMPLAINT_DISTANCE_METERS = 0
    logger.error("DUPLICATE_COMPLAINT_DISTANCE_METERS must be a number.")
_indexes_ready = False
_indexes_lock = threading.Lock()


class InvalidComplaintIdError(ValueError):
    pass


class ComplaintNotFoundError(LookupError):
    pass


class InvalidComplaintFilterError(ValueError):
    pass


class InvalidComplaintAssignmentError(ValueError):
    pass


class InvalidComplaintStatusError(ValueError):
    pass


class DuplicateComplaintError(ValueError):
    pass


class OfficerComplaintAccessError(PermissionError):
    pass


def ensure_complaint_indexes():
    global _indexes_ready
    if _indexes_ready:
        return

    with _indexes_lock:
        if _indexes_ready:
            return
        complaints_collection.create_index(
            [("complaint_id", ASCENDING)],
            unique=True,
            name="complaints_id_unique",
            partialFilterExpression={
                "complaint_id": {"$type": "string", "$gt": ""}
            },
        )
        complaints_collection.create_index(
            [("citizen_id", ASCENDING), ("created_at", DESCENDING)],
            name="complaints_citizen_created_at_desc",
        )
        complaints_collection.create_index(
            [("status", ASCENDING), ("created_at", DESCENDING)],
            name="complaints_status_created_at_desc",
        )
        complaints_collection.create_index(
            [("assigned_department_id", ASCENDING)],
            name="complaints_assigned_department_id",
        )
        complaints_collection.create_index(
            [
                ("ai_category", ASCENDING),
                ("status", ASCENDING),
                ("latitude", ASCENDING),
                ("longitude", ASCENDING),
            ],
            name="complaints_duplicate_candidates",
        )
        departments_collection.create_index(
            [("ai_categories", ASCENDING)],
            name="departments_ai_categories",
        )
        regions_collection.create_index(
            [("location_name_keys", ASCENDING)],
            name="regions_location_name_keys",
        )
        officers_collection.create_index(
            [
                ("department_id", ASCENDING),
                ("region_id", ASCENDING),
                ("status", ASCENDING),
                ("is_active", ASCENDING),
            ],
            name="officers_auto_assignment_eligibility",
        )
        for category in SUPPORTED_AI_CATEGORIES:
            lock_id = f"complaint_duplicate_lock:{category}"
            try:
                counters_collection.update_one(
                    {"_id": lock_id},
                    {"$setOnInsert": {"sequence": 0}},
                    upsert=True,
                )
            except DuplicateKeyError:
                if counters_collection.find_one({"_id": lock_id}) is None:
                    raise
        _indexes_ready = True


def _utc_datetime(value):
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
        return _utc_datetime(parsed)
    return None


def _iso_datetime(value):
    normalized = _utc_datetime(value)
    return normalized.isoformat() if normalized else None


def _string(value, fallback=""):
    return value if isinstance(value, str) else fallback


def _complaint_code(document):
    for field in ("complaint_code", "complaint_id", "id"):
        value = document.get(field)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return ""


def _safe_history(history):
    if not isinstance(history, list):
        return []
    sanitized = []
    for event in history:
        if not isinstance(event, dict):
            continue
        sanitized.append(
            {
                key: _iso_datetime(value) if isinstance(value, datetime) else value
                for key, value in event.items()
                if key not in {"password_hash", "setup_code_hash", "token"}
            }
        )
    return sanitized


def _photo_data_uri(document):
    image = document.get("photo")
    content_type = document.get("photo_content_type")
    if not isinstance(image, (bytes, bytearray, Binary)) or content_type not in ALLOWED_IMAGE_TYPES:
        return None
    encoded = base64.b64encode(bytes(image)).decode("ascii")
    return f"data:{content_type};base64,{encoded}"


def _department_id(document):
    for key in ("assigned_department_id", "department_id"):
        value = document.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    for key in ("assigned_department", "department"):
        value = document.get(key)
        if isinstance(value, dict):
            department_id = value.get("department_id") or value.get("id")
            if isinstance(department_id, str) and department_id.strip():
                return department_id.strip()
        elif isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _department_name(document, department_names=None):
    for key in ("assigned_department_name", "department_name"):
        value = document.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    for key in ("assigned_department", "department"):
        value = document.get(key)
        if isinstance(value, dict):
            name = value.get("department_name") or value.get("name")
            if isinstance(name, str) and name.strip():
                return name.strip()

    department_id = _department_id(document)
    if department_id:
        if department_names is not None:
            name = department_names.get(department_id)
        else:
            department = departments_collection.find_one(
                {"department_id": department_id},
                {"_id": 0, "department_name": 1},
            )
            name = department.get("department_name") if department else None
        if isinstance(name, str) and name.strip():
            return name.strip()

    for key in ("assigned_department", "department"):
        value = document.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return department_id


def _department_names_for_documents(documents):
    department_ids = {
        department_id
        for document in documents
        if (department_id := _department_id(document))
    }
    if not department_ids:
        return {}
    return {
        document["department_id"]: document.get("department_name")
        for document in departments_collection.find(
            {"department_id": {"$in": list(department_ids)}},
            {"_id": 0, "department_id": 1, "department_name": 1},
        )
        if isinstance(document.get("department_id"), str)
    }


def serialize_complaint(
    document,
    include_image=False,
    department_names=None,
    session=None,
):
    complaint_id = _string(
        document.get("complaint_id") or document.get("id") or document.get("_id")
    )
    location = document.get("location")
    location_object = location if isinstance(location, dict) else {}
    if isinstance(location, dict):
        location = (
            location.get("address")
            or location.get("name")
            or location.get("formatted_address")
        )
    if not isinstance(location, str):
        location = _string(document.get("locationName") or document.get("address"))

    citizen = document.get("citizen")
    if not isinstance(citizen, dict):
        citizen = {}
    created_at = (
        document.get("created_at")
        or document.get("createdAt")
        or document.get("timestamp")
    )
    category = (
        document.get("category")
        or document.get("issue_type")
        or document.get("issueType")
        or document.get("type")
        or "Uncategorized"
    )
    department_id = _department_id(document)
    department_name = _department_name(document, department_names)
    latitude = document.get("latitude")
    longitude = document.get("longitude")
    if latitude is None:
        latitude = document.get("lat")
    if longitude is None:
        longitude = document.get("lng")
    if latitude is None:
        latitude = location_object.get("latitude", location_object.get("lat"))
    if longitude is None:
        longitude = location_object.get("longitude", location_object.get("lng"))
    result = {
        "id": complaint_id,
        "complaint_id": complaint_id,
        "category": _string(category, "Uncategorized"),
        "type": _string(category, "Uncategorized"),
        "ai_category": _string(document.get("ai_category")) or None,
        "detected_issue": _string(document.get("detected_issue")) or None,
        "confidence": document.get("confidence"),
        "title": _string(document.get("title")),
        "description": _string(document.get("description")),
        "location": location,
        "latitude": latitude,
        "longitude": longitude,
        "region_id": document.get("region_id"),
        "region": document.get("region"),
        "region_name": document.get("region_name"),
        "gps_accuracy": document.get("gps_accuracy", document.get("gpsAccuracy")),
        "location_source": document.get("location_source", document.get("locationSource")),
        "priority": _string(document.get("priority"), "Medium"),
        "status": _string(document.get("status"), "Pending"),
        "created_at": _iso_datetime(created_at),
        "department_id": department_id,
        "department_name": department_name if isinstance(department_name, str) else None,
        "assigned_department_id": department_id,
        "assigned_department_name": department_name if isinstance(department_name, str) else None,
        "assigned_department": department_name if isinstance(department_name, str) else None,
        "assigned_officer_id": document.get("assigned_officer_id"),
        "assigned_officer_name": document.get("assigned_officer_name"),
        "assignment_source": document.get("assignment_source"),
        "auto_assignment_status": document.get("auto_assignment_status"),
        "auto_assignment_reason": document.get("auto_assignment_reason"),
        "auto_assignment_message": document.get("auto_assignment_message"),
        "is_duplicate": document.get("is_duplicate", False),
        "duplicate_of": document.get("duplicate_of"),
        "report_count": document.get("report_count", 1),
        "citizen_name": _string(document.get("citizen_name") or citizen.get("name")),
        "citizen_email": _string(document.get("citizen_email") or citizen.get("email")),
        "assignment_history": _safe_history(document.get("assignment_history")),
        "status_history": _safe_history(document.get("status_history")),
    }
    if include_image:
        result["image_data_uri"] = _photo_data_uri(document)
        result["photo_name"] = _string(document.get("photo_name")) or None
    if document.get("is_duplicate") is True and document.get("duplicate_of"):
        primary = complaints_collection.find_one(
            {"complaint_id": document["duplicate_of"]},
            {"_id": 0, "status": 1},
            session=session,
        )
        result["grouped_status"] = primary.get("status") if primary else None
    return result


def serialize_admin_complaint(document, include_image=False, department_names=None):
    result = serialize_complaint(document, include_image, department_names)
    complaint_code = _complaint_code(document)
    result["id"] = complaint_code
    result["complaint_id"] = complaint_code
    result["complaint_code"] = complaint_code
    return result


def decode_image_data(image_data):
    if image_data is None:
        return None
    if not isinstance(image_data, str):
        raise ValueError("Complaint image must be a data URL.")
    match = re.fullmatch(
        r"data:(image/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})",
        image_data.strip(),
    )
    if not match:
        raise ValueError("Complaint image must be a valid base64 image data URL.")
    content_type = match.group(1).lower()
    if content_type not in ALLOWED_IMAGE_TYPES:
        raise ValueError("Only JPEG, PNG, WebP, or GIF images are supported.")
    try:
        image = base64.b64decode(match.group(2), validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Complaint image data is invalid.") from exc
    if not image or len(image) > MAX_IMAGE_BYTES:
        raise ValueError("Complaint images must be smaller than 5 MB.")
    return content_type, Binary(image)


def _normalized_place_text(value):
    if not isinstance(value, str):
        return ""
    words = re.sub(r"[^\w]+", " ", value.casefold(), flags=re.UNICODE)
    return " ".join(words.split())


def normalize_location_text(value):
    return _normalized_place_text(value)


def _resolve_complaint_region(location, session):
    address = _normalized_place_text(location)
    if not address:
        return None, "location_not_resolved"

    padded_address = f" {address} "
    matches = {}
    inactive_match = False
    for region in regions_collection.find(
        {},
        {"_id": 0, "region_id": 1, "region_name": 1, "location_names": 1, "status": 1},
        session=session,
    ):
        names = [region.get("region_name")]
        names.extend(region.get("location_names") or [])
        matching_lengths = [
            len(normalized_name)
            for name in names
            if (normalized_name := _normalized_place_text(name))
            and f" {normalized_name} " in padded_address
        ]
        if matching_lengths:
            if region.get("status") != "active":
                inactive_match = True
                continue
            matches[region.get("region_id")] = (
                region,
                max(matching_lengths),
            )

    if not matches:
        if inactive_match:
            return None, "region_inactive"
        return None, "region_mapping_missing"
    longest_match = max(length for _, length in matches.values())
    longest_regions = [
        region
        for region, length in matches.values()
        if length == longest_match
    ]
    if len(longest_regions) != 1:
        return None, "region_mapping_ambiguous"

    region = longest_regions[0]
    return region, None


def _resolve_category_department(category, session):
    departments = list(
        departments_collection.find(
            {"ai_categories": category},
            {"_id": 0, "department_id": 1, "department_name": 1, "status": 1},
            session=session,
        )
    )
    if not departments:
        return None, "department_mapping_missing"
    if len(departments) != 1:
        return None, "department_mapping_ambiguous"
    department = departments[0]
    if department.get("status") != "active":
        return None, "department_inactive"
    return department, None


def _assignment_reason_message(reason):
    messages = {
        "ai_detection_unavailable": "AI classification was unavailable or unsupported.",
        "gps_location_required": "Valid GPS coordinates are required for automatic assignment.",
        "location_address_missing": "A reverse-geocoded address is required for automatic assignment.",
        "location_address_mismatch": "The submitted address does not match the GPS location.",
        "location_verification_unavailable": "The GPS address could not be verified; Admin review is required.",
        "duplicate_aggregation_requires_replica_set": "Automatic assignment requires MongoDB transaction support.",
        "duplicate_distance_configuration_invalid": "The duplicate distance threshold is invalid.",
        "department_mapping_missing": "No department is configured for this AI category.",
        "department_mapping_ambiguous": "More than one department is configured for this AI category.",
        "department_inactive": "The configured department is inactive.",
        "location_not_resolved": "The complaint location could not be resolved.",
        "region_mapping_missing": "No active region mapping matches the resolved address.",
        "region_mapping_ambiguous": "The resolved address matches multiple regions.",
        "region_inactive": "The matched region is inactive.",
        "no_eligible_officer": "No active, fully set-up officer is available for this department and region.",
    }
    return messages.get(reason, "Automatic assignment requires Admin review.")


def _eligible_officer(department_id, region_id, session):
    officers = list(
        officers_collection.find(
            {
                "department_id": department_id,
                "region_id": region_id,
                "status": "active",
                "is_active": True,
                "password_set_at": {"$exists": True, "$ne": None},
            },
            {
                "_id": 0,
                "officer_id": 1,
                "name": 1,
                "department_id": 1,
                "region_id": 1,
            },
            session=session,
        )
    )
    if not officers:
        return None

    workload_query_base = {
        "is_duplicate": {"$ne": True},
        "status": OPEN_COMPLAINT_STATUS_FILTER,
    }
    workload = []
    for officer in officers:
        officer_id = officer.get("officer_id")
        if not isinstance(officer_id, str) or not officer_id:
            continue
        query = dict(workload_query_base)
        query["assigned_officer_id"] = officer_id
        workload.append(
            (
                complaints_collection.count_documents(query, session=session),
                officer_id,
                officer,
            )
        )
    if not workload:
        return None
    return min(workload, key=lambda item: (item[0], item[1]))[2]


def _set_automatic_assignment(document, session):
    category = document.get("ai_category")
    if (
        document.get("latitude") is None
        or document.get("longitude") is None
    ):
        reason = "gps_location_required"
    elif category not in SUPPORTED_AI_CATEGORIES:
        reason = "ai_detection_unavailable"
    elif (
        not isfinite(DUPLICATE_COMPLAINT_DISTANCE_METERS)
        or DUPLICATE_COMPLAINT_DISTANCE_METERS <= 0
    ):
        reason = "duplicate_distance_configuration_invalid"
    elif document.get("location_verified") is not True:
        reason = (
            document.get("location_verification_reason")
            or "location_verification_unavailable"
        )
    else:
        region, region_reason = _resolve_complaint_region(
            document.get("verified_location"),
            session,
        )
        if region is not None:
            document["region_id"] = region["region_id"]
            document["region_name"] = region["region_name"]
        if region_reason is not None:
            reason = region_reason
        else:
            department, reason = _resolve_category_department(
                category,
                session,
            )
        if reason is None:
            officer = _eligible_officer(
                department["department_id"],
                region["region_id"],
                session,
            )
            if officer is None:
                reason = "no_eligible_officer"
            else:
                now = datetime.now(timezone.utc)
                previous_assignment = {
                    "department_id": None,
                    "department_name": None,
                    "officer_id": None,
                    "officer_name": None,
                }
                document.update(
                    {
                        "region_id": region["region_id"],
                        "region_name": region["region_name"],
                        "department_id": department["department_id"],
                        "assigned_department_id": department["department_id"],
                        "assigned_department_name": department["department_name"],
                        "assigned_officer_id": officer["officer_id"],
                        "assigned_officer_name": officer["name"],
                        "assignment_source": "automatic",
                        "assignment_history": [
                            {
                                "department_id": department["department_id"],
                                "department_name": department["department_name"],
                                "officer_id": officer["officer_id"],
                                "officer_name": officer["name"],
                                "assigned_at": now,
                                "assigned_by_role": "system",
                                "assignment_source": "automatic",
                                "previous_assignment": previous_assignment,
                            }
                        ],
                        "auto_assignment_status": "assigned",
                        "auto_assignment_reason": None,
                        "auto_assignment_message": "Automatically assigned.",
                        "updated_at": now,
                    }
                )
                return

    document["auto_assignment_status"] = "needs_review"
    document["auto_assignment_reason"] = reason
    document["auto_assignment_message"] = _assignment_reason_message(reason)


def _haversine_distance_meters(latitude_a, longitude_a, latitude_b, longitude_b):
    earth_radius_meters = 6_371_000
    latitude_delta = radians(latitude_b - latitude_a)
    longitude_delta = radians(longitude_b - longitude_a)
    distance = (
        sin(latitude_delta / 2) ** 2
        + cos(radians(latitude_a))
        * cos(radians(latitude_b))
        * sin(longitude_delta / 2) ** 2
    )
    return earth_radius_meters * 2 * sqrt(distance)


_DESCRIPTION_STOP_WORDS = {
    "a",
    "an",
    "and",
    "are",
    "at",
    "by",
    "for",
    "from",
    "in",
    "is",
    "near",
    "of",
    "on",
    "the",
    "there",
    "this",
    "to",
    "was",
    "were",
    "with",
}


def _description_fingerprint(description):
    normalized = _normalized_place_text(description)
    informative_words = [
        word
        for word in normalized.split()
        if len(word) >= 3 and word not in _DESCRIPTION_STOP_WORDS
    ]
    if len(informative_words) < 3:
        return None
    return normalized


def _descriptions_are_compatible(description_a, description_b):
    fingerprint_a = _description_fingerprint(description_a)
    fingerprint_b = _description_fingerprint(description_b)
    return fingerprint_a is not None and fingerprint_a == fingerprint_b


def _find_nearby_primary(document, session):
    latitude = document["latitude"]
    longitude = document["longitude"]
    distance = DUPLICATE_COMPLAINT_DISTANCE_METERS
    latitude_delta = distance / 111_320
    longitude_cosine = abs(cos(radians(latitude)))
    longitude_delta = (
        180
        if longitude_cosine < 0.000001
        else min(180, distance / (111_320 * longitude_cosine))
    )
    candidates = complaints_collection.find(
        {
            "ai_category": document["ai_category"],
            "is_duplicate": {"$ne": True},
            "status": OPEN_COMPLAINT_STATUS_FILTER,
            "latitude": {
                "$gte": max(-90, latitude - latitude_delta),
                "$lte": min(90, latitude + latitude_delta),
            },
            "longitude": {
                "$gte": max(-180, longitude - longitude_delta),
                "$lte": min(180, longitude + longitude_delta),
            },
        },
        session=session,
    )
    for candidate in candidates:
        candidate_status = str(candidate.get("status", "Pending")).casefold()
        if candidate_status in TERMINAL_COMPLAINT_STATUSES:
            continue
        candidate_latitude = candidate.get("latitude")
        candidate_longitude = candidate.get("longitude")
        if (
            isinstance(candidate_latitude, bool)
            or isinstance(candidate_longitude, bool)
            or not isinstance(candidate_latitude, (int, float))
            or not isinstance(candidate_longitude, (int, float))
            or not isfinite(candidate_latitude)
            or not isfinite(candidate_longitude)
        ):
            continue
        if _haversine_distance_meters(
            latitude,
            longitude,
            candidate_latitude,
            candidate_longitude,
        ) <= distance:
            primary = _resolve_canonical_complaint(candidate, session)
            if primary is not None and _descriptions_are_compatible(
                document.get("description"),
                primary.get("description"),
            ):
                return primary
    return None


def _resolve_canonical_complaint(document, session):
    visited = set()
    current = document
    while current.get("duplicate_of"):
        complaint_id = current["duplicate_of"]
        if complaint_id in visited:
            return None
        visited.add(complaint_id)
        current = complaints_collection.find_one(
            {"complaint_id": complaint_id},
            session=session,
        )
        if current is None:
            return None
    return current


def _create_or_aggregate_complaint(document, session):
    if (
        document.get("ai_category") in SUPPORTED_AI_CATEGORIES
        and document.get("latitude") is not None
        and document.get("longitude") is not None
        and isfinite(DUPLICATE_COMPLAINT_DISTANCE_METERS)
        and DUPLICATE_COMPLAINT_DISTANCE_METERS > 0
    ):
        lock_result = counters_collection.update_one(
            {"_id": f"complaint_duplicate_lock:{document['ai_category']}"},
            {"$inc": {"sequence": 1}},
            upsert=False,
            session=session,
        )
        if lock_result.matched_count != 1:
            raise RuntimeError("Complaint duplicate lock document is missing.")
        primary = _find_nearby_primary(document, session)
        if primary is not None:
            now = datetime.now(timezone.utc)
            report_count = primary.get("report_count", 1)
            if not isinstance(report_count, int) or isinstance(report_count, bool):
                report_count = 1
            updated = complaints_collection.update_one(
                {
                    "_id": primary["_id"],
                    "is_duplicate": {"$ne": True},
                    "status": OPEN_COMPLAINT_STATUS_FILTER,
                },
                {
                    "$set": {
                        "report_count": report_count + 1,
                        "updated_at": now,
                    }
                },
                session=session,
            )
            if updated.matched_count == 1:
                document.update(
                    {
                        "is_duplicate": True,
                        "duplicate_of": primary["complaint_id"],
                        "report_count": 1,
                        "auto_assignment_status": "grouped",
                        "auto_assignment_reason": None,
                        "auto_assignment_message": "This report was grouped with an existing complaint.",
                    }
                )
                result = complaints_collection.insert_one(
                    document,
                    session=session,
                )
                document["_id"] = result.inserted_id
                return serialize_complaint(
                    document,
                    include_image=True,
                    session=session,
                )

    _set_automatic_assignment(document, session)
    result = complaints_collection.insert_one(document, session=session)
    document["_id"] = result.inserted_id
    return serialize_complaint(document, include_image=True)


def create_complaint(
    *,
    citizen_id,
    citizen_name,
    citizen_email,
    category,
    location,
    description,
    latitude,
    longitude,
    gps_accuracy,
    location_source,
    image_data,
    ai_category=None,
    detected_issue=None,
    confidence=None,
    verified_location=None,
    location_verification_reason=None,
):
    ensure_complaint_indexes()
    now = datetime.now(timezone.utc)
    complaint_id = f"CMP-{ObjectId()}"
    document = {
        "complaint_id": complaint_id,
        "citizen_id": str(citizen_id),
        "citizen_name": citizen_name,
        "citizen_email": citizen_email,
        "category": category,
        "ai_category": ai_category,
        "detected_issue": detected_issue,
        "confidence": confidence,
        "description": description,
        "location": location,
        "verified_location": verified_location,
        "location_verified": isinstance(verified_location, str)
        and bool(verified_location.strip()),
        "location_verification_reason": location_verification_reason,
        "latitude": latitude,
        "longitude": longitude,
        "gps_accuracy": gps_accuracy,
        "location_source": location_source,
        "priority": "Medium",
        "status": "Pending",
        "created_at": now,
        "updated_at": now,
        "department_id": None,
        "assigned_department_id": None,
        "assigned_department_name": None,
        "assigned_officer_id": None,
        "assigned_officer_name": None,
        "assignment_source": None,
        "assignment_history": [],
        "region_id": None,
        "region_name": None,
        "is_duplicate": False,
        "duplicate_of": None,
        "report_count": 1,
        "auto_assignment_status": "needs_review",
        "auto_assignment_reason": "ai_detection_unavailable",
        "auto_assignment_message": _assignment_reason_message(
            "ai_detection_unavailable"
        ),
        "status_history": [
            {
                "status": "Pending",
                "changed_at": now,
                "changed_by_id": str(citizen_id),
                "changed_by_role": "citizen",
            }
        ],
    }
    photo = decode_image_data(image_data)
    if photo:
        document["photo_content_type"], document["photo"] = photo

    if (
        ai_category in SUPPORTED_AI_CATEGORIES
        and latitude is not None
        and longitude is not None
        and isfinite(DUPLICATE_COMPLAINT_DISTANCE_METERS)
        and DUPLICATE_COMPLAINT_DISTANCE_METERS > 0
    ):
        try:
            with complaints_collection.database.client.start_session() as session:
                return session.with_transaction(
                    lambda transaction_session: _create_or_aggregate_complaint(
                        deepcopy(document),
                        transaction_session,
                    )
                )
        except OperationFailure as exc:
            if exc.code not in {20, 303}:
                raise
            logger.warning(
                "MongoDB transactions are unavailable; saved complaint for Admin review without assignment."
            )
            document["auto_assignment_status"] = "needs_review"
            document["auto_assignment_reason"] = (
                "duplicate_aggregation_requires_replica_set"
            )
            document["auto_assignment_message"] = _assignment_reason_message(
                "duplicate_aggregation_requires_replica_set"
            )
            result = complaints_collection.insert_one(document)
            document["_id"] = result.inserted_id
            return serialize_complaint(document, include_image=True)

    try:
        return _create_or_aggregate_complaint(document, session=None)
    except DuplicateKeyError as exc:
        logger.exception("Complaint identifier uniqueness constraint was violated.")
        raise DuplicateComplaintError("Unable to create a unique complaint ID.") from exc


def _valid_complaint_id(value):
    if (
        not isinstance(value, str)
        or not re.fullmatch(r"CMP-[A-Za-z0-9-]{1,75}", value.strip())
    ):
        raise InvalidComplaintIdError("Complaint ID is invalid.")
    return value.strip()


def _find_complaint(complaint_id):
    normalized = _valid_complaint_id(complaint_id)
    return complaints_collection.find_one(
        {
            "$or": [
                {"complaint_id": normalized},
                {"id": normalized},
                {"_id": ObjectId(normalized) if ObjectId.is_valid(normalized) else None},
            ]
        }
    )


def _valid_admin_complaint_id(value):
    if (
        not isinstance(value, str)
        or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{1,79}", value.strip())
    ):
        raise InvalidComplaintIdError("Complaint ID is invalid.")
    return value.strip()


def _find_admin_complaint(complaint_id):
    normalized = _valid_admin_complaint_id(complaint_id)
    return complaints_collection.find_one(
        {
            "$or": [
                {"complaint_code": normalized},
                {"complaint_id": normalized},
                {"id": normalized},
            ]
        }
    )


def get_admin_complaint(complaint_id):
    document = _find_admin_complaint(complaint_id)
    if document is None:
        raise ComplaintNotFoundError("Complaint not found.")
    department_names = _department_names_for_documents([document])
    return serialize_admin_complaint(
        document, include_image=True, department_names=department_names
    )


def get_complaint_history(complaint_id):
    document = _find_admin_complaint(complaint_id)
    if document is None:
        raise ComplaintNotFoundError("Complaint not found.")
    return {
        "complaint_id": _complaint_code(document),
        "assignment_history": _safe_history(document.get("assignment_history")),
        "status_history": _safe_history(document.get("status_history")),
    }


def get_citizen_complaint(complaint_id, citizen_id):
    document = _find_complaint(complaint_id)
    if document is None or document.get("citizen_id") != str(citizen_id):
        raise ComplaintNotFoundError("Complaint not found.")
    return serialize_complaint(document, include_image=True)


def _date_range_clause(date_from, date_to):
    clauses = []
    date_fields = ("created_at", "createdAt", "timestamp")
    for field in date_fields:
        bounds = {}
        if date_from is not None:
            bounds["$gte"] = date_from
        if date_to is not None:
            bounds["$lt"] = date_to
        if bounds:
            clauses.append({field: bounds})
    return {"$or": clauses} if clauses else None


def _parse_date(value, parameter):
    if value is None:
        return None
    parsed = _utc_datetime(value)
    if parsed is None:
        raise InvalidComplaintFilterError(f"{parameter} must be a valid ISO date.")
    if parameter == "date_to" and isinstance(value, str) and len(value) == 10:
        parsed += timedelta(days=1)
    return parsed


def build_complaint_query(
    *,
    search=None,
    category=None,
    status_filter=None,
    priority=None,
    department_id=None,
    date_from=None,
    date_to=None,
    assignment=None,
    hotspot=None,
):
    clauses = [{"is_duplicate": {"$ne": True}}]
    if search:
        escaped = re.escape(search.strip())
        clauses.append(
            {
                "$or": [
                    {"complaint_code": {"$regex": escaped, "$options": "i"}},
                    {"complaint_id": {"$regex": escaped, "$options": "i"}},
                    {"id": {"$regex": escaped, "$options": "i"}},
                    {"category": {"$regex": escaped, "$options": "i"}},
                    {"type": {"$regex": escaped, "$options": "i"}},
                    {"issue_type": {"$regex": escaped, "$options": "i"}},
                    {"location": {"$regex": escaped, "$options": "i"}},
                    {"location.address": {"$regex": escaped, "$options": "i"}},
                    {"locationName": {"$regex": escaped, "$options": "i"}},
                ]
            }
        )
    if category:
        clauses.append(
            {
                "$or": [
                    {"category": {"$regex": f"^{re.escape(category.strip())}$", "$options": "i"}},
                    {"type": {"$regex": f"^{re.escape(category.strip())}$", "$options": "i"}},
                    {"issue_type": {"$regex": f"^{re.escape(category.strip())}$", "$options": "i"}},
                    {"issueType": {"$regex": f"^{re.escape(category.strip())}$", "$options": "i"}},
                ]
            }
        )
    if status_filter:
        clauses.append(
            {"status": {"$regex": f"^{re.escape(status_filter.strip())}$", "$options": "i"}}
        )
    if priority:
        clauses.append(
            {"priority": {"$regex": f"^{re.escape(priority.strip())}$", "$options": "i"}}
        )
    if department_id:
        clauses.append(
            {
                "$or": [
                    {"department_id": department_id},
                    {"assigned_department_id": department_id},
                ]
            }
        )
    if assignment not in (None, "assigned", "unassigned"):
        raise InvalidComplaintFilterError(
            "assignment must be assigned or unassigned."
        )
    if assignment == "assigned":
        clauses.append(
            {"assigned_officer_id": {"$exists": True, "$nin": [None, ""]}}
        )
    elif assignment == "unassigned":
        clauses.append(
            {
                "$or": [
                    {"assigned_officer_id": {"$exists": False}},
                    {"assigned_officer_id": None},
                    {"assigned_officer_id": ""},
                ]
            }
        )
    start = _parse_date(date_from, "date_from")
    end = _parse_date(date_to, "date_to")
    if start and end and start > end:
        raise InvalidComplaintFilterError("date_from must be earlier than date_to.")
    date_clause = _date_range_clause(start, end)
    if date_clause:
        clauses.append(date_clause)
    if hotspot:
        latitude, longitude = hotspot
        lat_cell = floor(latitude / HOTSPOT_CELL_SIZE)
        lng_cell = floor(longitude / HOTSPOT_CELL_SIZE)
        clauses.append(
            {
                "$expr": {
                    "$and": [
                        {
                            "$eq": [
                                {
                                    "$floor": {
                                        "$divide": [
                                            {"$ifNull": ["$latitude", "$lat"]},
                                            HOTSPOT_CELL_SIZE,
                                        ]
                                    }
                                },
                                lat_cell,
                            ]
                        },
                        {
                            "$eq": [
                                {
                                    "$floor": {
                                        "$divide": [
                                            {"$ifNull": ["$longitude", "$lng"]},
                                            HOTSPOT_CELL_SIZE,
                                        ]
                                    }
                                },
                                lng_cell,
                            ]
                        },
                    ]
                }
            }
        )
    return {"$and": clauses} if clauses else {}


def list_admin_complaints(
    *,
    page,
    page_size,
    search=None,
    category=None,
    status_filter=None,
    priority=None,
    department_id=None,
    date_from=None,
    date_to=None,
    sort="newest",
    assignment=None,
    hotspot=None,
):
    ensure_complaint_indexes()
    if sort not in {"newest", "oldest"}:
        raise InvalidComplaintFilterError("sort must be newest or oldest.")
    query = build_complaint_query(
        search=search,
        category=category,
        status_filter=status_filter,
        priority=priority,
        department_id=department_id,
        date_from=date_from,
        date_to=date_to,
        assignment=assignment,
        hotspot=hotspot,
    )
    direction = DESCENDING if sort == "newest" else ASCENDING
    cursor = complaints_collection.find(query, {"photo": 0}).sort("created_at", direction)
    total = complaints_collection.count_documents(query)
    documents = list(cursor.skip((page - 1) * page_size).limit(page_size))
    department_names = _department_names_for_documents(documents)
    records = [
        serialize_admin_complaint(document, department_names=department_names)
        for document in documents
    ]
    return {
        "items": records,
        "page": page,
        "page_size": page_size,
        "total": total,
        "total_pages": (total + page_size - 1) // page_size,
    }


def _officer_is_active(officer):
    active = officer.get("is_active")
    if isinstance(active, bool):
        return active
    return officer.get("status") != "inactive"


def assign_complaint(complaint_id, department_id, officer_id, admin_id):
    document = _find_admin_complaint(complaint_id)
    if document is None:
        raise ComplaintNotFoundError("Complaint not found.")
    if document.get("is_duplicate") is True:
        raise InvalidComplaintAssignmentError(
            "Assign the canonical complaint instead of a grouped report."
        )
    if document.get("status") == "Resolved":
        raise InvalidComplaintAssignmentError(
            "Resolved complaints cannot be assigned. Reopen the complaint first."
        )

    department = departments_collection.find_one({"department_id": department_id})
    if department is None:
        raise InvalidComplaintAssignmentError("Department not found.")
    if department.get("status") != "active":
        raise InvalidComplaintAssignmentError("Only active departments can receive assignments.")

    officer = officers_collection.find_one({"officer_id": officer_id})
    if officer is None:
        raise InvalidComplaintAssignmentError("Officer not found.")
    if not _officer_is_active(officer):
        raise InvalidComplaintAssignmentError("Inactive officers cannot receive assignments.")
    if officer.get("department_id") != department_id:
        raise InvalidComplaintAssignmentError(
            "Officer must belong to the selected department."
        )
    complaint_region = document.get("region_id") or document.get("region")
    if complaint_region:
        region_id = complaint_region
        if not (isinstance(complaint_region, str) and complaint_region.upper().startswith("REG")):
            region = regions_collection.find_one({"region_name": complaint_region})
            if region is None:
                raise InvalidComplaintAssignmentError(
                    "Complaint region could not be matched to an active region."
                )
            region_id = region.get("region_id")
        if officer.get("region_id") != region_id:
            raise InvalidComplaintAssignmentError(
                "Officer region must match the complaint region."
            )
    if (
        document.get("assigned_department_id") == department_id
        and document.get("assigned_officer_id") == officer_id
    ):
        raise InvalidComplaintAssignmentError(
            "This complaint is already assigned to that officer."
        )

    now = datetime.now(timezone.utc)
    previous_assignment = {
        "department_id": document.get("assigned_department_id"),
        "department_name": document.get("assigned_department_name"),
        "officer_id": document.get("assigned_officer_id"),
        "officer_name": document.get("assigned_officer_name"),
    }
    event = {
        "department_id": department_id,
        "department_name": department.get("department_name"),
        "officer_id": officer_id,
        "officer_name": officer.get("name"),
        "assigned_at": now,
        "assigned_by_admin_id": str(admin_id),
        "assignment_source": "manual",
        "previous_assignment": previous_assignment,
    }
    complaints_collection.update_one(
        {"_id": document["_id"]},
        {
            "$set": {
                "department_id": department_id,
                "assigned_department_id": department_id,
                "assigned_department_name": department.get("department_name"),
                "assigned_officer_id": officer_id,
                "assigned_officer_name": officer.get("name"),
                "assignment_source": "manual",
                "auto_assignment_status": "assigned",
                "auto_assignment_reason": None,
                "auto_assignment_message": "Manually assigned by Admin.",
                "updated_at": now,
            },
            "$push": {"assignment_history": event},
        },
    )
    return get_admin_complaint(_complaint_code(document))


STATUS_TRANSITIONS = {
    "Pending": {"In Progress"},
    "In Progress": {"Pending", "Resolved"},
    "Resolved": {"Pending"},
}


def update_complaint_status(complaint_id, next_status, admin_id):
    document = _find_admin_complaint(complaint_id)
    if document is None:
        raise ComplaintNotFoundError("Complaint not found.")
    current_status = document.get("status", "Pending")
    if next_status not in STATUS_TRANSITIONS.get(current_status, set()):
        raise InvalidComplaintStatusError(
            f"A {current_status} complaint cannot be changed to {next_status}."
        )
    if next_status == "In Progress" and not document.get("assigned_officer_id"):
        raise InvalidComplaintStatusError(
            "Assign an officer before moving this complaint to In Progress."
        )
    now = datetime.now(timezone.utc)
    complaints_collection.update_one(
        {"_id": document["_id"]},
        {
            "$set": {"status": next_status, "updated_at": now},
            "$push": {
                "status_history": {
                    "status": next_status,
                    "previous_status": current_status,
                    "changed_at": now,
                    "changed_by_id": str(admin_id),
                    "changed_by_role": "admin",
                }
            },
        },
    )
    return get_admin_complaint(_complaint_code(document))


def _dashboard_pipeline():
    category = {
        "$ifNull": [
            "$category",
            {"$ifNull": ["$issue_type", {"$ifNull": ["$issueType", {"$ifNull": ["$type", "Uncategorized"]}]}]},
        ]
    }
    department = {
        "$ifNull": [
            "$assigned_department_id",
            {"$ifNull": ["$department_id", {"$ifNull": ["$department", "Unassigned"]}]},
        ]
    }
    region = {"$ifNull": ["$region_id", {"$ifNull": ["$region", ""]}]}
    return [
        {"$match": {"is_duplicate": {"$ne": True}}},
        {
            "$facet": {
                "statuses": [
                    {"$group": {"_id": {"$toLower": {"$ifNull": ["$status", "pending"]}}, "count": {"$sum": 1}}}
                ],
                "categories": [
                    {"$group": {"_id": category, "count": {"$sum": 1}}},
                    {"$sort": {"count": -1, "_id": 1}},
                ],
                "departments": [
                    {"$group": {"_id": department, "count": {"$sum": 1}}},
                    {"$sort": {"count": -1, "_id": 1}},
                ],
                "regions": [
                    {"$match": {"$or": [{"region_id": {"$exists": True}}, {"region": {"$exists": True}}]}},
                    {"$group": {"_id": region, "count": {"$sum": 1}}},
                    {"$sort": {"count": -1, "_id": 1}},
                ],
                "assignments": [
                    {
                        "$group": {
                            "_id": {
                                "$cond": [
                                    {"$ifNull": ["$assigned_officer_id", False]},
                                    "assigned",
                                    "unassigned",
                                ]
                            },
                            "count": {"$sum": 1},
                        }
                    }
                ],
                "recent": [
                    {"$sort": {"created_at": -1}},
                    {"$limit": 8},
                    {"$project": {"photo": 0, "password_hash": 0, "setup_code_hash": 0}},
                ],
            }
        }
    ]


def dashboard_summary():
    ensure_complaint_indexes()
    response = list(complaints_collection.aggregate(_dashboard_pipeline()))
    facets = response[0] if response else {}
    status_counts = Counter()
    for item in facets.get("statuses", []):
        raw_status = _string(item.get("_id")).strip().lower().replace("_", " ")
        if raw_status in {"pending", "submitted", "under review"}:
            status_counts["Pending"] += item.get("count", 0)
        elif raw_status in {"in progress", "in-progress", "assigned"}:
            status_counts["In Progress"] += item.get("count", 0)
        elif raw_status == "resolved":
            status_counts["Resolved"] += item.get("count", 0)
        else:
            status_counts["Other"] += item.get("count", 0)

    total = sum(status_counts.values())
    categories = [
        {"category": _string(item.get("_id"), "Uncategorized"), "count": item.get("count", 0)}
        for item in facets.get("categories", [])
    ]
    department_items = facets.get("departments", [])
    department_ids = [
        item["_id"] for item in department_items
        if isinstance(item.get("_id"), str) and item["_id"] != "Unassigned"
    ]
    department_names = {
        document.get("department_id"): document.get("department_name")
        for document in departments_collection.find(
            {"department_id": {"$in": department_ids}},
            {"_id": 0, "department_id": 1, "department_name": 1},
        )
    }
    departments = [
        {
            "department_id": item.get("_id") if item.get("_id") != "Unassigned" else None,
            "department": department_names.get(item.get("_id")) or _string(item.get("_id"), "Unassigned"),
            "count": item.get("count", 0),
        }
        for item in department_items
    ]
    regions = [
        {"region": _string(item.get("_id")), "count": item.get("count", 0)}
        for item in facets.get("regions", [])
        if item.get("_id")
    ]
    assignments = {item.get("_id"): item.get("count", 0) for item in facets.get("assignments", [])}
    recent = [
        serialize_admin_complaint(document)
        for document in facets.get("recent", [])
    ]
    return {
        "total": total,
        "statuses": {
            "pending": status_counts["Pending"],
            "in_progress": status_counts["In Progress"],
            "resolved": status_counts["Resolved"],
            "other": status_counts["Other"],
        },
        "categories": categories,
        "departments": departments,
        "regions": regions,
        "assignments": {
            "assigned": assignments.get("assigned", 0),
            "unassigned": assignments.get("unassigned", 0),
        },
        "recent": recent,
    }


def _hotspot_pipeline(
    category=None,
    status_filter=None,
    priority=None,
    department_id=None,
    date_from=None,
    date_to=None,
):
    match = {}
    clauses = [{"is_duplicate": {"$ne": True}}]
    if category:
        clauses.append(
            {
                "$or": [
                    {"category": {"$regex": f"^{re.escape(category)}$", "$options": "i"}},
                    {"type": {"$regex": f"^{re.escape(category)}$", "$options": "i"}},
                    {"issue_type": {"$regex": f"^{re.escape(category)}$", "$options": "i"}},
                    {"issueType": {"$regex": f"^{re.escape(category)}$", "$options": "i"}},
                ]
            }
        )
    if status_filter:
        clauses.append(
            {"status": {"$regex": f"^{re.escape(status_filter)}$", "$options": "i"}}
        )
    if priority:
        clauses.append(
            {"priority": {"$regex": f"^{re.escape(priority)}$", "$options": "i"}}
        )
    if department_id:
        clauses.append(
            {
                "$or": [
                    {"department_id": department_id},
                    {"assigned_department_id": department_id},
                ]
            }
        )
    start = _parse_date(date_from, "date_from")
    end = _parse_date(date_to, "date_to")
    if start and end and start > end:
        raise InvalidComplaintFilterError("date_from must be earlier than date_to.")
    date_clause = _date_range_clause(start, end)
    if date_clause:
        clauses.append(date_clause)
    if clauses:
        match = {"$and": clauses}
    return [
        {"$match": match},
        {
            "$addFields": {
                "__lat": {"$convert": {"input": {"$ifNull": ["$location.latitude", {"$ifNull": ["$latitude", "$lat"]}]}, "to": "double", "onError": None, "onNull": None}},
                "__lng": {"$convert": {"input": {"$ifNull": ["$location.longitude", {"$ifNull": ["$longitude", "$lng"]}]}, "to": "double", "onError": None, "onNull": None}},
            }
        },
        {
            "$match": {
                "$expr": {
                    "$and": [
                        {"$ne": ["$__lat", None]},
                        {"$ne": ["$__lng", None]},
                        {"$gte": ["$__lat", -90]},
                        {"$lte": ["$__lat", 90]},
                        {"$gte": ["$__lng", -180]},
                        {"$lte": ["$__lng", 180]},
                        {
                            "$or": [
                                {"$ne": ["$__lat", 0]},
                                {"$ne": ["$__lng", 0]},
                            ]
                        },
                    ]
                }
            }
        },
        {
            "$project": {
                "complaint_id": {
                    "$ifNull": [
                        "$complaint_code",
                        {"$ifNull": ["$complaint_id", "$id"]},
                    ]
                },
                "category": {"$ifNull": ["$category", {"$ifNull": ["$issue_type", {"$ifNull": ["$issueType", {"$ifNull": ["$type", "Uncategorized"]}]}]}]},
                "location": {"$ifNull": ["$location", "$locationName"]},
                "status": {"$ifNull": ["$status", "Pending"]},
                "priority": {"$ifNull": ["$priority", "Medium"]},
                "latitude": "$__lat",
                "longitude": "$__lng",
            }
        },
        {
            "$group": {
                "_id": {
                    "lat_cell": {"$floor": {"$divide": ["$latitude", HOTSPOT_CELL_SIZE]}},
                    "lng_cell": {"$floor": {"$divide": ["$longitude", HOTSPOT_CELL_SIZE]}},
                },
                "count": {"$sum": 1},
                "latitude_total": {"$sum": "$latitude"},
                "longitude_total": {"$sum": "$longitude"},
                "complaints": {
                    "$push": {
                        "id": "$complaint_id",
                        "category": "$category",
                        "location": "$location",
                        "status": "$status",
                        "priority": "$priority",
                        "latitude": "$latitude",
                        "longitude": "$longitude",
                    }
                },
            }
        },
    ]


def _hotspot_location(value):
    if isinstance(value, str):
        return value.strip() or None
    if isinstance(value, dict):
        for key in ("address", "name", "formatted_address"):
            location = value.get(key)
            if isinstance(location, str) and location.strip():
                return location.strip()
    return None


def problem_hotspots(
    *,
    category=None,
    status_filter=None,
    priority=None,
    department_id=None,
    date_from=None,
    date_to=None,
):
    ensure_complaint_indexes()
    groups = complaints_collection.aggregate(
        _hotspot_pipeline(
            category,
            status_filter,
            priority,
            department_id,
            date_from,
            date_to,
        )
    )
    hotspots = []
    for group in groups:
        entries = group.get("complaints", [])
        category_counts = Counter(
            _string(entry.get("category"), "Uncategorized") for entry in entries
        )
        location_counts = Counter(
            location
            for entry in entries
            if (location := _hotspot_location(entry.get("location")))
        )
        dominant_category = (
            category_counts.most_common(1)[0][0] if category_counts else "Uncategorized"
        )
        cell = group.get("_id", {})
        count = group.get("count", 0)
        hotspots.append(
            {
                "hotspot_id": f"{cell.get('lat_cell')}:{cell.get('lng_cell')}",
                "latitude": group.get("latitude_total", 0) / count if count else None,
                "longitude": group.get("longitude_total", 0) / count if count else None,
                "count": count,
                "dominant_category": dominant_category,
                "categories": [
                    {"category": name, "count": amount}
                    for name, amount in category_counts.most_common()
                ],
                "location": location_counts.most_common(1)[0][0] if location_counts else None,
                "complaint_ids": [
                    entry.get("id")
                    for entry in entries
                    if isinstance(entry.get("id"), str) and entry["id"]
                ],
                "complaints": [
                    {
                        "id": _string(entry.get("id")),
                        "category": _string(entry.get("category"), "Uncategorized"),
                        "status": _string(entry.get("status"), "Pending"),
                        "priority": _string(entry.get("priority"), "Medium"),
                        "location": _hotspot_location(entry.get("location")),
                        "latitude": entry.get("latitude"),
                        "longitude": entry.get("longitude"),
                    }
                    for entry in entries
                ],
            }
        )
    return sorted(hotspots, key=lambda hotspot: hotspot["count"], reverse=True)


def eligible_officers(department_id, region_id=None):
    query = {"department_id": department_id, "is_active": {"$ne": False}}
    if region_id:
        query["region_id"] = region_id
    return [
        {
            "officer_id": officer.get("officer_id"),
            "name": officer.get("name"),
            "department_id": officer.get("department_id"),
            "region_id": officer.get("region_id"),
            "is_active": _officer_is_active(officer),
        }
        for officer in officers_collection.find(query, {"_id": 0})
        if _officer_is_active(officer)
    ]


def _operational_officer_for_user(user):
    if user.get("is_active") is False or str(user.get("status", "")).casefold() == "inactive":
        raise OfficerComplaintAccessError("Officer account is inactive.")

    officer_id = user.get("officer_id")
    email = user.get("email")
    query = {"officer_id": officer_id} if isinstance(officer_id, str) else {
        "email": str(email or "").strip().lower()
    }
    officer = officers_collection.find_one(query)
    if (
        officer is None
        or str(officer.get("email", "")).strip().lower()
        != str(email or "").strip().lower()
        or officer.get("status") != "active"
        or officer.get("is_active") is not True
        or officer.get("password_set_at") is None
        or not officer.get("officer_id")
    ):
        raise OfficerComplaintAccessError(
            "Officer setup must be complete and the account active."
        )
    return officer


def _serialize_officer_complaint(document):
    result = serialize_complaint(document, include_image=False)
    result.pop("citizen_name", None)
    result.pop("citizen_email", None)
    result.pop("assignment_history", None)
    result.pop("status_history", None)
    return result


def list_officer_complaints(user):
    ensure_complaint_indexes()
    officer = _operational_officer_for_user(user)
    department = departments_collection.find_one(
        {"department_id": officer.get("department_id")},
        {"_id": 0, "department_name": 1},
    )
    region = regions_collection.find_one(
        {"region_id": officer.get("region_id")},
        {"_id": 0, "region_name": 1},
    )
    documents = complaints_collection.find(
        {
            "assigned_officer_id": officer["officer_id"],
            "is_duplicate": {"$ne": True},
        },
        {"photo": 0},
    ).sort("created_at", DESCENDING)
    return {
        "officer": {
            "officer_id": officer["officer_id"],
            "name": officer.get("name"),
            "department_id": officer.get("department_id"),
            "department": department.get("department_name") if department else None,
            "region_id": officer.get("region_id"),
            "region": region.get("region_name") if region else None,
        },
        "complaints": [
            _serialize_officer_complaint(document)
            for document in documents
        ],
    }


def update_officer_complaint_status(
    complaint_id,
    next_status,
    user,
    resolution_remarks=None,
    resolution_photo_data=None,
):
    officer = _operational_officer_for_user(user)
    document = _find_admin_complaint(complaint_id)
    if (
        document is None
        or document.get("assigned_officer_id") != officer["officer_id"]
        or document.get("is_duplicate") is True
    ):
        raise ComplaintNotFoundError("Assigned complaint not found.")

    current_status = document.get("status", "Pending")
    allowed = {
        "Pending": "In Progress",
        "In Progress": "Resolved",
    }
    if allowed.get(current_status) != next_status:
        raise InvalidComplaintStatusError(
            f"A {current_status} complaint cannot be changed to {next_status} by an officer."
        )
    if next_status == "Resolved" and (
        not isinstance(resolution_remarks, str)
        or not resolution_remarks.strip()
        or not resolution_photo_data
    ):
        raise InvalidComplaintStatusError(
            "Resolution remarks and a resolution photo are required."
        )

    now = datetime.now(timezone.utc)
    updates = {
        "status": next_status,
        "updated_at": now,
    }
    if next_status == "Resolved":
        photo = decode_image_data(resolution_photo_data)
        if photo is None:
            raise InvalidComplaintStatusError(
                "A resolution photo is required."
            )
        updates["resolution_remarks"] = resolution_remarks.strip()
        updates["resolution_photo_content_type"] = photo[0]
        updates["resolution_photo"] = photo[1]
    updated = complaints_collection.update_one(
        {
            "_id": document["_id"],
            "assigned_officer_id": officer["officer_id"],
            "is_duplicate": {"$ne": True},
            "status": current_status,
        },
        {
            "$set": updates,
            "$push": {
                "status_history": {
                    "status": next_status,
                    "previous_status": current_status,
                    "changed_at": now,
                    "changed_by_id": officer["officer_id"],
                    "changed_by_role": "officer",
                }
            },
        },
    )
    if updated.matched_count != 1:
        raise InvalidComplaintStatusError(
            "Complaint status changed before the update could be saved. Refresh and try again."
        )
    refreshed = complaints_collection.find_one({"_id": document["_id"]})
    return _serialize_officer_complaint(refreshed)
