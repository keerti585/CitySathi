"""
OTP service for CivicConnect.

Responsibilities:
- Generate secure 6-digit OTPs.
- Store only HMAC hashes of OTPs.
- Verify OTP expiry, attempt limits and one-time use.
- Enforce a resend cooldown for OTP requests.
- Create and consume registration tickets (only for verified emails).
- Handle separate password-reset OTPs.
- Generate and consume single-use password-reset tokens.

This file does NOT send emails and has no API routes.
"""

import hashlib
import hmac
import os
import secrets
import logging

from datetime import datetime, timedelta, timezone
from typing import Optional

from pymongo import ASCENDING, ReturnDocument
from pymongo.errors import PyMongoError

from app.db.mongodb import database

logger = logging.getLogger(__name__)


# ---------- Settings ----------

OTP_EXPIRY_MINUTES = 5
MAX_ATTEMPTS = 5
MIN_SECRET_LENGTH = 32
RESEND_COOLDOWN_SECONDS = 60

REGISTRATION_TICKET_EXPIRY_MINUTES = 10
PASSWORD_RESET_TOKEN_EXPIRY_MINUTES = 10

# Purposes are mixed into the hash so a registration OTP hash
# can never match a password-reset OTP hash (and vice versa).
PURPOSE_REGISTER = "register"
PURPOSE_RESET = "reset"


# ---------- Collections ----------

# Registration collections
otp_collection = database["email_verifications"]
registration_tickets_collection = database["registration_tickets"]

# Password-reset collections
password_reset_otp_collection = database["password_reset_verifications"]
password_reset_tokens_collection = database["password_reset_tokens"]


_indexes_ready = False
_registration_ticket_indexes_ready = False
_password_reset_indexes_ready = False


# ---------- Errors ----------

class OTPServiceError(Exception):
    """Raised for expected OTP service failures."""


# ---------- Helper functions ----------

def normalize_email(email: str) -> str:
    """Trim spaces and lowercase the email."""

    if not isinstance(email, str) or not email.strip():
        raise OTPServiceError("A valid email is required.")

    return email.strip().lower()


def generate_otp() -> str:
    """Generate a secure 6-digit OTP."""

    return f"{secrets.randbelow(1_000_000):06d}"


def _get_hash_secret() -> bytes:
    """Read the OTP hashing secret from environment variables."""

    secret = os.environ.get("OTP_HASH_SECRET", "").strip()

    if len(secret) < MIN_SECRET_LENGTH:
        raise OTPServiceError(
            "OTP service is not configured correctly."
        )

    return secret.encode("utf-8")


def hash_otp(email: str, otp: str, purpose: str) -> str:
    """Generate an HMAC-SHA256 hash of purpose, email and OTP."""

    message = f"{purpose}:{normalize_email(email)}:{otp}".encode("utf-8")

    return hmac.new(
        _get_hash_secret(),
        message,
        hashlib.sha256,
    ).hexdigest()


def _as_utc(value: datetime) -> datetime:
    """Treat MongoDB naive datetimes as UTC."""

    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)

    return value


def _check_resend_cooldown(existing: Optional[dict], now: datetime) -> None:
    """Raise an error if a code was requested too recently."""

    if not existing or "created_at" not in existing:
        return

    elapsed = (now - _as_utc(existing["created_at"])).total_seconds()

    if elapsed < RESEND_COOLDOWN_SECONDS:
        raise OTPServiceError(
            "Please wait before requesting another code."
        )


# ---------- Registration OTP indexes ----------

def _ensure_indexes() -> None:
    """Create registration OTP indexes once."""

    global _indexes_ready

    if _indexes_ready:
        return

    try:
        otp_collection.create_index(
            [("expires_at", ASCENDING)],
            expireAfterSeconds=0,
            name="expires_at_ttl",
        )

        otp_collection.create_index(
            [("email", ASCENDING)],
            unique=True,
            name="email_unique",
        )

        _indexes_ready = True

    except PyMongoError as exc:
        logger.exception("MongoDB registration OTP index creation failed")

        raise OTPServiceError(
            "Verification service is unavailable."
        ) from exc


def _ensure_registration_ticket_indexes() -> None:
    """Create registration ticket indexes once."""

    global _registration_ticket_indexes_ready

    if _registration_ticket_indexes_ready:
        return

    try:
        registration_tickets_collection.create_index(
            [("expires_at", ASCENDING)],
            expireAfterSeconds=0,
            name="registration_ticket_expiry_ttl",
        )

        registration_tickets_collection.create_index(
            [("token_hash", ASCENDING)],
            unique=True,
            name="registration_ticket_token_unique",
        )

        _registration_ticket_indexes_ready = True

    except PyMongoError as exc:
        logger.exception("Registration ticket index creation failed")

        raise OTPServiceError(
            "Registration ticket service is unavailable."
        ) from exc


# ---------- Password-reset indexes ----------

def _ensure_password_reset_indexes() -> None:
    """Create password-reset OTP and token indexes once."""

    global _password_reset_indexes_ready

    if _password_reset_indexes_ready:
        return

    try:
        password_reset_otp_collection.create_index(
            [("expires_at", ASCENDING)],
            expireAfterSeconds=0,
            name="password_reset_otp_expiry_ttl",
        )

        password_reset_otp_collection.create_index(
            [("email", ASCENDING)],
            unique=True,
            name="password_reset_email_unique",
        )

        password_reset_tokens_collection.create_index(
            [("expires_at", ASCENDING)],
            expireAfterSeconds=0,
            name="password_reset_token_expiry_ttl",
        )

        password_reset_tokens_collection.create_index(
            [("token_hash", ASCENDING)],
            unique=True,
            name="password_reset_token_unique",
        )

        _password_reset_indexes_ready = True

    except PyMongoError as exc:
        logger.exception("Password-reset index creation failed")

        raise OTPServiceError(
            "Password-reset service is unavailable."
        ) from exc


# ==========================================================
# REGISTRATION OTP FUNCTIONS
# ==========================================================

def create_and_store_otp(email: str) -> str:
    """Create and store an OTP for citizen registration."""

    email = normalize_email(email)

    _ensure_indexes()

    now = datetime.now(timezone.utc)

    # Resend cooldown
    try:
        existing = otp_collection.find_one({"email": email})
    except PyMongoError as exc:
        raise OTPServiceError(
            "Could not create verification code."
        ) from exc

    _check_resend_cooldown(existing, now)

    otp = generate_otp()

    record = {
        "email": email,
        "otp_hash": hash_otp(email, otp, PURPOSE_REGISTER),
        "created_at": now,
        "expires_at": now + timedelta(minutes=OTP_EXPIRY_MINUTES),
        "attempts": 0,
        "verified": False,
        "ticket_issued": False,
    }

    try:
        otp_collection.replace_one(
            {"email": email},
            record,
            upsert=True,
        )

    except PyMongoError as exc:
        raise OTPServiceError(
            "Could not create verification code."
        ) from exc

    return otp


def verify_otp(email: str, otp: str) -> tuple[bool, str]:
    """Verify a registration OTP."""

    email = normalize_email(email)
    otp = str(otp).strip()

    if len(otp) != 6 or not otp.isdigit():
        return False, "Invalid verification code."

    now = datetime.now(timezone.utc)

    try:
        _ensure_indexes()

        record = otp_collection.find_one_and_update(
            {
                "email": email,
                "verified": False,
                "expires_at": {"$gt": now},
                "attempts": {"$lt": MAX_ATTEMPTS},
            },
            {"$inc": {"attempts": 1}},
            return_document=ReturnDocument.AFTER,
        )

        if record is None:
            existing = otp_collection.find_one(
                {"email": email}
            )

            if existing is None:
                return False, "No active code. Please request a new one."

            if existing.get("verified"):
                return False, "This code was already used."

            if _as_utc(existing["expires_at"]) <= now:
                return False, "Code expired. Please request a new one."

            return False, "Too many incorrect attempts. Please request a new code."

        expected = record["otp_hash"]
        supplied = hash_otp(email, otp, PURPOSE_REGISTER)

        if not hmac.compare_digest(expected, supplied):
            remaining = MAX_ATTEMPTS - record["attempts"]

            if remaining <= 0:
                return False, "Too many incorrect attempts. Please request a new code."

            return False, "Invalid verification code."

        result = otp_collection.update_one(
            {
                "_id": record["_id"],
                "verified": False,
            },
            {
                "$set": {
                    "verified": True,
                    "verified_at": now,
                }
            },
        )

        if result.modified_count != 1:
            return False, "This code was already used."

        return True, "Email verified successfully."

    except OTPServiceError:
        return False, "Verification service is unavailable. Try again later."

    except PyMongoError:
        logger.exception("Registration OTP verification failed")

        return False, "Verification service is unavailable. Try again later."


def create_registration_ticket(email: str) -> str:
    """
    Create a short-lived ticket for a verified registration email.

    The email must have a verified, unexpired OTP that has not
    already been exchanged for a ticket.
    """

    email = normalize_email(email)

    _ensure_indexes()
    _ensure_registration_ticket_indexes()

    now = datetime.now(timezone.utc)

    # Ensure a verified OTP can issue only one registration ticket.
    try:
        verified_otp = otp_collection.find_one_and_update(
            {
                "email": email,
                "verified": True,
                "ticket_issued": {"$ne": True},
                "expires_at": {"$gt": now},
            },
            {
                "$set": {
                    "ticket_issued": True,
                    "ticket_issued_at": now,
                }
            },
            return_document=ReturnDocument.AFTER,
        )

    except PyMongoError as exc:
        logger.exception("Registration ticket verification check failed")

        raise OTPServiceError(
            "Registration ticket service is unavailable."
        ) from exc

    if verified_otp is None:
        raise OTPServiceError(
            "Email is not verified or the code has expired."
        )

    token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(
        token.encode("utf-8")
    ).hexdigest()

    ticket = {
        "email": email,
        "token_hash": token_hash,
        "created_at": now,
        "expires_at": now + timedelta(
            minutes=REGISTRATION_TICKET_EXPIRY_MINUTES
        ),
        "used": False,
    }

    try:
        registration_tickets_collection.insert_one(ticket)

    except PyMongoError as exc:
        logger.exception("Registration ticket creation failed")

        raise OTPServiceError(
            "Could not create a registration ticket."
        ) from exc

    return token


def consume_registration_ticket(
    email: str,
    token: str,
) -> bool:
    """Validate and atomically consume a registration ticket."""

    if not isinstance(token, str) or not token.strip():
        return False

    email = normalize_email(email)

    token_hash = hashlib.sha256(
        token.encode("utf-8")
    ).hexdigest()

    now = datetime.now(timezone.utc)

    _ensure_registration_ticket_indexes()

    try:
        ticket = registration_tickets_collection.find_one_and_update(
            {
                "email": email,
                "token_hash": token_hash,
                "used": False,
                "expires_at": {"$gt": now},
            },
            {
                "$set": {
                    "used": True,
                    "used_at": now,
                }
            },
            return_document=ReturnDocument.AFTER,
        )

        return ticket is not None

    except PyMongoError as exc:
        logger.exception("Registration ticket consumption failed")

        raise OTPServiceError(
            "Registration ticket service is unavailable."
        ) from exc


# ==========================================================
# PASSWORD-RESET OTP FUNCTIONS
# ==========================================================

def create_and_store_password_reset_otp(email: str) -> str:
    """Generate and store a separate password-reset OTP."""

    email = normalize_email(email)

    _ensure_password_reset_indexes()

    now = datetime.now(timezone.utc)

    # Resend cooldown
    try:
        existing = password_reset_otp_collection.find_one({"email": email})
    except PyMongoError as exc:
        raise OTPServiceError(
            "Could not create password-reset code."
        ) from exc

    _check_resend_cooldown(existing, now)

    otp = generate_otp()

    record = {
        "email": email,
        "otp_hash": hash_otp(email, otp, PURPOSE_RESET),
        "created_at": now,
        "expires_at": now + timedelta(minutes=OTP_EXPIRY_MINUTES),
        "attempts": 0,
        "verified": False,
        "reset_token_issued": False,
    }

    try:
        password_reset_otp_collection.replace_one(
            {"email": email},
            record,
            upsert=True,
        )

    except PyMongoError as exc:
        raise OTPServiceError(
            "Could not create password-reset code."
        ) from exc

    return otp


def verify_password_reset_otp(
    email: str,
    otp: str,
) -> tuple[bool, str]:
    """Verify a password-reset OTP with attempt and expiry checks."""

    email = normalize_email(email)
    otp = str(otp).strip()

    if len(otp) != 6 or not otp.isdigit():
        return False, "Invalid verification code."

    now = datetime.now(timezone.utc)

    try:
        _ensure_password_reset_indexes()

        record = password_reset_otp_collection.find_one_and_update(
            {
                "email": email,
                "verified": False,
                "expires_at": {"$gt": now},
                "attempts": {"$lt": MAX_ATTEMPTS},
            },
            {
                "$inc": {"attempts": 1}
            },
            return_document=ReturnDocument.AFTER,
        )

        if record is None:
            existing = password_reset_otp_collection.find_one(
                {"email": email}
            )

            if existing is None:
                return False, "No active code. Please request a new one."

            if existing.get("verified"):
                return False, "This code was already used."

            if _as_utc(existing["expires_at"]) <= now:
                return False, "Code expired. Please request a new one."

            return False, "Too many incorrect attempts. Please request a new code."

        expected = record["otp_hash"]
        supplied = hash_otp(email, otp, PURPOSE_RESET)

        if not hmac.compare_digest(expected, supplied):
            remaining = MAX_ATTEMPTS - record["attempts"]

            if remaining <= 0:
                return False, "Too many incorrect attempts. Please request a new code."

            return False, "Invalid verification code."

        result = password_reset_otp_collection.update_one(
            {
                "_id": record["_id"],
                "verified": False,
            },
            {
                "$set": {
                    "verified": True,
                    "verified_at": now,
                }
            },
        )

        if result.modified_count != 1:
            return False, "This code was already used."

        return True, "Password-reset code verified successfully."

    except OTPServiceError:
        return False, "Verification service is unavailable. Try again later."

    except PyMongoError:
        logger.exception("Password-reset OTP verification failed")

        return False, "Verification service is unavailable. Try again later."


# ==========================================================
# PASSWORD-RESET TOKEN FUNCTIONS
# ==========================================================

def create_password_reset_token(email: str) -> str:
    """Create a short-lived, single-use token after OTP verification."""

    email = normalize_email(email)

    _ensure_password_reset_indexes()

    token = secrets.token_urlsafe(32)

    token_hash = hashlib.sha256(
        token.encode("utf-8")
    ).hexdigest()

    now = datetime.now(timezone.utc)

    try:
        # Ensure that a verified OTP can issue only one reset token.
        verified_otp = password_reset_otp_collection.find_one_and_update(
            {
                "email": email,
                "verified": True,
                "reset_token_issued": False,
                "expires_at": {"$gt": now},
            },
            {
                "$set": {
                    "reset_token_issued": True,
                    "reset_token_issued_at": now,
                }
            },
            return_document=ReturnDocument.AFTER,
        )

        if verified_otp is None:
            raise OTPServiceError(
                "Verified password-reset code is invalid or expired."
            )

        token_record = {
            "email": email,
            "token_hash": token_hash,
            "created_at": now,
            "expires_at": now + timedelta(
                minutes=PASSWORD_RESET_TOKEN_EXPIRY_MINUTES
            ),
            "used": False,
        }

        password_reset_tokens_collection.insert_one(token_record)

        return token

    except OTPServiceError:
        raise

    except PyMongoError as exc:
        logger.exception("Password-reset token creation failed")

        raise OTPServiceError(
            "Could not create password-reset token."
        ) from exc


def consume_password_reset_token(token: str) -> Optional[str]:
    """
    Validate and atomically consume a password-reset token.

    Returns the associated email if valid.
    Returns None if the token is invalid, expired or already used.
    """

    if not isinstance(token, str) or not token.strip():
        return None

    token_hash = hashlib.sha256(
        token.encode("utf-8")
    ).hexdigest()

    now = datetime.now(timezone.utc)

    _ensure_password_reset_indexes()

    try:
        record = password_reset_tokens_collection.find_one_and_update(
            {
                "token_hash": token_hash,
                "used": False,
                "expires_at": {"$gt": now},
            },
            {
                "$set": {
                    "used": True,
                    "used_at": now,
                }
            },
            return_document=ReturnDocument.AFTER,
        )

        if record is None:
            return None

        return record["email"]

    except PyMongoError as exc:
        logger.exception("Password-reset token consumption failed")

        raise OTPServiceError(
            "Password-reset service is unavailable."
        ) from exc