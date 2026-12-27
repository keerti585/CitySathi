import logging
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from pymongo.errors import PyMongoError

from app.routes.admin_auth_routes import get_current_admin
from app.services import admin_portal_service
from app.services import complaint_service
from app.services.complaint_service import (
    ComplaintNotFoundError,
    InvalidComplaintAssignmentError,
    InvalidComplaintFilterError,
    InvalidComplaintIdError,
    InvalidComplaintStatusError,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/admin/complaints", tags=["Administrator Complaints"])
dashboard_router = APIRouter(
    prefix="/admin/dashboard",
    tags=["Administrator Dashboard"],
)


class ComplaintAssignmentRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    department_id: str = Field(min_length=1, max_length=20)
    officer_id: str = Field(min_length=1, max_length=20)


class ComplaintStatusRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["Pending", "In Progress", "Resolved"]


def _database_unavailable(exc: PyMongoError):
    logger.exception("Administrator complaint database operation failed.")
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Complaint service is temporarily unavailable.",
    ) from exc


def _validation_error(exc: ValueError):
    raise HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST,
        detail=str(exc),
    ) from exc


@dashboard_router.get("/summary")
def get_dashboard_summary(admin: dict = Depends(get_current_admin)):
    try:
        return complaint_service.dashboard_summary()
    except PyMongoError as exc:
        _database_unavailable(exc)


@dashboard_router.post("/escalations/run")
def run_overdue_escalation(admin: dict = Depends(get_current_admin)):
    from app.services.deadline_service import check_and_escalate_overdue_complaints
    try:
        return check_and_escalate_overdue_complaints()
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.get("/hotspots")
def get_problem_hotspots(
    category: str | None = Query(default=None, max_length=80),
    status_filter: str | None = Query(default=None, alias="status", max_length=30),
    priority: str | None = Query(default=None, max_length=30),
    department_id: str | None = Query(default=None, max_length=20),
    date_from: str | None = Query(default=None, max_length=40),
    date_to: str | None = Query(default=None, max_length=40),
    admin: dict = Depends(get_current_admin),
):
    try:
        return complaint_service.problem_hotspots(
            category=category,
            status_filter=status_filter,
            priority=priority,
            department_id=department_id,
            date_from=date_from,
            date_to=date_to,
        )
    except InvalidComplaintFilterError as exc:
        _validation_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.get("")
def list_complaints(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=10, ge=1, le=100),
    search: str | None = Query(default=None, max_length=120),
    category: str | None = Query(default=None, max_length=80),
    status_filter: str | None = Query(default=None, alias="status", max_length=30),
    priority: str | None = Query(default=None, max_length=30),
    department_id: str | None = Query(default=None, max_length=20),
    region_id: str | None = Query(default=None, max_length=20),
    date_from: str | None = Query(default=None, max_length=40),
    date_to: str | None = Query(default=None, max_length=40),
    assignment: Literal["assigned", "unassigned"] | None = None,
    sort: Literal["newest", "oldest"] = "newest",
    hotspot_latitude: float | None = Query(default=None, ge=-90, le=90),
    hotspot_longitude: float | None = Query(default=None, ge=-180, le=180),
    admin: dict = Depends(get_current_admin),
):
    if (hotspot_latitude is None) != (hotspot_longitude is None):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Hotspot latitude and longitude must be provided together.",
        )
    hotspot = (
        (hotspot_latitude, hotspot_longitude)
        if hotspot_latitude is not None
        else None
    )
    try:
        return complaint_service.list_admin_complaints(
            page=page,
            page_size=page_size,
            search=search,
            category=category,
            status_filter=status_filter,
            priority=priority,
            department_id=department_id,
            region_id=region_id,
            date_from=date_from,
            date_to=date_to,
            sort=sort,
            assignment=assignment,
            hotspot=hotspot,
        )
    except InvalidComplaintFilterError as exc:
        _validation_error(exc)
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.get("/{complaint_id}/history")
def get_complaint_history(
    complaint_id: str,
    admin: dict = Depends(get_current_admin),
):
    try:
        return complaint_service.get_complaint_history(complaint_id)
    except InvalidComplaintIdError as exc:
        _validation_error(exc)
    except ComplaintNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.post("/{complaint_id}/assignment")
def assign_complaint(
    complaint_id: str,
    body: ComplaintAssignmentRequest,
    admin: dict = Depends(get_current_admin),
):
    try:
        complaint = complaint_service.assign_complaint(
            complaint_id=complaint_id,
            department_id=body.department_id.strip().upper(),
            officer_id=body.officer_id.strip().upper(),
            admin_id=admin["id"],
        )
        history = complaint.get("assignment_history") or []
        event = history[-1] if history else {}
        assigned_at = event.get("assigned_at")
        event_key = f"assignment:{complaint['id']}:{assigned_at or len(history)}"
        admin_portal_service.create_admin_notification(
            admin_id=admin["id"],
            event_key=event_key,
            notification_type="assignment_changed",
            title="Complaint assignment changed",
            message=f"{complaint['id']} was assigned to {event.get('officer_name') or 'an officer'}.",
            complaint_id=complaint["id"],
            created_at=assigned_at,
        )
        return complaint
    except InvalidComplaintIdError as exc:
        _validation_error(exc)
    except ComplaintNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except InvalidComplaintAssignmentError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.patch("/{complaint_id}/status")
def update_complaint_status(
    complaint_id: str,
    body: ComplaintStatusRequest,
    admin: dict = Depends(get_current_admin),
):
    try:
        complaint = complaint_service.update_complaint_status(
            complaint_id=complaint_id,
            next_status=body.status,
            admin_id=admin["id"],
        )
        history = complaint.get("status_history") or []
        event = history[-1] if history else {}
        changed_at = event.get("changed_at")
        event_key = f"status:{complaint['id']}:{changed_at or len(history)}"
        admin_portal_service.create_admin_notification(
            admin_id=admin["id"],
            event_key=event_key,
            notification_type="status_changed",
            title="Complaint status changed",
            message=f"{complaint['id']} changed from {event.get('previous_status') or 'Unknown'} to {complaint['status']}.",
            complaint_id=complaint["id"],
            created_at=changed_at,
        )
        return complaint
    except InvalidComplaintIdError as exc:
        _validation_error(exc)
    except ComplaintNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except InvalidComplaintStatusError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.get("/{complaint_id}")
def get_complaint_details(
    complaint_id: str,
    admin: dict = Depends(get_current_admin),
):
    try:
        return complaint_service.get_admin_complaint(complaint_id)
    except InvalidComplaintIdError as exc:
        _validation_error(exc)
    except ComplaintNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)
