
from datetime import datetime, timezone

from pymongo.errors import DuplicateKeyError
from pwdlib import PasswordHash

from app.db.mongodb import database
from app.services.otp_service import (
    OTPServiceError,
    consume_registration_ticket,
    consume_password_reset_token,
)

password_hash = PasswordHash.recommended()

users_collection = database["users"]


def ensure_user_indexes():
    """Ensure every citizen email address is unique."""
    users_collection.create_index(
        [("email", 1)],
        unique=True,
        name="users_email_unique",
    )


class AuthServiceError(Exception):
    pass


def register_citizen(
    name: str,
    email: str,
    phone: str,
    password: str,
    registration_token: str,
):
    email = email.strip().lower()
    name = name.strip()
    phone = phone.strip()

    if not name:
        raise AuthServiceError("Name is required.")

    if not phone.isdigit() or len(phone) != 10:
        raise AuthServiceError(
            "Phone number must contain exactly 10 digits."
        )

    if len(password) < 8:
        raise AuthServiceError(
            "Password must contain at least 8 characters."
        )

    if not registration_token.strip():
        raise AuthServiceError("Email verification is required.")

    # Prevent registration with an email that already has an account.
    if users_collection.find_one({"email": email}):
        raise AuthServiceError(
            "An account with this email already exists."
        )

    # Verify and consume the single-use registration ticket.
    try:
        ticket_valid = consume_registration_ticket(
            email,
            registration_token,
        )
    except OTPServiceError as exc:
        raise AuthServiceError(
            "Email verification service is unavailable. Please try again."
        ) from exc

    if not ticket_valid:
        raise AuthServiceError(
            "Registration ticket is invalid, expired, or already used."
        )

    hashed_password = password_hash.hash(password)

    user = {
        "name": name,
        "email": email,
        "phone": phone,
        "password_hash": hashed_password,
        "role": "citizen",
        "created_at": datetime.now(timezone.utc),
    }

    try:
        result = users_collection.insert_one(user)
    except DuplicateKeyError as exc:
        raise AuthServiceError(
            "An account with this email already exists."
        ) from exc
    except Exception as exc:
        raise AuthServiceError(
            "Unable to create the account. Please try again."
        ) from exc

    return {
        "id": str(result.inserted_id),
        "name": name,
        "email": email,
        "phone": phone,
        "role": "citizen",
    }

def authenticate_citizen(email: str, password: str):
    email = email.strip().lower()

    # Find the citizen using their email.
    user = users_collection.find_one({
        "email": email,
        "role": "citizen",
    })

    # Check whether the account exists.
    if not user:
        raise AuthServiceError("Invalid email or password.")

    # Check whether the account was created using Google.
    if not user.get("password_hash"):
        raise AuthServiceError(
            "Password is not set for this account. Please continue with Google."
        )

    # Verify the password.
    if not password_hash.verify(password, user["password_hash"]):
        raise AuthServiceError("Invalid email or password.")

    # Return safe user details.
    return {
        "id": str(user["_id"]),
        "name": user["name"],
        "email": user["email"],
        "phone": user.get("phone"),
        "role": user["role"],
    }

def reset_citizen_password(
    reset_token: str,
    new_password: str,
):
    # Validate the new password.
    if len(new_password) < 8:
        raise AuthServiceError(
            "Password must contain at least 8 characters."
        )

    if not reset_token or not reset_token.strip():
        raise AuthServiceError(
            "Password reset verification is required."
        )

    # Validate and consume the single-use reset token.
    try:
        email = consume_password_reset_token(reset_token)
    except OTPServiceError as exc:
        raise AuthServiceError(
            "Password reset service is unavailable. Please try again."
        ) from exc

    if not email:
        raise AuthServiceError(
            "Password reset token is invalid, expired, or already used."
        )

    # Hash the new password using Argon2.
    hashed_password = password_hash.hash(new_password)

    # Update the citizen's password in MongoDB.
    try:
        result = users_collection.update_one(
            {
                "email": email,
                "role": "citizen",
            },
            {
                "$set": {
                    "password_hash": hashed_password,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
    except Exception as exc:
        raise AuthServiceError(
            "Unable to update the password. Please try again."
        ) from exc

    if result.matched_count == 0:
        raise AuthServiceError(
            "Citizen account not found."
        )

    return {
        "message": "Password reset successfully."
    }
