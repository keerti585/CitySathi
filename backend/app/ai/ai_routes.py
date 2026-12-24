from fastapi import APIRouter, UploadFile, File, HTTPException
from PIL import Image, UnidentifiedImageError
from .issue_detector import (
    CivicImageVerificationUnavailable,
    detect_issue,
    verify_civic_image,
)

import io

router = APIRouter(
    prefix="/api/ai",
    tags=["AI Issue Detection"]
)


@router.post("/detect")
async def detect_civic_issue(
    file: UploadFile = File(...)
):

    if not file.content_type or not file.content_type.startswith("image/"):
        raise HTTPException(
            status_code=400,
            detail="Please upload a valid image"
        )

    image_bytes = await file.read()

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
            file.content_type,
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

    result = detect_issue(image)

    return result