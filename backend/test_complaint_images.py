import asyncio
import base64
import json
import os
import unittest
from io import BytesIO
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import ANY, MagicMock, Mock, call, patch

from bson import ObjectId
from fastapi import HTTPException
from PIL import Image
from pymongo.errors import AutoReconnect, DuplicateKeyError

from app.dependencies import auth_dependencies
from app.dependencies.auth_dependencies import get_current_user
from app.main import app
from app.routes import citizen_complaint_routes, complaint_routes
from app.ai.issue_detector import CivicImageVerificationUnavailable
from app.ai.sightengine_image_detector import build_ai_image_analysis
from app.services.image_processing import (
    InvalidComplaintImage,
    prepare_compressed_complaint_image,
)
from app.services import complaint_service, gridfs_service

DEFAULT_SIGHTENGINE_RESULT = {
    "success": True,
    "ai_generated_score": 0.24,
    "classification": "likely_real",
}
DEFAULT_DETECTION_RESULT = {
    "success": True,
    "is_civic": True,
    "category": "pothole",
    "category_label": "Pothole",
    "detected_issue": "Pothole",
    "confidence": 0.91,
}


async def asgi_get(path):
    sent = []
    request_sent = False

    async def receive():
        nonlocal request_sent
        if not request_sent:
            request_sent = True
            return {"type": "http.request", "body": b"", "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message):
        sent.append(message)

    raw_path = path.encode("ascii")
    await app(
        {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": "1.1",
            "method": "GET",
            "scheme": "http",
            "path": path,
            "raw_path": raw_path,
            "query_string": b"",
            "headers": [],
            "client": ("test", 123),
            "server": ("test", 80),
        },
        receive,
        send,
    )
    response_start = next(message for message in sent if message["type"] == "http.response.start")
    response_body = b"".join(
        message.get("body", b"")
        for message in sent
        if message["type"] == "http.response.body"
    )
    return response_start["status"], response_body


class FakeUpload:
    def __init__(self, content_type="image/png", contents=b"image-bytes"):
        self.content_type = content_type
        self.filename = "complaint.png"
        self.contents = contents

    async def read(self, size=-1):
        return self.contents if size < 0 else self.contents[:size]


class ComplaintImageTests(unittest.TestCase):
    def setUp(self):
        self.citizen_id = ObjectId()
        self.complaint_id = ObjectId()
        self.image_id = ObjectId()
        self.original_image_id = ObjectId()
        self.annotated_image_id = ObjectId()
        self.resolution_image_id = ObjectId()
        self.collection = Mock()
        self.collection.insert_one.return_value = SimpleNamespace(
            inserted_id=self.complaint_id,
        )

    def test_compressed_storage_image_is_resized_and_stripped(self):
        source = BytesIO()
        Image.new("RGB", (2000, 1000), "red").save(
            source,
            format="JPEG",
            exif=Image.Exif(),
        )

        content, content_type, filename = prepare_compressed_complaint_image(
            source.getvalue()
        )

        with Image.open(BytesIO(content)) as stored:
            self.assertEqual(stored.size, (1920, 960))
            self.assertEqual(stored.format, "JPEG")
            self.assertFalse(stored.info.get("exif"))
        self.assertEqual(content_type, "image/jpeg")
        self.assertEqual(filename, "complaint-image.jpg")

    def test_corrupted_storage_image_is_rejected(self):
        with self.assertRaises(InvalidComplaintImage):
            prepare_compressed_complaint_image(b"not-an-image")

    def test_small_jpeg_is_not_recompressed(self):
        source = BytesIO()
        Image.new("RGB", (100, 80), "blue").save(source, format="JPEG")

        image_bytes = source.getvalue()
        content, content_type, filename = prepare_compressed_complaint_image(
            image_bytes
        )

        self.assertEqual(content, image_bytes)
        self.assertEqual(content_type, "image/jpeg")
        self.assertEqual(filename, "complaint-image.jpg")

    def test_large_png_is_resized_and_compressed(self):
        image = Image.frombytes(
            "RGB",
            (2200, 1800),
            os.urandom(2200 * 1800 * 3),
        )
        source = BytesIO()
        image.save(
            source,
            format="PNG",
        )
        self.assertGreater(len(source.getvalue()), 5 * 1024 * 1024)

        content, content_type, _ = prepare_compressed_complaint_image(
            source.getvalue()
        )

        with Image.open(BytesIO(content)) as stored:
            self.assertLessEqual(max(stored.size), 1920)
            self.assertEqual(stored.format, "JPEG")
        self.assertEqual(content_type, "image/jpeg")

    def test_large_jpeg_is_resized_without_an_original_size_limit(self):
        image = Image.frombytes(
            "RGB",
            (2700, 2100),
            os.urandom(2700 * 2100 * 3),
        )
        source = BytesIO()
        image.save(source, format="JPEG", quality=100)
        image_bytes = source.getvalue()
        self.assertGreaterEqual(len(image_bytes), 10 * 1024 * 1024)
        self.assertLessEqual(len(image_bytes), 20 * 1024 * 1024)

        compressed, content_type, _ = prepare_compressed_complaint_image(
            image_bytes
        )

        with Image.open(BytesIO(compressed)) as stored:
            self.assertLessEqual(max(stored.size), 1920)
        self.assertLessEqual(len(compressed), 2 * 1024 * 1024)
        self.assertEqual(content_type, "image/jpeg")

    def test_transparent_png_preserves_alpha_when_compressed(self):
        source = BytesIO()
        Image.new("RGBA", (2100, 1200), (20, 40, 60, 100)).save(
            source,
            format="PNG",
        )

        content, content_type, _ = prepare_compressed_complaint_image(
            source.getvalue()
        )

        with Image.open(BytesIO(content)) as stored:
            self.assertEqual(stored.format, "WEBP")
            self.assertIn("A", stored.getbands())
        self.assertEqual(content_type, "image/webp")

    def test_webp_is_accepted_without_recompression_when_small(self):
        source = BytesIO()
        Image.new("RGB", (80, 60), "green").save(source, format="WEBP")

        image_bytes = source.getvalue()
        content, content_type, _ = prepare_compressed_complaint_image(
            image_bytes
        )

        self.assertEqual(content, image_bytes)
        self.assertEqual(content_type, "image/webp")

    def test_exif_orientation_is_applied(self):
        source = BytesIO()
        image = Image.new("RGB", (120, 80), "red")
        exif = Image.Exif()
        exif[274] = 6
        image.save(source, format="JPEG", exif=exif)

        content, _, _ = prepare_compressed_complaint_image(source.getvalue())

        with Image.open(BytesIO(content)) as normalized:
            self.assertEqual(normalized.size, (80, 120))
            self.assertNotEqual(normalized.getexif().get(274), 6)

    def test_unsupported_image_format_is_rejected(self):
        source = BytesIO()
        Image.new("RGB", (10, 10), "black").save(source, format="GIF")

        with self.assertRaises(InvalidComplaintImage):
            prepare_compressed_complaint_image(source.getvalue())

    def test_officer_auth_resolves_the_active_profile_from_officer_claims(self):
        payload = {
            "role": "officer",
            "officer_id": "OFF1001",
        }
        officer = {
            "_id": ObjectId(),
            "officer_id": "OFF1001",
            "email": "officer@example.com",
            "status": "active",
            "activated": True,
            "is_active": True,
            "password_hash": "profile-hash",
        }
        officers = Mock()
        officers.find_one.side_effect = [
            officer,
            {key: value for key, value in officer.items() if key != "password_hash"},
        ]

        with patch.object(
            auth_dependencies,
            "database",
            {"officers": officers},
        ):
            result = auth_dependencies.get_current_officer(payload)
            with self.assertRaises(HTTPException) as raised:
                auth_dependencies.get_current_officer(payload)

        self.assertEqual(result, officer)
        self.assertEqual(raised.exception.status_code, 403)

    def submit_complaint(
        self,
        image,
        current_user=None,
        prediction=None,
        authoritative_prediction=None,
        assignment_result=None,
        assignment_error=None,
        verification_result="civic",
        verification_error=None,
        verification_mock=None,
        detection_mock=None,
        sightengine_result=None,
        sightengine_error=None,
        sightengine_mock=None,
        preserve_upload=False,
    ):
        arguments = {
            "description": "  Broken streetlight  ",
            "address": "  Main Street  ",
            "latitude": None,
            "longitude": None,
            "category": None,
            "detected_issue": None,
            "confidence": None,
            "ai_analysis": None,
            "image": image,
            "current_user": current_user or {"_id": self.citizen_id},
        }
        if prediction:
            serialized_prediction = {
                key: value
                for key, value in prediction.items()
                if key != "annotated_image"
            }
            arguments.update(
                category=prediction["category"],
                detected_issue=prediction["detected_issue"],
                confidence=prediction["confidence"],
                ai_analysis=json.dumps(serialized_prediction),
            )
        if assignment_result is None:
            assignment_result = {
                "assignment_status": "pending_assignment",
                "assignment_reason": "No test assignment was performed.",
            }
        assignment_patch = (
            patch.object(
                complaint_routes,
                "assign_complaint",
                side_effect=assignment_error,
            )
            if assignment_error is not None
            else patch.object(
                complaint_routes,
                "assign_complaint",
                return_value=assignment_result,
            )
        )
        if detection_mock is not None:
            detection_patch = patch.object(
                complaint_routes,
                "detect_issue",
                new=detection_mock,
            )
        else:
            detection_result = authoritative_prediction
            if detection_result is None:
                detection_result = prediction
            if detection_result is None:
                detection_result = DEFAULT_DETECTION_RESULT
            detection_patch = patch.object(
                complaint_routes,
                "detect_issue",
                return_value=dict(detection_result),
            )
        if verification_mock is not None:
            verification_patch = patch.object(
                complaint_routes,
                "verify_civic_image",
                new=verification_mock,
            )
        elif verification_error is not None:
            verification_patch = patch.object(
                complaint_routes,
                "verify_civic_image",
                side_effect=verification_error,
            )
        else:
            verification_patch = patch.object(
                complaint_routes,
                "verify_civic_image",
                return_value=verification_result,
            )
        grouping_patch = patch.object(
            complaint_routes.civic_issue_service,
            "ensure_civic_issue",
            return_value=None,
        )
        if sightengine_mock is not None:
            sightengine_patch = patch.object(
                complaint_routes,
                "detect_ai_generated_image",
                new=sightengine_mock,
            )
        elif sightengine_error is not None:
            sightengine_patch = patch.object(
                complaint_routes,
                "detect_ai_generated_image",
                side_effect=sightengine_error,
            )
        else:
            sightengine_patch = patch.object(
                complaint_routes,
                "detect_ai_generated_image",
                return_value=(
                    DEFAULT_SIGHTENGINE_RESULT
                    if sightengine_result is None
                    else sightengine_result
                ),
            )
        if (
            not preserve_upload
            and image.content_type in complaint_routes.ALLOWED_IMAGE_TYPES
            and len(image.contents) <= complaint_routes.MAX_IMAGE_SIZE
        ):
            buffer = BytesIO()
            Image.new("RGB", (1, 1)).save(buffer, format="PNG")
            arguments["image"] = FakeUpload(contents=buffer.getvalue())
        self.last_uploaded_contents = arguments["image"].contents
        with (
            assignment_patch,
            detection_patch,
            grouping_patch,
            verification_patch,
            sightengine_patch,
        ):
            return asyncio.run(complaint_routes.create_complaint(**arguments))

    def test_multipart_submission_rejects_no_supported_detection_without_storage(self):
        upload = Mock()
        insert = Mock()
        detection = Mock(return_value={
            "success": False,
            "is_civic": True,
            "message": "Civic image detected, but no supported issue was identified.",
        })
        with (
            patch.object(complaint_routes, "upload_complaint_image", new=upload),
            patch.object(complaint_routes, "assign_complaint") as assign,
            patch.object(complaint_routes, "complaints_collection", insert),
        ):
            with self.assertRaises(HTTPException) as raised:
                self.submit_complaint(
                    FakeUpload(),
                    detection_mock=detection,
                )

        self.assertEqual(raised.exception.status_code, 422)
        self.assertEqual(
            raised.exception.detail,
            "No supported civic issue was detected. "
            "Please upload a clear image showing a pothole, garbage issue, "
            "or damaged streetlight.",
        )
        upload.assert_not_called()
        insert.insert_one.assert_not_called()
        assign.assert_not_called()

    def test_gemini_civic_verification_precedes_yolo_detection(self):
        prediction = {
            "success": True,
            "category": "pothole",
            "detected_issue": "Pothole",
            "confidence": 0.91,
        }
        workflow = Mock()
        verification = Mock(return_value="civic")
        sightengine = Mock(return_value=DEFAULT_SIGHTENGINE_RESULT)
        detection = Mock(return_value=prediction)
        workflow.attach_mock(verification, "verify")
        workflow.attach_mock(sightengine, "sightengine")
        workflow.attach_mock(detection, "detect")

        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(complaint_routes, "upload_complaint_image", return_value=self.image_id),
            patch.object(complaint_routes, "create_complaint_submitted_notification"),
        ):
            self.submit_complaint(
                FakeUpload(),
                prediction=prediction,
                verification_mock=verification,
                detection_mock=detection,
                sightengine_mock=sightengine,
            )

        self.assertEqual(
            [call[0] for call in workflow.mock_calls],
            ["verify", "sightengine", "detect"],
        )
        verification.assert_called_once_with(self.last_uploaded_contents, "image/png")
        sightengine.assert_called_once_with(
            self.last_uploaded_contents,
            "image/png",
        )
        detection.assert_called_once()

    def test_non_civic_and_uncertain_images_stop_before_submission(self):
        for classification in ("non_civic", "uncertain"):
            with self.subTest(classification=classification):
                detection = Mock()
                upload = Mock()
                with (
                    patch.object(
                        complaint_routes,
                        "upload_complaint_image",
                        new=upload,
                    ),
                    self.assertRaises(HTTPException) as raised,
                ):
                    self.submit_complaint(
                        FakeUpload(),
                        verification_result=classification,
                        detection_mock=detection,
                    )

                self.assertEqual(raised.exception.status_code, 422)
                detection.assert_not_called()
                upload.assert_not_called()
                self.collection.insert_one.assert_not_called()

    def test_gemini_failure_returns_retryable_error_without_yolo(self):
        detection = Mock()
        with self.assertRaises(HTTPException) as raised:
            self.submit_complaint(
                FakeUpload(),
                verification_error=CivicImageVerificationUnavailable(
                    "internal API details"
                ),
                detection_mock=detection,
            )

        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn("Please try again", raised.exception.detail)
        self.assertNotIn("internal API details", raised.exception.detail)
        detection.assert_not_called()

    def test_sightengine_scores_at_or_above_threshold_block_multipart_submission(self):
        for score in (0.96, 0.80):
            with self.subTest(score=score):
                detection = Mock()
                with self.assertRaises(HTTPException) as raised:
                    self.submit_complaint(
                        FakeUpload(),
                        sightengine_result={
                            "success": True,
                            "ai_generated_score": score,
                        },
                        detection_mock=detection,
                    )

                self.assertEqual(raised.exception.status_code, 422)
                self.assertEqual(
                    raised.exception.detail,
                    "AI-generated image detected. Please upload a genuine "
                    "photograph of the actual civic issue.",
                )
                detection.assert_not_called()
                self.collection.insert_one.assert_not_called()

    def test_sightengine_unavailable_allows_multipart_submission_for_review(self):
        unavailable_result = {
            "success": False,
            "classification": "unavailable",
            "failure_category": "timeout",
        }
        prediction = {
            "success": True,
            "category": "pothole",
            "detected_issue": "Pothole",
            "confidence": 0.91,
        }
        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=self.image_id,
            ),
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
            ),
            patch.object(
                complaint_routes,
                "notify_administrators_of_submission",
            ),
        ):
            self.submit_complaint(
                FakeUpload(),
                prediction=prediction,
                sightengine_result=unavailable_result,
            )

        stored = self.collection.insert_one.call_args.args[0]
        self.assertEqual(
            stored["ai_image_analysis"],
            build_ai_image_analysis(unavailable_result),
        )
        self.assertEqual(stored["category"], "pothole")
        self.assertEqual(
            stored["ai_image_analysis"]["classification"],
            "unavailable",
        )
        self.assertTrue(stored["ai_image_analysis"]["review_required"])

    def test_unexpected_sightengine_error_is_not_treated_as_unavailable(self):
        with self.assertRaises(HTTPException) as raised:
            self.submit_complaint(
                FakeUpload(),
                sightengine_error=RuntimeError("unexpected detector error"),
            )

        self.assertEqual(raised.exception.status_code, 500)
        self.assertNotIn("unexpected detector error", raised.exception.detail)
        self.collection.insert_one.assert_not_called()

    def test_complaint_service_persists_sightengine_analysis(self):
        analysis = {
            "provider": "Sightengine",
            "ai_generated_score": 0.96,
            "classification": "ai_generated",
            "review_required": True,
            "verification_status": "completed",
        }
        collection = Mock()
        collection.insert_one.return_value = SimpleNamespace(
            inserted_id=self.complaint_id,
        )
        counters = Mock()
        counters.find_one_and_update.return_value = {"sequence": 1}

        with (
            patch.object(complaint_service, "ensure_complaint_indexes"),
            patch.object(complaint_service, "complaints_collection", collection),
            patch.object(complaint_service, "counters_collection", counters),
            patch.object(
                complaint_service,
                "resolve_department",
                return_value=(None, "Department unavailable."),
            ),
            patch.object(
                complaint_service,
                "evaluate_complaint_priority",
                return_value={},
            ),
            patch.object(
                complaint_service,
                "assign_complaint_by_category_and_region",
                return_value={
                    "assignment_status": "pending_assignment",
                    "assignment_reason": "Not evaluated.",
                },
            ),
            patch.object(
                complaint_service,
                "notify_administrators_of_submission",
            ),
            patch.object(
                complaint_service,
                "serialize_complaint",
                return_value={"complaint_id": "CI000001"},
            ),
        ):
            complaint_service.create_complaint(
                citizen_id=self.citizen_id,
                citizen_name="Citizen",
                citizen_email="citizen@example.com",
                category="Pothole",
                location="Main Street",
                description="Pothole",
                latitude=None,
                longitude=None,
                gps_accuracy=None,
                location_source="manual",
                image_data="data:image/png;base64,dGVzdA==",
                ai_image_analysis=analysis,
            )

        self.assertEqual(
            collection.insert_one.call_args.args[0]["ai_image_analysis"],
            analysis,
        )

    def test_submit_stores_gridfs_id_and_returns_it(self):
        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=self.image_id,
            ) as upload,
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
            ) as notify,
        ):
            result = self.submit_complaint(FakeUpload())

        stored = self.collection.insert_one.call_args.args[0]
        self.assertEqual(stored["image_id"], self.image_id)
        self.assertEqual(stored["original_image_id"], self.image_id)
        self.assertNotIn("ai_annotated_image_id", stored)
        self.assertEqual(upload.call_count, 1)
        self.assertEqual(upload.call_args.args[0], self.last_uploaded_contents)
        self.assertEqual(stored["complaint_code"], "CI000001")
        self.assertEqual(stored["priority"], "Medium")
        self.assertEqual(stored["severity"], "Medium")
        self.assertEqual(
            stored["road_classification_status"],
            "missing_coordinates",
        )
        self.assertEqual(
            stored["ai_image_analysis"],
            build_ai_image_analysis(DEFAULT_SIGHTENGINE_RESULT),
        )
        self.assertEqual(stored["category"], DEFAULT_DETECTION_RESULT["category"])
        self.assertEqual(
            stored["detected_issue"],
            DEFAULT_DETECTION_RESULT["detected_issue"],
        )
        self.assertEqual(stored["confidence"], DEFAULT_DETECTION_RESULT["confidence"])
        self.assertEqual(stored["ai_analysis"], DEFAULT_DETECTION_RESULT)
        self.assertEqual(result["category"], DEFAULT_DETECTION_RESULT["category"])
        self.assertEqual(
            result["detected_issue"],
            DEFAULT_DETECTION_RESULT["detected_issue"],
        )
        self.assertNotIn("image_url", stored)
        self.assertNotIn("image_public_id", stored)
        self.assertEqual(result["image_id"], str(self.image_id))
        self.assertEqual(result["complaint_code"], "CI000001")
        upload.assert_has_calls(
            [
                call(
                    ANY,
                    filename="complaint-image.png",
                    content_type="image/png",
                ),
            ]
        )
        notify.assert_called_once()
        self.assertEqual(
            notify.call_args.kwargs["complaint_id"],
            self.complaint_id,
        )
        self.assertEqual(
            notify.call_args.kwargs["complaint_code"],
            "CI000001",
        )
        self.assertTrue(result["notification_saved"])

    def test_submit_stores_ai_annotation_separately_from_original(self):
        prediction = {
            "success": True,
            "category": "Pothole",
            "detected_issue": "pothole",
            "confidence": 0.91,
            "annotated_image": b"annotated-png",
        }
        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                side_effect=[self.image_id, self.annotated_image_id],
            ) as upload,
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
            ),
        ):
            self.submit_complaint(FakeUpload(), prediction=prediction)

        stored = self.collection.insert_one.call_args.args[0]
        self.assertEqual(stored["image_id"], self.image_id)
        self.assertEqual(stored["original_image_id"], self.image_id)
        self.assertEqual(
            stored["ai_annotated_image_id"],
            self.annotated_image_id,
        )
        self.assertNotIn("annotated_image", stored["ai_analysis"])
        self.assertEqual(upload.call_args_list[1], call(
            b"annotated-png",
            filename="ai-detected.png",
            content_type="image/png",
        ))

    def test_submit_returns_assigned_status_when_unique_assignment_succeeds(self):
        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=self.image_id,
            ),
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
            ),
        ):
            result = self.submit_complaint(
                FakeUpload(),
                assignment_result={
                    "assignment_status": "assigned",
                    "assigned_officer_mongo_id": str(ObjectId()),
                    "assigned_officer_id": "OFF1001",
                    "assigned_officer_name": "Officer One",
                },
            )

        stored = self.collection.insert_one.call_args.args[0]
        self.assertEqual(stored["status"], "Pending")
        self.assertEqual(stored["status_history"][0]["status"], "Pending")
        self.assertEqual(stored["assignment_status"], "pending_assignment")
        self.assertEqual(result["status"], "Assigned")
        self.assertEqual(result["assignment_status"], "assigned")

    def test_assignment_database_failure_is_reported_as_pending(self):
        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=self.image_id,
            ),
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
            ),
        ):
            result = self.submit_complaint(
                FakeUpload(),
                assignment_error=AutoReconnect("assignment database unavailable"),
            )

        self.assertEqual(result["status"], "Pending")
        self.assertEqual(result["assignment_status"], "pending_assignment")
        self.assertIn("database operation failed", result["assignment_reason"])
        self.assertEqual(
            self.collection.update_one.call_args.args[1]["$set"][
                "assignment_status"
            ],
            "pending_assignment",
        )
        self.assertIn(
            "database operation failed",
            self.collection.update_one.call_args.args[1]["$set"][
                "assignment_reason"
            ],
        )

    def test_submit_persists_ai_prediction_and_returns_category(self):
        prediction = {
            "success": True,
            "category": "pothole",
            "detected_issue": "Road surface damage",
            "confidence": 0.94,
        }
        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=self.image_id,
            ),
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
            ),
        ):
            result = self.submit_complaint(FakeUpload(), prediction=prediction)

        stored = self.collection.insert_one.call_args.args[0]
        self.assertEqual(stored["category"], "pothole")
        self.assertEqual(stored["detected_issue"], "Road surface damage")
        self.assertEqual(stored["confidence"], 0.94)
        self.assertEqual(stored["ai_analysis"], prediction)
        self.assertEqual(result["category"], "pothole")
        self.assertEqual(result["detected_issue"], "Road surface damage")
        self.assertEqual(result["confidence"], 0.94)

    def test_authoritative_backend_detection_overrides_citizen_prediction(self):
        citizen_prediction = {
            "success": True,
            "category": "garbage",
            "detected_issue": "Garbage",
            "confidence": 0.99,
        }
        backend_prediction = {
            "success": True,
            "category": "pothole",
            "detected_issue": "Road surface damage",
            "confidence": 0.84,
        }
        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=self.image_id,
            ),
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
            ),
        ):
            result = self.submit_complaint(
                FakeUpload(),
                prediction=citizen_prediction,
                authoritative_prediction=backend_prediction,
                assignment_result={
                    "assignment_status": "pending_region_verification",
                    "assignment_reason": "No verified region contains the complaint.",
                    "department_id": "DEP1003",
                    "department_name": "Public Works Department (PWD)",
                },
            )

        stored = self.collection.insert_one.call_args.args[0]
        self.assertEqual(stored["category"], "pothole")
        self.assertEqual(stored["ai_analysis"], backend_prediction)
        self.assertEqual(result["category"], "pothole")
        self.assertEqual(result["department_id"], "DEP1003")
        self.assertEqual(
            result["department_name"], "Public Works Department (PWD)"
        )

    def test_notification_persistence_failure_is_reported_without_losing_complaint(self):
        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=self.image_id,
            ),
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
                side_effect=AutoReconnect("notifications unavailable"),
            ),
        ):
            result = self.submit_complaint(FakeUpload())

        self.assertEqual(result["complaint_id"], str(self.complaint_id))
        self.assertFalse(result["notification_saved"])
        self.collection.insert_one.assert_called_once()

    def test_submission_respects_disabled_in_app_notifications(self):
        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=self.image_id,
            ),
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
            ) as notify,
        ):
            result = self.submit_complaint(
                FakeUpload(),
                current_user={
                    "_id": self.citizen_id,
                    "preferences": {"in_app_notifications": False},
                },
            )

        self.assertIsNone(result["notification_saved"])
        notify.assert_not_called()

    def test_insert_failure_deletes_uploaded_image(self):
        self.collection.insert_one.side_effect = RuntimeError("insert failed")

        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                side_effect=[self.image_id],
            ),
            patch.object(complaint_routes, "delete_complaint_image") as delete,
        ):
            with self.assertRaises(HTTPException) as raised:
                self.submit_complaint(FakeUpload())

        self.assertEqual(raised.exception.status_code, 503)
        delete.assert_called_once_with(self.image_id)

    def test_complaint_code_uses_atomic_counter_increment(self):
        counters = Mock()
        counters.find_one_and_update.return_value = {"sequence": 8}

        with patch.object(complaint_routes, "counters_collection", counters):
            code = complaint_routes.generate_complaint_code()

        self.assertEqual(code, "CI000008")
        counters.find_one_and_update.assert_called_once_with(
            {"_id": "complaint_code"},
            {"$inc": {"sequence": 1}},
            upsert=True,
            return_document=complaint_routes.ReturnDocument.AFTER,
        )

    def test_complaint_code_retries_concurrent_counter_creation(self):
        counters = Mock()
        counters.find_one_and_update.side_effect = [
            DuplicateKeyError("counter already created"),
            {"sequence": 1},
        ]

        with patch.object(complaint_routes, "counters_collection", counters):
            code = complaint_routes.generate_complaint_code()

        self.assertEqual(code, "CI000001")
        self.assertEqual(counters.find_one_and_update.call_count, 2)
        self.assertNotIn(
            "upsert",
            counters.find_one_and_update.call_args.kwargs,
        )

    def test_complaint_identifier_accepts_public_code_and_object_id(self):
        self.assertEqual(
            complaint_routes._complaint_identifier_filter("ci000123"),
            {"complaint_code": "CI000123"},
        )
        self.assertEqual(
            complaint_routes._complaint_identifier_filter(str(self.complaint_id)),
            {"_id": self.complaint_id},
        )

    def test_complaint_identifier_rejects_unrecognized_values(self):
        with self.assertRaises(HTTPException) as raised:
            complaint_routes._complaint_identifier_filter("not-a-complaint")

        self.assertEqual(raised.exception.status_code, 404)

    def test_upload_at_five_mib_limit_is_accepted(self):
        contents = b"x" * complaint_routes.MAX_IMAGE_SIZE
        source = BytesIO()
        Image.new("RGB", (1, 1), "white").save(source, format="PNG")
        prepared_image = source.getvalue()
        prediction = {
            "success": True,
            "category": "pothole",
            "detected_issue": "Pothole",
            "confidence": 0.91,
        }
        verification = Mock(return_value="civic")
        detection = Mock(return_value=prediction)
        sightengine = Mock(return_value=DEFAULT_SIGHTENGINE_RESULT)

        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "prepare_compressed_complaint_image",
                return_value=(prepared_image, "image/png", "complaint.png"),
            ) as prepare,
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                return_value="CI000001",
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=self.image_id,
            ),
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
            ),
            patch.object(
                complaint_routes,
                "notify_administrators_of_submission",
            ),
        ):
            self.submit_complaint(
                FakeUpload(contents=contents),
                prediction=prediction,
                verification_mock=verification,
                detection_mock=detection,
                sightengine_mock=sightengine,
                preserve_upload=True,
            )

        prepare.assert_called_once_with(contents)
        verification.assert_called_once_with(prepared_image, "image/png")
        sightengine.assert_called_once_with(prepared_image, "image/png")
        detection.assert_called_once()

    def test_oversized_upload_is_rejected_before_ai_verification(self):
        verification = Mock()
        sightengine = Mock()
        detection = Mock()

        with self.assertRaises(HTTPException) as raised:
            self.submit_complaint(
                FakeUpload(
                    contents=b"x" * (complaint_routes.MAX_IMAGE_SIZE + 1)
                ),
                verification_mock=verification,
                sightengine_mock=sightengine,
                detection_mock=detection,
            )

        self.assertEqual(raised.exception.status_code, 413)
        self.assertIn("5 MiB", raised.exception.detail)
        verification.assert_not_called()
        sightengine.assert_not_called()
        detection.assert_not_called()

    def test_invalid_upload_type_is_rejected_before_gridfs(self):
        with patch.object(
            complaint_routes,
            "upload_complaint_image",
        ) as upload:
            with self.assertRaises(HTTPException) as raised:
                self.submit_complaint(FakeUpload(content_type="text/plain"))

        self.assertEqual(raised.exception.status_code, 400)
        upload.assert_not_called()

    def test_gridfs_service_uploads_filename_and_content_type_metadata(self):
        bucket = MagicMock()
        upload_stream = bucket.open_upload_stream.return_value.__enter__.return_value
        upload_stream._id = self.image_id

        with patch.object(gridfs_service, "complaint_images_bucket", bucket):
            image_id = gridfs_service.upload_complaint_image(
                b"image-bytes",
                filename="complaint.png",
                content_type="image/png",
            )

        self.assertEqual(image_id, self.image_id)
        bucket.open_upload_stream.assert_called_once_with(
            "complaint.png",
            metadata={"content_type": "image/png"},
        )
        upload_stream.write.assert_called_once_with(b"image-bytes")

    def test_gridfs_service_retrieves_bytes_and_metadata(self):
        bucket = MagicMock()
        download_stream = (
            bucket.open_download_stream.return_value.__enter__.return_value
        )
        download_stream.filename = "complaint.png"
        download_stream.metadata = {"content_type": "image/png"}
        download_stream.read.return_value = b"image-bytes"

        with patch.object(gridfs_service, "complaint_images_bucket", bucket):
            image = gridfs_service.retrieve_complaint_image(self.image_id)

        self.assertEqual(
            image,
            {
                "content": b"image-bytes",
                "filename": "complaint.png",
                "content_type": "image/png",
            },
        )
        bucket.open_download_stream.assert_called_once_with(self.image_id)

    def test_gridfs_service_deletes_image(self):
        bucket = Mock()
        with patch.object(gridfs_service, "complaint_images_bucket", bucket):
            gridfs_service.delete_complaint_image(self.image_id)

        bucket.delete.assert_called_once_with(self.image_id)

    def test_image_retrieval_returns_stored_content_type_for_owner(self):
        self.collection.find_one.return_value = {"image_id": self.image_id}
        image = {
            "content": b"image-bytes",
            "filename": "complaint.png",
            "content_type": "image/png",
        }

        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "retrieve_complaint_image",
                return_value=image,
            ),
        ):
            response = complaint_routes.get_complaint_image(
                str(self.complaint_id),
                current_user={"_id": self.citizen_id},
            )

        self.assertEqual(response.body, b"image-bytes")
        self.assertEqual(response.media_type, "image/png")
        self.assertEqual(response.headers["cache-control"], "private, no-store")
        self.collection.find_one.assert_called_once_with(
            {
                "_id": self.complaint_id,
                "citizen_id": self.citizen_id,
            },
            {"image_id": 1},
        )

    def test_image_retrieval_hides_complaints_owned_by_another_citizen(self):
        self.collection.find_one.return_value = None

        with patch.object(
            complaint_routes,
            "complaints_collection",
            self.collection,
        ):
            with self.assertRaises(HTTPException) as raised:
                complaint_routes.get_complaint_image(
                    str(self.complaint_id),
                    current_user={"_id": self.citizen_id},
                )

        self.assertEqual(raised.exception.status_code, 404)

    def test_resolution_image_retrieval_returns_stored_content_for_owner(self):
        self.collection.find_one.return_value = {
            "resolution_image_id": self.resolution_image_id
        }
        image = {
            "content": b"resolution-image-bytes",
            "filename": "resolution.png",
            "content_type": "image/png",
        }

        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "retrieve_complaint_image",
                return_value=image,
            ) as retrieve_image,
        ):
            response = complaint_routes.get_citizen_resolution_image(
                str(self.complaint_id),
                current_user={"_id": self.citizen_id},
            )

        self.assertEqual(response.body, b"resolution-image-bytes")
        self.assertEqual(response.media_type, "image/png")
        self.assertEqual(response.headers["cache-control"], "private, no-store")
        self.collection.find_one.assert_called_once_with(
            {
                "_id": self.complaint_id,
                "citizen_id": self.citizen_id,
            },
            {"resolution_image_id": 1},
        )
        retrieve_image.assert_called_once_with(self.resolution_image_id)

    def test_resolution_image_retrieval_hides_another_citizens_complaint(self):
        self.collection.find_one.return_value = None

        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "retrieve_complaint_image",
            ) as retrieve_image,
        ):
            with self.assertRaises(HTTPException) as raised:
                complaint_routes.get_citizen_resolution_image(
                    str(self.complaint_id),
                    current_user={"_id": self.citizen_id},
                )

        self.assertEqual(raised.exception.status_code, 404)
        retrieve_image.assert_not_called()

    def test_officer_resolution_upload_is_stored_on_the_complaint(self):
        officer_id = ObjectId()
        self.collection.find_one.side_effect = [
            {
                "_id": self.complaint_id,
                "citizen_id": self.citizen_id,
                "complaint_code": "CI000045",
            },
            {
                "_id": self.complaint_id,
                "citizen_id": self.citizen_id,
                "complaint_code": "CI000045",
                "resolution_image_id": self.resolution_image_id,
            },
        ]
        self.collection.update_one.return_value = SimpleNamespace(
            matched_count=1,
        )

        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                return_value=self.resolution_image_id,
            ) as upload_image,
            patch.object(
                complaint_routes,
                "create_complaint_resolved_notification",
            ),
            patch.object(
                complaint_routes,
                "serialize_complaint",
                return_value={"status": "Resolved"},
            ),
        ):
            result = asyncio.run(
                complaint_routes.update_assigned_complaint_status(
                    complaint_id=str(self.complaint_id),
                    status_value="Resolved",
                    remarks="The reported issue has been fixed.",
                    resolution_photo=FakeUpload(),
                    officer={
                        "_id": officer_id,
                        "officer_id": "OFF1001",
                    },
                )
            )

        upload_image.assert_called_once_with(
            b"image-bytes",
            filename="complaint.png",
            content_type="image/png",
        )
        stored_fields = self.collection.update_one.call_args.args[1]["$set"]
        self.assertEqual(stored_fields["status"], "Resolved")
        self.assertEqual(
            stored_fields["resolution_image_id"],
            self.resolution_image_id,
        )
        self.assertIsInstance(stored_fields["resolution_date"], datetime)
        self.assertNotIn("image_id", stored_fields)
        self.assertEqual(result["status"], "Resolved")

    def test_my_complaints_endpoint_returns_citizens_complaints_as_json(self):
        created_at = datetime(2026, 12, 7, tzinfo=timezone.utc)
        resolution_date = datetime(2026, 12, 8, tzinfo=timezone.utc)
        department_id = ObjectId()
        region_id = ObjectId()
        officer_id = ObjectId()
        history_actor_id = ObjectId()
        analysis_id = ObjectId()
        self.collection.find.return_value = [
            {
                "_id": self.complaint_id,
                "description": "Broken streetlight",
                "category": "Street lighting",
                "category_label": None,
                "detected_issue": "Broken streetlight",
                "confidence": 0.91,
                "ai_analysis": {
                    "success": True,
                    "category": "Street lighting",
                    "detected_issue": "Broken streetlight",
                    "confidence": 0.91,
                    "diagnostics": {
                        "analysis_id": analysis_id,
                        "events": [{"actor_id": history_actor_id}],
                    },
                },
                "location": {
                    "address": "Main Street",
                    "latitude": 12.5,
                    "longitude": 77.6,
                },
                "status": "Pending",
                "created_at": created_at,
                "status_history": [
                    {
                        "status": "Pending",
                        "actor_id": history_actor_id,
                    }
                ],
                "department_id": department_id,
                "region_id": region_id,
                "assigned_officer_id": officer_id,
                "assigned_officer_name": "Officer Example",
                "image_id": self.image_id,
                "complaint_code": "CI000001",
                "image_url": None,
                "resolution_image_id": self.resolution_image_id,
                "resolution_date": resolution_date,
            }
        ]
        app.dependency_overrides[get_current_user] = lambda: {
            "_id": self.citizen_id,
            "role": "citizen",
        }

        try:
            with patch.object(
                complaint_routes,
                "complaints_collection",
                self.collection,
            ):
                status, body = asyncio.run(asgi_get("/api/complaints/mine"))
        finally:
            app.dependency_overrides.pop(get_current_user, None)

        self.assertEqual(status, 200)
        self.assertEqual(
            json.loads(body),
            [
                {
                    "complaint_id": str(self.complaint_id),
                    "description": "Broken streetlight",
                    "category": "Street lighting",
                    "category_label": None,
                    "detected_issue": "Broken streetlight",
                    "confidence": 0.91,
                    "ai_analysis": {
                        "success": True,
                        "category": "Street lighting",
                        "detected_issue": "Broken streetlight",
                        "confidence": 0.91,
                        "diagnostics": {
                            "analysis_id": str(analysis_id),
                            "events": [
                                {"actor_id": str(history_actor_id)}
                            ],
                        },
                    },
                    "address": "Main Street",
                    "latitude": 12.5,
                    "longitude": 77.6,
                    "status": "Pending",
                    "priority": "Medium",
                    "severity": "Medium",
                    "severity_source": None,
                    "is_emergency": False,
                    "priority_score": None,
                    "priority_basis": None,
                    "road_type": None,
                    "road_importance": None,
                    "road_importance_score": None,
                    "road_distance_m": None,
                    "road_classification_status": "not_classified",
                    "status_remarks": None,
                    "status_history": [
                        {
                            "status": "Pending",
                            "actor_id": str(history_actor_id),
                        }
                    ],
                    "assignment_status": "pending_assignment",
                    "assignment_reason": None,
                    "department_id": str(department_id),
                    "department_name": None,
                    "region_id": str(region_id),
                    "region_name": None,
                    "city_name": None,
                    "district_name": None,
                    "assigned_officer_id": str(officer_id),
                    "assigned_officer_name": "Officer Example",
                    "created_at": created_at.isoformat(),
                    "complaint_code": "CI000001",
                    "image_url": None,
                    "image_id": str(self.image_id),
                    "resolution_image_id": str(self.resolution_image_id),
                    "resolution_image_url": (
                        f"/api/complaints/{self.complaint_id}/resolution-image"
                    ),
                    "resolution_date": resolution_date.isoformat(),
                }
            ],
        )
        self.collection.find.assert_called_once_with(
            {"citizen_id": self.citizen_id},
            {
                "description": 1,
                "category": 1,
                "issue_type": 1,
                "issueType": 1,
                "detected_issue": 1,
                "confidence": 1,
                "ai_analysis": 1,
                "location": 1,
                "status": 1,
                "status_remarks": 1,
                "status_history": 1,
                "assignment_status": 1,
                "assignment_reason": 1,
                "department_id": 1,
                "department_name": 1,
                "region_id": 1,
                "region_name": 1,
                "city_name": 1,
                "district_name": 1,
                "assigned_officer_id": 1,
                "assigned_officer_name": 1,
                "created_at": 1,
                "image_id": 1,
                "image_url": 1,
                "resolution_image_id": 1,
                "resolution_date": 1,
                "complaint_code": 1,
                "severity": 1,
                "severity_source": 1,
                "is_emergency": 1,
                "priority": 1,
                "priority_score": 1,
                "priority_basis": 1,
                "road_type": 1,
                "road_importance": 1,
                "road_importance_score": 1,
                "road_distance_m": 1,
                "road_classification_status": 1,
            },
        )

    def test_my_complaints_endpoint_returns_empty_list_for_citizen(self):
        self.collection.find.return_value = []
        app.dependency_overrides[get_current_user] = lambda: {
            "_id": self.citizen_id,
            "role": "citizen",
        }

        try:
            with patch.object(
                complaint_routes,
                "complaints_collection",
                self.collection,
            ):
                status, body = asyncio.run(asgi_get("/api/complaints/mine"))
        finally:
            app.dependency_overrides.pop(get_current_user, None)

        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), [])

    def _citizen_complaint_request(self):
        image_buffer = BytesIO()
        Image.new("RGB", (2, 2), "white").save(image_buffer, format="PNG")
        return (
            citizen_complaint_routes.CitizenComplaintCreateRequest(
                location="Main Street",
                image_data="data:image/png;base64,dGVzdA==",
            ),
            image_buffer.getvalue(),
        )

    def test_json_submission_allows_pothole_garbage_and_streetlight(self):
        for category, category_label in (
            ("pothole", "Pothole"),
            ("garbage", "Garbage"),
            ("streetlight", "Broken/Damaged Streetlight"),
        ):
            with self.subTest(category_label=category_label):
                body, image_bytes = self._citizen_complaint_request()
                prediction = {
                    "success": True,
                    "category": category,
                    "category_label": category_label,
                    "detected_issue": category_label,
                    "confidence": 0.91,
                }
                create = Mock(return_value={"complaint_id": "created"})
                with (
                    patch.object(
                        citizen_complaint_routes.complaint_service,
                        "decode_image_data",
                        return_value=("image/png", image_bytes),
                    ),
                    patch.object(
                        citizen_complaint_routes,
                        "verify_civic_image",
                        return_value="civic",
                    ),
                    patch.object(
                        citizen_complaint_routes,
                        "detect_ai_generated_image",
                        return_value=DEFAULT_SIGHTENGINE_RESULT,
                    ),
                    patch.object(
                        citizen_complaint_routes,
                        "detect_issue",
                        return_value=prediction,
                    ),
                    patch.object(
                        citizen_complaint_routes,
                        "upload_complaint_image",
                        return_value=self.annotated_image_id,
                    ),
                    patch.object(
                        citizen_complaint_routes.complaint_service,
                        "create_complaint",
                        new=create,
                    ),
                ):
                    result = citizen_complaint_routes.submit_complaint(
                        body,
                        citizen={
                            "id": str(self.citizen_id),
                            "name": "Citizen",
                            "email": "citizen@example.com",
                        },
                    )

                self.assertEqual(result, {"complaint_id": "created"})
                create.assert_called_once()

    def test_json_submission_rejects_no_supported_detection_without_storage(self):
        body, image_bytes = self._citizen_complaint_request()
        create = Mock()
        upload = Mock()
        with (
            patch.object(
                citizen_complaint_routes.complaint_service,
                "decode_image_data",
                return_value=("image/png", image_bytes),
            ),
            patch.object(
                citizen_complaint_routes,
                "verify_civic_image",
                return_value="civic",
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_ai_generated_image",
                return_value=DEFAULT_SIGHTENGINE_RESULT,
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_issue",
                return_value={
                    "success": False,
                    "is_civic": True,
                    "message": "Civic image detected, but no supported issue was identified.",
                },
            ),
            patch.object(
                citizen_complaint_routes,
                "upload_complaint_image",
                new=upload,
            ),
            patch.object(
                citizen_complaint_routes.complaint_service,
                "create_complaint",
                new=create,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                citizen_complaint_routes.submit_complaint(
                    body,
                    citizen={
                        "id": str(self.citizen_id),
                        "name": "Citizen",
                        "email": "citizen@example.com",
                    },
                )

        self.assertEqual(raised.exception.status_code, 422)
        self.assertEqual(
            raised.exception.detail,
            "No supported civic issue was detected. "
            "Please upload a clear image showing a pothole, garbage issue, "
            "or damaged streetlight.",
        )
        upload.assert_not_called()
        create.assert_not_called()

    def test_json_submission_verifies_civic_image_before_yolo(self):
        body, image_bytes = self._citizen_complaint_request()
        prediction = {
            "success": True,
            "category_label": "Pothole",
            "annotated_image": b"annotated-png",
        }
        workflow = Mock()
        verification = Mock(return_value="civic")
        sightengine = Mock(return_value=DEFAULT_SIGHTENGINE_RESULT)
        detection = Mock(return_value=prediction)
        workflow.attach_mock(verification, "verify")
        workflow.attach_mock(sightengine, "sightengine")
        workflow.attach_mock(detection, "detect")

        with (
            patch.object(
                citizen_complaint_routes.complaint_service,
                "decode_image_data",
                return_value=("image/png", image_bytes),
            ),
            patch.object(
                citizen_complaint_routes,
                "verify_civic_image",
                new=verification,
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_ai_generated_image",
                new=sightengine,
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_issue",
                new=detection,
            ),
            patch.object(
                citizen_complaint_routes,
                "upload_complaint_image",
                return_value=self.annotated_image_id,
            ),
            patch.object(
                citizen_complaint_routes.complaint_service,
                "create_complaint",
                return_value={"complaint_id": "created"},
            ) as create,
        ):
            result = citizen_complaint_routes.submit_complaint(
                body,
                citizen={
                    "id": str(self.citizen_id),
                    "name": "Citizen",
                    "email": "citizen@example.com",
                },
            )

        self.assertEqual(result, {"complaint_id": "created"})
        self.assertEqual(
            [call[0] for call in workflow.mock_calls],
            ["verify", "sightengine", "detect"],
        )
        verification.assert_called_once_with(image_bytes, "image/png")
        sightengine.assert_called_once_with(image_bytes, "image/png")
        detection.assert_called_once()
        create.assert_called_once()
        self.assertEqual(
            create.call_args.kwargs["ai_image_analysis"],
            build_ai_image_analysis(DEFAULT_SIGHTENGINE_RESULT),
        )
        saved_content_type, saved_image = complaint_service.decode_image_data(
            create.call_args.kwargs["image_data"]
        )
        self.assertEqual(saved_content_type, "image/png")
        self.assertEqual(bytes(saved_image), image_bytes)

    def test_json_submission_rejects_oversized_image_before_ai(self):
        encoded_image = base64.b64encode(
            b"x" * (complaint_routes.MAX_IMAGE_SIZE + 1)
        ).decode("ascii")
        body = citizen_complaint_routes.CitizenComplaintCreateRequest(
            location="Main Street",
            image_data=f"data:image/png;base64,{encoded_image}",
        )
        verification = Mock()
        sightengine = Mock()
        detection = Mock()

        with (
            patch.object(
                citizen_complaint_routes,
                "verify_civic_image",
                new=verification,
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_ai_generated_image",
                new=sightengine,
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_issue",
                new=detection,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                citizen_complaint_routes.submit_complaint(
                    body,
                    citizen={
                        "id": str(self.citizen_id),
                        "name": "Citizen",
                        "email": "citizen@example.com",
                    },
                )

        self.assertEqual(raised.exception.status_code, 413)
        self.assertIn("5 MiB", raised.exception.detail)
        verification.assert_not_called()
        sightengine.assert_not_called()
        detection.assert_not_called()

    def test_json_submission_rejects_malformed_base64_before_ai(self):
        body = citizen_complaint_routes.CitizenComplaintCreateRequest(
            location="Main Street",
            image_data="data:image/png;base64,not-valid!",
        )
        verification = Mock()
        sightengine = Mock()
        detection = Mock()

        with (
            patch.object(
                citizen_complaint_routes,
                "verify_civic_image",
                new=verification,
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_ai_generated_image",
                new=sightengine,
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_issue",
                new=detection,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                citizen_complaint_routes.submit_complaint(
                    body,
                    citizen={
                        "id": str(self.citizen_id),
                        "name": "Citizen",
                        "email": "citizen@example.com",
                    },
                )

        self.assertEqual(raised.exception.status_code, 400)
        self.assertIn("valid base64", raised.exception.detail)
        verification.assert_not_called()
        sightengine.assert_not_called()
        detection.assert_not_called()

    def test_json_submission_blocks_ai_generated_scores_before_yolo(self):
        for score in (0.96, 0.80):
            with self.subTest(score=score):
                body, image_bytes = self._citizen_complaint_request()
                detection = Mock()
                create = Mock()
                with (
                    patch.object(
                        citizen_complaint_routes.complaint_service,
                        "decode_image_data",
                        return_value=("image/png", image_bytes),
                    ),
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
                            "ai_generated_score": score,
                        },
                    ),
                    patch.object(
                        citizen_complaint_routes,
                        "detect_issue",
                        new=detection,
                    ),
                    patch.object(
                        citizen_complaint_routes.complaint_service,
                        "create_complaint",
                        new=create,
                    ),
                ):
                    with self.assertRaises(HTTPException) as raised:
                        citizen_complaint_routes.submit_complaint(
                            body,
                            citizen={
                                "id": str(self.citizen_id),
                                "name": "Citizen",
                                "email": "citizen@example.com",
                            },
                        )

                self.assertEqual(
                    raised.exception.status_code,
                    422,
                )
                self.assertEqual(
                    raised.exception.detail,
                    "AI-generated image detected. Please upload a genuine "
                    "photograph of the actual civic issue.",
                )
                detection.assert_not_called()
                create.assert_not_called()

    def test_json_submission_succeeds_with_manual_review_when_sightengine_is_unavailable(self):
        body, image_bytes = self._citizen_complaint_request()
        unavailable_result = {
            "success": False,
            "classification": "unavailable",
            "failure_category": "quota",
        }
        detection = Mock(
            return_value={
                "success": True,
                "category_label": "Pothole",
            }
        )
        create = Mock(return_value={"complaint_id": "created"})
        with (
            patch.object(
                citizen_complaint_routes.complaint_service,
                "decode_image_data",
                return_value=("image/png", image_bytes),
            ),
            patch.object(
                citizen_complaint_routes,
                "verify_civic_image",
                return_value="civic",
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_ai_generated_image",
                return_value=unavailable_result,
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_issue",
                new=detection,
            ),
            patch.object(
                citizen_complaint_routes.complaint_service,
                "create_complaint",
                new=create,
            ),
        ):
            result = citizen_complaint_routes.submit_complaint(
                body,
                citizen={
                    "id": str(self.citizen_id),
                    "name": "Citizen",
                    "email": "citizen@example.com",
                },
            )

        self.assertEqual(result, {"complaint_id": "created"})
        self.assertEqual(
            create.call_args.kwargs["ai_image_analysis"],
            build_ai_image_analysis(unavailable_result),
        )
        self.assertTrue(
            create.call_args.kwargs["ai_image_analysis"]["review_required"]
        )
        detection.assert_called_once()

    def test_json_submission_rejects_uncertain_image_without_yolo(self):
        body, image_bytes = self._citizen_complaint_request()
        with (
            patch.object(
                citizen_complaint_routes.complaint_service,
                "decode_image_data",
                return_value=("image/png", image_bytes),
            ),
            patch.object(
                citizen_complaint_routes,
                "verify_civic_image",
                return_value="uncertain",
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_issue",
            ) as detection,
        ):
            with self.assertRaises(HTTPException) as raised:
                citizen_complaint_routes.submit_complaint(
                    body,
                    citizen={"id": str(self.citizen_id)},
                )

        self.assertEqual(raised.exception.status_code, 422)
        self.assertIn("clearer image", raised.exception.detail)
        detection.assert_not_called()

    def test_json_submission_returns_retryable_error_when_gemini_fails(self):
        body, image_bytes = self._citizen_complaint_request()
        with (
            patch.object(
                citizen_complaint_routes.complaint_service,
                "decode_image_data",
                return_value=("image/png", image_bytes),
            ),
            patch.object(
                citizen_complaint_routes,
                "verify_civic_image",
                side_effect=CivicImageVerificationUnavailable(
                    "internal API details"
                ),
            ),
            patch.object(
                citizen_complaint_routes,
                "detect_issue",
            ) as detection,
        ):
            with self.assertRaises(HTTPException) as raised:
                citizen_complaint_routes.submit_complaint(
                    body,
                    citizen={"id": str(self.citizen_id)},
                )

        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn("Please try again", raised.exception.detail)
        self.assertNotIn("internal API details", raised.exception.detail)
        detection.assert_not_called()


if __name__ == "__main__":
    unittest.main()
