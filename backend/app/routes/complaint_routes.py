
import logging
from datetime import datetime, timezone

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from gridfs.errors import NoFile
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

from app.db.mongodb import database
from app.dependencies.auth_dependencies import require_role
from app.services.gridfs_service import (
    delete_complaint_image,
    retrieve_complaint_image,
    upload_complaint_image,
)
from app.services.notification_service import (
    create_complaint_submitted_notification,
)
from app.services.complaint_assignment_service import (
    complaint_unassigned_reason,
    department_for_category,
    eligible_officers,
    resolve_region,
)


logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/complaints",
    tags=["Complaints"],
)

complaints_collection = database["complaints"]
counters_collection = database["counters"]

MAX_IMAGE_SIZE = 5 * 1024 * 1024

ALLOWED_IMAGE_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
}


def generate_complaint_code() -> str:
    counter_query = {"_id": "complaint_code"}
    counter_update = {"$inc": {"sequence": 1}}

    try:
        counter = counters_collection.find_one_and_update(
            counter_query,
            counter_update,
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        counter = counters_collection.find_one_and_update(
            counter_query,
            counter_update,
            return_document=ReturnDocument.AFTER,
        )

    if counter is None:
        raise RuntimeError("Unable to allocate a complaint code.")

    return f"CI{counter['sequence']:06d}"


@router.get("/mine")
def get_my_complaints(
    current_user: dict = Depends(require_role("citizen")),
):
    citizen_id = current_user["_id"]

    try:
        complaints = complaints_collection.find(
            {"citizen_id": citizen_id},
            {
                "description": 1,
                "category": 1,
                "issue_type": 1,
                "issueType": 1,
                "location": 1,
                "region": 1,
                "status": 1,
                "created_at": 1,
                "image_id": 1,
                "image_url": 1,
                "complaint_code": 1,
            },
        )
        response = []

        for complaint in complaints:
            location = complaint.get("location") or {}
            if isinstance(location, dict):
                address = location.get("address")
                latitude = location.get("latitude")
                longitude = location.get("longitude")
            else:
                address = location
                latitude = complaint.get("latitude")
                longitude = complaint.get("longitude")

            image_id = complaint.get("image_id")
            response.append(
                {
                    "complaint_id": str(complaint["_id"]),
                    "description": complaint.get("description", ""),
                    "category": (
                        complaint.get("category")
                        or complaint.get("issue_type")
                        or complaint.get("issueType")
                    ),
                    "region": complaint.get("region"),
                    "address": address,
                    "latitude": latitude,
                    "longitude": longitude,
                    "status": complaint.get("status"),
                    "created_at": complaint.get("created_at"),
                    "complaint_code": complaint.get("complaint_code"),
                    "image_url": complaint.get("image_url"),
                    "image_id": (
                        str(image_id) if isinstance(image_id, ObjectId) else image_id
                    ),
                }
            )
    except PyMongoError as exc:
        logger.exception("Failed to retrieve citizen complaints from MongoDB.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve complaints. Please try again.",
        ) from exc

    return response


@router.post("/")
async def create_complaint(
    description: str = Form(""),
    address: str = Form(...),
    category: str = Form(...),
    region: str = Form(...),
    latitude: float | None = Form(None),
    longitude: float | None = Form(None),
    image: UploadFile = File(...),
    current_user: dict = Depends(require_role("citizen")),
):
    # 1. Validate image type
    if image.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=400,
            detail="Only JPEG, PNG and WEBP images are allowed.",
        )

    # 2. Read and validate image size
    image_contents = await image.read(MAX_IMAGE_SIZE + 1)

    if not image_contents:
        raise HTTPException(
            status_code=400,
            detail="Please upload an image.",
        )

    if len(image_contents) > MAX_IMAGE_SIZE:
        raise HTTPException(
            status_code=400,
            detail="Image size must not exceed 5 MB.",
        )

    category = category.strip()
    region = region.strip()
    if not category or not department_for_category(category):
        raise HTTPException(
            status_code=400,
            detail="Select a supported complaint category.",
        )
    if not region:
        raise HTTPException(
            status_code=400,
            detail="Select the complaint region.",
        )

    # 3. Upload image to GridFS
    try:
        image_id = upload_complaint_image(
            image_contents,
            filename=image.filename or "complaint-image",
            content_type=image.content_type,
        )
    except PyMongoError as exc:
        logger.exception("GridFS image upload failed.")
        raise HTTPException(
            status_code=502,
            detail="Image upload failed. Please try again.",
        ) from exc

    # 4. Allocate a public code and save the complaint in MongoDB
    try:
        complaint_code = generate_complaint_code()
        created_at = datetime.now(timezone.utc)
        department = department_for_category(category)
        complaint_region, region_is_registered = resolve_region(region, address)
        complaint_region = complaint_region or None
        eligible = (
            eligible_officers(department, complaint_region)
            if region_is_registered
            else []
        )
        assignment_reason = (
            "No officer has been assigned yet."
            if eligible
            else complaint_unassigned_reason(
                department,
                complaint_region,
                region_is_registered,
            )
        )
        complaint = {
            "citizen_id": current_user["_id"],
            "description": description.strip(),
            "category": category,
            "department": department,
            "region": complaint_region,
            "priority": "Medium",
            "location": {
                "address": address.strip(),
                "latitude": latitude,
                "longitude": longitude,
            },
            "image_id": image_id,
            "complaint_code": complaint_code,
            "status": "Pending",
            "assigned_officer_id": None,
            "assignment_status": "unassigned",
            "assignment_reason": assignment_reason,
            "created_at": created_at,
        }
        result = complaints_collection.insert_one(complaint)
    except Exception as exc:
        logger.exception("Failed to allocate a complaint code or save complaint.")
        try:
            delete_complaint_image(image_id)
        except Exception:
            logger.exception(
                "Failed to clean up GridFS image after complaint insertion failed."
            )
        raise HTTPException(
            status_code=503,
            detail="Unable to save complaint. Please try again.",
        ) from exc

    notification_saved = None
    preferences = current_user.get("preferences") or {}
    if preferences.get("in_app_notifications", True):
        try:
            create_complaint_submitted_notification(
                citizen_id=current_user["_id"],
                complaint_id=result.inserted_id,
                complaint_code=complaint_code,
                created_at=created_at,
            )
            notification_saved = True
        except PyMongoError:
            logger.exception(
                "Complaint was saved, but its submission notification could not be stored."
            )
            notification_saved = False

    return {
        "message": "Complaint submitted successfully.",
        "complaint_id": str(result.inserted_id),
        "complaint_code": complaint_code,
        "status": "Pending",
        "image_id": str(image_id),
        "notification_saved": notification_saved,
    }


@router.get("/{complaint_id}/image")
def get_complaint_image(
    complaint_id: str,
    current_user: dict = Depends(require_role("citizen")),
):
    try:
        complaint_object_id = ObjectId(complaint_id)
    except InvalidId as exc:
        raise HTTPException(
            status_code=404,
            detail="Complaint image not found.",
        ) from exc

    try:
        complaint = complaints_collection.find_one(
            {
                "_id": complaint_object_id,
                "citizen_id": current_user["_id"],
            },
            {"image_id": 1},
        )
    except PyMongoError as exc:
        logger.exception("Failed to find complaint image in MongoDB.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve complaint image. Please try again.",
        ) from exc

    if complaint is None or complaint.get("image_id") is None:
        raise HTTPException(
            status_code=404,
            detail="Complaint image not found.",
        )

    try:
        image_id = complaint["image_id"]
        if not isinstance(image_id, ObjectId):
            image_id = ObjectId(image_id)
        image = retrieve_complaint_image(image_id)
    except (InvalidId, TypeError, NoFile) as exc:
        raise HTTPException(
            status_code=404,
            detail="Complaint image not found.",
        ) from exc
    except PyMongoError as exc:
        logger.exception("Failed to retrieve complaint image from GridFS.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve complaint image. Please try again.",
        ) from exc

    return Response(
        content=image["content"],
        media_type=image["content_type"],
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )
