import asyncio
import json
import os
import unittest
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from urllib.parse import urlsplit

import jwt
from bson import ObjectId

os.environ.setdefault("JWT_SECRET", "admin-portal-test-secret-at-least-32-chars")

from app.main import app
from app.routes import admin_auth_routes
from app.routes.admin_auth_routes import get_current_admin
from app.services import admin_portal_service, complaint_service


class FakeCursor:
    def __init__(self, documents):
        self.documents = documents

    def sort(self, key, direction):
        self.documents.sort(
            key=lambda item: item.get(key) or datetime.min.replace(tzinfo=timezone.utc),
            reverse=direction < 0,
        )
        return self

    def limit(self, count):
        self.documents = self.documents[:count]
        return self

    def __iter__(self):
        return iter(self.documents)


class FakeCollection:
    def __init__(self, documents=None):
        self.documents = deepcopy(documents or [])
        self.aggregate_result = []
        self.aggregate_calls = []
        self.indexes = []

    @staticmethod
    def _matches(document, query):
        for key, expected in query.items():
            if key == "$and":
                if not all(FakeCollection._matches(document, clause) for clause in expected):
                    return False
                continue
            if key == "$or":
                if not any(FakeCollection._matches(document, clause) for clause in expected):
                    return False
                continue
            actual = document.get(key)
            if isinstance(expected, dict):
                if "$in" in expected and actual not in expected["$in"]:
                    return False
                if "$ne" in expected and actual == expected["$ne"]:
                    return False
            elif expected is None:
                if actual is not None:
                    return False
            elif actual != expected:
                return False
        return True

    def create_index(self, keys, **options):
        self.indexes.append((keys, options))

    def find_one(self, query, projection=None):
        for document in self.documents:
            if self._matches(document, query):
                result = deepcopy(document)
                if projection:
                    for field, include in projection.items():
                        if not include:
                            result.pop(field, None)
                return result
        return None

    def find(self, query, projection=None):
        found = [
            deepcopy(item)
            for item in self.documents
            if self._matches(item, query)
        ]
        if projection:
            for item in found:
                for field, include in projection.items():
                    if not include:
                        item.pop(field, None)
        return FakeCursor(found)

    def update_one(self, query, update, upsert=False):
        for document in self.documents:
            if self._matches(document, query):
                document.update(deepcopy(update.get("$set", {})))
                if "$setOnInsert" in update:
                    document.update(deepcopy(update["$setOnInsert"]))
                return SimpleNamespace(
                    matched_count=1,
                    modified_count=1,
                    upserted_id=None,
                )
        if upsert:
            document = deepcopy(query)
            document.update(deepcopy(update.get("$setOnInsert", {})))
            document["_id"] = ObjectId()
            self.documents.append(document)
            return SimpleNamespace(
                matched_count=0,
                modified_count=1,
                upserted_id=document["_id"],
            )
        return SimpleNamespace(matched_count=0, modified_count=0)

    def update_many(self, query, update):
        modified = 0
        for document in self.documents:
            if self._matches(document, query):
                document.update(deepcopy(update.get("$set", {})))
                modified += 1
        return SimpleNamespace(modified_count=modified)

    def count_documents(self, query):
        return sum(self._matches(document, query) for document in self.documents)

    def aggregate(self, pipeline):
        self.aggregate_calls.append(deepcopy(pipeline))
        return deepcopy(self.aggregate_result)


async def _request(method, path, body=None, headers=None):
    parsed = urlsplit(path)
    body_bytes = b"" if body is None else json.dumps(body).encode("utf-8")
    messages = []
    sent = False

    async def receive():
        nonlocal sent
        if not sent:
            sent = True
            return {"type": "http.request", "body": body_bytes, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message):
        messages.append(message)

    await app(
        {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": "1.1",
            "method": method,
            "scheme": "http",
            "path": parsed.path,
            "raw_path": parsed.path.encode("ascii"),
            "query_string": parsed.query.encode("ascii"),
            "headers": (
                ([(b"content-type", b"application/json")] if body is not None else [])
                + [
                    (key.lower().encode("ascii"), value.encode("ascii"))
                    for key, value in (headers or {}).items()
                ]
            ),
            "client": ("testclient", 12345),
            "server": ("testserver", 80),
            "root_path": "",
        },
        receive,
        send,
    )
    start = next(item for item in messages if item["type"] == "http.response.start")
    response_body = b"".join(
        item.get("body", b"")
        for item in messages
        if item["type"] == "http.response.body"
    )
    return start["status"], json.loads(response_body) if response_body else None


def request(method, path, body=None, headers=None):
    return asyncio.run(_request(method, path, body, headers))


class AdminPortalAPITests(unittest.TestCase):
    def setUp(self):
        self.admin_id = ObjectId()
        self.original_administrators = admin_portal_service.administrators_collection
        self.original_auth_administrators = admin_auth_routes.administrators_collection
        self.original_notifications = admin_portal_service.notifications_collection
        self.original_departments = admin_portal_service.departments_collection
        self.original_regions = admin_portal_service.regions_collection
        self.original_complaints = complaint_service.complaints_collection
        self.original_complaint_departments = complaint_service.departments_collection
        self.original_notification_indexes = admin_portal_service._notification_indexes_ready

        self.administrators = FakeCollection(
            [
                {
                    "_id": self.admin_id,
                    "email": "admin@example.com",
                    "name": "Sudha",
                    "settings": {
                        "profile": {
                            "name": "Administrator",
                            "email": "stale@example.com",
                            "phone": "98450 12345",
                        }
                    },
                    "role": "admin",
                    "password_hash": "never return this",
                }
            ]
        )
        self.notifications = FakeCollection()
        self.departments = FakeCollection(
            [
                {"department_id": "DEP1001", "department_name": "Public Works"},
                {
                    "department_id": "DEP1002",
                    "department_name": "Sanitation",
                    "status": "active",
                },
            ]
        )
        self.regions = FakeCollection(
            [{"region_id": "REG1001", "region_name": "North Region"}]
        )
        self.complaints = FakeCollection()
        admin_portal_service.administrators_collection = self.administrators
        admin_auth_routes.administrators_collection = self.administrators
        admin_portal_service.notifications_collection = self.notifications
        admin_portal_service.departments_collection = self.departments
        admin_portal_service.regions_collection = self.regions
        complaint_service.complaints_collection = self.complaints
        complaint_service.departments_collection = self.departments
        admin_portal_service._notification_indexes_ready = False
        app.dependency_overrides[get_current_admin] = lambda: {
            "id": str(self.admin_id),
            "email": "admin@example.com",
            "name": "Sudha",
            "role": "admin",
            "phone": "98450 12345",
        }

    def tearDown(self):
        admin_portal_service.administrators_collection = self.original_administrators
        admin_auth_routes.administrators_collection = self.original_auth_administrators
        admin_portal_service.notifications_collection = self.original_notifications
        admin_portal_service.departments_collection = self.original_departments
        admin_portal_service.regions_collection = self.original_regions
        complaint_service.complaints_collection = self.original_complaints
        complaint_service.departments_collection = self.original_complaint_departments
        admin_portal_service._notification_indexes_ready = self.original_notification_indexes
        app.dependency_overrides.clear()

    def test_settings_are_loaded_saved_and_never_expose_secrets(self):
        status_code, initial = request("GET", "/admin/settings")
        self.assertEqual(status_code, 200)
        self.assertEqual(initial["profile"]["name"], "Sudha")
        self.assertEqual(initial["profile"]["email"], "admin@example.com")
        self.assertEqual(initial["profile"]["phone"], "+91 98450 12345")
        self.assertNotIn("password_hash", initial)

        updated = {
            **initial,
            "profile": {
                "name": "Kavita R.",
                "email": "admin@example.com",
                "phone": "+91 98765 43210",
            },
            "dashboard": {
                "landingPage": "/admin/reports",
                "rowsPerPage": 20,
                "density": "compact",
            },
        }
        status_code, result = request("PUT", "/admin/settings", updated)
        self.assertEqual(status_code, 200)
        self.assertEqual(result["profile"]["name"], "Kavita R.")
        self.assertEqual(result["profile"]["phone"], "+91 98765 43210")
        self.assertEqual(self.administrators.documents[0]["name"], "Kavita R.")
        self.assertEqual(self.administrators.documents[0]["phone"], "+91 98765 43210")
        self.assertEqual(self.administrators.documents[0]["email"], "admin@example.com")

        status_code, result = request("GET", "/admin/settings")
        self.assertEqual(status_code, 200)
        self.assertEqual(result, updated)

    def test_authenticated_profile_returns_name_without_secrets(self):
        now = datetime.now(timezone.utc)
        token = jwt.encode(
            {
                "sub": str(self.admin_id),
                "email": "admin@example.com",
                "role": "admin",
                "iat": now,
                "exp": now + timedelta(minutes=5),
            },
            admin_auth_routes.JWT_SECRET,
            algorithm=admin_auth_routes.JWT_ALGORITHM,
        )
        app.dependency_overrides.pop(get_current_admin, None)
        try:
            status_code, result = request(
                "GET",
                "/admin/auth/me",
                headers={"Authorization": f"Bearer {token}"},
            )
        finally:
            app.dependency_overrides[get_current_admin] = lambda: {
                "id": str(self.admin_id),
                "email": "admin@example.com",
                "name": "Sudha",
                "role": "admin",
                "phone": "+91 98450 12345",
            }
        self.assertEqual(status_code, 200)
        self.assertEqual(result["name"], "Sudha")
        self.assertEqual(result["phone"], "98450 12345")
        self.assertEqual(result["email"], "admin@example.com")
        self.assertNotIn("password_hash", result)

    def test_settings_cannot_change_sign_in_email(self):
        _, settings = request("GET", "/admin/settings")
        settings["profile"]["email"] = "new@example.com"
        status_code, result = request("PUT", "/admin/settings", settings)
        self.assertEqual(status_code, 400)
        self.assertIn("email cannot be changed", result["detail"].lower())
        self.assertEqual(self.administrators.documents[0]["email"], "admin@example.com")
        self.assertEqual(self.administrators.documents[0]["name"], "Sudha")

    def test_settings_reject_invalid_profile_and_unknown_fields(self):
        _, settings = request("GET", "/admin/settings")
        settings["profile"]["name"] = "Bad<>Name"
        status_code, result = request("PUT", "/admin/settings", settings)
        self.assertEqual(status_code, 422)
        self.assertEqual(self.administrators.documents[0]["name"], "Sudha")

    def test_reports_analytics_aggregates_real_complaint_facets(self):
        self.complaints.aggregate_result = [
            {
                "totals": [{"count": 3}],
                "statuses": [
                    {"_id": "Pending", "count": 1},
                    {"_id": "In Progress", "count": 1},
                    {"_id": "Resolved", "count": 1},
                ],
                "categories": [{"_id": "Pothole", "count": 2}, {"_id": "Garbage", "count": 1}],
                "departments": [{"_id": "DEP1001", "count": 3}],
                "department_statuses": [
                    {"_id": {"department": "DEP1001", "status": "Pending"}, "count": 1},
                    {"_id": {"department": "DEP1001", "status": "In Progress"}, "count": 1},
                    {"_id": {"department": "DEP1001", "status": "Resolved"}, "count": 1},
                ],
                "regions": [{"_id": "REG1001", "count": 3}],
                "priorities": [{"_id": "High", "count": 2}, {"_id": "Medium", "count": 1}],
                "monthly": [
                    {"_id": {"month": "2026-12", "status": "Resolved"}, "count": 1},
                    {"_id": {"month": "2026-12", "status": "Pending"}, "count": 2},
                ],
            }
        ]
        status_code, result = request(
            "GET",
            "/admin/reports/analytics?date_from=2026-12-01&date_to=2026-12-31&department=Public%20Works",
        )
        self.assertEqual(status_code, 200)
        self.assertEqual(result["total"], 3)
        self.assertEqual(result["statuses"]["in_progress"], 1)
        self.assertEqual(result["categories"][0], {"category": "Pothole", "count": 2})
        self.assertEqual(result["departments"][0]["department"], "Public Works")
        self.assertEqual(result["departments"][0]["rate"], 33.3)
        self.assertEqual(result["regions"][0]["region"], "North Region")
        self.assertEqual(result["priorities"][0]["priority"], "High")
        self.assertEqual(result["monthly"][0]["month"], "2026-12")
        self.assertIn("$gte", str(self.complaints.aggregate_calls[0][0]))

    def test_reports_analytics_returns_empty_statistics(self):
        status_code, result = request("GET", "/admin/reports/analytics")
        self.assertEqual(status_code, 200)
        self.assertEqual(result["total"], 0)
        self.assertEqual(result["categories"], [])
        self.assertEqual(result["priorities"], [])
        self.assertEqual(result["statuses"]["pending"], 0)

    def test_reports_analytics_can_return_filtered_complaint_rows(self):
        self.complaints.documents.append(
            {
                "complaint_id": "CMP-REPORT-1001",
                "category": "Garbage",
                "location": "Market Road",
                "status": "Pending",
                "priority": "High",
                "created_at": datetime.now(timezone.utc),
            }
        )
        status_code, result = request(
            "GET",
            "/admin/reports/analytics?department=Sanitation&include_complaints=true",
        )
        self.assertEqual(status_code, 200)
        self.assertEqual(len(result["complaints"]), 1)
        self.assertEqual(result["complaints"][0]["id"], "CMP-REPORT-1001")
        self.assertEqual(result["complaints"][0]["category"], "Garbage")
        self.assertEqual(result["complaints"][0]["department"], "Sanitation")
        self.assertNotIn("citizen_email", result["complaints"][0])
        self.assertIn("$regex", str(self.complaints.aggregate_calls[-1][0]["$match"]))

    def test_notifications_are_idempotent_and_support_read_states(self):
        event = {
            "admin_id": str(self.admin_id),
            "event_key": "status:CMP-1001:2026-12-08T10:00:00+00:00",
            "notification_type": "status_changed",
            "title": "Complaint status changed",
            "message": "CMP-1001 changed from Pending to In Progress.",
            "complaint_id": "CMP-1001",
            "created_at": datetime.now(timezone.utc),
        }
        admin_portal_service.create_admin_notification(**event)
        admin_portal_service.create_admin_notification(**event)
        self.assertEqual(len(self.notifications.documents), 1)

        status_code, result = request("GET", "/admin/notifications")
        self.assertEqual(status_code, 200)
        self.assertEqual(result["unread_count"], 1)
        notification_id = result["items"][0]["id"]
        self.assertIsNotNone(result["items"][0]["created_at"])

        status_code, updated = request(
            "PATCH",
            f"/admin/notifications/{notification_id}/read",
        )
        self.assertEqual(status_code, 200)
        self.assertIsNotNone(updated["read_at"])
        self.assertEqual(request("GET", "/admin/notifications")[1]["unread_count"], 0)

        admin_portal_service.create_admin_notification(
            **{**event, "event_key": "status:CMP-1002:event2", "complaint_id": "CMP-1002"}
        )
        status_code, result = request("POST", "/admin/notifications/read-all")
        self.assertEqual(status_code, 200)
        self.assertEqual(result["updated_count"], 1)

    def test_notifications_reject_invalid_id(self):
        status_code, result = request("PATCH", "/admin/notifications/not-an-id/read")
        self.assertEqual(status_code, 400)
        self.assertIn("invalid", result["detail"].lower())


if __name__ == "__main__":
    unittest.main()
