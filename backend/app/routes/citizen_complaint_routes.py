import logging
import math
import threading
from collections import OrderedDict
from io import BytesIO
from time import monotonic
from typing import Literal

import jwt
import requests
from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from PIL import Image
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from pymongo.errors import PyMongoError
from bson.errors import InvalidId

from app.ai.issue_detector import detect_issue
from app.routes.admin_auth_routes import JWT_SECRET
from app.services.auth_service import users_collection
from app.services import complaint_service
from app.services.complaint_service import (
    ComplaintNotFoundError,
    DuplicateComplaintError,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/complaints", tags=["Citizen Complaints"])
bearer_scheme = HTTPBearer(auto_error=False)
SUPPORTED_AI_CATEGORIES = {"pothole", "garbage", "streetlight", "water_issue"}
REVERSE_GEOCODE_URL = "https://nominatim.openstreetmap.org/reverse"
REVERSE_GEOCODE_TIMEOUT_SECONDS = (1.0, 3.0)
REVERSE_GEOCODE_CACHE_TTL_SECONDS = 300
REVERSE_GEOCODE_FAILURE_CACHE_TTL_SECONDS = 15
REVERSE_GEOCODE_CACHE_MAX_SIZE = 256
_reverse_geocode_cache = OrderedDict()
_reverse_geocode_cache_lock = threading.Lock()


def _reverse_geocode_address(latitude, longitude):
    key = (latitude, longitude)
    now = monotonic()
    with _reverse_geocode_cache_lock:
        cached = _reverse_geocode_cache.get(key)
        if cached is not None:
            expires_at, address = cached
            if expires_at > now:
                _reverse_geocode_cache.move_to_end(key)
                return address
            del _reverse_geocode_cache[key]

    try:
        response = requests.get(
            REVERSE_GEOCODE_URL,
            params={
                "format": "jsonv2",
                "lat": latitude,
                "lon": longitude,
                "addressdetails": "1",
                "accept-language": "en",
            },
            headers={
                "Accept": "application/json",
                "User-Agent": "CitySathi/1.0",
            },
            timeout=REVERSE_GEOCODE_TIMEOUT_SECONDS,
        )
        response.raise_for_status()
        payload = response.json()
        address = payload.get("display_name") if isinstance(payload, dict) else None
        if not isinstance(address, str) or not address.strip():
            address = None
        else:
            address = address.strip()
    except (requests.RequestException, ValueError, TypeError) as exc:
        logger.warning(
            "Reverse geocoding failed for a citizen complaint (%s).",
            type(exc).__name__,
        )
        address = None

    ttl = (
        REVERSE_GEOCODE_CACHE_TTL_SECONDS
        if address is not None
        else REVERSE_GEOCODE_FAILURE_CACHE_TTL_SECONDS
    )
    with _reverse_geocode_cache_lock:
        _reverse_geocode_cache[key] = (monotonic() + ttl, address)
        _reverse_geocode_cache.move_to_end(key)
        while len(_reverse_geocode_cache) > REVERSE_GEOCODE_CACHE_MAX_SIZE:
            _reverse_geocode_cache.popitem(last=False)
    return address


def _addresses_are_consistent(submitted_address, verified_address):
    submitted = complaint_service.normalize_location_text(submitted_address)
    verified = complaint_service.normalize_location_text(verified_address)
    if not submitted or not verified:
        return False
    if submitted == verified:
        return True

    submitted_words = submitted.split()
    verified_words = verified.split()
    if min(len(submitted_words), len(verified_words)) < 2:
        return False
    return (
        f" {submitted} " in f" {verified} "
        or f" {verified} " in f" {submitted} "
    )


def _verify_location_address(location, latitude, longitude):
    if latitude is None or longitude is None:
        return None, "gps_location_required"
    if not location.strip():
        return None, "location_address_missing"

    verified_address = _reverse_geocode_address(latitude, longitude)
    if verified_address is None:
        return None, "location_verification_unavailable"
    if not _addresses_are_consistent(location, verified_address):
        return None, "location_address_mismatch"
    return verified_address, None


def _detect_complaint_image(image_data: str | None) -> dict:
    if image_data is None:
        return {}

    _, image_bytes = complaint_service.decode_image_data(image_data)
    try:
        with Image.open(BytesIO(bytes(image_bytes))) as image:
            rgb_image = image.convert("RGB")
    except Exception:
        logger.exception("Complaint image could not be decoded for AI analysis.")
        return {}

    try:
        result = detect_issue(rgb_image)
    except Exception:
        logger.exception("Server-side complaint image analysis failed.")
        return {}

    if not isinstance(result, dict) or result.get("success") is not True:
        return {}

    category = result.get("category")
    detected_issue = result.get("detected_issue")
    confidence = result.get("confidence")
    if (
        not isinstance(category, str)
        or category not in SUPPORTED_AI_CATEGORIES
        or not isinstance(detected_issue, str)
        or not detected_issue.strip()
        or isinstance(confidence, bool)
        or not isinstance(confidence, (int, float))
        or not math.isfinite(confidence)
        or not 0 <= confidence <= 1
    ):
        logger.warning("AI detector returned an invalid complaint classification.")
        return {}

    return {
        "ai_category": category,
        "detected_issue": detected_issue.strip(),
        "confidence": confidence,
    }


class CitizenComplaintCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    category: Literal[
        "Pothole",
        "Garbage",
        "Street Light",
        "Drainage",
        "Water Leakage",
        "Pollution",
    ]
    location: str = Field(default="", max_length=300)
    description: str = Field(default="", max_length=5000)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    gps_accuracy: float | None = Field(default=None, ge=0)
    location_source: str = Field(default="manual", min_length=1, max_length=40)
    image_data: str | None = Field(default=None, max_length=7_000_000)
    detected_issue: str | None = Field(default=None, max_length=100)
    confidence: float | None = Field(default=None, ge=0, le=1)

    @field_validator("latitude", "longitude")
    @classmethod
    def require_finite_coordinate(cls, value):
        if value is not None and not math.isfinite(value):
            raise ValueError("GPS coordinates must be finite numbers.")
        return value

    @model_validator(mode="after")
    def require_address_or_gps(self):
        if not self.location.strip() and self.latitude is None:
            raise ValueError("Provide an address or GPS coordinates.")
        return self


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
        detection = _detect_complaint_image(body.image_data)
        if detection.get("ai_category") in SUPPORTED_AI_CATEGORIES:
            verified_location, location_verification_reason = (
                _verify_location_address(
                    body.location,
                    body.latitude,
                    body.longitude,
                )
            )
        else:
            verified_location = None
            location_verification_reason = "ai_detection_unavailable"
        return complaint_service.create_complaint(
            citizen_id=citizen["id"],
            citizen_name=citizen["name"],
            citizen_email=citizen["email"],
            category=body.category.strip(),
            location=body.location.strip(),
            description=body.description.strip(),
            latitude=body.latitude,
            longitude=body.longitude,
            gps_accuracy=body.gps_accuracy,
            location_source=body.location_source.strip(),
            image_data=body.image_data,
            ai_category=detection.get("ai_category"),
            detected_issue=detection.get("detected_issue"),
            confidence=detection.get("confidence"),
            verified_location=verified_location,
            location_verification_reason=location_verification_reason,
        )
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
