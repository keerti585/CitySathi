import asyncio
import json
import os
import threading
import unittest
from copy import deepcopy
from types import SimpleNamespace

from bson import ObjectId
from pymongo.errors import DuplicateKeyError, PyMongoError

os.environ.setdefault("JWT_SECRET", "region-test-secret-at-least-32-chars")

from app.main import app
from app.routes.admin_auth_routes import get_current_admin
from app.services import admin_region_service as region_service


class FakeCursor:
    def __init__(self, documents):
        self.documents = documents

    def sort(self, field, direction):
        self.documents.sort(
            key=lambda document: document[field],
            reverse=direction < 0,
        )
        return self

    def __iter__(self):
        return iter(self.documents)


class FakeCollection:
    def __init__(self):
        self.documents = []
        self.indexes = []
        self.lock = threading.Lock()
        self.sequence = 0

    def create_index(self, keys, **options):
        self.indexes.append((keys, options))

    def find_one(self, query, **options):
        with self.lock:
            for document in self.documents:
                if self._matches(document, query):
                    return deepcopy(document)
        return None

    def find(self, query, projection=None):
        with self.lock:
            documents = [
                deepcopy(document)
                for document in self.documents
                if self._matches(document, query)
            ]
        return FakeCursor(documents)

    def insert_one(self, document):
        with self.lock:
            for existing in self.documents:
                if (
                    existing.get("region_id") == document.get("region_id")
                    or existing.get("region_name_key")
                    == document.get("region_name_key")
                ):
                    raise DuplicateKeyError("duplicate key")
            stored = deepcopy(document)
            stored["_id"] = ObjectId()
            self.documents.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])

    def update_one(self, query, update):
        with self.lock:
            for document in self.documents:
                if not self._matches(document, query):
                    continue
                changes = deepcopy(update["$set"])
                for unique_field in ("region_id", "region_name_key"):
                    if unique_field in changes and any(
                        other is not document
                        and other.get(unique_field) == changes[unique_field]
                        for other in self.documents
                    ):
                        raise DuplicateKeyError("duplicate key")
                document.update(changes)
                return SimpleNamespace(matched_count=1, modified_count=1)
        return SimpleNamespace(matched_count=0, modified_count=0)

    def find_one_and_update(self, query, update, **options):
        with self.lock:
            self.sequence += update["$inc"]["sequence"]
            return {"_id": query["_id"], "sequence": self.sequence}

    @staticmethod
    def _matches(document, query):
        for key, expected in query.items():
            actual = document.get(key)
            if isinstance(expected, dict):
                for operator, value in expected.items():
                    if operator == "$ne" and actual == value:
                        return False
            elif actual != expected:
                return False
        return True


async def asgi_request(method, path, body=None):
    body_bytes = b"" if body is None else json.dumps(body).encode("utf-8")
    headers = [(b"content-type", b"application/json")] if body is not None else []
    messages = []
    request_sent = False

    async def receive():
        nonlocal request_sent
        if not request_sent:
            request_sent = True
            return {
                "type": "http.request",
                "body": body_bytes,
                "more_body": False,
            }
        return {"type": "http.disconnect"}

    async def send(message):
        messages.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": headers,
        "client": ("testclient", 12345),
        "server": ("testserver", 80),
        "root_path": "",
    }
    await app(scope, receive, send)

    response_start = next(
        message for message in messages if message["type"] == "http.response.start"
    )
    response_body = b"".join(
        message.get("body", b"")
        for message in messages
        if message["type"] == "http.response.body"
    )
    return (
        response_start["status"],
        json.loads(response_body) if response_body else None,
    )


def request(method, path, body=None):
    return asyncio.run(asgi_request(method, path, body))


class AdminRegionAPITests(unittest.TestCase):
    def setUp(self):
        self.original_regions = region_service.regions_collection
        self.original_counters = region_service.counters_collection
        self.original_indexes_ready = region_service._indexes_ready
        region_service.regions_collection = FakeCollection()
        region_service.counters_collection = FakeCollection()
        region_service._indexes_ready = False
        app.dependency_overrides[get_current_admin] = lambda: {
            "id": "test-admin",
            "email": "admin@example.test",
            "role": "admin",
        }

    def tearDown(self):
        region_service.regions_collection = self.original_regions
        region_service.counters_collection = self.original_counters
        region_service._indexes_ready = self.original_indexes_ready
        app.dependency_overrides.clear()

    @staticmethod
    def payload(region_name="Central Ward", description="Main service area"):
        return {"region_name": region_name, "description": description}

    def create_region(self, region_name="Central Ward", description="Main service area"):
        return request(
            "POST",
            "/admin/regions",
            self.payload(region_name, description),
        )

    def test_create_normalizes_name_and_generates_region_id(self):
        status_code, response = self.create_region("  Central   Ward  ")

        self.assertEqual(status_code, 201)
        self.assertEqual(response["region_id"], "REG1001")
        self.assertEqual(response["region_name"], "Central Ward")
        self.assertEqual(response["status"], "active")
        self.assertEqual(
            region_service.regions_collection.documents[0]["region_name_key"],
            "central ward",
        )
        self.assertEqual(
            region_service.counters_collection.sequence,
            1,
        )

    def test_region_names_are_unique_case_insensitively(self):
        self.create_region("Central Ward")
        status_code, response = self.create_region("  CENTRAL ward ")

        self.assertEqual(status_code, 409)
        self.assertEqual(
            response["detail"],
            "A region with this name already exists.",
        )
        self.assertEqual(len(region_service.regions_collection.documents), 1)

    def test_list_and_get_regions(self):
        _, created = self.create_region()
        list_status, listed = request("GET", "/admin/regions")
        get_status, retrieved = request(
            "GET",
            f"/admin/regions/{created['region_id']}",
        )

        self.assertEqual(list_status, 200)
        self.assertEqual(len(listed), 1)
        self.assertEqual(get_status, 200)
        self.assertEqual(retrieved["region_id"], created["region_id"])

    def test_update_region_details_and_reject_duplicate_name(self):
        self.create_region("Central Ward")
        _, second = self.create_region("North Ward")
        update_status, updated = request(
            "PUT",
            f"/admin/regions/{second['region_id']}",
            self.payload("  North   District ", "Updated description"),
        )
        duplicate_status, duplicate = request(
            "PUT",
            f"/admin/regions/{second['region_id']}",
            self.payload("central WARD", None),
        )

        self.assertEqual(update_status, 200)
        self.assertEqual(updated["region_name"], "North District")
        self.assertEqual(updated["description"], "Updated description")
        self.assertEqual(duplicate_status, 409)
        self.assertEqual(
            duplicate["detail"],
            "A region with this name already exists.",
        )

    def test_region_location_names_are_created_updated_and_preserved_when_omitted(self):
        create_status, created = request(
            "POST",
            "/admin/regions",
            {
                "region_name": "North Ward",
                "description": None,
                "location_names": ["  VIDYAGIRI ", "Vidyagiri", "Ward 4"],
            },
        )
        self.assertEqual(create_status, 201)
        self.assertEqual(created["location_names"], ["VIDYAGIRI", "Ward 4"])

        updated_status, updated = request(
            "PUT",
            f"/admin/regions/{created['region_id']}",
            {
                "region_name": "North Ward",
                "description": None,
                "location_names": ["Basaveshwar Main Road"],
            },
        )
        self.assertEqual(updated_status, 200)
        self.assertEqual(updated["location_names"], ["Basaveshwar Main Road"])

        preserved_status, preserved = request(
            "PUT",
            f"/admin/regions/{created['region_id']}",
            {"region_name": "North Ward", "description": None},
        )
        self.assertEqual(preserved_status, 200)
        self.assertEqual(
            preserved["location_names"],
            ["Basaveshwar Main Road"],
        )

    def test_region_can_be_activated_and_deactivated(self):
        _, created = self.create_region()
        inactive_status, inactive = request(
            "PATCH",
            f"/admin/regions/{created['region_id']}/status",
            {"status": "inactive"},
        )
        active_status, active = request(
            "PATCH",
            f"/admin/regions/{created['region_id']}/status",
            {"status": "active"},
        )

        self.assertEqual(inactive_status, 200)
        self.assertEqual(inactive["status"], "inactive")
        self.assertEqual(active_status, 200)
        self.assertEqual(active["status"], "active")

    def test_invalid_and_missing_region_ids(self):
        invalid_status, _ = request("GET", "/admin/regions/not-an-id")
        missing_status, _ = request("GET", "/admin/regions/REG9999")

        self.assertEqual(invalid_status, 400)
        self.assertEqual(missing_status, 404)

    def test_whitespace_only_region_name_is_rejected(self):
        status_code, response = self.create_region("   ")

        self.assertEqual(status_code, 422)
        self.assertIn("region_name", json.dumps(response))

    def test_region_indexes_are_created_idempotently(self):
        self.create_region()
        region_service.ensure_region_indexes()

        indexes = region_service.regions_collection.indexes
        self.assertEqual(len(indexes), 3)
        self.assertIn(
            (
                [("region_id", 1)],
                {"unique": True, "name": "regions_id_unique"},
            ),
            indexes,
        )
        self.assertIn(
            (
                [("region_name_key", 1)],
                {"unique": True, "name": "regions_name_unique"},
            ),
            indexes,
        )

    def test_region_endpoints_require_administrator_authentication(self):
        app.dependency_overrides.clear()
        cases = [
            ("POST", "/admin/regions", self.payload()),
            ("GET", "/admin/regions", None),
            ("GET", "/admin/regions/REG1001", None),
            ("PUT", "/admin/regions/REG1001", self.payload()),
            (
                "PATCH",
                "/admin/regions/REG1001/status",
                {"status": "inactive"},
            ),
        ]

        for method, path, body in cases:
            with self.subTest(method=method, path=path):
                status_code, response = request(method, path, body)
                self.assertEqual(status_code, 401)
                self.assertEqual(
                    response["detail"],
                    "Invalid or expired administrator token.",
                )

    def test_database_errors_return_generic_response(self):
        class FailingCollection(FakeCollection):
            def create_index(self, keys, **options):
                raise PyMongoError("sensitive database details")

        region_service.regions_collection = FailingCollection()
        region_service._indexes_ready = False

        with self.assertLogs("app.routes.admin_region_routes", level="ERROR"):
            status_code, response = request("GET", "/admin/regions")

        self.assertEqual(status_code, 503)
        self.assertEqual(
            response["detail"],
            "Region service is temporarily unavailable.",
        )
        self.assertNotIn("sensitive database details", json.dumps(response))


if __name__ == "__main__":
    unittest.main()
