from datetime import datetime

from bson import ObjectId

from app.db.mongodb import database


notifications_collection = database["notifications"]


def create_complaint_resolved_notification(
    citizen_id: ObjectId,
    complaint_id: ObjectId,
    complaint_code: str,
    resolved_at: datetime,
) -> None:
    notifications_collection.insert_one(
        {
            "citizen_id": citizen_id,
            "complaint_id": complaint_id,
            "complaint_code": complaint_code,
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
        }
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
        "type": notification.get("type"),
        "title": notification.get("title"),
        "message": notification.get("message"),
        "is_read": bool(notification.get("is_read", False)),
        "created_at": notification.get("created_at"),
        "read_at": notification.get("read_at"),
    }
