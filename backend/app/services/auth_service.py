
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


class AuthorityAccessError(AuthServiceError):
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


def authenticate_authority(email: str, password: str, expected_role: str):
    if expected_role not in ("admin", "officer"):
        raise ValueError("Unsupported authority role.")

    email = email.strip().lower()
    user = users_collection.find_one({"email": email})

    if not user or not user.get("password_hash"):
        raise AuthServiceError("Invalid email or password.")

    if not password_hash.verify(password, user["password_hash"]):
        raise AuthServiceError("Invalid email or password.")

    if user.get("role") != expected_role:
        raise AuthorityAccessError(
            f"This account is not authorized for {expected_role} login."
        )

    if user.get("is_active") is False or str(user.get("status", "")).casefold() in {
        "inactive",
        "pending_setup",
    }:
        raise AuthorityAccessError("This authority account is inactive.")

    safe_user = {
        "id": str(user["_id"]),
        "name": user.get("name") or user.get("email", "").split("@")[0],
        "email": user["email"],
        "role": user["role"],
    }

    for field in ("phone", "department", "region", "status", "officer_id"):
        if field in user:
            safe_user[field] = user[field]

    return safe_user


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


def get_citizen_profile(user: dict) -> dict:
    if user.get("role") != "citizen":
        raise AuthServiceError("Citizen account not found.")

    return {
        "id": str(user["_id"]),
        "name": user.get("name", ""),
        "full_name": user.get("name", ""),
        "email": user.get("email", ""),
        "phone": user.get("phone") or "",
        "address": user.get("address") or "",
        "role": "citizen",
        "preferences": user.get("preferences", {}),
    }


def update_citizen_profile(
    user: dict,
    name: str | None,
    phone: str | None,
    address: str | None,
) -> dict:
    update_data = {"updated_at": datetime.now(timezone.utc)}

    if name is not None:
        normalized_name = name.strip()
        if not normalized_name:
            raise AuthServiceError("Name is required.")
        update_data["name"] = normalized_name

    if phone is not None:
        normalized_phone = phone.strip()
        if normalized_phone and (
            not normalized_phone.isdigit() or len(normalized_phone) != 10
        ):
            raise AuthServiceError(
                "Phone number must contain exactly 10 digits."
            )
        update_data["phone"] = normalized_phone or None

    if address is not None:
        update_data["address"] = address.strip()

    try:
        result = users_collection.update_one(
            {
                "_id": user["_id"],
                "role": "citizen",
            },
            {"$set": update_data},
        )
    except Exception as exc:
        raise AuthServiceError(
            "Unable to update the profile. Please try again."
        ) from exc

    if result.matched_count == 0:
        raise AuthServiceError("Citizen account not found.")

    updated_user = users_collection.find_one({"_id": user["_id"]})
    if updated_user is None:
        raise AuthServiceError("Citizen account not found.")

    return get_citizen_profile(updated_user)


def change_citizen_password(
    user: dict,
    current_password: str,
    new_password: str,
) -> dict:
    if len(new_password) < 8:
        raise AuthServiceError(
            "Password must contain at least 8 characters."
        )

    current_hash = user.get("password_hash")
    if not current_hash:
        raise AuthServiceError(
            "Password is not set for this account. Please continue with Google."
        )

    if not password_hash.verify(current_password, current_hash):
        raise AuthServiceError("Current password is incorrect.")

    try:
        result = users_collection.update_one(
            {
                "_id": user["_id"],
                "role": "citizen",
            },
            {
                "$set": {
                    "password_hash": password_hash.hash(new_password),
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
    except Exception as exc:
        raise AuthServiceError(
            "Unable to change the password. Please try again."
        ) from exc

    if result.matched_count == 0:
        raise AuthServiceError("Citizen account not found.")

    return {"message": "Password changed successfully."}


def update_citizen_preferences(
    user: dict,
    complaint_updates: bool,
    email_notifications: bool,
    in_app_notifications: bool,
    language: str,
) -> dict:
    if language not in ("English", "Kannada", "Hindi"):
        raise AuthServiceError("Invalid notification preference.")

    preferences = {
        "complaint_updates": complaint_updates,
        "email_notifications": email_notifications,
        "in_app_notifications": in_app_notifications,
        "language": language,
    }

    try:
        result = users_collection.update_one(
            {
                "_id": user["_id"],
                "role": "citizen",
            },
            {
                "$set": {
                    "preferences": preferences,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
    except Exception as exc:
        raise AuthServiceError(
            "Unable to update preferences. Please try again."
        ) from exc

    if result.matched_count == 0:
        raise AuthServiceError("Citizen account not found.")

    return {
        "message": "Preferences saved successfully.",
        "preferences": preferences,
    }
