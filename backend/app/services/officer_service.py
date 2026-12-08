import hmac
import logging
import re
import threading
from datetime import datetime, timedelta, timezone

from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

from app.db.mongodb import database
from app.services.otp_service import (
    generate_otp,
    hash_otp,
)

logger = logging.getLogger(__name__)

officers_collection = database["officers"]
departments_collection = database["departments"]
regions_collection = database["regions"]
counters_collection = database["counters"]

OFFICER_ID_OFFSET = 1000
DEPARTMENT_ID_PATTERN = re.compile(r"^DEP\d{4,}$")
REGION_ID_PATTERN = re.compile(r"^REG\d{4,}$")
OFFICER_ID_PATTERN = re.compile(r"^OFF\d{4,}$")
PHONE_NUMBER_PATTERN = re.compile(r"^[6-9]\d{9}$")
OFFICER_SETUP_CODE_PURPOSE = "officer_setup_v1"
OFFICER_SETUP_CODE_EXPIRY = timedelta(hours=24)
MAX_SETUP_CODE_ATTEMPTS = 5

_indexes_ready = False
_indexes_lock = threading.Lock()


class InvalidOfficerNameError(ValueError):
    pass


class InvalidDepartmentIdError(ValueError):
    pass


class OfficerDepartmentNotFoundError(LookupError):
    pass


class InactiveOfficerDepartmentError(ValueError):
    pass


class InvalidOfficerRegionIdError(ValueError):
    pass


class OfficerRegionNotFoundError(LookupError):
    pass


class InactiveOfficerRegionError(ValueError):
    pass


class InvalidOfficerPhoneNumberError(ValueError):
    pass


class DuplicateOfficerEmailError(ValueError):
    pass


class InvalidOfficerIdError(ValueError):
    pass


class OfficerNotFoundError(LookupError):
    pass


class InvalidOfficerSetupCredentialsError(ValueError):
    pass


class ExpiredOfficerSetupCodeError(ValueError):
    pass


class UsedOfficerSetupCodeError(ValueError):
    pass


class OfficerSetupAttemptsExceededError(ValueError):
    pass


class OfficerNotEligibleForSetupError(ValueError):
    pass


def ensure_officer_indexes() -> None:
    global _indexes_ready

    if _indexes_ready:
        return

    with _indexes_lock:
        if _indexes_ready:
            return

        officers_collection.create_index(
            [("officer_id", ASCENDING)],
            unique=True,
            name="officers_id_unique",
        )
        officers_collection.create_index(
            [("email", ASCENDING)],
            unique=True,
            name="officers_email_unique",
        )
        officers_collection.create_index(
            [("department_id", ASCENDING)],
            name="officers_department_id",
        )
        officers_collection.create_index(
            [("region_id", ASCENDING)],
            name="officers_region_id",
        )
        officers_collection.create_index(
            [("status", ASCENDING), ("created_at", DESCENDING)],
            name="officers_status_created_at_desc",
        )
        _indexes_ready = True


def normalize_officer_name(value: str) -> str:
    name = " ".join(value.split())
    if not name:
        raise InvalidOfficerNameError("Officer name is required.")
    return name


def _normalize_email(value: str) -> str:
    email = value.strip().lower()
    if not email:
        raise ValueError("Officer email is required.")
    return email


def _validate_department(department_id: str) -> str:
    normalized_id = department_id.strip().upper()
    if not DEPARTMENT_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidDepartmentIdError("Department ID format is invalid.")

    department = departments_collection.find_one(
        {"department_id": normalized_id}
    )
    if department is None:
        raise OfficerDepartmentNotFoundError("Department not found.")
    if department.get("status") != "active":
        raise InactiveOfficerDepartmentError(
            "Officers can only be assigned to active departments."
        )
    return normalized_id


def _validate_region(region_id: str) -> str:
    normalized_id = region_id.strip().upper()
    if not REGION_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidOfficerRegionIdError("Region ID format is invalid.")

    region = regions_collection.find_one({"region_id": normalized_id})
    if region is None:
        raise OfficerRegionNotFoundError("Region not found.")
    if region.get("status") != "active":
        raise InactiveOfficerRegionError(
            "Officers can only be assigned to active regions."
        )
    return normalized_id


def _normalize_phone_number(value: str) -> str:
    phone_number = value.strip()
    if not PHONE_NUMBER_PATTERN.fullmatch(phone_number):
        raise InvalidOfficerPhoneNumberError(
            "Phone number must be 10 digits and start with 6, 7, 8, or 9."
        )
    return phone_number


def _allocate_officer_id() -> str:
    counter_key = {"_id": "officer_id"}
    increment = {"$inc": {"sequence": 1}}

    try:
        counter = counters_collection.find_one_and_update(
            counter_key,
            increment,
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        counter = counters_collection.find_one_and_update(
            counter_key,
            increment,
            upsert=False,
            return_document=ReturnDocument.AFTER,
        )

    if counter is None:
        raise PyMongoError("Officer ID counter could not be allocated.")
    return f"OFF{OFFICER_ID_OFFSET + counter['sequence']}"


def create_officer(
    name: str,
    email: str,
    phone_number: str,
    department_id: str,
    region_id: str,
    created_by_admin_id: str,
) -> dict:
    ensure_officer_indexes()

    normalized_name = normalize_officer_name(name)
    normalized_email = _normalize_email(email)
    normalized_phone_number = _normalize_phone_number(phone_number)
    normalized_department_id = _validate_department(department_id)
    normalized_region_id = _validate_region(region_id)

    if officers_collection.find_one({"email": normalized_email}, {"_id": 1}):
        raise DuplicateOfficerEmailError(
            "An officer with this email already exists."
        )

    officer_id = _allocate_officer_id()
    setup_code = generate_otp()
    now = datetime.now(timezone.utc)
    setup_code_expires_at = now + OFFICER_SETUP_CODE_EXPIRY
    setup_code_hash = hash_otp(
        normalized_email,
        setup_code,
        OFFICER_SETUP_CODE_PURPOSE,
    )

    officer = {
        "officer_id": officer_id,
        "name": normalized_name,
        "email": normalized_email,
        "phone_number": normalized_phone_number,
        "department_id": normalized_department_id,
        "region_id": normalized_region_id,
        "setup_code_hash": setup_code_hash,
        "setup_code_created_at": now,
        "setup_code_expires_at": setup_code_expires_at,
        "setup_code_used": False,
        "setup_code_used_at": None,
        "setup_code_attempts": 0,
        "password_hash": None,
        "password_set_at": None,
        "status": "pending_setup",
        "is_active": True,
        "created_at": now,
        "updated_at": now,
        "created_by_admin_id": str(created_by_admin_id),
    }

    try:
        officers_collection.insert_one(officer)
    except DuplicateKeyError as exc:
        if officers_collection.find_one(
            {"email": normalized_email},
            {"_id": 1},
        ):
            raise DuplicateOfficerEmailError(
                "An officer with this email already exists."
            ) from exc
        raise

    return {
        "officer_id": officer_id,
        "setup_code": setup_code,
        "name": normalized_name,
        "email": normalized_email,
        "phone_number": normalized_phone_number,
        "department_id": normalized_department_id,
        "region_id": normalized_region_id,
        "status": "pending_setup",
        "is_active": True,
        "setup_code_expires_at": setup_code_expires_at,
    }


def _validate_officer_id(officer_id: str) -> str:
    normalized_id = officer_id.strip().upper()
    if not OFFICER_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidOfficerIdError("Officer ID format is invalid.")
    return normalized_id


def _officer_is_active(officer: dict) -> bool:
    value = officer.get("is_active")
    if isinstance(value, bool):
        return value
    return officer.get("status") != "inactive"


def _serialize_officer(
    officer: dict,
    department_name: str | None = None,
    region_name: str | None = None,
) -> dict:
    return {
        "officer_id": officer.get("officer_id"),
        "name": officer.get("name"),
        "email": officer.get("email"),
        "phone_number": officer.get("phone_number"),
        "department_id": officer.get("department_id"),
        "department_name": department_name,
        "region_id": officer.get("region_id"),
        "region_name": region_name,
        "status": officer.get("status"),
        "is_active": _officer_is_active(officer),
        "created_at": officer.get("created_at"),
    }


def get_officer(officer_id: str) -> dict:
    normalized_id = _validate_officer_id(officer_id)
    officer = officers_collection.find_one({"officer_id": normalized_id})
    if officer is None:
        raise OfficerNotFoundError("Officer not found.")

    department = departments_collection.find_one(
        {"department_id": officer.get("department_id")},
        {"_id": 0, "department_name": 1},
    )
    region = regions_collection.find_one(
        {"region_id": officer.get("region_id")},
        {"_id": 0, "region_name": 1},
    )
    return _serialize_officer(
        officer,
        department.get("department_name") if department else None,
        region.get("region_name") if region else None,
    )


def update_officer(
    officer_id: str,
    name: str,
    email: str,
    phone_number: str,
    department_id: str,
    region_id: str,
) -> dict:
    ensure_officer_indexes()
    normalized_id = _validate_officer_id(officer_id)
    normalized_name = normalize_officer_name(name)
    normalized_email = _normalize_email(email)
    normalized_phone_number = _normalize_phone_number(phone_number)
    normalized_department_id = _validate_department(department_id)
    normalized_region_id = _validate_region(region_id)

    existing = officers_collection.find_one({"officer_id": normalized_id})
    if existing is None:
        raise OfficerNotFoundError("Officer not found.")
    duplicate = officers_collection.find_one({"email": normalized_email})
    if duplicate is not None and duplicate.get("officer_id") != normalized_id:
        raise DuplicateOfficerEmailError(
            "An officer with this email already exists."
        )

    try:
        result = officers_collection.update_one(
            {"officer_id": normalized_id},
            {
                "$set": {
                    "name": normalized_name,
                    "email": normalized_email,
                    "phone_number": normalized_phone_number,
                    "department_id": normalized_department_id,
                    "region_id": normalized_region_id,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
    except DuplicateKeyError as exc:
        duplicate = officers_collection.find_one({"email": normalized_email})
        if duplicate is not None and duplicate.get("officer_id") != normalized_id:
            raise DuplicateOfficerEmailError(
                "An officer with this email already exists."
            ) from exc
        raise

    if result.matched_count != 1:
        raise OfficerNotFoundError("Officer not found.")
    return get_officer(normalized_id)


def update_officer_availability(officer_id: str, is_active: bool) -> dict:
    normalized_id = _validate_officer_id(officer_id)
    result = officers_collection.update_one(
        {"officer_id": normalized_id},
        {
            "$set": {
                "is_active": is_active,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    if result.matched_count != 1:
        raise OfficerNotFoundError("Officer not found.")
    return get_officer(normalized_id)


def list_officers() -> list[dict]:
    officer_projection = {
        "_id": 0,
        "officer_id": 1,
        "name": 1,
        "email": 1,
        "phone_number": 1,
        "department_id": 1,
        "region_id": 1,
        "status": 1,
        "is_active": 1,
        "created_at": 1,
    }
    officers = list(officers_collection.find({}, officer_projection))
    department_ids = {
        officer["department_id"]
        for officer in officers
        if isinstance(officer.get("department_id"), str)
    }
    region_ids = {
        officer["region_id"]
        for officer in officers
        if isinstance(officer.get("region_id"), str)
    }

    departments = {
        department["department_id"]: department.get("department_name")
        for department in departments_collection.find(
            {"department_id": {"$in": list(department_ids)}},
            {"_id": 0, "department_id": 1, "department_name": 1},
        )
        if isinstance(department.get("department_id"), str)
    }
    regions = {
        region["region_id"]: region.get("region_name")
        for region in regions_collection.find(
            {"region_id": {"$in": list(region_ids)}},
            {"_id": 0, "region_id": 1, "region_name": 1},
        )
        if isinstance(region.get("region_id"), str)
    }

    return [
        _serialize_officer(
            officer,
            departments.get(officer.get("department_id")),
            regions.get(officer.get("region_id")),
        )
        for officer in officers
    ]


def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _validate_setup_state(officer: dict, now: datetime) -> None:
    if officer.get("setup_code_used") is True:
        raise UsedOfficerSetupCodeError("Setup code has already been used.")
    if officer.get("status") != "pending_setup":
        raise OfficerNotEligibleForSetupError(
            "Officer is not eligible for setup."
        )

    expires_at = officer.get("setup_code_expires_at")
    if not isinstance(expires_at, datetime) or _as_utc(expires_at) <= now:
        raise ExpiredOfficerSetupCodeError("Setup code has expired.")

    attempts = officer.get("setup_code_attempts")
    if not isinstance(attempts, int) or attempts >= MAX_SETUP_CODE_ATTEMPTS:
        raise OfficerSetupAttemptsExceededError(
            "Maximum setup-code attempts exceeded."
        )


def verify_officer_setup_code(officer_id: str, setup_code: str) -> str:
    normalized_id = officer_id.strip().upper()
    if not OFFICER_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidOfficerSetupCredentialsError(
            "Invalid Officer ID or setup code."
        )
    if not re.fullmatch(r"\d{6}", setup_code):
        raise InvalidOfficerSetupCredentialsError(
            "Invalid Officer ID or setup code."
        )

    officer = officers_collection.find_one({"officer_id": normalized_id})
    if officer is None:
        raise InvalidOfficerSetupCredentialsError(
            "Invalid Officer ID or setup code."
        )

    stored_hash = officer.get("setup_code_hash")
    email = officer.get("email")
    if not isinstance(stored_hash, str) or not isinstance(email, str):
        raise InvalidOfficerSetupCredentialsError(
            "Invalid Officer ID or setup code."
        )

    supplied_hash = hash_otp(
        email,
        setup_code,
        OFFICER_SETUP_CODE_PURPOSE,
    )
    if not hmac.compare_digest(stored_hash, supplied_hash):
        now = datetime.now(timezone.utc)
        attempt = officers_collection.update_one(
            {
                "_id": officer["_id"],
                "officer_id": normalized_id,
                "status": "pending_setup",
                "setup_code_used": False,
                "setup_code_hash": stored_hash,
                "setup_code_expires_at": {"$gt": now},
                "setup_code_attempts": {"$lt": MAX_SETUP_CODE_ATTEMPTS},
            },
            {
                "$inc": {"setup_code_attempts": 1},
                "$set": {"updated_at": now},
            },
        )
        if attempt.matched_count == 1:
            updated = officers_collection.find_one({"_id": officer["_id"]})
            if (
                updated is not None
                and updated.get("setup_code_attempts", 0)
                >= MAX_SETUP_CODE_ATTEMPTS
            ):
                raise OfficerSetupAttemptsExceededError(
                    "Maximum setup-code attempts exceeded."
                )
        raise InvalidOfficerSetupCredentialsError(
            "Invalid Officer ID or setup code."
        )

    now = datetime.now(timezone.utc)
    _validate_setup_state(officer, now)

    result = officers_collection.update_one(
        {
            "_id": officer["_id"],
            "officer_id": normalized_id,
            "setup_code_hash": stored_hash,
            "status": "pending_setup",
            "setup_code_used": False,
            "setup_code_expires_at": {"$gt": now},
            "setup_code_attempts": {"$lt": MAX_SETUP_CODE_ATTEMPTS},
        },
        {
            "$set": {
                "setup_code_used": True,
                "setup_code_used_at": now,
                "updated_at": now,
            }
        },
    )
    if result.matched_count != 1:
        current = officers_collection.find_one({"_id": officer["_id"]})
        if (
            current is not None
            and current.get("setup_code_hash") == stored_hash
        ):
            _validate_setup_state(current, datetime.now(timezone.utc))
        raise InvalidOfficerSetupCredentialsError(
            "Invalid Officer ID or setup code."
        )

    return normalized_id
