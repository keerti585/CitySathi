from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from io import BytesIO
from pathlib import Path
import subprocess
import sys
import threading
from types import ModuleType, SimpleNamespace
import unittest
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
    def setUp(self):
        self.previous_model = issue_detector._yolo_model
        issue_detector._yolo_model = None
        self.fake_torch = ModuleType("torch")
        self.fake_torch.get_num_threads = Mock(return_value=4)
        self.fake_torch.set_num_threads = Mock()
        self.fake_torch.inference_mode = nullcontext
        self.torch_modules = patch.dict(sys.modules, {"torch": self.fake_torch})
        self.torch_modules.start()

    def tearDown(self):
        self.torch_modules.stop()
        issue_detector._yolo_model = self.previous_model

    @staticmethod
    def _install_model(names=None):
        model = SimpleNamespace(
            names=names or {},
            predict=Mock(),
        )
        issue_detector._yolo_model = model
        return model

    def test_module_import_does_not_import_or_initialize_yolo(self):
        startup_script = """
import builtins

original_import = builtins.__import__

def reject_yolo_imports(name, *args, **kwargs):
    if name == "torch" or name == "ultralytics":
        raise AssertionError(f"Unexpected eager import: {name}")
    return original_import(name, *args, **kwargs)

builtins.__import__ = reject_yolo_imports
from app.ai import issue_detector
assert issue_detector._yolo_model is None
"""
        result = subprocess.run(
            [sys.executable, "-c", startup_script],
            cwd=Path(__file__).resolve().parent,
            capture_output=True,
            text=True,
            check=False,
        )

        self.assertEqual(result.returncode, 0, result.stderr)

    def test_concurrent_first_access_initializes_only_one_model(self):
        worker_count = 8
        start_together = threading.Barrier(worker_count)
        load_started = threading.Event()
        allow_load = threading.Event()
        model = SimpleNamespace(names={})

        def create_model(path):
            self.assertEqual(path, str(issue_detector.DETECTION_MODEL_PATH))
            load_started.set()
            if not allow_load.wait(timeout=2):
                raise TimeoutError("Test did not release model initialization.")
            return model

        yolo_factory = Mock(side_effect=create_model)
        fake_ultralytics = ModuleType("ultralytics")
        fake_ultralytics.YOLO = yolo_factory

        def get_model_after_barrier():
            start_together.wait(timeout=2)
            return issue_detector._get_yolo_model()

        with patch.dict(sys.modules, {"ultralytics": fake_ultralytics}):
            with ThreadPoolExecutor(max_workers=worker_count) as executor:
                futures = [
                    executor.submit(get_model_after_barrier)
                    for _ in range(worker_count)
                ]
                self.assertTrue(load_started.wait(timeout=2))
                allow_load.set()
                loaded_models = [future.result(timeout=3) for future in futures]

        self.assertEqual(yolo_factory.call_count, 1)
        yolo_factory.assert_called_once_with(str(issue_detector.DETECTION_MODEL_PATH))
        self.fake_torch.set_num_threads.assert_called_once_with(2)
        self.assertTrue(all(loaded is model for loaded in loaded_models))

    def test_subsequent_inference_reuses_initialized_model(self):
        model = SimpleNamespace(
            names={0: "Pothole"},
            predict=Mock(
                return_value=[
                    SimpleNamespace(boxes=FakeBoxes([0.91], [0])),
                ],
            ),
        )
        yolo_factory = Mock(return_value=model)
        fake_ultralytics = ModuleType("ultralytics")
        fake_ultralytics.YOLO = yolo_factory
        image = Image.new("RGB", (4, 3), "white")

        with patch.dict(sys.modules, {"ultralytics": fake_ultralytics}):
            first_result = issue_detector.detect_issue(image)
            second_result = issue_detector.detect_issue(image)

        yolo_factory.assert_called_once_with(str(issue_detector.DETECTION_MODEL_PATH))
        self.assertTrue(first_result["success"])
        self.assertTrue(second_result["success"])
        self.assertEqual(model.predict.call_count, 2)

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
                model = self._install_model()
                model.predict.return_value = [yolo_result]
                with (
                    patch.dict(
                        model.names,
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
        model = self._install_model({0: "Pothole"})
        model.predict.return_value = [yolo_result]

        with (
            patch.dict(model.names, {0: "Pothole"}, clear=True),
        ):
            result = issue_detector.detect_issue(
                image,
                include_annotated_image=True,
            )

        model.predict.assert_called_once_with(
            source=image,
            conf=0.25,
            verbose=False,
        )
        plot.assert_called_once_with(labels=True, conf=True)
        self.assertTrue(result["success"])
        self.assertTrue(result["is_civic"])
        self.assertEqual(result["annotated_image"][:8], b"\x89PNG\r\n\x1a\n")
        self.assertEqual(result["detected_issue"], "Pothole")
        self.assertEqual(result["confidence"], 0.91)

    def test_annotation_closes_temporary_image_and_buffer(self):
        image = Image.new("RGB", (4, 3), "white")
        yolo_result = SimpleNamespace(
            boxes=FakeBoxes([0.91], [0]),
            plot=Mock(return_value=np.zeros((3, 4, 3), dtype=np.uint8)),
        )
        model = self._install_model({0: "Pothole"})
        model.predict.return_value = [yolo_result]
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

        def create_image(array):
            self.assertEqual(array.shape, (3, 4, 3))
            temporary = TrackedImage()
            temporary_images.append(temporary)
            return temporary

        def create_buffer():
            temporary = TrackedBuffer()
            temporary_buffers.append(temporary)
            return temporary

        with (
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
        model = self._install_model()
        model.predict.return_value = [yolo_result]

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
        model = self._install_model({0: "Pothole"})
        model.predict.return_value = [yolo_result]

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
