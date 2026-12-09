import unittest
from unittest.mock import Mock, patch

from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pymongo.errors import PyMongoError

from app.routes.officer_routes import require_officer, router


class FakeCursor(list):
    def sort(self, *_args):
        return self


class OfficerComplaintApiTests(unittest.TestCase):
    def setUp(self):
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[require_officer] = lambda: {
            "officer_id": "OFF1001",
        }
        self.client = TestClient(app)

    def test_lists_only_complaints_assigned_to_authenticated_officer(self):
        officer_object_id = ObjectId()
        complaint = {
            "_id": ObjectId(),
            "complaint_code": "CI000123",
            "description": "Uncollected waste",
            "category": "Garbage",
            "department": "Sanitation",
            "region": "Vidyagiri",
            "assignment_status": "assigned",
            "location": {
                "address": "Vidyagiri",
                "latitude": 16.17,
                "longitude": 75.69,
            },
            "status": "In Progress",
            "priority": "High",
            "assigned_officer_id": "OFF1001",
            "created_at": "2025-01-01T00:00:00Z",
        }
        complaint_collection = Mock()
        complaint_collection.find.return_value.sort.return_value = FakeCursor(
            [complaint]
        )

        with (
            patch(
                "app.routes.officer_routes.officers_collection.find_one",
                return_value={
                    "_id": officer_object_id,
                    "department": "Sanitation",
                    "region": "Vidyagiri",
                },
            ),
            patch(
                "app.routes.officer_routes.users_collection.find_one",
                return_value=None,
            ),
            patch(
                "app.routes.officer_routes.complaints_collection",
                complaint_collection,
            ),
            patch(
                "app.routes.officer_routes.resolve_region",
                return_value=("Vidyagiri", True),
            ),
        ):
            response = self.client.get("/officers/complaints")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            response.json()["complaints"],
            [
                {
                    "id": "CI000123",
                    "type": "Garbage",
                    "description": "Uncollected waste",
                    "location": "Vidyagiri",
                    "region": "Vidyagiri",
                    "priority": "High",
                    "status": "In Progress",
                    "department": "Sanitation",
                    "assignedOfficerId": "OFF1001",
                    "assignedOfficer": "",
                    "lat": 16.17,
                    "lng": 75.69,
                    "worker": "",
                    "workerId": "",
                    "workerLat": None,
                    "workerLng": None,
                    "task": "",
                    "date": "2025-01-01T00:00:00Z",
                }
            ],
        )

        query = complaint_collection.find.call_args.args[0]
        assigned_values = {
            value
            for condition in query["$or"]
            for value in condition[next(iter(condition))]["$in"]
        }
        self.assertEqual(assigned_values, {"OFF1001", officer_object_id, str(officer_object_id)})

    def test_database_errors_return_service_unavailable(self):
        with (
            patch(
                "app.routes.officer_routes.officers_collection.find_one",
                return_value={
                    "_id": ObjectId(),
                    "department": "Sanitation",
                    "region": "Vidyagiri",
                },
            ),
            patch(
                "app.routes.officer_routes.users_collection.find_one",
                return_value=None,
            ),
            patch(
                "app.routes.officer_routes.complaints_collection.find",
                side_effect=PyMongoError("database unavailable"),
            ),
        ):
            response = self.client.get("/officers/complaints")

        self.assertEqual(response.status_code, 503)
        self.assertIn("Unable to retrieve assigned complaints", response.json()["detail"])

    def test_complaints_from_another_department_or_region_are_hidden(self):
        officer_object_id = ObjectId()
        assigned = {
            "_id": ObjectId(),
            "complaint_code": "CI000123",
            "category": "Garbage",
            "department": "Sanitation",
            "region": "Vidyagiri",
            "location": {"address": "Vidyagiri"},
            "status": "Pending",
            "assigned_officer_id": "OFF1001",
        }
        wrong_department = {
            **assigned,
            "_id": ObjectId(),
            "complaint_code": "CI000124",
            "category": "Pothole",
            "department": "PWD",
        }
        wrong_region = {
            **assigned,
            "_id": ObjectId(),
            "complaint_code": "CI000125",
            "region": "Navanagar",
        }
        complaint_collection = Mock()
        complaint_collection.find.return_value.sort.return_value = FakeCursor(
            [assigned, wrong_department, wrong_region]
        )

        with (
            patch(
                "app.routes.officer_routes.officers_collection.find_one",
                return_value={
                    "_id": officer_object_id,
                    "department": "Sanitation",
                    "region": "Vidyagiri",
                },
            ),
            patch(
                "app.routes.officer_routes.users_collection.find_one",
                return_value=None,
            ),
            patch(
                "app.routes.officer_routes.complaints_collection",
                complaint_collection,
            ),
            patch(
                "app.routes.officer_routes.resolve_region",
                side_effect=[
                    ("Vidyagiri", True),
                    ("Vidyagiri", True),
                    ("Navanagar", True),
                ],
            ),
        ):
            response = self.client.get("/officers/complaints")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(
            [item["id"] for item in response.json()["complaints"]],
            ["CI000123"],
        )


if __name__ == "__main__":
    unittest.main()
