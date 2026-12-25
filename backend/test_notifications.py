import asyncio
import json
import unittest
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch

from bson import ObjectId
from fastapi import HTTPException

from app.dependencies.auth_dependencies import get_current_user
from app.main import app
from app.routes import notification_routes
from app.services import notification_service


async def asgi_request(method, path):
    sent = []
    request_sent = False

    async def receive():
        nonlocal request_sent
        if not request_sent:
            request_sent = True
            return {"type": "http.request", "body": b"", "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message):
        sent.append(message)

    await app(
        {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": "1.1",
            "method": method,
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": b"",
            "headers": [],
            "client": ("test", 123),
            "server": ("test", 80),
        },
        receive,
        send,
    )
    response_start = next(
        message for message in sent if message["type"] == "http.response.start"
    )
    response_body = b"".join(
        message.get("body", b"")
        for message in sent
        if message["type"] == "http.response.body"
    )
    return response_start["status"], response_body


class NotificationTests(unittest.TestCase):
    def setUp(self):
        self.citizen_id = ObjectId()
        self.notification_id = ObjectId()
        self.complaint_id = ObjectId()
        self.created_at = datetime(2026, 12, 8, tzinfo=timezone.utc)
        self.collection = Mock()

    def request_as_citizen(self, method, path, citizen_id=None):
        app.dependency_overrides[get_current_user] = lambda: {
            "_id": citizen_id or self.citizen_id,
            "role": "citizen",
        }
        try:
            with patch.object(
                notification_routes,
                "notifications_collection",
                self.collection,
            ):
                return asyncio.run(asgi_request(method, path))
        finally:
            app.dependency_overrides.pop(get_current_user, None)

    def test_list_returns_only_authenticated_citizens_notifications(self):
        cursor = Mock()
        cursor.sort.return_value = [
            {
                "_id": self.notification_id,
                "citizen_id": self.citizen_id,
                "complaint_id": self.complaint_id,
                "complaint_code": "CI000014",
                "type": "submitted",
                "title": "Complaint submitted",
                "message": "Your complaint has been received.",
                "is_read": False,
                "created_at": self.created_at,
                "read_at": None,
            }
        ]
        self.collection.find.return_value = cursor

        status, body = self.request_as_citizen(
            "GET",
            "/api/notifications/mine",
        )

        self.assertEqual(status, 200)
        self.assertEqual(
            json.loads(body),
            [
                {
                    "notification_id": str(self.notification_id),
                    "complaint_id": str(self.complaint_id),
                    "complaint_code": "CI000014",
                    "civic_issue_code": None,
                    "issue_type": None,
                    "status": None,
                    "resolution_image_url": None,
                    "type": "submitted",
                    "title": "Complaint submitted",
                    "message": "Your complaint has been received.",
                    "is_read": False,
                    "created_at": self.created_at.isoformat(),
                    "read_at": None,
                }
            ],
        )
        self.collection.find.assert_called_once_with(
            {"citizen_id": self.citizen_id}
        )
        cursor.sort.assert_called_once_with("created_at", -1)

    def test_list_returns_empty_list_when_citizen_has_no_notifications(self):
        cursor = Mock()
        cursor.sort.return_value = []
        self.collection.find.return_value = cursor

        status, body = self.request_as_citizen(
            "GET",
            "/api/notifications/mine",
        )

        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), [])

    def test_list_requires_authentication(self):
        status, body = asyncio.run(
            asgi_request("GET", "/api/notifications/mine")
        )

        self.assertEqual(status, 401)
        self.assertEqual(json.loads(body)["detail"], "Authentication required.")

    def test_list_requires_citizen_role(self):
        app.dependency_overrides[get_current_user] = lambda: {
            "_id": self.citizen_id,
            "role": "officer",
        }
        try:
            status, body = asyncio.run(
                asgi_request("GET", "/api/notifications/mine")
            )
        finally:
            app.dependency_overrides.pop(get_current_user, None)

        self.assertEqual(status, 403)
        self.assertIn("permission", json.loads(body)["detail"])

    def test_mark_read_filters_by_notification_and_citizen(self):
        self.collection.update_one.return_value = SimpleNamespace(
            matched_count=1,
        )

        status, body = self.request_as_citizen(
            "PATCH",
            f"/api/notifications/{self.notification_id}/read",
        )

        self.assertEqual(status, 200)
        self.assertEqual(
            json.loads(body)["message"],
            "Notification marked as read.",
        )
        query = self.collection.update_one.call_args.args[0]
        self.assertEqual(
            query,
            {
                "_id": self.notification_id,
                "citizen_id": self.citizen_id,
            },
        )
        update = self.collection.update_one.call_args.args[1]["$set"]
        self.assertTrue(update["is_read"])
        self.assertIsNotNone(update["read_at"])

    def test_citizen_cannot_mark_another_citizens_notification_read(self):
        self.collection.update_one.return_value = SimpleNamespace(
            matched_count=0,
        )

        with patch.object(
            notification_routes,
            "notifications_collection",
            self.collection,
        ):
            with self.assertRaises(HTTPException) as raised:
                notification_routes.mark_notification_read(
                    str(self.notification_id),
                    current_user={"_id": self.citizen_id},
                )

        self.assertEqual(raised.exception.status_code, 404)
        self.collection.update_one.assert_called_once()
        self.assertEqual(
            self.collection.update_one.call_args.args[0]["citizen_id"],
            self.citizen_id,
        )

    def test_mark_all_read_only_updates_authenticated_citizens_unread_records(self):
        self.collection.update_many.return_value = SimpleNamespace(
            modified_count=2,
        )

        status, body = self.request_as_citizen(
            "PATCH",
            "/api/notifications/read-all",
        )

        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["updated_count"], 2)
        self.collection.update_many.assert_called_once()
        self.assertEqual(
            self.collection.update_many.call_args.args[0],
            {
                "citizen_id": self.citizen_id,
                "is_read": {"$ne": True},
            },
        )

    def test_delete_filters_by_notification_and_citizen(self):
        self.collection.delete_one.return_value = SimpleNamespace(
            deleted_count=1,
        )

        status, body = self.request_as_citizen(
            "DELETE",
            f"/api/notifications/{self.notification_id}",
        )

        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["message"], "Notification deleted.")
        self.collection.delete_one.assert_called_once_with(
            {
                "_id": self.notification_id,
                "citizen_id": self.citizen_id,
            }
        )

    def test_submission_notification_persists_complaint_reference_and_code(self):
        with patch.object(
            notification_service,
            "notifications_collection",
            self.collection,
        ):
            notification_service.create_complaint_submitted_notification(
                citizen_id=self.citizen_id,
                complaint_id=self.complaint_id,
                complaint_code="CI000014",
                created_at=self.created_at,
            )

        self.collection.insert_one.assert_called_once_with(
            {
                "citizen_id": self.citizen_id,
                "complaint_id": self.complaint_id,
                "complaint_code": "CI000014",
                "type": "submitted",
                "title": "Complaint submitted",
                "message": "Your complaint has been received and is waiting for review.",
                "is_read": False,
                "created_at": self.created_at,
                "read_at": None,
            }
        )


if __name__ == "__main__":
    unittest.main()
