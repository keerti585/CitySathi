import logging
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator
from pymongo.errors import PyMongoError

from app.routes.admin_auth_routes import get_current_admin
from app.services.complaint_assignment_service import (
    reconcile_pending_complaints,
    release_officer_complaints,
)
from app.services.otp_service import OTPServiceError
from app.services.officer_service import (
    DuplicateOfficerEmailError,
    InactiveOfficerDepartmentError,
    InactiveOfficerRegionError,
    InvalidDepartmentIdError,
    InvalidOfficerIdError,
    InvalidOfficerNameError,
    InvalidOfficerPhoneNumberError,
    InvalidOfficerRegionIdError,
    OfficerDepartmentNotFoundError,
    OfficerAlreadyActiveForRegionError,
    OfficerNotEligibleForActivationError,
    OfficerRegionNotFoundError,
    create_officer as save_officer,
    list_officers as find_officers,
    normalize_officer_name,
    update_officer_status as save_officer_status,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/admin/officers", tags=["Administrator Officers"])


class OfficerCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    phone_number: str = Field(min_length=1, max_length=20)
    department_id: str = Field(min_length=1, max_length=20)
    region_id: str = Field(min_length=1, max_length=20)

    @field_validator("name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        return normalize_officer_name(value)

    @field_validator("department_id")
    @classmethod
    def normalize_department_id(cls, value: str) -> str:
        return value.strip().upper()

    @field_validator("region_id")
    @classmethod
    def normalize_region_id(cls, value: str) -> str:
        return value.strip().upper()


class OfficerCreateResponse(BaseModel):
    officer_id: str
    setup_code: str = Field(pattern=r"^\d{6}$")
    name: str
    email: EmailStr
    phone_number: str
    department_id: str
    region_id: str
    status: Literal["pending_setup"]
    setup_code_expires_at: datetime


class OfficerDirectoryResponse(BaseModel):
    officer_id: str
    name: str
    email: EmailStr
    phone_number: str | None
    department_id: str | None
    department_name: str | None
    region_id: str | None
    region_name: str | None
    status: str
    created_at: datetime | None


class OfficerStatusRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["active", "inactive"]


def _database_unavailable(exc: PyMongoError) -> None:
    logger.exception("Administrator officer database operation failed.")
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Officer service is temporarily unavailable.",
    ) from exc


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=OfficerCreateResponse,
)
def create_officer(
    body: OfficerCreateRequest,
    admin: dict = Depends(get_current_admin),
):
    try:
        return save_officer(
            name=body.name,
            email=str(body.email),
            phone_number=body.phone_number,
            department_id=body.department_id,
            region_id=body.region_id,
            created_by_admin_id=admin["id"],
        )
    except InvalidOfficerNameError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except InvalidDepartmentIdError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except OfficerDepartmentNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except InactiveOfficerDepartmentError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except InvalidOfficerRegionIdError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except OfficerRegionNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except InactiveOfficerRegionError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except InvalidOfficerPhoneNumberError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except DuplicateOfficerEmailError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except OTPServiceError as exc:
        logger.exception("Officer setup-code service is unavailable.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Officer service is temporarily unavailable.",
        ) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.get("", response_model=list[OfficerDirectoryResponse])
def list_officers(admin: dict = Depends(get_current_admin)):
    try:
        return find_officers()
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.patch("/{officer_id}/status", response_model=OfficerDirectoryResponse)
def update_officer_status(
    officer_id: str,
    body: OfficerStatusRequest,
    admin: dict = Depends(get_current_admin),
):
    try:
        updated = save_officer_status(officer_id, body.status)
        if body.status == "active":
            try:
                reconcile_pending_complaints(
                    department_id=updated.get("department_id"),
                    region_id=updated.get("region_id"),
                )
            except PyMongoError as exc:
                logger.exception(
                    "Officer status saved but pending complaint reconciliation failed."
                )
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=(
                        "Officer status was saved, but pending complaint "
                        "assignment could not be refreshed. Retry after service recovery."
                    ),
                ) from exc
        else:
            try:
                release_officer_complaints(updated["_id"])
            except PyMongoError as exc:
                logger.exception(
                    "Officer status saved but complaint release failed."
                )
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=(
                        "Officer was deactivated, but assigned complaints could "
                        "not be released. Retry after service recovery."
                    ),
                ) from exc
            try:
                reconcile_pending_complaints()
            except PyMongoError as exc:
                logger.exception(
                    "Officer was deactivated, but pending complaint reassignment failed."
                )
                raise HTTPException(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    detail=(
                        "Officer remains deactivated; any released complaints remain "
                        "pending because reassignment could not be refreshed. Retry "
                        "after service recovery."
                    ),
                ) from exc
        directory = find_officers()
        result = next(
            (officer for officer in directory if officer["officer_id"] == updated["officer_id"]),
            None,
        )
        if result is None:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Officer not found after the status update.",
            )
        return result
    except InvalidOfficerIdError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except OfficerNotEligibleForActivationError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except OfficerAlreadyActiveForRegionError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except InvalidDepartmentIdError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except InvalidOfficerRegionIdError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except (OfficerDepartmentNotFoundError, OfficerRegionNotFoundError) as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except (InactiveOfficerDepartmentError, InactiveOfficerRegionError) as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)
