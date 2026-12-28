import os
import json
import hashlib
import logging
import threading
import time
from collections import OrderedDict
from pathlib import Path

from dotenv import load_dotenv
from google import genai
from google.genai import types


# Load the backend environment regardless of the process working directory.
load_dotenv(Path(__file__).resolve().parents[2] / ".env")

API_KEY = os.getenv("GEMINI_API_KEY")

MODEL_NAME = "gemini-3.5-flash-lite"
RESULT_CACHE_TTL_SECONDS = 300
RESULT_CACHE_MAX_ENTRIES = 64
MAX_RESULT_CACHE_ENTRY_BYTES = 4096
# This limits the serialized result payload, not the cache entry's Python memory.
_result_cache: OrderedDict[tuple[bytes, bytes], tuple[float, dict]] = OrderedDict()
_result_cache_lock = threading.Lock()
GEMINI_CONCURRENT_LIMIT = 2
GEMINI_WAIT_TIMEOUT_SECONDS = 10
GEMINI_REQUEST_TIMEOUT_MS = 30_000
_gemini_slots = threading.BoundedSemaphore(GEMINI_CONCURRENT_LIMIT)
logger = logging.getLogger(__name__)


class GeminiVerificationOverloaded(RuntimeError):
    pass


class GeminiVerificationError(RuntimeError):
    def __init__(
        self,
        category: str,
        message: str,
        *,
        status_code: int | None = None,
    ):
        super().__init__(message)
        self.category = category
        self.status_code = status_code


def _create_client(api_key: str | None):
    if not api_key:
        return None
    return genai.Client(
        api_key=api_key,
        http_options=types.HttpOptions(timeout=GEMINI_REQUEST_TIMEOUT_MS),
    )


client = _create_client(API_KEY)


def _cache_key(image_bytes: bytes, mime_type: str) -> tuple[bytes, bytes]:
    image_digest = hashlib.sha256()
    image_digest.update(mime_type.encode("utf-8"))
    image_digest.update(b"\0")
    image_digest.update(image_bytes)
    config_digest = hashlib.sha256(
        MODEL_NAME.encode("utf-8")
        + b"\0"
        + (API_KEY or "").encode("utf-8")
    ).digest()
    return image_digest.digest(), config_digest


def _get_cached_result(key: tuple[bytes, bytes]) -> dict | None:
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


def _cache_result(key: tuple[bytes, bytes], result: dict) -> None:
    reason = result.get("reason")
    confidence = result.get("confidence")
    if (
        set(result) != {"success", "classification", "reason", "confidence"}
        or result.get("success") is not True
        or result.get("classification") not in ("civic", "non_civic", "uncertain")
        or not isinstance(reason, str)
        or len(reason) > MAX_RESULT_CACHE_ENTRY_BYTES
        or isinstance(confidence, bool)
        or not isinstance(confidence, (int, float))
    ):
        return
    try:
        serialized_size = len(
            json.dumps(result, separators=(",", ":")).encode("utf-8")
        )
    except (TypeError, ValueError, OverflowError):
        return
    if serialized_size > MAX_RESULT_CACHE_ENTRY_BYTES:
        return

    with _result_cache_lock:
        _result_cache[key] = (time.monotonic() + RESULT_CACHE_TTL_SECONDS, result.copy())
        _result_cache.move_to_end(key)
        while len(_result_cache) > RESULT_CACHE_MAX_ENTRIES:
            _result_cache.popitem(last=False)

def _provider_error_category(exc: Exception) -> tuple[str, int | None]:
    status_code = getattr(exc, "status_code", None)
    if status_code is None:
        status_code = getattr(exc, "code", None)
    if isinstance(status_code, str):
        try:
            status_code = int(status_code)
        except (TypeError, ValueError):
            status_code = None

    message = str(exc).lower()
    if status_code in (401, 403) or any(
        marker in message
        for marker in ("api key", "unauthorized", "permission denied", "invalid api")
    ):
        return "authentication", status_code
    if status_code in (429, 402) or any(
        marker in message
        for marker in ("quota", "rate limit", "resource exhausted", "too many requests")
    ):
        return "quota", status_code
    if status_code == 408 or isinstance(exc, TimeoutError) or "timed out" in message:
        return "timeout", status_code
    if status_code == 404 or "not found" in message or "model" in message and "not supported" in message:
        return "model_unavailable", status_code
    return "provider_error", status_code


def classify_civic_image(
    image_bytes: bytes,
    mime_type: str,
    *,
    force_refresh: bool = False,
):
    """
    Classifies an uploaded image as civic, non_civic or uncertain.
    """
    if client is None:
        raise GeminiVerificationError(
            "missing_credentials",
            "Gemini API key is not configured.",
        )

    cache_key = _cache_key(image_bytes, mime_type)
    if not force_refresh:
        cached_result = _get_cached_result(cache_key)
        if cached_result is not None:
            return cached_result

    if not _gemini_slots.acquire(timeout=GEMINI_WAIT_TIMEOUT_SECONDS):
        raise GeminiVerificationOverloaded(
            "Gemini verification is temporarily overloaded. Please try again."
        )

    prompt = """
    You are an image classification system for CitySathi,
    a smart city complaint management application.

    Examine the uploaded image carefully.

    A CIVIC image must show a visible public infrastructure
    problem that citizens can report.

    Examples of civic issues:
    - Potholes and damaged roads
    - Overflowing garbage bins and illegal dumping
    - Broken or damaged streetlights

    NON-CIVIC examples:
    - Animals and pets
    - Food
    - Selfies and portraits
    - Religious images
    - Vehicles without a visible civic issue
    - Nature and landscapes
    - Random objects
    - Memes and unrelated screenshots

    Rules:
    1. Do not assume an image is civic just because it shows
       a road, building or public place.
    2. A visible civic problem must be present.
    3. If the image is unclear or insufficient to decide,
       classify it as uncertain.
    4. Never invent a civic issue that is not visible.

    Return only JSON with these fields:

    {
        "classification": "civic / non_civic / uncertain",
        "reason": "Short explanation",
        "confidence": 0.0
    }
    """

    try:
        try:
            response = client.models.generate_content(
                model=MODEL_NAME,
                contents=[
                    types.Part.from_text(text=prompt),
                    types.Part.from_bytes(
                        data=image_bytes,
                        mime_type=mime_type
                    )
                ],
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    temperature=0
                )
            )

            result = json.loads(response.text)

            classification = result.get("classification")

            if classification not in ["civic", "non_civic", "uncertain"]:
                raise GeminiVerificationError(
                    "invalid_response",
                    "Gemini returned an invalid classification.",
                )

            result = {
                "success": True,
                "classification": classification,
                "reason": result.get("reason", ""),
                "confidence": result.get("confidence", 0.0)
            }
            _cache_result(cache_key, result)
            return result

        except GeminiVerificationError:
            raise
        except Exception as exc:
            category, status_code = _provider_error_category(exc)
            logger.error(
                "Gemini image verification failed: category=%s model=%s status=%s error=%s",
                category,
                MODEL_NAME,
                status_code,
                type(exc).__name__,
                exc_info=True,
            )
            if category == "timeout":
                message = "Gemini verification timed out."
            elif category == "quota":
                message = "Gemini quota or rate limit was reached."
            elif category == "authentication":
                message = "Gemini rejected the configured API key."
            elif category == "model_unavailable":
                message = f"Gemini model {MODEL_NAME} is unavailable."
            elif category == "invalid_response":
                message = "Gemini returned an invalid response."
            else:
                message = "Gemini image verification service is unavailable."
            raise GeminiVerificationError(
                category,
                message,
                status_code=status_code,
            ) from exc
    finally:
        _gemini_slots.release()