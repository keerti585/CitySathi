import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Literal

import jwt
from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field, StrictStr, ValidationError
from pymongo.errors import PyMongoError
from starlette.concurrency import run_in_threadpool

from app.routes.admin_auth_routes import JWT_ALGORITHM, JWT_SECRET
from app.services.complaint_assignment_service import reconcile_pending_complaints
from app.services.otp_service import OTPServiceError
from app.services.admin_officer_service import (
    ExpiredOfficerSetupCodeError,
    InactiveOfficerDepartmentError,
    InactiveOfficerRegionError,
    InvalidDepartmentIdError,
    InvalidOfficerRegionIdError,
    InvalidOfficerSetupCredentialsError,
    OFFICER_ID_PATTERN,
    OfficerNotEligibleForSetupError,
    OfficerRegionNotFoundError,
    OfficerSetupAttemptsExceededError,
    UsedOfficerSetupCodeError,
    verify_officer_setup_code,
)
from app.services.officer_service import OfficerServiceError, complete_officer_setup

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/officer/setup", tags=["Officer Setup"])

OFFICER_SETUP_AUTH_PURPOSE = "officer_password_setup"
OFFICER_SETUP_TOKEN_LIFETIME_MINUTES = 10


class OfficerSetupVerificationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    officer_id: StrictStr = Field(pattern=r"^OFF\d{4,}$")
    setup_code: StrictStr = Field(pattern=r"^\d{6}$")


class OfficerSetupVerificationResponse(BaseModel):
    setup_token: str
    token_type: Literal["bearer"]
    expires_in: int


class OfficerSetupCompletionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    setup_token: StrictStr = Field(min_length=1, max_length=2048)
    new_password: StrictStr = Field(min_length=8, max_length=128)


def _database_unavailable(exc: PyMongoError) -> None:
    logger.error("Officer setup database operation failed.")
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Unable to verify setup credentials.",
    ) from exc


@router.post(
    "/verify",
    response_model=OfficerSetupVerificationResponse,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                "application/json": {
                    "schema": OfficerSetupVerificationRequest.model_json_schema(),
                }
            },
        }
    },
)
async def verify_setup_code(request: Request):
    try:
        body = OfficerSetupVerificationRequest.model_validate(
            await request.json()
        )
    except (ValidationError, json.JSONDecodeError, UnicodeDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid Officer ID or setup code.",
        ) from exc

    try:
        officer_id = await run_in_threadpool(
            verify_officer_setup_code,
            body.officer_id,
            body.setup_code,
        )
        now = datetime.now(timezone.utc)
        expires_at = now + timedelta(
            minutes=OFFICER_SETUP_TOKEN_LIFETIME_MINUTES
        )
        setup_token = jwt.encode(
            {
                "sub": officer_id,
                "officer_id": officer_id,
                "purpose": OFFICER_SETUP_AUTH_PURPOSE,
                "iat": now,
                "exp": expires_at,
            },
            JWT_SECRET,
            algorithm=JWT_ALGORITHM,
        )
        return {
            "setup_token": setup_token,
            "token_type": "bearer",
            "expires_in": OFFICER_SETUP_TOKEN_LIFETIME_MINUTES * 60,
        }
    except InvalidOfficerSetupCredentialsError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Officer ID or setup code.",
        ) from exc
    except ExpiredOfficerSetupCodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Setup code has expired.",
        ) from exc
    except UsedOfficerSetupCodeError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Setup code has already been used.",
        ) from exc
    except OfficerSetupAttemptsExceededError as exc:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Maximum setup-code attempts exceeded.",
        ) from exc
    except OfficerNotEligibleForSetupError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Officer is not eligible for setup.",
        ) from exc
    except OTPServiceError as exc:
        logger.error("Officer setup-code verification is unavailable.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to verify setup credentials.",
        ) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.post("/complete")
def complete_setup(request: OfficerSetupCompletionRequest):
    try:
        claims = jwt.decode(
            request.setup_token,
            JWT_SECRET,
            algorithms=[JWT_ALGORITHM],
            options={
                "require": ["exp", "sub", "officer_id", "purpose"],
            },
        )
    except jwt.InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Setup token is invalid or expired.",
        ) from exc

    if not isinstance(claims, dict):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Setup token is invalid or expired.",
        )

    officer_id = claims.get("officer_id")
    if (
        claims.get("purpose") != OFFICER_SETUP_AUTH_PURPOSE
        or not isinstance(officer_id, str)
        or claims.get("sub") != officer_id
        or not OFFICER_ID_PATTERN.fullmatch(officer_id)
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Setup token is invalid or expired.",
        )

    try:
        complete_officer_setup(officer_id, request.new_password)
    except OfficerServiceError as exc:
        message = str(exc)
        if "already been completed" in message:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=message,
            ) from exc
        if "unavailable" in message:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=message,
            ) from exc
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=message,
        ) from exc

    return {"message": "Officer account activated successfully."}
