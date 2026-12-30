import asyncio
import base64
import json
import os
import threading
import unittest
from contextlib import contextmanager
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
    decode_rgb_image,
    prepare_compressed_complaint_image,
)
from app.services import complaint_service, gridfs_service
from app.services import memory_admission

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
        Image.new("RGB", (1920, 960), "red").save(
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
            self.assertNotEqual(stored.getexif().get(274), 6)
        self.assertEqual(content_type, "image/jpeg")
        self.assertEqual(filename, "complaint-image.jpg")

    def test_corrupted_storage_image_is_rejected(self):
        with self.assertRaises(InvalidComplaintImage):
            prepare_compressed_complaint_image(b"not-an-image")

    def test_oversized_image_side_is_rejected(self):
        source = BytesIO()
        Image.new("RGB", (1921, 100), "blue").save(source, format="PNG")

        with self.assertRaises(InvalidComplaintImage):
            prepare_compressed_complaint_image(source.getvalue())

    def test_oversized_image_pixel_count_is_rejected(self):
        source = BytesIO()
        Image.new("RGB", (1920, 1921), "blue").save(source, format="PNG")

        with self.assertRaises(InvalidComplaintImage):
            prepare_compressed_complaint_image(source.getvalue())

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
            (1900, 1800),
            os.urandom(1900 * 1800 * 3),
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
            (1900, 1800),
            os.urandom(1900 * 1800 * 3),
        )
        source = BytesIO()
        image.save(source, format="JPEG", quality=100)
        image_bytes = source.getvalue()
        self.assertGreater(len(image_bytes), 5 * 1024 * 1024)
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
        Image.new("RGBA", (1920, 1080), (20, 40, 60, 100)).save(
            source,
            format="PNG",
        )

        content, content_type, _ = prepare_compressed_complaint_image(
            source.getvalue()
        )

        with Image.open(BytesIO(content)) as stored:
            self.assertEqual(stored.format, "PNG")
            self.assertIn("A", stored.getbands())
        self.assertEqual(content_type, "image/png")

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

    def test_multipart_submission_offloads_blocking_operations(self):
        prediction = {
            "success": True,
            "category": "pothole",
            "category_label": "Pothole",
            "detected_issue": "Pothole",
            "confidence": 0.91,
        }
        priority_data = {
            "priority": "Medium",
            "severity": "Medium",
        }
        assignment = {
            "assignment_status": "pending_assignment",
            "assignment_reason": "No test assignment was performed.",
        }
        operations = []
        event_loop_thread = threading.get_ident()

        def record_operation(name, result=None):
            def operation(*_args, **_kwargs):
                operations.append((name, threading.get_ident()))
                return result

            return operation

        source = BytesIO()
        Image.new("RGB", (2, 2), "white").save(source, format="PNG")
        self.collection.insert_one.side_effect = record_operation(
            "insert",
            SimpleNamespace(inserted_id=self.complaint_id),
        )

        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "evaluate_complaint_priority",
                side_effect=record_operation("priority", priority_data),
            ),
            patch.object(
                complaint_routes,
                "generate_complaint_code",
                side_effect=record_operation("code", "CI000001"),
            ),
            patch.object(
                complaint_routes,
                "calculate_resolution_deadline",
                side_effect=record_operation(
                    "deadline",
                    datetime.now(timezone.utc),
                ),
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                side_effect=record_operation("upload", self.image_id),
            ),
            patch.object(
                complaint_routes,
                "verify_civic_image",
                return_value="civic",
            ),
            patch.object(
                complaint_routes,
                "detect_ai_generated_image",
                return_value=DEFAULT_SIGHTENGINE_RESULT,
            ),
            patch.object(
                complaint_routes,
                "detect_issue",
                return_value=prediction,
            ),
            patch.object(
                complaint_routes,
                "assign_complaint",
                side_effect=record_operation("assignment", assignment),
            ),
            patch.object(
                complaint_routes,
                "create_complaint_submitted_notification",
                side_effect=record_operation("citizen_notification"),
            ),
            patch.object(
                complaint_routes,
                "notify_administrators_of_submission",
                side_effect=record_operation("administrator_notification"),
            ),
        ):
            result = asyncio.run(
                complaint_routes.create_complaint(
                    description="Broken streetlight",
                    address="Main Street",
                    latitude=None,
                    longitude=None,
                    image=FakeUpload(contents=source.getvalue()),
                    current_user={"_id": self.citizen_id},
                )
            )

        self.assertEqual(
            [name for name, _ in operations],
            [
                "priority",
                "upload",
                "code",
                "deadline",
                "insert",
                "assignment",
                "citizen_notification",
                "administrator_notification",
            ],
        )
        self.assertTrue(
            all(thread_id != event_loop_thread for _, thread_id in operations)
        )
        self.assertEqual(result["complaint_code"], "CI000001")
        self.assertEqual(result["status"], "Pending")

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

    def test_staged_citizen_record_releases_photo_before_assignment_work(self):
        source = BytesIO()
        Image.new("RGB", (2, 2), "white").save(source, format="PNG")
        image_bytes = source.getvalue()
        saved_documents = []
        collection = Mock()

        def save_document(document):
            saved_documents.append(dict(document))
            return SimpleNamespace(inserted_id=self.complaint_id)

        collection.insert_one.side_effect = save_document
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
        ):
            record = complaint_service.create_citizen_complaint_record(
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
                image_bytes=image_bytes,
                image_content_type="image/png",
                idempotency_key="11111111-1111-4111-8111-111111111111",
            )

        self.assertEqual(bytes(saved_documents[0]["photo"]), image_bytes)
        self.assertEqual(
            saved_documents[0]["idempotency_key"],
            "11111111-1111-4111-8111-111111111111",
        )
        self.assertNotIn("photo", record.document)
        self.assertEqual(record.inserted_id, self.complaint_id)

        def serialize_without_image(document, include_image):
            self.assertNotIn("photo", document)
            self.assertFalse(include_image)
            return {"complaint_id": "CI000001"}

        with (
            patch.object(
                complaint_service,
                "assign_complaint_by_category_and_region",
                return_value={
                    "assignment_status": "pending_assignment",
                    "assignment_reason": "Not evaluated.",
                },
            ) as assign,
            patch.object(
                complaint_service,
                "notify_administrators_of_submission",
            ) as notify,
            patch.object(
                complaint_service,
                "serialize_complaint",
                side_effect=serialize_without_image,
            ) as serialize,
        ):
            completed = complaint_service.complete_complaint_record(
                record,
                include_image=False,
            )

        self.assertEqual(completed, {"complaint_id": "CI000001"})
        assign.assert_called_once_with(self.complaint_id)
        notify.assert_called_once()
        serialize.assert_called_once_with(record.document, include_image=False)
        collection.find_one.return_value = {
            "photo": saved_documents[0]["photo"],
            "photo_content_type": "image/png",
        }
        with patch.object(complaint_service, "complaints_collection", collection):
            image_response = complaint_service.complaint_image_response_fields(
                self.complaint_id
            )
        self.assertEqual(
            image_response,
            {
                "image_data_uri": (
                    "data:image/png;base64,"
                    + base64.b64encode(image_bytes).decode("ascii")
                ),
                "photo_name": None,
            },
        )

    def test_complaint_indexes_uniquely_scope_idempotency_keys_to_citizens(self):
        original_indexes_ready = complaint_service._indexes_ready
        complaint_service._indexes_ready = False
        collection = Mock()
        try:
            with patch.object(complaint_service, "complaints_collection", collection):
                complaint_service.ensure_complaint_indexes()
        finally:
            complaint_service._indexes_ready = original_indexes_ready

        self.assertIn(
            call(
                [("citizen_id", complaint_service.ASCENDING),
                 ("idempotency_key", complaint_service.ASCENDING)],
                unique=True,
                name="complaints_citizen_idempotency_unique",
                partialFilterExpression={
                    "idempotency_key": {"$type": "string"}
                },
            ),
            collection.create_index.call_args_list,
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
        source = BytesIO()
        Image.new("RGB", (100, 80), "green").save(source, format="PNG")
        resolution_contents = source.getvalue()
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
        validation_threads = []
        upload_threads = []
        database_threads = []
        notification_threads = []
        event_loop_thread = threading.get_ident()
        validate_resolution_image = complaint_routes.validate_resolution_image
        find_results = iter(self.collection.find_one.side_effect)

        def validate_off_event_loop(*args):
            validation_threads.append(threading.get_ident())
            return validate_resolution_image(*args)

        def upload_off_event_loop(*args, **kwargs):
            upload_threads.append(threading.get_ident())
            return self.resolution_image_id

        def find_off_event_loop(*args, **kwargs):
            database_threads.append(threading.get_ident())
            return next(find_results)

        def update_off_event_loop(*args, **kwargs):
            database_threads.append(threading.get_ident())
            return SimpleNamespace(matched_count=1)

        def notification_off_event_loop(*args, **kwargs):
            notification_threads.append(threading.get_ident())

        self.collection.find_one.side_effect = find_off_event_loop
        self.collection.update_one.side_effect = update_off_event_loop

        with (
            patch.object(complaint_routes, "complaints_collection", self.collection),
            patch.object(
                complaint_routes,
                "validate_resolution_image",
                side_effect=validate_off_event_loop,
            ),
            patch.object(
                complaint_routes,
                "upload_complaint_image",
                side_effect=upload_off_event_loop,
            ) as upload_image,
            patch.object(
                complaint_routes,
                "create_complaint_resolved_notification",
                side_effect=notification_off_event_loop,
            ),
            patch.object(
                complaint_routes,
                "notify_citizen_complaint_resolved",
                side_effect=notification_off_event_loop,
            ),
            patch.object(
                complaint_routes,
                "notify_administrators_of_resolution",
                side_effect=notification_off_event_loop,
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
                    resolution_photo=FakeUpload(contents=resolution_contents),
                    officer={
                        "_id": officer_id,
                        "officer_id": "OFF1001",
                    },
                )
            )

        upload_image.assert_called_once_with(
            resolution_contents,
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
        self.assertEqual(len(validation_threads), 1)
        self.assertNotEqual(validation_threads[0], threading.get_ident())
        self.assertEqual(len(upload_threads), 1)
        self.assertNotEqual(upload_threads[0], event_loop_thread)
        self.assertEqual(len(database_threads), 3)
        self.assertTrue(
            all(thread_id != event_loop_thread for thread_id in database_threads)
        )
        self.assertEqual(len(notification_threads), 3)
        self.assertTrue(
            all(
                thread_id != event_loop_thread
                for thread_id in notification_threads
            )
        )

    def test_resolution_upload_times_out_before_image_validation(self):
        image_buffer = BytesIO()
        Image.new("RGB", (100, 80), "green").save(image_buffer, format="PNG")
        original_slots = memory_admission._global_memory_slots
        original_timeout = memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS
        memory_admission._global_memory_slots = asyncio.Semaphore(0)
        memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = 0.01
        try:
            with (
                patch.object(complaint_routes, "validate_resolution_image") as validate,
                patch.object(complaint_routes, "upload_complaint_image") as upload,
            ):
                with self.assertRaises(HTTPException) as raised:
                    asyncio.run(
                        complaint_routes.update_assigned_complaint_status(
                            complaint_id=str(self.complaint_id),
                            status_value="Resolved",
                            remarks="Fixed",
                            resolution_photo=FakeUpload(
                                contents=image_buffer.getvalue(),
                            ),
                            officer={"_id": ObjectId(), "officer_id": "OFF1001"},
                        )
                    )

            self.assertEqual(raised.exception.status_code, 503)
            validate.assert_not_called()
            upload.assert_not_called()
        finally:
            memory_admission._global_memory_slots = original_slots
            memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = original_timeout

    def test_resolution_gridfs_error_releases_admission(self):
        image_buffer = BytesIO()
        Image.new("RGB", (100, 80), "green").save(image_buffer, format="PNG")
        original_slots = memory_admission._global_memory_slots
        memory_admission._global_memory_slots = asyncio.Semaphore(1)
        try:
            with patch.object(
                complaint_routes,
                "upload_complaint_image",
                side_effect=AutoReconnect("GridFS unavailable"),
            ):
                with self.assertRaises(HTTPException) as raised:
                    asyncio.run(
                        complaint_routes.update_assigned_complaint_status(
                            complaint_id=str(self.complaint_id),
                            status_value="Resolved",
                            remarks="Fixed",
                            resolution_photo=FakeUpload(
                                contents=image_buffer.getvalue(),
                            ),
                            officer={"_id": ObjectId(), "officer_id": "OFF1001"},
                        )
                    )

            self.assertEqual(raised.exception.status_code, 502)
            self.assertEqual(memory_admission._global_memory_slots._value, 1)
        finally:
            memory_admission._global_memory_slots = original_slots

    def test_resolution_upload_cancellation_releases_admission(self):
        image_buffer = BytesIO()
        Image.new("RGB", (100, 80), "green").save(image_buffer, format="PNG")
        original_slots = memory_admission._global_memory_slots
        memory_admission._global_memory_slots = asyncio.Semaphore(1)

        async def cancel_during_read():
            read_started = asyncio.Event()

            class WaitingUpload(FakeUpload):
                async def read(self, _size=-1):
                    read_started.set()
                    await asyncio.Event().wait()

            task = asyncio.create_task(
                complaint_routes.update_assigned_complaint_status(
                    complaint_id=str(self.complaint_id),
                    status_value="Resolved",
                    remarks="Fixed",
                    resolution_photo=WaitingUpload(
                        contents=image_buffer.getvalue(),
                    ),
                    officer={"_id": ObjectId(), "officer_id": "OFF1001"},
                )
            )
            await read_started.wait()
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task

        try:
            asyncio.run(cancel_during_read())
            self.assertEqual(memory_admission._global_memory_slots._value, 1)
        finally:
            memory_admission._global_memory_slots = original_slots

    def test_concurrent_resolution_uploads_hold_admission_through_gridfs(self):
        image_buffer = BytesIO()
        Image.new("RGB", (100, 80), "green").save(image_buffer, format="PNG")
        resolution_contents = image_buffer.getvalue()
        original_slots = memory_admission._global_memory_slots
        original_timeout = memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS
        memory_admission._global_memory_slots = asyncio.Semaphore(3)
        memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = 1
        uploads_started = threading.Event()
        release_uploads = threading.Event()
        read_count = 0
        active_uploads = 0
        peak_uploads = 0

        async def submit_requests():
            class GatedUpload(FakeUpload):
                async def read(self, size=-1):
                    nonlocal read_count
                    read_count += 1
                    image_contents = memoryview(self.contents).tobytes()
                    return image_contents if size < 0 else image_contents[:size]

            tasks = [
                asyncio.create_task(
                    complaint_routes.update_assigned_complaint_status(
                        complaint_id=str(self.complaint_id),
                        status_value="Resolved",
                        remarks="Fixed",
                        resolution_photo=GatedUpload(contents=resolution_contents),
                        officer={"_id": ObjectId(), "officer_id": "OFF1001"},
                    )
                )
                for _ in range(5)
            ]
            try:
                await asyncio.to_thread(uploads_started.wait, 2)
                self.assertTrue(uploads_started.is_set())
                self.assertEqual(read_count, 3)
                self.assertEqual(peak_uploads, 3)
                self.assertEqual(memory_admission._global_memory_slots._value, 0)
            finally:
                release_uploads.set()
            return await asyncio.gather(*tasks, return_exceptions=True)

        try:
            self.collection.find_one.return_value = {
                "_id": self.complaint_id,
                "citizen_id": self.citizen_id,
                "complaint_code": "CI000045",
            }
            self.collection.update_one.return_value = SimpleNamespace(
                matched_count=1,
            )

            def gated_gridfs_upload(*_args, **_kwargs):
                nonlocal active_uploads, peak_uploads
                active_uploads += 1
                peak_uploads = max(peak_uploads, active_uploads)
                if peak_uploads == 3:
                    uploads_started.set()
                try:
                    if not release_uploads.wait(5):
                        raise TimeoutError("Test did not release blocked uploads.")
                    return self.resolution_image_id
                finally:
                    active_uploads -= 1

            with (
                patch.object(
                    complaint_routes,
                    "complaints_collection",
                    self.collection,
                ),
                patch.object(
                    complaint_routes,
                    "upload_complaint_image",
                    side_effect=gated_gridfs_upload,
                ),
                patch.object(
                    complaint_routes,
                    "create_complaint_resolved_notification",
                ),
                patch.object(
                    complaint_routes,
                    "notify_citizen_complaint_resolved",
                ),
                patch.object(
                    complaint_routes,
                    "notify_administrators_of_resolution",
                ),
                patch.object(
                    complaint_routes,
                    "serialize_complaint",
                    return_value={"status": "Resolved"},
                ),
            ):
                results = asyncio.run(submit_requests())

            self.assertEqual(len(results), 5)
            self.assertTrue(
                all(
                    isinstance(result, dict)
                    and result["status"] == "Resolved"
                    for result in results
                )
            )
            self.assertEqual(peak_uploads, 3)
        finally:
            release_uploads.set()
            memory_admission._global_memory_slots = original_slots
            memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = original_timeout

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
                idempotency_key="11111111-1111-4111-8111-111111111111",
            ),
            image_buffer.getvalue(),
        )

    def _run_citizen_submission(self, *args, **kwargs):
        return asyncio.run(
            citizen_complaint_routes.submit_complaint(*args, **kwargs)
        )

    @contextmanager
    def _mock_citizen_image_persistence(self, response=None):
        record = SimpleNamespace(inserted_id=self.complaint_id)
        if response is None:
            response = {"complaint_id": "created"}
        create_record = Mock(return_value=record)
        complete_record = Mock(side_effect=lambda *_args, **_kwargs: dict(response))
        image_fields = Mock(
            return_value={
                "image_data_uri": "data:image/png;base64,dGVzdA==",
                "photo_name": None,
            }
        )
        with (
            patch.object(
                complaint_service,
                "create_citizen_complaint_record",
                new=create_record,
            ),
            patch.object(
                complaint_service,
                "complete_complaint_record",
                new=complete_record,
            ),
            patch.object(
                complaint_service,
                "complaint_image_response_fields",
                new=image_fields,
            ),
            patch.object(
                complaint_service,
                "find_citizen_complaint_by_idempotency_key",
                return_value=None,
            ),
        ):
            yield create_record, complete_record, image_fields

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
                    self._mock_citizen_image_persistence(),
                ):
                    result = self._run_citizen_submission(
                        body,
                        citizen={
                            "id": str(self.citizen_id),
                            "name": "Citizen",
                            "email": "citizen@example.com",
                        },
                    )

                self.assertEqual(
                    result,
                    {
                        "complaint_id": "created",
                        "image_data_uri": "data:image/png;base64,dGVzdA==",
                        "photo_name": None,
                    },
                )

    def test_json_image_work_and_serialization_use_separate_admission_windows(self):
        body, image_bytes = self._citizen_complaint_request()
        worker_threads = []
        admission_released = False
        finalization_finished = False
        original_slots = memory_admission._global_memory_slots
        memory_admission._global_memory_slots = asyncio.Semaphore(1)
        prepare_image = prepare_compressed_complaint_image

        def track_prepare(*args):
            worker_threads.append(threading.get_ident())
            return prepare_image(*args)

        def track_decode(*args):
            worker_threads.append(threading.get_ident())
            return decode_rgb_image(*args)

        def create_record(**_kwargs):
            self.assertEqual(memory_admission._global_memory_slots._value, 0)
            return SimpleNamespace(
                inserted_id=self.complaint_id,
                complaint_code="CI000001",
                department=None,
                document={
                    "complaint_id": "CI000001",
                    "citizen_id": str(self.citizen_id),
                    "citizen_name": "Citizen",
                    "citizen_email": "citizen@example.com",
                    "category": "Pothole",
                    "location": "Main Street",
                    "priority": "Medium",
                    "severity": "Medium",
                    "created_at": datetime.now(timezone.utc),
                    "assignment_status": "pending_assignment",
                },
            )

        def upload_annotated(*_args, **_kwargs):
            self.assertEqual(memory_admission._global_memory_slots._value, 0)
            return self.annotated_image_id

        def release_admission():
            nonlocal admission_released
            memory_admission.release_memory_admission()
            admission_released = True

        def assign_outside_admission(*_args, **_kwargs):
            nonlocal finalization_finished
            self.assertTrue(admission_released)
            self.assertEqual(memory_admission._global_memory_slots._value, 1)
            return {
                "assignment_status": "pending_assignment",
                "assignment_reason": "Not evaluated.",
            }

        def notify_outside_admission(**_kwargs):
            nonlocal finalization_finished
            self.assertTrue(admission_released)
            self.assertEqual(memory_admission._global_memory_slots._value, 1)
            finalization_finished = True

        def serialize_without_image(_document, include_image):
            self.assertFalse(include_image)
            return {"complaint_id": "created"}

        def serialize_image(*_args, **_kwargs):
            self.assertTrue(admission_released)
            self.assertTrue(finalization_finished)
            self.assertEqual(memory_admission._global_memory_slots._value, 0)
            return {
                "image_data_uri": "data:image/png;base64,dGVzdA==",
                "photo_name": None,
            }

        try:
            with (
                patch.object(
                    citizen_complaint_routes.complaint_service,
                    "decode_image_data",
                    return_value=("image/png", image_bytes),
                ),
                patch.object(
                    citizen_complaint_routes,
                    "prepare_compressed_complaint_image",
                    side_effect=track_prepare,
                ),
                patch.object(
                    citizen_complaint_routes,
                    "decode_rgb_image",
                    side_effect=track_decode,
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
                        **DEFAULT_DETECTION_RESULT,
                        "annotated_image": b"annotated-image",
                    },
                ),
                patch.object(
                    citizen_complaint_routes,
                    "upload_complaint_image",
                    side_effect=upload_annotated,
                ) as upload,
                patch.object(
                    complaint_service,
                    "create_citizen_complaint_record",
                    side_effect=create_record,
                ) as create,
                patch.object(
                    complaint_service,
                    "find_citizen_complaint_by_idempotency_key",
                    return_value=None,
                ),
                patch.object(
                    complaint_service,
                    "assign_complaint_by_category_and_region",
                    side_effect=assign_outside_admission,
                ) as assign,
                patch.object(
                    complaint_service,
                    "notify_administrators_of_submission",
                    side_effect=notify_outside_admission,
                ) as notify,
                patch.object(
                    complaint_service,
                    "serialize_complaint",
                    side_effect=serialize_without_image,
                ),
                patch.object(
                    complaint_service,
                    "complaint_image_response_fields",
                    side_effect=serialize_image,
                ) as serialize,
                patch.object(
                    citizen_complaint_routes,
                    "release_memory_admission",
                    side_effect=release_admission,
                ),
            ):
                result = self._run_citizen_submission(
                    body,
                    citizen={
                        "id": str(self.citizen_id),
                        "name": "Citizen",
                        "email": "citizen@example.com",
                    },
                )
        finally:
            memory_admission._global_memory_slots = original_slots

        self.assertEqual(
            result,
            {
                "complaint_id": "created",
                "image_data_uri": "data:image/png;base64,dGVzdA==",
                "photo_name": None,
            },
        )
        self.assertIsNone(body.image_data)
        self.assertEqual(len(worker_threads), 2)
        self.assertTrue(all(tid != threading.get_ident() for tid in worker_threads))
        upload.assert_called_once()
        create.assert_called_once()
        assign.assert_called_once_with(self.complaint_id)
        notify.assert_called_once()
        serialize.assert_called_once_with(self.complaint_id)

    def test_json_post_persistence_waits_for_admission_and_retry_is_idempotent(self):
        body, image_bytes = self._citizen_complaint_request()
        retry_body, _ = self._citizen_complaint_request()
        original_slots = memory_admission._global_memory_slots
        original_timeout = memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS
        memory_admission._global_memory_slots = asyncio.Semaphore(1)
        memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = 0.01
        persisted = False
        loop = None
        admission_held = None

        def create_record(**_kwargs):
            nonlocal persisted
            self.assertEqual(memory_admission._global_memory_slots._value, 0)
            persisted = True
            return SimpleNamespace(
                inserted_id=self.complaint_id,
                complaint_code="CI000001",
                department=None,
                document={},
            )

        def complete_record(*_args, **_kwargs):
            acquire = asyncio.run_coroutine_threadsafe(
                memory_admission._global_memory_slots.acquire(),
                loop,
            )
            self.assertTrue(acquire.result(timeout=1))
            loop.call_soon_threadsafe(admission_held.set)
            return {"complaint_id": "CI000001"}

        def find_existing(_citizen_id, _key):
            return self.complaint_id if persisted else None

        async def submit_and_retry():
            nonlocal loop, admission_held
            loop = asyncio.get_running_loop()
            admission_held = asyncio.Event()
            first_request = asyncio.create_task(
                citizen_complaint_routes.submit_complaint(
                    body,
                    citizen={
                        "id": str(self.citizen_id),
                        "name": "Citizen",
                        "email": "citizen@example.com",
                    },
                )
            )
            try:
                await asyncio.wait_for(admission_held.wait(), timeout=1)
                await asyncio.sleep(
                    memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS * 2
                )
                self.assertFalse(first_request.done())
            finally:
                if admission_held.is_set():
                    memory_admission._global_memory_slots.release()
            first_result = await asyncio.wait_for(first_request, timeout=1)
            await memory_admission._global_memory_slots.acquire()
            retry_request = asyncio.create_task(
                citizen_complaint_routes.submit_complaint(
                    retry_body,
                    citizen={
                        "id": str(self.citizen_id),
                        "name": "Citizen",
                        "email": "citizen@example.com",
                    },
                )
            )
            try:
                await asyncio.sleep(
                    memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS * 2
                )
                self.assertFalse(retry_request.done())
                self.assertIsNone(retry_body.image_data)
            finally:
                memory_admission._global_memory_slots.release()
            retry_result = await asyncio.wait_for(retry_request, timeout=1)
            return first_result, retry_result

        try:
            with (
                patch.object(
                    complaint_service,
                    "find_citizen_complaint_by_idempotency_key",
                    side_effect=find_existing,
                ) as find_existing_mock,
                patch.object(
                    complaint_service,
                    "citizen_complaint_response_by_idempotency_key",
                    return_value={
                        "complaint_id": "CI000001",
                        "image_data_uri": "data:image/png;base64,dGVzdA==",
                        "photo_name": None,
                    },
                ) as existing_response,
                patch.object(
                    complaint_service,
                    "create_citizen_complaint_record",
                    side_effect=create_record,
                ) as create,
                patch.object(
                    complaint_service,
                    "complete_complaint_record",
                    side_effect=complete_record,
                ) as complete,
                patch.object(
                    complaint_service,
                    "complaint_image_response_fields",
                    return_value={
                        "image_data_uri": "data:image/png;base64,dGVzdA==",
                        "photo_name": None,
                    },
                ),
                patch.object(
                    complaint_service,
                    "decode_image_data",
                    return_value=("image/png", image_bytes),
                ),
                patch.object(
                    citizen_complaint_routes,
                    "verify_civic_image",
                    return_value="civic",
                ) as verify,
                patch.object(
                    citizen_complaint_routes,
                    "detect_ai_generated_image",
                    return_value=DEFAULT_SIGHTENGINE_RESULT,
                ),
                patch.object(
                    citizen_complaint_routes,
                    "detect_issue",
                    return_value=DEFAULT_DETECTION_RESULT,
                ),
                patch.object(
                    citizen_complaint_routes,
                    "upload_complaint_image",
                    return_value=None,
                ),
            ):
                first_result, retry_result = asyncio.run(submit_and_retry())
        finally:
            memory_admission._global_memory_slots = original_slots
            memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = original_timeout

        expected = {
            "complaint_id": "CI000001",
            "image_data_uri": "data:image/png;base64,dGVzdA==",
            "photo_name": None,
        }
        self.assertEqual(first_result, expected)
        self.assertEqual(retry_result, expected)
        self.assertEqual(find_existing_mock.call_count, 4)
        create.assert_called_once()
        complete.assert_called_once()
        existing_response.assert_called_once()
        verify.assert_called_once()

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
                "create_citizen_complaint_record",
                new=create,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                self._run_citizen_submission(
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
            self._mock_citizen_image_persistence() as persistence,
        ):
            result = self._run_citizen_submission(
                body,
                citizen={
                    "id": str(self.citizen_id),
                    "name": "Citizen",
                    "email": "citizen@example.com",
                },
            )

        self.assertEqual(
            result,
            {
                "complaint_id": "created",
                "image_data_uri": "data:image/png;base64,dGVzdA==",
                "photo_name": None,
            },
        )
        self.assertEqual(
            [call[0] for call in workflow.mock_calls],
            ["verify", "sightengine", "detect"],
        )
        verification.assert_called_once_with(image_bytes, "image/png")
        sightengine.assert_called_once_with(image_bytes, "image/png")
        detection.assert_called_once()
        create, _complete, _image_fields = persistence
        create.assert_called_once()
        self.assertEqual(
            create.call_args.kwargs["ai_image_analysis"],
            build_ai_image_analysis(DEFAULT_SIGHTENGINE_RESULT),
        )
        self.assertEqual(create.call_args.kwargs["image_content_type"], "image/png")
        self.assertEqual(create.call_args.kwargs["image_bytes"], image_bytes)

    def test_json_submission_rejects_oversized_image_before_ai(self):
        encoded_image = base64.b64encode(
            b"x" * (complaint_routes.MAX_IMAGE_SIZE + 1)
        ).decode("ascii")
        body = citizen_complaint_routes.CitizenComplaintCreateRequest(
            location="Main Street",
            image_data=f"data:image/png;base64,{encoded_image}",
            idempotency_key="11111111-1111-4111-8111-111111111111",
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
                self._run_citizen_submission(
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
            idempotency_key="11111111-1111-4111-8111-111111111111",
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
                self._run_citizen_submission(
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
                        "create_citizen_complaint_record",
                        new=create,
                    ),
                ):
                    with self.assertRaises(HTTPException) as raised:
                        self._run_citizen_submission(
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
            self._mock_citizen_image_persistence() as persistence,
        ):
            result = self._run_citizen_submission(
                body,
                citizen={
                    "id": str(self.citizen_id),
                    "name": "Citizen",
                    "email": "citizen@example.com",
                },
            )

        self.assertEqual(
            result,
            {
                "complaint_id": "created",
                "image_data_uri": "data:image/png;base64,dGVzdA==",
                "photo_name": None,
            },
        )
        create, _complete, _image_fields = persistence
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
                self._run_citizen_submission(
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
                self._run_citizen_submission(
                    body,
                    citizen={"id": str(self.citizen_id)},
                )

        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn("Please try again", raised.exception.detail)
        self.assertNotIn("internal API details", raised.exception.detail)
        detection.assert_not_called()


if __name__ == "__main__":
    unittest.main()
