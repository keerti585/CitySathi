import re
from datetime import datetime, timezone

from pymongo.errors import DuplicateKeyError

from app.db.mongodb import database

departments_collection = database["departments"]
users_collection = database["users"]
complaints_collection = database["complaints"]

_indexes_ready = False


class DepartmentNotFoundError(Exception):
    pass


class DepartmentConflictError(Exception):
    pass


class DepartmentInUseError(Exception):
    def __init__(self, active_officers: int, active_complaints: int):
        self.active_officers = active_officers
        self.active_complaints = active_complaints
        super().__init__(
            "Department cannot be deleted while it has "
            f"{active_officers} active officer(s) or "
            f"{active_complaints} active assigned complaint(s)."
        )


def _normalize(value: str) -> str:
    return " ".join(value.strip().split())


def ensure_department_indexes() -> None:
    global _indexes_ready
    if _indexes_ready:
        return

    departments_collection.create_index(
        [("department_id", 1)],
        unique=True,
        name="departments_id_unique",
    )
    departments_collection.create_index(
        [("department_name_key", 1)],
        unique=True,
        name="departments_name_unique",
    )
    departments_collection.create_index(
        [("department_code_key", 1)],
        unique=True,
        name="departments_code_unique",
    )
    _indexes_ready = True


def _active_officer_query(department: dict) -> dict:
    return {
        "$and": [
            _department_officer_query(department),
            {"is_active": {"$ne": False}},
            {"status": {"$not": re.compile(r"^inactive$", re.IGNORECASE)}},
        ],
    }


def _department_officer_query(department: dict) -> dict:
    return {
        "role": "officer",
        "$or": [
            {"department_id": department["department_id"]},
            {"departmentId": department["department_id"]},
            {"department": department["department_name"]},
            {"department_name": department["department_name"]},
            {"department_code": department["department_code"]},
        ],
    }


def _active_complaint_query(department: dict, officer_ids: list) -> dict:
    assignments = [
        {"department_id": department["department_id"]},
        {"departmentId": department["department_id"]},
        {"assigned_department_id": department["department_id"]},
        {"department_name": department["department_name"]},
        {"department": department["department_name"]},
        {"assigned_department": department["department_name"]},
        {"department_code": department["department_code"]},
    ]
    if officer_ids:
        assignments.extend([
            {"assigned_officer_id": {"$in": officer_ids}},
            {"assignedOfficerId": {"$in": officer_ids}},
            {"assigned_to": {"$in": officer_ids}},
            {"assignedToId": {"$in": officer_ids}},
        ])

    return {
        "$and": [
            {"$or": assignments},
            {"status": {"$not": re.compile(
                r"^(resolved|completed|closed|cancelled)$",
                re.IGNORECASE,
            )}},
        ],
    }


def _serialize_department(department: dict) -> dict:
    all_officer_query = _department_officer_query(department)
    active_officer_query = _active_officer_query(department)
    active_officers = users_collection.count_documents(active_officer_query)
    officers = users_collection.count_documents(all_officer_query)
    officer_records = list(users_collection.find(all_officer_query, {"_id": 1, "officer_id": 1}))
    officer_ids = [record["_id"] for record in officer_records]
    officer_ids.extend(str(record["_id"]) for record in officer_records)
    officer_ids.extend(
        record["officer_id"]
        for record in officer_records
        if record.get("officer_id")
    )
    active_complaints = complaints_collection.count_documents(
        _active_complaint_query(department, officer_ids)
    )

    result = {
        "department_id": department["department_id"],
        "department_name": department["department_name"],
        "department_code": department["department_code"],
        "description": department.get("description", ""),
        "contact_email": department.get("contact_email", ""),
        "contact_phone": department.get("contact_phone", ""),
        "is_active": department.get("is_active", True),
        "created_at": department["created_at"],
        "updated_at": department["updated_at"],
        "officer_count": officers,
        "active_officer_count": active_officers,
        "active_assigned_complaint_count": active_complaints,
    }
    return result


def list_departments() -> list:
    ensure_department_indexes()
    return [
        _serialize_department(item)
        for item in departments_collection.find().sort("department_name", 1)
    ]


def get_department(department_id: str) -> dict:
    ensure_department_indexes()
    department = departments_collection.find_one({"department_id": department_id})
    if not department:
        raise DepartmentNotFoundError("Department not found.")
    return _serialize_department(department)


def create_department(values: dict) -> dict:
    ensure_department_indexes()
    now = datetime.now(timezone.utc)
    name = _normalize(values["department_name"])
    code = _normalize(values["department_code"]).upper()
    department = {
        "department_id": _normalize(values["department_id"]).upper(),
        "department_name": name,
        "department_name_key": name.casefold(),
        "department_code": code,
        "department_code_key": code.casefold(),
        "description": _normalize(values.get("description", "")),
        "contact_email": _normalize(values.get("contact_email", "")).lower(),
        "contact_phone": _normalize(values.get("contact_phone", "")),
        "is_active": values.get("is_active", True),
        "created_at": now,
        "updated_at": now,
    }

    try:
        departments_collection.insert_one(department)
    except DuplicateKeyError as exc:
        raise DepartmentConflictError(
            "A department with this ID, name, or code already exists."
        ) from exc

    return _serialize_department(department)


def update_department(department_id: str, values: dict) -> dict:
    ensure_department_indexes()
    department = departments_collection.find_one({"department_id": department_id})
    if not department:
        raise DepartmentNotFoundError("Department not found.")

    updates = {}
    if "department_name" in values:
        name = _normalize(values["department_name"])
        updates["department_name"] = name
        updates["department_name_key"] = name.casefold()
    if "department_code" in values:
        code = _normalize(values["department_code"]).upper()
        updates["department_code"] = code
        updates["department_code_key"] = code.casefold()
    for field in ("description", "contact_email", "contact_phone", "is_active"):
        if field in values:
            updates[field] = values[field]
    if "description" in updates:
        updates["description"] = _normalize(updates["description"])
    if "contact_email" in updates:
        updates["contact_email"] = (
            _normalize(updates["contact_email"]).lower()
            if updates["contact_email"] is not None
            else ""
        )
    if "contact_phone" in updates:
        updates["contact_phone"] = _normalize(updates["contact_phone"])
    updates["updated_at"] = datetime.now(timezone.utc)

    try:
        departments_collection.update_one(
            {"department_id": department_id},
            {"$set": updates},
        )
    except DuplicateKeyError as exc:
        raise DepartmentConflictError(
            "A department with this name or code already exists."
        ) from exc

    department.update(updates)
    return _serialize_department(department)


def delete_department(department_id: str) -> None:
    ensure_department_indexes()
    department = departments_collection.find_one({"department_id": department_id})
    if not department:
        raise DepartmentNotFoundError("Department not found.")

    active_officers = users_collection.count_documents(
        _active_officer_query(department)
    )
    officer_records = list(users_collection.find(
        _department_officer_query(department),
        {"_id": 1, "officer_id": 1},
    ))
    officer_ids = [record["_id"] for record in officer_records]
    officer_ids.extend(str(record["_id"]) for record in officer_records)
    officer_ids.extend(
        record["officer_id"]
        for record in officer_records
        if record.get("officer_id")
    )

    active_complaints = complaints_collection.count_documents(
        _active_complaint_query(department, officer_ids)
    )

    if active_officers or active_complaints:
        raise DepartmentInUseError(active_officers, active_complaints)

    departments_collection.delete_one({"department_id": department_id})
