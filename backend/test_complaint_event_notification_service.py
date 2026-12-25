import unittest
from datetime import datetime, timezone
from unittest.mock import Mock, patch

from bson import ObjectId

from app.services import complaint_event_notification_service as event_notifications


class ComplaintEventNotificationTests(unittest.TestCase):
    def setUp(self):
        self.administrators = Mock()
        self.administrators.find.return_value = [
            {"_id": ObjectId()},
            {"_id": ObjectId()},
        ]
        self.create_notification = Mock()
        self.patches = [
            patch.object(
                event_notifications,
                "administrators_collection",
                self.administrators,
            ),
            patch(
                "app.services.admin_portal_service.create_admin_notification",
                self.create_notification,
            ),
        ]
        for patcher in self.patches:
            patcher.start()
            self.addCleanup(patcher.stop)

    def test_submission_notification_is_sent_to_each_administrator(self):
        created_at = datetime(2026, 12, 20, 5, 44, tzinfo=timezone.utc)
        complaint_object_id = ObjectId()

        event_notifications.notify_administrators_of_submission(
            complaint_object_id=complaint_object_id,
            complaint_code="CI000015",
            issue_type="Pothole",
            location="Main Road",
            priority="High",
            created_at=created_at,
        )

        self.administrators.find.assert_called_once_with(
            {"role": "admin"},
            {"_id": 1},
        )
        self.assertEqual(self.create_notification.call_count, 2)
        call = self.create_notification.call_args.kwargs
        self.assertIn("CI000015", call["message"])
        self.assertIn("Pothole", call["message"])
        self.assertIn("Main Road", call["message"])
        self.assertIn("High", call["message"])
        self.assertEqual(call["complaint_id"], "CI000015")
        self.assertEqual(call["created_at"], created_at)

    def test_duplicate_merge_event_key_is_stable_for_idempotent_storage(self):
        civic_issue_id = ObjectId()
        args = {
            "civic_issue_id": civic_issue_id,
            "civic_issue_code": "ISS000015",
            "master_complaint_code": "CI000016",
            "issue_type": "Pothole",
            "location": {"address": "Main Road"},
            "report_count": 3,
            "created_at": datetime.now(timezone.utc),
        }

        event_notifications.notify_administrators_of_duplicate_reports(**args)
        first_event_key = self.create_notification.call_args.kwargs["event_key"]
        event_notifications.notify_administrators_of_duplicate_reports(**args)

        self.assertEqual(self.create_notification.call_count, 4)
        self.assertEqual(
            self.create_notification.call_args.kwargs["event_key"],
            first_event_key,
        )
        self.assertIn(str(civic_issue_id), first_event_key)
        self.assertIn(":3", first_event_key)

    def test_officer_status_update_notification_contains_details_and_stable_key(self):
        changed_at = datetime(2026, 12, 24, 18, 0, tzinfo=timezone.utc)

        event_notifications.notify_administrators_of_status_update(
            complaint_code="ISS000020",
            issue_type="Pothole",
            previous_status="Assigned",
            status="In Progress",
            location={"address": "Main Road"},
            severity="High",
            priority="High",
            officer_name="Officer One",
            changed_at=changed_at,
        )

        self.assertEqual(self.create_notification.call_count, 2)
        call = self.create_notification.call_args.kwargs
        self.assertEqual(call["notification_type"], "complaint_status_update")
        self.assertIn("Assigned", call["message"])
        self.assertIn("In Progress", call["message"])
        self.assertIn("Officer One", call["message"])
        self.assertEqual(call["complaint_id"], "ISS000020")
        self.assertIn("In Progress", call["event_key"])

    def test_resolution_notification_contains_location_officer_and_photo(self):
        changed_at = datetime(2026, 12, 24, 19, 0, tzinfo=timezone.utc)

        event_notifications.notify_administrators_of_resolution(
            civic_issue_id=ObjectId(),
            civic_issue_code="ISS000021",
            complaint_code="CI000021",
            issue_type="Pothole",
            officer_name="Officer One",
            resolved_at=changed_at,
            location={"address": "Main Road"},
            severity="High",
            priority="High",
            resolution_image_url="/api/complaints/report-21/resolution-image",
        )

        call = self.create_notification.call_args.kwargs
        self.assertEqual(call["notification_type"], "complaint_resolved")
        self.assertIn("Resolved", call["message"])
        self.assertIn("Officer One", call["message"])
        self.assertIn("resolution photograph", call["message"].lower())
        self.assertEqual(
            call["resolution_image_url"],
            "/api/complaints/report-21/resolution-image",
        )


if __name__ == "__main__":
    unittest.main()
