import asyncio
import json
import os
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from types import SimpleNamespace

from pymongo.errors import DuplicateKeyError, PyMongoError

os.environ.setdefault("JWT_SECRET", "department-test-secret-at-least-32-chars")

from bson import ObjectId

from app.main import app
from app.routes.admin_auth_routes import get_current_admin
from app.services import admin_directory_service as directory_service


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
        self.counter = 0
        self.name_query_barrier = None
        self.name_query_barrier_count = 0
        self.name_query_barrier_lock = threading.Lock()

    def create_index(self, keys, **options):
        self.indexes.append((keys, options))

    def find_one(self, query, projection=None, **options):
        case_insensitive = "collation" in options
        barrier = self.name_query_barrier
        is_name_query = "department_name_key" in query or (
            case_insensitive and "department_name" in query
        )
        if barrier is not None and is_name_query:
            with self.name_query_barrier_lock:
                self.name_query_barrier_count += 1
                should_wait = self.name_query_barrier_count <= barrier.parties
            if should_wait:
                barrier.wait(timeout=5)

        with self.lock:
            for document in self.documents:
                if self._matches(document, query, case_insensitive):
                    return deepcopy(document)
        return None

    def find(self, query, projection=None):
        with self.lock:
            documents = [
                deepcopy(document)
                for document in self.documents
                if self._matches(document, query, False)
            ]
        if projection:
            included_fields = [
                field for field, include in projection.items() if include
            ]
            documents = [
                {field: document[field] for field in included_fields if field in document}
                for document in documents
            ]
        return FakeCursor(documents)

    def insert_one(self, document):
        with self.lock:
            for existing in self.documents:
                if (
                    existing["department_id"] == document["department_id"]
                    or existing.get("department_name_key")
                    == document.get("department_name_key")
                    or existing.get("department_code_key")
                    == document.get("department_code_key")
                ):
                    raise DuplicateKeyError("duplicate key")
            stored = deepcopy(document)
            stored["_id"] = ObjectId()
            self.documents.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])

    def update_one(self, query, update):
        with self.lock:
            for document in self.documents:
                if self._matches(document, query, False):
                    changes = deepcopy(update["$set"])
                    for unique_field in (
                        "department_name_key",
                        "department_code_key",
                    ):
                        if unique_field in changes and any(
                            other is not document
                            and other.get(unique_field) == changes[unique_field]
                            for other in self.documents
                        ):
                            raise DuplicateKeyError("duplicate key")
                    document.update(changes)
                    return SimpleNamespace(matched_count=1, modified_count=1)
        return SimpleNamespace(matched_count=0, modified_count=0)

    def synchronize_name_queries(self, parties):
        self.name_query_barrier = threading.Barrier(parties)
        self.name_query_barrier_count = 0

    def find_one_and_update(self, query, update, **options):
        with self.lock:
            self.counter += update["$inc"]["sequence"]
            return {"_id": query["_id"], "sequence": self.counter}

    @staticmethod
    def _matches(document, query, case_insensitive):
        for key, expected in query.items():
            if key == "$or":
                if not any(
                    FakeCollection._matches(document, condition, case_insensitive)
                    for condition in expected
                ):
                    return False
                continue

            actual = document.get(key)
            if isinstance(expected, dict):
                for operator, value in expected.items():
                    if operator == "$ne" and actual == value:
                        return False
                    if operator == "$exists" and (key in document) != value:
                        return False
                    if operator == "$type":
                        if value == "string" and not isinstance(actual, str):
                            return False
            elif case_insensitive and key == "department_name":
                if actual is None or actual.casefold() != expected.casefold():
                    return False
            elif isinstance(actual, list):
                if expected not in actual:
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

    response_start = next(message for message in messages if message["type"] == "http.response.start")
    response_body = b"".join(
        message.get("body", b"")
        for message in messages
        if message["type"] == "http.response.body"
    )
    return response_start["status"], json.loads(response_body) if response_body else None


def request(method, path, body=None):
    return asyncio.run(asgi_request(method, path, body))


class AdminDepartmentAPITests(unittest.TestCase):
    def setUp(self):
        self.original_departments = directory_service.departments_collection
        self.original_counters = directory_service.counters_collection
        self.original_indexes_ready = directory_service._indexes_ready
        directory_service.departments_collection = FakeCollection()
        directory_service.counters_collection = FakeCollection()
        directory_service._indexes_ready = False
        app.dependency_overrides[get_current_admin] = lambda: {
            "id": "test-admin",
            "email": "admin@example.test",
            "role": "admin",
        }

    def tearDown(self):
        directory_service.departments_collection = self.original_departments
        directory_service.counters_collection = self.original_counters
        directory_service._indexes_ready = self.original_indexes_ready
        app.dependency_overrides.clear()

    def create_department(self, name="Public Works", description="Road and sanitation"):
        return request(
            "POST",
            "/admin/departments",
            {"department_name": name, "description": description},
        )

    @staticmethod
    def run_concurrently(calls):
        with ThreadPoolExecutor(max_workers=len(calls)) as executor:
            return list(executor.map(lambda call: request(*call), calls))

    def test_create_normalizes_name_and_generates_backend_id(self):
        status_code, response = self.create_department("  Public   Works  ")

        self.assertEqual(status_code, 201)
        self.assertEqual(response["department_id"], "DEP1001")
        self.assertEqual(response["department_name"], "Public Works")
        self.assertEqual(response["status"], "active")
        self.assertTrue(response["_id"])
        stored = directory_service.departments_collection.documents[0]
        self.assertEqual(stored["department_name"], "Public Works")
        self.assertEqual(stored["department_name_key"], "public works")
        self.assertEqual(stored["department_code_key"], stored["department_id"])

    def test_multiple_department_creations_use_unique_department_code_keys(self):
        first_status, first = self.create_department("Public Works")
        second_status, second = self.create_department("Water Services")

        self.assertEqual(first_status, 201)
        self.assertEqual(second_status, 201)
        self.assertNotEqual(first["department_id"], second["department_id"])
        stored_by_id = {
            document["department_id"]: document
            for document in directory_service.departments_collection.documents
        }
        self.assertEqual(
            stored_by_id[first["department_id"]]["department_code_key"],
            first["department_id"],
        )
        self.assertEqual(
            stored_by_id[second["department_id"]]["department_code_key"],
            second["department_id"],
        )

    def test_whitespace_only_department_name_returns_422(self):
        status_code, response = self.create_department("   ")

        self.assertEqual(status_code, 422)
        self.assertIn("department_name", json.dumps(response))

    def test_department_name_and_description_length_boundaries(self):
        maximum_name = "N" * 100
        maximum_description = "D" * 500
        valid_status, _ = self.create_department(maximum_name, maximum_description)
        long_name_status, _ = self.create_department("N" * 101)
        long_description_status, _ = self.create_department(
            "Valid Name",
            "D" * 501,
        )

        self.assertEqual(valid_status, 201)
        self.assertEqual(long_name_status, 422)
        self.assertEqual(long_description_status, 422)

    def test_duplicate_names_are_rejected_case_insensitively(self):
        self.create_department("Public Works")
        status_code, response = self.create_department("  PUBLIC works ")

        self.assertEqual(status_code, 409)
        self.assertEqual(response["detail"], "A department with this name already exists.")

    def test_backfill_sets_missing_department_code_from_existing_id(self):
        department = {
            "_id": ObjectId(),
            "department_id": "DEP1000",
            "department_name": "Legacy Department",
            "department_name_key": "legacy department",
            "status": "active",
        }
        directory_service.departments_collection.documents.append(department)

        updated_count = directory_service.backfill_department_code_keys()

        self.assertEqual(updated_count, 1)
        self.assertEqual(department["department_code_key"], "DEP1000")
        self.assertEqual(department["department_name"], "Legacy Department")

    def test_backfill_sets_null_department_code_from_existing_id(self):
        department = {
            "_id": ObjectId(),
            "department_id": "DEP1000",
            "department_code_key": None,
        }
        directory_service.departments_collection.documents.append(department)

        updated_count = directory_service.backfill_department_code_keys()

        self.assertEqual(updated_count, 1)
        self.assertEqual(department["department_code_key"], "DEP1000")

    def test_backfill_does_not_overwrite_existing_department_code(self):
        department = {
            "_id": ObjectId(),
            "department_id": "DEP1000",
            "department_code_key": "LEGACY-CODE",
        }
        directory_service.departments_collection.documents.append(department)

        updated_count = directory_service.backfill_department_code_keys()

        self.assertEqual(updated_count, 0)
        self.assertEqual(department["department_code_key"], "LEGACY-CODE")

    def test_department_creation_does_not_run_backfill_automatically(self):
        legacy_department = {
            "_id": ObjectId(),
            "department_id": "DEP1000",
            "department_name": "Legacy Department",
            "department_name_key": "legacy department",
        }
        directory_service.departments_collection.documents.append(legacy_department)

        status_code, created = self.create_department("New Department")

        self.assertEqual(status_code, 201)
        self.assertNotIn("department_code_key", legacy_department)
        stored_created = next(
            document
            for document in directory_service.departments_collection.documents
            if document["department_id"] == created["department_id"]
        )
        self.assertEqual(
            stored_created["department_code_key"],
            stored_created["department_id"],
        )

    def test_existing_name_key_prevents_case_insensitive_duplicate(self):
        collection = directory_service.departments_collection
        collection.documents.append(
            {
                "_id": ObjectId(),
                "department_id": "DEP1000",
                "department_name": "Public Works",
                "department_name_key": "public works",
                "status": "active",
            }
        )

        status_code, response = self.create_department("  PUBLIC works ")

        self.assertEqual(status_code, 409)
        self.assertEqual(response["detail"], "A department with this name already exists.")

    def test_list_and_get_department(self):
        _, created = self.create_department()
        status_code, listed = request("GET", "/admin/departments")
        get_status, retrieved = request(
            "GET",
            f"/admin/departments/{created['department_id']}",
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(len(listed), 1)
        self.assertEqual(get_status, 200)
        self.assertEqual(retrieved["department_id"], created["department_id"])

    def test_update_department_details(self):
        _, created = self.create_department()
        status_code, updated = request(
            "PUT",
            f"/admin/departments/{created['department_id']}",
            {"department_name": "  City   Works ", "description": "Updated description"},
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(updated["department_name"], "City Works")
        self.assertEqual(updated["description"], "Updated description")

    def test_update_rejects_duplicate_name(self):
        self.create_department("Public Works")
        _, second = self.create_department("Water Services")
        status_code, response = request(
            "PUT",
            f"/admin/departments/{second['department_id']}",
            {"department_name": "public works", "description": None},
        )

        self.assertEqual(status_code, 409)
        self.assertEqual(response["detail"], "A department with this name already exists.")

    def test_department_can_be_activated_and_deactivated(self):
        _, created = self.create_department()
        status_code, inactive = request(
            "PATCH",
            f"/admin/departments/{created['department_id']}/status",
            {"status": "inactive"},
        )
        active_status, active = request(
            "PATCH",
            f"/admin/departments/{created['department_id']}/status",
            {"status": "active"},
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(inactive["status"], "inactive")
        self.assertEqual(active_status, 200)
        self.assertEqual(active["status"], "active")

    def test_category_mapping_uses_existing_departments_and_rejects_conflicts(self):
        _, first = self.create_department("Public Works")
        _, second = self.create_department("Road Services")

        status_code, updated = request(
            "PUT",
            f"/admin/departments/{first['department_id']}/categories",
            {"ai_categories": ["pothole"]},
        )
        self.assertEqual(status_code, 200)
        self.assertEqual(updated["department_id"], first["department_id"])
        self.assertEqual(updated["ai_categories"], ["pothole"])

        conflict_status, conflict = request(
            "PUT",
            f"/admin/departments/{second['department_id']}/categories",
            {"ai_categories": ["pothole"]},
        )
        self.assertEqual(conflict_status, 409)
        self.assertIn("already mapped", conflict["detail"])

    def test_department_endpoints_require_administrator_authentication(self):
        app.dependency_overrides.clear()
        cases = [
            ("POST", "/admin/departments", {"department_name": "Public Works"}),
            ("GET", "/admin/departments", None),
            ("GET", "/admin/departments/DEP1001", None),
            ("PUT", "/admin/departments/DEP1001", {"department_name": "Public Works"}),
            ("PATCH", "/admin/departments/DEP1001/status", {"status": "inactive"}),
        ]

        for method, path, body in cases:
            with self.subTest(method=method, path=path):
                status_code, response = request(method, path, body)
                self.assertEqual(status_code, 401)
                self.assertEqual(response["detail"], "Invalid or expired administrator token.")

    def test_invalid_and_missing_department_ids(self):
        invalid_status, _ = request("GET", "/admin/departments/not-an-id")
        missing_status, _ = request("GET", "/admin/departments/DEP9999")

        self.assertEqual(invalid_status, 400)
        self.assertEqual(missing_status, 404)

    def test_database_errors_return_generic_response(self):
        class FailingCollection(FakeCollection):
            def create_index(self, keys, **options):
                raise PyMongoError("sensitive database details")

        directory_service.departments_collection = FailingCollection()
        directory_service._indexes_ready = False

        with self.assertLogs("app.routes.admin_department_routes", level="ERROR"):
            status_code, response = request("GET", "/admin/departments")

        self.assertEqual(status_code, 503)
        self.assertEqual(response["detail"], "Department service is temporarily unavailable.")
        self.assertNotIn("sensitive database details", json.dumps(response))

    def test_concurrent_id_allocation_is_unique(self):
        with ThreadPoolExecutor(max_workers=8) as executor:
            department_ids = list(
                executor.map(
                    lambda _: directory_service.allocate_department_id(),
                    range(32),
                )
            )

        self.assertEqual(len(set(department_ids)), 32)
        self.assertEqual(
            set(department_ids),
            {f"DEP{number}" for number in range(1001, 1033)},
        )

    def test_concurrent_department_creation_allocates_unique_ids(self):
        calls = [
            (
                "POST",
                "/admin/departments",
                {"department_name": f"Department {index}"},
            )
            for index in range(16)
        ]

        responses = self.run_concurrently(calls)

        self.assertTrue(all(status_code == 201 for status_code, _ in responses))
        department_ids = [body["department_id"] for _, body in responses]
        self.assertEqual(len(set(department_ids)), len(calls))

    def test_concurrent_creates_cannot_duplicate_department_names(self):
        directory_service.departments_collection.synchronize_name_queries(2)
        calls = [
            ("POST", "/admin/departments", {"department_name": "Shared Services"}),
            ("POST", "/admin/departments", {"department_name": " shared   services "}),
        ]

        responses = self.run_concurrently(calls)

        self.assertEqual(sorted(status_code for status_code, _ in responses), [201, 409])
        stored_names = [
            document["department_name"].casefold()
            for document in directory_service.departments_collection.documents
        ]
        self.assertEqual(len(stored_names), 1)
        self.assertEqual(len(stored_names), len(set(stored_names)))

    def test_concurrent_updates_cannot_duplicate_department_names(self):
        _, first = self.create_department("First Department")
        _, second = self.create_department("Second Department")
        directory_service.departments_collection.synchronize_name_queries(2)
        calls = [
            (
                "PUT",
                f"/admin/departments/{first['department_id']}",
                {"department_name": "Shared Services"},
            ),
            (
                "PUT",
                f"/admin/departments/{second['department_id']}",
                {"department_name": "shared services"},
            ),
        ]

        responses = self.run_concurrently(calls)

        self.assertEqual(sorted(status_code for status_code, _ in responses), [200, 409])
        stored_names = [
            document["department_name"].casefold()
            for document in directory_service.departments_collection.documents
        ]
        self.assertEqual(len(stored_names), len(set(stored_names)))

    def test_counter_upsert_race_retries_against_existing_counter(self):
        class CounterUpsertRace(FakeCollection):
            def __init__(self):
                super().__init__()
                self.raced = False

            def find_one_and_update(self, query, update, **options):
                if options.get("upsert") and not self.raced:
                    self.raced = True
                    self.counter = 1
                    raise DuplicateKeyError("counter was concurrently inserted")
                return super().find_one_and_update(query, update, **options)

        directory_service.counters_collection = CounterUpsertRace()

        department_id = directory_service.allocate_department_id()

        self.assertEqual(department_id, "DEP1002")

    def test_unique_indexes_are_created(self):
        self.create_department()
        indexes = directory_service.departments_collection.indexes

        self.assertIn(
            (
                [("department_id", 1)],
                {"unique": True, "name": "departments_id_unique"},
            ),
            indexes,
        )
        self.assertIn(
            (
                [("department_name_key", 1)],
                {"unique": True, "name": "departments_name_unique"},
            ),
            indexes,
        )
        self.assertIn(
            (
                [("created_at", -1)],
                {"name": "departments_created_at_desc"},
            ),
            indexes,
        )
        self.assertNotIn(
            [("department_name", 1)],
            [keys for keys, _ in indexes],
        )


if __name__ == "__main__":
    unittest.main()
