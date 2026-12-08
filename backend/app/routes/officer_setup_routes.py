import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Literal

import jwt
from fastapi import APIRouter, HTTPException, Request, status
from pydantic import BaseModel, ConfigDict, Field, StrictStr, ValidationError
from pymongo.errors import PyMongoError

from app.routes.admin_auth_routes import JWT_ALGORITHM, JWT_SECRET
from app.services.complaint_assignment_service import reconcile_pending_complaints
from app.services.otp_service import OTPServiceError
from app.services.officer_service import (
    DuplicateOfficerEmailError,
    ExpiredOfficerSetupCodeError,
    InactiveOfficerDepartmentError,
    InactiveOfficerRegionError,
    InvalidDepartmentIdError,
    InvalidOfficerRegionIdError,
    InvalidOfficerSetupCredentialsError,
    OfficerAlreadyActiveForRegionError,
    OfficerDepartmentNotFoundError,
    OfficerNotEligibleForSetupError,
    OfficerRegionNotFoundError,
    OfficerSetupAttemptsExceededError,
    UsedOfficerSetupCodeError,
    complete_officer_setup,
    verify_officer_setup_code,
)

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

    setup_token: StrictStr = Field(min_length=1, max_length=2000)
    password: StrictStr = Field(min_length=8, max_length=128)


class OfficerSetupCompletionResponse(BaseModel):
    officer_id: str
    name: str
    email: str
    status: Literal["active"]
    complaints_assigned: int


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
        officer_id = verify_officer_setup_code(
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


@router.post(
    "/complete",
    response_model=OfficerSetupCompletionResponse,
)
def complete_setup(body: OfficerSetupCompletionRequest):
    try:
        payload = jwt.decode(
            body.setup_token,
            JWT_SECRET,
            algorithms=[JWT_ALGORITHM],
        )
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Officer setup session has expired. Verify the setup code again.",
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Officer setup session.",
        ) from exc

    officer_id = payload.get("officer_id")
    if (
        payload.get("purpose") != OFFICER_SETUP_AUTH_PURPOSE
        or not isinstance(officer_id, str)
        or payload.get("sub") != officer_id
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Officer setup session.",
        )

    try:
        officer = complete_officer_setup(officer_id, body.password)
        assigned_count = reconcile_pending_complaints(
            department_id=officer.get("department_id"),
            region_id=officer.get("region_id"),
        )
        return {
            **officer,
            "complaints_assigned": assigned_count,
        }
    except InvalidOfficerSetupCredentialsError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Officer setup credentials are invalid or expired.",
        ) from exc
    except (
        OfficerNotEligibleForSetupError,
        OfficerAlreadyActiveForRegionError,
    ) as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except DuplicateOfficerEmailError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except (InactiveOfficerDepartmentError, InactiveOfficerRegionError) as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except (InvalidDepartmentIdError, InvalidOfficerRegionIdError) as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except OfficerDepartmentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except OfficerRegionNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except PyMongoError as exc:
        logger.exception("Officer setup completion or assignment failed.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail=(
                "Officer setup may have completed, but assignment could not be "
                "refreshed. Check the Officer status and retry after recovery."
            ),
        ) from exc
