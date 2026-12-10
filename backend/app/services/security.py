import logging
import os
import secrets
from uuid import uuid4
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pwdlib import PasswordHash

from app.services.officer_security_services import (
    OfficerSecurityDependencyUnavailable,
    check_production_security_store,
    get_officer_security_store,
)

logger = logging.getLogger(__name__)
password_hash = PasswordHash.recommended()
bearer_scheme = HTTPBearer(auto_error=False)


def create_access_token(subject: str, role: str, **claims) -> str:
    secret = os.getenv("JWT_SECRET", "")
    if len(secret) < 32:
        logger.error("JWT_SECRET is missing or shorter than 32 characters.")
        raise HTTPException(
            status_code=500,
            detail="Authentication configuration error.",
        )

    now = datetime.now(timezone.utc)
    payload = {
        "sub": subject,
        "role": role,
        "iat": now,
        "exp": now + timedelta(minutes=60),
        **claims,
    }
    return jwt.encode(payload, secret, algorithm="HS256")


def create_officer_access_token(officer_id: str) -> str:
    try:
        generation = get_officer_security_store().current_generation(officer_id)
    except OfficerSecurityDependencyUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return create_access_token(
        officer_id,
        "officer",
        officer_id=officer_id,
        jti=uuid4().hex,
        session_generation=generation,
    )


def authenticate_admin(admin_id: str, password: str) -> bool:
    configured_id = os.getenv("ADMIN_ID", "").strip()
    configured_hash = os.getenv("ADMIN_PASSWORD_HASH", "").strip()
    if not configured_id or not configured_hash:
        logger.error("ADMIN_ID or ADMIN_PASSWORD_HASH is not configured.")
        raise HTTPException(
            status_code=500,
            detail="Administrator authentication is not configured.",
        )

    try:
        password_matches = password_hash.verify(password, configured_hash)
    except Exception as exc:
        logger.exception("Configured administrator password hash is invalid.")
        raise HTTPException(
            status_code=500,
            detail="Administrator authentication configuration error.",
        ) from exc

    return secrets.compare_digest(admin_id.strip(), configured_id) and password_matches


def require_admin(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
):
    if credentials is None:
        raise HTTPException(status_code=401, detail="Administrator login required.")

    secret = os.getenv("JWT_SECRET", "")
    if len(secret) < 32:
        logger.error("JWT_SECRET is missing or shorter than 32 characters.")
        raise HTTPException(
            status_code=500,
            detail="Authentication configuration error.",
        )

    try:
        payload = jwt.decode(credentials.credentials, secret, algorithms=["HS256"])
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired session.") from exc

    configured_id = os.getenv("ADMIN_ID", "").strip()
    if payload.get("role") != "admin" or not configured_id or not secrets.compare_digest(
        str(payload.get("sub", "")), configured_id
    ):
        raise HTTPException(status_code=403, detail="Administrator access required.")
    return payload


def require_officer(
    credentials: HTTPAuthorizationCredentials = Depends(bearer_scheme),
):
    if credentials is None:
        raise HTTPException(status_code=401, detail="Officer login required.")

    secret = os.getenv("JWT_SECRET", "")
    if len(secret) < 32:
        logger.error("JWT_SECRET is missing or shorter than 32 characters.")
        raise HTTPException(
            status_code=500,
            detail="Authentication configuration error.",
        )

    try:
        payload = jwt.decode(credentials.credentials, secret, algorithms=["HS256"])
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired session.") from exc

    if (
        payload.get("role") != "officer"
        or not payload.get("officer_id")
        or payload.get("sub") != payload.get("officer_id")
        or not payload.get("jti")
        or not payload.get("session_generation")
    ):
        raise HTTPException(status_code=403, detail="Officer access required.")

    try:
        check_production_security_store()
        current_generation = get_officer_security_store().current_generation(
            payload["officer_id"]
        )
    except OfficerSecurityDependencyUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not secrets.compare_digest(
        str(payload["session_generation"]),
        current_generation,
    ):
        raise HTTPException(status_code=401, detail="Officer session has been revoked.")

    from app.services.officer_service import OfficerServiceError, get_active_officer

    try:
        get_active_officer(payload["officer_id"])
    except OfficerServiceError as exc:
        message = str(exc).lower()
        if "unavailable" in message and message != "officer account is unavailable.":
            raise HTTPException(
                status_code=503,
                detail="Officer account service is unavailable.",
            ) from exc
        raise HTTPException(status_code=401, detail="Officer session is no longer active.") from exc
    return payload
