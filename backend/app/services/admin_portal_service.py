import logging
import re
import threading
from datetime import datetime, timezone
from typing import Literal

from bson import ObjectId
from bson.errors import InvalidId
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from pymongo import DESCENDING
from pymongo.errors import DuplicateKeyError

from app.db.mongodb import database
from app.services import complaint_service

logger = logging.getLogger(__name__)

administrators_collection = database["administrators"]
departments_collection = database["departments"]
regions_collection = database["regions"]
notifications_collection = database["admin_notifications"]

DEFAULT_SETTINGS = {
    "profile": {"name": "Administrator", "email": "", "phone": ""},
    "notifications": {
        "highPriorityAlerts": True,
        "assignmentUpdates": True,
        "statusUpdates": True,
    },
    "dashboard": {
        "landingPage": "/admin/dashboard",
        "rowsPerPage": 10,
        "density": "comfortable",
    },
    "resolution": {
        "highDays": 2,
        "mediumDays": 5,
        "lowDays": 7,
        "reminderIntervalDays": 2,
    },
}
LANDING_PAGES = {
    "/admin/dashboard",
    "/admin/complaints",
    "/admin/officers",
    "/admin/departments",
    "/admin/reports",
}
_notification_indexes_ready = False
_notification_indexes_lock = threading.Lock()


class InvalidNotificationIdError(ValueError):
    pass


class NotificationNotFoundError(LookupError):
    pass


class SettingsProfile(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=2, max_length=60)
    email: EmailStr
    phone: str = Field(default="", max_length=30)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        normalized = " ".join(value.split())
        if (
            len(normalized) < 2
            or not normalized[0].isalpha()
            or any(not (char.isalpha() or char in " .'-") for char in normalized)
        ):
            raise ValueError("Name must contain letters, spaces, dots, hyphens or apostrophes.")
        return normalized

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, value: str) -> str:
        normalized = value.strip()
        if not normalized:
            return ""
        if not re.fullmatch(r"[+\d\s()-]+", normalized):
            raise ValueError("Enter a valid 10-digit mobile number, or leave this blank.")
        digits = re.sub(r"\D", "", normalized)
        if len(digits) == 12 and digits.startswith("91"):
            digits = digits[2:]
        elif len(digits) == 11 and digits.startswith("0"):
            digits = digits[1:]
        if not re.fullmatch(r"[6-9]\d{9}", digits):
            raise ValueError("Enter a valid 10-digit mobile number, or leave this blank.")
        return f"+91 {digits[:5]} {digits[5:]}"


class SettingsNotifications(BaseModel):
    model_config = ConfigDict(extra="forbid")

    highPriorityAlerts: bool
    assignmentUpdates: bool
    statusUpdates: bool


class SettingsDashboard(BaseModel):
    model_config = ConfigDict(extra="forbid")

    landingPage: Literal[
        "/admin/dashboard",
        "/admin/complaints",
        "/admin/officers",
        "/admin/departments",
        "/admin/reports",
    ]
    rowsPerPage: Literal[10, 20, 50]
    density: Literal["comfortable", "compact"]


class SettingsResolution(BaseModel):
    model_config = ConfigDict(extra="forbid")

    highDays: int = Field(default=2, ge=1, le=365)
    mediumDays: int = Field(default=5, ge=1, le=365)
    lowDays: int = Field(default=7, ge=1, le=365)
    reminderIntervalDays: int = Field(default=2, ge=1, le=365)


class AdminSettings(BaseModel):
    model_config = ConfigDict(extra="forbid")

    profile: SettingsProfile
    notifications: SettingsNotifications
    dashboard: SettingsDashboard
    resolution: SettingsResolution = Field(default_factory=SettingsResolution)


def _valid_settings_name(value):
    if not isinstance(value, str):
        return False
    normalized = " ".join(value.split())
    return (
        2 <= len(normalized) <= 60
        and bool(normalized)
        and normalized[0].isalpha()
        and all(char.isalpha() or char in " .'-" for char in normalized)
    )


def _valid_email(value):
    if not isinstance(value, str):
        return False
    try:
        return bool(SettingsProfile(email=value, name="Administrator").email)
    except ValueError:
        return False


def _safe_settings(raw, administrator):
    raw = raw if isinstance(raw, dict) else {}
    profile = raw.get("profile") if isinstance(raw.get("profile"), dict) else {}
    notifications = (
        raw.get("notifications")
        if isinstance(raw.get("notifications"), dict)
        else {}
    )
    dashboard = raw.get("dashboard") if isinstance(raw.get("dashboard"), dict) else {}
    resolution = raw.get("resolution") if isinstance(raw.get("resolution"), dict) else {}
    from app.services.deadline_service import DEFAULT_RESOLUTION_SETTINGS, get_resolution_settings
    deadline_defaults = get_resolution_settings()
    configured_resolution = {
        "highDays": resolution.get("highDays")
        if isinstance(resolution.get("highDays"), int)
        else deadline_defaults["high_days"],
        "mediumDays": resolution.get("mediumDays")
        if isinstance(resolution.get("mediumDays"), int)
        else deadline_defaults["medium_days"],
        "lowDays": resolution.get("lowDays")
        if isinstance(resolution.get("lowDays"), int)
        else deadline_defaults["low_days"],
        "reminderIntervalDays": resolution.get("reminderIntervalDays")
        if isinstance(resolution.get("reminderIntervalDays"), int)
        else deadline_defaults["reminder_interval_days"],
    }

    administrator_profile = (
        administrator.get("profile")
        if isinstance(administrator.get("profile"), dict)
        else {}
    )
    name_candidates = (
        administrator.get("name"),
        administrator_profile.get("name"),
        administrator.get("display_name"),
        administrator.get("full_name"),
        profile.get("name"),
    )
    valid_names = [
        " ".join(value.split())
        for value in name_candidates
        if _valid_settings_name(value)
    ]
    name = next(
        (value for value in valid_names if value.casefold() != "administrator"),
        valid_names[0] if valid_names else DEFAULT_SETTINGS["profile"]["name"],
    )

    email = administrator.get("email", "")

    phone = (
        administrator.get("phone")
        or administrator.get("contact_number")
        or administrator_profile.get("phone")
        or profile.get("phone", "")
    )
    try:
        phone = SettingsProfile(
            name=name,
            email=email,
            phone=phone if isinstance(phone, str) else "",
        ).phone
    except ValueError:
        phone = ""

    return {
        "profile": {"name": name, "email": email, "phone": phone},
        "notifications": {
            key: notifications.get(key)
            if isinstance(notifications.get(key), bool)
            else default
            for key, default in DEFAULT_SETTINGS["notifications"].items()
        },
        "dashboard": {
            "landingPage": dashboard.get("landingPage")
            if dashboard.get("landingPage") in LANDING_PAGES
            else DEFAULT_SETTINGS["dashboard"]["landingPage"],
            "rowsPerPage": dashboard.get("rowsPerPage")
            if dashboard.get("rowsPerPage") in (10, 20, 50)
            else DEFAULT_SETTINGS["dashboard"]["rowsPerPage"],
            "density": dashboard.get("density")
            if dashboard.get("density") in ("comfortable", "compact")
            else DEFAULT_SETTINGS["dashboard"]["density"],
        },
        "resolution": configured_resolution,
    }


def get_admin_settings(admin_id):
    administrator = administrators_collection.find_one(
        {"_id": ObjectId(admin_id)},
        {
            "_id": 0,
            "settings": 1,
            "name": 1,
            "display_name": 1,
            "full_name": 1,
            "profile": 1,
            "email": 1,
            "phone": 1,
            "contact_number": 1,
        },
    )
    if administrator is None:
        raise LookupError("Administrator account was not found.")
    return _safe_settings(administrator.get("settings"), administrator)


def update_admin_settings(admin_id, settings: AdminSettings, admin_email):
    document = settings.model_dump(mode="json")
    document["profile"]["email"] = admin_email
    from app.services.deadline_service import update_resolution_settings
    resolution = document.pop("resolution")
    update_resolution_settings({
        "high_days": resolution["highDays"],
        "medium_days": resolution["mediumDays"],
        "low_days": resolution["lowDays"],
        "reminder_interval_days": resolution["reminderIntervalDays"],
    })
    document["resolution"] = resolution
    result = administrators_collection.update_one(
        {"_id": ObjectId(admin_id)},
        {
            "$set": {
                "settings": document,
                "name": document["profile"]["name"],
                "phone": document["profile"]["phone"],
            }
        },
    )
    if result.matched_count == 0:
        raise LookupError("Administrator account was not found.")
    return document


def _analytics_status(value):
    normalized = str(value or "pending").strip().lower().replace("_", " ")
    if normalized in {"pending", "submitted", "under review"}:
        return "pending"
    if normalized in {"in progress", "in-progress", "assigned"}:
        return "in_progress"
    if normalized == "resolved":
        return "resolved"
    if normalized == "rejected":
        return "rejected"
    return "other"


def _analytics_pipeline():
    category = {
        "$ifNull": [
            "$category",
            {"$ifNull": ["$issue_type", {"$ifNull": ["$issueType", {"$ifNull": ["$type", "Uncategorized"]}]}]},
        ]
    }
    department = {
        "$ifNull": [
            "$assigned_department_name",
            {
                "$ifNull": [
                    "$department_name",
                    {
                        "$ifNull": [
                            "$assigned_department_id",
                            {"$ifNull": ["$department_id", {"$ifNull": ["$department", "Unassigned"]}]},
                        ]
                    },
                ]
            },
        ]
    }
    region = {"$ifNull": ["$region_id", {"$ifNull": ["$region", "Unspecified"]}]}
    priority = {"$ifNull": ["$priority", "Unspecified"]}
    status = {"$ifNull": ["$status", "Pending"]}
    created_at = {
        "$convert": {
            "input": {"$ifNull": ["$created_at", {"$ifNull": ["$createdAt", "$timestamp"]}]},
            "to": "date",
            "onError": None,
            "onNull": None,
        }
    }
    group = lambda expression: [
        {"$group": {"_id": expression, "count": {"$sum": 1}}},
        {"$sort": {"count": -1, "_id": 1}},
    ]
    return [
        {"$addFields": {
            "__category": category,
            "__department": department,
            "__region": region,
            "__priority": priority,
            "__status": status,
            "__created_at": created_at,
        }},
        {
            "$facet": {
                "totals": [{"$count": "count"}],
                "statuses": group("$__status"),
                "categories": group("$__category"),
                "departments": group("$__department"),
                "department_statuses": [
                    {
                        "$group": {
                            "_id": {"department": "$__department", "status": "$__status"},
                            "count": {"$sum": 1},
                        }
                    }
                ],
                "regions": group("$__region"),
                "priorities": group("$__priority"),
                "monthly": [
                    {"$match": {"__created_at": {"$ne": None}}},
                    {
                        "$group": {
                            "_id": {
                                "month": {"$dateToString": {"format": "%Y-%m", "date": "$__created_at"}},
                                "status": "$__status",
                            },
                            "count": {"$sum": 1},
                        }
                    },
                    {"$sort": {"_id.month": 1, "_id.status": 1}},
                ],
            }
        },
    ]


def reports_analytics(
    date_from=None,
    date_to=None,
    department=None,
    status=None,
    include_complaints=False,
):
    query = complaint_service.build_complaint_query(
        date_from=date_from,
        date_to=date_to,
    )
    if status:
        normalized_status = status.strip().lower()
        status_aliases = {
            "pending": ["pending", "submitted", "under review", "under_review"],
            "in progress": ["in progress", "in-progress", "in_progress", "assigned"],
            "resolved": ["resolved"],
            "rejected": ["rejected"],
        }
        aliases = status_aliases.get(normalized_status)
        if aliases:
            status_clause = {
                "$or": [
                    {"status": {"$regex": f"^{re.escape(value)}$", "$options": "i"}}
                    for value in aliases
                ]
            }
        else:
            status_clause = {
                "status": {"$regex": f"^{re.escape(status.strip())}$", "$options": "i"}
            }
        query = {"$and": [query, status_clause]} if query else status_clause
    if department:
        department_fields = (
            "assigned_department_name",
            "department_name",
            "assigned_department_id",
            "department_id",
            "department",
            "assigned_department",
            "department.department_id",
            "department.id",
            "department.department_name",
            "department.name",
            "assigned_department.department_id",
            "assigned_department.id",
            "assigned_department.department_name",
            "assigned_department.name",
        )
        if department.strip().lower() == "unassigned":
            query_clause = {
                "$and": [
                    {field: {"$in": [None, "", "Unassigned"]}}
                    for field in department_fields
                ]
            }
        else:
            department_values = {department.strip()}
            department_record = departments_collection.find_one(
                {
                    "department_name": {
                        "$regex": f"^{re.escape(department.strip())}$",
                        "$options": "i",
                    }
                },
                {"_id": 0, "department_id": 1},
            )
            if department_record and department_record.get("department_id"):
                department_values.add(department_record["department_id"])
            department_record = departments_collection.find_one(
                {"department_id": department.strip()},
                {"_id": 0, "department_name": 1},
            )
            if department_record and department_record.get("department_name"):
                department_values.add(department_record["department_name"])
            query_clause = {
                "$or": [
                    {field: {"$regex": f"^{re.escape(value)}$", "$options": "i"}}
                    for field in department_fields
                    for value in department_values
                ]
            }
        query = {"$and": [query, query_clause]} if query else query_clause

    result = list(complaint_service.complaints_collection.aggregate(
        [{"$match": query}, *_analytics_pipeline()]
    ))
    facets = result[0] if result else {}

    status_counts = {key: 0 for key in ("pending", "in_progress", "resolved", "rejected", "other")}
    for item in facets.get("statuses", []):
        status_counts[_analytics_status(item.get("_id"))] += item.get("count", 0)

    def simple_stats(key, label):
        return [
            {label: item.get("_id") or "Unspecified", "count": item.get("count", 0)}
            for item in facets.get(key, [])
        ]

    department_status_counts = {}
    for item in facets.get("department_statuses", []):
        grouped = item.get("_id") or {}
        department_name = grouped.get("department") or "Unassigned"
        row = department_status_counts.setdefault(
            department_name,
            {"department": department_name, "total": 0, "pending": 0, "in_progress": 0, "resolved": 0},
        )
        count = item.get("count", 0)
        row["total"] += count
        mapped_status = _analytics_status(grouped.get("status"))
        if mapped_status in row:
            row[mapped_status] += count

    department_ids = [
        row["department"]
        for row in department_status_counts.values()
        if isinstance(row["department"], str) and row["department"].upper().startswith("DEP")
    ]
    names = {
        doc["department_id"]: doc.get("department_name")
        for doc in departments_collection.find(
            {"department_id": {"$in": department_ids}},
            {"_id": 0, "department_id": 1, "department_name": 1},
        )
    }
    region_ids = [
        item["region"]
        for item in simple_stats("regions", "region")
        if isinstance(item["region"], str) and item["region"].upper().startswith("REG")
    ]
    region_names = {
        doc["region_id"]: doc.get("region_name")
        for doc in regions_collection.find(
            {"region_id": {"$in": region_ids}},
            {"_id": 0, "region_id": 1, "region_name": 1},
        )
    }
    departments = [
        {
            **row,
            "department": names.get(row["department"], row["department"]),
            "rate": round((row["resolved"] / row["total"]) * 100, 1) if row["total"] else 0,
        }
        for row in department_status_counts.values()
    ]
    departments.sort(key=lambda row: (-row["total"], row["department"]))

    monthly_data = {}
    for item in facets.get("monthly", []):
        key = item.get("_id") or {}
        month = key.get("month")
        if not month:
            continue
        row = monthly_data.setdefault(
            month,
            {"month": month, "total": 0, "pending": 0, "in_progress": 0, "resolved": 0, "other": 0},
        )
        count = item.get("count", 0)
        row["total"] += count
        mapped_status = _analytics_status(key.get("status"))
        row[mapped_status if mapped_status in row else "other"] += count

    total_items = facets.get("totals", [])
    response = {
        "total": total_items[0]["count"] if total_items else 0,
        "statuses": status_counts,
        "categories": simple_stats("categories", "category"),
        "departments": departments,
        "regions": [
            {
                **item,
                "region": region_names.get(item["region"], item["region"]),
            }
            for item in simple_stats("regions", "region")
        ],
        "priorities": simple_stats("priorities", "priority"),
        "monthly": [monthly_data[key] for key in sorted(monthly_data)],
    }
    if include_complaints:
        documents = list(
            complaint_service.complaints_collection.find(query, {"photo": 0}).sort(
                "created_at", -1
            )
        )
        department_names = complaint_service._department_names_for_documents(documents)
        report_rows = []
        for document in documents:
            complaint = complaint_service.serialize_admin_complaint(
                document, department_names=department_names
            )
            report_rows.append(
                {
                    "id": complaint["id"],
                    "category": complaint["category"],
                    "location": complaint["location"],
                    "department": complaint["department_name"] or "Unassigned",
                    "assigned_officer_name": complaint["assigned_officer_name"],
                    "priority": complaint["priority"],
                    "status": complaint["status"],
                    "submission_date": complaint["created_at"],
                }
            )
        response["complaints"] = report_rows
    return response


def ensure_notification_indexes():
    global _notification_indexes_ready
    if _notification_indexes_ready:
        return
    with _notification_indexes_lock:
        if _notification_indexes_ready:
            return
        notifications_collection.create_index(
            [("admin_id", 1), ("event_key", 1)],
            unique=True,
            name="admin_notifications_event_unique",
        )
        notifications_collection.create_index(
            [("admin_id", 1), ("created_at", DESCENDING)],
            name="admin_notifications_created_at_desc",
        )
        _notification_indexes_ready = True


def create_admin_notification(
    *,
    admin_id,
    event_key,
    notification_type,
    title,
    message,
    complaint_id,
    created_at,
    location=None,
    severity=None,
    priority=None,
    officer_name=None,
    resolution_image_url=None,
    department=None,
    resolution_deadline=None,
    issue_category=None,
    submission_date=None,
    current_status=None,
    overdue_duration=None,
):
    ensure_notification_indexes()
    if isinstance(created_at, str):
        try:
            created_at = datetime.fromisoformat(created_at.replace("Z", "+00:00"))
        except ValueError:
            created_at = None
    try:
        result = notifications_collection.update_one(
            {"admin_id": admin_id, "event_key": event_key},
            {
                "$setOnInsert": {
                    "admin_id": admin_id,
                    "event_key": event_key,
                    "type": notification_type,
                    "title": title,
                    "message": message,
                    "complaint_id": complaint_id,
                    "created_at": created_at or datetime.now(timezone.utc),
                    "read_at": None,
                    "location": location,
                    "severity": severity,
                    "priority": priority,
                    "officer_name": officer_name,
                    "resolution_image_url": resolution_image_url,
                    "department": department,
                    "resolution_deadline": resolution_deadline,
                    "issue_category": issue_category,
                    "submission_date": submission_date,
                    "current_status": current_status,
                    "overdue_duration": overdue_duration,
                }
            },
            upsert=True,
        )
    except DuplicateKeyError:
        # A concurrent request already created this unique event.
        logger.debug("Administrator notification event already exists: %s", event_key)
        return False
    return result.upserted_id is not None


def _serialize_notification(document):
    created_at = document.get("created_at")
    read_at = document.get("read_at")
    return {
        "id": str(document["_id"]),
        "type": document.get("type", "admin_event"),
        "title": document.get("title", ""),
        "message": document.get("message", ""),
        "complaint_id": document.get("complaint_id"),
        "created_at": created_at.isoformat() if isinstance(created_at, datetime) else None,
        "read_at": read_at.isoformat() if isinstance(read_at, datetime) else None,
        "location": document.get("location"),
        "severity": document.get("severity"),
        "priority": document.get("priority"),
        "officer_name": document.get("officer_name"),
        "resolution_image_url": document.get("resolution_image_url"),
        "department": document.get("department"),
        "resolution_deadline": (
            document["resolution_deadline"].isoformat()
            if isinstance(document.get("resolution_deadline"), datetime)
            else document.get("resolution_deadline")
        ),
        "issue_category": document.get("issue_category"),
        "submission_date": (
            document["submission_date"].isoformat()
            if isinstance(document.get("submission_date"), datetime)
            else document.get("submission_date")
        ),
        "current_status": document.get("current_status"),
        "overdue_duration": document.get("overdue_duration"),
    }


def list_admin_notifications(admin_id, limit=50):
    ensure_notification_indexes()
    items = [
        _serialize_notification(item)
        for item in notifications_collection.find(
            {"admin_id": admin_id},
            {"admin_id": 0, "event_key": 0},
        ).sort("created_at", DESCENDING).limit(limit)
    ]
    unread_count = notifications_collection.count_documents(
        {"admin_id": admin_id, "read_at": None}
    )
    return {"items": items, "unread_count": unread_count}


def mark_admin_notification_read(admin_id, notification_id):
    ensure_notification_indexes()
    try:
        object_id = ObjectId(notification_id)
    except (InvalidId, TypeError) as exc:
        raise InvalidNotificationIdError("Notification ID is invalid.") from exc
    notification_filter = {"_id": object_id, "admin_id": admin_id}
    document = notifications_collection.find_one(notification_filter)
    if document is None:
        raise NotificationNotFoundError("Notification not found.")
    if document.get("read_at") is None:
        notifications_collection.update_one(
            notification_filter,
            {"$set": {"read_at": datetime.now(timezone.utc)}},
        )
        document = notifications_collection.find_one(notification_filter)
    return _serialize_notification(document)


def mark_admin_notification_unread(admin_id, notification_id):
    ensure_notification_indexes()
    try:
        object_id = ObjectId(notification_id)
    except (InvalidId, TypeError) as exc:
        raise InvalidNotificationIdError("Notification ID is invalid.") from exc
    notification_filter = {"_id": object_id, "admin_id": admin_id}
    document = notifications_collection.find_one(notification_filter)
    if document is None:
        raise NotificationNotFoundError("Notification not found.")
    notifications_collection.update_one(
        notification_filter,
        {"$set": {"read_at": None}},
    )
    document = notifications_collection.find_one(notification_filter)
    return _serialize_notification(document)


def mark_all_admin_notifications_read(admin_id):
    ensure_notification_indexes()
    now = datetime.now(timezone.utc)
    result = notifications_collection.update_many(
        {"admin_id": admin_id, "read_at": None},
        {"$set": {"read_at": now}},
    )
    return {"updated_count": result.modified_count}
