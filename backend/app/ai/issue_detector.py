from io import BytesIO
from pathlib import Path

from PIL import Image
from ultralytics import YOLO

from app.services.complaint_assignment_service import (
    category_label,
    normalize_category,
)

# Model paths
MODEL_DIR = Path(__file__).resolve().parents[1] / "models"

DETECTION_MODEL_PATH = MODEL_DIR / "citysathi_yolo11n_v2.pt"
CLASSIFIER_MODEL_PATH = MODEL_DIR / "citysathi_civic_classifier.pt"

# Load both models
classifier = YOLO(str(CLASSIFIER_MODEL_PATH))
model = YOLO(str(DETECTION_MODEL_PATH))


class AnnotatedImageGenerationError(RuntimeError):
    pass


def detect_issue(
    image: Image.Image,
    *,
    include_annotated_image: bool = False,
):

    # =====================================
    # STEP 1: CHECK CIVIC OR NON-CIVIC
    # =====================================

    classification = classifier.predict(
        source=image,
        imgsz=224,
        verbose=False
    )[0]

    class_id = classification.probs.top1
    confidence = float(classification.probs.top1conf)

    predicted_class = classifier.names[class_id].lower().replace("-", "_")

    # Reject non-civic images
    if predicted_class == "non_civic":
        return {
            "success": False,
            "is_civic": False,
            "message": "Please upload an image related to a civic issue.",
            "classification_confidence": round(confidence, 4)
        }

    # Reject unexpected classifier output
    if predicted_class != "civic":
        return {
            "success": False,
            "is_civic": None,
            "message": "Unable to verify the uploaded image. Please try another image."
        }

    # Ask for another image when civic confidence is low
    if confidence < 0.70:
        return {
            "success": False,
            "is_civic": None,
            "message": "The image is unclear. Please upload a clearer civic issue image.",
            "classification_confidence": round(confidence, 4)
        }

    # =====================================
    # STEP 2: RUN EXISTING YOLO DETECTOR
    # =====================================

    results = model.predict(
        source=image,
        conf=0.25,
        verbose=False
    )

    detections = results[0].boxes

    if detections is None or len(detections) == 0:
        return {
            "success": False,
            "is_civic": True,
            "message": "Civic image detected, but no supported issue was identified."
        }

    # Find detection with highest confidence
    best_index = int(detections.conf.argmax())

    class_id = int(detections.cls[best_index])
    detection_confidence = float(detections.conf[best_index])

    detected_issue = model.names[class_id]

    # Convert AI label into backend category
    category = normalize_category(detected_issue)

    if category is None:
        return {
            "success": False,
            "is_civic": True,
            "message": "Detected issue is not supported.",
            "detected_issue": detected_issue
        }

    result = {
        "success": True,
        "is_civic": True,
        "category": category,
        "category_label": category_label(category),
        "detected_issue": detected_issue,
        "confidence": round(detection_confidence, 4),
        "classification_confidence": round(confidence, 4)
    }
    if include_annotated_image:
        try:
            annotated = results[0].plot(labels=True, conf=True)
            annotated_image = Image.fromarray(annotated[:, :, ::-1].copy())
            output = BytesIO()
            annotated_image.save(output, format="PNG")
            result["annotated_image"] = output.getvalue()
        except Exception as exc:
            raise AnnotatedImageGenerationError(
                "Unable to generate the AI-annotated complaint image."
            ) from exc
    return result