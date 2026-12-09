import threading
from PIL import Image
from pathlib import Path

# Model path
MODEL_PATH = (
    Path(__file__).resolve().parents[1]
    / "models"
    / "citysathi_yolo11n_v2.pt"
)

# Map AI detection labels to backend categories
CATEGORY_MAPPING = {
    "potholes": "pothole",
    "broken_street_lights": "streetlight",
    "waterlogging": "water_issue",
    "overflowing bin": "garbage",
    "illegal dumping": "garbage"
}

_model = None
_model_lock = threading.Lock()
_inference_lock = threading.Lock()


def _load_model():
    from ultralytics import YOLO

    return YOLO(str(MODEL_PATH))


def _get_model():
    global _model

    if _model is not None:
        return _model

    with _model_lock:
        if _model is None:
            _model = _load_model()

    return _model


def detect_issue(image: Image.Image):
    model = _get_model()
    with _inference_lock:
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
    category = CATEGORY_MAPPING.get(
        str(detected_issue).strip().casefold()
    )

    if category is None:
        return {
            "success": False,
            "message": "Detected issue is not supported",
            "detected_issue": detected_issue
        }

    return {
        "success": True,
        "category": category,
        "detected_issue": detected_issue,
        "confidence": round(confidence, 4)
    }