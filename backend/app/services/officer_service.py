import hashlib
import hmac
import logging
import os
import re
import secrets
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError
from pwdlib import PasswordHash

from app.db.mongodb import database
from app.services.otp_service import generate_otp, hash_otp
from app.services.officer_security_services import (
    OfficerSecurityDependencyUnavailable,
    get_officer_security_store,
)

logger = logging.getLogger(__name__)

officers_collection = database["officers"]
departments_collection = database["departments"]
regions_collection = database["regions"]
counters_collection = database["counters"]

password_hash = PasswordHash.recommended()

_indexes_ready = False

OFFICER_ID_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9_-]{2,31}$")
ACTIVATION_CODE_PATTERN = re.compile(r"^[A-Za-z0-9_-]{32,128}$")

DEPARTMENT_ID_PATTERN = re.compile(r"^DEP\d{4,}$")
REGION_ID_PATTERN = re.compile(r"^REG\d{4,}$")
ADMIN_OFFICER_ID_PATTERN = re.compile(r"^OFF\d{4,}$")
PHONE_NUMBER_PATTERN = re.compile(r"^[6-9]\d{9}$")

OFFICER_ID_OFFSET = 1000

OFFICER_SETUP_CODE_PURPOSE = "officer_setup_v1"
OFFICER_SETUP_CODE_EXPIRY = timedelta(hours=24)
MAX_SETUP_CODE_ATTEMPTS = 5


# ============================================================
# EXCEPTIONS
# ============================================================

class OfficerServiceError(Exception):
    pass


class InvalidOfficerNameError(ValueError):
    pass


class InvalidOfficerPhoneNumberError(ValueError):
    pass


class DuplicateOfficerEmailError(ValueError):
    pass


class InvalidOfficerIdError(ValueError):
    pass


class OfficerNotFoundError(LookupError):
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


# ============================================================
# INDEXES
# ============================================================

def _ensure_indexes() -> None:
    global _indexes_ready

    if _indexes_ready:
        return

    try:
        officers_collection.create_index(
            [("officer_id", ASCENDING)],
            unique=True,
            name="officers_id_unique",
        )

        officers_collection.create_index(
            [("activation_code_hash", ASCENDING)],
            unique=True,
            partialFilterExpression={
                "activation_code_hash": {"$exists": True}
            },
            name="officers_activation_code_unique",
        )

        officers_collection.create_index(
            [("setup_token_hash", ASCENDING)],
            unique=True,
            sparse=True,
            name="officers_setup_token_unique",
        )

        # Corrected email index.
        # Matches the existing MongoDB index.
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
            [
                ("status", ASCENDING),
                ("created_at", DESCENDING),
            ],
            name="officers_status_created_at_desc",
        )

        _indexes_ready = True

    except PyMongoError as exc:
        logger.exception("Unable to create officer indexes.")

        raise OfficerServiceError(
            "Officer account storage is unavailable."
        ) from exc

def ensure_officer_indexes() -> None:
    _ensure_indexes()


# ============================================================
# OFFICER VALIDATION AND NORMALIZATION
# ============================================================

def _normalize_officer_id(officer_id: str) -> str:
    if not isinstance(officer_id, str):
        raise InvalidOfficerIdError("Invalid Officer ID.")

    normalized = officer_id.strip().upper()

    if not OFFICER_ID_PATTERN.fullmatch(normalized):
        raise InvalidOfficerIdError(
            "Officer ID must contain 3 to 32 letters, numbers, "
            "hyphens or underscores."
        )

    return normalized


def _validate_officer_id(officer_id: str) -> str:
    return _normalize_officer_id(officer_id)


def normalize_officer_name(name: str) -> str:
    if not isinstance(name, str):
        raise InvalidOfficerNameError(
            "Officer name is required."
        )

    normalized = " ".join(name.strip().split())

    if not normalized:
        raise InvalidOfficerNameError(
            "Officer name is required."
        )

    if len(normalized) < 2 or len(normalized) > 100:
        raise InvalidOfficerNameError(
            "Officer name must contain between 2 and 100 characters."
        )

    return normalized


def _normalize_email(email: str) -> str:
    if not isinstance(email, str):
        raise ValueError("A valid email address is required.")

    normalized = email.strip().lower()

    email_pattern = (
        r"^[A-Za-z0-9._%+-]+@"
        r"[A-Za-z0-9.-]+\.[A-Za-z]{2,}$"
    )

    if not re.fullmatch(email_pattern, normalized):
        raise ValueError("A valid email address is required.")

    if len(normalized) > 254:
        raise ValueError("Email address is too long.")

    return normalized


def _normalize_phone_number(phone_number: str) -> str:
    if not isinstance(phone_number, str):
        raise InvalidOfficerPhoneNumberError(
            "A valid 10-digit phone number is required."
        )

    normalized = re.sub(
        r"[\s-]",
        "",
        phone_number.strip(),
    )

    if normalized.startswith("+91"):
        normalized = normalized[3:]
    elif normalized.startswith("91") and len(normalized) == 12:
        normalized = normalized[2:]

    if not PHONE_NUMBER_PATTERN.fullmatch(normalized):
        raise InvalidOfficerPhoneNumberError(
            "Enter a valid 10-digit Indian mobile number."
        )

    return normalized


def _validate_department(department_id: str) -> str:
    if not isinstance(department_id, str):
        raise InvalidDepartmentIdError(
            "Invalid department."
        )

    normalized = department_id.strip().upper()

    if not DEPARTMENT_ID_PATTERN.fullmatch(normalized):
        raise InvalidDepartmentIdError(
            "Invalid department ID."
        )

    department = departments_collection.find_one(
        {"department_id": normalized}
    )

    if department is None:
        raise OfficerDepartmentNotFoundError(
            "Selected department does not exist."
        )

    return normalized


def _validate_region(region_id: str) -> str:
    if not isinstance(region_id, str):
        raise InvalidOfficerRegionIdError(
            "Invalid region."
        )

    normalized = region_id.strip().upper()

    if not REGION_ID_PATTERN.fullmatch(normalized):
        raise InvalidOfficerRegionIdError(
            "Invalid region ID."
        )

    region = regions_collection.find_one(
        {"region_id": normalized}
    )

    if region is None:
        raise OfficerRegionNotFoundError(
            "Selected region does not exist."
        )

    return normalized


# ============================================================
# LEGACY ACTIVATION CODE SECURITY
# ============================================================

# ============================================================
# LEGACY ACTIVATION CODE SECURITY
# ============================================================

def _activation_secret() -> bytes:
    secret = os.getenv(
        "OFFICER_ACTIVATION_SECRET",
        "",
    ).strip()

    if len(secret) < 32:
        raise OfficerServiceError(
            "Officer activation is not configured."
        )

    return secret.encode("utf-8")


def _activation_code_expiry() -> datetime:
    raw_hours = os.getenv(
        "OFFICER_ACTIVATION_CODE_EXPIRY_HOURS",
        "168",
    )

    try:
        hours = int(raw_hours)
    except ValueError as exc:
        raise OfficerServiceError(
            "Officer activation expiry configuration is invalid."
        ) from exc

    if not 1 <= hours <= 8760:
        raise OfficerServiceError(
            "Officer activation expiry must be between 1 and 8760 hours."
        )

    return datetime.now(timezone.utc) + timedelta(hours=hours)


def _hash_activation_code(code: str) -> str:
    return hmac.new(
        _activation_secret(),
        b"officer-activation:" + code.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def _hash_setup_token(token: str) -> str:
    return hmac.new(
        _activation_secret(),
        b"officer-setup:" + token.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


# ============================================================
# ADMINISTRATOR OFFICER ID GENERATION
# ============================================================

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
        raise PyMongoError(
            "Officer ID counter could not be allocated."
        )

    return f"OFF{OFFICER_ID_OFFSET + counter['sequence']}"


# ============================================================
# CREATE OFFICER
# SUPPORTS BOTH OLD AND ADMINISTRATOR WORKFLOWS
# ============================================================

def create_officer(
    officer_id: str | None = None,
    name: str | None = None,
    email: str | None = None,
    phone: str | None = None,
    department: str | None = None,
    region: str | None = None,
    status: str | None = None,
    activation_code: str | None = None,
    phone_number: str | None = None,
    department_id: str | None = None,
    region_id: str | None = None,
    created_by_admin_id: str | None = None,
) -> dict:

    _ensure_indexes()

    # --------------------------------------------------------
    # NEW ADMINISTRATOR WORKFLOW
    # --------------------------------------------------------

    if officer_id is None and activation_code is None:

        normalized_name = normalize_officer_name(name or "")
        normalized_email = _normalize_email(email or "")

        normalized_phone = _normalize_phone_number(
            phone_number or ""
        )

        normalized_department_id = _validate_department(
            department_id or ""
        )

        normalized_region_id = _validate_region(
            region_id or ""
        )

        if officers_collection.find_one(
            {"email": normalized_email},
            {"_id": 1},
        ):
            raise DuplicateOfficerEmailError(
                "An officer with this email already exists."
            )

        generated_id = _allocate_officer_id()

        setup_code = generate_otp()

        now = datetime.now(timezone.utc)

        setup_code_expires_at = (
            now + OFFICER_SETUP_CODE_EXPIRY
        )

        setup_code_hash = hash_otp(
            normalized_email,
            setup_code,
            OFFICER_SETUP_CODE_PURPOSE,
        )

        record = {
            "officer_id": generated_id,
            "name": normalized_name,
            "email": normalized_email,
            "phone_number": normalized_phone,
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
            "created_by_admin_id": str(
                created_by_admin_id or ""
            ),
        }

        try:
            officers_collection.insert_one(record)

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
            "officer_id": generated_id,
            "setup_code": setup_code,
            "name": normalized_name,
            "email": normalized_email,
            "phone_number": normalized_phone,
            "department_id": normalized_department_id,
            "region_id": normalized_region_id,
            "status": "pending_setup",
            "is_active": True,
            "setup_code_expires_at": setup_code_expires_at,
        }

    # --------------------------------------------------------
    # EXISTING OFFICER WORKFLOW
    # --------------------------------------------------------

    officer_id = _normalize_officer_id(officer_id or "")
    activation_code = (activation_code or "").strip()

    if not ACTIVATION_CODE_PATTERN.fullmatch(activation_code):
        raise OfficerServiceError(
            "Activation code must contain 32 to 128 letters, "
            "numbers, hyphens or underscores."
        )

    clean_values = {
        "name": (name or "").strip(),
        "email": (email or "").strip().lower(),
        "phone": (phone or "").strip(),
        "department": (department or "").strip(),
        "region": (region or "").strip(),
    }

    if any(not value for value in clean_values.values()):
        raise OfficerServiceError(
            "Officer name, email, phone, department and region are required."
        )

    if status not in {"Active", "Inactive"}:
        raise OfficerServiceError(
            "Officer status must be Active or Inactive."
        )

    now = datetime.now(timezone.utc)

    record = {
        "officer_id": officer_id,
        **clean_values,
        "status": status,
        "activated": False,
        "activation_code_hash": _hash_activation_code(
            activation_code
        ),
        "activation_code_expires_at": _activation_code_expiry(),
        "created_at": now,
        "updated_at": now,
    }

    try:
        officers_collection.insert_one(record)

    except DuplicateKeyError as exc:
        raise OfficerServiceError(
            "Officer ID or activation code is already assigned."
        ) from exc

    except PyMongoError as exc:
        logger.exception("Unable to create officer account.")
        raise OfficerServiceError(
            "Unable to create officer account."
        ) from exc

    return public_officer(record)


# ============================================================
# ADMINISTRATOR SETUP CODE VERIFICATION
# ============================================================

def _as_utc(value: datetime) -> datetime:
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)

    return value.astimezone(timezone.utc)


def _validate_setup_state(
    officer: dict,
    now: datetime,
) -> None:

    if officer.get("setup_code_used") is True:
        raise UsedOfficerSetupCodeError(
            "Setup code has already been used."
        )

    if officer.get("status") != "pending_setup":
        raise OfficerNotEligibleForSetupError(
            "Officer is not eligible for setup."
        )

    expires_at = officer.get("setup_code_expires_at")

    if (
        not isinstance(expires_at, datetime)
        or _as_utc(expires_at) <= now
    ):
        raise ExpiredOfficerSetupCodeError(
            "Setup code has expired."
        )

    attempts = officer.get("setup_code_attempts")

    if (
        not isinstance(attempts, int)
        or attempts >= MAX_SETUP_CODE_ATTEMPTS
    ):
        raise OfficerSetupAttemptsExceededError(
            "Maximum setup-code attempts exceeded."
        )


def verify_officer_setup_code(
    officer_id: str,
    setup_code: str,
) -> str:

    normalized_id = officer_id.strip().upper()

    if not ADMIN_OFFICER_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidOfficerSetupCredentialsError(
            "Invalid Officer ID or setup code."
        )

    if not re.fullmatch(r"\d{6}", setup_code):
        raise InvalidOfficerSetupCredentialsError(
            "Invalid Officer ID or setup code."
        )

    officer = officers_collection.find_one(
        {"officer_id": normalized_id}
    )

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

    now = datetime.now(timezone.utc)

    if not hmac.compare_digest(stored_hash, supplied_hash):

        attempt = officers_collection.update_one(
            {
                "_id": officer["_id"],
                "officer_id": normalized_id,
                "status": "pending_setup",
                "setup_code_used": False,
                "setup_code_hash": stored_hash,
                "setup_code_expires_at": {"$gt": now},
                "setup_code_attempts": {
                    "$lt": MAX_SETUP_CODE_ATTEMPTS
                },
            },
            {
                "$inc": {
                    "setup_code_attempts": 1
                },
                "$set": {
                    "updated_at": now
                },
            },
        )

        if attempt.matched_count == 1:
            updated = officers_collection.find_one(
                {"_id": officer["_id"]}
            )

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

    _validate_setup_state(officer, now)

    result = officers_collection.update_one(
        {
            "_id": officer["_id"],
            "officer_id": normalized_id,
            "setup_code_hash": stored_hash,
            "status": "pending_setup",
            "setup_code_used": False,
            "setup_code_expires_at": {"$gt": now},
            "setup_code_attempts": {
                "$lt": MAX_SETUP_CODE_ATTEMPTS
            },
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
        current = officers_collection.find_one(
            {"_id": officer["_id"]}
        )

        if (
            current is not None
            and current.get("setup_code_hash") == stored_hash
        ):
            _validate_setup_state(
                current,
                datetime.now(timezone.utc),
            )

        raise InvalidOfficerSetupCredentialsError(
            "Invalid Officer ID or setup code."
        )

    return normalized_id


# ============================================================
# COMPLETE ADMINISTRATOR OFFICER SETUP
# ============================================================

def complete_officer_setup(
    officer_id: str,
    new_password: str,
) -> dict:

    if len(new_password) < 8 or len(new_password) > 128:
        raise OfficerServiceError(
            "Password must contain at least 8 and no more than 128 characters."
        )

    officer_id = _normalize_officer_id(officer_id)

    completion_filter = {
        "officer_id": officer_id,
        "status": "pending_setup",
        "setup_code_used": True,
        "password_hash": None,
    }

    try:
        eligible = officers_collection.find_one(
            completion_filter
        )

    except PyMongoError as exc:
        logger.exception("Unable to load officer setup account.")
        raise OfficerServiceError(
            "Officer activation is unavailable."
        ) from exc

    if not eligible:
        raise OfficerServiceError(
            "Officer setup is invalid or has already been completed."
        )

    try:
        hashed_password = password_hash.hash(new_password)

    except Exception as exc:
        logger.exception("Unable to hash officer setup password.")
        raise OfficerServiceError(
            "Officer activation is unavailable."
        ) from exc

    now = datetime.now(timezone.utc)

    try:
        officer = officers_collection.find_one_and_update(
            completion_filter,
            {
                "$set": {
                    "password_hash": hashed_password,
                    "password_set_at": now,
                    "activated": True,
                    "activated_at": now,
                    "status": "active",
                    "is_active": True,
                    "updated_at": now,
                },
                "$unset": {
                    "setup_code_hash": "",
                    "setup_code_created_at": "",
                    "setup_code_expires_at": "",
                    "setup_code_used": "",
                    "setup_code_used_at": "",
                    "setup_code_attempts": "",
                },
            },
            return_document=ReturnDocument.AFTER,
        )

    except PyMongoError as exc:
        logger.exception("Unable to complete officer setup.")
        raise OfficerServiceError(
            "Officer activation is unavailable."
        ) from exc

    if not officer:
        raise OfficerServiceError(
            "Officer setup is invalid or has already been completed."
        )

    return public_officer(officer)


# ============================================================
# EXISTING ACTIVATION CODE VERIFICATION
# ============================================================

def verify_officer_activation(
    officer_id: str,
    activation_code: str,
) -> str:

    _ensure_indexes()

    officer_id = _normalize_officer_id(officer_id)
    activation_code = activation_code.strip()

    if not ACTIVATION_CODE_PATTERN.fullmatch(activation_code):
        raise OfficerServiceError(
            "Officer ID or activation code is incorrect or expired."
        )

    try:
        now = datetime.now(timezone.utc)

        officer = officers_collection.find_one(
            {
                "officer_id": officer_id,
                "activation_code_hash": _hash_activation_code(
                    activation_code
                ),
                "activation_code_expires_at": {"$gt": now},
                "activated": False,
            }
        )

        if not officer:
            raise OfficerServiceError(
                "Officer ID or activation code is incorrect or expired."
            )

        setup_token = secrets.token_urlsafe(32)

        result = officers_collection.update_one(
            {
                "_id": officer["_id"],
                "activated": False,
                "activation_code_hash": officer["activation_code_hash"],
                "activation_code_expires_at": {"$gt": now},
            },
            {
                "$set": {
                    "setup_token_hash": _hash_setup_token(
                        setup_token
                    ),
                    "setup_token_expires_at": (
                        now + timedelta(minutes=10)
                    ),
                    "updated_at": now,
                }
            },
        )

    except OfficerServiceError:
        raise

    except PyMongoError as exc:
        logger.exception("Unable to verify officer activation.")
        raise OfficerServiceError(
            "Officer activation service is unavailable."
        ) from exc

    if result.modified_count != 1:
        raise OfficerServiceError(
            "Officer ID or activation code is incorrect or expired."
        )

    return setup_token


# ============================================================
# EXISTING ACTIVATION USING SETUP TOKEN
# ============================================================

def activate_officer(
    setup_token: str,
    new_password: str,
) -> dict:

    if len(new_password) < 8 or len(new_password) > 128:
        raise OfficerServiceError(
            "Password must contain at least 8 and no more than 128 characters."
        )

    if not setup_token or len(setup_token) > 200:
        raise OfficerServiceError(
            "Activation session is invalid or expired."
        )

    now = datetime.now(timezone.utc)

    try:
        _ensure_indexes()

        officer = officers_collection.find_one_and_update(
            {
                "setup_token_hash": _hash_setup_token(setup_token),
                "setup_token_expires_at": {"$gt": now},
                "activated": False,
            },
            {
                "$set": {
                    "password_hash": password_hash.hash(
                        new_password
                    ),
                    "activated": True,
                    "activated_at": now,
                    "status": "Active",
                    "is_active": True,
                    "password_set_at": now,
                    "updated_at": now,
                },
                "$unset": {
                    "activation_code_hash": "",
                    "activation_code_expires_at": "",
                    "setup_token_hash": "",
                    "setup_token_expires_at": "",
                },
            },
            return_document=ReturnDocument.AFTER,
        )

    except PyMongoError as exc:
        logger.exception("Unable to activate officer account.")
        raise OfficerServiceError(
            "Unable to activate officer account."
        ) from exc

    except Exception as exc:
        logger.exception("Unable to hash officer password.")
        raise OfficerServiceError(
            "Unable to activate officer account."
        ) from exc

    if not officer:
        raise OfficerServiceError(
            "Activation session is invalid or expired."
        )

    return public_officer(officer)


# ============================================================
# OFFICER ACTIVE STATUS
# ============================================================

def _is_active_officer(officer: dict) -> bool:
    activated = officer.get("activated")

    return (
        str(officer.get("status", "")).casefold() == "active"
        and isinstance(officer.get("password_hash"), str)
        and bool(officer["password_hash"])
        and (activated is True or "activated" not in officer)
        and officer.get("is_active", True) is not False
    )


def _active_officer_update_query(officer: dict) -> dict:
    query = {
        "_id": officer["_id"],
        "status": officer["status"],
        "password_hash": officer["password_hash"],
    }

    query["activated"] = (
        officer["activated"]
        if "activated" in officer
        else {"$exists": False}
    )

    return query


def _officer_is_active(officer: dict) -> bool:
    value = officer.get("is_active")

    if isinstance(value, bool):
        return value

    return str(officer.get("status", "")).casefold() != "inactive"


# ============================================================
# DEPARTMENT AND REGION NAME RESOLUTION
# ============================================================

def _assignment_name(
    officer: dict,
    direct_field: str,
    id_field: str,
    collection,
    name_field: str,
) -> str:

    value = officer.get(direct_field)

    if isinstance(value, str) and value.strip():
        return value

    assignment_id = officer.get(id_field)

    if not isinstance(assignment_id, str) or not assignment_id:
        return ""

    try:
        assignment = collection.find_one(
            {id_field: assignment_id},
            {"_id": 0, name_field: 1},
        )

    except PyMongoError as exc:
        logger.exception(
            "Unable to load officer %s.",
            direct_field,
        )
        raise OfficerServiceError(
            f"Officer {direct_field} is unavailable."
        ) from exc

    value = assignment.get(name_field) if assignment else None

    return value if isinstance(value, str) else ""


# ============================================================
# PUBLIC OFFICER RESPONSE
# ============================================================

def public_officer(officer: dict) -> dict:

    created_at = officer.get("created_at")

    activated = (
        officer.get("activated") is True
        or (
            "activated" not in officer
            and _is_active_officer(officer)
        )
    )

    return {
        "id": officer["officer_id"],
        "officer_id": officer["officer_id"],
        "name": officer.get("name", ""),
        "email": officer.get("email", ""),
        "phone": officer.get("phone")
        or officer.get("phone_number", ""),
        "phone_number": officer.get("phone_number")
        or officer.get("phone", ""),
        "department": _assignment_name(
            officer,
            "department",
            "department_id",
            departments_collection,
            "department_name",
        ),
        "department_id": officer.get("department_id"),
        "region": _assignment_name(
            officer,
            "region",
            "region_id",
            regions_collection,
            "region_name",
        ),
        "region_id": officer.get("region_id"),
        "status": officer.get("status", ""),
        "activated": activated,
        "is_active": _officer_is_active(officer),
        "activation_status": (
            "Activated" if activated else "Not Yet Activated"
        ),
        "created_at": (
            created_at.isoformat()
            if created_at else None
        ),
    }


# ============================================================
# OFFICER AUTHENTICATION
# ============================================================

def authenticate_officer(
    officer_id: str,
    password: str,
) -> dict:

    _ensure_indexes()

    officer_id = _normalize_officer_id(officer_id)

    try:
        officer = officers_collection.find_one(
            {"officer_id": officer_id}
        )

    except PyMongoError as exc:
        logger.exception("Officer login lookup failed.")
        raise OfficerServiceError(
            "Officer authentication is unavailable."
        ) from exc

    if not officer or not _is_active_officer(officer):
        raise OfficerServiceError(
            "Invalid Officer ID or password."
        )

    try:
        valid_password = password_hash.verify(
            password,
            officer["password_hash"],
        )

    except Exception as exc:
        logger.exception(
            "Stored officer password hash could not be verified."
        )
        raise OfficerServiceError(
            "Officer authentication is unavailable."
        ) from exc

    if not valid_password:
        raise OfficerServiceError(
            "Invalid Officer ID or password."
        )

    return public_officer(officer)


def get_active_officer(officer_id: str) -> dict:

    _ensure_indexes()

    officer_id = _normalize_officer_id(officer_id)

    try:
        officer = officers_collection.find_one(
            {"officer_id": officer_id}
        )

    except PyMongoError as exc:
        logger.exception("Officer session lookup failed.")
        raise OfficerServiceError(
            "Officer authentication is unavailable."
        ) from exc

    if not officer or not _is_active_officer(officer):
        raise OfficerServiceError(
            "Officer account is unavailable."
        )

    return public_officer(officer)


# ============================================================
# ADMINISTRATOR SERIALIZATION
# ============================================================

def _serialize_officer(
    officer: dict,
    department_name: str | None = None,
    region_name: str | None = None,
) -> dict:

    return {
        "officer_id": officer.get("officer_id"),
        "name": officer.get("name"),
        "email": officer.get("email"),
        "phone_number": (
            officer.get("phone_number")
            or officer.get("phone")
        ),
        "department_id": officer.get("department_id"),
        "department_name": (
            department_name
            or officer.get("department")
        ),
        "region_id": officer.get("region_id"),
        "region_name": (
            region_name
            or officer.get("region")
        ),
        "status": officer.get("status"),
        "is_active": _officer_is_active(officer),
        "created_at": officer.get("created_at"),
    }


# ============================================================
# GET SINGLE OFFICER
# ============================================================

def get_officer(officer_id: str) -> dict:

    normalized_id = _validate_officer_id(officer_id)

    try:
        officer = officers_collection.find_one(
            {"officer_id": normalized_id}
        )

        if officer is None:
            raise OfficerNotFoundError(
                "Officer not found."
            )

        department = departments_collection.find_one(
            {"department_id": officer.get("department_id")},
            {
                "_id": 0,
                "department_name": 1,
            },
        )

        region = regions_collection.find_one(
            {"region_id": officer.get("region_id")},
            {
                "_id": 0,
                "region_name": 1,
            },
        )

        return _serialize_officer(
            officer,
            department.get("department_name") if department else None,
            region.get("region_name") if region else None,
        )

    except OfficerNotFoundError:
        raise

    except PyMongoError as exc:
        logger.exception("Unable to retrieve officer.")
        raise OfficerServiceError(
            "Unable to retrieve officer."
        ) from exc


# ============================================================
# UPDATE OFFICER
# SUPPORTS BOTH OLD AND ADMINISTRATOR ROUTES
# ============================================================

def update_officer(
    officer_id: str,
    values: dict | None = None,
    *,
    name: str | None = None,
    email: str | None = None,
    phone_number: str | None = None,
    department_id: str | None = None,
    region_id: str | None = None,
) -> dict:

    _ensure_indexes()

    normalized_id = _validate_officer_id(officer_id)

    # --------------------------------------------------------
    # OLD OFFICER ADMIN ROUTE
    # --------------------------------------------------------

    if values is not None:

        updates = {
            key: value.strip() if isinstance(value, str) else value
            for key, value in values.items()
            if value is not None
        }

        if "email" in updates:
            updates["email"] = updates["email"].lower()

        if "status" in updates:
            if updates["status"] not in {"Active", "Inactive"}:
                raise OfficerServiceError(
                    "Officer status must be Active or Inactive."
                )

        if not updates or any(
            not value for value in updates.values()
        ):
            raise OfficerServiceError(
                "Officer details must not be empty."
            )

        updates["updated_at"] = datetime.now(timezone.utc)

        try:
            officer = officers_collection.find_one_and_update(
                {"officer_id": normalized_id},
                {"$set": updates},
                return_document=ReturnDocument.AFTER,
            )

        except PyMongoError as exc:
            logger.exception("Unable to update officer account.")
            raise OfficerServiceError(
                "Unable to update officer account."
            ) from exc

        if not officer:
            raise OfficerServiceError(
                "Officer account was not found."
            )

        return public_officer(officer)

    # --------------------------------------------------------
    # NEW ADMINISTRATOR ROUTE
    # --------------------------------------------------------

    normalized_name = normalize_officer_name(name or "")
    normalized_email = _normalize_email(email or "")

    normalized_phone_number = _normalize_phone_number(
        phone_number or ""
    )

    normalized_department_id = _validate_department(
        department_id or ""
    )

    normalized_region_id = _validate_region(
        region_id or ""
    )

    existing = officers_collection.find_one(
        {"officer_id": normalized_id}
    )

    if existing is None:
        raise OfficerNotFoundError(
            "Officer not found."
        )

    duplicate = officers_collection.find_one(
        {"email": normalized_email}
    )

    if (
        duplicate is not None
        and duplicate.get("officer_id") != normalized_id
    ):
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
        raise DuplicateOfficerEmailError(
            "An officer with this email already exists."
        ) from exc

    except PyMongoError as exc:
        logger.exception("Unable to update officer details.")
        raise OfficerServiceError(
            "Unable to update officer details."
        ) from exc

    if result.matched_count != 1:
        raise OfficerNotFoundError(
            "Officer not found."
        )

    return get_officer(normalized_id)


# ============================================================
# ADMINISTRATOR OFFICER AVAILABILITY
# ============================================================

def update_officer_availability(
    officer_id: str,
    is_active: bool,
) -> dict:

    normalized_id = _validate_officer_id(officer_id)

    try:
        officer = officers_collection.find_one(
            {"officer_id": normalized_id}
        )

        if officer is None:
            raise OfficerNotFoundError(
                "Officer not found."
            )

        if officer.get("status") == "pending_setup":
            if not is_active:
                raise ValueError(
                    "An officer must complete setup before being deactivated."
                )
            return get_officer(normalized_id)

        result = officers_collection.update_one(
            {"officer_id": normalized_id},
            {
                "$set": {
                    "is_active": is_active,
                    "status": "active" if is_active else "inactive",
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )

    except OfficerNotFoundError:
        raise

    except PyMongoError as exc:
        logger.exception("Unable to update officer availability.")
        raise OfficerServiceError(
            "Unable to update officer availability."
        ) from exc

    if result.matched_count != 1:
        raise OfficerNotFoundError(
            "Officer not found."
        )

    if not is_active:
        _revoke_officer_sessions(normalized_id)

    return get_officer(normalized_id)


# ============================================================
# LIST OFFICERS
# ============================================================

def list_officers() -> list[dict]:

    _ensure_indexes()

    officer_projection = {
        "_id": 0,
        "officer_id": 1,
        "name": 1,
        "email": 1,
        "phone": 1,
        "phone_number": 1,
        "department": 1,
        "department_id": 1,
        "region": 1,
        "region_id": 1,
        "status": 1,
        "activated": 1,
        "is_active": 1,
        "created_at": 1,
    }

    try:
        officers = list(
            officers_collection.find(
                {},
                officer_projection,
            ).sort(
                "officer_id",
                ASCENDING,
            )
        )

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
            department["department_id"]: department.get(
                "department_name"
            )
            for department in departments_collection.find(
                {
                    "department_id": {
                        "$in": list(department_ids)
                    }
                },
                {
                    "_id": 0,
                    "department_id": 1,
                    "department_name": 1,
                },
            )
            if isinstance(department.get("department_id"), str)
        }

        regions = {
            region["region_id"]: region.get("region_name")
            for region in regions_collection.find(
                {
                    "region_id": {
                        "$in": list(region_ids)
                    }
                },
                {
                    "_id": 0,
                    "region_id": 1,
                    "region_name": 1,
                },
            )
            if isinstance(region.get("region_id"), str)
        }

        results = []

        for officer in officers:

            department_name = departments.get(
                officer.get("department_id")
            )

            region_name = regions.get(
                officer.get("region_id")
            )

            directory_item = _serialize_officer(
                officer,
                department_name,
                region_name,
            )

            # Preserve fields used by the existing Officer
            # administration routes and frontend.
            directory_item.update({
                "id": officer.get("officer_id"),
                "phone": (
                    officer.get("phone")
                    or officer.get("phone_number", "")
                ),
                "department": (
                    department_name
                    or officer.get("department", "")
                ),
                "region": (
                    region_name
                    or officer.get("region", "")
                ),
                "activated": officer.get("activated", False),
                "activation_status": (
                    "Activated"
                    if officer.get("activated") is True
                    else "Not Yet Activated"
                ),
            })

            results.append(directory_item)

        return results

    except PyMongoError as exc:
        logger.exception("Unable to list officer accounts.")
        raise OfficerServiceError(
            "Unable to load officer accounts."
        ) from exc


# ============================================================
# OFFICER PROFILE UPDATE
# ============================================================

def update_officer_profile(
    officer_id: str,
    values: dict,
) -> dict:

    allowed_fields = {
        "name",
        "email",
        "phone",
    }

    updates = {
        key: value.strip() if isinstance(value, str) else value
        for key, value in values.items()
        if key in allowed_fields and value is not None
    }

    if "email" in updates:
        updates["email"] = updates["email"].lower()

    if not updates or any(
        not value for value in updates.values()
    ):
        raise OfficerServiceError(
            "At least one non-empty personal profile field is required."
        )

    officer_id = _normalize_officer_id(officer_id)

    updates["updated_at"] = datetime.now(timezone.utc)

    try:
        current = officers_collection.find_one(
            {"officer_id": officer_id}
        )

        if not current or not _is_active_officer(current):
            raise OfficerServiceError(
                "Active officer account was not found."
            )

        if (
            "phone" in updates
            and "phone_number" in current
            and "phone" not in current
        ):
            updates["phone_number"] = updates.pop("phone")

        officer = officers_collection.find_one_and_update(
            _active_officer_update_query(current),
            {"$set": updates},
            return_document=ReturnDocument.AFTER,
        )

    except DuplicateKeyError as exc:
        raise OfficerServiceError(
            "This email is already assigned to another officer."
        ) from exc

    except PyMongoError as exc:
        logger.exception("Unable to update officer profile.")
        raise OfficerServiceError(
            "Unable to update officer profile."
        ) from exc

    if not officer:
        raise OfficerServiceError(
            "Active officer account was not found."
        )

    return public_officer(officer)


# ============================================================
# SESSION MANAGEMENT
# ============================================================

def _revoke_officer_sessions(officer_id: str) -> None:

    try:
        get_officer_security_store().revoke_all(
            officer_id
        )

    except OfficerSecurityDependencyUnavailable as exc:
        raise OfficerServiceError(
            "Officer session revocation is unavailable."
        ) from exc


@contextmanager
def _officer_session_lock(officer_id: str):

    try:
        with get_officer_security_store().officer_lock(
            officer_id
        ):
            yield

    except OfficerSecurityDependencyUnavailable as exc:
        raise OfficerServiceError(
            "Officer session service is unavailable."
        ) from exc


# ============================================================
# CHANGE OFFICER PASSWORD
# ============================================================

def change_officer_password(
    officer_id: str,
    current_password: str,
    new_password: str,
) -> None:

    if len(new_password) < 8 or len(new_password) > 128:
        raise OfficerServiceError(
            "Password must contain at least 8 and no more than 128 characters."
        )

    if current_password == new_password:
        raise OfficerServiceError(
            "New password must be different from the current password."
        )

    officer_id = _normalize_officer_id(officer_id)

    with _officer_session_lock(officer_id):

        try:
            officer = officers_collection.find_one(
                {"officer_id": officer_id}
            )

        except PyMongoError as exc:
            logger.exception(
                "Unable to load officer account for password change."
            )
            raise OfficerServiceError(
                "Unable to change officer password."
            ) from exc

        if not officer or not _is_active_officer(officer):
            raise OfficerServiceError(
                "Active officer account was not found."
            )

        try:
            current_password_matches = password_hash.verify(
                current_password,
                officer["password_hash"],
            )

        except Exception as exc:
            logger.exception(
                "Stored officer password hash could not be verified."
            )
            raise OfficerServiceError(
                "Unable to change officer password."
            ) from exc

        if not current_password_matches:
            raise OfficerServiceError(
                "Current password is incorrect."
            )

        _revoke_officer_sessions(officer_id)

        try:
            result = officers_collection.update_one(
                _active_officer_update_query(officer),
                {
                    "$set": {
                        "password_hash": password_hash.hash(
                            new_password
                        ),
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )

        except PyMongoError as exc:
            logger.exception(
                "Unable to save officer password change."
            )
            raise OfficerServiceError(
                "Unable to change officer password."
            ) from exc

        if result.matched_count != 1:
            raise OfficerServiceError(
                "Officer password changed concurrently; please try again."
            )


# ============================================================
# ADMINISTRATOR PASSWORD RESET
# ============================================================

def reset_officer_password(
    officer_id: str,
    new_password: str,
) -> None:

    if len(new_password) < 8 or len(new_password) > 128:
        raise OfficerServiceError(
            "Password must contain at least 8 and no more than 128 characters."
        )

    officer_id = _normalize_officer_id(officer_id)

    with _officer_session_lock(officer_id):

        _revoke_officer_sessions(officer_id)

        try:
            result = officers_collection.update_one(
                {
                    "officer_id": officer_id,
                    "activated": True,
                },
                {
                    "$set": {
                        "password_hash": password_hash.hash(
                            new_password
                        ),
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )

        except PyMongoError as exc:
            logger.exception(
                "Unable to reset officer password."
            )
            raise OfficerServiceError(
                "Unable to reset officer password."
            ) from exc

        if result.matched_count != 1:
            raise OfficerServiceError(
                "Activated officer account was not found."
            )


# ============================================================
# RESET LEGACY ACTIVATION CODE
# ============================================================

def reset_officer_activation_code(
    officer_id: str,
    activation_code: str,
) -> None:

    _ensure_indexes()

    officer_id = _normalize_officer_id(officer_id)
    activation_code = activation_code.strip()

    if not ACTIVATION_CODE_PATTERN.fullmatch(activation_code):
        raise OfficerServiceError(
            "Activation code must contain 32 to 128 letters, "
            "numbers, hyphens or underscores."
        )

    try:
        result = officers_collection.update_one(
            {
                "officer_id": officer_id,
                "activated": False,
            },
            {
                "$set": {
                    "activation_code_hash": _hash_activation_code(
                        activation_code
                    ),
                    "activation_code_expires_at": (
                        _activation_code_expiry()
                    ),
                    "updated_at": datetime.now(timezone.utc),
                },
                "$unset": {
                    "setup_token_hash": "",
                    "setup_token_expires_at": "",
                },
            },
        )

    except DuplicateKeyError as exc:
        raise OfficerServiceError(
            "Activation code is already assigned."
        ) from exc

    except PyMongoError as exc:
        logger.exception(
            "Unable to replace officer activation code."
        )
        raise OfficerServiceError(
            "Unable to replace officer activation code."
        ) from exc

    if result.matched_count != 1:
        raise OfficerServiceError(
            "Not-yet-activated officer account was not found."
        )