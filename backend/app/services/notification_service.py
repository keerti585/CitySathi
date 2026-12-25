import threading
from datetime import datetime

from bson import ObjectId
from pymongo import ASCENDING
from pymongo.errors import DuplicateKeyError

from app.db.mongodb import database


notifications_collection = database["notifications"]
_civic_issue_notification_indexes_ready = False
_civic_issue_notification_indexes_lock = threading.Lock()


def _ensure_civic_issue_notification_indexes():
    global _civic_issue_notification_indexes_ready
    if _civic_issue_notification_indexes_ready:
        return
    with _civic_issue_notification_indexes_lock:
        if _civic_issue_notification_indexes_ready:
            return
        notifications_collection.create_index(
            [
                ("citizen_id", ASCENDING),
                ("civic_issue_id", ASCENDING),
                ("type", ASCENDING),
            ],
            unique=True,
            partialFilterExpression={
                "type": "civic_issue_resolved",
                "civic_issue_id": {"$exists": True},
            },
            name="citizen_civic_issue_resolution_unique",
        )
        _civic_issue_notification_indexes_ready = True


def create_civic_issue_resolved_notification(
    *,
    citizen_id: ObjectId,
    civic_issue_id: ObjectId,
    civic_issue_code: str,
    complaint_id: ObjectId,
    complaint_code: str,
    issue_type: str,
    resolved_at: datetime,
    resolution_image_url: str,
) -> bool:
    _ensure_civic_issue_notification_indexes()
    normalized_issue_type = issue_type.strip() or "Civic issue"
    notification = {
        "citizen_id": citizen_id,
        "complaint_id": complaint_id,
        "complaint_code": complaint_code,
        "civic_issue_id": civic_issue_id,
        "civic_issue_code": civic_issue_code,
        "issue_type": normalized_issue_type,
        "status": "Resolved",
        "resolution_image_url": resolution_image_url,
        "type": "civic_issue_resolved",
        "title": "Reported civic issue resolved",
        "message": (
            f"Your complaint {complaint_code} ({normalized_issue_type}) has "
            "been resolved successfully. The officer uploaded a photograph "
            f"showing the completed work. View the resolution photograph. "
            f"Grouped Civic Issue ID: {civic_issue_code}."
        ),
        "is_read": False,
        "created_at": resolved_at,
        "read_at": None,
    }
    try:
        result = notifications_collection.update_one(
            {
                "citizen_id": citizen_id,
                "civic_issue_id": civic_issue_id,
                "type": "civic_issue_resolved",
            },
            {"$setOnInsert": notification},
            upsert=True,
        )
    except DuplicateKeyError:
        return False
    return result.upserted_id is not None


def create_complaint_resolved_notification(
    citizen_id: ObjectId,
    complaint_id: ObjectId,
    complaint_code: str,
    issue_type: str,
    resolved_at: datetime,
) -> None:
    notifications_collection.update_one(
        {
            "citizen_id": citizen_id,
            "complaint_id": complaint_id,
            "type": "resolved",
        },
        {
            "$setOnInsert": {
                "citizen_id": citizen_id,
                "complaint_id": complaint_id,
                "complaint_code": complaint_code,
                "issue_type": issue_type,
                "resolution_image_url": (
                    f"/api/complaints/{complaint_id}/resolution-image"
                ),
                "type": "resolved",
                "title": "Complaint resolved",
                "message": (
                    f"Your complaint {complaint_code} has been resolved by the "
                    "assigned officer. The resolution photograph and remarks are "
                    "available. Thank you for helping us improve our city!"
                ),
                "is_read": False,
                "created_at": resolved_at,
                "read_at": None,
                "status": "Resolved",
            }
        },
        upsert=True,
    )


def create_complaint_submitted_notification(
    citizen_id: ObjectId,
    complaint_id: ObjectId,
    complaint_code: str,
    created_at: datetime,
) -> None:
    notifications_collection.insert_one(
        {
            "citizen_id": citizen_id,
            "complaint_id": complaint_id,
            "complaint_code": complaint_code,
            "type": "submitted",
            "title": "Complaint submitted",
            "message": "Your complaint has been received and is waiting for review.",
            "is_read": False,
            "created_at": created_at,
            "read_at": None,
        }
    )


def serialize_notification(notification: dict) -> dict:
    notification_id = notification.get("_id")
    complaint_id = notification.get("complaint_id")

    return {
        "notification_id": str(notification_id) if notification_id is not None else None,
        "complaint_id": str(complaint_id) if complaint_id is not None else None,
        "complaint_code": notification.get("complaint_code"),
        "civic_issue_code": notification.get("civic_issue_code"),
        "issue_type": notification.get("issue_type"),
        "status": notification.get("status"),
        "resolution_image_url": notification.get("resolution_image_url"),
        "type": notification.get("type"),
        "title": notification.get("title"),
        "message": notification.get("message"),
        "is_read": bool(notification.get("is_read", False)),
        "created_at": notification.get("created_at"),
        "read_at": notification.get("read_at"),
    }
