import logging

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel, EmailStr, Field
from pymongo.errors import PyMongoError

from app.dependencies.auth_dependencies import require_role
from app.services.department_service import (
    DepartmentConflictError,
    DepartmentInUseError,
    DepartmentNotFoundError,
    create_department,
    delete_department,
    get_department,
    list_departments,
    update_department,
)

router = APIRouter(
    prefix="/departments",
    tags=["Departments"],
    dependencies=[Depends(require_role("admin"))],
)
logger = logging.getLogger(__name__)


class DepartmentCreate(BaseModel):
    department_id: str = Field(pattern=r"^DEP-\d{3}$")
    department_name: str = Field(min_length=3, max_length=50)
    department_code: str = Field(
        min_length=2,
        max_length=20,
        pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]*$",
    )
    description: str = Field(min_length=10, max_length=200)
    contact_email: EmailStr | None = None
    contact_phone: str = Field(
        default="",
        max_length=20,
        pattern=r"^[0-9+() -]*$",
    )
    is_active: bool = True


class DepartmentUpdate(BaseModel):
    department_name: str | None = Field(default=None, min_length=3, max_length=50)
    department_code: str | None = Field(
        default=None,
        min_length=2,
        max_length=20,
        pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]*$",
    )
    description: str | None = Field(default=None, min_length=10, max_length=200)
    contact_email: EmailStr | None = None
    contact_phone: str | None = Field(
        default=None,
        max_length=20,
        pattern=r"^[0-9+() -]*$",
    )
    is_active: bool | None = None


def _raise_service_error(exc: Exception) -> None:
    if isinstance(exc, DepartmentNotFoundError):
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    if isinstance(exc, DepartmentConflictError):
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    if isinstance(exc, DepartmentInUseError):
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    logger.exception("Department operation failed.")
    raise HTTPException(
        status_code=503,
        detail="Department service is unavailable. Please try again.",
    ) from exc


@router.get("")
def get_departments():
    try:
        return {"departments": list_departments()}
    except PyMongoError as exc:
        _raise_service_error(exc)


@router.get("/{department_id}")
def get_department_by_id(department_id: str):
    try:
        return {"department": get_department(department_id)}
    except (DepartmentNotFoundError, PyMongoError) as exc:
        _raise_service_error(exc)


@router.post("", status_code=status.HTTP_201_CREATED)
def post_department(request: DepartmentCreate):
    try:
        department = create_department(
            request.model_dump(exclude_none=True)
        )
        return {"message": "Department created successfully.", "department": department}
    except (DepartmentConflictError, PyMongoError) as exc:
        _raise_service_error(exc)


@router.put("/{department_id}")
def put_department(department_id: str, request: DepartmentUpdate):
    updates = request.model_dump(exclude_unset=True)
    if not updates:
        raise HTTPException(status_code=400, detail="Provide at least one field to update.")
    if any(value is None for value in updates.values()):
        raise HTTPException(status_code=422, detail="Updated fields cannot be null; use an empty string to clear contact details.")
    try:
        department = update_department(department_id, updates)
        return {"message": "Department updated successfully.", "department": department}
    except (DepartmentNotFoundError, DepartmentConflictError, PyMongoError) as exc:
        _raise_service_error(exc)


@router.delete("/{department_id}", status_code=status.HTTP_204_NO_CONTENT)
def remove_department(department_id: str):
    try:
        delete_department(department_id)
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    except (DepartmentNotFoundError, DepartmentInUseError, PyMongoError) as exc:
        _raise_service_error(exc)
