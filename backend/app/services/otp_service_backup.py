"""
OTP service for email verification during citizen registration.

Responsibilities:
- Generate a secure 6-digit OTP
- Store only an HMAC hash of the OTP in MongoDB (never the plaintext)
- Verify the OTP (expiry, max attempts, no reuse)

This file does NOT send emails and has no API routes.
"""

import hashlib
import hmac
import os
import secrets
import logging
from datetime import datetime, timedelta, timezone

from pymongo import ASCENDING, ReturnDocument
from pymongo.errors import PyMongoError

from app.db.mongodb import database

logger = logging.getLogger(__name__)

# ---------- Settings ----------
OTP_EXPIRY_MINUTES = 5
MAX_ATTEMPTS = 5
MIN_SECRET_LENGTH = 32  # reject weak secrets

# Existing database, new/existing collection for verification records
otp_collection = database["email_verifications"]
registration_tickets_collection = database["registration_tickets"]
REGISTRATION_TICKET_EXPIRY_MINUTES = 10

# Remember whether indexes were already created in this run
_indexes_ready = False


# ---------- Errors ----------
class OTPServiceError(Exception):
    """Raised for expected OTP failures. Messages are safe to show users."""


# ---------- Small helper functions ----------
def normalize_email(email: str) -> str:
    """Trim spaces and lowercase the email."""
    if not isinstance(email, str) or not email.strip():
        raise OTPServiceError("A valid email is required.")
    return email.strip().lower()


def generate_otp() -> str:
    """Return a cryptographically secure 6-digit OTP (keeps leading zeros)."""
    return f"{secrets.randbelow(1_000_000):06d}"


def _get_hash_secret() -> bytes:
    """Read the server-side secret from the environment. Fail safely."""
    secret = os.environ.get("OTP_HASH_SECRET", "").strip()
    if len(secret) < MIN_SECRET_LENGTH:
        # Generic message: never reveal the secret or its value
        raise OTPServiceError("OTP service is not configured correctly.")
    return secret.encode("utf-8")


def hash_otp(email: str, otp: str) -> str:
    """HMAC-SHA256 of 'email:otp' using the server secret."""
    message = f"{normalize_email(email)}:{otp}".encode("utf-8")
    return hmac.new(_get_hash_secret(), message, hashlib.sha256).hexdigest()


def _as_utc(value: datetime) -> datetime:
    """MongoDB may return naive datetimes. Treat them as UTC."""
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value



def _ensure_indexes() -> None:
    """Create indexes once: TTL cleanup on expires_at, unique email."""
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
        logger.exception("MongoDB index creation failed")
        raise OTPServiceError(
            "Verification service is unavailable."
        ) from exc


def _ensure_registration_ticket_indexes() -> None:
    """Create indexes for registration tickets."""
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

    except PyMongoError as exc:
        raise OTPServiceError(
            "Registration ticket service is unavailable."
        ) from exc


# ---------- Main functions ----------
def create_and_store_otp(email: str) -> str:
    """
    Create a new OTP for this email, replacing any previous record.
    Returns the plaintext OTP ONLY so the caller can email it.
    Never log or print the returned value.
    """
    email = normalize_email(email)
    _ensure_indexes()

    otp = generate_otp()
    now = datetime.now(timezone.utc)

    record = {
        "email": email,
        "otp_hash": hash_otp(email, otp),
        "created_at": now,
        "expires_at": now + timedelta(minutes=OTP_EXPIRY_MINUTES),
        "attempts": 0,
        "verified": False,
    }

    try:
        # Replaces the whole old record, so the old OTP stops working
        otp_collection.replace_one({"email": email}, record, upsert=True)
    except PyMongoError:
        raise OTPServiceError("Could not create verification code.")

    return otp


def verify_otp(email: str, otp: str) -> tuple[bool, str]:
    """
    Check an OTP. Returns (success, message). Messages are safe to show.
    """
    email = normalize_email(email)
    otp = str(otp).strip()

    # Reject obviously wrong formats without touching the database
    if len(otp) != 6 or not otp.isdigit():
        return False, "Invalid verification code."

    now = datetime.now(timezone.utc)

    try:
        # Atomically claim one attempt, only if the record is still usable
        # (not used, not expired, fewer than MAX_ATTEMPTS used so far).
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

        # Could not claim an attempt: find out why
        if record is None:
            existing = otp_collection.find_one({"email": email})
            if existing is None:
                return False, "No active code. Please request a new one."
            if existing.get("verified"):
                return False, "This code was already used."
            if _as_utc(existing["expires_at"]) <= now:
                return False, "Code expired. Please request a new one."
            return False, "Too many incorrect attempts. Please request a new code."

        # Compare hashes in constant time
        expected = record["otp_hash"]
        supplied = hash_otp(email, otp)
        if not hmac.compare_digest(expected, supplied):
            remaining = MAX_ATTEMPTS - record["attempts"]
            if remaining <= 0:
                return False, "Too many incorrect attempts. Please request a new code."
            return False, "Invalid verification code."

        # Correct code: mark as used. Filter on verified=False so two
        # simultaneous requests cannot both succeed.
        result = otp_collection.update_one(
            {"_id": record["_id"], "verified": False},
            {"$set": {"verified": True, "verified_at": now}},
        )
        if result.modified_count != 1:
            return False, "This code was already used."

        return True, "Email verified successfully."

    except PyMongoError:
        return False, "Verification service is unavailable. Try again later."

def create_registration_ticket(email: str) -> str:
    """Create a short-lived ticket for a verified email."""
    email = normalize_email(email)
    _ensure_registration_ticket_indexes()
    token = secrets.token_urlsafe(32)
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()

    now = datetime.now(timezone.utc)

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
    except PyMongoError:
        raise OTPServiceError(
            "Could not create a registration ticket."
        )

    # Return the original token only to the API caller.
    # Never log or store the plaintext token.
    return token
def consume_registration_ticket(
    email: str,
    token: str,
) -> bool:
    """Validate and atomically consume a registration ticket."""
    email = normalize_email(email)
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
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
        raise OTPServiceError(
            "Registration ticket service is unavailable."
        ) from exc