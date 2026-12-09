import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from pymongo.errors import PyMongoError

from app.dependencies.auth_dependencies import require_role
from app.services import complaint_service

logger = logging.getLogger(__name__)
router = APIRouter(
    prefix="/officer/complaints",
    tags=["Officer Complaints"],
    dependencies=[Depends(require_role("officer"))],
)


class OfficerComplaintStatusUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["Pending", "In Progress", "Resolved"]
    resolution_remarks: str | None = Field(default=None, max_length=5000)
    resolution_photo_data: str | None = Field(default=None, max_length=7_000_000)


def _database_unavailable(exc: PyMongoError):
    logger.exception("Officer complaint database operation failed.")
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Complaint service is temporarily unavailable.",
    ) from exc


def _raise_complaint_error(exc: Exception):
    if isinstance(exc, complaint_service.OfficerComplaintAccessError):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        ) from exc
    if isinstance(exc, complaint_service.ComplaintNotFoundError):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    if isinstance(exc, complaint_service.InvalidComplaintStatusError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    if isinstance(exc, ValueError):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    raise exc


@router.get("")
def list_assigned_complaints(
    officer: dict = Depends(require_role("officer")),
):
    try:
        return complaint_service.list_officer_complaints(officer)
    except (
        complaint_service.OfficerComplaintAccessError,
        complaint_service.ComplaintNotFoundError,
        complaint_service.InvalidComplaintStatusError,
        ValueError,
    ) as exc:
        _raise_complaint_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.patch("/{complaint_id}/status")
def update_assigned_complaint_status(
    complaint_id: str,
    body: OfficerComplaintStatusUpdate,
    officer: dict = Depends(require_role("officer")),
):
    try:
        return complaint_service.update_officer_complaint_status(
            complaint_id,
            body.status,
            officer,
            resolution_remarks=body.resolution_remarks,
            resolution_photo_data=body.resolution_photo_data,
        )
    except (
        complaint_service.OfficerComplaintAccessError,
        complaint_service.ComplaintNotFoundError,
        complaint_service.InvalidComplaintStatusError,
        ValueError,
    ) as exc:
        _raise_complaint_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)
