import logging
from datetime import datetime

from bson import ObjectId

from app.db.mongodb import database
from app.services.email_service import send_complaint_resolved_email

logger = logging.getLogger(__name__)
users_collection = database["users"]


def notify_citizen_complaint_resolved(
    citizen_id: ObjectId | str | None,
    complaint_id: str,
    resolved_at: datetime,
) -> None:
    try:
        identity_values = [citizen_id]
        if isinstance(citizen_id, str) and ObjectId.is_valid(citizen_id):
            identity_values.append(ObjectId(citizen_id))
        user = users_collection.find_one(
            {
                "_id": {"$in": identity_values},
                "role": "citizen",
            }
        )
        if user is None:
            logger.warning(
                "Resolution email skipped because the complaint citizen was not found."
            )
            return

        preferences = user.get("preferences")
        email_notifications = (
            preferences.get("email_notifications", False)
            if isinstance(preferences, dict)
            else True
        )
        if email_notifications is not True:
            return

        email = user.get("email")
        if not isinstance(email, str) or not email.strip():
            logger.warning(
                "Resolution email skipped because the complaint citizen has no email."
            )
            return

        send_complaint_resolved_email(
            receiver_email=email,
            complaint_id=complaint_id,
            resolved_at=resolved_at,
        )
    except Exception:
        logger.exception(
            "Complaint resolution email notification failed for complaint %s.",
            complaint_id,
        )
