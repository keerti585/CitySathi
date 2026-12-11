import asyncio
import unittest
from copy import deepcopy
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch

from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pymongo.errors import PyMongoError

from app.routes import complaint_routes
from app.routes.officer_routes import require_officer, router
from app.services.complaint_assignment_service import ASSIGNED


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
                return_value={"_id": officer_object_id},
            ),
            patch(
                "app.routes.officer_routes.users_collection.find_one",
                return_value=None,
            ),
            patch(
                "app.routes.officer_routes.complaints_collection",
                complaint_collection,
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
                    "region": "",
                    "priority": "High",
                    "status": "In Progress",
                    "department": "",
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
                return_value=None,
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

    def test_resolving_assigned_complaint_sends_citizen_email(self):
        officer_id = ObjectId()
        complaint = {
            "_id": ObjectId(),
            "complaint_code": "CI000123",
            "citizen_id": "citizen-1",
            "status": "Pending",
            "assignment_status": ASSIGNED,
            "assigned_officer_mongo_id": officer_id,
            "status_history": [],
        }
        complaints = Mock()

        def update_complaint(_query, update):
            complaint.update(deepcopy(update["$set"]))
            complaint["status_history"].append(
                deepcopy(update["$push"]["status_history"])
            )
            return SimpleNamespace(matched_count=1)

        complaints.update_one.side_effect = update_complaint
        complaints.find_one.return_value = complaint
        sender = Mock()

        with (
            patch.object(complaint_routes, "complaints_collection", complaints),
            patch(
                "app.services.complaint_email_notification_service.users_collection.find_one",
                return_value={
                    "email": "citizen@example.test",
                    "role": "citizen",
                    "preferences": {"email_notifications": True},
                },
            ),
            patch(
                "app.services.complaint_email_notification_service.send_complaint_resolved_email",
                sender,
            ),
        ):
            result = asyncio.run(
                complaint_routes.update_assigned_complaint_status(
                    complaint_id="CI000123",
                    status_value="Resolved",
                    remarks="Repair completed",
                    resolution_photo=None,
                    officer={"_id": officer_id, "officer_id": "OFF1001"},
                )
            )

        self.assertEqual(result["status"], "Resolved")
        sender.assert_called_once()
        self.assertEqual(
            sender.call_args.kwargs["receiver_email"],
            "citizen@example.test",
        )
        self.assertEqual(sender.call_args.kwargs["complaint_id"], "CI000123")
        self.assertIsInstance(sender.call_args.kwargs["resolved_at"], datetime)
        self.assertTrue(
            sender.call_args.kwargs["resolved_at"].tzinfo is timezone.utc
        )


if __name__ == "__main__":
    unittest.main()
