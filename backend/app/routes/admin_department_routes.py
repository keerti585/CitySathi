import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, field_validator
from pymongo.errors import PyMongoError

from app.routes.admin_auth_routes import get_current_admin
from app.services.admin_directory_service import (
    DepartmentCategoryConflictError,
    DepartmentNotFoundError,
    DuplicateDepartmentNameError,
    InvalidDepartmentIdError,
    create_department as save_department,
    get_department as find_department,
    list_departments as find_departments,
    normalize_department_name,
    update_department_ai_categories as save_department_ai_categories,
    update_department as save_department_details,
    update_department_status as save_department_status,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/admin/departments", tags=["Administrator Departments"])


class DepartmentDetails(BaseModel):
    model_config = ConfigDict(extra="forbid")

    department_name: str = Field(min_length=1, max_length=100)
    description: str | None = Field(default=None, max_length=500)

    @field_validator("department_name")
    @classmethod
    def normalize_name(cls, value: str) -> str:
        return normalize_department_name(value)

    @field_validator("description")
    @classmethod
    def normalize_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        normalized = value.strip()
        return normalized or None


class DepartmentStatusUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["active", "inactive"]


class DepartmentAICategoriesUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ai_categories: list[
        Literal["pothole", "garbage", "streetlight", "water_issue"]
    ] = Field(max_length=4)


def _database_unavailable(exc: PyMongoError):
    logger.exception("Administrator department database operation failed.")
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Department service is temporarily unavailable.",
    ) from exc


def _raise_department_error(exc: Exception):
    if isinstance(exc, InvalidDepartmentIdError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    if isinstance(exc, DepartmentNotFoundError):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    if isinstance(exc, DuplicateDepartmentNameError):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    if isinstance(exc, DepartmentCategoryConflictError):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    if isinstance(exc, ValueError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    raise exc


@router.post("", status_code=status.HTTP_201_CREATED)
def create_department(
    body: DepartmentDetails,
    admin: dict = Depends(get_current_admin),
):
    try:
        return save_department(body.department_name, body.description)
    except (InvalidDepartmentIdError, DepartmentNotFoundError, DuplicateDepartmentNameError) as exc:
        _raise_department_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.get("")
def list_departments(admin: dict = Depends(get_current_admin)):
    try:
        return find_departments()
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.get("/{department_id}")
def get_department(
    department_id: str,
    admin: dict = Depends(get_current_admin),
):
    try:
        return find_department(department_id)
    except (InvalidDepartmentIdError, DepartmentNotFoundError) as exc:
        _raise_department_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.put("/{department_id}")
def update_department(
    department_id: str,
    body: DepartmentDetails,
    admin: dict = Depends(get_current_admin),
):
    try:
        return save_department_details(
            department_id,
            body.department_name,
            body.description,
        )
    except (InvalidDepartmentIdError, DepartmentNotFoundError, DuplicateDepartmentNameError) as exc:
        _raise_department_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.patch("/{department_id}/status")
def update_department_status(
    department_id: str,
    body: DepartmentStatusUpdate,
    admin: dict = Depends(get_current_admin),
):
    try:
        return save_department_status(department_id, body.status)
    except (InvalidDepartmentIdError, DepartmentNotFoundError) as exc:
        _raise_department_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.put("/{department_id}/categories")
def update_department_ai_categories(
    department_id: str,
    body: DepartmentAICategoriesUpdate,
    admin: dict = Depends(get_current_admin),
):
    try:
        return save_department_ai_categories(
            department_id,
            body.ai_categories,
        )
    except (
        InvalidDepartmentIdError,
        DepartmentNotFoundError,
        DepartmentCategoryConflictError,
        ValueError,
    ) as exc:
        _raise_department_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)
