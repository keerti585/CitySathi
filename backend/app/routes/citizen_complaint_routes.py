import logging
import base64
from typing import Literal

import io
from PIL import Image, UnidentifiedImageError
from app.ai.issue_detector import (
    AnnotatedImageGenerationError,
    CivicImageVerificationUnavailable,
    detect_issue,
    verify_civic_image,
)
from app.ai.sightengine_image_detector import (
    build_ai_image_analysis,
    detect_ai_generated_image,
)

import jwt
from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field
from pymongo.errors import PyMongoError
from bson.errors import InvalidId

from app.routes.admin_auth_routes import JWT_SECRET
from app.services.auth_service import users_collection
from app.services import complaint_service
from app.services.image_processing import (
    InvalidComplaintImage,
    prepare_compressed_complaint_image,
)
from app.services.complaint_service import (
    ComplaintNotFoundError,
    DuplicateComplaintError,
)
from app.services.gridfs_service import (
    delete_complaint_image,
    upload_complaint_image,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/complaints", tags=["Citizen Complaints"])
bearer_scheme = HTTPBearer(auto_error=False)


class CitizenComplaintCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: Literal[
    "Pothole",
    "Garbage",
    "Broken/Damaged Streetlight",
] | None = None
    location: str = Field(min_length=1, max_length=300)
    description: str = Field(default="", max_length=5000)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    gps_accuracy: float | None = Field(default=None, ge=0)
    location_source: str = Field(default="manual", min_length=1, max_length=40)
    image_data: str | None = None


def get_current_citizen(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict:
    if credentials is None or credentials.scheme.lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Citizen authentication is required.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = jwt.decode(
            credentials.credentials,
            JWT_SECRET,
            algorithms=["HS256"],
            options={"require": ["sub", "email", "role", "iat", "exp"]},
        )
        if not isinstance(payload, dict):
            raise jwt.InvalidTokenError("Citizen token payload is invalid.")
        citizen_id = payload.get("sub")
        if payload.get("role") != "citizen" or not isinstance(citizen_id, str):
            raise jwt.InvalidTokenError("Citizen token required.")
        object_id = ObjectId(citizen_id)
    except (jwt.InvalidTokenError, InvalidId, TypeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired citizen token.",
            headers={"WWW-Authenticate": "Bearer"},
        ) from exc

    try:
        citizen = users_collection.find_one(
            {"_id": object_id, "role": "citizen"},
            {"_id": 1, "name": 1, "email": 1},
        )
    except PyMongoError as exc:
        logger.exception("Citizen token verification lookup failed.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to verify citizen account.",
        ) from exc
    if citizen is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired citizen token.",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return {
        "id": str(citizen["_id"]),
        "name": citizen.get("name", ""),
        "email": citizen.get("email", ""),
    }


@router.post("", status_code=status.HTTP_201_CREATED)
def submit_complaint(
    body: CitizenComplaintCreateRequest,
    citizen: dict = Depends(get_current_citizen),
):
    try:
        if (body.latitude is None) != (body.longitude is None):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Latitude and longitude must be provided together.",
            )

        # Image is required for AI verification
        if not body.image_data:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please upload an image of the civic issue.",
            )

        # Decode and validate uploaded image
        decoded_image = complaint_service.decode_image_data(
            body.image_data
        )

        _, image_binary = decoded_image
        try:
            processed_image, content_type, _ = prepare_compressed_complaint_image(
                bytes(image_binary)
            )
        except InvalidComplaintImage as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=str(exc),
            ) from exc
        image_binary = processed_image
        processed_image_data = (
            f"data:{content_type};base64,"
            f"{base64.b64encode(processed_image).decode('ascii')}"
        )

        try:
            image = Image.open(
                io.BytesIO(bytes(image_binary))
            ).convert("RGB")

        except (UnidentifiedImageError, OSError):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid image file.",
            )

        try:
            classification = verify_civic_image(
                bytes(image_binary),
                content_type,
            )
        except CivicImageVerificationUnavailable as exc:
            logger.warning("Gemini image verification is unavailable.")
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Image verification is temporarily unavailable. Please try again.",
            ) from exc

        if classification == "non_civic":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="This image does not show a visible civic issue. Please upload an image of a civic problem.",
            )
        if classification == "uncertain":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="We couldn't verify a civic issue in this image. Please upload a clearer image.",
            )

        sightengine_exception = False
        try:
            sightengine_result = detect_ai_generated_image(
                bytes(image_binary),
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
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Image verification is temporarily unavailable. Please try again.",
            )
        if ai_image_analysis["classification"] == "ai_generated":
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "AI-generated image detected. Please upload a genuine photograph "
                    "of the actual civic issue."
                ),
            )

        ai_result = detect_issue(image, include_annotated_image=True)

        # Reject non-civic or unsupported images
        if not ai_result.get("success"):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail=(
                    "No supported civic issue was detected. "
                    "Please upload a clear image showing a pothole, garbage issue, "
                    "or damaged streetlight."
                ),
            )

        # Use AI-detected category, not citizen-selected category
        detected_category = ai_result.get("category_label")

        if not detected_category:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="AI could not identify the complaint category.",
            )

        annotated_image = ai_result.pop("annotated_image", None)
        annotated_image_id = None
        if annotated_image:
            annotated_image_id = upload_complaint_image(
                annotated_image,
                filename="ai-detected.png",
                content_type="image/png",
            )

        # Save complaint using AI-detected category
        try:
            return complaint_service.create_complaint(
                citizen_id=citizen["id"],
                citizen_name=citizen["name"],
                citizen_email=citizen["email"],
                category=detected_category,
                location=body.location.strip(),
                description=body.description.strip(),
                latitude=body.latitude,
                longitude=body.longitude,
                gps_accuracy=body.gps_accuracy,
                location_source=body.location_source.strip(),
                image_data=processed_image_data,
                ai_annotated_image_id=annotated_image_id,
                ai_image_analysis=ai_image_analysis,
            )
        except Exception:
            if annotated_image_id is not None:
                try:
                    delete_complaint_image(annotated_image_id)
                except PyMongoError:
                    logger.exception(
                        "Failed to clean up an unused AI-annotated complaint image."
                    )
            raise

    except AnnotatedImageGenerationError as exc:
        logger.exception("AI-annotated complaint image generation failed.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to prepare the AI-annotated complaint image.",
        ) from exc

    except DuplicateComplaintError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to create the complaint. Please try again.",
        ) from exc

    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    except PyMongoError as exc:
        logger.exception("Citizen complaint submission failed.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Complaint service is temporarily unavailable.",
        ) from exc


@router.get("/mine")
def list_my_complaints(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=100, ge=1, le=100),
    citizen: dict = Depends(get_current_citizen),
):
    try:
        complaint_service.ensure_complaint_indexes()
        cursor = (
            complaint_service.complaints_collection.find(
                {"citizen_id": citizen["id"]},
                {"photo": 0},
            )
            .sort("created_at", -1)
            .skip((page - 1) * page_size)
            .limit(page_size)
        )
        return [
            complaint_service.serialize_complaint(document)
            for document in cursor
        ]
    except PyMongoError as exc:
        logger.exception("Citizen complaint listing failed.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to load complaints. Please try again.",
        ) from exc


@router.get("/{complaint_id}")
def get_my_complaint(
    complaint_id: str,
    citizen: dict = Depends(get_current_citizen),
):
    try:
        return complaint_service.get_citizen_complaint(complaint_id, citizen["id"])
    except complaint_service.InvalidComplaintIdError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc
    except ComplaintNotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=str(exc),
        ) from exc
    except PyMongoError as exc:
        logger.exception("Citizen complaint detail lookup failed.")
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Unable to load complaint details. Please try again.",
        ) from exc
