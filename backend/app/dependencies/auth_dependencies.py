import logging
import os
from typing import Callable

import jwt
from bson import ObjectId
from bson.errors import InvalidId
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pymongo.errors import PyMongoError

from app.db.mongodb import database


logger = logging.getLogger(__name__)


bearer_scheme = HTTPBearer(auto_error=False)
users_collection = database["users"]


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
) -> dict:
    if credentials is None:
        raise HTTPException(
            status_code=401,
            detail="Authentication required.",
        )

    jwt_secret = os.getenv("JWT_SECRET")
    if not jwt_secret:
        raise HTTPException(
            status_code=500,
            detail="Authentication configuration error.",
        )

    try:
        payload = jwt.decode(
            credentials.credentials,
            jwt_secret,
            algorithms=["HS256"],
        )
    except jwt.ExpiredSignatureError as exc:
        raise HTTPException(
            status_code=401,
            detail="Token has expired.",
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise HTTPException(
            status_code=401,
            detail="Invalid authentication token.",
        ) from exc

    user_id = payload.get("sub")
    if not isinstance(user_id, str) or not user_id:
        raise HTTPException(
            status_code=401,
            detail="Invalid authentication token.",
        )

    try:
        user = users_collection.find_one({"_id": ObjectId(user_id)})
    except InvalidId as exc:
        raise HTTPException(
            status_code=401,
            detail="Invalid authentication token.",
        ) from exc
    except PyMongoError as exc:
        logger.exception("MongoDB user lookup failed while validating authentication.")
        raise HTTPException(
            status_code=503,
            detail="Unable to validate authentication. Please try again.",
        ) from exc

    if user is None:
        raise HTTPException(
            status_code=401,
            detail="Authenticated user not found.",
        )

    return user


def require_role(required_role: str) -> Callable:
    def role_dependency(current_user: dict = Depends(get_current_user)) -> dict:
        database_role = current_user.get("role")

        if database_role != required_role:
            raise HTTPException(
                status_code=403,
                detail="You do not have permission to access this resource.",
            )

        return current_user

    return role_dependency


def get_current_officer(
    current_user: dict = Depends(require_role("officer")),
) -> dict:
    if (
        current_user.get("is_active") is not True
        or str(current_user.get("status", "")).strip().casefold() != "active"
        or not isinstance(current_user.get("password_hash"), str)
        or not current_user["password_hash"]
    ):
        raise HTTPException(
            status_code=403,
            detail="The authenticated Officer account is not active and complete.",
        )

    officer_id = current_user.get("officer_id")
    email = current_user.get("email")
    if not isinstance(officer_id, str) or not isinstance(email, str):
        raise HTTPException(
            status_code=403,
            detail="The authenticated account is not linked to an Officer profile.",
        )

    try:
        officer = database["officers"].find_one(
            {
                "officer_id": officer_id,
                "email": email.casefold(),
                "status": "active",
            }
        )
    except PyMongoError as exc:
        logger.exception("MongoDB Officer profile lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to validate Officer access. Please try again.",
        ) from exc

    if (
        officer is None
        or not isinstance(officer.get("password_hash"), str)
        or not officer["password_hash"]
    ):
        raise HTTPException(
            status_code=403,
            detail="The authenticated Officer profile is not active and complete.",
        )
    return officer
