import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch

from bson import ObjectId
from pymongo.errors import DuplicateKeyError

from app.services import notification_service


class CivicIssueNotificationTests(unittest.TestCase):
    def setUp(self):
        self.notifications = Mock()
        self.patches = [
            patch.object(
                notification_service,
                "notifications_collection",
                self.notifications,
            ),
            patch.object(
                notification_service,
                "_civic_issue_notification_indexes_ready",
                False,
            ),
        ]
        for patcher in self.patches:
            patcher.start()
            self.addCleanup(patcher.stop)

    def _send(self, citizen_id):
        return notification_service.create_civic_issue_resolved_notification(
            citizen_id=citizen_id,
            civic_issue_id=ObjectId("65aa00000000000000000010"),
            civic_issue_code="ISS000010",
            complaint_id=ObjectId("65aa00000000000000000011"),
            complaint_code="CI000011",
            issue_type="Pothole",
            resolved_at=datetime.now(timezone.utc),
            resolution_image_url="/api/complaints/report-11/resolution-image",
        )

    def test_notification_is_idempotent_per_citizen_and_issue(self):
        citizen_id = ObjectId()
        self.notifications.update_one.side_effect = [
            SimpleNamespace(upserted_id=ObjectId()),
            SimpleNamespace(upserted_id=None),
        ]

        first_result = self._send(citizen_id)
        duplicate_result = self._send(citizen_id)

        self.assertTrue(first_result)
        self.assertFalse(duplicate_result)
        self.assertEqual(self.notifications.update_one.call_count, 2)
        query, update = self.notifications.update_one.call_args.args
        self.assertEqual(query["citizen_id"], citizen_id)
        self.assertEqual(query["type"], "civic_issue_resolved")
        self.assertEqual(
            query["civic_issue_id"],
            ObjectId("65aa00000000000000000010"),
        )
        notification = update["$setOnInsert"]
        self.assertIn("ISS000010", notification["message"])
        self.assertIn("Pothole", notification["message"])
        self.assertEqual(notification["status"], "Resolved")
        self.assertEqual(
            notification["resolution_image_url"],
            "/api/complaints/report-11/resolution-image",
        )
        index_args, index_options = self.notifications.create_index.call_args
        self.assertTrue(index_options["unique"])
        self.assertEqual(
            index_options["partialFilterExpression"]["type"],
            "civic_issue_resolved",
        )
        self.assertIn(("civic_issue_id", 1), index_args[0])

    def test_resolution_notification_is_not_suppressed_by_optional_preferences(self):
        citizen_id = ObjectId()
        self.notifications.update_one.return_value = SimpleNamespace(
            upserted_id=ObjectId()
        )

        result = self._send(citizen_id)

        self.assertTrue(result)
        self.notifications.create_index.assert_called_once()
        self.notifications.update_one.assert_called_once()

    def test_duplicate_key_race_does_not_duplicate_notification(self):
        citizen_id = ObjectId()
        self.notifications.update_one.side_effect = DuplicateKeyError(
            "concurrent civic issue notification"
        )

        result = self._send(citizen_id)

        self.assertFalse(result)

    def test_individual_resolution_notification_uses_idempotent_upsert(self):
        citizen_id = ObjectId()
        complaint_id = ObjectId()
        self.notifications.update_one.return_value = SimpleNamespace(
            upserted_id=ObjectId()
        )

        notification_service.create_complaint_resolved_notification(
            citizen_id=citizen_id,
            complaint_id=complaint_id,
            complaint_code="CI000011",
            issue_type="Pothole",
            resolved_at=datetime.now(timezone.utc),
        )

        query, update = self.notifications.update_one.call_args.args
        self.assertEqual(query["citizen_id"], citizen_id)
        self.assertEqual(query["complaint_id"], complaint_id)
        self.assertEqual(query["type"], "resolved")
        self.assertTrue(self.notifications.update_one.call_args.kwargs["upsert"])
        self.assertEqual(update["$setOnInsert"]["status"], "Resolved")
        self.assertEqual(update["$setOnInsert"]["issue_type"], "Pothole")


if __name__ == "__main__":
    unittest.main()
