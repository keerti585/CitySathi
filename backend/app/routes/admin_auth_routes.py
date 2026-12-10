import logging
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from argon2.exceptions import InvalidHashError, VerificationError
from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pwdlib.exceptions import UnknownHashError
from pydantic import BaseModel, EmailStr, Field, field_validator
from pymongo.errors import PyMongoError

from app.db.mongodb import database
from app.services.auth_service import password_hash


router = APIRouter(
    prefix="/admin/auth",
    tags=["Administrator Authentication"],
)
# Compatibility endpoint for the shared authentication test
compatibility_router = APIRouter(
    prefix="/auth/admin",
    tags=["Administrator Authentication"],
)
logger = logging.getLogger(__name__)
administrators_collection = database["administrators"]
bearer_scheme = HTTPBearer(auto_error=False)

JWT_ALGORITHM = "HS256"
TOKEN_LIFETIME_MINUTES = 60
MIN_SECRET_LENGTH = 32

# Rate limiting settings (per client IP + email)
MAX_FAILED_ATTEMPTS = 5
LOCKOUT_WINDOW_SECONDS = 15 * 60


# ---------------------------------------------------------------------------
# JWT secret: validated once at startup so the app fails fast
# ---------------------------------------------------------------------------
def _load_jwt_secret() -> str:
    secret = os.getenv("JWT_SECRET")

    if not secret or len(secret) < MIN_SECRET_LENGTH:
        raise RuntimeError(
            f"JWT_SECRET must be set and at least {MIN_SECRET_LENGTH} characters long."
        )

    return secret


JWT_SECRET = _load_jwt_secret()

# Used to keep response time similar when the account does not exist
DUMMY_HASH = password_hash.hash("dummy-password-for-timing")


# ---------------------------------------------------------------------------
# Simple in-memory rate limiter (per process; use Redis for multi-worker setups)
# ---------------------------------------------------------------------------
_failed_attempts: dict[str, list[float]] = {}
_attempts_lock = threading.Lock()


def _attempt_key(request: Request, email: str) -> str:
    client_ip = request.client.host if request.client else "unknown"
    return f"{client_ip}:{email}"


def _recent_failures(key: str) -> list[float]:
    cutoff = time.monotonic() - LOCKOUT_WINDOW_SECONDS
    attempts = [t for t in _failed_attempts.get(key, []) if t > cutoff]

    if attempts:
        _failed_attempts[key] = attempts
    else:
        _failed_attempts.pop(key, None)

    return attempts


def _check_rate_limit(key: str) -> None:
    with _attempts_lock:
        attempts = _recent_failures(key)

        if len(attempts) >= MAX_FAILED_ATTEMPTS:
            retry_after = int(LOCKOUT_WINDOW_SECONDS - (time.monotonic() - attempts[0])) + 1
            raise HTTPException(
                status_code=429,
                detail="Too many failed login attempts. Try again later.",
                headers={"Retry-After": str(max(retry_after, 1))},
            )


def _record_failure(key: str) -> None:
    with _attempts_lock:
        _failed_attempts.setdefault(key, []).append(time.monotonic())


def _clear_failures(key: str) -> None:
    with _attempts_lock:
        _failed_attempts.pop(key, None)


# ---------------------------------------------------------------------------
# Schemas and helpers
# ---------------------------------------------------------------------------
class AdministratorLoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

    @field_validator("password")
    @classmethod
    def reject_whitespace_only_password(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Password is required.")

        return value


def _invalid_token() -> HTTPException:
    return HTTPException(
        status_code=401,
        detail="Invalid or expired administrator token.",
        headers={"WWW-Authenticate": "Bearer"},
    )


def _invalid_credentials() -> HTTPException:
    return HTTPException(
        status_code=401,
        detail="Invalid email or password.",
    )


def _administrator_profile(administrator: dict) -> tuple[str, str]:
    profile = administrator.get("profile")
    profile = profile if isinstance(profile, dict) else {}
    settings = administrator.get("settings")
    settings_profile = settings.get("profile") if isinstance(settings, dict) else {}
    settings_profile = settings_profile if isinstance(settings_profile, dict) else {}

    names = (
        administrator.get("name"),
        profile.get("name"),
        administrator.get("display_name"),
        administrator.get("full_name"),
        settings_profile.get("name"),
    )
    valid_names = [
        value.strip()
        for value in names
        if isinstance(value, str) and value.strip()
    ]
    name = next(
        (value for value in valid_names if value.casefold() != "administrator"),
        valid_names[0] if valid_names else "Administrator",
    )

    phone = next(
        (
            value.strip()
            for value in (
                administrator.get("phone"),
                administrator.get("contact_number"),
                profile.get("phone"),
                settings_profile.get("phone"),
            )
            if isinstance(value, str) and value.strip()
        ),
        "",
    )
    return name, phone


# ---------------------------------------------------------------------------
# Login
# ---------------------------------------------------------------------------
@router.post("/login")
def administrator_login(body: AdministratorLoginRequest, request: Request):
    email = str(body.email).strip().lower()
    attempt_key = _attempt_key(request, email)

    _check_rate_limit(attempt_key)

    try:
        administrator = administrators_collection.find_one({"email": email})
    except PyMongoError as exc:
        logger.exception("Administrator account lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to process administrator login.",
        ) from exc

    is_valid_admin = bool(
        administrator
        and administrator.get("role") == "admin"
        and isinstance(administrator.get("password_hash"), str)
        and administrator["password_hash"]
    )

    # Always run a hash verification so timing does not reveal whether the account exists
    hash_to_check = administrator["password_hash"] if is_valid_admin else DUMMY_HASH

    try:
        password_is_valid = password_hash.verify(body.password, hash_to_check)
    except (InvalidHashError, UnknownHashError, VerificationError):
        password_is_valid = False

    if not (is_valid_admin and password_is_valid):
        _record_failure(attempt_key)
        raise _invalid_credentials()

    _clear_failures(attempt_key)

    now = datetime.now(timezone.utc)
    access_token = jwt.encode(
        {
            "sub": str(administrator["_id"]),
            "email": email,
            "role": "admin",
            "iat": now,
            "exp": now + timedelta(minutes=TOKEN_LIFETIME_MINUTES),
        },
        JWT_SECRET,
        algorithm=JWT_ALGORITHM,
    )

    return {
        "access_token": access_token,
        "token_type": "bearer",
    }


# ---------------------------------------------------------------------------
# Reusable dependency: use Depends(get_current_admin) on any admin route
# ---------------------------------------------------------------------------
def get_current_admin(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(bearer_scheme),
) -> dict:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise _invalid_token()

    try:
        payload = jwt.decode(
            credentials.credentials,
            JWT_SECRET,
            algorithms=[JWT_ALGORITHM],
            options={"require": ["sub", "email", "role", "iat", "exp"]},
        )
    except jwt.InvalidTokenError as exc:
        raise _invalid_token() from exc

    if (
        not isinstance(payload, dict)
        or not isinstance(payload.get("sub"), str)
        or not payload["sub"]
        or not isinstance(payload.get("email"), str)
        or not payload["email"]
        or not isinstance(payload.get("role"), str)
    ):
        raise _invalid_token()

    if payload["role"] != "admin":
        raise HTTPException(
            status_code=403,
            detail="Administrator access is required.",
        )

    try:
        admin_id = ObjectId(payload["sub"])
    except (InvalidId, TypeError) as exc:
        raise _invalid_token() from exc

    # Confirm the account still exists and is still an admin
    try:
        administrator = administrators_collection.find_one({"_id": admin_id})
    except PyMongoError as exc:
        logger.exception("Administrator token verification lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to verify administrator.",
        ) from exc

    if (
        not administrator
        or administrator.get("role") != "admin"
        or not isinstance(administrator.get("email"), str)
        or not administrator["email"].strip()
    ):
        raise _invalid_token()
    name, phone = _administrator_profile(administrator)
    return {
        "id": str(administrator["_id"]),
        "email": administrator["email"],
        "role": "admin",
        "name": name,
        "phone": phone,
    }


@router.get("/me")
def administrator_me(admin: dict = Depends(get_current_admin)):
    return {
        "email": admin["email"],
        "role": admin["role"],
        "name": admin["name"],
        "phone": admin["phone"],
    }

@compatibility_router.get("/me")
def compatibility_administrator_me(
    admin: dict = Depends(get_current_admin),
):
    return {
        "email": admin["email"],
        "role": admin["role"],
        "name": admin["name"],
        "phone": admin["phone"],
    }