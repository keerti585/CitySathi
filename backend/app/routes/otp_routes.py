
import logging
import time

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, EmailStr
from app.services.auth_service import users_collection
from app.services.otp_service import (
    OTPServiceError,
    create_and_store_otp,
    create_registration_ticket,
    verify_otp,
)
from app.services.email_service import send_otp_email


router = APIRouter(prefix="/auth", tags=["Authentication"])
logger = logging.getLogger(__name__)

_last_request = {}
RESEND_COOLDOWN_SECONDS = 60


# Request model for sending an OTP
class OTPRequest(BaseModel):
    email: EmailStr


# Request model for verifying an OTP
class OTPVerifyRequest(BaseModel):
    email: EmailStr
    otp: str


# Endpoint 1: Request an OTP by email
@router.post("/request-otp")
def request_otp(request: OTPRequest):
    email = str(request.email).strip().lower()
    now = time.time()

    # Step 1: Check whether the email is already registered
    try:
        existing_user = users_collection.find_one({"email": email})

        if existing_user:
            raise HTTPException(
                status_code=409,
                detail="An account with this email already exists.",
            )

    except HTTPException:
        raise

    except Exception as exc:
        logger.exception("Failed to check existing user")

        raise HTTPException(
            status_code=503,
            detail="Unable to process registration right now.",
        ) from exc

    # Step 2: Remove expired cooldown entries
    expired_keys = [
        key
        for key, timestamp in _last_request.items()
        if now - timestamp >= RESEND_COOLDOWN_SECONDS
    ]

    for key in expired_keys:
        del _last_request[key]

    # Step 3: Prevent repeated requests within 60 seconds
    previous_request = _last_request.get(email)

    if previous_request is not None:
        if now - previous_request < RESEND_COOLDOWN_SECONDS:
            raise HTTPException(
                status_code=429,
                detail="Please wait before requesting another code.",
            )

    _last_request[email] = now

    # Step 4: Generate and send OTP
    try:
        otp = create_and_store_otp(email)

        send_otp_email(email, otp)

    except OTPServiceError as exc:
        _last_request.pop(email, None)

        logger.warning(
            "OTP service rejected a request: %s",
            str(exc),
        )

        raise HTTPException(
            status_code=503,
            detail="Unable to send a verification code right now.",
        ) from exc

    except Exception as exc:
        _last_request.pop(email, None)

        logger.exception("Failed to send verification email")

        raise HTTPException(
            status_code=503,
            detail="Unable to send a verification code right now.",
        ) from exc

    return {
        "message": "Verification code sent successfully."
    }



# Endpoint 2: Verify the OTP
@router.post("/verify-otp")
def verify_otp_endpoint(request: OTPVerifyRequest):
    email = str(request.email).strip().lower()

    is_valid, message = verify_otp(email, request.otp)

    if not is_valid:
        raise HTTPException(
            status_code=400,
            detail=message,
        )

    try:
        registration_token = create_registration_ticket(email)

    except OTPServiceError as exc:
        logger.error("Failed to create registration ticket")

        raise HTTPException(
            status_code=503,
            detail="Verification succeeded, but registration could not continue. Please request a new code.",
        ) from exc

    return {
        "message": message,
        "registration_token": registration_token,
    }