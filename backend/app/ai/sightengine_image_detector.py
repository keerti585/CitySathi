import hashlib
import logging
import math
import os
import threading
import time
from collections import OrderedDict
from pathlib import Path
from typing import Any

import requests
from dotenv import load_dotenv


SIGHTENGINE_API_URL = "https://api.sightengine.com/1.0/check.json"
REQUEST_TIMEOUT = (5, 20)
AI_GENERATED_THRESHOLD = 0.80
RESULT_CACHE_TTL_SECONDS = 300
FAILURE_CACHE_TTL_SECONDS = 30
RESULT_CACHE_MAX_ENTRIES = 128
SIGHTENGINE_CONCURRENT_LIMIT = 2
SIGHTENGINE_WAIT_TIMEOUT_SECONDS = 10
_sightengine_slots = threading.BoundedSemaphore(SIGHTENGINE_CONCURRENT_LIMIT)

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

logger = logging.getLogger(__name__)
_result_cache: OrderedDict[
    tuple[bytes, bytes], tuple[float, dict[str, Any]]
] = OrderedDict()
_result_cache_lock = threading.Lock()


class SightengineVerificationOverloaded(RuntimeError):
    pass


def _unavailable_result(
    category: str,
    reason: str,
    *,
    status_code: int | None = None,
    cache_key: tuple[bytes, bytes] | None = None,
) -> dict[str, Any]:
    if category == "missing_credentials":
        logger.warning(
            "Sightengine verification unavailable: configure "
            "SIGHTENGINE_API_USER and SIGHTENGINE_API_SECRET."
        )
    elif category == "authentication":
        logger.warning(
            "Sightengine rejected credentials; verify "
            "SIGHTENGINE_API_USER and SIGHTENGINE_API_SECRET%s",
            f" (status={status_code})" if status_code is not None else "",
        )
    else:
        logger.warning(
            "Sightengine verification unavailable: category=%s%s",
            category,
            f", status={status_code}" if status_code is not None else "",
        )
    result = {
        "success": False,
        "ai_generated_score": None,
        "classification": "unavailable",
        "failure_category": category,
        "reason": reason,
    }
    if cache_key is not None:
        _cache_result(cache_key, result, FAILURE_CACHE_TTL_SECONDS)
    return result


def _error_category(payload: dict[str, Any]) -> str:
    error = payload.get("error")
    if isinstance(error, dict):
        error_text = " ".join(
            str(error.get(key, ""))
            for key in ("type", "code", "message")
        ).lower()
    else:
        error_text = str(error or "").lower()

    if any(
        marker in error_text
        for marker in (
            "auth",
            "credential",
            "api_user",
            "api_secret",
            "unauthorized",
            "user",
            "secret",
            "api key",
            "invalid key",
        )
    ):
        return "authentication"
    if any(
        marker in error_text
        for marker in ("quota", "usage", "rate", "limit", "credit", "balance")
    ):
        return "quota"
    return "provider_error"


def _cache_key(
    image_bytes: bytes,
    mime_type: str,
    api_user: str,
    api_secret: str,
) -> tuple[bytes, bytes]:
    image_digest = hashlib.sha256()
    image_digest.update(mime_type.encode("utf-8"))
    image_digest.update(b"\0")
    image_digest.update(image_bytes)
    credential_digest = hashlib.sha256(
        api_user.encode("utf-8") + b"\0" + api_secret.encode("utf-8")
    ).digest()
    return image_digest.digest(), credential_digest


def _cached_result(key: tuple[bytes, bytes]) -> dict[str, Any] | None:
    now = time.monotonic()
    with _result_cache_lock:
        cached = _result_cache.get(key)
        if cached is None:
            return None
        expires_at, result = cached
        if expires_at <= now:
            del _result_cache[key]
            return None
        _result_cache.move_to_end(key)
        return result.copy()


def _cache_result(
    key: tuple[bytes, bytes],
    result: dict[str, Any],
    ttl_seconds: int = RESULT_CACHE_TTL_SECONDS,
) -> None:
    with _result_cache_lock:
        _result_cache[key] = (
            time.monotonic() + ttl_seconds,
            result.copy(),
        )
        _result_cache.move_to_end(key)
        while len(_result_cache) > RESULT_CACHE_MAX_ENTRIES:
            _result_cache.popitem(last=False)


def detect_ai_generated_image(
    image_bytes: bytes,
    mime_type: str,
    *,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Return Sightengine's score, or an explicit unavailable result."""
    api_user = os.getenv("SIGHTENGINE_API_USER", "").strip()
    api_secret = os.getenv("SIGHTENGINE_API_SECRET", "").strip()
    if not api_user or not api_secret:
        return _unavailable_result(
            "missing_credentials",
            "Set SIGHTENGINE_API_USER and SIGHTENGINE_API_SECRET.",
        )

    cache_key = _cache_key(image_bytes, mime_type, api_user, api_secret)
    if not force_refresh:
        cached_result = _cached_result(cache_key)
        if cached_result is not None:
            return cached_result

    if not _sightengine_slots.acquire(
        timeout=SIGHTENGINE_WAIT_TIMEOUT_SECONDS
    ):
        raise SightengineVerificationOverloaded(
            "Sightengine verification is temporarily overloaded. "
            "Please try again."
        )

    try:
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
        except requests.Timeout:
            return _unavailable_result(
                "timeout",
                "Sightengine request timed out.",
                cache_key=cache_key,
            )
        except requests.ConnectionError:
            return _unavailable_result(
                "network",
                "Sightengine network request failed.",
                cache_key=cache_key,
            )
        except requests.RequestException:
            return _unavailable_result(
                "network",
                "Sightengine request failed.",
                cache_key=cache_key,
            )
    finally:
        _sightengine_slots.release()

    status_code = getattr(response, "status_code", None)
    if not isinstance(status_code, int):
        return _unavailable_result(
            "invalid_response",
            "Sightengine returned an invalid HTTP response.",
            cache_key=cache_key,
        )
    if status_code >= 400:
        if status_code in (401, 403):
            category, reason = (
                "authentication",
                "Sightengine rejected credentials; verify "
                "SIGHTENGINE_API_USER and SIGHTENGINE_API_SECRET.",
            )
        elif status_code in (402, 429):
            category, reason = (
                "quota",
                "Sightengine account quota or rate limit was reached.",
            )
        elif status_code == 408:
            category, reason = "timeout", "Sightengine request timed out."
        else:
            category, reason = (
                "provider_error",
                "Sightengine returned an unsuccessful HTTP response.",
            )
        return _unavailable_result(
            category,
            reason,
            status_code=status_code,
            cache_key=cache_key,
        )

    try:
        payload = response.json()
    except ValueError:
        return _unavailable_result(
            "invalid_response",
            "Sightengine returned invalid JSON.",
            status_code=status_code,
            cache_key=cache_key,
        )

    if not isinstance(payload, dict):
        return _unavailable_result(
            "invalid_response",
            "Sightengine returned an unexpected response.",
            status_code=status_code,
            cache_key=cache_key,
        )
    if payload.get("status") != "success":
        category = (
            _error_category(payload)
            if payload.get("status") == "failure"
            else "invalid_response"
        )
        return _unavailable_result(
            category,
            "Sightengine could not verify the image.",
            status_code=status_code,
            cache_key=cache_key,
        )

    image_type = payload.get("type")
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
        return _unavailable_result(
            "invalid_response",
            "Sightengine returned an invalid AI-generated score.",
            status_code=status_code,
            cache_key=cache_key,
        )

    classification = (
        "ai_generated"
        if normalized_score >= AI_GENERATED_THRESHOLD
        else "likely_real"
    )
    result = {
        "success": True,
        "ai_generated_score": normalized_score,
        "classification": classification,
        "reason": (
            f"AI-generated score {normalized_score:.2f} "
            f"{'meets' if classification == 'ai_generated' else 'is below'} "
            f"the {AI_GENERATED_THRESHOLD:.2f} threshold; classified as {classification}."
        ),
    }
    _cache_result(cache_key, result)
    return result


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
