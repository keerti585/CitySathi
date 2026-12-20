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
        self.users = Mock()
        self.patches = [
            patch.object(
                notification_service,
                "notifications_collection",
                self.notifications,
            ),
            patch.object(notification_service, "users_collection", self.users),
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
            resolved_at=datetime.now(timezone.utc),
        )

    def test_notification_is_idempotent_per_citizen_and_issue(self):
        citizen_id = ObjectId()
        self.users.find_one.return_value = {
            "preferences": {"in_app_notifications": True},
        }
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
        self.assertIn("completed and resolved", notification["message"])
        index_args, index_options = self.notifications.create_index.call_args
        self.assertTrue(index_options["unique"])
        self.assertEqual(
            index_options["partialFilterExpression"]["type"],
            "civic_issue_resolved",
        )
        self.assertIn(("civic_issue_id", 1), index_args[0])

    def test_disabled_in_app_notifications_skip_notification(self):
        citizen_id = ObjectId()
        self.users.find_one.return_value = {
            "preferences": {"in_app_notifications": False},
        }

        result = self._send(citizen_id)

        self.assertFalse(result)
        self.notifications.create_index.assert_not_called()
        self.notifications.update_one.assert_not_called()

    def test_duplicate_key_race_does_not_duplicate_notification(self):
        citizen_id = ObjectId()
        self.users.find_one.return_value = {
            "preferences": {"in_app_notifications": True},
        }
        self.notifications.update_one.side_effect = DuplicateKeyError(
            "concurrent civic issue notification"
        )

        result = self._send(citizen_id)

        self.assertFalse(result)


if __name__ == "__main__":
    unittest.main()
