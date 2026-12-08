import logging
from typing import Literal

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
from app.services.complaint_service import (
    ComplaintNotFoundError,
    DuplicateComplaintError,
)

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/complaints", tags=["Citizen Complaints"])
bearer_scheme = HTTPBearer(auto_error=False)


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
    location: str = Field(min_length=1, max_length=300)
    description: str = Field(default="", max_length=5000)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    gps_accuracy: float | None = Field(default=None, ge=0)
    location_source: str = Field(default="manual", min_length=1, max_length=40)
    image_data: str | None = Field(default=None, max_length=7_000_000)
    detected_issue: str | None = Field(default=None, max_length=100)
    confidence: float | None = Field(default=None, ge=0, le=1)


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
            detected_issue=body.detected_issue.strip() if body.detected_issue else None,
            confidence=body.confidence,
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
