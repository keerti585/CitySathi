import logging

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pymongo.errors import PyMongoError

from app.routes.admin_auth_routes import get_current_admin
from app.services import admin_portal_service
from app.services.admin_portal_service import (
    AdminSettings,
    InvalidNotificationIdError,
    NotificationNotFoundError,
)
from app.services.complaint_service import InvalidComplaintFilterError

logger = logging.getLogger(__name__)
settings_router = APIRouter(prefix="/admin/settings", tags=["Administrator Settings"])
reports_router = APIRouter(prefix="/admin/reports", tags=["Administrator Reports"])
notifications_router = APIRouter(
    prefix="/admin/notifications",
    tags=["Administrator Notifications"],
)


def _database_unavailable(exc):
    logger.exception("Administrator portal database operation failed.")
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Administrator portal service is temporarily unavailable.",
    ) from exc


@settings_router.get("")
def get_settings(admin: dict = Depends(get_current_admin)):
    try:
        return admin_portal_service.get_admin_settings(admin["id"])
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@settings_router.put("")
def update_settings(
    settings: AdminSettings,
    admin: dict = Depends(get_current_admin),
):
    if settings.profile.email.lower() != admin["email"].lower():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Administrator sign-in email cannot be changed here.",
        )
    try:
            return admin_portal_service.update_admin_settings(
                admin["id"], settings, admin["email"]
            )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@reports_router.get("/analytics")
def get_analytics(
    date_from: str | None = Query(default=None, max_length=40),
    date_to: str | None = Query(default=None, max_length=40),
    department: str | None = Query(default=None, max_length=100),
    status_filter: str | None = Query(default=None, alias="status", max_length=30),
    include_complaints: bool = Query(default=False),
    admin: dict = Depends(get_current_admin),
):
    try:
        return admin_portal_service.reports_analytics(
            date_from=date_from,
            date_to=date_to,
            department=department,
            status=status_filter,
            include_complaints=include_complaints,
        )
    except InvalidComplaintFilterError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@notifications_router.get("")
def get_notifications(
    limit: int = Query(default=50, ge=1, le=100),
    admin: dict = Depends(get_current_admin),
):
    try:
        return admin_portal_service.list_admin_notifications(admin["id"], limit)
    except PyMongoError as exc:
        _database_unavailable(exc)


@notifications_router.patch("/{notification_id}/read")
def mark_notification_read(
    notification_id: str,
    admin: dict = Depends(get_current_admin),
):
    try:
        return admin_portal_service.mark_admin_notification_read(
            admin["id"], notification_id
        )
    except InvalidNotificationIdError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except NotificationNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@notifications_router.patch("/{notification_id}/unread")
def mark_notification_unread(
    notification_id: str,
    admin: dict = Depends(get_current_admin),
):
    try:
        return admin_portal_service.mark_admin_notification_unread(
            admin["id"], notification_id
        )
    except InvalidNotificationIdError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except NotificationNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except PyMongoError as exc:
        _database_unavailable(exc)


@notifications_router.post("/read-all")
def mark_all_notifications_read(admin: dict = Depends(get_current_admin)):
    try:
        return admin_portal_service.mark_all_admin_notifications_read(admin["id"])
    except PyMongoError as exc:
        _database_unavailable(exc)
