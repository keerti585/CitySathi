import logging
import threading
from datetime import datetime, timedelta, timezone

from pymongo.errors import DuplicateKeyError

from app.db.mongodb import database
from app.services.admin_portal_service import create_admin_notification


logger = logging.getLogger(__name__)

complaints_collection = database["complaints"]
administrators_collection = database["administrators"]
resolution_settings_collection = database["resolution_settings"]

DEFAULT_RESOLUTION_SETTINGS = {
    "high_days": 2,
    "medium_days": 5,
    "low_days": 7,
    "reminder_interval_days": 2,
}

MONITORABLE_STATUSES = {"pending", "assigned", "in progress", "in-progress"}
RESOLVED_STATUSES = {"resolved", "closed", "completed", "cancelled", "canceled"}


def _utc(value):
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    if isinstance(value, str):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
        return _utc(parsed)
    return None


def get_resolution_settings() -> dict:
    document = resolution_settings_collection.find_one({"_id": "global"})
    if not isinstance(document, dict):
        return dict(DEFAULT_RESOLUTION_SETTINGS)

    result = {}
    for key, default in DEFAULT_RESOLUTION_SETTINGS.items():
        value = document.get(key)
        result[key] = value if isinstance(value, int) and not isinstance(value, bool) and value > 0 else default
    return result


def update_resolution_settings(settings: dict) -> dict:
    normalized = {
        "high_days": int(settings["high_days"]),
        "medium_days": int(settings["medium_days"]),
        "low_days": int(settings["low_days"]),
        "reminder_interval_days": int(settings["reminder_interval_days"]),
    }
    normalized["_id"] = "global"
    resolution_settings_collection.update_one(
        {"_id": "global"},
        {"$set": normalized},
        upsert=True,
    )
    normalized.pop("_id", None)
    return normalized


def _priority(value) -> str:
    normalized = str(value or "Medium").strip().lower()
    if normalized in {"high", "medium", "low"}:
        return normalized
    return "medium"


def calculate_resolution_deadline(submission_date, priority) -> datetime:
    submitted = _utc(submission_date) or datetime.now(timezone.utc)
    settings = get_resolution_settings()
    days = settings[f"{_priority(priority)}_days"]
    return submitted + timedelta(days=days)


def ensure_complaint_deadline(complaint: dict) -> datetime:
    existing = _utc(complaint.get("resolution_deadline"))
    if existing is not None:
        return existing

    created_at = _utc(complaint.get("created_at")) or datetime.now(timezone.utc)
    deadline = calculate_resolution_deadline(created_at, complaint.get("priority"))
    try:
        complaints_collection.update_one(
            {"_id": complaint["_id"]},
            {
                "$set": {
                    "resolution_deadline": deadline,
                    "resolution_period_days": int((deadline - created_at).total_seconds() // 86400),
                    "deadline_calculated_at": datetime.now(timezone.utc),
                }
            },
        )
    except Exception:
        logger.exception("Unable to backfill resolution deadline for complaint %s", complaint.get("_id"))
    return deadline


def _status(value) -> str:
    return str(value or "").strip().lower()


def _complaint_code(complaint: dict) -> str:
    for key in ("complaint_code", "complaint_id", "id"):
        value = complaint.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return str(complaint["_id"])


def _department_name(complaint: dict) -> str:
    for key in ("department_name", "assigned_department_name", "department"):
        value = complaint.get(key)
        if isinstance(value, str) and value.strip():
            return value.strip()
    return "Unassigned"


def _is_overdue_deadline(deadline: datetime, now: datetime) -> bool:
    return now > deadline


def check_and_escalate_overdue_complaints(now: datetime | None = None) -> dict:
    now = _utc(now) or datetime.now(timezone.utc)
    settings = get_resolution_settings()
    reminder_interval = timedelta(days=settings["reminder_interval_days"])
    created_notifications = 0
    checked = 0

    complaints = complaints_collection.find(
        {
            "status": {
                "$nin": ["Resolved", "resolved", "Closed", "closed", "Completed", "completed", "Cancelled", "cancelled", "Canceled", "canceled"]
            }
        }
    )

    admin_documents = list(
        administrators_collection.find(
            {},
            {"_id": 1},
        )
    )
    admin_ids = [str(document["_id"]) for document in admin_documents]

    for complaint in complaints:
        checked += 1
        status = _status(complaint.get("status"))
        if status not in MONITORABLE_STATUSES:
            continue

        deadline = ensure_complaint_deadline(complaint)
        if not _is_overdue_deadline(deadline, now):
            continue

        complaint_id = complaint["_id"]
        complaint_code = _complaint_code(complaint)
        escalation_history = complaint.get("escalation_history")
        escalation_history = escalation_history if isinstance(escalation_history, list) else []
        initial_at = _utc(complaint.get("overdue_initial_notified_at"))
        last_at = _utc(complaint.get("last_escalation_at"))

        reminder_number = len(escalation_history)
        if initial_at is None:
            event_kind = "initial"
            sequence = 1
        else:
            if last_at is not None and now - last_at < reminder_interval:
                continue
            event_kind = "reminder"
            sequence = max(reminder_number + 1, 2)

        priority = str(complaint.get("priority") or "Medium").strip().title()
        officer_name = (
            complaint.get("assigned_officer_name")
            or complaint.get("assignedOfficerName")
            or "Unassigned"
        )
        department_name = _department_name(complaint)
        submitted_at = _utc(complaint.get("created_at"))
        overdue_duration = max((now.date() - deadline.date()).days, 1)

        message_lines = [
            "A complaint has exceeded its permitted resolution deadline and requires your attention.",
            "",
            f"Complaint ID: {complaint_code}",
            f"Issue Category: {complaint.get('category') or complaint.get('issue_type') or 'Uncategorized'}",
            f"Department: {department_name}",
            f"Assigned Officer: {officer_name}",
            f"Priority: {priority}",
            f"Submission Date: {submitted_at.strftime('%d %B %Y') if submitted_at else 'Unavailable'}",
            f"Resolution Deadline: {deadline.strftime('%d %B %Y')}",
            f"Current Status: {complaint.get('status') or 'Pending'}",
            "Action Required: Please review this overdue complaint and take necessary action.",
        ]

        event_key = f"overdue:{complaint_id}:{event_kind}:{sequence}"
        for admin_id in admin_ids:
            created = create_admin_notification(
                admin_id=admin_id,
                event_key=event_key,
                notification_type="complaint_overdue",
                title="Complaint Resolution Overdue!" if event_kind == "initial" else "Complaint Resolution Reminder",
                message="\n".join(message_lines),
                complaint_id=complaint_code,
                created_at=now,
                location=complaint.get("location"),
                severity="High",
                priority=priority,
                officer_name=officer_name,
                department=department_name,
                resolution_deadline=deadline,
                issue_category=complaint.get("category") or complaint.get("issue_type") or "Uncategorized",
                submission_date=submitted_at,
                current_status=complaint.get("status") or "Pending",
                overdue_duration=overdue_duration,
            )
            if created:
                created_notifications += 1

        history_event = {
            "type": event_kind,
            "sequence": sequence,
            "notified_at": now,
            "deadline": deadline,
        }
        escalation_update = {
            "$push": {"escalation_history": history_event},
            "$set": {
                "last_escalation_at": now,
                "last_escalation_type": event_kind,
            },
        }
        if initial_at is None:
            escalation_update["$set"]["overdue_initial_notified_at"] = now

        complaints_collection.update_one({"_id": complaint_id}, escalation_update)

    return {
        "checked": checked,
        "notifications_created": created_notifications,
        "completed_at": now,
    }
