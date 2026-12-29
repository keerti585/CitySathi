import base64
import binascii
import logging
import re
import threading
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from math import floor

from bson import Binary, ObjectId
from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

from app.db.mongodb import database
from app.services.complaint_categories import (
    CANONICAL_CATEGORY_ALIASES,
    normalize_category_text,
    normalize_complaint_category,
)
from app.services import civic_issue_service
from app.services.complaint_assignment_service import (
    PENDING_ASSIGNMENT,
    assign_complaint as assign_complaint_by_category_and_region,
    complaint_coordinates,
    resolve_department,
    resolve_complaint_region,
)
from app.services.complaint_email_notification_service import (
    notify_citizen_complaint_resolved,
)
from app.services.complaint_event_notification_service import (
    notify_administrators_of_submission,
)
from app.services.priority_service import evaluate_complaint_priority
from app.services.upload_limits import (
    MAX_BASE64_IMAGE_BYTES,
    MAX_IMAGE_BYTES,
    MAX_IMAGE_DATA_URL_BYTES,
    ImageTooLargeError,
)

logger = logging.getLogger(__name__)

complaints_collection = database["complaints"]
departments_collection = database["departments"]
officers_collection = database["officers"]
regions_collection = database["regions"]
counters_collection = database["counters"]

HOTSPOT_CELL_SIZE = 0.01
ALLOWED_IMAGE_TYPES = {"image/jpeg", "image/png", "image/webp"}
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


@dataclass
class ComplaintCreationRecord:
    inserted_id: ObjectId
    complaint_code: str
    document: dict
    department: dict | None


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
            [("citizen_id", ASCENDING), ("idempotency_key", ASCENDING)],
            unique=True,
            name="complaints_citizen_idempotency_unique",
            partialFilterExpression={
                "idempotency_key": {"$type": "string"}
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
            [("region_id", ASCENDING)],
            name="complaints_region_id",
        )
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


def _deadline_display(document):
    deadline = _utc_datetime(document.get("resolution_deadline"))
    if deadline is None:
        return {
            "resolution_deadline": None,
            "deadline_status": "Not configured",
            "remaining_days": None,
            "is_overdue": False,
        }
    now = datetime.now(timezone.utc)
    status = str(document.get("status") or "")
    if status.strip().lower() in {"resolved", "closed", "completed", "cancelled", "canceled"}:
        return {
            "resolution_deadline": _iso_datetime(deadline),
            "deadline_status": "Resolved",
            "remaining_days": None,
            "is_overdue": False,
        }
    remaining = deadline.date() - now.date()
    days = remaining.days
    if deadline <= now:
        overdue_days = max((now.date() - deadline.date()).days, 1)
        return {
            "resolution_deadline": _iso_datetime(deadline),
            "deadline_status": f"Overdue by {overdue_days} day{'s' if overdue_days != 1 else ''}",
            "remaining_days": -overdue_days,
            "is_overdue": True,
        }
    if days == 0:
        return {
            "resolution_deadline": _iso_datetime(deadline),
            "deadline_status": "Due today",
            "remaining_days": 0,
            "is_overdue": False,
        }
    return {
        "resolution_deadline": _iso_datetime(deadline),
        "deadline_status": f"{days} day{'s' if days != 1 else ''} remaining",
        "remaining_days": days,
        "is_overdue": False,
    }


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
                key: (
                    _iso_datetime(value)
                    if isinstance(value, datetime)
                    else str(value)
                    if isinstance(value, ObjectId)
                    else value
                )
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
    resolved_id = document.get("_resolved_department_id")
    if isinstance(resolved_id, str) and resolved_id.strip():
        return resolved_id.strip()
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
    resolved_name = document.get("_resolved_department_name")
    if isinstance(resolved_name, str) and resolved_name.strip():
        return resolved_name.strip()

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
    if not documents:
        return {}
    departments = list(departments_collection.find({}))
    for complaint in documents:
        category = (
            complaint.get("category")
            or complaint.get("issue_type")
            or complaint.get("issueType")
            or complaint.get("type")
        )
        department, _reason = resolve_department(category, departments=departments)
        if department is not None:
            complaint["_resolved_department_id"] = department["department_id"]
            complaint["_resolved_department_name"] = department["department_name"]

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
    regions=None,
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
    latitude, longitude = complaint_coordinates(document)
    region_id = document.get("region_id")
    region_name = document.get("region_name")
    region = document.get("region")
    if regions is not None:
        resolved_region, _reason = resolve_complaint_region(document, regions)
        region_id = (
            resolved_region.get("region_id") if resolved_region is not None else None
        )
        region_name = (
            resolved_region.get("region_name") if resolved_region is not None else None
        )
        region = region_name
    result = {
        "id": complaint_id,
        "complaint_id": complaint_id,
        "complaint_code": complaint_id,
        "category": _string(category, "Uncategorized"),
        "type": _string(category, "Uncategorized"),
        "title": _string(document.get("title")),
        "description": _string(document.get("description")),
        "location": location,
        "latitude": latitude,
        "longitude": longitude,
        "region_id": region_id,
        "region_name": region_name,
        "region": region,
        "gps_accuracy": document.get("gps_accuracy", document.get("gpsAccuracy")),
        "location_source": document.get("location_source", document.get("locationSource")),
        "priority": _string(document.get("priority"), "Medium"),
        "severity": _string(document.get("severity"), "Medium"),
        "severity_source": document.get("severity_source"),
        "is_emergency": bool(document.get("is_emergency", False)),
        "priority_score": document.get("priority_score"),
        "priority_basis": document.get("priority_basis"),
        "road_type": document.get("road_type"),
        "road_importance": document.get("road_importance"),
        "road_importance_score": document.get("road_importance_score"),
        "road_distance_m": document.get("road_distance_m"),
        "road_classification_status": document.get(
            "road_classification_status", "not_classified"
        ),
        "status": _string(document.get("status"), "Pending"),
        "report_count": max(
            int(
                document.get("civic_issue_report_count")
                or document.get("report_count")
                or 1
            ),
            1,
        ),
        "related_report_count": max(
            int(
                document.get("civic_issue_report_count")
                or document.get("report_count")
                or 1
            ),
            1,
        ),
        "support_count": max(int(document.get("support_count") or 0), 0),
        "community_support_count": max(
            int(document.get("support_count") or 0),
            0,
        ),
        "created_at": _iso_datetime(created_at),
        **_deadline_display(document),
        "resolution_period_days": document.get("resolution_period_days"),
        "escalation_history": _safe_history(document.get("escalation_history")),
        "last_escalation_at": _iso_datetime(document.get("last_escalation_at")),
        "department_id": department_id,
        "department_name": department_name if isinstance(department_name, str) else None,
        "assigned_department_id": department_id,
        "assigned_department": department_name if isinstance(department_name, str) else None,
        "assigned_officer_id": document.get("assigned_officer_id"),
        "assigned_officer_name": document.get("assigned_officer_name"),
        "assigned_at": _iso_datetime(document.get("assigned_at")),
        "work_started_at": _iso_datetime(document.get("work_started_at")),
        "resolution_date": _iso_datetime(document.get("resolution_date")),
        "resolution_remarks": document.get("resolution_remarks"),
        "resolution_image_id": (
            str(document["resolution_image_id"])
            if document.get("resolution_image_id") is not None
            else None
        ),
        "citizen_name": _string(document.get("citizen_name") or citizen.get("name")),
        "citizen_email": _string(document.get("citizen_email") or citizen.get("email")),
        "assignment_history": _safe_history(document.get("assignment_history")),
        "status_history": _safe_history(document.get("status_history")),
        "assignment_status": document.get("assignment_status"),
        "assignment_reason": document.get("assignment_reason"),
        "civic_issue_id": (
            str(document["civic_issue_id"])
            if document.get("civic_issue_id") is not None
            else None
        ),
        "civic_issue_code": document.get("civic_issue_code"),
        "civic_issue_grouping_pending": bool(
            document.get("civic_issue_grouping_pending", False)
        ),
    }
    if include_image:
        result["image_data_uri"] = _photo_data_uri(document)
        result["photo_name"] = _string(document.get("photo_name")) or None
    return result


def serialize_admin_complaint(
    document,
    include_image=False,
    department_names=None,
    regions=None,
):
    if regions is None:
        regions = list(regions_collection.find({"status": "active"}))
    result = serialize_complaint(
        document,
        include_image,
        department_names,
        regions,
    )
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
    if len(image_data) > MAX_IMAGE_DATA_URL_BYTES + 128:
        raise ImageTooLargeError("Image size must not exceed 5 MiB.")

    image_data = image_data.strip()
    if len(image_data) > MAX_IMAGE_DATA_URL_BYTES:
        raise ImageTooLargeError("Image size must not exceed 5 MiB.")

    match = re.fullmatch(
        r"data:(image/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/]*={0,2})",
        image_data,
    )
    if not match:
        raise ValueError("Complaint image must be a valid base64 image data URL.")
    content_type = match.group(1).lower()
    if content_type not in ALLOWED_IMAGE_TYPES:
        raise ValueError("Only JPEG, PNG, WebP, or GIF images are supported.")
    encoded_image = match.group(2)
    if len(encoded_image) > MAX_BASE64_IMAGE_BYTES:
        raise ImageTooLargeError("Image size must not exceed 5 MiB.")
    padding_length = len(encoded_image) - len(encoded_image.rstrip("="))
    decoded_size = (len(encoded_image) // 4) * 3 - padding_length
    if decoded_size > MAX_IMAGE_BYTES:
        raise ImageTooLargeError("Image size must not exceed 5 MiB.")
    try:
        image = base64.b64decode(encoded_image, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ValueError("Complaint image data is invalid.") from exc
    if not image:
        raise ValueError("Complaint image data is empty.")
    if len(image) > MAX_IMAGE_BYTES:
        raise ImageTooLargeError("Image size must not exceed 5 MiB.")
    return content_type, Binary(image)


def _insert_complaint_record(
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
    image_data=None,
    image_bytes=None,
    image_content_type=None,
    ai_annotated_image_id=None,
    ai_image_analysis=None,
    idempotency_key=None,
    discard_photo_after_insert=False,
):
    ensure_complaint_indexes()
    now = datetime.now(timezone.utc)
    try:
        counter = counters_collection.find_one_and_update(
            {"_id": "complaint_code"},
            {"$inc": {"sequence": 1}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        counter = counters_collection.find_one_and_update(
            {"_id": "complaint_code"},
            {"$inc": {"sequence": 1}},
            return_document=ReturnDocument.AFTER,
        )
    if counter is None:
        raise DuplicateComplaintError("Unable to allocate a complaint ID.")
    complaint_id = f"CI{int(counter['sequence']):06d}"
    department, department_reason = resolve_department(category)
    priority_data = evaluate_complaint_priority(
        category=category,
        description=description,
        latitude=latitude,
        longitude=longitude,
    )
    document = {
        "complaint_id": complaint_id,
        "citizen_id": str(citizen_id),
        "citizen_name": citizen_name,
        "citizen_email": citizen_email,
        "category": category,
        "description": description,
        "location": location,
        "latitude": latitude,
        "longitude": longitude,
        "gps_accuracy": gps_accuracy,
        "location_source": location_source,
        **priority_data,
        "status": "Pending",
        "created_at": now,
        "updated_at": now,
        "department_id": department.get("department_id") if department else None,
        "department_name": department.get("department_name") if department else None,
        "department": department.get("department_name") if department else None,
        "assigned_department_id": department.get("department_id") if department else None,
        "assigned_department_name": department.get("department_name") if department else None,
        "assigned_officer_id": None,
        "assigned_officer_name": None,
        "assigned_officer_mongo_id": None,
        "assigned_at": None,
        "region_id": None,
        "region_name": None,
        "assignment_status": PENDING_ASSIGNMENT,
        "assignment_reason": (
            department_reason
            if department is None
            else "Automatic assignment has not yet been evaluated."
        ),
        "assignment_updated_at": now,
        "assignment_history": [],
        "status_history": [
            {
                "status": "Pending",
                "changed_at": now,
                "changed_by_id": str(citizen_id),
                "changed_by_role": "citizen",
            }
        ],
    }
    if idempotency_key is not None:
        document["idempotency_key"] = idempotency_key
    if image_data is not None:
        photo = decode_image_data(image_data)
    elif image_bytes is not None:
        if not isinstance(image_bytes, bytes) or not image_bytes:
            raise ValueError("Complaint image data is empty.")
        if len(image_bytes) > MAX_IMAGE_BYTES:
            raise ImageTooLargeError("Image size must not exceed 5 MiB.")
        if image_content_type not in ALLOWED_IMAGE_TYPES:
            raise ValueError("Only JPEG, PNG, or WebP images are supported.")
        photo = image_content_type, Binary(image_bytes)
    else:
        photo = None
    if photo:
        document["photo_content_type"], document["photo"] = photo
    if ai_annotated_image_id is not None:
        document["ai_annotated_image_id"] = ai_annotated_image_id
    if ai_image_analysis is not None:
        document["ai_image_analysis"] = ai_image_analysis
    try:
        result = complaints_collection.insert_one(document)
    except DuplicateKeyError as exc:
        logger.exception("A complaint uniqueness constraint was violated.")
        raise DuplicateComplaintError("Unable to create a unique complaint ID.") from exc

    if discard_photo_after_insert:
        document.pop("photo", None)

    return ComplaintCreationRecord(
        inserted_id=result.inserted_id,
        complaint_code=complaint_id,
        document=document,
        department=department,
    )


def create_citizen_complaint_record(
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
    image_bytes,
    image_content_type,
    idempotency_key,
    ai_annotated_image_id=None,
    ai_image_analysis=None,
):
    return _insert_complaint_record(
        citizen_id=citizen_id,
        citizen_name=citizen_name,
        citizen_email=citizen_email,
        category=category,
        location=location,
        description=description,
        latitude=latitude,
        longitude=longitude,
        gps_accuracy=gps_accuracy,
        location_source=location_source,
        image_bytes=image_bytes,
        image_content_type=image_content_type,
        idempotency_key=idempotency_key,
        ai_annotated_image_id=ai_annotated_image_id,
        ai_image_analysis=ai_image_analysis,
        discard_photo_after_insert=True,
    )


def complete_complaint_record(
    record: ComplaintCreationRecord,
    *,
    include_image=True,
):
    document = record.document
    inserted_id = record.inserted_id
    complaint_code = record.complaint_code
    department = record.department

    try:
        assignment = assign_complaint_by_category_and_region(inserted_id)
        document.update(assignment)
    except PyMongoError:
        logger.exception(
            "Complaint was saved, but automatic assignment could not be evaluated."
        )
        document.update(
            assignment_status=PENDING_ASSIGNMENT,
            assignment_reason=(
                "Automatic assignment could not be completed because a database "
                "operation failed; retry is required."
            ),
        )
        try:
            complaints_collection.update_one(
                {"_id": inserted_id},
                {
                    "$set": {
                        "assignment_status": document["assignment_status"],
                        "assignment_reason": document["assignment_reason"],
                        "assignment_updated_at": datetime.now(timezone.utc),
                    }
                },
            )
        except PyMongoError:
            logger.exception(
                "The pending assignment failure reason could not be saved."
            )
    if document.get("assignment_status") == "assigned":
        try:
            issue = civic_issue_service.ensure_civic_issue(inserted_id)
            if issue is not None:
                document.update(
                    civic_issue_id=issue["_id"],
                    civic_issue_code=issue["issue_code"],
                    status=issue.get("status", document.get("status")),
                    assigned_officer_id=issue.get(
                        "assigned_officer_id",
                        document.get("assigned_officer_id"),
                    ),
                    assigned_officer_mongo_id=issue.get(
                        "assigned_officer_mongo_id",
                        document.get("assigned_officer_mongo_id"),
                    ),
                    assigned_officer_name=issue.get(
                        "assigned_officer_name",
                        document.get("assigned_officer_name"),
                    ),
                    department_id=issue.get(
                        "department_id",
                        department.get("department_id") if department else None,
                    ),
                    department_name=issue.get(
                        "department_name",
                        department.get("department_name") if department else None,
                    ),
                    region_id=issue.get("region_id", document.get("region_id")),
                    region_name=issue.get(
                        "region_name",
                        document.get("region_name"),
                    ),
                )
        except (PyMongoError, TimeoutError, ValueError):
            logger.exception(
                "Complaint was saved and assigned, but civic issue grouping "
                "could not be completed."
            )
            document["civic_issue_grouping_pending"] = True
    try:
        notify_administrators_of_submission(
            complaint_object_id=inserted_id,
            complaint_code=complaint_code,
            issue_type=document.get("category"),
            location=document.get("location"),
            priority=document.get("priority") or "Medium",
            severity=document.get("severity"),
            citizen_name=document.get("citizen_name"),
            citizen_email=document.get("citizen_email"),
            created_at=document.get("created_at"),
        )
    except PyMongoError:
        logger.exception(
            "Complaint was saved, but Administrator notifications could not be stored."
        )
    return serialize_complaint(document, include_image=include_image)


def complaint_image_response_fields(inserted_id: ObjectId) -> dict:
    document = complaints_collection.find_one(
        {"_id": inserted_id},
        {"photo": 1, "photo_content_type": 1, "photo_name": 1},
    )
    if document is None:
        raise PyMongoError("The persisted complaint image could not be loaded.")
    return {
        "image_data_uri": _photo_data_uri(document),
        "photo_name": _string(document.get("photo_name")) or None,
    }


def find_citizen_complaint_by_idempotency_key(citizen_id, idempotency_key):
    ensure_complaint_indexes()
    document = complaints_collection.find_one(
        {
            "citizen_id": str(citizen_id),
            "idempotency_key": idempotency_key,
        },
        {"_id": 1},
    )
    return document.get("_id") if document is not None else None


def citizen_complaint_response_by_idempotency_key(citizen_id, idempotency_key):
    document = complaints_collection.find_one(
        {
            "citizen_id": str(citizen_id),
            "idempotency_key": idempotency_key,
        }
    )
    if document is None:
        return None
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
    ai_annotated_image_id=None,
    ai_image_analysis=None,
):
    record = _insert_complaint_record(
        citizen_id=citizen_id,
        citizen_name=citizen_name,
        citizen_email=citizen_email,
        category=category,
        location=location,
        description=description,
        latitude=latitude,
        longitude=longitude,
        gps_accuracy=gps_accuracy,
        location_source=location_source,
        image_data=image_data,
        ai_annotated_image_id=ai_annotated_image_id,
        ai_image_analysis=ai_image_analysis,
    )
    return complete_complaint_record(record, include_image=True)


def _valid_complaint_id(value):
    if (
        not isinstance(value, str)
        or not re.fullmatch(r"(?:CMP-[A-Za-z0-9-]{1,75}|CI\d{6,})", value.strip())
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
    regions = list(regions_collection.find({"status": "active"}))
    return serialize_admin_complaint(
        document,
        include_image=True,
        department_names=department_names,
        regions=regions,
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


_CATEGORY_FILTER_ALIASES = {
    normalize_category_text(label): aliases
    for label, aliases in CANONICAL_CATEGORY_ALIASES.items()
}
_CATEGORY_FILTER_ALIASES.update(
    {
        "pwd": CANONICAL_CATEGORY_ALIASES["PWD (Road Maintenance)"],
        "garbage": CANONICAL_CATEGORY_ALIASES["Sanitation"],
        "streetlight": CANONICAL_CATEGORY_ALIASES["Electricity"],
    }
)


def _category_alias_pattern(aliases):
    patterns = [
        r"(?:^|[^a-z0-9])"
        + r"[\s_-]+".join(
            re.escape(part)
            for part in normalize_category_text(alias).split()
        )
        + r"(?:$|[^a-z0-9])"
        for alias in aliases
    ]
    return "(?:" + "|".join(patterns) + ")"


def build_complaint_query(
    *,
    search=None,
    category=None,
    status_filter=None,
    priority=None,
    department_id=None,
    region_id=None,
    date_from=None,
    date_to=None,
    assignment=None,
    hotspot=None,
):
    clauses = []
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
        normalized_category = normalize_category_text(category)
        canonical_category = normalize_complaint_category(category)
        aliases = (
            CANONICAL_CATEGORY_ALIASES.get(canonical_category)
            if canonical_category
            else _CATEGORY_FILTER_ALIASES.get(normalized_category)
        )
        category_fields = ("category", "type", "issue_type", "issueType")
        if aliases:
            pattern = _category_alias_pattern(aliases)
            clauses.append(
                {
                    "$or": [
                        {field: {"$regex": pattern, "$options": "i"}}
                        for field in category_fields
                    ]
                }
            )
        elif normalized_category == "uncategorized":
            known_aliases = tuple(
                alias
                for category_aliases in _CATEGORY_FILTER_ALIASES.values()
                for alias in category_aliases
            )
            pattern = _category_alias_pattern(known_aliases)
            clauses.append(
                {
                    "$nor": [
                        {field: {"$regex": pattern, "$options": "i"}}
                        for field in category_fields
                    ]
                }
            )
        else:
            pattern = _category_alias_pattern((category.strip(),))
            clauses.append(
                {
                    "$or": [
                        {field: {"$regex": pattern, "$options": "i"}}
                        for field in category_fields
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
    if region_id:
        clauses.append({"region_id": region_id})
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
    region_id=None,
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
        region_id=None,
        date_from=date_from,
        date_to=date_to,
        assignment=assignment,
        hotspot=hotspot,
    )
    direction = DESCENDING if sort == "newest" else ASCENDING
    cursor = complaints_collection.find(query, {"photo": 0}).sort("created_at", direction)
    regions = list(regions_collection.find({"status": "active"}))
    if region_id:
        documents = []
        for document in cursor:
            matched_region, _reason = resolve_complaint_region(document, regions)
            if matched_region is not None and matched_region.get("region_id") == region_id:
                documents.append(document)
        total = len(documents)
        start = (page - 1) * page_size
        documents = documents[start : start + page_size]
    else:
        total = complaints_collection.count_documents(query)
        documents = list(cursor.skip((page - 1) * page_size).limit(page_size))
    department_names = _department_names_for_documents(documents)
    records = [
        serialize_admin_complaint(
            document,
            department_names=department_names,
            regions=regions,
        )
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
    return (
        active is True
        and isinstance(officer.get("status"), str)
        and officer["status"].strip().casefold() == "active"
    )


def _resolve_duplicate_root(document):
    current = document
    visited = {str(current["_id"])}
    while True:
        duplicate_ref = current.get("duplicate_of")
        if duplicate_ref is None or duplicate_ref == "":
            return current
        if isinstance(duplicate_ref, ObjectId):
            parent = complaints_collection.find_one({"_id": duplicate_ref})
        else:
            duplicate_ref = str(duplicate_ref).strip()
            parent = None
            if ObjectId.is_valid(duplicate_ref):
                parent = complaints_collection.find_one(
                    {"_id": ObjectId(duplicate_ref)}
                )
            if parent is None:
                parent = complaints_collection.find_one(
                    {
                        "$or": [
                            {"complaint_code": duplicate_ref},
                            {"complaint_id": duplicate_ref},
                            {"id": duplicate_ref},
                        ]
                    }
                )
        if parent is None:
            return current
        parent_id = str(parent["_id"])
        if parent_id in visited:
            logger.error(
                "Cycle found in complaint duplicate_of chain for %s.",
                document["_id"],
            )
            return current
        visited.add(parent_id)
        current = parent


def _linked_duplicate_documents(canonical_document):
    linked = {canonical_document["_id"]: canonical_document}
    frontier = set()

    def add_references(document):
        for value in (
            document.get("_id"),
            document.get("complaint_code"),
            document.get("complaint_id"),
            document.get("id"),
        ):
            if value is not None and value != "":
                frontier.add(value)
                frontier.add(str(value))

    add_references(canonical_document)
    while frontier:
        current_references = frontier
        frontier = set()
        for child in complaints_collection.find(
            {"duplicate_of": {"$in": list(current_references)}}
        ):
            if child["_id"] in linked:
                continue
            linked[child["_id"]] = child
            add_references(child)
    return list(linked.values())


def assign_complaint(complaint_id, department_id, officer_id, admin_id):
    requested_document = _find_admin_complaint(complaint_id)
    if requested_document is None:
        raise ComplaintNotFoundError("Complaint not found.")
    document = _resolve_duplicate_root(requested_document)
    issue = None
    if document.get("civic_issue_id") is not None:
        issue = civic_issue_service.get_civic_issue_for_complaint(
            document["_id"]
        )
    elif requested_document.get("civic_issue_id") is not None:
        issue = civic_issue_service.get_civic_issue_for_complaint(
            requested_document["_id"]
        )
    issue_reports = (
        civic_issue_service.get_civic_issue_reports(issue["_id"])
        if issue is not None
        else []
    )
    if issue_reports:
        issue_root = civic_issue_service.canonical_civic_issue_report(issue_reports)
        if issue_root is not None:
            document = _resolve_duplicate_root(issue_root)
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
        raise InvalidComplaintAssignmentError(
            "Only active officers who have completed account setup can receive assignments."
        )

    category = (
        document.get("category")
        or document.get("issue_type")
        or document.get("issueType")
        or document.get("type")
    )
    expected_department, department_reason = resolve_department(
        category,
        departments=list(departments_collection.find({})),
    )
    if expected_department is None:
        raise InvalidComplaintAssignmentError(department_reason)
    if expected_department.get("department_id") != department_id:
        raise InvalidComplaintAssignmentError(
            "The selected department does not match the complaint category."
        )
    if officer.get("department_id") != department_id:
        raise InvalidComplaintAssignmentError(
            "Officer must belong to the selected department."
        )
    region, region_reason = resolve_complaint_region(
        document,
        regions=list(regions_collection.find({"status": "active"})),
    )
    if region is None:
        raise InvalidComplaintAssignmentError(
            f"Complaint region could not be resolved from its coordinates: {region_reason}"
        )
    region_id = region.get("region_id")
    region_name = region.get("region_name")
    if not isinstance(region_id, str) or not region_id:
        raise InvalidComplaintAssignmentError(
            "The resolved complaint region is missing a valid ID."
        )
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
        "region_id": region_id,
        "region_name": region_name,
        "officer_id": officer_id,
        "officer_name": officer.get("name"),
        "assigned_officer_mongo_id": officer.get("_id"),
        "assigned_at": now,
        "assigned_by_admin_id": str(admin_id),
        "actor_role": "admin",
        "previous_assignment": previous_assignment,
    }
    assignment_fields = {
        "department_id": department_id,
        "department_name": department.get("department_name"),
        "department": department.get("department_name"),
        "assigned_department_id": department_id,
        "assigned_department_name": department.get("department_name"),
        "region_id": region_id,
        "region_name": region_name,
        "assigned_officer_mongo_id": officer.get("_id"),
        "assigned_officer_id": officer_id,
        "assigned_officer_name": officer.get("name"),
        "assigned_at": now,
        "assignment_status": "assigned",
        "assignment_reason": None,
        "assignment_updated_at": now,
        "updated_at": now,
    }
    linked_reports = _linked_duplicate_documents(document)
    additional_report_ids = [report["_id"] for report in linked_reports]
    if issue is not None:
        civic_issue_service.sync_civic_issue_assignment(
            issue["_id"],
            assignment_fields={
                **assignment_fields,
                "department_key": department_id,
                "region_key": region_id,
                "assigned_officer_id_key": officer_id,
                "assigned_officer_mongo_id_key": str(officer["_id"]),
            },
            complaint_fields=assignment_fields,
            assignment_event=event,
            additional_report_ids=additional_report_ids,
        )
    else:
        if len(linked_reports) > 1:
            assignment_fields["report_count"] = len(linked_reports)
            assignment_fields["civic_issue_report_count"] = len(linked_reports)
        def persist_report_assignment(report, session=None):
            report_event = {
                **event,
                "previous_assignment": {
                    "department_id": report.get("assigned_department_id"),
                    "department_name": report.get("assigned_department_name"),
                    "officer_id": report.get("assigned_officer_id"),
                    "officer_name": report.get("assigned_officer_name"),
                },
            }
            result = complaints_collection.update_one(
                {"_id": report["_id"]},
                {
                    "$set": assignment_fields,
                    "$push": {"assignment_history": report_event},
                },
                **({"session": session} if session is not None else {}),
            )
            if result.matched_count != 1:
                raise RuntimeError(
                    "Not all linked duplicate complaints could be assigned."
                )

        if len(linked_reports) == 1:
            persist_report_assignment(linked_reports[0])
        else:
            with database.client.start_session() as session:
                with session.start_transaction():
                    for report in linked_reports:
                        persist_report_assignment(report, session)
    return get_admin_complaint(_complaint_code(document))


STATUS_TRANSITIONS = {
    "Pending": {"In Progress", "Resolved"},
    "Assigned": {"In Progress"},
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
    status_filter = {"_id": document["_id"]}
    if "status" in document:
        status_filter["status"] = current_status
    else:
        status_filter["$or"] = [
            {"status": {"$exists": False}},
            {"status": current_status},
        ]
    update_result = complaints_collection.update_one(
        status_filter,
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
    if update_result.matched_count != 1:
        raise InvalidComplaintStatusError(
            "Complaint status changed; reload and try again."
        )
    if next_status == "Resolved":
        notify_citizen_complaint_resolved(
            citizen_id=document.get("citizen_id"),
            complaint_id=_complaint_code(document),
            resolved_at=now,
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
    recent_documents = facets.get("recent", [])
    active_regions = list(regions_collection.find({"status": "active"}))
    recent = [
        serialize_admin_complaint(document, regions=active_regions)
        for document in recent_documents
    ]
    from app.services.deadline_service import ensure_complaint_deadline
    now = datetime.now(timezone.utc)
    unresolved_overdue = []
    for document in complaints_collection.find(
        {
            "status": {
                "$nin": ["Resolved", "resolved", "Closed", "closed", "Completed", "completed", "Cancelled", "cancelled", "Canceled", "canceled"]
            }
        },
        {"password_hash": 0, "photo": 0},
    ).sort("created_at", DESCENDING):
        status = str(document.get("status") or "").strip().lower()
        if status not in {"pending", "assigned", "in progress", "in-progress"}:
            continue
        deadline = ensure_complaint_deadline(document)
        if deadline <= now:
            unresolved_overdue.append(
                serialize_admin_complaint(document, regions=active_regions)
            )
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
        "overdue_count": len(unresolved_overdue),
        "overdue_complaints": unresolved_overdue[:20],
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
    clauses = []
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
