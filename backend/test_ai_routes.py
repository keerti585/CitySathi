import asyncio
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi import HTTPException

from app.ai import ai_routes, issue_detector
from app.ai.issue_detector import CivicImageVerificationUnavailable


class FakeImageUpload:
    def __init__(self, image_bytes, content_type="image/jpeg"):
        self.image_bytes = image_bytes
        self.content_type = content_type

    async def read(self):
        return self.image_bytes


class AIDetectionRouteTests(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        test_images = Path(__file__).parent / "test_images"
        cls.civic_image = (test_images / "streetlight.jpg").read_bytes()
        cls.non_civic_image = (test_images / "Image3.jpeg").read_bytes()

    async def test_civic_image_is_verified_before_yolo_detection(self):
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
        detect = Mock(return_value=detection)
        workflow.attach_mock(classify, "classify")
        workflow.attach_mock(detect, "detect")

        with (
            patch.object(issue_detector, "classify_civic_image", new=classify),
            patch.object(ai_routes, "detect_issue", new=detect),
        ):
            result = await ai_routes.detect_civic_issue(
                FakeImageUpload(self.civic_image)
            )

        self.assertEqual(result, detection)
        self.assertEqual(
            [call[0] for call in workflow.mock_calls],
            ["classify", "detect"],
        )
        classify.assert_called_once_with(self.civic_image, "image/jpeg")
        detect.assert_called_once()

    async def test_non_civic_image_is_rejected_without_yolo(self):
        detect = Mock()
        with (
            patch.object(
                issue_detector,
                "classify_civic_image",
                return_value={
                    "success": True,
                    "classification": "non_civic",
                },
            ),
            patch.object(ai_routes, "detect_issue", new=detect),
        ):
            result = await ai_routes.detect_civic_issue(
                FakeImageUpload(self.non_civic_image)
            )

        self.assertFalse(result["success"])
        self.assertFalse(result["is_civic"])
        self.assertIn("does not show a visible civic issue", result["message"])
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
