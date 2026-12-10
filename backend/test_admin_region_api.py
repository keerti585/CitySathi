import asyncio
import json
import os
import threading
import unittest
from copy import deepcopy
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId
from pymongo.errors import DuplicateKeyError, PyMongoError

os.environ.setdefault("JWT_SECRET", "region-test-secret-at-least-32-chars")

from app.main import app
from app.routes.admin_auth_routes import get_current_admin
from app.routes import admin_region_routes
from app.services.complaint_assignment_service import resolve_region
from app.services import admin_region_service as region_service
from app.services.admin_region_service import _convert_geometry_to_wgs84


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

    def count_documents(self, query):
        with self.lock:
            return sum(1 for document in self.documents if self._matches(document, query))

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
            if key == "$or":
                if not any(FakeCollection._matches(document, clause) for clause in expected):
                    return False
                continue
            actual = document.get(key)
            if isinstance(expected, dict) and any(
                operator.startswith("$") for operator in expected
            ):
                for operator, value in expected.items():
                    if operator == "$ne" and actual == value:
                        return False
                    if operator == "$in" and actual not in value:
                        return False
            elif actual != expected:
                return False
        return True


class FakeAuditCollection:
    def __init__(self):
        self.documents = []

    def insert_one(self, document):
        stored = deepcopy(document)
        stored["_id"] = ObjectId()
        self.documents.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])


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
        self.original_audit = region_service.region_audit_collection
        self.original_complaints = region_service.complaints_collection
        self.original_officers = region_service.officers_collection
        self.original_departments = region_service.departments_collection
        self.original_indexes_ready = region_service._indexes_ready
        region_service.regions_collection = FakeCollection()
        region_service.counters_collection = FakeCollection()
        region_service.region_audit_collection = FakeAuditCollection()
        region_service.complaints_collection = FakeCollection()
        region_service.officers_collection = FakeCollection()
        region_service.departments_collection = FakeCollection()
        region_service._indexes_ready = False
        self.admin_id = str(ObjectId())
        app.dependency_overrides[get_current_admin] = lambda: {
            "id": self.admin_id,
            "email": "admin@example.test",
            "role": "admin",
        }

    def tearDown(self):
        region_service.regions_collection = self.original_regions
        region_service.counters_collection = self.original_counters
        region_service.region_audit_collection = self.original_audit
        region_service.complaints_collection = self.original_complaints
        region_service.officers_collection = self.original_officers
        region_service.departments_collection = self.original_departments
        region_service._indexes_ready = self.original_indexes_ready
        app.dependency_overrides.clear()

    @staticmethod
    def payload(
        region_name="Central Ward",
        description="Main service area",
        boundary_geojson=None,
        include_boundary=False,
    ):
        payload = {"region_name": region_name, "description": description}
        if include_boundary:
            payload["boundary_geojson"] = boundary_geojson
        return payload

    def create_region(
        self,
        region_name="Central Ward",
        description="Main service area",
        boundary_geojson=None,
        include_boundary=False,
    ):
        return request(
            "POST",
            "/admin/regions",
            self.payload(
                region_name,
                description,
                boundary_geojson,
                include_boundary,
            ),
        )

    @staticmethod
    def boundary(offset=0):
        return {
            "type": "Polygon",
            "coordinates": [
                [
                    [0 + offset, 0],
                    [10 + offset, 0],
                    [10 + offset, 10],
                    [0 + offset, 10],
                    [0 + offset, 0],
                ]
            ],
        }

    def test_create_normalizes_name_and_generates_region_id(self):
        status_code, response = self.create_region("  Central   Ward  ")

        self.assertEqual(status_code, 201)
        self.assertEqual(response["region_id"], "REG1001")
        self.assertEqual(response["region_name"], "Central Ward")
        self.assertEqual(response["status"], "inactive")
        self.assertEqual(response["boundary_verification_status"], "missing")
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

    def test_region_list_includes_complaint_officer_and_department_statistics(self):
        _, created = self.create_region()
        region_id = created["region_id"]
        region_service.complaints_collection.documents.append(
            {"region_name": created["region_name"], "complaint_id": "CMP-1"}
        )
        region_service.officers_collection.documents.extend(
            [
                {"region_id": region_id, "department_id": "DEP1001"},
                {"region_id": region_id, "department_id": "DEP1001"},
                {"region_id": region_id, "department_id": "DEP1002"},
            ]
        )
        region_service.departments_collection.documents.extend(
            [
                {"department_id": "DEP1001", "department_name": "Public Works"},
                {"department_id": "DEP1002", "department_name": "Sanitation"},
            ]
        )

        status_code, listed = request("GET", "/admin/regions")

        self.assertEqual(status_code, 200)
        self.assertEqual(listed[0]["complaint_count"], 1)
        self.assertEqual(listed[0]["assigned_officer_count"], 3)
        self.assertEqual(
            {department["department_name"] for department in listed[0]["departments"]},
            {"Public Works", "Sanitation"},
        )

    def test_create_and_retrieve_region_with_valid_boundary(self):
        status_code, created = self.create_region(
            boundary_geojson=self.boundary(),
            include_boundary=True,
        )
        get_status, retrieved = request(
            "GET",
            f"/admin/regions/{created['region_id']}",
        )

        self.assertEqual(status_code, 201)
        self.assertEqual(get_status, 200)
        self.assertEqual(created["boundary_geojson"], self.boundary())
        self.assertEqual(retrieved["boundary_geojson"], self.boundary())
        self.assertEqual(created["boundary_verification_status"], "unverified")
        self.assertEqual(created["status"], "inactive")

    def test_imports_qgis_boundaries_using_feature_ids_and_preserves_region_fields(self):
        names = {
            "REG1001": "Vidyagiri",
            "REG1002": "Bagalkote",
            "REG1003": "Navanagar",
            "REG1004": "Gaddankeri",
        }
        created_at = datetime.now(timezone.utc)
        region_service.regions_collection.documents = [
            {
                "_id": ObjectId(),
                "region_id": region_id,
                "region_name": name,
                "region_name_key": name.casefold(),
                "description": "Existing description",
                "status": "active",
                "created_at": created_at,
                "updated_at": created_at,
                "unrelated_metadata": {"kept": True},
                "boundary_geojson": None,
                "boundary_verified_by": None,
                "boundary_verified_at": None,
                "boundary_verification_source": None,
            }
            for region_id, name in names.items()
        ]

        import_status, result = request("POST", "/admin/regions/import/qgis")

        self.assertEqual(import_status, 200)
        self.assertEqual(
            set(result["imported_region_ids"]),
            {"REG1002", "REG1003", "REG1004"},
        )
        self.assertEqual(len(result["rejected"]), 1)
        self.assertEqual(result["rejected"][0]["filename"], "Vidyagiri.geojson")
        self.assertIn("self-intersect", result["rejected"][0]["reason"])
        self.assertFalse(result["boundary_verified"])
        stored = {
            region["region_id"]: region
            for region in region_service.regions_collection.documents
        }
        for region_id, name in names.items():
            with self.subTest(region_id=region_id):
                region = stored[region_id]
                self.assertEqual(region["region_name"], name)
                self.assertEqual(region["status"], "active")
                self.assertEqual(region["description"], "Existing description")
                self.assertEqual(region["unrelated_metadata"], {"kept": True})
                if region_id == "REG1001":
                    self.assertIsNone(region["boundary_geojson"])
                    continue
                self.assertIsNone(region["boundary_verified_by"])
                self.assertIsNone(region["boundary_verified_at"])
                self.assertEqual(
                    region_service.get_region(region_id)[
                        "boundary_verification_status"
                    ],
                    "unverified",
                )
                self.assertIn(
                    region["boundary_geojson"]["type"],
                    {"Polygon", "MultiPolygon"},
                )
        self.assertEqual(len(region_service.region_audit_collection.documents), 3)

        region_service.verify_region_boundary(
            "REG1002",
            ObjectId(self.admin_id),
            "Reviewed from official QGIS boundary",
        )
        repeated_result = region_service.import_qgis_region_boundaries(
            admin_id=ObjectId(self.admin_id)
        )
        self.assertEqual(
            set(repeated_result["imported_region_ids"]),
            {"REG1002", "REG1003", "REG1004"},
        )
        self.assertEqual(
            region_service.get_region("REG1002")[
                "boundary_verification_status"
            ],
            "verified",
        )
        matched, reason = resolve_region(
            16.17,
            75.68,
            list(region_service.regions_collection.find({})),
        )
        self.assertEqual(matched["region_id"], "REG1002")
        self.assertEqual(reason, "")

    def test_projected_geojson_coordinates_convert_to_wgs84(self):
        geometry = _convert_geometry_to_wgs84(
            {
                "type": "Polygon",
                "coordinates": [
                    [
                        [0, 0],
                        [111319.49079327357, 0],
                        [111319.49079327357, 111325.1428663851],
                        [0, 111325.1428663851],
                        [0, 0],
                    ]
                ],
            },
            "EPSG:3857",
        )

        self.assertAlmostEqual(geometry["coordinates"][0][1][0], 1, places=5)
        self.assertAlmostEqual(geometry["coordinates"][0][2][1], 1, places=5)

    def test_create_rejects_self_intersecting_boundary(self):
        invalid_boundary = {
            "type": "Polygon",
            "coordinates": [
                [[0, 0], [10, 10], [0, 10], [10, 0], [0, 0]]
            ],
        }

        status_code, response = self.create_region(
            boundary_geojson=invalid_boundary,
            include_boundary=True,
        )

        self.assertEqual(status_code, 400)
        self.assertTrue(
            "self-intersect" in response["detail"]
            or "non-zero area" in response["detail"]
        )
        self.assertEqual(region_service.regions_collection.documents, [])

    def test_update_without_boundary_preserves_existing_boundary(self):
        _, created = self.create_region(
            boundary_geojson=self.boundary(),
            include_boundary=True,
        )

        status_code, updated = request(
            "PUT",
            f"/admin/regions/{created['region_id']}",
            self.payload("Renamed Ward", "Updated description"),
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(updated["boundary_geojson"], self.boundary())
        self.assertEqual(updated["boundary_verification_status"], "unverified")

    def test_explicit_null_update_cannot_clear_boundary(self):
        _, created = self.create_region(
            boundary_geojson=self.boundary(),
            include_boundary=True,
        )

        status_code, _ = request(
            "PUT",
            f"/admin/regions/{created['region_id']}",
            self.payload(
                "Central Ward",
                "Main service area",
                None,
                include_boundary=True,
            ),
        )
        stored = region_service.get_region(created["region_id"])

        self.assertEqual(status_code, 400)
        self.assertEqual(stored["boundary_geojson"], self.boundary())

    def test_update_replaces_boundary_and_resets_verification(self):
        _, created = self.create_region(
            boundary_geojson=self.boundary(),
            include_boundary=True,
        )
        _, verified = request(
            "POST",
            f"/admin/regions/{created['region_id']}/boundary/verify",
            {"source_reference": "Official district survey map 2025"},
        )
        self.assertEqual(verified["boundary_verification_status"], "verified")

        replacement = self.boundary(offset=20)
        status_code, updated = request(
            "PUT",
            f"/admin/regions/{created['region_id']}",
            self.payload(
                "Central Ward",
                "Main service area",
                replacement,
                include_boundary=True,
            ),
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(updated["boundary_geojson"], replacement)
        self.assertEqual(updated["boundary_verification_status"], "unverified")
        self.assertIsNone(updated["boundary_verification_source"])

    def test_verification_persists_admin_timestamp_and_audit_event(self):
        _, created = self.create_region(
            boundary_geojson=self.boundary(),
            include_boundary=True,
        )

        status_code, verified = request(
            "POST",
            f"/admin/regions/{created['region_id']}/boundary/verify",
            {"source_reference": "Official district survey map 2025"},
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(verified["boundary_verification_status"], "verified")
        self.assertEqual(verified["boundary_verified_by"], self.admin_id)
        self.assertIsNotNone(verified["boundary_verified_at"])
        audit = region_service.region_audit_collection.documents[-1]
        self.assertEqual(audit["operation"], "boundary_verified")
        self.assertEqual(audit["admin_id"], ObjectId(self.admin_id))
        self.assertEqual(
            audit["details"]["source_reference"],
            "Official district survey map 2025",
        )

    def test_explicit_clear_requires_inactive_region_and_confirmation_endpoint(self):
        _, created = self.create_region(
            boundary_geojson=self.boundary(),
            include_boundary=True,
        )
        _, verified = request(
            "POST",
            f"/admin/regions/{created['region_id']}/boundary/verify",
            {"source_reference": "Official district survey map 2025"},
        )
        with patch.object(admin_region_routes, "reconcile_pending_complaints"):
            active_status, _ = request(
                "PATCH",
                f"/admin/regions/{created['region_id']}/status",
                {"status": "active"},
            )
        clear_active_status, _ = request(
            "DELETE",
            f"/admin/regions/{created['region_id']}/boundary",
        )
        with patch.object(admin_region_routes, "reconcile_pending_complaints"):
            inactive_status, _ = request(
                "PATCH",
                f"/admin/regions/{created['region_id']}/status",
                {"status": "inactive"},
            )
        clear_status, cleared = request(
            "DELETE",
            f"/admin/regions/{created['region_id']}/boundary",
        )

        self.assertEqual(verified["boundary_verification_status"], "verified")
        self.assertEqual(active_status, 200)
        self.assertEqual(clear_active_status, 409)
        self.assertEqual(inactive_status, 200)
        self.assertEqual(clear_status, 200)
        self.assertIsNone(cleared["boundary_geojson"])
        self.assertEqual(cleared["boundary_verification_status"], "missing")

    def test_activation_requires_valid_and_verified_boundary(self):
        _, missing = self.create_region()
        missing_status, _ = request(
            "PATCH",
            f"/admin/regions/{missing['region_id']}/status",
            {"status": "active"},
        )
        _, present = self.create_region(
            "Another Ward",
            boundary_geojson=self.boundary(),
            include_boundary=True,
        )
        unverified_status, _ = request(
            "PATCH",
            f"/admin/regions/{present['region_id']}/status",
            {"status": "active"},
        )

        self.assertEqual(missing_status, 400)
        self.assertEqual(unverified_status, 409)

    def test_existing_active_regions_are_not_changed_by_reading_them(self):
        now = region_service.datetime.now(region_service.timezone.utc)
        existing = {
            "_id": ObjectId(),
            "region_id": "REG1001",
            "region_name": "Vidyagiri",
            "region_name_key": "vidyagiri",
            "boundary_geojson": None,
            "status": "active",
            "created_at": now,
            "updated_at": now,
        }
        region_service.regions_collection.documents.append(deepcopy(existing))

        status_code, listed = request("GET", "/admin/regions")

        self.assertEqual(status_code, 200)
        self.assertEqual(listed[0]["status"], "active")
        self.assertEqual(listed[0]["boundary_verification_status"], "missing")
        self.assertEqual(region_service.regions_collection.documents[0], existing)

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

    def test_verified_region_can_be_activated_and_deactivated(self):
        _, created = self.create_region(
            boundary_geojson=self.boundary(),
            include_boundary=True,
        )
        request(
            "POST",
            f"/admin/regions/{created['region_id']}/boundary/verify",
            {"source_reference": "Official district survey map 2025"},
        )
        inactive_status, inactive = request(
            "PATCH",
            f"/admin/regions/{created['region_id']}/status",
            {"status": "inactive"},
        )
        with patch.object(admin_region_routes, "reconcile_pending_complaints"):
            active_status, active = request(
                "PATCH",
                f"/admin/regions/{created['region_id']}/status",
                {"status": "active"},
            )

        self.assertEqual(inactive_status, 200)
        self.assertEqual(inactive["status"], "inactive")
        self.assertEqual(active_status, 200)
        self.assertEqual(active["status"], "active")

    def test_reconciliation_failure_does_not_report_saved_activation_as_failed(self):
        _, created = self.create_region(
            boundary_geojson=self.boundary(),
            include_boundary=True,
        )
        request(
            "POST",
            f"/admin/regions/{created['region_id']}/boundary/verify",
            {"source_reference": "Official district survey map 2025"},
        )

        with self.assertLogs("app.routes.admin_region_routes", level="ERROR"):
            with patch.object(
                admin_region_routes,
                "reconcile_pending_complaints",
                side_effect=PyMongoError("test database outage"),
            ):
                status_code, response = request(
                    "PATCH",
                    f"/admin/regions/{created['region_id']}/status",
                    {"status": "active"},
                )

        self.assertEqual(status_code, 200)
        self.assertEqual(response["status"], "active")
        self.assertIn("succeeded", response["assignment_reconciliation_warning"])
        self.assertEqual(
            region_service.get_region(created["region_id"])["status"],
            "active",
        )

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
                "POST",
                "/admin/regions/REG1001/boundary/verify",
                {"source_reference": "Official source"},
            ),
            ("DELETE", "/admin/regions/REG1001/boundary", None),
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
