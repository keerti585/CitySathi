import logging
import re
import threading
from datetime import datetime, timezone

from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.collation import Collation
from pymongo.errors import DuplicateKeyError, PyMongoError

from app.db.mongodb import database

logger = logging.getLogger(__name__)

departments_collection = database["departments"]
counters_collection = database["counters"]

DEPARTMENT_ID_PATTERN = re.compile(r"^DEP\d{4,}$")
DEPARTMENT_ID_OFFSET = 1000
DEPARTMENT_NAME_COLLATION = Collation(locale="en", strength=2)
SUPPORTED_AI_CATEGORIES = {
    "pothole",
    "garbage",
    "streetlight",
    "water_issue",
}

_indexes_ready = False
_indexes_lock = threading.Lock()


class InvalidDepartmentIdError(ValueError):
    pass


class DepartmentNotFoundError(LookupError):
    pass


class DuplicateDepartmentNameError(ValueError):
    pass


class DepartmentCategoryConflictError(ValueError):
    pass


def ensure_department_indexes():
    global _indexes_ready

    if _indexes_ready:
        return

    with _indexes_lock:
        if _indexes_ready:
            return

        departments_collection.create_index(
            [("department_id", ASCENDING)],
            unique=True,
            name="departments_id_unique",
        )
        departments_collection.create_index(
            [("department_name_key", ASCENDING)],
            unique=True,
            name="departments_name_unique",
        )
        departments_collection.create_index(
            [("created_at", DESCENDING)],
            name="departments_created_at_desc",
        )
        _indexes_ready = True


def normalize_department_name(value: str) -> str:
    name = " ".join(value.split())
    if not name:
        raise ValueError("Department name is required.")
    return name


def _department_name_key(name: str) -> str:
    return name.casefold()


def _department_code_missing_filter() -> dict:
    return {
        "$or": [
            {"department_code_key": {"$exists": False}},
            {"department_code_key": None},
        ]
    }


def backfill_department_code_keys() -> int:
    """Backfill missing code keys only when explicitly invoked."""
    updated_count = 0

    for department in departments_collection.find(
        _department_code_missing_filter(),
        {"_id": 1, "department_id": 1},
    ):
        department_id = department.get("department_id")
        if not isinstance(department_id, str) or not department_id:
            raise ValueError(
                "Cannot backfill department code without a valid department ID."
            )

        result = departments_collection.update_one(
            {
                "_id": department["_id"],
                "department_id": department_id,
                **_department_code_missing_filter(),
            },
            {"$set": {"department_code_key": department_id}},
        )
        updated_count += result.modified_count

    return updated_count


def _department_name_exists(
    name: str,
    exclude_department_id: str | None = None,
) -> bool:
    department_id_filter = (
        {"department_id": {"$ne": exclude_department_id}}
        if exclude_department_id is not None
        else {}
    )
    name_key = _department_name_key(name)
    if departments_collection.find_one(
        {"department_name_key": name_key, **department_id_filter}
    ):
        return True

    # Also detect records created before department_name_key was maintained.
    return departments_collection.find_one(
        {"department_name": name, **department_id_filter},
        collation=DEPARTMENT_NAME_COLLATION,
    ) is not None


def allocate_department_id() -> str:
    counter_key = {"_id": "department_id"}
    increment = {"$inc": {"sequence": 1}}
    try:
        counter = counters_collection.find_one_and_update(
            counter_key,
            increment,
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        # Another process may have inserted the counter during the first upsert.
        counter = counters_collection.find_one_and_update(
            counter_key,
            increment,
            upsert=False,
            return_document=ReturnDocument.AFTER,
        )
    if counter is None:
        raise PyMongoError("Department ID counter could not be allocated.")
    return f"DEP{DEPARTMENT_ID_OFFSET + counter['sequence']}"


def _validate_department_id(department_id: str) -> str:
    normalized_id = department_id.strip().upper()
    if not DEPARTMENT_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidDepartmentIdError("Department ID format is invalid.")
    return normalized_id


def _serialize_department(department: dict) -> dict:
    return {
        "_id": str(department["_id"]),
        "department_id": department["department_id"],
        "department_name": department["department_name"],
        "description": department.get("description"),
        "status": department["status"],
        "ai_categories": department.get("ai_categories", []),
        "created_at": department["created_at"],
        "updated_at": department["updated_at"],
    }


def create_department(department_name: str, description: str | None) -> dict:
    ensure_department_indexes()
    name = normalize_department_name(department_name)

    if _department_name_exists(name):
        raise DuplicateDepartmentNameError("A department with this name already exists.")

    department_id = allocate_department_id()
    now = datetime.now(timezone.utc)
    department = {
        "department_id": department_id,
        "department_code_key": department_id,
        "department_name": name,
        "department_name_key": _department_name_key(name),
        "description": description,
        "ai_categories": [],
        "status": "active",
        "created_at": now,
        "updated_at": now,
    }

    try:
        result = departments_collection.insert_one(department)
    except DuplicateKeyError as exc:
        if _department_name_exists(name):
            raise DuplicateDepartmentNameError(
                "A department with this name already exists."
            ) from exc
        logger.exception("Department ID uniqueness constraint was violated.")
        raise

    department["_id"] = result.inserted_id
    return _serialize_department(department)


def list_departments() -> list[dict]:
    ensure_department_indexes()
    departments = departments_collection.find({}).sort("created_at", DESCENDING)
    return [_serialize_department(department) for department in departments]


def get_department(department_id: str) -> dict:
    ensure_department_indexes()
    normalized_id = _validate_department_id(department_id)
    department = departments_collection.find_one({"department_id": normalized_id})
    if department is None:
        raise DepartmentNotFoundError("Department not found.")
    return _serialize_department(department)


def update_department(
    department_id: str,
    department_name: str,
    description: str | None,
) -> dict:
    ensure_department_indexes()
    normalized_id = _validate_department_id(department_id)
    name = normalize_department_name(department_name)

    current = departments_collection.find_one({"department_id": normalized_id})
    if current is None:
        raise DepartmentNotFoundError("Department not found.")

    if _department_name_exists(name, normalized_id):
        raise DuplicateDepartmentNameError("A department with this name already exists.")

    try:
        departments_collection.update_one(
            {"department_id": normalized_id},
            {
                "$set": {
                    "department_name": name,
                    "department_name_key": _department_name_key(name),
                    "description": description,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
    except DuplicateKeyError as exc:
        if _department_name_exists(name, normalized_id):
            raise DuplicateDepartmentNameError(
                "A department with this name already exists."
            ) from exc
        logger.exception("Department name uniqueness constraint was violated.")
        raise

    updated = departments_collection.find_one({"department_id": normalized_id})
    if updated is None:
        raise DepartmentNotFoundError("Department not found.")
    return _serialize_department(updated)


def update_department_status(department_id: str, status: str) -> dict:
    ensure_department_indexes()
    normalized_id = _validate_department_id(department_id)
    result = departments_collection.update_one(
        {"department_id": normalized_id},
        {
            "$set": {
                "status": status,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    if result.matched_count == 0:
        raise DepartmentNotFoundError("Department not found.")

    department = departments_collection.find_one({"department_id": normalized_id})
    if department is None:
        raise DepartmentNotFoundError("Department not found.")
    return _serialize_department(department)


def update_department_ai_categories(
    department_id: str,
    ai_categories: list[str],
) -> dict:
    ensure_department_indexes()
    normalized_id = _validate_department_id(department_id)
    if len(ai_categories) != len(set(ai_categories)) or any(
        category not in SUPPORTED_AI_CATEGORIES for category in ai_categories
    ):
        raise ValueError("AI categories contain an unsupported or duplicate value.")

    department = departments_collection.find_one(
        {"department_id": normalized_id}
    )
    if department is None:
        raise DepartmentNotFoundError("Department not found.")

    for category in ai_categories:
        conflict = departments_collection.find_one(
            {
                "department_id": {"$ne": normalized_id},
                "ai_categories": category,
            },
            {"_id": 0, "department_name": 1},
        )
        if conflict is not None:
            raise DepartmentCategoryConflictError(
                f"The {category} category is already mapped to another active department."
            )

    departments_collection.update_one(
        {"department_id": normalized_id},
        {
            "$set": {
                "ai_categories": ai_categories,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    updated = departments_collection.find_one(
        {"department_id": normalized_id}
    )
    if updated is None:
        raise DepartmentNotFoundError("Department not found.")
    return _serialize_department(updated)
