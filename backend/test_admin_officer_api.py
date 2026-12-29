import asyncio
import json
import os
import threading
import unittest
from copy import deepcopy
from types import SimpleNamespace

from bson import ObjectId
from pymongo.errors import DuplicateKeyError, PyMongoError

os.environ.setdefault("JWT_SECRET", "officer-test-secret-at-least-32-chars")
os.environ.setdefault("OTP_HASH_SECRET", "officer-test-hmac-secret-at-least-32")

from app.main import app
from app.routes.admin_auth_routes import get_current_admin
from app.services import officer_service


class FakeCollection:
    def __init__(self):
        self.documents = []
        self.indexes = []
        self.lock = threading.Lock()
        self.sequence = 0
        self.counter_keys = []
        self.find_projections = []

    def create_index(self, keys, **options):
        self.indexes.append((keys, options))

    def find_one(self, query, projection=None):
        with self.lock:
            for document in self.documents:
                if all(document.get(key) == value for key, value in query.items()):
                    if projection and projection.get("_id") == 1:
                        return {"_id": document.get("_id")}
                    return deepcopy(document)
        return None

    def find_one_and_update(self, query, update, **options):
        with self.lock:
            self.counter_keys.append(query["_id"])
            self.sequence += update["$inc"]["sequence"]
            return {"_id": query["_id"], "sequence": self.sequence}

    def find(self, query, projection=None):
        with self.lock:
            self.find_projections.append(projection)
            documents = []
            for document in self.documents:
                matches = True
                for key, value in query.items():
                    if isinstance(value, dict) and "$in" in value:
                        matches = document.get(key) in value["$in"]
                    else:
                        matches = document.get(key) == value
                    if not matches:
                        break
                if matches:
                    stored = deepcopy(document)
                    if projection:
                        included = {
                            key for key, enabled in projection.items()
                            if enabled and key != "_id"
                        }
                        stored = {
                            key: value
                            for key, value in stored.items()
                            if key in included
                        }
                    documents.append(stored)
        return documents

    def insert_one(self, document):
        with self.lock:
            for existing in self.documents:
                if (
                    existing.get("officer_id") == document.get("officer_id")
                    or existing.get("email") == document.get("email")
                ):
                    raise DuplicateKeyError("duplicate key")
            stored = deepcopy(document)
            stored["_id"] = ObjectId()
            self.documents.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])

    def update_one(self, query, update):
        with self.lock:
            for document in self.documents:
                if not all(
                    document.get(key) == value
                    for key, value in query.items()
                ):
                    continue
                changes = deepcopy(update["$set"])
                if "email" in changes and any(
                    other is not document
                    and other.get("email") == changes["email"]
                    for other in self.documents
                ):
                    raise DuplicateKeyError("duplicate key")
                document.update(changes)
                return SimpleNamespace(matched_count=1, modified_count=1)
        return SimpleNamespace(matched_count=0, modified_count=0)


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


class AdminOfficerAPITests(unittest.TestCase):
    def setUp(self):
        self.original_officers = officer_service.officers_collection
        self.original_departments = officer_service.departments_collection
        self.original_regions = officer_service.regions_collection
        self.original_counters = officer_service.counters_collection
        self.original_indexes_ready = officer_service._indexes_ready
        officer_service.officers_collection = FakeCollection()
        officer_service.departments_collection = FakeCollection()
        officer_service.regions_collection = FakeCollection()
        officer_service.counters_collection = FakeCollection()
        officer_service._indexes_ready = False
        officer_service.departments_collection.documents.append(
            {
                "department_id": "DEP1001",
                "department_name": "Public Works",
                "status": "active",
            }
        )
        officer_service.regions_collection.documents.append(
            {
                "region_id": "REG1001",
                "region_name": "North",
                "status": "active",
            }
        )
        app.dependency_overrides[get_current_admin] = lambda: {
            "id": "test-admin",
            "email": "admin@example.test",
            "role": "admin",
        }

    def tearDown(self):
        officer_service.officers_collection = self.original_officers
        officer_service.departments_collection = self.original_departments
        officer_service.regions_collection = self.original_regions
        officer_service.counters_collection = self.original_counters
        officer_service._indexes_ready = self.original_indexes_ready
        app.dependency_overrides.clear()

    @staticmethod
    def payload(
        name="  Alex   Officer  ",
        email="Alex.Officer@example.com",
        phone_number="9876543210",
        department_id="DEP1001",
        region_id="REG1001",
    ):
        return {
            "name": name,
            "email": email,
            "phone_number": phone_number,
            "department_id": department_id,
            "region_id": region_id,
        }

    def create_officer(self, **overrides):
        body = self.payload()
        body.update(overrides)
        return request("POST", "/admin/officers", body)

    def test_successful_creation_normalizes_and_returns_one_time_setup_code(self):
        status_code, response = self.create_officer()

        self.assertEqual(status_code, 201)
        self.assertEqual(response["officer_id"], "OFF1001")
        self.assertEqual(response["name"], "Alex Officer")
        self.assertEqual(response["email"], "alex.officer@example.com")
        self.assertEqual(response["phone_number"], "9876543210")
        self.assertEqual(response["region_id"], "REG1001")
        self.assertRegex(response["setup_code"], r"^\d{6}$")
        self.assertNotIn("setup_code_hash", response)
        self.assertNotIn("password_hash", response)

    def test_officer_ids_are_sequential(self):
        first_status, first = self.create_officer()
        second_status, second = self.create_officer(
            email="second.officer@example.com"
        )

        self.assertEqual(first_status, 201)
        self.assertEqual(second_status, 201)
        self.assertEqual(first["officer_id"], "OFF1001")
        self.assertEqual(second["officer_id"], "OFF1002")
        self.assertEqual(
            officer_service.counters_collection.counter_keys,
            ["officer_id", "officer_id"],
        )

    def test_only_setup_code_hash_is_stored_with_expiry_and_pending_state(self):
        status_code, response = self.create_officer()
        stored = officer_service.officers_collection.documents[0]

        self.assertEqual(status_code, 201)
        self.assertEqual(len(response["setup_code"]), 6)
        self.assertTrue(response["setup_code"].isdigit())
        self.assertNotEqual(stored["setup_code_hash"], response["setup_code"])
        self.assertNotIn("setup_code", stored)
        self.assertEqual(
            stored["setup_code_expires_at"] - stored["setup_code_created_at"],
            officer_service.OFFICER_SETUP_CODE_EXPIRY,
        )
        self.assertFalse(stored["setup_code_used"])
        self.assertIsNone(stored["setup_code_used_at"])
        self.assertEqual(stored["setup_code_attempts"], 0)
        self.assertEqual(stored["status"], "pending_setup")
        self.assertTrue(stored["is_active"])
        self.assertEqual(stored["phone_number"], "9876543210")
        self.assertEqual(stored["region_id"], "REG1001")
        self.assertIsNone(stored["password_hash"])
        self.assertIsNone(stored["password_set_at"])

    def test_invalid_department_id_is_rejected(self):
        status_code, _ = self.create_officer(department_id="not-a-department")

        self.assertEqual(status_code, 400)

    def test_missing_department_is_rejected(self):
        status_code, _ = self.create_officer(department_id="DEP9999")

        self.assertEqual(status_code, 404)

    def test_inactive_department_is_rejected(self):
        officer_service.departments_collection.documents[0]["status"] = "inactive"

        status_code, _ = self.create_officer()

        self.assertEqual(status_code, 400)

    def test_invalid_region_id_is_rejected(self):
        status_code, _ = self.create_officer(region_id="not-a-region")

        self.assertEqual(status_code, 400)

    def test_missing_region_is_rejected(self):
        status_code, _ = self.create_officer(region_id="REG9999")

        self.assertEqual(status_code, 404)

    def test_inactive_region_is_rejected(self):
        officer_service.regions_collection.documents[0]["status"] = "inactive"

        status_code, _ = self.create_officer()

        self.assertEqual(status_code, 400)

    def test_invalid_indian_phone_number_is_rejected(self):
        for phone_number in ("1234567890", "5123456789", "987654321", "98A6543210"):
            with self.subTest(phone_number=phone_number):
                status_code, _ = self.create_officer(phone_number=phone_number)
                self.assertEqual(status_code, 400)

    def test_duplicate_email_is_rejected(self):
        first_status, _ = self.create_officer()
        second_status, response = self.create_officer(
            email=" ALEX.OFFICER@example.com "
        )

        self.assertEqual(first_status, 201)
        self.assertEqual(second_status, 409)
        self.assertEqual(len(officer_service.officers_collection.documents), 1)
        self.assertEqual(
            response["detail"],
            "An officer with this email already exists.",
        )

    def test_endpoint_requires_administrator_authentication(self):
        app.dependency_overrides.pop(get_current_admin)

        status_code, response = request(
            "POST",
            "/admin/officers",
            self.payload(),
        )

        self.assertEqual(status_code, 401)
        self.assertEqual(
            response["detail"],
            "Invalid or expired administrator token.",
        )
        self.assertEqual(officer_service.officers_collection.documents, [])

    def test_list_endpoint_returns_database_officers_and_resolves_names(self):
        create_status, created = self.create_officer()

        status_code, officers = request("GET", "/admin/officers")

        self.assertEqual(create_status, 201)
        self.assertEqual(status_code, 200)
        self.assertEqual(len(officers), 1)
        officer = officers[0]
        self.assertEqual(officer["officer_id"], created["officer_id"])
        self.assertEqual(officer["name"], "Alex Officer")
        self.assertEqual(officer["email"], "alex.officer@example.com")
        self.assertEqual(officer["phone_number"], "9876543210")
        self.assertEqual(officer["department_id"], "DEP1001")
        self.assertEqual(officer["department_name"], "Public Works")
        self.assertEqual(officer["region_id"], "REG1001")
        self.assertEqual(officer["region_name"], "North")
        self.assertEqual(officer["status"], "pending_setup")
        self.assertIn("created_at", officer)
        self.assertNotIn("setup_code_hash", officer)
        self.assertNotIn("setup_code", officer)
        self.assertNotIn("password_hash", officer)

    def test_list_endpoint_handles_missing_and_inactive_associations(self):
        self.create_officer()
        officer_service.departments_collection.documents.clear()
        officer_service.regions_collection.documents[0]["status"] = "inactive"

        status_code, officers = request("GET", "/admin/officers")

        self.assertEqual(status_code, 200)
        self.assertEqual(officers[0]["department_id"], "DEP1001")
        self.assertIsNone(officers[0]["department_name"])
        self.assertEqual(officers[0]["region_id"], "REG1001")
        self.assertEqual(officers[0]["region_name"], "North")

    def test_details_endpoint_returns_safe_complete_officer_details(self):
        _, created = self.create_officer()

        status_code, response = request(
            "GET",
            f"/admin/officers/{created['officer_id']}",
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(response["officer_id"], created["officer_id"])
        self.assertEqual(response["name"], "Alex Officer")
        self.assertEqual(response["email"], "alex.officer@example.com")
        self.assertEqual(response["phone_number"], "9876543210")
        self.assertEqual(response["department_name"], "Public Works")
        self.assertEqual(response["region_name"], "North")
        self.assertEqual(response["status"], "pending_setup")
        self.assertTrue(response["is_active"])
        self.assertIn("created_at", response)
        for sensitive_field in (
            "password_hash",
            "setup_code_hash",
            "setup_code",
            "setup_code_attempts",
        ):
            self.assertNotIn(sensitive_field, response)

    def test_update_endpoint_persists_profile_without_changing_auth_fields(self):
        _, created = self.create_officer()
        stored = officer_service.officers_collection.documents[0]
        stored["password_hash"] = "existing-password-hash"
        stored["setup_code_hash"] = "existing-setup-hash"
        original_officer_id = stored["officer_id"]
        body = self.payload(
            name="Jordan Officer",
            email="jordan@example.com",
            phone_number="9123456789",
        )

        status_code, response = request(
            "PUT",
            f"/admin/officers/{created['officer_id']}",
            body,
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(response["officer_id"], original_officer_id)
        self.assertEqual(response["name"], "Jordan Officer")
        self.assertEqual(response["email"], "jordan@example.com")
        self.assertEqual(response["phone_number"], "9123456789")
        self.assertEqual(stored["password_hash"], "existing-password-hash")
        self.assertEqual(stored["setup_code_hash"], "existing-setup-hash")
        self.assertEqual(stored["status"], "pending_setup")

    def test_update_rejects_duplicate_email(self):
        _, first = self.create_officer()
        _, second = self.create_officer(email="second@example.com")

        status_code, response = request(
            "PUT",
            f"/admin/officers/{second['officer_id']}",
            self.payload(email=" ALEX.OFFICER@example.com "),
        )

        self.assertEqual(status_code, 409)
        self.assertEqual(
            response["detail"],
            "An officer with this email already exists.",
        )
        self.assertEqual(first["officer_id"], "OFF1001")

    def test_update_rejects_invalid_or_inactive_department_and_region(self):
        _, created = self.create_officer()
        cases = [
            ({"department_id": "DEP9999"}, 404),
            ({"department_id": "invalid"}, 400),
            ({"region_id": "REG9999"}, 404),
            ({"region_id": "invalid"}, 400),
        ]
        for changes, expected_status in cases:
            with self.subTest(changes=changes):
                status_code, _ = request(
                    "PUT",
                    f"/admin/officers/{created['officer_id']}",
                    self.payload(**changes),
                )
                self.assertEqual(status_code, expected_status)

        officer_service.departments_collection.documents[0]["status"] = "inactive"
        status_code, _ = request(
            "PUT",
            f"/admin/officers/{created['officer_id']}",
            self.payload(),
        )
        self.assertEqual(status_code, 400)

        officer_service.departments_collection.documents[0]["status"] = "active"
        officer_service.regions_collection.documents[0]["status"] = "inactive"
        status_code, _ = request(
            "PUT",
            f"/admin/officers/{created['officer_id']}",
            self.payload(),
        )
        self.assertEqual(status_code, 400)

    def test_availability_can_be_activated_and_deactivated_without_changing_setup(self):
        _, created = self.create_officer()

        inactive_status, inactive = request(
            "PATCH",
            f"/admin/officers/{created['officer_id']}/status",
            {"is_active": False},
        )
        active_status, active = request(
            "PATCH",
            f"/admin/officers/{created['officer_id']}/status",
            {"is_active": True},
        )

        self.assertEqual(inactive_status, 200)
        self.assertFalse(inactive["is_active"])
        self.assertEqual(inactive["status"], "pending_setup")
        self.assertEqual(active_status, 200)
        self.assertTrue(active["is_active"])
        self.assertEqual(active["status"], "pending_setup")

    def test_availability_updates_only_selected_officer_and_persists_in_list(self):
        _, officer_a = self.create_officer(email="officer.a@example.com")
        _, officer_b = self.create_officer(email="officer.b@example.com")
        _, officer_c = self.create_officer(email="officer.c@example.com")

        for officer in (officer_a, officer_b):
            status_code, _ = request(
                "PATCH",
                f"/admin/officers/{officer['officer_id']}/status",
                {"is_active": False},
            )
            self.assertEqual(status_code, 200)

        status_code, activated = request(
            "PATCH",
            f"/admin/officers/{officer_b['officer_id']}/status",
            {"is_active": True},
        )
        self.assertEqual(status_code, 200)
        self.assertTrue(activated["is_active"])

        status_code, records = request("GET", "/admin/officers")
        self.assertEqual(status_code, 200)
        statuses = {record["officer_id"]: record["is_active"] for record in records}
        self.assertEqual(
            statuses,
            {
                officer_a["officer_id"]: False,
                officer_b["officer_id"]: True,
                officer_c["officer_id"]: True,
            },
        )

        status_code, deactivated = request(
            "PATCH",
            f"/admin/officers/{officer_c['officer_id']}/status",
            {"is_active": False},
        )
        self.assertEqual(status_code, 200)
        self.assertFalse(deactivated["is_active"])

        status_code, records = request("GET", "/admin/officers")
        self.assertEqual(status_code, 200)
        statuses = {record["officer_id"]: record["is_active"] for record in records}
        self.assertEqual(
            statuses,
            {
                officer_a["officer_id"]: False,
                officer_b["officer_id"]: True,
                officer_c["officer_id"]: False,
            },
        )

    def test_detail_update_and_status_endpoints_return_expected_not_found_errors(self):
        cases = [
            ("GET", "/admin/officers/invalid", None),
            ("GET", "/admin/officers/OFF9999", None),
            ("PUT", "/admin/officers/OFF9999", self.payload()),
            (
                "PATCH",
                "/admin/officers/OFF9999/status",
                {"is_active": False},
            ),
        ]
        expected_statuses = [400, 404, 404, 404]

        for (method, path, body), expected_status in zip(
            cases,
            expected_statuses,
        ):
            with self.subTest(method=method, path=path):
                status_code, response = request(method, path, body)
                self.assertEqual(status_code, expected_status)
                if expected_status == 404:
                    self.assertEqual(response["detail"], "Officer not found.")

    def test_list_endpoint_requires_administrator_authentication(self):
        app.dependency_overrides.pop(get_current_admin)

        status_code, response = request("GET", "/admin/officers")

        self.assertEqual(status_code, 401)
        self.assertEqual(
            response["detail"],
            "Invalid or expired administrator token.",
        )

    def test_details_update_and_status_endpoints_require_administrator_authentication(self):
        app.dependency_overrides.pop(get_current_admin)
        cases = [
            ("GET", "/admin/officers/OFF1001", None),
            ("PUT", "/admin/officers/OFF1001", self.payload()),
            (
                "PATCH",
                "/admin/officers/OFF1001/status",
                {"is_active": False},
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

    def test_list_endpoint_returns_safe_error_on_database_failure(self):
        class FailingCollection(FakeCollection):
            def find(self, query, projection=None):
                raise PyMongoError("sensitive database details")

        officer_service.officers_collection = FailingCollection()

        with self.assertLogs("app.routes.admin_officer_routes", level="ERROR"):
            status_code, response = request("GET", "/admin/officers")

        self.assertEqual(status_code, 503)
        self.assertEqual(
            response["detail"],
            "Officer service is temporarily unavailable.",
        )
        self.assertNotIn("sensitive database details", json.dumps(response))

    def test_expected_indexes_are_created(self):
        self.create_officer()
        indexes = officer_service.officers_collection.indexes

        self.assertIn(
            (
                [("officer_id", 1)],
                {"unique": True, "name": "officers_id_unique"},
            ),
            indexes,
        )
        self.assertIn(
            (
                [("email", 1)],
                {"unique": True, "name": "officers_email_unique"},
            ),
            indexes,
        )
        self.assertIn(
            (
                [("department_id", 1)],
                {"name": "officers_department_id"},
            ),
            indexes,
        )
        self.assertIn(
            (
                [("region_id", 1)],
                {"name": "officers_region_id"},
            ),
            indexes,
        )
        self.assertEqual(len(indexes), 5)

        officer_service.ensure_officer_indexes()
        self.assertEqual(len(officer_service.officers_collection.indexes), 5)

    def test_database_failure_returns_generic_response(self):
        class FailingCollection(FakeCollection):
            def create_index(self, keys, **options):
                raise PyMongoError("sensitive database details")

        officer_service.officers_collection = FailingCollection()

        with self.assertLogs("app.routes.admin_officer_routes", level="ERROR"):
            status_code, response = self.create_officer()

        self.assertEqual(status_code, 503)
        self.assertEqual(
            response["detail"],
            "Officer service is temporarily unavailable.",
        )
        self.assertNotIn("sensitive database details", json.dumps(response))


if __name__ == "__main__":
    unittest.main()
