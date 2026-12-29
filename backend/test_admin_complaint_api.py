import asyncio
import base64
import io
import json
import os
import threading
import unittest
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch
from urllib.parse import quote, urlsplit

from bson import ObjectId
from PIL import Image

os.environ.setdefault("JWT_SECRET", "complaint-test-secret-at-least-32-chars")
os.environ.setdefault("OTP_HASH_SECRET", "complaint-test-hmac-secret-at-least-32")

from app.main import app
from app.routes import citizen_complaint_routes
from app.routes.admin_auth_routes import get_current_admin
from app.routes.citizen_complaint_routes import get_current_citizen
from app.services import (
    admin_portal_service,
    complaint_assignment_service,
    complaint_service,
    complaint_email_notification_service,
)
from app.services import email_service


def _matches(document, query):
    for key, expected in query.items():
        if key == "$and":
            if not all(_matches(document, clause) for clause in expected):
                return False
            continue
        if key == "$or":
            if not any(_matches(document, clause) for clause in expected):
                return False
            continue
        if key == "$nor":
            if any(_matches(document, clause) for clause in expected):
                return False
            continue
        actual = document.get(key)
        if isinstance(expected, dict):
            if "$regex" in expected:
                import re

                flags = re.IGNORECASE if expected.get("$options") == "i" else 0
                if not isinstance(actual, str) or not re.search(expected["$regex"], actual, flags):
                    return False
            if "$exists" in expected and (key in document) != expected["$exists"]:
                return False
            if "$in" in expected and actual not in expected["$in"]:
                return False
            if "$nin" in expected and actual in expected["$nin"]:
                return False
            if "$ne" in expected and actual == expected["$ne"]:
                return False
            if "$gte" in expected and (actual is None or actual < expected["$gte"]):
                return False
            if "$lt" in expected and (actual is None or actual >= expected["$lt"]):
                return False
        elif actual != expected:
            return False
    return True


class FakeCursor:
    def __init__(self, documents):
        self.documents = documents

    def sort(self, key, direction):
        self.documents.sort(
            key=lambda item: item.get(key) or datetime.min.replace(tzinfo=timezone.utc),
            reverse=direction < 0,
        )
        return self

    def skip(self, count):
        self.documents = self.documents[count:]
        return self

    def limit(self, count):
        self.documents = self.documents[:count]
        return self

    def __iter__(self):
        return iter(self.documents)


class FakeCollection:
    def __init__(self, documents=None):
        self.documents = deepcopy(documents or [])
        self.indexes = []
        self.aggregate_result = []
        self.aggregate_calls = []
        self.lock = threading.Lock()

    def create_index(self, keys, **options):
        self.indexes.append((keys, options))

    def find_one(self, query, projection=None):
        with self.lock:
            for document in self.documents:
                if _matches(document, query):
                    return self._project(deepcopy(document), projection)
        return None

    def find(self, query, projection=None):
        with self.lock:
            matches = [
                self._project(deepcopy(document), projection)
                for document in self.documents
                if _matches(document, query)
            ]
        return FakeCursor(matches)

    @staticmethod
    def _project(document, projection):
        if not projection:
            return document
        included = {key for key, value in projection.items() if value and key != "_id"}
        if included:
            result = {key: value for key, value in document.items() if key in included}
            if projection.get("_id", 1) and "_id" in document:
                result["_id"] = document["_id"]
            return result
        return {key: value for key, value in document.items() if not projection.get(key) == 0}

    def count_documents(self, query):
        return sum(1 for document in self.documents if _matches(document, query))

    def update_one(self, query, update, upsert=False, **_kwargs):
        with self.lock:
            for document in self.documents:
                if not _matches(document, query):
                    continue
                document.update(deepcopy(update.get("$set", {})))
                if "$setOnInsert" in update:
                    document.update(deepcopy(update["$setOnInsert"]))
                for key, value in update.get("$push", {}).items():
                    document.setdefault(key, []).append(deepcopy(value))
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

    def insert_one(self, document):
        stored = deepcopy(document)
        stored["_id"] = ObjectId()
        self.documents.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])

    def aggregate(self, pipeline):
        self.aggregate_calls.append(deepcopy(pipeline))
        return deepcopy(self.aggregate_result)


async def asgi_request(method, path, body=None):
    parsed = urlsplit(path)
    body_bytes = b"" if body is None else json.dumps(body).encode("utf-8")
    headers = [(b"content-type", b"application/json")] if body is not None else []
    messages = []
    request_sent = False

    async def receive():
        nonlocal request_sent
        if not request_sent:
            request_sent = True
            return {"type": "http.request", "body": body_bytes, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message):
        messages.append(message)

    scope = {
        "type": "http",
        "asgi": {"version": "3.0", "spec_version": "2.3"},
        "http_version": "1.1",
        "method": method,
        "scheme": "http",
        "path": parsed.path,
        "raw_path": parsed.path.encode("ascii"),
        "query_string": parsed.query.encode("ascii"),
        "headers": headers,
        "client": ("testclient", 12345),
        "server": ("testserver", 80),
        "root_path": "",
    }
    await app(scope, receive, send)
    start = next(message for message in messages if message["type"] == "http.response.start")
    response_body = b"".join(
        message.get("body", b"")
        for message in messages
        if message["type"] == "http.response.body"
    )
    return start["status"], json.loads(response_body) if response_body else None


def request(method, path, body=None):
    return asyncio.run(asgi_request(method, path, body))


class AdminComplaintAPITests(unittest.TestCase):
    def setUp(self):
        self.original_complaints = complaint_service.complaints_collection
        self.original_departments = complaint_service.departments_collection
        self.original_officers = complaint_service.officers_collection
        self.original_regions = complaint_service.regions_collection
        self.original_indexes_ready = complaint_service._indexes_ready
        self.original_notifications = admin_portal_service.notifications_collection
        self.original_notification_indexes = admin_portal_service._notification_indexes_ready
        self.original_users = complaint_email_notification_service.users_collection
        self.original_assignment_collections = {
            name: getattr(complaint_assignment_service, name)
            for name in (
                "complaints_collection",
                "departments_collection",
                "regions_collection",
                "officers_collection",
            )
        }
        now = datetime.now(timezone.utc)
        self.complaint_id = "CMP-TEST-1001"
        self.complaints = FakeCollection(
            [
                {
                    "_id": ObjectId(),
                    "complaint_id": self.complaint_id,
                    "citizen_id": "citizen-1",
                    "citizen_name": "Citizen One",
                    "citizen_email": "citizen@example.test",
                    "category": "Pothole",
                    "description": "Road surface damaged",
                    "location": "North Road",
                    "latitude": 19.1,
                    "longitude": 72.8,
                    "region_id": "REG1001",
                    "status": "Pending",
                    "priority": "High",
                    "created_at": now,
                    "assignment_history": [],
                    "status_history": [],
                    "password_hash": "must-not-be-returned",
                    "setup_code_hash": "must-not-be-returned",
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1002",
                    "category": "Garbage",
                    "location": "South Road",
                    "status": "Resolved",
                    "priority": "Low",
                    "created_at": now - timedelta(days=1),
                    "assignment_history": [],
                    "status_history": [],
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1003",
                    "category": "Pothole",
                    "location": "West Road",
                    "status": "In Progress",
                    "priority": "Medium",
                    "created_at": now - timedelta(days=2),
                    "assignment_history": [],
                    "status_history": [],
                    "assigned_officer_id": "OFF1002",
                    "assigned_department_id": "DEP1003",
                },
            ]
        )
        self.departments = FakeCollection(
            [
                {"department_id": "DEP1001", "department_name": "Sanitation", "status": "active"},
                {"department_id": "DEP1002", "department_name": "Electricity", "status": "active"},
                {"department_id": "DEP1003", "department_name": "Public Works Department (PWD)", "status": "active"},
                {"department_id": "DEP1004", "department_name": "Water Supply Department", "status": "active"},
                {"department_id": "DEP9999", "department_name": "Inactive Department", "status": "inactive"},
            ]
        )
        self.officers = FakeCollection(
            [
                {
                    "_id": ObjectId(),
                    "officer_id": "OFF1001",
                    "name": "Officer One",
                    "department_id": "DEP1003",
                    "region_id": "REG1001",
                    "is_active": True,
                    "status": "active",
                },
                {
                    "_id": ObjectId(),
                    "officer_id": "OFF1002",
                    "name": "Officer Two",
                    "department_id": "DEP1003",
                    "region_id": "REG1001",
                    "is_active": True,
                    "status": "active",
                },
                {
                    "_id": ObjectId(),
                    "officer_id": "OFF1003",
                    "name": "Inactive Officer",
                    "department_id": "DEP1003",
                    "region_id": "REG1001",
                    "is_active": False,
                    "status": "active",
                },
                {
                    "_id": ObjectId(),
                    "officer_id": "OFF1004",
                    "name": "Officer Pending Setup",
                    "department_id": "DEP1003",
                    "region_id": "REG1001",
                    "is_active": True,
                    "status": "pending_setup",
                },
            ]
        )
        self.original_complaints_documents = self.complaints.documents
        complaint_service.complaints_collection = self.complaints
        complaint_service.departments_collection = self.departments
        complaint_service.officers_collection = self.officers
        complaint_service.regions_collection = FakeCollection(
            [
                {
                    "region_id": "REG1001",
                    "region_name": "Vidyagiri",
                    "status": "active",
                    "boundary_geojson": {
                        "type": "Polygon",
                        "coordinates": [
                            [
                                [72.7, 19.0],
                                [72.9, 19.0],
                                [72.9, 19.2],
                                [72.7, 19.2],
                                [72.7, 19.0],
                            ]
                        ],
                    },
                },
                {
                    "region_id": "REG1002",
                    "region_name": "South Region",
                    "status": "active",
                    "boundary_geojson": {
                        "type": "Polygon",
                        "coordinates": [
                            [
                                [75.0, 16.0],
                                [75.2, 16.0],
                                [75.2, 16.2],
                                [75.0, 16.2],
                                [75.0, 16.0],
                            ]
                        ],
                    },
                },
            ]
        )
        complaint_service._indexes_ready = False
        complaint_email_notification_service.users_collection = FakeCollection(
            [
                {
                    "_id": "citizen-1",
                    "role": "citizen",
                    "email": "registered-citizen@example.test",
                    "preferences": {"email_notifications": True},
                }
            ]
        )
        self.resolution_email_patcher = patch(
            "app.services.complaint_email_notification_service.send_complaint_resolved_email"
        )
        self.resolution_email_sender = self.resolution_email_patcher.start()
        complaint_assignment_service.complaints_collection = self.complaints
        complaint_assignment_service.departments_collection = self.departments
        complaint_assignment_service.regions_collection = FakeCollection()
        complaint_assignment_service.officers_collection = FakeCollection()
        admin_portal_service.notifications_collection = FakeCollection()
        admin_portal_service._notification_indexes_ready = False
        self.admin = {"id": "admin-1", "email": "admin@example.test", "role": "admin"}
        app.dependency_overrides[get_current_admin] = lambda: self.admin

    def tearDown(self):
        complaint_service.complaints_collection = self.original_complaints
        complaint_service.departments_collection = self.original_departments
        complaint_service.officers_collection = self.original_officers
        complaint_service.regions_collection = self.original_regions
        complaint_service._indexes_ready = self.original_indexes_ready
        for name, collection in self.original_assignment_collections.items():
            setattr(complaint_assignment_service, name, collection)
        admin_portal_service.notifications_collection = self.original_notifications
        admin_portal_service._notification_indexes_ready = self.original_notification_indexes
        complaint_email_notification_service.users_collection = self.original_users
        self.resolution_email_patcher.stop()
        app.dependency_overrides.clear()

    def test_dashboard_summary_uses_complaint_aggregation_and_status_counts(self):
        self.complaints.aggregate_result = [
            {
                "statuses": [
                    {"_id": "pending", "count": 2},
                    {"_id": "in progress", "count": 1},
                    {"_id": "resolved", "count": 1},
                ],
                "categories": [{"_id": "Pothole", "count": 2}],
                "departments": [{"_id": "DEP1003", "count": 2}],
                "regions": [{"_id": "REG1001", "count": 1}],
                "assignments": [{"_id": "assigned", "count": 1}, {"_id": "unassigned", "count": 3}],
                "recent": [self.complaints.documents[0]],
            }
        ]
        status_code, result = request("GET", "/admin/dashboard/summary")
        self.assertEqual(status_code, 200)
        self.assertEqual(result["total"], 4)
        self.assertEqual(result["statuses"]["pending"], 2)
        self.assertEqual(result["statuses"]["in_progress"], 1)
        self.assertEqual(result["statuses"]["resolved"], 1)
        self.assertEqual(
            result["departments"][0]["department"],
            "Public Works Department (PWD)",
        )
        self.assertIn("$facet", self.complaints.aggregate_calls[0][0])
        id_index = next(
            options
            for keys, options in self.complaints.indexes
            if keys == [("complaint_id", 1)]
        )
        self.assertTrue(id_index["unique"])
        self.assertEqual(
            id_index["partialFilterExpression"],
            {"complaint_id": {"$type": "string", "$gt": ""}},
        )

    def test_dashboard_summary_handles_zero_complaints(self):
        self.complaints.aggregate_result = [{}]
        status_code, result = request("GET", "/admin/dashboard/summary")
        self.assertEqual(status_code, 200)
        self.assertEqual(result["total"], 0)
        self.assertEqual(
            result["statuses"],
            {"pending": 0, "in_progress": 0, "resolved": 0, "other": 0},
        )

    def test_admin_uses_complaint_code_for_dashboard_list_and_details(self):
        document = {
            "_id": ObjectId(),
            "complaint_code": "CI000123",
            "category": "Pothole",
            "location": "North Road",
            "status": "Pending",
            "priority": "Medium",
            "created_at": datetime.now(timezone.utc),
        }
        self.complaints.documents.append(document)

        status_code, listing = request(
            "GET", "/admin/complaints?page=1&page_size=10&search=CI000123"
        )
        self.assertEqual(status_code, 200)
        self.assertEqual(listing["items"][0]["id"], "CI000123")
        self.assertEqual(listing["items"][0]["complaint_id"], "CI000123")
        self.assertEqual(listing["items"][0]["complaint_code"], "CI000123")
        self.assertNotEqual(listing["items"][0]["id"], str(document["_id"]))

        status_code, details = request("GET", "/admin/complaints/CI000123")
        self.assertEqual(status_code, 200)
        self.assertEqual(details["id"], "CI000123")
        self.assertEqual(details["location"], "North Road")

        self.complaints.aggregate_result = [{"recent": [document]}]
        status_code, summary = request("GET", "/admin/dashboard/summary")
        self.assertEqual(status_code, 200)
        self.assertEqual(summary["recent"][0]["id"], "CI000123")

    def test_complaint_listing_filters_and_paginates(self):
        status_code, result = request(
            "GET",
            "/admin/complaints?page=1&page_size=1&status=Pending&search=North",
        )
        self.assertEqual(status_code, 200)
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["page"], 1)
        self.assertEqual(len(result["items"]), 1)
        self.assertEqual(result["items"][0]["complaint_id"], self.complaint_id)

    def test_complaint_category_filters_include_canonical_legacy_categories(self):
        now = datetime.now(timezone.utc)
        self.complaints.documents.extend(
            [
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1004",
                    "category": "pothole",
                    "created_at": now,
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1005",
                    "category": "Road Damage",
                    "created_at": now,
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1006",
                    "category": "Garbage Collection",
                    "created_at": now,
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1007",
                    "category": "Sanitation",
                    "created_at": now,
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1008",
                    "category": "Other Issues",
                    "created_at": now,
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1009",
                    "category": "Unrecognized legacy category",
                    "created_at": now,
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1010",
                    "category": "Street Light",
                    "created_at": now,
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1011",
                    "category": "Power outage",
                    "created_at": now,
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1012",
                    "category": "Drainage-related sanitation issue",
                    "created_at": now,
                },
                {
                    "_id": ObjectId(),
                    "complaint_id": "CMP-TEST-1013",
                    "category": "Damaged roads",
                    "created_at": now,
                },
            ]
        )

        expected_ids = {
            "PWD (Road Maintenance)": {
                self.complaint_id,
                "CMP-TEST-1003",
                "CMP-TEST-1004",
                "CMP-TEST-1005",
                "CMP-TEST-1013",
            },
            "Sanitation": {
                "CMP-TEST-1002",
                "CMP-TEST-1006",
                "CMP-TEST-1007",
                "CMP-TEST-1012",
            },
            "Electricity": {"CMP-TEST-1010", "CMP-TEST-1011"},
            "Uncategorized": {"CMP-TEST-1008", "CMP-TEST-1009"},
        }
        for category, expected in expected_ids.items():
            with self.subTest(category=category):
                status_code, result = request(
                    "GET",
                    f"/admin/complaints?category={quote(category)}&page_size=100",
                )
                self.assertEqual(status_code, 200)
                self.assertEqual(
                    {item["complaint_id"] for item in result["items"]},
                    expected,
                )

    def test_complaint_listing_can_filter_by_region_id(self):
        self.complaints.documents.append(
            {
                "_id": ObjectId(),
                "complaint_code": "CI000456",
                "category": "Garbage",
                "location": "South Road",
                "latitude": 16.1,
                "longitude": 75.1,
                "region_id": "REG1002",
                "status": "Pending",
                "priority": "Medium",
                "created_at": datetime.now(timezone.utc),
            }
        )

        status_code, result = request(
            "GET", "/admin/complaints?region_id=REG1002&page=1&page_size=10"
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(result["total"], 1)
        self.assertEqual(result["items"][0]["region_id"], "REG1002")

    def test_admin_directory_resolves_same_address_using_each_complaints_coordinates(self):
        same_address = "Navanagara, Gaddanakeri Tanda, Bagalkote"
        self.complaints.documents.extend(
            [
                {
                    "_id": ObjectId(),
                    "complaint_code": "CI000701",
                    "category": "Garbage",
                    "location": {
                        "address": same_address,
                        "latitude": 19.1,
                        "longitude": 72.8,
                    },
                    "status": "Pending",
                    "priority": "Medium",
                    "created_at": datetime.now(timezone.utc),
                },
                {
                    "_id": ObjectId(),
                    "complaint_code": "CI000702",
                    "category": "Garbage",
                    "location": {
                        "address": same_address,
                        "latitude": 16.1,
                        "longitude": 75.1,
                    },
                    "status": "Pending",
                    "priority": "Medium",
                    "created_at": datetime.now(timezone.utc),
                },
            ]
        )

        status_code, listing = request(
            "GET", "/admin/complaints?page=1&page_size=10"
        )

        self.assertEqual(status_code, 200)
        resolved = {item["id"]: item for item in listing["items"]}
        self.assertEqual(resolved["CI000701"]["region_name"], "Vidyagiri")
        self.assertEqual(resolved["CI000702"]["region_name"], "South Region")
        self.assertEqual(resolved["CI000701"]["location"], same_address)
        self.assertEqual(resolved["CI000702"]["location"], same_address)

        status_code, filtered = request(
            "GET",
            "/admin/complaints?region_id=REG1001&page=1&page_size=10",
        )
        self.assertEqual(status_code, 200)
        self.assertIn(
            "CI000701",
            {item["id"] for item in filtered["items"]},
        )

    def test_admin_directory_does_not_display_stored_region_without_coordinates(self):
        document = {
            "_id": ObjectId(),
            "complaint_code": "CI000703",
            "category": "Garbage",
            "location": "No coordinates",
            "region_id": "REG1001",
            "region_name": "Vidyagiri",
            "status": "Pending",
            "priority": "Medium",
            "created_at": datetime.now(timezone.utc),
        }

        serialized = complaint_service.serialize_admin_complaint(
            document,
            regions=list(
                complaint_service.regions_collection.find({"status": "active"})
            ),
        )

        self.assertIsNone(serialized["region_id"])
        self.assertIsNone(serialized["region_name"])

    def test_view_details_excludes_authentication_fields(self):
        status_code, result = request("GET", f"/admin/complaints/{self.complaint_id}")
        self.assertEqual(status_code, 200)
        self.assertEqual(result["citizen_name"], "Citizen One")
        self.assertEqual(result["latitude"], 19.1)
        self.assertNotIn("password_hash", result)
        self.assertNotIn("setup_code_hash", result)

    def test_category_resolves_department_name_in_admin_details_and_directory(self):
        detail_status, detail = request(
            "GET",
            f"/admin/complaints/{self.complaint_id}",
        )
        directory_status, directory = request("GET", "/admin/complaints")
        listed = next(
            item for item in directory["items"] if item["id"] == self.complaint_id
        )

        self.assertEqual(detail_status, 200)
        self.assertEqual(detail["department_id"], "DEP1003")
        self.assertEqual(detail["department_name"], "Public Works Department (PWD)")
        self.assertEqual(directory_status, 200)
        self.assertEqual(listed["department_name"], "Public Works Department (PWD)")
        self.assertEqual(listed["assigned_department"], "Public Works Department (PWD)")

    def test_admin_serialization_reads_nested_coordinates_and_department_name(self):
        complaint = complaint_service.serialize_admin_complaint(
            {
                "complaint_id": "CMP-NESTED-1",
                "category": "Water Leakage",
                "location": {
                    "address": "Central Road",
                    "latitude": 16.25,
                    "longitude": 75.72,
                },
                "department_id": "DEP1004",
            }
        )
        self.assertEqual(complaint["latitude"], 16.25)
        self.assertEqual(complaint["longitude"], 75.72)
        self.assertEqual(complaint["department_name"], "Water Supply Department")
        self.assertEqual(complaint["assigned_department"], "Water Supply Department")

    def test_missing_complaint_returns_not_found_and_invalid_id_returns_bad_request(self):
        self.assertEqual(request("GET", "/admin/complaints/CMP-MISSING")[0], 404)
        self.assertEqual(request("GET", "/admin/complaints/INVALID_ID")[0], 400)

    def test_assignment_and_reassignment_are_persisted_with_history(self):
        first_status, first = request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1003", "officer_id": "OFF1001"},
        )
        self.assertEqual(first_status, 200)
        self.assertEqual(first["assigned_officer_id"], "OFF1001")
        self.assertEqual(first["assignment_status"], "assigned")
        self.assertEqual(first["region_id"], "REG1001")
        self.assertEqual(first["region_name"], "Vidyagiri")
        self.assertEqual(len(first["assignment_history"]), 1)

        second_status, second = request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1003", "officer_id": "OFF1002"},
        )
        self.assertEqual(second_status, 200)
        self.assertEqual(second["assigned_officer_id"], "OFF1002")
        self.assertEqual(len(second["assignment_history"]), 2)
        self.assertEqual(
            second["assignment_history"][-1]["previous_assignment"]["officer_id"],
            "OFF1001",
        )
        history_status, history = request(
            "GET",
            f"/admin/complaints/{self.complaint_id}/history",
        )
        self.assertEqual(history_status, 200)
        self.assertEqual(len(history["assignment_history"]), 2)

    def test_assignment_by_duplicate_id_assigns_the_canonical_report_and_group(self):
        canonical = next(
            document
            for document in self.complaints.documents
            if document.get("complaint_id") == self.complaint_id
        )
        canonical["support_count"] = 5
        duplicate_id = ObjectId()
        self.complaints.documents.append(
            {
                "_id": duplicate_id,
                "complaint_id": "CMP-TEST-DUPLICATE",
                "duplicate_of": canonical["_id"],
                "category": canonical["category"],
                "description": "Another report of the same pothole.",
                "location": canonical["location"],
                "latitude": canonical["latitude"],
                "longitude": canonical["longitude"],
                "status": "Pending",
                "priority": "Medium",
                "assignment_history": [],
                "status_history": [],
            }
        )

        class FakeSession:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def start_transaction(self):
                return self

        fake_database = SimpleNamespace(
            client=SimpleNamespace(start_session=FakeSession)
        )
        with patch.object(complaint_service, "database", fake_database):
            status_code, assigned = request(
                "POST",
                "/admin/complaints/CMP-TEST-DUPLICATE/assignment",
                {"department_id": "DEP1003", "officer_id": "OFF1001"},
            )

        duplicate = next(
            document
            for document in self.complaints.documents
            if document["_id"] == duplicate_id
        )
        self.assertEqual(status_code, 200)
        self.assertEqual(assigned["id"], self.complaint_id)
        self.assertEqual(assigned["report_count"], 2)
        self.assertEqual(assigned["support_count"], 5)
        self.assertEqual(canonical["assigned_officer_id"], "OFF1001")
        self.assertEqual(duplicate["assigned_officer_id"], "OFF1001")
        self.assertEqual(len(canonical["assignment_history"]), 1)
        self.assertEqual(len(duplicate["assignment_history"]), 1)

    def test_invalid_assignments_reject_inactive_department_and_officer(self):
        inactive_department = request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP9999", "officer_id": "OFF1001"},
        )
        inactive_officer = request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1003", "officer_id": "OFF1003"},
        )
        wrong_department = request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1003", "officer_id": "OFF-MISSING"},
        )
        self.assertEqual(inactive_department[0], 400)
        self.assertEqual(inactive_officer[0], 400)
        self.assertEqual(wrong_department[0], 400)
        category_department_mismatch = request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1001", "officer_id": "OFF1001"},
        )
        self.assertEqual(category_department_mismatch[0], 400)
        self.assertIn("does not match the complaint category", category_department_mismatch[1]["detail"])

    def test_manual_assignment_rejects_pending_setup_and_wrong_region_officers(self):
        pending_setup = request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1003", "officer_id": "OFF1004"},
        )
        self.officers.documents.append(
            {
                "officer_id": "OFF1005",
                "name": "Officer Other Region",
                "department_id": "DEP1003",
                "region_id": "REG1002",
                "is_active": True,
                "status": "active",
            }
        )
        wrong_region = request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1003", "officer_id": "OFF1005"},
        )

        self.assertEqual(pending_setup[0], 400)
        self.assertIn("completed account setup", pending_setup[1]["detail"])
        self.assertEqual(wrong_region[0], 400)
        self.assertIn("region must match", wrong_region[1]["detail"])

    def test_manual_assignment_uses_coordinate_resolved_region_not_stale_id(self):
        complaint = next(
            document
            for document in self.complaints.documents
            if document.get("complaint_id") == self.complaint_id
        )
        complaint["region_id"] = "REG1002"
        complaint["region_name"] = "South Region"

        status_code, assigned = request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1003", "officer_id": "OFF1001"},
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(assigned["region_id"], "REG1001")
        self.assertEqual(assigned["region_name"], "Vidyagiri")
        self.assertEqual(assigned["assigned_officer_id"], "OFF1001")

    def test_status_changes_require_assignment_and_save_status_history(self):
        status_code, error = request(
            "PATCH",
            f"/admin/complaints/{self.complaint_id}/status",
            {"status": "In Progress"},
        )
        self.assertEqual(status_code, 400)
        self.assertIn("Assign an officer", error["detail"])

        request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1003", "officer_id": "OFF1001"},
        )
        status_code, updated = request(
            "PATCH",
            f"/admin/complaints/{self.complaint_id}/status",
            {"status": "In Progress"},
        )
        self.assertEqual(status_code, 200)
        self.assertEqual(updated["status"], "In Progress")
        self.assertEqual(updated["status_history"][-1]["changed_by_role"], "admin")
        resolved_status = request(
            "PATCH",
            f"/admin/complaints/{self.complaint_id}/status",
            {"status": "Resolved"},
        )
        self.assertEqual(resolved_status[0], 200)
        self.resolution_email_sender.assert_called_once()
        email_args = self.resolution_email_sender.call_args.kwargs
        self.assertEqual(
            email_args["receiver_email"],
            "registered-citizen@example.test",
        )
        self.assertEqual(email_args["complaint_id"], self.complaint_id)
        resolution_event = resolved_status[1]["status_history"][-1]
        self.assertEqual(
            email_args["resolved_at"].strftime("%d-%m-%Y"),
            datetime.fromisoformat(resolution_event["changed_at"]).strftime("%d-%m-%Y"),
        )
        repeated_resolution = request(
            "PATCH",
            f"/admin/complaints/{self.complaint_id}/status",
            {"status": "Resolved"},
        )
        self.assertEqual(repeated_resolution[0], 400)
        self.resolution_email_sender.assert_called_once()
        invalid_transition = request(
            "PATCH",
            f"/admin/complaints/{self.complaint_id}/status",
            {"status": "In Progress"},
        )
        self.assertEqual(invalid_transition[0], 400)

    def test_disabled_email_preference_suppresses_resolution_email(self):
        complaint_email_notification_service.users_collection.documents[0][
            "preferences"
        ]["email_notifications"] = False
        request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1003", "officer_id": "OFF1001"},
        )
        request(
            "PATCH",
            f"/admin/complaints/{self.complaint_id}/status",
            {"status": "In Progress"},
        )

        status_code, updated = request(
            "PATCH",
            f"/admin/complaints/{self.complaint_id}/status",
            {"status": "Resolved"},
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(updated["status"], "Resolved")
        self.resolution_email_sender.assert_not_called()

    def test_pending_to_resolved_sends_one_email(self):
        status_code, updated = request(
            "PATCH",
            f"/admin/complaints/{self.complaint_id}/status",
            {"status": "Resolved"},
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(updated["status"], "Resolved")
        self.resolution_email_sender.assert_called_once()
        self.assertEqual(
            self.resolution_email_sender.call_args.kwargs["complaint_id"],
            self.complaint_id,
        )

    def test_email_delivery_failure_does_not_roll_back_resolution(self):
        self.resolution_email_sender.side_effect = RuntimeError("SMTP unavailable")
        request(
            "POST",
            f"/admin/complaints/{self.complaint_id}/assignment",
            {"department_id": "DEP1003", "officer_id": "OFF1001"},
        )
        request(
            "PATCH",
            f"/admin/complaints/{self.complaint_id}/status",
            {"status": "In Progress"},
        )

        status_code, updated = request(
            "PATCH",
            f"/admin/complaints/{self.complaint_id}/status",
            {"status": "Resolved"},
        )

        self.assertEqual(status_code, 200)
        self.assertEqual(updated["status"], "Resolved")
        self.assertEqual(
            next(
                complaint
                for complaint in self.complaints.documents
                if complaint.get("complaint_id") == self.complaint_id
            )["status"],
            "Resolved",
        )

    def test_resolution_email_has_required_subject_and_body(self):
        with patch.object(email_service, "_send_email") as send_email:
            email_service.send_complaint_resolved_email(
                "citizen@example.test",
                self.complaint_id,
                datetime(2026, 12, 11, tzinfo=timezone.utc),
            )
        send_email.assert_called_once()
        self.assertEqual(
            send_email.call_args.args[1],
            "Your CitySathi Complaint Has Been Resolved",
        )
        self.assertIn(str(self.complaint_id), send_email.call_args.args[2])


    def test_hotspots_use_grouped_coordinates_and_ignore_missing_coordinates(self):
        self.complaints.aggregate_result = [
            {
                "_id": {"lat_cell": 1910, "lng_cell": 7280},
                "count": 2,
                "latitude_total": 38.2,
                "longitude_total": 145.6,
                "complaints": [
                    {
                        "id": "CMP-A",
                        "category": "Pothole",
                        "location": "North Road",
                        "status": "Pending",
                        "priority": "High",
                        "latitude": 19.1,
                        "longitude": 72.8,
                    },
                    {
                        "id": "CMP-B",
                        "category": "Pothole",
                        "location": "North Road",
                        "status": "In Progress",
                        "priority": "Medium",
                        "latitude": 19.101,
                        "longitude": 72.801,
                    },
                ],
            }
        ]
        status_code, hotspots = request("GET", "/admin/complaints/hotspots")
        self.assertEqual(status_code, 200)
        self.assertEqual(len(hotspots), 1)
        self.assertEqual(hotspots[0]["count"], 2)
        self.assertEqual(hotspots[0]["complaint_ids"], ["CMP-A", "CMP-B"])
        self.assertEqual(hotspots[0]["complaints"][0]["id"], "CMP-A")
        self.assertEqual(hotspots[0]["complaints"][0]["priority"], "High")
        self.assertEqual(hotspots[0]["complaints"][0]["latitude"], 19.1)
        pipeline = self.complaints.aggregate_calls[0]
        self.assertIn("$convert", pipeline[1]["$addFields"]["__lat"])
        self.assertIn("$location.latitude", str(pipeline[1]["$addFields"]["__lat"]))
        self.assertIn("$gte", pipeline[2]["$match"]["$expr"]["$and"][2])
        project = next(stage["$project"] for stage in pipeline if "$project" in stage)
        self.assertIn("$complaint_code", str(project["complaint_id"]))
        self.assertNotIn("$toString", str(project["complaint_id"]))

    def test_hotspots_return_empty_when_no_valid_coordinate_groups_exist(self):
        status_code, hotspots = request("GET", "/admin/complaints/hotspots")
        self.assertEqual(status_code, 200)
        self.assertEqual(hotspots, [])

    def test_hotspots_return_single_and_separate_location_markers(self):
        first_group = {
            "_id": {"lat_cell": 1618, "lng_cell": 7569},
            "count": 1,
            "latitude_total": 16.18,
            "longitude_total": 75.69,
            "complaints": [
                {
                    "id": "CMP-SINGLE",
                    "category": "Garbage",
                    "location": "Bagalkot",
                    "status": "Pending",
                    "priority": "Medium",
                    "latitude": 16.18,
                    "longitude": 75.69,
                }
            ],
        }
        self.complaints.aggregate_result = [first_group]
        status_code, hotspots = request("GET", "/admin/complaints/hotspots")
        self.assertEqual(status_code, 200)
        self.assertEqual(len(hotspots[0]["complaints"]), 1)
        self.assertEqual(hotspots[0]["complaints"][0]["id"], "CMP-SINGLE")

        self.complaints.aggregate_result = [
            first_group,
            {
                "_id": {"lat_cell": 1619, "lng_cell": 7570},
                "count": 1,
                "latitude_total": 16.19,
                "longitude_total": 75.70,
                "complaints": [
                    {
                        "id": "CMP-OTHER",
                        "category": "Pothole",
                        "location": "Other Road",
                        "status": "In Progress",
                        "priority": "High",
                        "latitude": 16.19,
                        "longitude": 75.70,
                    }
                ],
            },
        ]
        status_code, hotspots = request("GET", "/admin/complaints/hotspots")
        self.assertEqual(status_code, 200)
        self.assertEqual(len(hotspots), 2)
        self.assertEqual(
            {item["complaints"][0]["id"] for item in hotspots},
            {"CMP-SINGLE", "CMP-OTHER"},
        )

    def test_admin_endpoints_require_administrator_authentication(self):
        app.dependency_overrides.pop(get_current_admin, None)
        status_code, _ = request("GET", "/admin/complaints")
        self.assertEqual(status_code, 401)

    def test_citizen_submission_persists_complaint_and_inline_image(self):
        app.dependency_overrides[get_current_citizen] = lambda: {
            "id": "citizen-2",
            "name": "Citizen Two",
            "email": "citizen2@example.test",
        }
        source = io.BytesIO()
        Image.new("RGB", (100, 80), "blue").save(source, format="JPEG")
        image = base64.b64encode(source.getvalue()).decode("ascii")
        with (
            patch.object(
                citizen_complaint_routes,
                "verify_civic_image",
                return_value="civic",
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_ai_generated_image",
                return_value={
                    "success": True,
                    "ai_generated_score": 0.15,
                    "classification": "likely_real",
                },
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_issue",
                return_value={
                    "success": True,
                    "category": "streetlight",
                    "category_label": "Broken/Damaged Streetlight",
                    "detected_issue": "Broken/Damaged Streetlight",
                    "confidence": 0.91,
                    "annotated_image": b"annotated",
                },
            ),
        ):
            status_code, response = request(
                "POST",
                "/api/complaints",
                {
                    "category": "Broken/Damaged Streetlight",
                    "location": "Central Avenue",
                    "description": "Light is out",
                    "latitude": 19.2,
                    "longitude": 72.9,
                    "image_data": f"data:image/jpeg;base64,{image}",
                },
            )
        self.assertEqual(status_code, 201)
        self.assertEqual(response["priority"], "Medium")
        self.assertEqual(response["status"], "Pending")
        self.assertEqual(response["department_id"], "DEP1002")
        self.assertEqual(response["department_name"], "Electricity")
        self.assertEqual(response["assignment_status"], "pending_region_verification")
        self.assertIn("valid active region polygons", response["assignment_reason"])
        self.assertTrue(response["image_data_uri"].startswith("data:image/jpeg;base64,"))
        stored = next(
            document
            for document in self.complaints.documents
            if document.get("complaint_id") == response["complaint_id"]
        )
        self.assertEqual(stored["citizen_id"], "citizen-2")
        self.assertEqual(stored["latitude"], 19.2)
        self.assertEqual(stored["longitude"], 72.9)
        self.assertEqual(stored["department_id"], "DEP1002")
        self.assertEqual(stored["assigned_department_name"], "Electricity")
        self.assertIsNone(stored["assigned_officer_id"])
        self.assertIn("photo", stored)
        self.assertNotIn("password_hash", response)

    def test_citizen_pothole_submission_routes_using_valid_region_polygon(self):
        app.dependency_overrides[get_current_citizen] = lambda: {
            "id": "citizen-3",
            "name": "Citizen Three",
            "email": "citizen3@example.test",
        }
        complaint_assignment_service.regions_collection = FakeCollection(
            [
                {
                    "region_id": "REG1003",
                    "region_name": "Navanagar",
                    "status": "active",
                    "boundary_geojson": {
                        "type": "Polygon",
                        "coordinates": [
                            [
                                [75.63, 16.145],
                                [75.66, 16.145],
                                [75.66, 16.165],
                                [75.63, 16.165],
                                [75.63, 16.145],
                            ]
                        ],
                    },
                }
            ]
        )
        complaint_assignment_service.officers_collection = FakeCollection(
            [
                {
                    "_id": ObjectId(),
                    "officer_id": "OFF-NAV-PWD",
                    "name": "Navanagar PWD Officer",
                    "department_id": "DEP1003",
                    "region_id": "REG1003",
                    "status": "active",
                    "is_active": True,
                    "activated": True,
                    "password_hash": "profile-hash",
                }
            ]
        )

        source = io.BytesIO()
        Image.new("RGB", (100, 80), "blue").save(source, format="JPEG")
        image_data = (
            "data:image/jpeg;base64,"
            + base64.b64encode(source.getvalue()).decode("ascii")
        )

        with (
            patch.object(
                citizen_complaint_routes,
                "verify_civic_image",
                return_value="civic",
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_ai_generated_image",
                return_value={
                    "success": True,
                    "ai_generated_score": 0.15,
                    "classification": "likely_real",
                },
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_issue",
                return_value={
                    "success": True,
                    "category": "pothole",
                    "category_label": "Pothole",
                    "detected_issue": "Pothole",
                    "confidence": 0.91,
                    "annotated_image": b"annotated",
                },
            ),
        ):
            status_code, response = request(
                "POST",
                "/api/complaints",
                {
                    "category": "Pothole",
                    "location": "Navanagar road",
                    "description": "A pothole needs repair.",
                    "latitude": 16.155,
                    "longitude": 75.65,
                    "image_data": image_data,
                },
            )

        self.assertEqual(status_code, 201)
        self.assertEqual(response["department_id"], "DEP1003")
        self.assertEqual(response["department_name"], "Public Works Department (PWD)")
        self.assertEqual(response["region_id"], "REG1003")
        self.assertEqual(response["assigned_officer_id"], "OFF-NAV-PWD")
        self.assertEqual(response["assignment_status"], "assigned")
        self.assertEqual(len(response["assignment_history"]), 1)
        stored = next(
            document
            for document in self.complaints.documents
            if document.get("complaint_id") == response["complaint_id"]
        )
        self.assertEqual(stored["region_id"], "REG1003")
        self.assertEqual(stored["department_id"], "DEP1003")
        self.assertEqual(stored["assignment_history"][0]["officer_id"], "OFF-NAV-PWD")
        status_code, updated = request(
            "PATCH",
            f"/admin/complaints/{response['complaint_id']}/status",
            {"status": "In Progress"},
        )
        self.assertEqual(status_code, 200)
        self.assertEqual(updated["status"], "In Progress")


if __name__ == "__main__":
    unittest.main()
