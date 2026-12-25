from app.db.mongodb import database
from pymongo.errors import PyMongoError


administrators_collection = database["administrators"]


def _notify_administrators(
    *,
    event_key,
    notification_type,
    title,
    message,
    complaint_id,
    created_at,
    location=None,
    severity=None,
    priority=None,
    officer_name=None,
    resolution_image_url=None,
):
    from app.services.admin_portal_service import create_admin_notification

    notification_error = None
    for administrator in administrators_collection.find(
        {"role": "admin"},
        {"_id": 1},
    ):
        administrator_id = administrator.get("_id")
        if administrator_id is None:
            continue
        try:
            create_admin_notification(
                admin_id=str(administrator_id),
                event_key=event_key,
                notification_type=notification_type,
                title=title,
                message=message,
                complaint_id=complaint_id,
                created_at=created_at,
                location=location,
                severity=severity,
                priority=priority,
                officer_name=officer_name,
                resolution_image_url=resolution_image_url,
            )
        except PyMongoError as exc:
            notification_error = notification_error or exc
    if notification_error is not None:
        raise notification_error


def notify_administrators_of_submission(
    *,
    complaint_object_id,
    complaint_code,
    issue_type,
    location,
    priority,
    severity=None,
    citizen_name=None,
    citizen_email=None,
    created_at,
):
    location_text = (
        location.get("address", "")
        if isinstance(location, dict)
        else str(location or "")
    )
    citizen_text = ""
    if citizen_name or citizen_email:
        citizen_text = " Submitted by "
        citizen_text += citizen_name or "a citizen"
        if citizen_email:
            citizen_text += f" ({citizen_email})"
        citizen_text += "."
    _notify_administrators(
        event_key=f"complaint-submitted:{complaint_object_id}",
        notification_type="complaint_submitted",
        title="New complaint submitted",
        message=(
            f"Complaint {complaint_code} ({issue_type}) was submitted at "
            f"{location_text or 'a location not provided'} with {priority} priority"
            f"{f' and {severity} severity' if severity else ''}.{citizen_text}"
        ),
        complaint_id=complaint_code,
        created_at=created_at,
        location=location_text or None,
        severity=severity,
        priority=priority,
    )


def notify_administrators_of_duplicate_reports(
    *,
    civic_issue_id,
    civic_issue_code,
    master_complaint_code,
    issue_type,
    location,
    report_count,
    new_report_code=None,
    created_at,
):
    location_text = (
        location.get("address", "")
        if isinstance(location, dict)
        else str(location or "")
    )
    _notify_administrators(
        event_key=f"civic-issue-merged:{civic_issue_id}:{report_count}",
        notification_type="duplicate_reports_merged",
        title="Duplicate complaints linked",
        message=(
            f"Complaint {master_complaint_code} now belongs to Civic Issue "
            f"{civic_issue_code}, containing {report_count} reports for "
            f"{issue_type} at {location_text or 'a location not provided'}."
            f"{f' New report: {new_report_code}.' if new_report_code else ''}"
        ),
        complaint_id=master_complaint_code,
        created_at=created_at,
        location=location_text or None,
    )


def notify_administrators_of_resolution(
    *,
    civic_issue_id,
    civic_issue_code,
    complaint_code,
    issue_type,
    officer_name,
    resolved_at,
    location=None,
    severity=None,
    priority=None,
    resolution_image_url=None,
):
    location_text = (
        location.get("address", "")
        if isinstance(location, dict)
        else str(location or "")
    )
    _notify_administrators(
        event_key=f"civic-issue-resolved:{civic_issue_id}",
        notification_type="complaint_resolved",
        title="Complaint resolved",
        message=(
            f"Complaint {complaint_code} ({issue_type}) was resolved by "
            f"{officer_name or 'the assigned officer'}"
            f"{f' at {location_text}' if location_text else ''}. "
            f"Final status: Resolved."
            f"{' Resolution photograph available.' if resolution_image_url else ''}"
        ),
        complaint_id=complaint_code,
        created_at=resolved_at,
        location=location,
        severity=severity,
        priority=priority,
        officer_name=officer_name,
        resolution_image_url=resolution_image_url,
    )


def notify_administrators_of_status_update(
    *,
    complaint_code,
    issue_type,
    previous_status,
    status,
    location=None,
    severity=None,
    priority=None,
    officer_name=None,
    changed_at,
):
    location_text = (
        location.get("address", "")
        if isinstance(location, dict)
        else str(location or "")
    )
    normalized_status = str(status or "").strip()
    event_key = (
        f"status-update:{complaint_code}:{normalized_status}:"
        f"{changed_at.isoformat() if hasattr(changed_at, 'isoformat') else changed_at}"
    )
    _notify_administrators(
        event_key=event_key,
        notification_type="complaint_status_update",
        title=f"Complaint {normalized_status}",
        message=(
            f"Complaint {complaint_code} ({issue_type}) changed from "
            f"{previous_status or 'Pending'} to {normalized_status}. "
            f"{f'Location: {location_text}. ' if location_text else ''}"
            f"{f'Officer: {officer_name}. ' if officer_name else ''}"
            f"{f'Priority: {priority}. ' if priority else ''}"
        ).strip(),
        complaint_id=complaint_code,
        created_at=changed_at,
        location=location_text or None,
        severity=severity,
        priority=priority,
        officer_name=officer_name,
    )
