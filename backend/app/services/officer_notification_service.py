from dataclasses import dataclass
from datetime import datetime, timezone
from enum import Enum
from typing import Protocol, Sequence


class NotificationEvent(str, Enum):
    ASSIGNED = "assigned"
    COMPLAINT_UPDATE = "complaint_update"
    RESOLVED = "resolved"


@dataclass(frozen=True)
class OfficerNotification:
    id: str
    officer_id: str
    event: NotificationEvent
    title: str
    message: str
    is_read: bool
    created_at: datetime


@dataclass(frozen=True)
class NewOfficerNotification:
    officer_id: str
    event: NotificationEvent
    title: str
    message: str
    created_at: datetime


class NotificationRepository(Protocol):
    def list_for_officer(
        self,
        officer_id: str,
        unread_only: bool = False,
    ) -> Sequence[OfficerNotification]:
        """List only notifications belonging to this officer."""
        ...

    def create_for_officer(
        self,
        notification: NewOfficerNotification,
    ) -> OfficerNotification:
        """Persist a notification as unread for its recipient."""
        ...

    def mark_read(
        self,
        notification_id: str,
        officer_id: str,
        read_at: datetime,
    ) -> OfficerNotification | None:
        """Mark read only when the notification belongs to this officer."""
        ...


class OfficerNotificationService:
    def __init__(self, repository: NotificationRepository):
        self.repository = repository

    def list_notifications(
        self,
        officer_id: str,
        unread_only: bool = False,
    ) -> Sequence[OfficerNotification]:
        return self.repository.list_for_officer(officer_id, unread_only)

    def mark_as_read(
        self,
        notification_id: str,
        officer_id: str,
    ) -> OfficerNotification:
        notification = self.repository.mark_read(
            notification_id=notification_id,
            officer_id=officer_id,
            read_at=datetime.now(timezone.utc),
        )
        if notification is None:
            raise NotificationUnavailableError(
                "Officer notification was not found."
            )
        return notification

    def notify_assignment(
        self,
        officer_id: str,
        complaint_id: str,
    ) -> OfficerNotification:
        return self.repository.create_for_officer(
            NewOfficerNotification(
                officer_id=officer_id,
                event=NotificationEvent.ASSIGNED,
                title="Complaint assigned",
                message=f"Complaint {complaint_id} has been assigned to you.",
                created_at=datetime.now(timezone.utc),
            )
        )

    def notify_complaint_update(
        self,
        officer_id: str,
        complaint_id: str,
        status: str,
    ) -> OfficerNotification:
        if not isinstance(status, str) or not status.strip():
            raise ValueError("Complaint status is required for an update notification.")
        return self.repository.create_for_officer(
            NewOfficerNotification(
                officer_id=officer_id,
                event=NotificationEvent.COMPLAINT_UPDATE,
                title="Complaint updated",
                message=f"Complaint {complaint_id} status changed to {status.strip()}.",
                created_at=datetime.now(timezone.utc),
            )
        )

    def notify_complaint_resolution(
        self,
        officer_id: str,
        complaint_id: str,
    ) -> OfficerNotification:
        return self.repository.create_for_officer(
            NewOfficerNotification(
                officer_id=officer_id,
                event=NotificationEvent.RESOLVED,
                title="Complaint resolved",
                message=f"Complaint {complaint_id} has been resolved.",
                created_at=datetime.now(timezone.utc),
            )
        )


class NotificationUnavailableError(Exception):
    pass
