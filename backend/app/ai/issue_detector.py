from ultralytics import YOLO
from PIL import Image
from pathlib import Path

from app.services.complaint_assignment_service import (
    category_label,
    normalize_category,
)

# Model path
MODEL_PATH = (
    Path(__file__).resolve().parents[1]
    / "models"
    / "citysathi_yolo11n_v2.pt"
)

# Load the trained model
model = YOLO(str(MODEL_PATH))

def detect_issue(image: Image.Image):

    results = model.predict(
        source=image,
        conf=0.25,
        verbose=False
    )

    detections = results[0].boxes

    if detections is None or len(detections) == 0:
        return {
            "success": False,
            "message": "No civic issue detected"
        }

    # Find detection with highest confidence
    best_index = int(detections.conf.argmax())

    class_id = int(detections.cls[best_index])
    confidence = float(detections.conf[best_index])

    detected_issue = model.names[class_id]

    # Convert AI label into backend category
    category = normalize_category(detected_issue)

    if category is None:
        return {
            "success": False,
            "message": "Detected issue is not supported",
            "detected_issue": detected_issue
        }

    return {
        "success": True,
        "category": category,
        "category_label": category_label(category),
        "detected_issue": detected_issue,
        "confidence": round(confidence, 4)
    }