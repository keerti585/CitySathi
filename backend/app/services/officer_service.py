import hashlib
import hmac
import logging
import os
import re
import secrets
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

from pymongo import ASCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError
from pwdlib import PasswordHash

from app.db.mongodb import database
from app.services.officer_security_services import (
    OfficerSecurityDependencyUnavailable,
    get_officer_security_store,
)

logger = logging.getLogger(__name__)
officers_collection = database["officers"]
departments_collection = database["departments"]
regions_collection = database["regions"]
password_hash = PasswordHash.recommended()
_indexes_ready = False
OFFICER_ID_PATTERN = re.compile(r"^[A-Z0-9][A-Z0-9_-]{2,31}$")
ACTIVATION_CODE_PATTERN = re.compile(r"^[A-Za-z0-9_-]{32,128}$")


class OfficerServiceError(Exception):
    pass


def _revoke_officer_sessions(officer_id: str) -> None:
    try:
        get_officer_security_store().revoke_all(officer_id)
    except OfficerSecurityDependencyUnavailable as exc:
        raise OfficerServiceError("Officer session revocation is unavailable.") from exc


@contextmanager
def _officer_session_lock(officer_id: str):
    try:
        with get_officer_security_store().officer_lock(officer_id):
            yield
    except OfficerSecurityDependencyUnavailable as exc:
        raise OfficerServiceError("Officer session service is unavailable.") from exc


def _activation_secret() -> bytes:
    secret = os.getenv("OFFICER_ACTIVATION_SECRET", "").strip()
    if len(secret) < 32:
        raise OfficerServiceError("Officer activation is not configured.")
    return secret.encode("utf-8")


def _activation_code_expiry() -> datetime:
    raw_hours = os.getenv("OFFICER_ACTIVATION_CODE_EXPIRY_HOURS", "168")
    try:
        hours = int(raw_hours)
    except ValueError as exc:
        raise OfficerServiceError("Officer activation expiry configuration is invalid.") from exc
    if not 1 <= hours <= 8760:
        raise OfficerServiceError("Officer activation expiry must be between 1 and 8760 hours.")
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
            partialFilterExpression={"activation_code_hash": {"$exists": True}},
            name="officers_activation_code_unique",
        )
        officers_collection.create_index(
            [("setup_token_hash", ASCENDING)],
            unique=True,
            sparse=True,
            name="officers_setup_token_unique",
        )
        _indexes_ready = True
    except PyMongoError as exc:
        logger.exception("Unable to create officer account indexes.")
        raise OfficerServiceError("Officer account storage is unavailable.") from exc


def _normalize_officer_id(officer_id: str) -> str:
    normalized = officer_id.strip().upper()
    if not OFFICER_ID_PATTERN.fullmatch(normalized):
        raise OfficerServiceError("Officer ID must contain 3 to 32 letters, numbers, hyphens or underscores.")
    return normalized


def create_officer(
    officer_id: str,
    name: str,
    email: str,
    phone: str,
    department: str,
    region: str,
    status: str,
    activation_code: str,
) -> dict:
    _ensure_indexes()
    officer_id = _normalize_officer_id(officer_id)
    activation_code = activation_code.strip()
    if not ACTIVATION_CODE_PATTERN.fullmatch(activation_code):
        raise OfficerServiceError("Activation code must contain 32 to 128 letters, numbers, hyphens or underscores.")

    clean_values = {
        "name": name.strip(),
        "email": email.strip().lower(),
        "phone": phone.strip(),
        "department": department.strip(),
        "region": region.strip(),
    }
    if any(not value for value in clean_values.values()):
        raise OfficerServiceError("Officer name, email, phone, department and region are required.")
    if status not in {"Active", "Inactive"}:
        raise OfficerServiceError("Officer status must be Active or Inactive.")

    now = datetime.now(timezone.utc)
    record = {
        "officer_id": officer_id,
        **clean_values,
        "status": status,
        "activated": False,
        "activation_code_hash": _hash_activation_code(activation_code),
        "activation_code_expires_at": _activation_code_expiry(),
        "created_at": now,
        "updated_at": now,
    }
    try:
        officers_collection.insert_one(record)
    except DuplicateKeyError as exc:
        raise OfficerServiceError("Officer ID or activation code is already assigned.") from exc
    except PyMongoError as exc:
        logger.exception("Unable to create officer account.")
        raise OfficerServiceError("Unable to create officer account.") from exc
    return public_officer(record)


def verify_officer_activation(officer_id: str, activation_code: str) -> str:
    _ensure_indexes()
    officer_id = _normalize_officer_id(officer_id)
    activation_code = activation_code.strip()
    if not ACTIVATION_CODE_PATTERN.fullmatch(activation_code):
        raise OfficerServiceError("Officer ID or activation code is incorrect or expired.")

    try:
        now = datetime.now(timezone.utc)
        officer = officers_collection.find_one({
            "officer_id": officer_id,
            "activation_code_hash": _hash_activation_code(activation_code),
            "activation_code_expires_at": {"$gt": now},
            "activated": False,
        })
        if not officer:
            raise OfficerServiceError("Officer ID or activation code is incorrect or expired.")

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
                    "setup_token_hash": _hash_setup_token(setup_token),
                    "setup_token_expires_at": now + timedelta(minutes=10),
                    "updated_at": now,
                }
            },
        )
    except OfficerServiceError:
        raise
    except PyMongoError as exc:
        logger.exception("Unable to verify officer activation.")
        raise OfficerServiceError("Officer activation service is unavailable.") from exc

    if result.modified_count != 1:
        raise OfficerServiceError("Officer ID or activation code is incorrect or expired.")
    return setup_token


def activate_officer(setup_token: str, new_password: str) -> dict:
    if len(new_password) < 8:
        raise OfficerServiceError("Password must contain at least 8 characters.")
    if len(new_password) > 128:
        raise OfficerServiceError("Password must contain no more than 128 characters.")
    if not setup_token or len(setup_token) > 200:
        raise OfficerServiceError("Activation session is invalid or expired.")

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
                    "password_hash": password_hash.hash(new_password),
                    "activated": True,
                    "activated_at": now,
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
        raise OfficerServiceError("Unable to activate officer account.") from exc
    except Exception as exc:
        logger.exception("Unable to hash officer password.")
        raise OfficerServiceError("Unable to activate officer account.") from exc

    if not officer:
        raise OfficerServiceError("Activation session is invalid or expired.")
    return public_officer(officer)


def complete_officer_setup(officer_id: str, new_password: str) -> dict:
    if len(new_password) < 8:
        raise OfficerServiceError("Password must contain at least 8 characters.")
    if len(new_password) > 128:
        raise OfficerServiceError("Password must contain no more than 128 characters.")

    officer_id = _normalize_officer_id(officer_id)
    completion_filter = {
        "officer_id": officer_id,
        "status": "pending_setup",
        "setup_code_used": True,
        "password_hash": None,
    }
    try:
        eligible = officers_collection.find_one(completion_filter)
    except PyMongoError as exc:
        logger.exception("Unable to load officer setup account.")
        raise OfficerServiceError("Officer activation is unavailable.") from exc
    if not eligible:
        raise OfficerServiceError(
            "Officer setup is invalid or has already been completed."
        )

    try:
        hashed_password = password_hash.hash(new_password)
    except Exception as exc:
        logger.exception("Unable to hash officer setup password.")
        raise OfficerServiceError("Officer activation is unavailable.") from exc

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
        raise OfficerServiceError("Officer activation is unavailable.") from exc

    if not officer:
        raise OfficerServiceError(
            "Officer setup is invalid or has already been completed."
        )
    return public_officer(officer)


def _is_active_officer(officer: dict) -> bool:
    activated = officer.get("activated")
    return (
        str(officer.get("status", "")).casefold() == "active"
        and isinstance(officer.get("password_hash"), str)
        and bool(officer["password_hash"])
        and (activated is True or "activated" not in officer)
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
        raise OfficerServiceError(f"Officer {direct_field} is unavailable.")
    try:
        assignment = collection.find_one(
            {id_field: assignment_id},
            {"_id": 0, name_field: 1},
        )
    except PyMongoError as exc:
        logger.exception("Unable to load officer %s.", direct_field)
        raise OfficerServiceError(
            f"Officer {direct_field} is unavailable."
        ) from exc

    value = assignment.get(name_field) if assignment else None
    if not isinstance(value, str) or not value:
        raise OfficerServiceError(f"Officer {direct_field} is unavailable.")
    return value


def authenticate_officer(officer_id: str, password: str) -> dict:
    _ensure_indexes()
    officer_id = _normalize_officer_id(officer_id)
    try:
        officer = officers_collection.find_one({"officer_id": officer_id})
    except PyMongoError as exc:
        logger.exception("Officer login lookup failed.")
        raise OfficerServiceError("Officer authentication is unavailable.") from exc

    if not officer or not _is_active_officer(officer):
        raise OfficerServiceError("Invalid Officer ID or password.")
    try:
        valid_password = password_hash.verify(password, officer["password_hash"])
    except Exception as exc:
        logger.exception("Stored officer password hash could not be verified.")
        raise OfficerServiceError("Officer authentication is unavailable.") from exc
    if not valid_password:
        raise OfficerServiceError("Invalid Officer ID or password.")
    return public_officer(officer)


def get_active_officer(officer_id: str) -> dict:
    _ensure_indexes()
    officer_id = _normalize_officer_id(officer_id)
    try:
        officer = officers_collection.find_one({"officer_id": officer_id})
    except PyMongoError as exc:
        logger.exception("Officer session lookup failed.")
        raise OfficerServiceError("Officer authentication is unavailable.") from exc
    if not officer or not _is_active_officer(officer):
        raise OfficerServiceError("Officer account is unavailable.")
    return public_officer(officer)


def list_officers() -> list[dict]:
    _ensure_indexes()
    try:
        return [public_officer(officer) for officer in officers_collection.find().sort("officer_id", ASCENDING)]
    except PyMongoError as exc:
        logger.exception("Unable to list officer accounts.")
        raise OfficerServiceError("Unable to load officer accounts.") from exc


def update_officer(officer_id: str, values: dict) -> dict:
    _ensure_indexes()
    officer_id = _normalize_officer_id(officer_id)
    updates = {
        key: value.strip() if isinstance(value, str) else value
        for key, value in values.items()
        if value is not None
    }
    if "email" in updates:
        updates["email"] = updates["email"].lower()
    if "status" in updates and updates["status"] not in {"Active", "Inactive"}:
        raise OfficerServiceError("Officer status must be Active or Inactive.")
    if not updates or any(not value for value in updates.values()):
        raise OfficerServiceError("Officer details must not be empty.")
    updates["updated_at"] = datetime.now(timezone.utc)
    try:
        officer = officers_collection.find_one_and_update(
            {"officer_id": officer_id},
            {"$set": updates},
            return_document=ReturnDocument.AFTER,
        )
    except PyMongoError as exc:
        logger.exception("Unable to update officer account.")
        raise OfficerServiceError("Unable to update officer account.") from exc
    if not officer:
        raise OfficerServiceError("Officer account was not found.")
    return public_officer(officer)


def update_officer_profile(officer_id: str, values: dict) -> dict:
    allowed_fields = {"name", "email", "phone"}
    updates = {
        key: value.strip() if isinstance(value, str) else value
        for key, value in values.items()
        if key in allowed_fields and value is not None
    }
    if "email" in updates:
        updates["email"] = updates["email"].lower()
    if not updates or any(not value for value in updates.values()):
        raise OfficerServiceError("At least one non-empty personal profile field is required.")

    officer_id = _normalize_officer_id(officer_id)
    updates["updated_at"] = datetime.now(timezone.utc)
    try:
        current = officers_collection.find_one({"officer_id": officer_id})
        if not current or not _is_active_officer(current):
            raise OfficerServiceError("Active officer account was not found.")
        if "phone" in updates and "phone_number" in current and "phone" not in current:
            updates["phone_number"] = updates.pop("phone")
        officer = officers_collection.find_one_and_update(
            _active_officer_update_query(current),
            {"$set": updates},
            return_document=ReturnDocument.AFTER,
        )
    except PyMongoError as exc:
        logger.exception("Unable to update officer profile.")
        raise OfficerServiceError("Unable to update officer profile.") from exc
    if not officer:
        raise OfficerServiceError("Active officer account was not found.")
    return public_officer(officer)


def change_officer_password(
    officer_id: str,
    current_password: str,
    new_password: str,
) -> None:
    if len(new_password) < 8:
        raise OfficerServiceError("Password must contain at least 8 characters.")
    if len(new_password) > 128:
        raise OfficerServiceError("Password must contain no more than 128 characters.")
    if current_password == new_password:
        raise OfficerServiceError("New password must be different from the current password.")

    officer_id = _normalize_officer_id(officer_id)
    with _officer_session_lock(officer_id):
        try:
            officer = officers_collection.find_one({"officer_id": officer_id})
        except PyMongoError as exc:
            logger.exception("Unable to load officer account for password change.")
            raise OfficerServiceError("Unable to change officer password.") from exc

        if not officer or not _is_active_officer(officer):
            raise OfficerServiceError("Active officer account was not found.")
        try:
            current_password_matches = password_hash.verify(
                current_password,
                officer["password_hash"],
            )
        except Exception as exc:
            logger.exception("Stored officer password hash could not be verified.")
            raise OfficerServiceError("Unable to change officer password.") from exc
        if not current_password_matches:
            raise OfficerServiceError("Current password is incorrect.")

        _revoke_officer_sessions(officer_id)
        try:
            result = officers_collection.update_one(
                _active_officer_update_query(officer),
                {
                    "$set": {
                        "password_hash": password_hash.hash(new_password),
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )
        except PyMongoError as exc:
            logger.exception("Unable to save officer password change.")
            raise OfficerServiceError("Unable to change officer password.") from exc
        if result.matched_count != 1:
            raise OfficerServiceError(
                "Officer password changed concurrently; please try again."
            )


def reset_officer_password(officer_id: str, new_password: str) -> None:
    if len(new_password) < 8:
        raise OfficerServiceError("Password must contain at least 8 characters.")
    if len(new_password) > 128:
        raise OfficerServiceError("Password must contain no more than 128 characters.")
    officer_id = _normalize_officer_id(officer_id)
    with _officer_session_lock(officer_id):
        _revoke_officer_sessions(officer_id)
        try:
            result = officers_collection.update_one(
                {"officer_id": officer_id, "activated": True},
                {
                    "$set": {
                        "password_hash": password_hash.hash(new_password),
                        "updated_at": datetime.now(timezone.utc),
                    }
                },
            )
        except PyMongoError as exc:
            logger.exception("Unable to reset officer password.")
            raise OfficerServiceError("Unable to reset officer password.") from exc
        if result.matched_count != 1:
            raise OfficerServiceError("Activated officer account was not found.")


def reset_officer_activation_code(officer_id: str, activation_code: str) -> None:
    _ensure_indexes()
    officer_id = _normalize_officer_id(officer_id)
    activation_code = activation_code.strip()
    if not ACTIVATION_CODE_PATTERN.fullmatch(activation_code):
        raise OfficerServiceError("Activation code must contain 32 to 128 letters, numbers, hyphens or underscores.")
    try:
        result = officers_collection.update_one(
            {"officer_id": officer_id, "activated": False},
            {
                "$set": {
                    "activation_code_hash": _hash_activation_code(activation_code),
                    "activation_code_expires_at": _activation_code_expiry(),
                    "updated_at": datetime.now(timezone.utc),
                },
                "$unset": {
                    "setup_token_hash": "",
                    "setup_token_expires_at": "",
                },
            },
        )
    except DuplicateKeyError as exc:
        raise OfficerServiceError("Activation code is already assigned.") from exc
    except PyMongoError as exc:
        logger.exception("Unable to replace officer activation code.")
        raise OfficerServiceError("Unable to replace officer activation code.") from exc
    if result.matched_count != 1:
        raise OfficerServiceError("Not-yet-activated officer account was not found.")


def public_officer(officer: dict) -> dict:
    created_at = officer.get("created_at")
    activated = officer.get("activated") is True or (
        "activated" not in officer and _is_active_officer(officer)
    )
    return {
        "id": officer["officer_id"],
        "name": officer["name"],
        "email": officer["email"],
        "phone": officer.get("phone") or officer.get("phone_number", ""),
        "department": _assignment_name(
            officer,
            "department",
            "department_id",
            departments_collection,
            "department_name",
        ),
        "region": _assignment_name(
            officer,
            "region",
            "region_id",
            regions_collection,
            "region_name",
        ),
        "status": officer["status"],
        "activated": activated,
        "activation_status": "Activated" if activated else "Not Yet Activated",
        "created_at": created_at.isoformat() if created_at else None,
    }
