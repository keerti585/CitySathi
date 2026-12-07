import logging
from datetime import datetime, timezone

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException
from pymongo.errors import PyMongoError

from app.db.mongodb import database
from app.dependencies.auth_dependencies import require_role
from app.services.notification_service import serialize_notification


logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/notifications",
    tags=["Notifications"],
)

notifications_collection = database["notifications"]


@router.get("/mine")
def get_my_notifications(
    current_user: dict = Depends(require_role("citizen")),
):
    try:
        notifications = notifications_collection.find(
            {"citizen_id": current_user["_id"]}
        ).sort("created_at", -1)
        return [serialize_notification(notification) for notification in notifications]
    except PyMongoError as exc:
        logger.exception("Failed to retrieve citizen notifications.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve notifications. Please try again.",
        ) from exc


@router.patch("/read-all")
def mark_all_notifications_read(
    current_user: dict = Depends(require_role("citizen")),
):
    try:
        result = notifications_collection.update_many(
            {
                "citizen_id": current_user["_id"],
                "is_read": {"$ne": True},
            },
            {
                "$set": {
                    "is_read": True,
                    "read_at": datetime.now(timezone.utc),
                }
            },
        )
    except PyMongoError as exc:
        logger.exception("Failed to mark citizen notifications as read.")
        raise HTTPException(
            status_code=503,
            detail="Unable to update notifications. Please try again.",
        ) from exc

    return {
        "message": "Notifications marked as read.",
        "updated_count": result.modified_count,
    }


@router.patch("/{notification_id}/read")
def mark_notification_read(
    notification_id: str,
    current_user: dict = Depends(require_role("citizen")),
):
    try:
        object_id = ObjectId(notification_id)
    except (InvalidId, TypeError) as exc:
        raise HTTPException(
            status_code=404,
            detail="Notification not found.",
        ) from exc

    try:
        result = notifications_collection.update_one(
            {
                "_id": object_id,
                "citizen_id": current_user["_id"],
            },
            {
                "$set": {
                    "is_read": True,
                    "read_at": datetime.now(timezone.utc),
                }
            },
        )
    except PyMongoError as exc:
        logger.exception("Failed to mark citizen notification as read.")
        raise HTTPException(
            status_code=503,
            detail="Unable to update notification. Please try again.",
        ) from exc

    if result.matched_count == 0:
        raise HTTPException(
            status_code=404,
            detail="Notification not found.",
        )

    return {"message": "Notification marked as read."}


@router.delete("/{notification_id}")
def delete_notification(
    notification_id: str,
    current_user: dict = Depends(require_role("citizen")),
):
    try:
        object_id = ObjectId(notification_id)
    except (InvalidId, TypeError) as exc:
        raise HTTPException(
            status_code=404,
            detail="Notification not found.",
        ) from exc

    try:
        result = notifications_collection.delete_one(
            {
                "_id": object_id,
                "citizen_id": current_user["_id"],
            }
        )
    except PyMongoError as exc:
        logger.exception("Failed to delete citizen notification.")
        raise HTTPException(
            status_code=503,
            detail="Unable to delete notification. Please try again.",
        ) from exc

    if result.deleted_count == 0:
        raise HTTPException(
            status_code=404,
            detail="Notification not found.",
        )

    return {"message": "Notification deleted."}
