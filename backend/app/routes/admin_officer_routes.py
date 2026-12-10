import logging
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import (
    BaseModel,
    ConfigDict,
    EmailStr,
    Field,
    StrictBool,
    field_validator,
)
from pymongo.errors import PyMongoError

from app.routes.admin_auth_routes import get_current_admin
from app.services.complaint_assignment_service import (
    reconcile_pending_complaints,
    release_officer_complaints,
)
from app.services.otp_service import OTPServiceError
from app.services.admin_officer_service import (
    DuplicateOfficerEmailError,
    InactiveOfficerDepartmentError,
    InactiveOfficerRegionError,
    InvalidOfficerIdError,
    InvalidDepartmentIdError,
    InvalidOfficerNameError,
    InvalidOfficerPhoneNumberError,
    InvalidOfficerRegionIdError,
    OfficerNotFoundError,
    OfficerDepartmentNotFoundError,
    OfficerAlreadyActiveForRegionError,
    OfficerNotEligibleForActivationError,
    OfficerRegionNotFoundError,
    create_officer as save_officer,
    get_officer as find_officer,
    list_officers as find_officers,
    normalize_officer_name,
    update_officer as save_officer_details,
    update_officer_availability as save_officer_availability,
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


class OfficerDetailsUpdateRequest(BaseModel):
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


class OfficerAvailabilityUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    is_active: StrictBool


class OfficerCreateResponse(BaseModel):
    officer_id: str
    setup_code: str = Field(pattern=r"^\d{6}$")
    name: str
    email: EmailStr
    phone_number: str
    department_id: str
    region_id: str
    status: Literal["pending_setup"]
    is_active: bool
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
    is_active: bool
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


@router.get("/{officer_id}", response_model=OfficerDirectoryResponse)
def get_officer_details(
    officer_id: str,
    admin: dict = Depends(get_current_admin),
):
    try:
        return find_officer(officer_id)
    except InvalidOfficerIdError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except OfficerNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.put("/{officer_id}", response_model=OfficerDirectoryResponse)
def update_officer_details(
    officer_id: str,
    body: OfficerDetailsUpdateRequest,
    admin: dict = Depends(get_current_admin),
):
    try:
        return save_officer_details(
            officer_id=officer_id,
            name=body.name,
            email=str(body.email),
            phone_number=body.phone_number,
            department_id=body.department_id,
            region_id=body.region_id,
        )
    except InvalidOfficerIdError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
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
    except OfficerNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.patch(
    "/{officer_id}/status",
    response_model=OfficerDirectoryResponse,
)
def update_officer_status(
    officer_id: str,
    body: OfficerAvailabilityUpdateRequest,
    admin: dict = Depends(get_current_admin),
):
    try:
        return save_officer_availability(officer_id, body.is_active)
    except InvalidOfficerIdError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except OfficerNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)
