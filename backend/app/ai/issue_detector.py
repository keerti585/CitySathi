from io import BytesIO
import logging
from pathlib import Path
import threading
from typing import Any

from PIL import Image

from app.ai.gemini_image_classifier import (
    GeminiVerificationError,
    classify_civic_image,
)
from app.services.complaint_assignment_service import (
    category_label,
    normalize_category,
)

# Model paths
MODEL_DIR = Path(__file__).resolve().parents[1] / "models"

DETECTION_MODEL_PATH = MODEL_DIR / "citysathi_yolo11n_v2.pt"

_yolo_model: Any | None = None
_yolo_model_lock = threading.Lock()
_yolo_inference_slots = threading.BoundedSemaphore(1)
YOLO_INFERENCE_TIMEOUT_SECONDS = 15


def _get_yolo_model() -> Any:
    global _yolo_model
    with _yolo_model_lock:
        if _yolo_model is None:
            import torch
            from ultralytics import YOLO

            torch.set_num_threads(max(1, min(2, torch.get_num_threads())))
            _yolo_model = YOLO(str(DETECTION_MODEL_PATH))
        return _yolo_model


class CivicImageVerificationUnavailable(RuntimeError):
    def __init__(
        self,
        message: str = "Gemini image verification is unavailable.",
        *,
        category: str = "provider_error",
        status_code: int | None = None,
    ):
        super().__init__(message)
        self.category = category
        self.status_code = status_code


logger = logging.getLogger(__name__)


class AnnotatedImageGenerationError(RuntimeError):
    pass


class YoloInferenceOverloaded(RuntimeError):
    pass


def verify_civic_image(
    image_bytes: bytes,
    mime_type: str,
    *,
    force_refresh: bool = False,
) -> str:
    try:
        if force_refresh:
            result = classify_civic_image(
                image_bytes,
                mime_type,
                force_refresh=True,
            )
        else:
            result = classify_civic_image(image_bytes, mime_type)
    except GeminiVerificationError as exc:
        raise CivicImageVerificationUnavailable(
            str(exc),
            category=exc.category,
            status_code=exc.status_code,
        ) from exc
    except Exception as exc:
        logger.error(
            "Unexpected Gemini civic-image verification exception: %s",
            type(exc).__name__,
            exc_info=True,
        )
        raise CivicImageVerificationUnavailable(
            "Gemini image verification is unavailable.",
        ) from exc

    if not isinstance(result, dict) or result.get("success") is not True:
        raise CivicImageVerificationUnavailable

    classification = result.get("classification")
    if classification not in ("civic", "non_civic", "uncertain"):
        raise CivicImageVerificationUnavailable

    return classification


def detect_issue(
    image: Image.Image,
    *,
    include_annotated_image: bool = False,
):
    if not _yolo_inference_slots.acquire(
        timeout=YOLO_INFERENCE_TIMEOUT_SECONDS
    ):
        raise YoloInferenceOverloaded(
            "AI detection is temporarily overloaded. Please try again."
        )
    try:
        model = _get_yolo_model()
        import torch

        with torch.inference_mode():
            results = model.predict(
                source=image,
                conf=0.25,
                verbose=False
            )
    finally:
        _yolo_inference_slots.release()

    detections = results[0].boxes

    if detections is None or len(detections) == 0:
        return {
            "success": False,
            "is_civic": True,
            "message": "Civic image detected, but no supported issue was identified."
        }

    # Check detections in descending confidence order and accept only a supported category.
    confidence_indices = sorted(
        range(len(detections)),
        key=lambda index: float(detections.conf[index]),
        reverse=True,
    )
    for detection_index in confidence_indices:
        class_id = int(detections.cls[detection_index])
        detection_confidence = float(detections.conf[detection_index])
        detected_issue = model.names[class_id]
        category = normalize_category(detected_issue)
        if category is not None:
            break
    else:
        return {
            "success": False,
            "is_civic": True,
            "message": "Detected issue is not supported.",
        }

    result = {
        "success": True,
        "is_civic": True,
        "category": category,
        "category_label": category_label(category),
        "detected_issue": detected_issue,
        "confidence": round(detection_confidence, 4),
    }
    if include_annotated_image:
        try:
            annotated = results[0].plot(labels=True, conf=True)
            with BytesIO() as output:
                annotated_image = Image.fromarray(annotated[:, :, ::-1].copy())
                try:
                    annotated_image.save(output, format="PNG")
                    result["annotated_image"] = output.getvalue()
                finally:
                    annotated_image.close()
        except Exception as exc:
            raise AnnotatedImageGenerationError(
                "Unable to generate the AI-annotated complaint image."
            ) from exc
    return result