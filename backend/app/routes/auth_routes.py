
import logging
import os
import jwt

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, EmailStr, Field
from datetime import datetime, timedelta, timezone

from app.services.auth_service import (
    AuthServiceError,
    register_citizen,
)
from app.services.auth_service import (
    AuthServiceError,
    register_citizen,
    authenticate_citizen,
)
class CitizenLoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)

router = APIRouter(prefix="/auth", tags=["Authentication"])
logger = logging.getLogger(__name__)


class CitizenRegistrationRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    phone: str = Field(pattern=r"^[0-9]{10}$")
    password: str = Field(min_length=8, max_length=128)
    registration_token: str = Field(min_length=1, max_length=200)


@router.post("/register", status_code=201)
def register(request: CitizenRegistrationRequest):
    try:
        user = register_citizen(
            name=request.name,
            email=str(request.email),
            phone=request.phone,
            password=request.password,
            registration_token=request.registration_token,
        )

        return {
            "message": "Citizen account created successfully.",
            "user": user,
        }

    except AuthServiceError as exc:
        message = str(exc)

        if "already exists" in message:
            raise HTTPException(
                status_code=409,
                detail=message,
            ) from exc

        if "invalid, expired, or already used" in message:
            raise HTTPException(
                status_code=400,
                detail=message,
            ) from exc

        if message in (
            "Name is required.",
            "Phone number must contain exactly 10 digits.",
            "Password must contain at least 8 characters.",
            "Email verification is required.",
        ):
            raise HTTPException(
                status_code=400,
                detail=message,
            ) from exc

        logger.warning("Citizen registration could not be completed.")

        raise HTTPException(
            status_code=503,
            detail="Registration could not be completed. Please try again.",
        ) from exc

@router.post("/login")
def login(request: CitizenLoginRequest):
    try:
        # Verify email and password
        user = authenticate_citizen(
            email=str(request.email),
            password=request.password,
        )

        # Read JWT secret
        jwt_secret = os.getenv("JWT_SECRET")

        if not jwt_secret:
            raise HTTPException(
                status_code=500,
                detail="Authentication configuration error.",
            )

        # Create token payload
        payload = {
            "sub": user["id"],
            "email": user["email"],
            "role": user["role"],
            "exp": datetime.now(timezone.utc) + timedelta(minutes=60),
        }

        # Generate JWT token
        access_token = jwt.encode(
            payload,
            jwt_secret,
            algorithm="HS256",
        )

        return {
            "message": "Login successful.",
            "access_token": access_token,
            "token_type": "bearer",
            "user": user,
        }

    except AuthServiceError:
        raise HTTPException(
            status_code=401,
            detail="Invalid email or password.",
        )
