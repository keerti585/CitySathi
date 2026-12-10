import hmac
import logging
import re
import threading
from datetime import datetime, timedelta, timezone

from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

from app.services import officer_service as shared_officer_service
from app.services.otp_service import generate_otp, hash_otp


logger = logging.getLogger(__name__)


# ---------------------------------------------------------
# SHARED DATABASE COLLECTIONS
# ---------------------------------------------------------

class CollectionProxy:
    """
    Always accesses the current collection in officer_service.

    This is important because tests replace collection references
    in officer_service with FakeCollection instances.
    """

    def __init__(self, collection_name):
        self.collection_name = collection_name

    def __getattr__(self, name):
        collection = getattr(
            shared_officer_service,
            self.collection_name,
        )
        return getattr(collection, name)


officers_collection = CollectionProxy("officers_collection")
departments_collection = CollectionProxy("departments_collection")
regions_collection = CollectionProxy("regions_collection")
counters_collection = CollectionProxy("counters_collection")


# ---------------------------------------------------------
# CONSTANTS
# ---------------------------------------------------------

OFFICER_ID_OFFSET = 1000

DEPARTMENT_ID_PATTERN = re.compile(r"^DEP\d{4,}$")
REGION_ID_PATTERN = re.compile(r"^REG\d{4,}$")
OFFICER_ID_PATTERN = re.compile(r"^OFF\d{4,}$")
PHONE_NUMBER_PATTERN = re.compile(r"^[6-9]\d{9}$")

OFFICER_SETUP_CODE_PURPOSE = "officer_setup_v1"
OFFICER_SETUP_CODE_EXPIRY = timedelta(hours=24)

MAX_SETUP_CODE_ATTEMPTS = 5

_indexes_lock = threading.Lock()


# ---------------------------------------------------------
# CUSTOM EXCEPTIONS
# ---------------------------------------------------------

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


class OfficerAlreadyActiveForRegionError(ValueError):
    pass


class OfficerNotEligibleForActivationError(ValueError):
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


# ---------------------------------------------------------
# INDEX CREATION
# ---------------------------------------------------------

def ensure_officer_indexes() -> None:
    if getattr(shared_officer_service, "_indexes_ready", False):
        return

    with _indexes_lock:
        if getattr(shared_officer_service, "_indexes_ready", False):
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
            [
                ("status", ASCENDING),
                ("created_at", DESCENDING),
            ],
            name="officers_status_created_at_desc",
        )

        shared_officer_service._indexes_ready = True


# ---------------------------------------------------------
# VALIDATION FUNCTIONS
# ---------------------------------------------------------

def normalize_officer_name(value: str) -> str:
    name = " ".join(value.split())

    if not name:
        raise InvalidOfficerNameError(
            "Officer name is required."
        )

    return name


def _normalize_email(value: str) -> str:
    email = value.strip().lower()

    if not email:
        raise ValueError("Officer email is required.")

    return email


def _validate_department(department_id: str) -> str:
    normalized_id = department_id.strip().upper()

    if not DEPARTMENT_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidDepartmentIdError(
            "Department ID format is invalid."
        )

    department = departments_collection.find_one(
        {"department_id": normalized_id}
    )

    if department is None:
        raise OfficerDepartmentNotFoundError(
            "Department not found."
        )

    if department.get("status") != "active":
        raise InactiveOfficerDepartmentError(
            "Officers can only be assigned to active departments."
        )

    return normalized_id


def _validate_region(region_id: str) -> str:
    normalized_id = region_id.strip().upper()

    if not REGION_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidOfficerRegionIdError(
            "Region ID format is invalid."
        )

    region = regions_collection.find_one(
        {"region_id": normalized_id}
    )

    if region is None:
        raise OfficerRegionNotFoundError(
            "Region not found."
        )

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


# ---------------------------------------------------------
# OFFICER ID GENERATION
# ---------------------------------------------------------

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


# ---------------------------------------------------------
# CREATE OFFICER
# ---------------------------------------------------------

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

    normalized_department_id = _validate_department(
        department_id
    )

    normalized_region_id = _validate_region(
        region_id
    )

    existing = officers_collection.find_one(
        {"email": normalized_email},
        {"_id": 1},
    )

    if existing:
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
        existing = officers_collection.find_one(
            {"email": normalized_email},
            {"_id": 1},
        )

        if existing:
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


# ---------------------------------------------------------
# LIST OFFICERS
# ---------------------------------------------------------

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
        "created_at": 1,
        "is_active": 1,
    }

    officers = list(
        officers_collection.find(
            {},
            officer_projection,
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

    return [
        {
            "officer_id": officer.get("officer_id"),
            "name": officer.get("name"),
            "email": officer.get("email"),
            "phone_number": officer.get("phone_number"),
            "department_id": officer.get("department_id"),
            "department_name": departments.get(
                officer.get("department_id")
            ),
            "region_id": officer.get("region_id"),
            "region_name": regions.get(
                officer.get("region_id")
            ),
            "status": officer.get("status"),
            "created_at": officer.get("created_at"),
            "is_active": officer.get(
                "is_active",
                officer.get("status") != "inactive",
            ),
        }
        for officer in officers
    ]


# ---------------------------------------------------------
# SETUP CODE HELPERS
# ---------------------------------------------------------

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


# ---------------------------------------------------------
# VERIFY OFFICER SETUP CODE
# ---------------------------------------------------------

def verify_officer_setup_code(
    officer_id: str,
    setup_code: str,
) -> str:

    normalized_id = officer_id.strip().upper()

    if not OFFICER_ID_PATTERN.fullmatch(normalized_id):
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

    if (
        not isinstance(stored_hash, str)
        or not isinstance(email, str)
    ):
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
                "setup_code_attempts": {
                    "$lt": MAX_SETUP_CODE_ATTEMPTS
                },
            },
            {
                "$inc": {"setup_code_attempts": 1},
                "$set": {"updated_at": now},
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


# ---------------------------------------------------------
# SERIALIZE OFFICER
# ---------------------------------------------------------

def _serialize_officer(officer: dict) -> dict:

    department = departments_collection.find_one(
        {"department_id": officer.get("department_id")}
    )

    region = regions_collection.find_one(
        {"region_id": officer.get("region_id")}
    )

    return {
        "officer_id": officer.get("officer_id"),
        "name": officer.get("name"),
        "email": officer.get("email"),
        "phone_number": officer.get("phone_number"),

        "department_id": officer.get("department_id"),
        "department_name": (
            department.get("department_name")
            if department else None
        ),

        "region_id": officer.get("region_id"),
        "region_name": (
            region.get("region_name")
            if region else None
        ),

        "status": officer.get("status"),

        "is_active": officer.get(
            "is_active",
            officer.get("status") != "inactive",
        ),

        "created_at": officer.get("created_at"),
    }


# ---------------------------------------------------------
# GET OFFICER DETAILS
# ---------------------------------------------------------

def get_officer(officer_id: str) -> dict:

    normalized_id = officer_id.strip().upper()

    if not OFFICER_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidOfficerIdError(
            "Officer ID format is invalid."
        )

    officer = officers_collection.find_one(
        {"officer_id": normalized_id}
    )

    if officer is None:
        raise OfficerNotFoundError(
            "Officer not found."
        )

    return _serialize_officer(officer)


# ---------------------------------------------------------
# UPDATE OFFICER PROFILE
# ---------------------------------------------------------

def update_officer(
    officer_id: str,
    name: str,
    email: str,
    phone_number: str,
    department_id: str,
    region_id: str,
) -> dict:

    normalized_id = officer_id.strip().upper()

    if not OFFICER_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidOfficerIdError(
            "Officer ID format is invalid."
        )

    normalized_name = normalize_officer_name(name)
    normalized_email = _normalize_email(email)
    normalized_phone = _normalize_phone_number(phone_number)

    normalized_department = _validate_department(
        department_id
    )

    normalized_region = _validate_region(
        region_id
    )

    officer = officers_collection.find_one(
        {"officer_id": normalized_id}
    )

    if officer is None:
        raise OfficerNotFoundError(
            "Officer not found."
        )

    existing_email = officers_collection.find_one(
        {"email": normalized_email}
    )

    if (
        existing_email is not None
        and existing_email.get("officer_id") != normalized_id
    ):
        raise DuplicateOfficerEmailError(
            "An officer with this email already exists."
        )

    officers_collection.update_one(
        {"officer_id": normalized_id},
        {
            "$set": {
                "name": normalized_name,
                "email": normalized_email,
                "phone_number": normalized_phone,
                "department_id": normalized_department,
                "region_id": normalized_region,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )

    return get_officer(normalized_id)


# ---------------------------------------------------------
# UPDATE OFFICER AVAILABILITY
# ---------------------------------------------------------

def update_officer_availability(
    officer_id: str,
    is_active: bool,
) -> dict:

    normalized_id = officer_id.strip().upper()

    if not OFFICER_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidOfficerIdError(
            "Officer ID format is invalid."
        )

    officer = officers_collection.find_one(
        {"officer_id": normalized_id}
    )

    if officer is None:
        raise OfficerNotFoundError(
            "Officer not found."
        )

    update_fields = {
        "is_active": is_active,
        "updated_at": datetime.now(timezone.utc),
    }

    # Do not change pending_setup during availability updates.
    if officer.get("status") != "pending_setup":
        update_fields["status"] = (
            "active" if is_active else "inactive"
        )

    officers_collection.update_one(
        {"officer_id": normalized_id},
        {"$set": update_fields},
    )

    return get_officer(normalized_id)