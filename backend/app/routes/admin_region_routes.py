import logging
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from pymongo.errors import PyMongoError

from app.routes.admin_auth_routes import get_current_admin
from app.services.admin_region_service import (
    DuplicateRegionNameError,
    InvalidRegionIdError,
    InvalidRegionNameError,
    RegionNotFoundError,
    create_region as save_region,
    get_region as find_region,
    list_regions as find_regions,
    normalize_region_name,
    normalize_location_names,
    update_region as save_region_details,
    update_region_status as save_region_status,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/admin/regions", tags=["Administrator Regions"])


class RegionDetails(BaseModel):
    model_config = ConfigDict(extra="forbid")

    region_name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)
    location_names: list[str] | None = Field(default=None, max_length=50)

    @field_validator("region_name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        return normalize_region_name(value)

    @field_validator("description")
    @classmethod
    def normalize_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None

    @field_validator("location_names")
    @classmethod
    def normalize_locations(cls, value: list[str] | None) -> list[str] | None:
        if value is None:
            return None
        return normalize_location_names(value)


class RegionStatusUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["active", "inactive"]


class RegionResponse(BaseModel):
    region_id: str
    region_name: str
    description: str | None
    location_names: list[str] = Field(default_factory=list)
    status: Literal["active", "inactive"]
    created_at: datetime
    updated_at: datetime


def _database_unavailable(exc: PyMongoError) -> None:
    logger.exception("Administrator region database operation failed.")
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Region service is temporarily unavailable.",
    ) from exc


def _raise_region_error(exc: Exception) -> None:
    if isinstance(exc, InvalidRegionIdError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    if isinstance(exc, RegionNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    if isinstance(exc, DuplicateRegionNameError):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        ) from exc
    if isinstance(exc, InvalidRegionNameError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    raise exc


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=RegionResponse,
)
def create_region(
    body: RegionDetails,
    admin: dict = Depends(get_current_admin),
):
    try:
        return save_region(
            body.region_name,
            body.description,
            body.location_names,
        )
    except (
        InvalidRegionIdError,
        InvalidRegionNameError,
        RegionNotFoundError,
        DuplicateRegionNameError,
    ) as exc:
        _raise_region_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.get("", response_model=list[RegionResponse])
def list_regions(admin: dict = Depends(get_current_admin)):
    try:
        return find_regions()
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.get("/{region_id}", response_model=RegionResponse)
def get_region(
    region_id: str,
    admin: dict = Depends(get_current_admin),
):
    try:
        return find_region(region_id)
    except (
        InvalidRegionIdError,
        InvalidRegionNameError,
        RegionNotFoundError,
        DuplicateRegionNameError,
    ) as exc:
        _raise_region_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.put("/{region_id}", response_model=RegionResponse)
def update_region(
    region_id: str,
    body: RegionDetails,
    admin: dict = Depends(get_current_admin),
):
    try:
        return save_region_details(
            region_id,
            body.region_name,
            body.description,
            body.location_names,
        )
    except (
        InvalidRegionIdError,
        InvalidRegionNameError,
        RegionNotFoundError,
        DuplicateRegionNameError,
    ) as exc:
        _raise_region_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.patch("/{region_id}/status", response_model=RegionResponse)
def update_region_status(
    region_id: str,
    body: RegionStatusUpdate,
    admin: dict = Depends(get_current_admin),
):
    try:
        return save_region_status(region_id, body.status)
    except (
        InvalidRegionIdError,
        RegionNotFoundError,
    ) as exc:
        _raise_region_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)
