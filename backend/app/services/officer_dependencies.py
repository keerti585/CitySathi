from fastapi import HTTPException, Request

from app.services.image_storage import (
    ImageStorage,
    ImageStorageUnavailable,
    S3ImageStorage,
    create_resolution_image_storage,
)
from app.services.officer_security_services import is_production_environment
from app.services.officer_complaint_service import OfficerComplaintService
from app.services.officer_notification_service import OfficerNotificationService


def get_officer_complaint_service(request: Request) -> OfficerComplaintService:
    service = getattr(request.app.state, "officer_complaint_service", None)
    if service is None:
        raise HTTPException(
            status_code=503,
            detail="Officer complaint repository is not configured.",
        )
    return service


def get_officer_notification_service(request: Request) -> OfficerNotificationService:
    service = getattr(request.app.state, "officer_notification_service", None)
    if service is None:
        raise HTTPException(
            status_code=503,
            detail="Officer notification repository is not configured.",
        )
    return service


def get_resolution_image_storage(request: Request) -> ImageStorage:
    configured_storage = getattr(request.app.state, "officer_image_storage", None)
    try:
        storage = configured_storage or create_resolution_image_storage()
        if is_production_environment():
            if not isinstance(storage, S3ImageStorage):
                raise ImageStorageUnavailable(
                    "Production resolution image storage must use S3."
                )
            storage.check_bucket_access()
            request.app.state.officer_image_storage = storage
        return storage
    except ImageStorageUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
