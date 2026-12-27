import io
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
from app.services.upload_limits import MAX_IMAGE_BYTES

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

    try:
        if retry:
            sightengine_result = detect_ai_generated_image(
                image_bytes,
                content_type,
                force_refresh=True,
            )
        else:
            sightengine_result = detect_ai_generated_image(
                image_bytes,
                content_type,
            )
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
        ai_image_verification_status=ai_image_analysis["verification_status"],
    )

    return result