
import os
from datetime import datetime, timezone

from google.auth.transport.requests import Request
from google.oauth2 import id_token
from pymongo.errors import DuplicateKeyError

from app.db.mongodb import database
from app.services.auth_service import AuthServiceError


users_collection = database["users"]


def authenticate_google_user(credential: str):
    """
    Verify Google's ID token and find or create a citizen account.
    """

    google_client_id = os.getenv("GOOGLE_CLIENT_ID")

    if not google_client_id:
        raise AuthServiceError(
            "Google authentication is not configured."
        )

    # Step 1: Verify the Google ID token.
    try:
        google_user = id_token.verify_oauth2_token(
            credential,
            Request(),
            google_client_id,
        )
    except Exception as exc:
        raise AuthServiceError(
            "Invalid Google authentication token."
        ) from exc

    # Step 2: Validate the user's verified email.
    email = google_user.get("email", "").strip().lower()
    google_sub = google_user.get("sub")
    name = google_user.get("name", "").strip()

    if (
        not email
        or not google_sub
        or google_user.get("email_verified") is not True
    ):
        raise AuthServiceError(
            "Google account email could not be verified."
        )

    # Step 3: Check whether this Google account already exists.
    user = users_collection.find_one({
        "google_sub": google_sub,
        "role": "citizen",
    })

    if user:
        return _safe_user_details(user)

    # Step 4: Check whether this email already belongs to an account.
    existing_user = users_collection.find_one({
        "email": email,
    })

    if existing_user:
        raise AuthServiceError(
            "An account with this email already exists. "
            "Please log in using your existing method."
        )

    # Step 5: Create a new Google citizen account.
    now = datetime.now(timezone.utc)

    new_user = {
        "name": name or email.split("@")[0],
        "email": email,
        "phone": None,
        "password_hash": None,
        "google_sub": google_sub,
        "auth_provider": "google",
        "role": "citizen",
        "created_at": now,
        "updated_at": now,
    }

    try:
        result = users_collection.insert_one(new_user)
        new_user["_id"] = result.inserted_id

    except DuplicateKeyError:
        # Handles simultaneous account creation attempts.
        user = users_collection.find_one({"email": email})

        if not user or user.get("google_sub") != google_sub:
            raise AuthServiceError(
                "An account with this email already exists. "
                "Please log in using your existing method."
            )

        return _safe_user_details(user)

    except Exception as exc:
        raise AuthServiceError(
            "Unable to create Google account. Please try again."
        ) from exc

    return _safe_user_details(new_user)


def _safe_user_details(user):
    """Return only public citizen details."""

    return {
        "id": str(user["_id"]),
        "name": user["name"],
        "email": user["email"],
        "phone": user.get("phone"),
        "role": user["role"],
    }
