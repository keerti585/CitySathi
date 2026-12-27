from datetime import datetime, timedelta, timezone

from app.services import deadline_service


def test_priority_deadlines_use_configured_resolution_settings(monkeypatch):
    monkeypatch.setattr(
        deadline_service,
        "get_resolution_settings",
        lambda: {
            "high_days": 2,
            "medium_days": 5,
            "low_days": 7,
            "reminder_interval_days": 2,
        },
    )
    submitted = datetime(2026, 12, 27, 10, 0, tzinfo=timezone.utc)

    assert deadline_service.calculate_resolution_deadline(submitted, "HIGH") == submitted + timedelta(days=2)
    assert deadline_service.calculate_resolution_deadline(submitted, "Medium") == submitted + timedelta(days=5)
    assert deadline_service.calculate_resolution_deadline(submitted, "LOW") == submitted + timedelta(days=7)


def test_deadline_monitor_recognizes_only_unresolved_statuses(monkeypatch):
    now = datetime(2026, 12, 30, 10, 0, tzinfo=timezone.utc)
    deadline = datetime(2026, 12, 29, 10, 0, tzinfo=timezone.utc)

    assert deadline_service._is_overdue_deadline(deadline, now)
    assert deadline_service._status("In Progress") in deadline_service.MONITORABLE_STATUSES
    assert deadline_service._status("Resolved") not in deadline_service.MONITORABLE_STATUSES
