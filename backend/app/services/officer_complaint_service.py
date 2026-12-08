import logging
from dataclasses import dataclass
from datetime import datetime, timezone
from enum import Enum
from typing import Protocol, Sequence

from app.services.image_storage import ImageStorage, ImageStorageError
from app.services.resolution_validation import (
    validate_resolution_image,
    validate_resolution_remarks,
)

logger = logging.getLogger(__name__)


class ComplaintStatus(str, Enum):
    ASSIGNED = "Assigned"
    IN_PROGRESS = "In Progress"
    RESOLVED = "Resolved"


class ComplaintServiceError(Exception):
    pass


class ComplaintUnavailableError(ComplaintServiceError):
    pass


class InvalidComplaintTransitionError(ComplaintServiceError):
    pass


class ComplaintUpdateConflictError(ComplaintServiceError):
    pass


class ResolutionRequiredError(ComplaintServiceError):
    pass


@dataclass(frozen=True)
class ComplaintFilters:
    department: str | None = None
    region: str | None = None
    category: str | None = None
    status: str | None = None


@dataclass(frozen=True)
class ResolutionMetadata:
    remarks: str
    image_reference: str
    image_content_type: str
    image_size_bytes: int
    resolved_at: datetime


class ComplaintRepository(Protocol):
    def list_assigned_complaints(
        self,
        officer_id: str,
        filters: ComplaintFilters,
        limit: int,
        offset: int,
    ) -> Sequence[object]:
        """List only assigned complaints, applying all requested filters."""
        ...

    def get_assigned_complaint(
        self,
        complaint_id: str,
        officer_id: str,
    ) -> object | None:
        """Return details only when assigned to this officer."""
        ...

    def list_assigned_history(
        self,
        complaint_id: str,
        officer_id: str,
    ) -> Sequence[object]:
        """Return history only when the complaint is assigned to this officer."""
        ...

    def get_assigned_status(self, complaint_id: str, officer_id: str) -> str | None:
        """Return status only when the complaint is assigned to this officer."""
        ...

    def get_assigned_resolution_image_reference(
        self,
        complaint_id: str,
        officer_id: str,
    ) -> str | None:
        """Return an image reference only when the complaint is assigned to this officer."""
        ...

    def transition_assigned_complaint(
        self,
        complaint_id: str,
        officer_id: str,
        expected_status: str,
        new_status: str,
        changed_at: datetime,
    ) -> bool:
        """Atomically update status and append history; return whether applied."""
        ...

    def resolve_assigned_complaint(
        self,
        complaint_id: str,
        officer_id: str,
        expected_status: str,
        resolution: ResolutionMetadata,
    ) -> bool:
        """Atomically save resolution, update status, and append history."""
        ...


def validate_status_transition(current_status: str, next_status: str) -> None:
    if not isinstance(current_status, str) or not isinstance(next_status, str):
        raise InvalidComplaintTransitionError("Complaint statuses must be strings.")

    allowed = {
        ComplaintStatus.ASSIGNED.value: {ComplaintStatus.IN_PROGRESS.value},
        ComplaintStatus.IN_PROGRESS.value: {ComplaintStatus.RESOLVED.value},
    }
    if next_status not in allowed.get(current_status, set()):
        raise InvalidComplaintTransitionError(
            f"Cannot change complaint status from {current_status!r} to {next_status!r}."
        )


class OfficerComplaintService:
    def __init__(self, repository: ComplaintRepository, image_storage: ImageStorage):
        self.repository = repository
        self.image_storage = image_storage

    def list_assigned(
        self,
        officer_id: str,
        filters: ComplaintFilters | None = None,
        limit: int = 50,
        offset: int = 0,
    ) -> Sequence[object]:
        if not officer_id:
            raise ValueError("Officer ID is required.")
        if not 1 <= limit <= 100 or offset < 0:
            raise ValueError("Complaint pagination values are invalid.")
        clean_filters = self._validate_filters(filters or ComplaintFilters())
        return self.repository.list_assigned_complaints(
            officer_id=officer_id,
            filters=clean_filters,
            limit=limit,
            offset=offset,
        )

    def get_assigned(self, complaint_id: str, officer_id: str) -> object:
        complaint = self.repository.get_assigned_complaint(complaint_id, officer_id)
        if complaint is None:
            raise ComplaintUnavailableError("Assigned complaint was not found.")
        return complaint

    def get_assigned_history(
        self,
        complaint_id: str,
        officer_id: str,
    ) -> Sequence[object]:
        if self.repository.get_assigned_status(complaint_id, officer_id) is None:
            raise ComplaintUnavailableError("Assigned complaint was not found.")
        return self.repository.list_assigned_history(complaint_id, officer_id)

    def get_resolution_image_url(
        self,
        complaint_id: str,
        officer_id: str,
        expires_in: int = 300,
    ) -> str:
        reference = self.repository.get_assigned_resolution_image_reference(
            complaint_id,
            officer_id,
        )
        if reference is None:
            raise ComplaintUnavailableError("Assigned complaint image was not found.")
        try:
            return self.image_storage.create_read_url(reference, expires_in)
        except ImageStorageError:
            logger.exception("Resolution image access URL could not be issued.")
            raise

    def update_status(
        self,
        complaint_id: str,
        officer_id: str,
        next_status: str,
    ) -> str:
        current_status = self._get_assigned_status(complaint_id, officer_id)
        validate_status_transition(current_status, next_status)
        if next_status == ComplaintStatus.RESOLVED.value:
            raise ResolutionRequiredError(
                "Resolution remarks and an image are required to resolve a complaint."
            )

        updated = self.repository.transition_assigned_complaint(
            complaint_id=complaint_id,
            officer_id=officer_id,
            expected_status=current_status,
            new_status=next_status,
            changed_at=datetime.now(timezone.utc),
        )
        if not updated:
            raise ComplaintUpdateConflictError(
                "Complaint assignment or status changed; reload and try again."
            )
        return next_status

    def resolve(
        self,
        complaint_id: str,
        officer_id: str,
        remarks: str,
        image_content: bytes,
        image_content_type: str,
    ) -> str:
        clean_remarks = validate_resolution_remarks(remarks)
        image = validate_resolution_image(image_content, image_content_type)
        current_status = self._get_assigned_status(complaint_id, officer_id)
        validate_status_transition(current_status, ComplaintStatus.RESOLVED.value)

        image_reference = self.image_storage.save_image(image)
        resolved_at = datetime.now(timezone.utc)
        try:
            updated = self.repository.resolve_assigned_complaint(
                complaint_id=complaint_id,
                officer_id=officer_id,
                expected_status=current_status,
                resolution=ResolutionMetadata(
                    remarks=clean_remarks,
                    image_reference=image_reference,
                    image_content_type=image.content_type,
                    image_size_bytes=len(image.content),
                    resolved_at=resolved_at,
                ),
            )
        except Exception:
            self._remove_unreferenced_image(image_reference)
            raise

        if not updated:
            self._remove_unreferenced_image(image_reference)
            raise ComplaintUpdateConflictError(
                "Complaint assignment or status changed; reload and try again."
            )
        return ComplaintStatus.RESOLVED.value

    @staticmethod
    def _validate_filters(filters: ComplaintFilters) -> ComplaintFilters:
        for field_name in ("department", "region", "category"):
            value = getattr(filters, field_name)
            if value is not None and (
                not isinstance(value, str) or not value.strip() or len(value) > 100
            ):
                raise ValueError(f"{field_name.capitalize()} filter is invalid.")
        if filters.status is not None and filters.status not in {
            status.value for status in ComplaintStatus
        }:
            raise ValueError("Status filter is invalid.")
        return ComplaintFilters(
            department=filters.department.strip() if filters.department else None,
            region=filters.region.strip() if filters.region else None,
            category=filters.category.strip() if filters.category else None,
            status=filters.status,
        )

    def _get_assigned_status(self, complaint_id: str, officer_id: str) -> str:
        status = self.repository.get_assigned_status(complaint_id, officer_id)
        if status is None:
            raise ComplaintUnavailableError("Assigned complaint was not found.")
        return status

    def _remove_unreferenced_image(self, reference: str) -> None:
        try:
            self.image_storage.delete_image(reference)
        except Exception:
            logger.exception(
                "Unable to clean up resolution image after complaint update failure."
            )
