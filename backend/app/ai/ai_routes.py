import logging

from fastapi import APIRouter, UploadFile, File, HTTPException
from PIL import Image, UnidentifiedImageError
from .issue_detector import (
    CivicImageVerificationUnavailable,
    detect_issue,
    verify_civic_image,
)
from .sightengine_image_detector import (
    build_ai_image_analysis,
    detect_ai_generated_image,
)
from app.services.image_processing import (
    InvalidComplaintImage,
    prepare_compressed_complaint_image,
)

import io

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
async def detect_civic_issue(
    file: UploadFile = File(...)
):

    image_bytes = await file.read()
    try:
        image_bytes, content_type, _ = prepare_compressed_complaint_image(
            image_bytes
        )
    except InvalidComplaintImage as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    try:
        image = Image.open(io.BytesIO(image_bytes)).convert("RGB")

    except (UnidentifiedImageError, OSError):
        raise HTTPException(
            status_code=400,
            detail="Invalid image file"
        )

    try:
        classification = verify_civic_image(
            image_bytes,
            content_type,
        )
    except CivicImageVerificationUnavailable as exc:
        raise HTTPException(
            status_code=503,
            detail="Image verification is temporarily unavailable. Please try again.",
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

    sightengine_exception = False
    try:
        sightengine_result = detect_ai_generated_image(
            image_bytes,
            content_type,
        )
    except Exception as exc:
        logger.warning(
            "Sightengine image verification failed (%s); manual review is required.",
            type(exc).__name__,
        )
        sightengine_exception = True
        sightengine_result = None

    ai_image_analysis = build_ai_image_analysis(sightengine_result)
    if (
        ai_image_analysis["verification_status"] == "unavailable"
        and not sightengine_exception
    ):
        logger.warning(
            "Sightengine image verification is unavailable; manual review is required."
        )

    if ai_image_analysis["verification_status"] == "unavailable":
        raise HTTPException(
            status_code=503,
            detail="Image verification is temporarily unavailable. Please try again.",
        )
    if ai_image_analysis["classification"] == "ai_generated":
        raise HTTPException(
            status_code=422,
            detail=(
                "AI-generated image detected. Please upload a genuine photograph "
                "of the actual civic issue."
            ),
        )

    result = detect_issue(image)
    if not isinstance(result, dict) or result.get("success") is not True:
        raise HTTPException(
            status_code=422,
            detail=NO_SUPPORTED_CIVIC_ISSUE_MESSAGE,
        )
    result.update(
        ai_generated_score=ai_image_analysis["ai_generated_score"],
        ai_image_classification=ai_image_analysis["classification"],
        ai_image_review_required=ai_image_analysis["review_required"],
    )

    return result