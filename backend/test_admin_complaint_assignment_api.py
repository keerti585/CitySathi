import os
import unittest
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import Mock, patch

from bson import ObjectId
from fastapi import FastAPI
from fastapi.testclient import TestClient

os.environ.setdefault("JWT_SECRET", "complaint-assignment-test-secret-32")

from app.routes import admin_complaint_routes
from app.routes.admin_auth_routes import get_current_admin


class AdminComplaintAssignmentApiTests(unittest.TestCase):
    def setUp(self):
        self.app = FastAPI()
        self.app.include_router(admin_complaint_routes.router)
        self.app.dependency_overrides[get_current_admin] = lambda: {"id": "admin"}
        self.client = TestClient(self.app)
        self.complaint_id = ObjectId()
        self.complaint = {
            "_id": self.complaint_id,
            "complaint_code": "CI000123",
            "category": "Garbage",
            "department": "PWD",
            "region": "Vidyagiri",
            "location": {"address": "Vidyagiri"},
            "status": "Pending",
        }
        self.officer = {
            "_id": ObjectId(),
            "officer_id": "OFF1001",
            "name": "Sanitation Officer",
            "status": "active",
            "activated": True,
            "department": "Sanitation",
            "region": "Vidyagiri",
        }

    def tearDown(self):
        self.app.dependency_overrides.clear()

    def _assignment_request(self, officer=None, eligible=True):
        updated = deepcopy(self.complaint)
        updated.update(
            {
                "department": "Sanitation",
                "assigned_officer_id": "OFF1001",
                "assignment_status": "assigned",
                "assignment_reason": "",
            }
        )
        complaint_collection = Mock()
        complaint_collection.find_one.side_effect = [
            deepcopy(self.complaint),
            updated,
        ]
        complaint_collection.update_one.return_value = SimpleNamespace(
            matched_count=1
        )
        officer_collection = Mock()
        officer_collection.find_one.return_value = officer or self.officer
        eligible_officers = [officer or self.officer] if eligible else []
        with (
            patch.object(
                admin_complaint_routes,
                "complaints_collection",
                complaint_collection,
            ),
            patch.object(
                admin_complaint_routes,
                "officers_collection",
                officer_collection,
            ),
            patch.object(
                admin_complaint_routes,
                "resolve_region",
                return_value=("Vidyagiri", True),
            ),
            patch.object(
                admin_complaint_routes,
                "eligible_officers",
                return_value=eligible_officers,
            ),
        ):
            response = self.client.patch(
                "/admin/complaints/CI000123/assignment",
                json={"officer_id": "OFF1001"},
            )
        return response, complaint_collection

    def test_assignment_saves_department_region_officer_and_status(self):
        response, collection = self._assignment_request()

        self.assertEqual(response.status_code, 200)
        saved = collection.update_one.call_args.args[1]["$set"]
        self.assertEqual(saved["department"], "Sanitation")
        self.assertEqual(saved["region"], "Vidyagiri")
        self.assertEqual(saved["assigned_officer_id"], "OFF1001")
        self.assertEqual(saved["assignment_status"], "assigned")
        self.assertEqual(response.json()["complaint"]["id"], "CI000123")

    def test_officer_from_another_department_is_rejected(self):
        wrong_department = {**self.officer, "department": "PWD"}
        response, collection = self._assignment_request(officer=wrong_department)

        self.assertEqual(response.status_code, 400)
        self.assertIn("department", response.json()["detail"])
        collection.update_one.assert_not_called()

    def test_officer_from_another_region_is_rejected(self):
        wrong_region = {**self.officer, "region": "Navanagar"}
        response, collection = self._assignment_request(officer=wrong_region)

        self.assertEqual(response.status_code, 400)
        self.assertIn("region", response.json()["detail"])
        collection.update_one.assert_not_called()

    def test_unassigned_complaint_is_returned_with_a_clear_reason(self):
        record = {
            "_id": self.complaint_id,
            "complaint_code": "CI000123",
            "category": "Garbage",
            "location": {"address": "Vidyagiri"},
            "region": "Vidyagiri",
            "status": "Pending",
            "assignment_status": "unassigned",
        }
        complaint_collection = Mock()
        complaint_collection.find.return_value.sort.return_value = [record]
        with (
            patch.object(
                admin_complaint_routes,
                "complaints_collection",
                complaint_collection,
            ),
            patch.object(
                admin_complaint_routes,
                "resolve_region",
                return_value=("Vidyagiri", True),
            ),
            patch.object(
                admin_complaint_routes,
                "complaint_unassigned_reason",
                return_value="No active Sanitation officer is registered in Vidyagiri.",
            ),
        ):
            response = self.client.get("/admin/complaints")

        self.assertEqual(response.status_code, 200)
        complaint = response.json()["complaints"][0]
        self.assertEqual(complaint["department"], "Sanitation")
        self.assertEqual(complaint["assignment_status"], "unassigned")
        self.assertIsNone(complaint["assigned_officer_id"])
        self.assertIn("No active Sanitation officer", complaint["assignment_reason"])


if __name__ == "__main__":
    unittest.main()
