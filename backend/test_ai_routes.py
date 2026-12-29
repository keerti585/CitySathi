import asyncio
import unittest
from io import BytesIO
from pathlib import Path
from unittest.mock import Mock, call, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from PIL import Image

from app.ai import ai_routes, issue_detector
from app.ai.issue_detector import CivicImageVerificationUnavailable


class FakeImageUpload:
    def __init__(self, image_bytes, content_type="image/jpeg"):
        self.image_bytes = image_bytes
        self.content_type = content_type
        self.read_sizes = []

    async def read(self, size=-1):
        self.read_sizes.append(size)
        return self.image_bytes if size < 0 else self.image_bytes[:size]


class AIDetectionRouteTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        test_images = Path(__file__).parent / "test_images"
        cls.civic_image = (test_images / "streetlight.jpg").read_bytes()
        cls.non_civic_image = (test_images / "Image3.jpeg").read_bytes()

    def test_detect_endpoint_returns_manual_review_result(self):
        app = FastAPI()
        app.include_router(ai_routes.router)
        processed_image, content_type, _ = (
            ai_routes.prepare_compressed_complaint_image(self.civic_image)
        )
        detection = {
            "success": True,
            "is_civic": True,
            "detected_issue": "pothole",
            "category": "pothole",
            "confidence": 0.91,
        }
        sightengine = Mock(
            return_value={
                "success": False,
                "classification": "unavailable",
                "failure_category": "timeout",
            }
        )
        with (
            patch.object(
                issue_detector,
                "classify_civic_image",
                return_value={"success": True, "classification": "civic"},
            ),
            patch.object(
                ai_routes,
                "detect_ai_generated_image",
                new=sightengine,
            ),
            patch.object(ai_routes, "detect_issue", return_value=detection),
            TestClient(app) as client,
        ):
            response = client.post(
                "/api/ai/detect",
                files={
                    "file": (
                        "issue.jpg",
                        self.civic_image,
                        "image/jpeg",
                    ),
                },
            )
            retry_response = client.post(
                "/api/ai/detect?retry=true",
                files={
                    "file": (
                        "issue.jpg",
                        self.civic_image,
                        "image/jpeg",
                    ),
                },
            )

        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()["success"])
        self.assertEqual(
            response.json()["ai_image_classification"],
            "unavailable",
        )
        self.assertTrue(response.json()["ai_image_review_required"])
        self.assertEqual(retry_response.status_code, 200)
        self.assertEqual(
            sightengine.call_args_list,
            [
                call(processed_image, content_type),
                call(
                    processed_image,
                    content_type,
                    force_refresh=True,
                ),
            ],
        )

    async def test_civic_image_is_verified_before_yolo_detection(self):
        expected_image, expected_type, _ = (
            ai_routes.prepare_compressed_complaint_image(self.civic_image)
        )
        detection = {
            "success": True,
            "is_civic": True,
            "detected_issue": "broken_street_lights",
            "category": "streetlight",
            "confidence": 0.91,
        }
        workflow = Mock()
        classify = Mock(
            return_value={"success": True, "classification": "civic"}
        )
        sightengine = Mock(
            return_value={
                "success": True,
                "ai_generated_score": 0.24,
                "classification": "likely_real",
            }
        )
        detect = Mock(return_value=detection)
        workflow.attach_mock(classify, "classify")
        workflow.attach_mock(sightengine, "sightengine")
        workflow.attach_mock(detect, "detect")

        with (
            patch.object(issue_detector, "classify_civic_image", new=classify),
            patch.object(ai_routes, "detect_ai_generated_image", new=sightengine),
            patch.object(ai_routes, "detect_issue", new=detect),
        ):
            result = await ai_routes.detect_civic_issue(
                FakeImageUpload(self.civic_image)
            )

        self.assertEqual(result["success"], detection["success"])
        self.assertEqual(result["ai_generated_score"], 0.24)
        self.assertEqual(result["ai_image_classification"], "likely_real")
        self.assertFalse(result["ai_image_review_required"])
        self.assertEqual(
            [call[0] for call in workflow.mock_calls],
            ["classify", "sightengine", "detect"],
        )
        classify.assert_called_once_with(expected_image, expected_type)
        sightengine.assert_called_once_with(expected_image, expected_type)
        detect.assert_called_once()

    async def test_all_preview_verification_uses_the_processed_image(self):
        source = BytesIO()
        Image.new("RGB", (1920, 1200), "blue").save(
            source,
            format="JPEG",
            quality=95,
        )
        original = source.getvalue()
        expected_bytes, expected_type, _ = (
            ai_routes.prepare_compressed_complaint_image(original)
        )
        verification = Mock(return_value="civic")
        sightengine = Mock(
            return_value={
                "success": True,
                "ai_generated_score": 0.15,
                "classification": "likely_real",
            }
        )
        detection = Mock(return_value={"success": True})

        with (
            patch.object(ai_routes, "verify_civic_image", new=verification),
            patch.object(ai_routes, "detect_ai_generated_image", new=sightengine),
            patch.object(ai_routes, "detect_issue", new=detection),
        ):
            await ai_routes.detect_civic_issue(FakeImageUpload(original))

        verification.assert_called_once_with(expected_bytes, expected_type)
        sightengine.assert_called_once_with(expected_bytes, expected_type)
        detection.assert_called_once()
        self.assertEqual(detection.call_args.args[0].size, (1920, 1200))
        self.assertEqual(expected_bytes, original)

    async def test_preview_accepts_image_at_five_mib_limit(self):
        image_bytes = self.civic_image + b"\0" * (
            ai_routes.MAX_IMAGE_BYTES - len(self.civic_image)
        )
        upload = FakeImageUpload(image_bytes)
        verification = Mock(return_value="civic")
        sightengine = Mock(
            return_value={
                "success": True,
                "ai_generated_score": 0.15,
                "classification": "likely_real",
            }
        )
        detection = Mock(return_value={"success": True, "is_civic": True})

        with (
            patch.object(
                ai_routes,
                "prepare_compressed_complaint_image",
                return_value=(self.civic_image, "image/jpeg", "image.jpg"),
            ) as prepare,
            patch.object(ai_routes, "verify_civic_image", new=verification),
            patch.object(ai_routes, "detect_ai_generated_image", new=sightengine),
            patch.object(ai_routes, "detect_issue", new=detection),
        ):
            result = await ai_routes.detect_civic_issue(upload)

        self.assertTrue(result["success"])
        self.assertEqual(upload.read_sizes, [ai_routes.MAX_IMAGE_BYTES + 1])
        prepare.assert_called_once_with(image_bytes)
        verification.assert_called_once()
        sightengine.assert_called_once()
        detection.assert_called_once()

    async def test_oversized_preview_is_rejected_before_image_processing_or_ai(self):
        image_bytes = b"x" * (ai_routes.MAX_IMAGE_BYTES + 1)
        upload = FakeImageUpload(image_bytes)
        verification = Mock()
        sightengine = Mock()
        detection = Mock()

        with (
            patch.object(ai_routes, "prepare_compressed_complaint_image") as prepare,
            patch.object(ai_routes, "verify_civic_image", new=verification),
            patch.object(ai_routes, "detect_ai_generated_image", new=sightengine),
            patch.object(ai_routes, "detect_issue", new=detection),
        ):
            with self.assertRaises(HTTPException) as raised:
                await ai_routes.detect_civic_issue(upload)

        self.assertEqual(raised.exception.status_code, 413)
        self.assertIn("5 MiB", raised.exception.detail)
        self.assertEqual(upload.read_sizes, [ai_routes.MAX_IMAGE_BYTES + 1])
        prepare.assert_not_called()
        verification.assert_not_called()
        sightengine.assert_not_called()
        detection.assert_not_called()

    async def test_sightengine_blocks_at_threshold_and_allows_below(self):
        for score in (0.96, 0.80, 0.79):
            with self.subTest(score=score):
                sightengine = Mock(
                    return_value={
                        "success": True,
                        "ai_generated_score": score,
                        "classification": "unverified",
                    }
                )
                detection = Mock(
                    return_value={"success": True, "is_civic": True}
                )
                with (
                    patch.object(
                        issue_detector,
                        "classify_civic_image",
                        return_value={
                            "success": True,
                            "classification": "civic",
                        },
                    ),
                    patch.object(
                        ai_routes,
                        "detect_ai_generated_image",
                        new=sightengine,
                    ),
                    patch.object(ai_routes, "detect_issue", new=detection),
                ):
                    if score >= 0.80:
                        with self.assertRaises(HTTPException) as raised:
                            await ai_routes.detect_civic_issue(
                                FakeImageUpload(self.civic_image)
                            )
                        self.assertEqual(raised.exception.status_code, 422)
                        self.assertEqual(
                            raised.exception.detail,
                            "AI-generated image detected. Please upload a genuine "
                            "photograph of the actual civic issue.",
                        )
                        detection.assert_not_called()
                    else:
                        result = await ai_routes.detect_civic_issue(
                            FakeImageUpload(self.civic_image)
                        )
                        self.assertEqual(
                            result["ai_image_classification"],
                            "likely_real",
                        )
                        self.assertFalse(result["ai_image_review_required"])
                        self.assertEqual(result["ai_generated_score"], score)
                        detection.assert_called_once()

    async def test_sightengine_unavailable_allows_yolo_with_manual_review(self):
        sightengine = Mock(
            return_value={
                "success": False,
                "classification": "unavailable",
                "failure_category": "timeout",
            }
        )
        detection = Mock(
            return_value={
                "success": True,
                "is_civic": True,
                "detected_issue": "pothole",
                "category": "pothole",
                "confidence": 0.91,
            }
        )
        with (
            patch.object(
                issue_detector,
                "classify_civic_image",
                return_value={
                    "success": True,
                    "classification": "civic",
                },
            ),
            patch.object(
                ai_routes,
                "detect_ai_generated_image",
                new=sightengine,
            ),
            patch.object(ai_routes, "detect_issue", new=detection),
        ):
            result = await ai_routes.detect_civic_issue(
                FakeImageUpload(self.civic_image)
            )

        self.assertTrue(result["success"])
        self.assertEqual(result["ai_image_classification"], "unavailable")
        self.assertEqual(
            result["ai_image_verification_status"],
            "unavailable",
        )
        self.assertTrue(result["ai_image_review_required"])
        self.assertIsNone(result["ai_generated_score"])
        sightengine.assert_called_once()
        detection.assert_called_once()

    async def test_unexpected_sightengine_exception_is_not_suppressed(self):
        detection = Mock()
        with (
            patch.object(
                issue_detector,
                "classify_civic_image",
                return_value={"success": True, "classification": "civic"},
            ),
            patch.object(
                ai_routes,
                "detect_ai_generated_image",
                side_effect=RuntimeError("unexpected detector error"),
            ),
            patch.object(ai_routes, "detect_issue", new=detection),
        ):
            with self.assertRaises(HTTPException) as raised:
                await ai_routes.detect_civic_issue(
                    FakeImageUpload(self.civic_image)
                )

        self.assertEqual(raised.exception.status_code, 500)
        self.assertNotIn(
            "unexpected detector error",
            raised.exception.detail,
        )
        detection.assert_not_called()

    async def test_non_civic_image_is_rejected_without_yolo(self):
        detect = Mock()
        sightengine = Mock()
        with (
            patch.object(
                issue_detector,
                "classify_civic_image",
                return_value={
                    "success": True,
                    "classification": "non_civic",
                },
            ),
            patch.object(
                ai_routes,
                "detect_ai_generated_image",
                new=sightengine,
            ),
            patch.object(ai_routes, "detect_issue", new=detect),
        ):
            result = await ai_routes.detect_civic_issue(
                FakeImageUpload(self.non_civic_image)
            )

        self.assertFalse(result["success"])
        self.assertFalse(result["is_civic"])
        self.assertIn("does not show a visible civic issue", result["message"])
        sightengine.assert_not_called()
        detect.assert_not_called()

    async def test_uncertain_image_does_not_call_yolo(self):
        detect = Mock()
        with (
            patch.object(
                issue_detector,
                "classify_civic_image",
                return_value={
                    "success": True,
                    "classification": "uncertain",
                },
            ),
            patch.object(ai_routes, "detect_issue", new=detect),
        ):
            result = await ai_routes.detect_civic_issue(
                FakeImageUpload(self.non_civic_image)
            )

        self.assertFalse(result["success"])
        self.assertIsNone(result["is_civic"])
        self.assertIn("clearer image", result["message"])
        detect.assert_not_called()

    async def test_verification_failure_is_retryable_and_does_not_call_yolo(self):
        detect = Mock()
        with (
            patch.object(
                issue_detector,
                "classify_civic_image",
                return_value={"success": False},
            ),
            patch.object(ai_routes, "detect_issue", new=detect),
        ):
            with self.assertRaises(HTTPException) as raised:
                await ai_routes.detect_civic_issue(
                    FakeImageUpload(self.non_civic_image)
                )

        self.assertEqual(raised.exception.status_code, 503)
        self.assertIn("Please try again", raised.exception.detail)
        detect.assert_not_called()

    async def test_retry_forces_fresh_gemini_and_sightengine_requests(self):
        verification = Mock(return_value="civic")
        sightengine = Mock(
            return_value={
                "success": True,
                "ai_generated_score": 0.15,
                "classification": "likely_real",
            }
        )
        detection = Mock(
            return_value={
                "success": True,
                "is_civic": True,
                "detected_issue": "pothole",
                "category": "pothole",
                "confidence": 0.91,
            }
        )
        with (
            patch.object(ai_routes, "verify_civic_image", new=verification),
            patch.object(
                ai_routes,
                "detect_ai_generated_image",
                new=sightengine,
            ),
            patch.object(ai_routes, "detect_issue", new=detection),
        ):
            await ai_routes.detect_civic_issue(
                FakeImageUpload(self.civic_image),
                retry=True,
            )

        verification.assert_called_once_with(
            ai_routes.prepare_compressed_complaint_image(self.civic_image)[0],
            "image/jpeg",
            force_refresh=True,
        )
        sightengine.assert_called_once_with(
            ai_routes.prepare_compressed_complaint_image(self.civic_image)[0],
            "image/jpeg",
            force_refresh=True,
        )

    async def test_gemini_quota_failure_returns_specific_retryable_response(self):
        detect = Mock()
        with patch.object(
            ai_routes,
            "verify_civic_image",
            side_effect=CivicImageVerificationUnavailable(
                "Gemini quota or rate limit was reached.",
                category="quota",
                status_code=429,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                await ai_routes.detect_civic_issue(
                    FakeImageUpload(self.civic_image)
                )

        self.assertEqual(raised.exception.status_code, 429)
        self.assertIn("quota", raised.exception.detail.lower())
        detect.assert_not_called()

    async def test_gemini_timeout_failure_returns_gateway_timeout(self):
        detect = Mock()
        with patch.object(
            ai_routes,
            "verify_civic_image",
            side_effect=CivicImageVerificationUnavailable(
                "Gemini verification timed out.",
                category="timeout",
                status_code=408,
            ),
        ):
            with self.assertRaises(HTTPException) as raised:
                await ai_routes.detect_civic_issue(
                    FakeImageUpload(self.civic_image)
                )

        self.assertEqual(raised.exception.status_code, 504)
        self.assertIn("timed out", raised.exception.detail.lower())
        detect.assert_not_called()

    async def test_verification_exception_is_retryable_and_does_not_call_yolo(self):
        detect = Mock()
        with (
            patch.object(
                issue_detector,
                "classify_civic_image",
                side_effect=TimeoutError("private internal details"),
            ),
            patch.object(ai_routes, "detect_issue", new=detect),
        ):
            with self.assertRaises(HTTPException) as raised:
                await ai_routes.detect_civic_issue(
                    FakeImageUpload(self.non_civic_image)
                )

        self.assertEqual(raised.exception.status_code, 503)
        self.assertNotIn("private internal details", raised.exception.detail)
        detect.assert_not_called()


if __name__ == "__main__":
    unittest.main()
