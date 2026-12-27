import asyncio
import io
import os
import unittest
from copy import deepcopy
from contextlib import nullcontext
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

from bson import ObjectId
from fastapi import FastAPI
from fastapi.encoders import jsonable_encoder
from fastapi.testclient import TestClient
import jwt
from PIL import Image
from pymongo.errors import PyMongoError

from app.dependencies import auth_dependencies
from app.routes import complaint_routes
from app.routes import officer_routes
from app.routes.officer_routes import require_officer, router
from app.services.complaint_assignment_service import ASSIGNED
from app.services import officer_service, security


def real_png_bytes() -> bytes:
    source = io.BytesIO()
    Image.new("RGB", (100, 80), "green").save(source, format="PNG")
    return source.getvalue()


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

    def test_civic_issue_summary_uses_canonical_image_and_support_count(self):
        canonical_id = ObjectId()
        issue = {
            "_id": ObjectId(),
            "issue_code": "ISS000321",
            "category": "Pothole",
            "status": "Assigned",
            "priority": "High",
            "region_name": "North",
            "department_name": "Roads",
            "assigned_officer_id": "OFF1001",
            "assigned_officer_name": "Officer One",
            "assigned_at": datetime(2025, 1, 2, tzinfo=timezone.utc),
            "location": {"address": "Main Street"},
        }
        reports = [
            {
                "_id": ObjectId(),
                "duplicate_of": canonical_id,
                "description": "Linked duplicate report.",
                "support_count": 4,
            },
            {
                "_id": canonical_id,
                "complaint_code": "CI000321",
                "description": "Canonical complaint description.",
                "original_image_id": ObjectId(),
                "support_count": 2,
                "location": {"address": "Main Street"},
                "status": "Assigned",
            },
        ]

        serialized = officer_routes._serialize_civic_issue(issue, reports)

        self.assertEqual(serialized["canonicalComplaintId"], str(canonical_id))
        self.assertEqual(
            serialized["imageUrl"],
            f"/api/complaints/officer/{canonical_id}/image",
        )
        self.assertEqual(
            serialized["description"],
            "Canonical complaint description.",
        )
        self.assertEqual(serialized["reportCount"], 2)
        self.assertEqual(serialized["supportCount"], 2)
        self.assertEqual(serialized["assignedOfficerId"], "OFF1001")
        self.assertEqual(serialized["assignedAt"], issue["assigned_at"])

    def test_lists_only_complaints_assigned_to_authenticated_officer(self):
        officer_object_id = ObjectId()
        complaint_mongo_id = ObjectId()
        image_id = ObjectId()
        ai_annotated_image_id = ObjectId()
        complaint = {
            "_id": complaint_mongo_id,
            "image_id": image_id,
            "ai_annotated_image_id": ai_annotated_image_id,
            "ai_image_analysis": {
                "provider": "Sightengine",
                "classification": "likely_real",
            },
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
            "assignment_history": [
                {
                    "assigned_officer_mongo_id": officer_object_id,
                }
            ],
            "status_history": [
                {
                    "changed_by_id": officer_object_id,
                    "status": "Assigned",
                }
            ],
            "created_at": "2025-01-01T00:00:00Z",
        }
        complaint_collection = Mock()
        complaint_collection.find.return_value.sort.return_value = FakeCursor(
            [complaint]
        )
        civic_issue = {
            "_id": ObjectId(),
            "issue_code": "ISS000123",
            "category": "Garbage",
            "status": "In Progress",
            "priority": "High",
            "location": {
                "address": "Vidyagiri",
                "latitude": 16.17,
                "longitude": 75.69,
            },
            "assigned_officer_id_key": "OFF1001",
            "assigned_officer_mongo_id_key": str(officer_object_id),
        }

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
            patch(
                "app.routes.officer_routes.civic_issue_service.list_civic_issues_for_complaints",
                return_value=[(civic_issue, [complaint])],
            ),
        ):
            response = self.client.get("/officers/complaints")

        self.assertEqual(response.status_code, 200)
        listed_complaints = response.json()["complaints"]
        self.assertEqual(len(listed_complaints), 1)
        listed_complaint = listed_complaints[0]
        self.assertEqual(listed_complaint["id"], "CI000123")
        self.assertEqual(listed_complaint["status"], "In Progress")
        self.assertEqual(listed_complaint["mongoId"], str(complaint_mongo_id))
        self.assertEqual(
            listed_complaint["imageUrl"],
            f"/api/complaints/officer/{complaint_mongo_id}/image",
        )
        self.assertEqual(
            listed_complaint["aiImageUrl"],
            f"/api/complaints/officer/{complaint_mongo_id}/ai-image",
        )
        self.assertNotIn("aiImageAnalysis", listed_complaint)
        self.assertNotIn(
            "ai_image_analysis",
            complaint_collection.find.call_args.args[1],
        )
        self.assertEqual(
            listed_complaint["assignment_history"][0]["assigned_officer_mongo_id"],
            str(officer_object_id),
        )
        self.assertEqual(
            listed_complaint["status_history"][0]["changed_by_id"],
            str(officer_object_id),
        )
        self.assertEqual(response.json()["civic_issues"][0]["id"], "ISS000123")
        self.assertEqual(response.json()["civic_issues"][0]["reportCount"], 1)
        self.assertEqual(
            response.json()["civic_issues"][0]["primaryComplaintId"],
            "CI000123",
        )
        self.assertEqual(
            response.json()["civic_issues"][0]["complaintIds"],
            ["CI000123"],
        )

        query = complaint_collection.find.call_args.args[0]
        assigned_values = {
            value
            for condition in query["$or"]
            for value in condition[next(iter(condition))]["$in"]
        }
        self.assertEqual(assigned_values, {"OFF1001", officer_object_id, str(officer_object_id)})

    def test_assigned_ai_image_route_returns_only_the_assigned_complaint_image(self):
        complaint_id = ObjectId()
        image_id = ObjectId()
        complaints = Mock()
        complaints.find_one.return_value = {
            "ai_annotated_image_id": image_id,
        }
        officer = {"_id": ObjectId(), "officer_id": "OFF1001"}
        stored_image = {
            "content": b"annotated image bytes",
            "content_type": "image/png",
        }

        with (
            patch.object(complaint_routes, "complaints_collection", complaints),
            patch.object(
                complaint_routes,
                "retrieve_complaint_image",
                return_value=stored_image,
            ) as retrieve,
        ):
            response = complaint_routes.get_assigned_ai_annotated_complaint_image(
                str(complaint_id),
                officer,
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.body, b"annotated image bytes")
        self.assertEqual(response.media_type, "image/png")
        query = complaints.find_one.call_args.args[0]
        self.assertEqual(query["assignment_status"], ASSIGNED)
        retrieve.assert_called_once_with(image_id)

    def test_officer_original_image_route_prefers_the_unmodified_upload(self):
        complaint_id = ObjectId()
        original_image_id = ObjectId()
        complaints = Mock()
        complaints.find_one.return_value = {
            "original_image_id": original_image_id,
            "image_id": ObjectId(),
        }
        officer = {"_id": ObjectId(), "officer_id": "OFF1001"}
        original = {
            "content": b"original upload",
            "content_type": "image/png",
        }

        with (
            patch.object(complaint_routes, "complaints_collection", complaints),
            patch.object(
                complaint_routes,
                "retrieve_complaint_image",
                return_value=original,
            ) as retrieve,
        ):
            response = complaint_routes.get_assigned_complaint_image(
                str(complaint_id),
                officer,
            )

        self.assertEqual(response.body, b"original upload")
        retrieve.assert_called_once_with(original_image_id)

    def test_civic_issue_details_are_limited_to_the_assigned_officer(self):
        officer_object_id = ObjectId()
        issue_id = ObjectId()
        issue = {
            "_id": issue_id,
            "issue_code": "ISS000321",
            "category": "Pothole",
            "status": "Assigned",
            "priority": "Medium",
            "location": {"address": "Main Street"},
            "assigned_officer_id_key": "OFF1001",
            "assigned_officer_mongo_id_key": str(officer_object_id),
        }
        report = {
            "_id": ObjectId(),
            "complaint_code": "CI000321",
            "image_id": ObjectId(),
            "ai_annotated_image_id": ObjectId(),
            "category": "Pothole",
            "description": "A damaged road surface.",
            "location": {"address": "Main Street"},
            "status": "Assigned",
            "created_at": datetime(2025, 1, 1, tzinfo=timezone.utc),
        }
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
                "app.routes.officer_routes.civic_issue_service.get_civic_issue",
                return_value=issue,
            ),
            patch(
                "app.routes.officer_routes.civic_issue_service.get_civic_issue_reports",
                return_value=[report],
            ),
        ):
            response = self.client.get("/officers/civic-issues/ISS000321")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["civic_issue"]["id"], "ISS000321")
        self.assertEqual(
            response.json()["civic_issue"]["primaryComplaintId"],
            "CI000321",
        )
        self.assertEqual(
            response.json()["civic_issue"]["associatedComplaintIds"],
            ["CI000321"],
        )
        self.assertEqual(response.json()["reports"][0]["id"], "CI000321")
        self.assertEqual(
            response.json()["reports"][0]["aiImageUrl"],
            f"/api/complaints/officer/{report['_id']}/ai-image",
        )

        with (
            patch(
                "app.routes.officer_routes.officers_collection.find_one",
                return_value={"_id": ObjectId()},
            ),
            patch(
                "app.routes.officer_routes.users_collection.find_one",
                return_value=None,
            ),
            patch(
                "app.routes.officer_routes.civic_issue_service.get_civic_issue",
                return_value={
                    **issue,
                    "assigned_officer_id_key": "OFF2002",
                    "assigned_officer_mongo_id_key": str(ObjectId()),
                },
            ),
        ):
            denied_response = self.client.get(
                "/officers/civic-issues/ISS000321"
            )
        self.assertEqual(denied_response.status_code, 404)

    def test_starting_work_updates_assigned_complaint_to_in_progress(self):
        complaint_id = ObjectId()
        before_update = {
            "_id": complaint_id,
            "complaint_code": "CI000124",
            "status": "Assigned",
            "assigned_officer_id": "OFF1001",
        }
        officer = {"_id": ObjectId(), "officer_id": "OFF1001"}
        complaints = Mock()
        complaints.find_one.side_effect = [
            before_update,
            {**before_update, "status": "In Progress"},
        ]
        complaints.update_one.return_value = SimpleNamespace(matched_count=1)

        with (
            patch.object(complaint_routes, "complaints_collection", complaints),
            patch.object(
                complaint_routes,
                "serialize_complaint",
                return_value={"status": "In Progress"},
            ),
        ):
            result = asyncio.run(
                complaint_routes.update_assigned_complaint_status(
                    complaint_id="CI000124",
                    status_value="In Progress",
                    remarks="Work started",
                    resolution_photo=None,
                    officer=officer,
                )
            )

        self.assertEqual(result["status"], "In Progress")
        query, update = complaints.update_one.call_args.args
        self.assertIn("Assigned", query["status"]["$in"])
        self.assertEqual(update["$set"]["status"], "In Progress")
        self.assertEqual(update["$set"]["status_remarks"], "Work started")
        ownership_conditions = query["$and"][1]["$or"]
        self.assertIn(
            {"assigned_officer_id": officer["officer_id"]},
            ownership_conditions,
        )
        self.assertIn(
            {
                "assigned_officer_mongo_id": {
                    "$in": [officer["_id"], str(officer["_id"])]
                }
            },
            ownership_conditions,
        )

    def test_resolving_a_group_updates_and_notifies_each_original_report(self):
        officer_id = ObjectId()
        civic_issue_id = ObjectId()
        citizen_one = ObjectId()
        citizen_two = ObjectId()
        unrelated_citizen = ObjectId()
        selected_report = {
            "_id": ObjectId(),
            "complaint_code": "CI000410",
            "citizen_id": citizen_one,
            "civic_issue_id": civic_issue_id,
            "status": "In Progress",
            "assignment_status": ASSIGNED,
            "assigned_officer_mongo_id": officer_id,
        }
        linked_reports = [
            selected_report,
            {
                "_id": ObjectId(),
                "complaint_code": "CI000411",
                "citizen_id": citizen_one,
                "civic_issue_id": civic_issue_id,
                "status": "In Progress",
                "assignment_status": ASSIGNED,
                "assigned_officer_mongo_id": officer_id,
            },
            {
                "_id": ObjectId(),
                "complaint_code": "CI000412",
                "citizen_id": citizen_two,
                "civic_issue_id": civic_issue_id,
                "status": "In Progress",
                "assignment_status": ASSIGNED,
                "assigned_officer_mongo_id": officer_id,
            },
        ]
        civic_issue = {
            "_id": civic_issue_id,
            "issue_code": "ISS000410",
            "report_count": 3,
            "assigned_officer_id_key": "OFF1001",
        }
        timeline = []
        complaints = Mock()
        complaints.find_one.side_effect = [
            selected_report,
            {**selected_report, "status": "Resolved"},
        ]
        resolution_photo = SimpleNamespace(
            content_type="image/png",
            filename="resolution.png",
            read=AsyncMock(return_value=real_png_bytes()),
        )
        notification = Mock(
            side_effect=lambda **_kwargs: timeline.append("notification")
        )
        email_notification = Mock()
        issue_update = Mock(
            side_effect=lambda *_args, **_kwargs: (
                timeline.append("resolved"),
                (civic_issue, linked_reports),
            )[1]
        )

        with (
            patch.object(complaint_routes, "complaints_collection", complaints),
            patch.object(
                complaint_routes.civic_issue_service,
                "get_civic_issue_for_complaint",
                return_value=civic_issue,
            ),
            patch.object(
                complaint_routes.civic_issue_service,
                "update_civic_issue_status",
                side_effect=issue_update,
            ) as update_issue,
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=ObjectId(),
            ),
            patch.object(
                complaint_routes,
                "create_civic_issue_resolved_notification",
                notification,
            ),
            patch.object(
                complaint_routes,
                "notify_administrators_of_resolution",
            ),
            patch.object(
                complaint_routes,
                "notify_citizen_complaint_resolved",
                email_notification,
            ),
            patch.object(
                complaint_routes,
                "serialize_complaint",
                return_value={"status": "Resolved"},
            ),
        ):
            result = asyncio.run(
                complaint_routes.update_assigned_complaint_status(
                    complaint_id="CI000410",
                    status_value="Resolved",
                    remarks="Repair completed.",
                    resolution_photo=resolution_photo,
                    officer={"_id": officer_id, "officer_id": "OFF1001"},
                )
            )

        self.assertEqual(result["status"], "Resolved")
        update_issue.assert_called_once()
        self.assertEqual(notification.call_count, 2)
        self.assertEqual(
            {call.kwargs["citizen_id"] for call in notification.call_args_list},
            {citizen_one, citizen_two},
        )
        self.assertTrue(
            all(
                call.kwargs["civic_issue_id"] == civic_issue_id
                and call.kwargs["civic_issue_code"] == "ISS000410"
                for call in notification.call_args_list
            )
        )
        self.assertNotIn(
            unrelated_citizen,
            {call.kwargs["citizen_id"] for call in notification.call_args_list},
        )
        self.assertEqual(email_notification.call_count, 3)
        self.assertEqual(timeline[0], "resolved")
        self.assertEqual(timeline.count("notification"), 2)

    def test_officer_image_endpoint_supports_legacy_officer_id_assignment(self):
        complaint_id = ObjectId()
        image_id = ObjectId()
        officer = {"_id": ObjectId(), "officer_id": "OFF1004"}
        complaints = Mock()
        complaints.find_one.return_value = {
            "_id": complaint_id,
            "complaint_code": "CI000126",
            "assigned_officer_id": "OFF1004",
            "assignment_status": ASSIGNED,
            "image_id": image_id,
        }

        app = FastAPI()
        app.include_router(complaint_routes.router)
        app.dependency_overrides[complaint_routes.get_current_officer] = (
            lambda: officer
        )
        client = TestClient(app)
        with (
            patch.object(complaint_routes, "complaints_collection", complaints),
            patch.object(
                complaint_routes,
                "retrieve_complaint_image",
                return_value={
                    "content": b"citizen image",
                    "content_type": "image/jpeg",
                },
            ),
        ):
            response = client.get(
                f"/api/complaints/officer/{complaint_id}/image"
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, b"citizen image")
        query = complaints.find_one.call_args.args[0]
        self.assertEqual(query["assignment_status"], ASSIGNED)
        self.assertIn(
            {"assigned_officer_id": "OFF1004"},
            query["$and"][1]["$or"],
        )

    def test_complaint_status_history_object_ids_are_json_serializable(self):
        officer_mongo_id = ObjectId()
        serialized = complaint_routes.serialize_complaint(
            {
                "_id": ObjectId(),
                "status": "Resolved",
                "status_history": [
                    {
                        "status": "Assigned",
                        "assigned_officer_mongo_id": officer_mongo_id,
                    }
                ],
            },
            image_route="/api/complaints/officer",
        )

        self.assertEqual(
            serialized["status_history"][0]["assigned_officer_mongo_id"],
            str(officer_mongo_id),
        )
        self.assertNotIn("ai_image_analysis", serialized)
        self.assertEqual(jsonable_encoder(serialized)["status"], "Resolved")

    def test_officer_login_token_authorizes_image_and_status_requests(self):
        officer_id = "OFF1001"
        officer_mongo_id = ObjectId()
        complaint_mongo_id = ObjectId()
        secret = "officer-jwt-test-secret-with-at-least-32-chars"
        security_store = Mock()
        security_store.officer_lock.return_value = nullcontext()
        security_store.current_generation.return_value = "generation-1"
        officer_profile = {
            "_id": officer_mongo_id,
            "officer_id": officer_id,
            "email": "officer@example.test",
            "status": "active",
            "activated": True,
            "is_active": True,
            "password_hash": "stored-password-hash",
        }
        complaint_before_update = {
            "_id": complaint_mongo_id,
            "complaint_code": "CI000125",
            "status": "Assigned",
            "assigned_officer_mongo_id": officer_mongo_id,
            "assignment_status": ASSIGNED,
        }
        complaint_after_update = {
            **complaint_before_update,
            "status": "In Progress",
        }
        complaint_after_resolution = {
            **complaint_after_update,
            "status": "Resolved",
            "resolution_remarks": None,
        }
        resolution_image_id = ObjectId()
        complaints = Mock()
        complaints.find_one.side_effect = [
            {"image_id": ObjectId()},
            complaint_before_update,
            complaint_after_update,
            complaint_after_update,
            complaint_after_resolution,
        ]
        complaints.update_one.return_value = SimpleNamespace(matched_count=1)

        app = FastAPI()
        app.include_router(officer_routes.router)
        app.include_router(complaint_routes.router)
        app.dependency_overrides[officer_routes.officer_login_rate_limit] = (
            lambda: None
        )
        client = TestClient(app)

        with (
            patch.dict(
                os.environ,
                {"JWT_SECRET": secret, "APP_ENV": "testing"},
                clear=False,
            ),
            patch.object(
                officer_routes,
                "authenticate_officer",
                return_value={
                    "id": officer_id,
                    "officer_id": officer_id,
                    "status": "active",
                },
            ),
            patch.object(
                officer_routes,
                "get_officer_security_store",
                return_value=security_store,
            ),
            patch.object(
                security,
                "get_officer_security_store",
                return_value=security_store,
            ),
            patch.object(security, "check_production_security_store"),
            patch.object(
                officer_routes,
                "get_active_officer",
                return_value={"officer_id": officer_id},
            ),
            patch.object(
                officer_service,
                "get_active_officer",
                return_value={"officer_id": officer_id},
            ),
            patch.object(officer_service, "_ensure_indexes"),
            patch.object(
                auth_dependencies,
                "database",
                {"officers": Mock(find_one=Mock(return_value=officer_profile))},
            ),
            patch.object(complaint_routes, "complaints_collection", complaints),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=resolution_image_id,
            ) as upload_resolution_image,
            patch.object(
                complaint_routes,
                "retrieve_complaint_image",
                return_value={
                    "content": b"citizen image",
                    "content_type": "image/png",
                },
            ),
            patch.object(
                complaint_routes,
                "serialize_complaint",
                side_effect=[
                    {"status": "In Progress"},
                    {"status": "Resolved"},
                ],
            ),
            patch.object(complaint_routes, "create_complaint_resolved_notification"),
            patch.object(
                complaint_routes,
                "notify_administrators_of_resolution",
            ),
            patch.object(complaint_routes, "notify_citizen_complaint_resolved"),
        ):
            login_response = client.post(
                "/officers/login",
                json={"officer_id": officer_id, "password": "valid-password"},
            )
            self.assertEqual(login_response.status_code, 200)
            login_data = login_response.json()
            token = login_data["access_token"]
            claims = jwt.decode(token, secret, algorithms=["HS256"])
            self.assertEqual(login_data["token_type"], "bearer")
            self.assertEqual(claims["role"], "officer")
            self.assertEqual(claims["sub"], officer_id)
            self.assertEqual(claims["officer_id"], officer_id)

            headers = {"Authorization": f"Bearer {token}"}
            me_response = client.get("/officers/me", headers=headers)
            image_response = client.get(
                f"/api/complaints/officer/{complaint_mongo_id}/image",
                headers=headers,
            )
            status_response = client.patch(
                f"/api/complaints/officer/{complaint_mongo_id}/status",
                headers=headers,
                data={"status": "In Progress", "remarks": "Work started"},
            )
            missing_photo_response = client.patch(
                f"/api/complaints/officer/{complaint_mongo_id}/status",
                headers=headers,
                data={"status": "Resolved"},
            )
            resolution_response = client.patch(
                f"/api/complaints/officer/{complaint_mongo_id}/status",
                headers=headers,
                data={"status": "Resolved"},
                files={
                    "resolution_photo": (
                        "resolution.png",
                        real_png_bytes(),
                        "image/png",
                    )
                },
            )

        self.assertEqual(me_response.status_code, 200)
        self.assertEqual(me_response.json()["user"]["officer_id"], officer_id)
        self.assertEqual(image_response.status_code, 200)
        self.assertEqual(image_response.content, b"citizen image")
        self.assertEqual(status_response.status_code, 200)
        self.assertEqual(status_response.json()["status"], "In Progress")
        self.assertEqual(missing_photo_response.status_code, 422)
        self.assertIn("photograph", missing_photo_response.json()["detail"])
        self.assertEqual(resolution_response.status_code, 200)
        self.assertEqual(resolution_response.json()["status"], "Resolved")
        upload_resolution_image.assert_called_once()
        resolution_update = complaints.update_one.call_args_list[1].args[1]["$set"]
        self.assertEqual(
            resolution_update["resolution_remarks"],
            None,
        )
        self.assertEqual(
            resolution_update["resolution_image_id"],
            resolution_image_id,
        )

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
            "status": "In Progress",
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
        resolution_image_id = ObjectId()
        upload_image = Mock(return_value=resolution_image_id)
        resolution_photo = SimpleNamespace(
            content_type="image/png",
            filename="resolution.png",
            read=AsyncMock(return_value=real_png_bytes()),
        )

        with (
            patch.object(complaint_routes, "complaints_collection", complaints),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                upload_image,
            ),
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
                    resolution_photo=resolution_photo,
                    officer={"_id": officer_id, "officer_id": "OFF1001"},
                )
            )

        self.assertEqual(result["status"], "Resolved")
        upload_image.assert_called_once()
        self.assertEqual(complaint["resolution_image_id"], resolution_image_id)
        status_filter = complaints.update_one.call_args.args[0]
        self.assertIn("In Progress", status_filter["status"]["$in"])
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
