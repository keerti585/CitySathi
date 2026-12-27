import unittest
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import Mock, patch

import numpy as np
from PIL import Image

from app.ai import issue_detector


class FakeBoxes:
    def __init__(self, confidences, classes):
        self.conf = np.array(confidences)
        self.cls = np.array(classes)

    def __len__(self):
        return len(self.conf)


class IssueDetectorTests(unittest.TestCase):
    def test_supported_pothole_garbage_and_streetlight_detections_are_allowed(self):
        image = Image.new("RGB", (4, 3), "white")
        supported = (
            ("Pothole", "pothole"),
            ("Garbage", "garbage"),
            ("Broken/Damaged Streetlight", "streetlight"),
        )
        for detected_issue, expected_category in supported:
            with self.subTest(detected_issue=detected_issue):
                yolo_result = SimpleNamespace(
                    boxes=FakeBoxes([0.91], [0]),
                    plot=Mock(),
                )
                with (
                    patch.object(
                        issue_detector.model,
                        "predict",
                        return_value=[yolo_result],
                    ),
                    patch.dict(
                        issue_detector.model.model.names,
                        {0: detected_issue},
                        clear=True,
                    ),
                ):
                    result = issue_detector.detect_issue(image)

                self.assertTrue(result["success"])
                self.assertEqual(result["category"], expected_category)

    def test_annotation_uses_the_existing_yolo_result(self):
        image = Image.new("RGB", (4, 3), "white")
        boxes = FakeBoxes([0.91], [0])
        plot = Mock(return_value=np.zeros((3, 4, 3), dtype=np.uint8))
        yolo_result = SimpleNamespace(boxes=boxes, plot=plot)

        with (
            patch.object(
                issue_detector.model,
                "predict",
                return_value=[yolo_result],
            ) as yolo_predict,
            patch.dict(issue_detector.model.model.names, {0: "Pothole"}, clear=True),
        ):
            result = issue_detector.detect_issue(
                image,
                include_annotated_image=True,
            )

        yolo_predict.assert_called_once_with(
            source=image,
            conf=0.25,
            verbose=False,
        )
        plot.assert_called_once_with(labels=True, conf=True)
        self.assertTrue(result["success"])
        self.assertEqual(result["annotated_image"][:8], b"\x89PNG\r\n\x1a\n")
        self.assertEqual(result["detected_issue"], "Pothole")

    def test_annotation_closes_temporary_image_and_buffer(self):
        image = Image.new("RGB", (4, 3), "white")
        yolo_result = SimpleNamespace(
            boxes=FakeBoxes([0.91], [0]),
            plot=Mock(return_value=np.zeros((3, 4, 3), dtype=np.uint8)),
        )
        temporary_images = []
        temporary_buffers = []

        class TrackedImage:
            closed = False

            def save(self, output, format):
                self.format = format
                output.write(b"annotated-png")

            def close(self):
                self.closed = True

        class TrackedBuffer(BytesIO):
            closed_for_test = False

            def close(self):
                self.closed_for_test = True
                super().close()

        def create_image(_array):
            temporary = TrackedImage()
            temporary_images.append(temporary)
            return temporary

        def create_buffer():
            temporary = TrackedBuffer()
            temporary_buffers.append(temporary)
            return temporary

        with (
            patch.object(issue_detector.model, "predict", return_value=[yolo_result]),
            patch.dict(issue_detector.model.model.names, {0: "Pothole"}, clear=True),
            patch.object(issue_detector.Image, "fromarray", side_effect=create_image),
            patch.object(issue_detector, "BytesIO", side_effect=create_buffer),
        ):
            result = issue_detector.detect_issue(
                image,
                include_annotated_image=True,
            )

        self.assertEqual(result["annotated_image"], b"annotated-png")
        self.assertEqual(temporary_images[0].format, "PNG")
        self.assertTrue(temporary_images[0].closed)
        self.assertTrue(temporary_buffers[0].closed_for_test)

    def test_no_detected_issue_does_not_create_an_annotated_image(self):
        image = Image.new("RGB", (4, 3), "white")
        plot = Mock()
        yolo_result = SimpleNamespace(boxes=FakeBoxes([], []), plot=plot)

        with (
            patch.object(issue_detector.model, "predict", return_value=[yolo_result]),
        ):
            result = issue_detector.detect_issue(
                image,
                include_annotated_image=True,
            )

        self.assertFalse(result["success"])
        self.assertNotIn("annotated_image", result)
        plot.assert_not_called()

    def test_annotation_generation_errors_are_explicit(self):
        image = Image.new("RGB", (4, 3), "white")
        yolo_result = SimpleNamespace(
            boxes=FakeBoxes([0.91], [0]),
            plot=Mock(side_effect=RuntimeError("plot failed")),
        )

        with (
            patch.object(issue_detector.model, "predict", return_value=[yolo_result]),
            patch.dict(issue_detector.model.model.names, {0: "Pothole"}, clear=True),
        ):
            with self.assertRaises(issue_detector.AnnotatedImageGenerationError):
                issue_detector.detect_issue(
                    image,
                    include_annotated_image=True,
                )

    def test_gemini_verification_returns_classification(self):
        with patch.object(
            issue_detector,
            "classify_civic_image",
            return_value={"success": True, "classification": "civic"},
        ) as classify:
            result = issue_detector.verify_civic_image(b"image", "image/png")

        self.assertEqual(result, "civic")
        classify.assert_called_once_with(b"image", "image/png")

    def test_gemini_non_civic_and_uncertain_are_not_service_failures(self):
        for classification in ("non_civic", "uncertain"):
            with self.subTest(classification=classification), patch.object(
                issue_detector,
                "classify_civic_image",
                return_value={
                    "success": True,
                    "classification": classification,
                },
            ):
                self.assertEqual(
                    issue_detector.verify_civic_image(b"image", "image/png"),
                    classification,
                )

    def test_gemini_failure_is_not_interpreted_as_non_civic(self):
        with patch.object(
            issue_detector,
            "classify_civic_image",
            return_value={"success": False, "message": "private details"},
        ):
            with self.assertRaises(
                issue_detector.CivicImageVerificationUnavailable
            ):
                issue_detector.verify_civic_image(b"image", "image/png")


if __name__ == "__main__":
    unittest.main()
