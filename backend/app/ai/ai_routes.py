import logging

from fastapi import APIRouter, UploadFile, File, HTTPException
from starlette.concurrency import run_in_threadpool
from .issue_detector import (
    CivicImageVerificationUnavailable,
    YoloInferenceOverloaded,
    detect_issue,
    verify_civic_image,
)
from .sightengine_image_detector import (
    build_ai_image_analysis,
    detect_ai_generated_image,
    SightengineVerificationOverloaded,
)
from app.services.image_processing import (
    decode_rgb_image,
    ImageProcessingOverloaded,
    InvalidComplaintImage,
    prepare_compressed_complaint_image,
)
from app.services.upload_limits import MAX_IMAGE_BYTES
from app.services.memory_admission import (
    release_memory_admission,
    require_memory_admission,
)

logger = logging.getLogger(__name__)

NO_SUPPORTED_CIVIC_ISSUE_MESSAGE = (
    "No supported civic issue was detected. "
    "Please upload a clear image showing a pothole, garbage issue, "
    "or damaged streetlight."
)

router = APIRouter(
    prefix="/api/ai",
    tags=["AI Issue Detection"]
)


@router.post("/detect")
@require_memory_admission
async def detect_civic_issue(
    file: UploadFile = File(...),
    retry: bool = False,
):

    image_bytes = await file.read(MAX_IMAGE_BYTES + 1)
    if len(image_bytes) > MAX_IMAGE_BYTES:
        raise HTTPException(
            status_code=413,
            detail="Image size must not exceed 5 MiB.",
        )

    try:
        image_bytes, content_type, _ = await run_in_threadpool(
            prepare_compressed_complaint_image,
            image_bytes,
        )
    except ImageProcessingOverloaded as exc:
        raise HTTPException(
            status_code=503,
            detail=str(exc),
        ) from exc
    except InvalidComplaintImage as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        verification_kwargs = {"force_refresh": True} if retry else {}
        classification = await run_in_threadpool(
            verify_civic_image,
            image_bytes,
            content_type,
            **verification_kwargs,
        )
    except CivicImageVerificationUnavailable as exc:
        category = getattr(exc, "category", "provider_error")
        status_code = getattr(exc, "status_code", None)
        logger.error(
            "Gemini civic-image verification unavailable "
            "(category=%s, status=%s): %s",
            category,
            status_code,
            str(exc),
            exc_info=True,
        )
        if category == "missing_credentials":
            detail = "Gemini API key is not configured."
        elif category == "authentication":
            detail = "Gemini authentication failed. Check the configured API key."
        elif category == "quota":
            detail = "Gemini quota or rate limit reached. Please try again later."
        elif category == "timeout":
            detail = "Gemini verification timed out. Please try again."
        elif category == "model_unavailable":
            detail = "The configured Gemini AI model is unavailable."
        else:
            detail = "Image verification is temporarily unavailable. Please try again."
        raise HTTPException(
            status_code=429 if category == "quota" else (504 if category == "timeout" else 503),
            detail=detail,
        ) from exc

    if classification == "non_civic":
        return {
            "success": False,
            "is_civic": False,
            "message": (
                "This image does not show a visible civic issue. "
                "Please upload an image of a civic problem."
            ),
        }
    if classification == "uncertain":
        return {
            "success": False,
            "is_civic": None,
            "message": (
                "We couldn't verify a civic issue in this image. "
                "Please upload a clearer image."
            ),
        }

    try:
        if retry:
            sightengine_result = await run_in_threadpool(
                detect_ai_generated_image,
                image_bytes,
                content_type,
                force_refresh=True,
            )
        else:
            sightengine_result = await run_in_threadpool(
                detect_ai_generated_image,
                image_bytes,
                content_type,
            )
    except SightengineVerificationOverloaded as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.error(
            "Unexpected Sightengine verification error (%s).",
            type(exc).__name__,
        )
        raise HTTPException(
            status_code=500,
            detail="Image verification failed due to an internal error.",
        ) from None
    ai_image_analysis = build_ai_image_analysis(sightengine_result)
    if ai_image_analysis["classification"] == "ai_generated":
        raise HTTPException(
            status_code=422,
            detail=(
                "AI-generated image detected. Please upload a genuine photograph "
                "of the actual civic issue."
            ),
        )

    try:
        image = await run_in_threadpool(decode_rgb_image, image_bytes)
    except ImageProcessingOverloaded as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except InvalidComplaintImage as exc:
        raise HTTPException(status_code=400, detail="Invalid image file") from exc

    try:
        result = await run_in_threadpool(detect_issue, image)
    except YoloInferenceOverloaded as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    finally:
        image.close()
    del image_bytes
    release_memory_admission()
    if not isinstance(result, dict) or result.get("success") is not True:
        raise HTTPException(
            status_code=422,
            detail=NO_SUPPORTED_CIVIC_ISSUE_MESSAGE,
        )
    result.update(
        ai_generated_score=ai_image_analysis["ai_generated_score"],
        ai_image_classification=ai_image_analysis["classification"],
        ai_image_review_required=ai_image_analysis["review_required"],
        ai_image_verification_status=ai_image_analysis["verification_status"],
    )

    return result