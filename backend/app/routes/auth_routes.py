import logging
import os
import jwt

from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, EmailStr, Field
from pymongo.errors import PyMongoError
from app.services.google_auth_service import authenticate_google_user
from app.dependencies.auth_dependencies import require_role

from app.db.mongodb import database

from app.services.auth_service import (
    AuthorityAccessError,
    AuthServiceError,
    register_citizen,
    authenticate_citizen,
    authenticate_authority,
    reset_citizen_password,
    get_citizen_profile,
    update_citizen_profile,
    change_citizen_password,
    update_citizen_preferences,
)

from app.services.email_service import (
    send_password_reset_email,
)

from app.services.otp_service import (
    OTPServiceError,
    create_and_store_password_reset_otp,
    verify_password_reset_otp,
    create_password_reset_token,
)


router = APIRouter(prefix="/auth", tags=["Authentication"])
users_router = APIRouter(prefix="/api/users", tags=["Citizen Profile"])
logger = logging.getLogger(__name__)


# ---------- Constants ----------

GENERIC_OTP_ERROR = "Invalid or expired code. Please request a new one."

GENERIC_RESET_REQUEST_RESPONSE = {
    "message": (
        "If an account exists with this email, "
        "a password-reset code will be sent."
    )
}


# ---------- Request Models ----------

class CitizenRegistrationRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    phone: str = Field(pattern=r"^[0-9]{10}$")
    password: str = Field(min_length=8, max_length=128)
    registration_token: str = Field(min_length=1, max_length=200)


class CitizenLoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class AuthorityLoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class GoogleLoginRequest(BaseModel):
    credential: str = Field(min_length=1)


class ForgotPasswordRequest(BaseModel):
    email: EmailStr


class VerifyResetOTPRequest(BaseModel):
    email: EmailStr
    otp: str = Field(pattern=r"^[0-9]{6}$")


class ResetPasswordRequest(BaseModel):
    reset_token: str = Field(min_length=1, max_length=200)
    new_password: str = Field(min_length=8, max_length=128)


class CitizenProfileUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    full_name: str | None = Field(default=None, min_length=1, max_length=100)
    phone: str | None = Field(default=None, pattern=r"^([0-9]{10})?$")
    address: str | None = Field(default=None, max_length=300)


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class CitizenPreferencesUpdateRequest(BaseModel):
    complaint_updates: bool = True
    email_notifications: bool = True
    in_app_notifications: bool = True
    language: str = "English"


# ---------- Helpers ----------

def _send_reset_email_safely(email: str, otp: str) -> None:
    """
    Send the reset email in the background.

    Failures are only logged, so the API response never reveals
    whether an account exists or whether delivery worked.
    """

    try:
        send_password_reset_email(email, otp)

    except Exception:
        logger.exception("Password-reset email delivery failed.")


# ---------- Registration ----------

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


# ---------- Login ----------

@router.post("/login")
def login(request: CitizenLoginRequest):
    try:
        user = authenticate_citizen(
            email=str(request.email),
            password=request.password,
        )

    except AuthServiceError as exc:
        raise HTTPException(
            status_code=401,
            detail=str(exc),
        ) from exc

    jwt_secret = os.getenv("JWT_SECRET")

    if not jwt_secret:
        logger.error("JWT_SECRET is not configured.")

        raise HTTPException(
            status_code=500,
            detail="Authentication configuration error.",
        )

    now = datetime.now(timezone.utc)

    payload = {
        "sub": user["id"],
        "email": user["email"],
        "role": user["role"],
        "iat": now,
        "exp": now + timedelta(minutes=60),
    }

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


def _authority_login(request: AuthorityLoginRequest, expected_role: str):
    try:
        user = authenticate_authority(
            email=str(request.email),
            password=request.password,
            expected_role=expected_role,
        )
    except AuthorityAccessError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except AuthServiceError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc
    except Exception as exc:
        logger.exception("Authority login could not be completed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to process login. Please try again.",
        ) from exc

    jwt_secret = os.getenv("JWT_SECRET")
    if not jwt_secret:
        logger.error("JWT_SECRET is not configured.")
        raise HTTPException(
            status_code=500,
            detail="Authentication configuration error.",
        )

    now = datetime.now(timezone.utc)
    access_token = jwt.encode(
        {
            "sub": user["id"],
            "email": user["email"],
            "role": user["role"],
            "iat": now,
            "exp": now + timedelta(minutes=60),
        },
        jwt_secret,
        algorithm="HS256",
    )

    return {
        "message": f"{expected_role.capitalize()} login successful.",
        "access_token": access_token,
        "token_type": "bearer",
        "user": user,
    }


@router.post("/admin/login")
def admin_login(request: AuthorityLoginRequest):
    return _authority_login(request, "admin")


@router.post("/officer/login")
def officer_login(request: AuthorityLoginRequest):
    return _authority_login(request, "officer")


# ---------- Google Login ----------

@router.post("/google")
def google_login(request: GoogleLoginRequest):
    try:
        user = authenticate_google_user(
            credential=request.credential
        )

    except AuthServiceError as exc:
        message = str(exc)

        if "already exists" in message:
            raise HTTPException(
                status_code=409,
                detail=message,
            ) from exc

        if "not configured" in message:
            raise HTTPException(
                status_code=500,
                detail="Google authentication is not configured.",
            ) from exc

        raise HTTPException(
            status_code=401,
            detail="Google authentication failed.",
        ) from exc

    except Exception:
        logger.exception("Google login failed.")

        raise HTTPException(
            status_code=500,
            detail="Unable to complete Google login.",
        )

    jwt_secret = os.getenv("JWT_SECRET")

    if not jwt_secret:
        logger.error("JWT_SECRET is not configured.")

        raise HTTPException(
            status_code=500,
            detail="Authentication configuration error.",
        )

    now = datetime.now(timezone.utc)

    payload = {
        "sub": user["id"],
        "email": user["email"],
        "role": user["role"],
        "iat": now,
        "exp": now + timedelta(minutes=60),
    }

    access_token = jwt.encode(
        payload,
        jwt_secret,
        algorithm="HS256",
    )

    return {
        "message": "Google login successful.",
        "access_token": access_token,
        "token_type": "bearer",
        "user": user,
    }


# ---------- Forgot Password: Request OTP ----------

@router.post("/forgot-password/request-otp")
def request_password_reset(
    request: ForgotPasswordRequest,
    background_tasks: BackgroundTasks,
):

    email = str(request.email).strip().lower()

    # The same response is returned in every case (unknown email,
    # cooldown, email failure) so account existence is never revealed.
    # Use an IP-based rate limiter to throttle abuse of this route.
    try:
        user = database["users"].find_one({
            "email": email,
            "role": "citizen",
        })

        if not user:
            return GENERIC_RESET_REQUEST_RESPONSE

        otp = create_and_store_password_reset_otp(email)

        # Sent after the response, so response time is the same
        # for existing and non-existing accounts.
        background_tasks.add_task(_send_reset_email_safely, email, otp)

    except OTPServiceError:
        # Includes the resend cooldown. Not exposed to the caller.
        logger.info("Password-reset OTP was not issued.")

    except PyMongoError as exc:
        logger.exception("Password-reset account lookup failed.")

        raise HTTPException(
            status_code=503,
            detail="Unable to process the request. Please try again.",
        ) from exc

    return GENERIC_RESET_REQUEST_RESPONSE


# ---------- Forgot Password: Verify OTP ----------

@router.post("/forgot-password/verify-otp")
def verify_reset_otp(request: VerifyResetOTPRequest):

    email = str(request.email).strip().lower()

    try:
        is_valid, message = verify_password_reset_otp(
            email=email,
            otp=request.otp,
        )

        if not is_valid:
            if "unavailable" in message:
                raise HTTPException(
                    status_code=503,
                    detail="Verification service is unavailable. Try again later.",
                )

            # One message for every failure, so nothing is revealed
            # about whether a reset was requested for this email.
            raise HTTPException(
                status_code=400,
                detail=GENERIC_OTP_ERROR,
            )

        # Generate a short-lived, single-use reset token.
        reset_token = create_password_reset_token(email)

        return {
            "message": "OTP verified successfully.",
            "reset_token": reset_token,
        }

    except HTTPException:
        raise

    except OTPServiceError as exc:
        logger.warning("Password-reset token could not be created.")

        raise HTTPException(
            status_code=400,
            detail=GENERIC_OTP_ERROR,
        ) from exc


# ---------- Forgot Password: Reset Password ----------

@router.post("/forgot-password/reset")
def reset_password(request: ResetPasswordRequest):

    try:
        result = reset_citizen_password(
            reset_token=request.reset_token,
            new_password=request.new_password,
        )

        return result

    except AuthServiceError as exc:
        message = str(exc)

        if message == "Password must contain at least 8 characters.":
            raise HTTPException(
                status_code=400,
                detail=message,
            ) from exc

        if message == "Citizen account not found.":
            raise HTTPException(
                status_code=404,
                detail=message,
            ) from exc

        if "invalid, expired, or already used" in message:
            raise HTTPException(
                status_code=400,
                detail=message,
            ) from exc

        logger.warning("Password reset could not be completed.")

        raise HTTPException(
            status_code=503,
            detail="Unable to reset password. Please try again.",
        ) from exc


# ---------- Authenticated Citizen Profile ----------

@router.get("/me")
def get_profile(
    current_user: dict = Depends(require_role("citizen")),
):
    return get_citizen_profile(current_user)


@router.put("/profile")
def update_profile(
    request: CitizenProfileUpdateRequest,
    current_user: dict = Depends(require_role("citizen")),
):
    name = request.name if request.name is not None else request.full_name

    try:
        return update_citizen_profile(
            user=current_user,
            name=name,
            phone=request.phone,
            address=request.address,
        )
    except AuthServiceError as exc:
        message = str(exc)

        if message in (
            "Name is required.",
            "Phone number must contain exactly 10 digits.",
        ):
            raise HTTPException(status_code=400, detail=message) from exc

        if message == "Citizen account not found.":
            raise HTTPException(status_code=404, detail=message) from exc

        raise HTTPException(
            status_code=503,
            detail="Unable to update the profile.",
        ) from exc


@router.put("/change-password")
def change_password(
    request: ChangePasswordRequest,
    current_user: dict = Depends(require_role("citizen")),
):
    try:
        return change_citizen_password(
            user=current_user,
            current_password=request.current_password,
            new_password=request.new_password,
        )
    except AuthServiceError as exc:
        message = str(exc)

        if message in (
            "Password must contain at least 8 characters.",
            "Current password is incorrect.",
            "Password is not set for this account. "
            "Please continue with Google.",
        ):
            raise HTTPException(status_code=400, detail=message) from exc

        if message == "Citizen account not found.":
            raise HTTPException(status_code=404, detail=message) from exc

        raise HTTPException(
            status_code=503,
            detail="Unable to change the password.",
        ) from exc


@users_router.get("/me")
def get_user_profile(
    current_user: dict = Depends(require_role("citizen")),
):
    return get_citizen_profile(current_user)


@users_router.put("/me")
def update_user_profile(
    request: CitizenProfileUpdateRequest,
    current_user: dict = Depends(require_role("citizen")),
):
    name = request.name if request.name is not None else request.full_name

    try:
        return update_citizen_profile(
            user=current_user,
            name=name,
            phone=request.phone,
            address=request.address,
        )
    except AuthServiceError as exc:
        message = str(exc)

        if message in (
            "Name is required.",
            "Phone number must contain exactly 10 digits.",
        ):
            raise HTTPException(status_code=400, detail=message) from exc

        if message == "Citizen account not found.":
            raise HTTPException(status_code=404, detail=message) from exc

        raise HTTPException(
            status_code=503,
            detail="Unable to update the profile.",
        ) from exc


@users_router.put("/change-password")
def change_user_password(
    request: ChangePasswordRequest,
    current_user: dict = Depends(require_role("citizen")),
):
    try:
        return change_citizen_password(
            user=current_user,
            current_password=request.current_password,
            new_password=request.new_password,
        )
    except AuthServiceError as exc:
        message = str(exc)

        if message in (
            "Password must contain at least 8 characters.",
            "Current password is incorrect.",
            "Password is not set for this account. "
            "Please continue with Google.",
        ):
            raise HTTPException(status_code=400, detail=message) from exc

        if message == "Citizen account not found.":
            raise HTTPException(status_code=404, detail=message) from exc

        raise HTTPException(
            status_code=503,
            detail="Unable to change the password.",
        ) from exc


@users_router.put("/preferences")
def update_preferences(
    request: CitizenPreferencesUpdateRequest,
    current_user: dict = Depends(require_role("citizen")),
):
    try:
        return update_citizen_preferences(
            user=current_user,
            complaint_updates=request.complaint_updates,
            email_notifications=request.email_notifications,
            in_app_notifications=request.in_app_notifications,
            language=request.language,
        )
    except AuthServiceError as exc:
        message = str(exc)

        if message == "Invalid notification preference.":
            raise HTTPException(status_code=400, detail=message) from exc

        if message == "Citizen account not found.":
            raise HTTPException(status_code=404, detail=message) from exc

        raise HTTPException(
            status_code=503,
            detail="Unable to update preferences.",
        ) from exc


@router.post("/logout")
def logout(
    current_user: dict = Depends(require_role("citizen")),
):
    return {
        "message": "Logout successful.",
    }