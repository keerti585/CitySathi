import math
import os
from pathlib import Path
from typing import Any

import requests
from dotenv import load_dotenv


SIGHTENGINE_API_URL = "https://api.sightengine.com/1.0/check.json"
REQUEST_TIMEOUT = (5, 20)
AI_GENERATED_THRESHOLD = 0.80

load_dotenv(Path(__file__).resolve().parents[2] / ".env")


def detect_ai_generated_image(image_bytes: bytes, mime_type: str) -> dict[str, Any]:
    """Return the Sightengine AI-generated score without rejecting the image."""
    api_user = os.getenv("SIGHTENGINE_API_USER", "").strip()
    api_secret = os.getenv("SIGHTENGINE_API_SECRET", "").strip()
    if not api_user or not api_secret:
        return {
            "success": False,
            "ai_generated_score": None,
            "classification": "unavailable",
            "reason": "Sightengine credentials are not configured.",
        }

    try:
        response = requests.post(
            SIGHTENGINE_API_URL,
            data={
                "models": "genai",
                "api_user": api_user,
                "api_secret": api_secret,
            },
            files={"media": ("image", image_bytes, mime_type)},
            timeout=REQUEST_TIMEOUT,
        )
        response.raise_for_status()
        payload = response.json()
    except ValueError:
        return {
            "success": False,
            "ai_generated_score": None,
            "classification": "unavailable",
            "reason": "Sightengine returned invalid JSON.",
        }
    except requests.Timeout:
        return {
            "success": False,
            "ai_generated_score": None,
            "classification": "unavailable",
            "reason": "Sightengine request timed out.",
        }
    except requests.RequestException:
        return {
            "success": False,
            "ai_generated_score": None,
            "classification": "unavailable",
            "reason": "Sightengine request failed.",
        }

    image_type = payload.get("type") if isinstance(payload, dict) else None
    score = image_type.get("ai_generated") if isinstance(image_type, dict) else None
    try:
        normalized_score = float(score)
    except (TypeError, ValueError, OverflowError):
        normalized_score = math.nan
    if (
        isinstance(score, bool)
        or not isinstance(score, (int, float))
        or not math.isfinite(normalized_score)
        or not 0 <= normalized_score <= 1
    ):
        return {
            "success": False,
            "ai_generated_score": None,
            "classification": "unavailable",
            "reason": "Sightengine returned an invalid AI-generated score.",
        }

    classification = (
        "ai_generated"
        if normalized_score >= AI_GENERATED_THRESHOLD
        else "likely_real"
    )
    return {
        "success": True,
        "ai_generated_score": normalized_score,
        "classification": classification,
        "reason": (
            f"AI-generated score {normalized_score:.2f} "
            f"{'meets' if classification == 'ai_generated' else 'is below'} "
            f"the {AI_GENERATED_THRESHOLD:.2f} threshold; classified as {classification}."
        ),
    }


def build_ai_image_analysis(result: Any) -> dict[str, Any]:
    """Build the complaint metadata, requiring review when verification is unavailable."""
    score = result.get("ai_generated_score") if isinstance(result, dict) else None
    try:
        normalized_score = float(score)
    except (TypeError, ValueError, OverflowError):
        normalized_score = math.nan

    if (
        not isinstance(result, dict)
        or result.get("success") is not True
        or isinstance(score, bool)
        or not isinstance(score, (int, float))
        or not math.isfinite(normalized_score)
        or not 0 <= normalized_score <= 1
    ):
        return {
            "provider": "Sightengine",
            "ai_generated_score": None,
            "classification": "unavailable",
            "review_required": True,
            "verification_status": "unavailable",
        }

    classification = (
        "ai_generated"
        if normalized_score >= AI_GENERATED_THRESHOLD
        else "likely_real"
    )
    return {
        "provider": "Sightengine",
        "ai_generated_score": normalized_score,
        "classification": classification,
        "review_required": classification == "ai_generated",
        "verification_status": "completed",
    }
