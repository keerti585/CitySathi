
import json
import logging
import math
import re
from datetime import datetime, timezone
from typing import Literal

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status
from fastapi.encoders import jsonable_encoder
from fastapi.responses import Response
from starlette.concurrency import run_in_threadpool
from gridfs.errors import NoFile
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

from app.db.mongodb import database
from app.dependencies.auth_dependencies import get_current_officer, require_role
from app.routes.admin_auth_routes import get_current_admin
from app.services.complaint_assignment_service import (
    ASSIGNED,
    PENDING_ASSIGNMENT,
    PENDING_REGION_MATCH,
    assign_complaint,
    category_label,
    serialize_complaint,
)
from app.services import civic_issue_service
from app.services.gridfs_service import (
    delete_complaint_image,
    retrieve_complaint_image,
    upload_complaint_image,
)
from app.services.notification_service import (
    create_complaint_submitted_notification,
    create_complaint_resolved_notification,
    create_civic_issue_resolved_notification,
)
from app.services.complaint_event_notification_service import (
    notify_administrators_of_submission,
    notify_administrators_of_resolution,
    notify_administrators_of_status_update,
)
from app.services.complaint_email_notification_service import (
    notify_citizen_complaint_resolved,
)
from app.services.priority_service import evaluate_complaint_priority
from app.services.deadline_service import calculate_resolution_deadline
from app.services.image_processing import (
    decode_rgb_image,
    InvalidComplaintImage,
    ImageProcessingOverloaded,
    prepare_compressed_complaint_image,
)
from app.ai.issue_detector import (
    AnnotatedImageGenerationError,
    CivicImageVerificationUnavailable,
    YoloInferenceOverloaded,
    detect_issue,
    verify_civic_image,
)
from app.ai.sightengine_image_detector import (
    build_ai_image_analysis,
    detect_ai_generated_image,
    SightengineVerificationOverloaded,
)
from app.services.upload_limits import MAX_IMAGE_BYTES
from app.services.resolution_validation import (
    ResolutionValidationError,
    validate_resolution_image,
)
from app.services.memory_admission import (
    MemoryAdmissionUnavailable,
    admit_memory_operation,
    release_memory_admission,
    require_memory_admission,
)


logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/api/complaints",
    tags=["Complaints"],
)

complaints_collection = database["complaints"]
regions_collection = database["regions"]
counters_collection = database["counters"]

MAX_IMAGE_SIZE = MAX_IMAGE_BYTES

ALLOWED_IMAGE_TYPES = {
    "image/jpeg",
    "image/png",
    "image/webp",
}


def parse_ai_prediction(
    category: str | None,
    detected_issue: str | None,
    confidence: float | None,
    ai_analysis: str | None,
) -> dict | None:
    if all(
        value is None
        for value in (category, detected_issue, confidence, ai_analysis)
    ):
        return None

    analysis = {}
    if ai_analysis is not None:
        try:
            analysis = json.loads(ai_analysis)
        except json.JSONDecodeError as exc:
            raise HTTPException(
                status_code=422,
                detail="AI analysis must be valid JSON.",
            ) from exc
        if not isinstance(analysis, dict) or analysis.get("success") is not True:
            raise HTTPException(
                status_code=422,
                detail="AI analysis must contain a successful prediction.",
            )

    analysis_category = analysis.get("category", category)
    analysis_issue = analysis.get("detected_issue", detected_issue)
    analysis_confidence = analysis.get("confidence", confidence)

    if (
        not isinstance(analysis_category, str)
        or not analysis_category.strip()
        or not isinstance(analysis_issue, str)
        or not analysis_issue.strip()
        or isinstance(analysis_confidence, bool)
        or not isinstance(analysis_confidence, (int, float))
        or not math.isfinite(analysis_confidence)
        or not 0 <= analysis_confidence <= 1
    ):
        raise HTTPException(
            status_code=422,
            detail="AI prediction fields are incomplete or invalid.",
        )

    normalized_category = analysis_category.strip()
    normalized_issue = analysis_issue.strip()
    normalized_confidence = float(analysis_confidence)
    if (
        (category is not None and category.strip() != normalized_category)
        or (
            detected_issue is not None
            and detected_issue.strip() != normalized_issue
        )
        or (
            confidence is not None
            and not math.isclose(
                confidence,
                normalized_confidence,
                abs_tol=1e-6,
            )
        )
    ):
        raise HTTPException(
            status_code=422,
            detail="AI prediction fields do not match the analysis response.",
        )

    analysis.update(
        success=True,
        category=normalized_category,
        detected_issue=normalized_issue,
        confidence=normalized_confidence,
    )
    return {
        "category": normalized_category,
        "detected_issue": normalized_issue,
        "confidence": normalized_confidence,
        "ai_analysis": analysis,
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
                "detected_issue": 1,
                "confidence": 1,
                "ai_analysis": 1,
                "location": 1,
                "status": 1,
                "status_remarks": 1,
                "status_history": 1,
                "assignment_status": 1,
                "assignment_reason": 1,
                "department_id": 1,
                "department_name": 1,
                "region_id": 1,
                "region_name": 1,
                "city_name": 1,
                "district_name": 1,
                "assigned_officer_id": 1,
                "assigned_officer_name": 1,
                "created_at": 1,
                "image_id": 1,
                "image_url": 1,
                "resolution_image_id": 1,
                "resolution_date": 1,
                "complaint_code": 1,
                "severity": 1,
                "severity_source": 1,
                "is_emergency": 1,
                "priority": 1,
                "priority_score": 1,
                "priority_basis": 1,
                "road_type": 1,
                "road_importance": 1,
                "road_importance_score": 1,
                "road_distance_m": 1,
                "road_classification_status": 1,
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
            resolution_image_id = complaint.get("resolution_image_id")
            ai_analysis = complaint.get("ai_analysis")
            category = (
                complaint.get("category")
                or complaint.get("issue_type")
                or complaint.get("issueType")
                or (
                    ai_analysis.get("category")
                    if isinstance(ai_analysis, dict)
                    else None
                )
            )
            complaint_data = {
                "complaint_id": str(complaint["_id"]),
                "description": complaint.get("description", ""),
                "category": category,
                "category_label": category_label(category),
                "address": address,
                "latitude": latitude,
                "longitude": longitude,
                "status": complaint.get("status"),
                "priority": complaint.get("priority", "Medium"),
                "severity": complaint.get("severity", "Medium"),
                "severity_source": complaint.get("severity_source"),
                "severity_source": complaint.get("severity_source"),
                "is_emergency": complaint.get("is_emergency", False),
                "priority_score": complaint.get("priority_score"),
                "priority_basis": complaint.get("priority_basis"),
                "road_type": complaint.get("road_type"),
                "road_importance": complaint.get("road_importance"),
                "road_importance_score": complaint.get("road_importance_score"),
                "road_distance_m": complaint.get("road_distance_m"),
                "road_classification_status": complaint.get(
                    "road_classification_status", "not_classified"
                ),
                "status_remarks": complaint.get("status_remarks"),
                "status_history": complaint.get("status_history", []),
                "assignment_status": complaint.get(
                    "assignment_status", PENDING_ASSIGNMENT
                ),
                "assignment_reason": complaint.get("assignment_reason"),
                "department_id": complaint.get("department_id"),
                "department_name": complaint.get("department_name"),
                "region_id": complaint.get("region_id"),
                "region_name": complaint.get("region_name"),
                "city_name": complaint.get("city_name"),
                "district_name": complaint.get("district_name"),
                "assigned_officer_id": complaint.get("assigned_officer_id"),
                "assigned_officer_name": complaint.get("assigned_officer_name"),
                "created_at": complaint.get("created_at"),
                "complaint_code": complaint.get("complaint_code"),
                "image_url": complaint.get("image_url"),
                "image_id": (
                    str(image_id) if isinstance(image_id, ObjectId) else image_id
                ),
                "resolution_image_id": (
                    str(resolution_image_id)
                    if isinstance(resolution_image_id, ObjectId)
                    else resolution_image_id
                ),
                "resolution_image_url": (
                    f"/api/complaints/{complaint['_id']}/resolution-image"
                    if resolution_image_id is not None
                    else None
                ),
                "resolution_date": complaint.get("resolution_date"),
            }
            if complaint.get("detected_issue") is not None:
                complaint_data["detected_issue"] = complaint["detected_issue"]
            elif isinstance(ai_analysis, dict) and ai_analysis.get("detected_issue"):
                complaint_data["detected_issue"] = ai_analysis["detected_issue"]
            if complaint.get("confidence") is not None:
                complaint_data["confidence"] = complaint["confidence"]
            elif (
                isinstance(ai_analysis, dict)
                and ai_analysis.get("confidence") is not None
            ):
                complaint_data["confidence"] = ai_analysis["confidence"]
            if ai_analysis is not None:
                complaint_data["ai_analysis"] = ai_analysis
            response.append(complaint_data)
    except PyMongoError as exc:
        logger.exception("Failed to retrieve citizen complaints from MongoDB.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve complaints. Please try again.",
        ) from exc

    return jsonable_encoder(response, custom_encoder={ObjectId: str})


def _complaint_identifier_filter(complaint_id: str) -> dict:
    try:
        return {"_id": ObjectId(complaint_id)}
    except (InvalidId, TypeError):
        if re.fullmatch(r"CI\d{6}", complaint_id.strip().upper()):
            return {"complaint_code": complaint_id.strip().upper()}
        raise HTTPException(
            status_code=404,
            detail="Complaint not found.",
        )


def _assigned_to_officer_filter(officer: dict) -> dict:
    ownership_conditions = []
    officer_mongo_id = officer.get("_id")
    if officer_mongo_id is not None:
        mongo_id_values = [officer_mongo_id]
        mongo_id_string = str(officer_mongo_id)
        if mongo_id_string != officer_mongo_id:
            mongo_id_values.append(mongo_id_string)
        ownership_conditions.append(
            {"assigned_officer_mongo_id": {"$in": mongo_id_values}}
        )

    officer_id = officer.get("officer_id")
    if isinstance(officer_id, str) and officer_id:
        ownership_conditions.extend(
            {field: officer_id}
            for field in (
                "assigned_officer_id",
                "assignedOfficerId",
                "assigned_to",
                "assignedToId",
            )
        )

    if not ownership_conditions:
        raise HTTPException(
            status_code=403,
            detail="Officer profile is missing an assignment identifier.",
        )
    return {"$or": ownership_conditions}


@router.get("/admin")
def get_all_complaints(admin: dict = Depends(get_current_admin)):
    try:
        regions = list(regions_collection.find({"status": "active"}))
        complaints = complaints_collection.find({}).sort("created_at", -1)
        return [
            serialize_complaint(
                complaint,
                image_route="/api/complaints/admin",
                regions=regions,
            )
            for complaint in complaints
        ]
    except PyMongoError as exc:
        logger.exception("Administrator complaint query failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve complaints. Please try again.",
        ) from exc


@router.get("/admin/pending-assignment")
def get_pending_assignments(admin: dict = Depends(get_current_admin)):
    try:
        regions = list(regions_collection.find({"status": "active"}))
        complaints = complaints_collection.find(
            {
                "assignment_status": {
                    "$in": [PENDING_ASSIGNMENT, PENDING_REGION_MATCH]
                }
            }
        ).sort("created_at", -1)
        return [
            serialize_complaint(
                complaint,
                image_route="/api/complaints/admin",
                regions=regions,
            )
            for complaint in complaints
        ]
    except PyMongoError as exc:
        logger.exception("Pending assignment query failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve pending complaints. Please try again.",
        ) from exc


@router.get("/admin/{complaint_id}")
def get_admin_complaint(
    complaint_id: str,
    admin: dict = Depends(get_current_admin),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    try:
        complaint = complaints_collection.find_one(complaint_filter)
    except PyMongoError as exc:
        logger.exception("Administrator complaint lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve complaint. Please try again.",
        ) from exc
    if complaint is None:
        raise HTTPException(status_code=404, detail="Complaint not found.")
    regions = list(regions_collection.find({"status": "active"}))
    return serialize_complaint(
        complaint,
        image_route="/api/complaints/admin",
        regions=regions,
    )


@router.get("/officer")
def get_officer_complaints(
    officer: dict = Depends(get_current_officer),
):
    try:
        complaints = complaints_collection.find(
            {
                "assigned_officer_mongo_id": officer["_id"],
                "assignment_status": ASSIGNED,
            }
        ).sort("created_at", -1)
        return [
            serialize_complaint(
                complaint,
                image_route="/api/complaints/officer",
            )
            for complaint in complaints
        ]
    except PyMongoError as exc:
        logger.exception("Officer complaint query failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve assigned complaints. Please try again.",
        ) from exc


@router.get("/officer/{complaint_id}")
def get_assigned_officer_complaint(
    complaint_id: str,
    officer: dict = Depends(get_current_officer),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    try:
        complaint = complaints_collection.find_one(
            {
                "$and": [
                    complaint_filter,
                    _assigned_to_officer_filter(officer),
                ],
                "assignment_status": ASSIGNED,
            }
        )
    except PyMongoError as exc:
        logger.exception("Assigned Officer complaint lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve complaint. Please try again.",
        ) from exc
    if complaint is None:
        raise HTTPException(
            status_code=404,
            detail="Assigned complaint not found.",
        )
    return serialize_complaint(
        complaint,
        image_route="/api/complaints/officer",
    )


@router.get("/{complaint_id}")
def get_citizen_complaint(
    complaint_id: str,
    current_user: dict = Depends(require_role("citizen")),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    try:
        complaint = complaints_collection.find_one(
            {**complaint_filter, "citizen_id": current_user["_id"]}
        )
    except PyMongoError as exc:
        logger.exception("Citizen complaint lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve complaint. Please try again.",
        ) from exc
    if complaint is None:
        raise HTTPException(status_code=404, detail="Complaint not found.")
    return serialize_complaint(
        complaint,
        image_route=f"/api/complaints",
    )


@router.post("/")
@require_memory_admission
async def create_complaint(
    description: str = Form(""),
    address: str = Form(...),
    latitude: float | None = Form(None),
    longitude: float | None = Form(None),
    gps_accuracy: float | None = Form(None),
    location_source: str = Form("manual"),
    category: str | None = Form(None),
    detected_issue: str | None = Form(None),
    confidence: float | None = Form(None),
    ai_analysis: str | None = Form(None),
    image: UploadFile = File(...),
    current_user: dict = Depends(require_role("citizen")),
):
    if hasattr(gps_accuracy, "default"):
        gps_accuracy = gps_accuracy.default
    if hasattr(location_source, "default"):
        location_source = location_source.default

    # 1. Validate image type
    if image.content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(
            status_code=400,
            detail="Only JPEG, PNG and WEBP images are allowed.",
        )

    # 2. Read and validate image content
    uploaded_contents = await image.read(MAX_IMAGE_SIZE + 1)

    if not uploaded_contents:
        raise HTTPException(
            status_code=400,
            detail="Please upload an image.",
        )
    if len(uploaded_contents) > MAX_IMAGE_SIZE:
        raise HTTPException(
            status_code=413,
            detail="Image size must not exceed 5 MiB.",
        )

    if (latitude is None) != (longitude is None):
        raise HTTPException(
            status_code=400,
            detail="Latitude and longitude must be provided together.",
        )
    if latitude is not None:
        if not math.isfinite(latitude) or not -90 <= latitude <= 90:
            raise HTTPException(status_code=400, detail="Latitude is invalid.")
        if not math.isfinite(longitude) or not -180 <= longitude <= 180:
            raise HTTPException(status_code=400, detail="Longitude is invalid.")
    if gps_accuracy is not None:
        if not math.isfinite(gps_accuracy) or gps_accuracy < 0:
            raise HTTPException(status_code=400, detail="GPS accuracy is invalid.")

    normalized_location_source = location_source.strip().lower()[:40] or "manual"
    ai_image_analysis = build_ai_image_analysis(None)

    try:
        image_contents, processed_content_type, stored_filename = (
            await run_in_threadpool(
                prepare_compressed_complaint_image,
                uploaded_contents,
            )
        )
        try:
            classification = await run_in_threadpool(
                verify_civic_image,
                image_contents,
                processed_content_type,
            )
        except CivicImageVerificationUnavailable as exc:
            logger.warning("Gemini image verification is unavailable.")
            raise HTTPException(
                status_code=503,
                detail="Image verification is temporarily unavailable. Please try again.",
            ) from exc
        if classification == "non_civic":
            raise HTTPException(
                status_code=422,
                detail="This image does not show a visible civic issue. Please upload an image of a civic problem.",
            )
        if classification == "uncertain":
            raise HTTPException(
                status_code=422,
                detail="We couldn't verify a civic issue in this image. Please upload a clearer image.",
            )
        try:
            sightengine_result = await run_in_threadpool(
                detect_ai_generated_image,
                image_contents,
                processed_content_type,
            )
        except SightengineVerificationOverloaded as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except Exception as exc:
            logger.error(
                "Unexpected Sightengine verification error (%s).",
                type(exc).__name__,
            )
            raise HTTPException(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                detail="Image verification failed due to an internal error.",
            ) from None

        ai_image_analysis = build_ai_image_analysis(sightengine_result)
        if ai_image_analysis["classification"] == "ai_generated":
            raise HTTPException(
                status_code=422,
                detail=(
                    "AI-generated image detected. Please upload a genuine photograph "
                    "of the actual civic issue."
                ),
            )

        uploaded_image = await run_in_threadpool(
            decode_rgb_image,
            image_contents,
        )
        try:
            ai_prediction = await run_in_threadpool(
                detect_issue,
                uploaded_image,
                include_annotated_image=True,
            )
        finally:
            uploaded_image.close()
    except YoloInferenceOverloaded as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except ImageProcessingOverloaded as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except HTTPException:
        raise
    except InvalidComplaintImage as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except AnnotatedImageGenerationError as exc:
        logger.exception("AI-annotated complaint image generation failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to prepare the AI-annotated complaint image.",
        ) from exc
    except Exception:
        logger.exception("Authoritative AI detection failed.")
        ai_prediction = {
            "success": False,
            "message": "AI detection service failed.",
        }

    if not isinstance(ai_prediction, dict) or ai_prediction.get("success") is not True:
        raise HTTPException(
            status_code=422,
            detail=(
                "No supported civic issue was detected. "
                "Please upload a clear image showing a pothole, garbage issue, "
                "or damaged streetlight."
            ),
        )

    annotated_image_contents = (
        ai_prediction.pop("annotated_image", None)
        if isinstance(ai_prediction, dict)
        else None
    )
    detected_category = (
        ai_prediction.get("category")
        if isinstance(ai_prediction, dict)
        and ai_prediction.get("success") is True
        else None
    )
    detected_issue_name = (
        ai_prediction.get("detected_issue")
        if isinstance(ai_prediction, dict)
        and ai_prediction.get("success") is True
        else None
    )
    detected_confidence = (
        ai_prediction.get("confidence")
        if isinstance(ai_prediction, dict)
        and ai_prediction.get("success") is True
        else None
    )
    priority_data = await run_in_threadpool(
        evaluate_complaint_priority,
        category=detected_category or category or detected_issue_name,
        description=description,
        detected_issue=detected_issue_name,
        latitude=latitude,
        longitude=longitude,
    )

    # 3. Store the processed image used by all verification and detection steps.
    try:
        image_id = await run_in_threadpool(
            upload_complaint_image,
            image_contents,
            filename=stored_filename,
            content_type=processed_content_type,
        )
    except PyMongoError as exc:
        logger.exception("GridFS image upload failed.")
        raise HTTPException(
            status_code=502,
            detail="Image upload failed. Please try again.",
        ) from exc

    original_image_id = image_id
    annotated_image_id = None
    try:
        if annotated_image_contents:
            annotated_image_id = await run_in_threadpool(
                upload_complaint_image,
                annotated_image_contents,
                filename="ai-detected.png",
                content_type="image/png",
            )
    except PyMongoError as exc:
        for stored_id in {image_id, original_image_id, annotated_image_id}:
            if stored_id is not None:
                try:
                    await run_in_threadpool(delete_complaint_image, stored_id)
                except PyMongoError:
                    logger.exception("Failed to clean up an unused complaint image.")
        logger.exception("Original or AI-annotated complaint image upload failed.")
        raise HTTPException(
            status_code=502,
            detail="Image upload failed. Please try again.",
        ) from exc
    del uploaded_contents, image_contents, annotated_image_contents
    release_memory_admission()

    # 4. Allocate a public code and save the complaint in MongoDB
    try:
        complaint_code = await run_in_threadpool(generate_complaint_code)
        created_at = datetime.now(timezone.utc)
        resolution_deadline = await run_in_threadpool(
            calculate_resolution_deadline,
            created_at,
            priority_data.get("priority"),
        )
        complaint = {
            "citizen_id": current_user["_id"],
            "description": description.strip(),
            "category": detected_category,
            "detected_issue": detected_issue_name,
            "confidence": detected_confidence,
            **priority_data,
            "location": {
                "address": address.strip(),
                "latitude": latitude,
                "longitude": longitude,
            },
            "latitude": latitude,
            "longitude": longitude,
            "gps_accuracy": gps_accuracy,
            "location_source": normalized_location_source,
            "ai_image_analysis": ai_image_analysis,
            "image_id": image_id,
            "original_image_id": original_image_id,
            "complaint_code": complaint_code,
            "status": "Pending",
            "status_remarks": None,
            "status_history": [
                {
                    "status": "Pending",
                    "remarks": "Complaint submitted.",
                    "actor_role": "citizen",
                    "actor_id": str(current_user["_id"]),
                    "created_at": created_at,
                }
            ],
            "assignment_status": PENDING_ASSIGNMENT,
            "assignment_reason": "Automatic assignment has not yet been evaluated.",
            "assigned_officer_mongo_id": None,
            "assigned_officer_id": None,
            "assigned_officer_name": None,
            "department_id": None,
            "department_name": None,
            "region_id": None,
            "region_name": None,
            "created_at": created_at,
            "updated_at": created_at,
            "resolution_deadline": resolution_deadline,
            "resolution_period_days": int(
                (resolution_deadline - created_at).total_seconds() // 86400
            ),
            "deadline_calculated_at": created_at,
            "overdue_initial_notified_at": None,
            "last_escalation_at": None,
            "escalation_history": [],
        }
        if annotated_image_id is not None:
            complaint["ai_annotated_image_id"] = annotated_image_id
        if isinstance(ai_prediction, dict) and ai_prediction.get("success") is True:
            complaint["ai_analysis"] = ai_prediction
            complaint.update(ai_prediction)
        result = await run_in_threadpool(
            complaints_collection.insert_one,
            complaint,
        )
    except Exception as exc:
        logger.exception("Failed to allocate a complaint code or save complaint.")
        for stored_id in {image_id, original_image_id, annotated_image_id}:
            if stored_id is not None:
                try:
                    await run_in_threadpool(delete_complaint_image, stored_id)
                except Exception:
                    logger.exception(
                        "Failed to clean up GridFS image after complaint insertion failed."
                    )
        raise HTTPException(
            status_code=503,
            detail="Unable to save complaint. Please try again.",
        ) from exc

    assignment = {
        "assignment_status": PENDING_ASSIGNMENT,
        "assignment_reason": "Automatic assignment has not yet been evaluated.",
    }
    try:
        assignment = await run_in_threadpool(
            assign_complaint,
            result.inserted_id,
        )
    except PyMongoError:
        logger.exception(
            "Complaint was saved, but automatic assignment could not be evaluated."
        )
        assignment_reason = (
            "Automatic assignment could not be completed because a database "
            "operation failed; retry is required."
        )
        try:
            await run_in_threadpool(
                complaints_collection.update_one,
                {
                    "_id": result.inserted_id,
                    "assignment_status": {
                        "$in": [PENDING_ASSIGNMENT, PENDING_REGION_MATCH]
                    },
                    "assigned_officer_mongo_id": None,
                    "status": "Pending",
                },
                {
                    "$set": {
                        "assignment_status": PENDING_ASSIGNMENT,
                        "assignment_reason": assignment_reason,
                        "assignment_updated_at": datetime.now(timezone.utc),
                    }
                },
            )
        except PyMongoError:
            logger.exception(
                "The pending assignment failure reason could not be saved."
            )
        assignment = {
            "assignment_status": PENDING_ASSIGNMENT,
            "assignment_reason": assignment_reason,
        }

    civic_issue = None
    civic_issue_grouping_pending = False
    if assignment.get("assignment_status") == ASSIGNED:
        try:
            civic_issue = await run_in_threadpool(
                civic_issue_service.ensure_civic_issue,
                result.inserted_id,
            )
        except (PyMongoError, TimeoutError, ValueError):
            logger.exception(
                "Complaint was saved and assigned, but civic issue grouping "
                "could not be completed."
            )
            civic_issue_grouping_pending = True

    notification_saved = None
    preferences = current_user.get("preferences") or {}
    if preferences.get("in_app_notifications", True):
        try:
            await run_in_threadpool(
                create_complaint_submitted_notification,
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

    try:
        await run_in_threadpool(
            notify_administrators_of_submission,
            complaint_object_id=result.inserted_id,
            complaint_code=complaint_code,
            issue_type=detected_category,
            location=address,
            priority=priority_data.get("priority") or "Medium",
            severity=priority_data.get("severity"),
            citizen_name=(
                current_user.get("name")
                or current_user.get("full_name")
                or current_user.get("username")
            ),
            citizen_email=current_user.get("email"),
            created_at=created_at,
        )
    except PyMongoError:
        logger.exception(
            "Complaint was saved, but Administrator notifications could not be stored."
        )

    response = {
        "message": "Complaint submitted successfully.",
        "complaint_id": str(result.inserted_id),
        "complaint_code": complaint_code,
        "status": (
            "Assigned"
            if assignment.get("assignment_status") == ASSIGNED
            else "Pending"
        ),
        "image_id": str(image_id),
        "notification_saved": notification_saved,
        "civic_issue_code": civic_issue.get("issue_code") if civic_issue else None,
        "civic_issue_grouping_pending": civic_issue_grouping_pending,
        **priority_data,
        **assignment,
    }
    if isinstance(ai_prediction, dict) and ai_prediction.get("success") is True:
        response.update(
            category=ai_prediction["category"],
            category_label=category_label(ai_prediction["category"]),
            detected_issue=ai_prediction["detected_issue"],
            confidence=ai_prediction["confidence"],
        )
    return response


@router.get("/{complaint_id}/image")
def get_complaint_image(
    complaint_id: str,
    current_user: dict = Depends(require_role("citizen")),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    try:
        complaint = complaints_collection.find_one(
            {**complaint_filter, "citizen_id": current_user["_id"]},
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

    return _image_response(complaint["image_id"])


@router.get("/admin/{complaint_id}/image")
def get_admin_complaint_image(
    complaint_id: str,
    admin: dict = Depends(get_current_admin),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    try:
        complaint = complaints_collection.find_one(
            complaint_filter,
            {"image_id": 1},
        )
    except PyMongoError as exc:
        logger.exception("Administrator complaint image lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve complaint image. Please try again.",
        ) from exc
    if complaint is None or complaint.get("image_id") is None:
        raise HTTPException(status_code=404, detail="Complaint image not found.")
    return _image_response(complaint["image_id"])


@router.get("/admin/{complaint_id}/resolution-image")
def get_admin_complaint_resolution_image(
    complaint_id: str,
    admin: dict = Depends(get_current_admin),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    try:
        complaint = complaints_collection.find_one(
            complaint_filter,
            {"resolution_image_id": 1},
        )
    except PyMongoError as exc:
        logger.exception("Administrator resolution image lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve resolution photo. Please try again.",
        ) from exc
    if complaint is None or complaint.get("resolution_image_id") is None:
        raise HTTPException(status_code=404, detail="Resolution photo not found.")
    return _image_response(complaint["resolution_image_id"])


@router.get("/officer/{complaint_id}/image")
def get_assigned_complaint_image(
    complaint_id: str,
    officer: dict = Depends(get_current_officer),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    try:
        complaint = complaints_collection.find_one(
            {
                "$and": [
                    complaint_filter,
                    _assigned_to_officer_filter(officer),
                ],
                "assignment_status": ASSIGNED,
            },
            {
                "image_id": 1,
                "original_image_id": 1,
                "photo": 1,
                "photo_content_type": 1,
            },
        )
    except PyMongoError as exc:
        logger.exception("Assigned Officer complaint image lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve complaint image. Please try again.",
        ) from exc
    if complaint is None:
        raise HTTPException(status_code=404, detail="Complaint image not found.")
    if complaint.get("original_image_id") is not None:
        return _image_response(complaint["original_image_id"])
    if complaint.get("image_id") is not None:
        return _image_response(complaint["image_id"])
    if complaint.get("photo") is not None:
        photo = complaint["photo"]
        content = bytes(photo) if hasattr(photo, "__bytes__") else bytes(photo)
        return Response(
            content=content,
            media_type=complaint.get("photo_content_type") or "image/jpeg",
            headers={
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )

    raise HTTPException(status_code=404, detail="Complaint image not found.")


@router.get("/officer/{complaint_id}/ai-image")
def get_assigned_ai_annotated_complaint_image(
    complaint_id: str,
    officer: dict = Depends(get_current_officer),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    try:
        complaint = complaints_collection.find_one(
            {
                "$and": [
                    complaint_filter,
                    _assigned_to_officer_filter(officer),
                ],
                "assignment_status": ASSIGNED,
            },
            {"ai_annotated_image_id": 1},
        )
    except PyMongoError as exc:
        logger.exception("Assigned Officer AI-annotated image lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve the AI-annotated image. Please try again.",
        ) from exc
    if complaint is None or complaint.get("ai_annotated_image_id") is None:
        raise HTTPException(
            status_code=404,
            detail="AI-annotated complaint image not found.",
        )
    return _image_response(complaint["ai_annotated_image_id"])


@router.get("/{complaint_id}/resolution-image")
def get_citizen_resolution_image(
    complaint_id: str,
    current_user: dict = Depends(require_role("citizen")),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    try:
        complaint = complaints_collection.find_one(
            {
                **complaint_filter,
                "citizen_id": current_user["_id"],
            },
            {"resolution_image_id": 1},
        )
    except PyMongoError as exc:
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve resolution photo. Please try again.",
        ) from exc
    if complaint is None or complaint.get("resolution_image_id") is None:
        raise HTTPException(status_code=404, detail="Resolution photo not found.")
    return _image_response(complaint["resolution_image_id"])


@router.get("/officer/{complaint_id}/resolution-image")
def get_assigned_resolution_image(
    complaint_id: str,
    officer: dict = Depends(get_current_officer),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    try:
        complaint = complaints_collection.find_one(
            {
                "$and": [
                    complaint_filter,
                    _assigned_to_officer_filter(officer),
                ],
                "assignment_status": ASSIGNED,
            },
            {"resolution_image_id": 1},
        )
    except PyMongoError as exc:
        logger.exception("Assigned Officer resolution image lookup failed.")
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve resolution photo. Please try again.",
        ) from exc
    if complaint is None or complaint.get("resolution_image_id") is None:
        raise HTTPException(
            status_code=404,
            detail="Resolution photo not found.",
        )
    return _image_response(complaint["resolution_image_id"])


def _image_response(stored_image_id):
    try:
        image_id = (
            stored_image_id
            if isinstance(stored_image_id, ObjectId)
            else ObjectId(stored_image_id)
        )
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


@router.patch("/officer/{complaint_id}/status")
async def update_assigned_complaint_status(
    complaint_id: str,
    status_value: Literal["Assigned", "In Progress", "Resolved"] = Form(..., alias="status"),
    remarks: str = Form(""),
    resolution_photo: UploadFile | None = File(None),
    officer: dict = Depends(get_current_officer),
):
    complaint_filter = _complaint_identifier_filter(complaint_id)
    normalized_remarks = remarks.strip()
    if len(normalized_remarks) > 2000:
        raise HTTPException(
            status_code=422,
            detail="Remarks must be 2000 characters or fewer.",
        )
    if status_value == "Resolved" and resolution_photo is None:
        raise HTTPException(
            status_code=422,
            detail="Upload a resolution photograph before resolving the complaint.",
        )
    resolution_image_id = None
    if resolution_photo is not None:
        if resolution_photo.content_type not in ALLOWED_IMAGE_TYPES:
            raise HTTPException(
                status_code=400,
                detail="Only JPEG, PNG and WEBP resolution photos are allowed.",
            )
        try:
            async with admit_memory_operation():
                image_contents = await resolution_photo.read(MAX_IMAGE_SIZE + 1)
                if not image_contents:
                    raise HTTPException(
                        status_code=400,
                        detail="The resolution photo is empty.",
                    )
                if len(image_contents) > MAX_IMAGE_SIZE:
                    raise HTTPException(
                        status_code=400,
                        detail="Resolution photo size must not exceed 5 MB.",
                    )
                validated_resolution = await run_in_threadpool(
                    validate_resolution_image,
                    image_contents,
                    resolution_photo.content_type,
                )
                try:
                    resolution_image_id = await run_in_threadpool(
                        upload_complaint_image,
                        validated_resolution.content,
                        filename=resolution_photo.filename or "resolution-image",
                        content_type=validated_resolution.content_type,
                    )
                except PyMongoError as exc:
                    logger.exception("GridFS resolution image upload failed.")
                    raise HTTPException(
                        status_code=502,
                        detail="Resolution photo upload failed. Please try again.",
                    ) from exc
                finally:
                    del image_contents, validated_resolution
        except MemoryAdmissionUnavailable as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        except ResolutionValidationError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    allowed_current_statuses = {
        "Assigned": ["Pending", "pending", "New", "new"],
        "In Progress": ["Assigned", "assigned"],
        "Resolved": ["Pending", "pending", "In Progress", "in_progress"],
    }[status_value]
    now = datetime.now(timezone.utc)
    update_fields = {
        "status": status_value,
        "status_remarks": normalized_remarks or None,
        "updated_at": now,
    }
    if status_value == "In Progress":
        update_fields["work_started_at"] = now
    if status_value == "Resolved":
        update_fields["resolution_remarks"] = normalized_remarks or None
        update_fields["resolution_date"] = now
    if resolution_image_id is not None:
        update_fields["resolution_image_id"] = resolution_image_id

    status_filter = {
        "$and": [
            complaint_filter,
            _assigned_to_officer_filter(officer),
        ],
        "assignment_status": ASSIGNED,
        "status": {"$in": allowed_current_statuses},
    }

    try:
        complaint_before_update = await run_in_threadpool(
            complaints_collection.find_one,
            status_filter,
            {
                "_id": 1,
                "citizen_id": 1,
                "complaint_code": 1,
                "complaint_id": 1,
                "civic_issue_id": 1,
                "category": 1,
                "assigned_officer_name": 1,
                "status": 1,
                "location": 1,
                "severity": 1,
                "priority": 1,
            },
        )
    except PyMongoError as exc:
        if resolution_image_id is not None:
            await run_in_threadpool(delete_complaint_image, resolution_image_id)
        raise HTTPException(
            status_code=503,
            detail="Unable to validate complaint status. Please try again.",
        ) from exc

    if complaint_before_update is None:
        if resolution_image_id is not None:
            await run_in_threadpool(delete_complaint_image, resolution_image_id)
        raise HTTPException(
            status_code=409,
            detail="The complaint status changed or is not assigned to this officer.",
        )

    grouped_reports = None
    status_history_event = {
        "status": status_value,
        "remarks": normalized_remarks,
        "actor_role": "officer",
        "actor_id": officer["officer_id"],
        "created_at": now,
    }
    civic_issue = None
    if complaint_before_update.get("civic_issue_id") is not None:
        try:
            civic_issue = await run_in_threadpool(
                civic_issue_service.get_civic_issue_for_complaint,
                complaint_before_update["_id"],
            )
            if civic_issue is not None:
                _previous_issue, grouped_reports = (
                    await run_in_threadpool(
                        civic_issue_service.update_civic_issue_status,
                        civic_issue,
                        ownership_filter=_assigned_to_officer_filter(officer),
                        assigned_status=ASSIGNED,
                        allowed_current_statuses=allowed_current_statuses,
                        update_fields=update_fields,
                        status_history_event=status_history_event,
                    )
                )
        except (PyMongoError, TimeoutError) as exc:
            if resolution_image_id is not None:
                try:
                    await run_in_threadpool(
                        delete_complaint_image,
                        resolution_image_id,
                    )
                except PyMongoError:
                    logger.exception("Failed to clean up an unused resolution photo.")
            logger.exception("Officer civic issue status update failed.")
            raise HTTPException(
                status_code=503,
                detail="Unable to update civic issue. Please try again.",
            ) from exc

    if civic_issue is not None:
        if not grouped_reports or len(grouped_reports) != civic_issue.get(
            "report_count", len(grouped_reports or [])
        ):
            if resolution_image_id is not None:
                try:
                    await run_in_threadpool(
                        delete_complaint_image,
                        resolution_image_id,
                    )
                except PyMongoError:
                    logger.exception("Failed to clean up an unused resolution photo.")
            raise HTTPException(
                status_code=409,
                detail=(
                    "The civic issue changed or contains reports that are no "
                    "longer assigned to this Officer. Refresh and retry."
                ),
            )
    else:
        try:
            result = await run_in_threadpool(
                complaints_collection.update_one,
                status_filter,
                {
                    "$set": update_fields,
                    "$push": {"status_history": status_history_event},
                },
            )
        except PyMongoError as exc:
            if resolution_image_id is not None:
                try:
                    await run_in_threadpool(
                        delete_complaint_image,
                        resolution_image_id,
                    )
                except PyMongoError:
                    logger.exception("Failed to clean up an unused resolution photo.")
            logger.exception("Officer complaint status update failed.")
            raise HTTPException(
                status_code=503,
                detail="Unable to update complaint. Please try again.",
            ) from exc

        if result.matched_count != 1:
            if resolution_image_id is not None:
                try:
                    await run_in_threadpool(
                        delete_complaint_image,
                        resolution_image_id,
                    )
                except PyMongoError:
                    logger.exception("Failed to clean up an unused resolution photo.")
            raise HTTPException(
                status_code=409,
                detail=(
                    "The complaint status changed or the complaint is no longer "
                    "assigned to this Officer. Refresh and retry."
                ),
            )

    if status_value != "Resolved":
        master_code = (
            civic_issue.get("issue_code")
            if civic_issue is not None
            else (
                complaint_before_update.get("complaint_code")
                or complaint_before_update.get("complaint_id")
                or str(complaint_before_update["_id"])
            )
        )
        try:
            await run_in_threadpool(
                notify_administrators_of_status_update,
                complaint_code=master_code,
                issue_type=(
                    civic_issue.get("category")
                    if civic_issue is not None
                    else complaint_before_update.get("category")
                )
                or "Complaint",
                previous_status=complaint_before_update.get("status") or "Pending",
                status=status_value,
                location=complaint_before_update.get("location"),
                severity=complaint_before_update.get("severity"),
                priority=complaint_before_update.get("priority"),
                officer_name=(
                    complaint_before_update.get("assigned_officer_name")
                    or officer.get("name")
                ),
                changed_at=now,
            )
        except PyMongoError:
            logger.exception(
                "Officer status changed, but Administrator status notification "
                "could not be stored."
            )

    if status_value == "Resolved":
        resolved_complaints = grouped_reports or [complaint_before_update]
        notified_citizens = set()
        for resolved_complaint in resolved_complaints:
            citizen_id = resolved_complaint.get("citizen_id")
            try:
                citizen_object_id = (
                    citizen_id
                    if isinstance(citizen_id, ObjectId)
                    else ObjectId(str(citizen_id))
                )
            except (InvalidId, TypeError):
                citizen_object_id = None
            complaint_code = (
                resolved_complaint.get("complaint_code")
                or resolved_complaint.get("complaint_id")
                or str(resolved_complaint["_id"])
            )
            if citizen_object_id is not None:
                if civic_issue is not None:
                    if citizen_object_id not in notified_citizens:
                        notified_citizens.add(citizen_object_id)
                        try:
                            await run_in_threadpool(
                                create_civic_issue_resolved_notification,
                                citizen_id=citizen_object_id,
                                civic_issue_id=civic_issue["_id"],
                                civic_issue_code=civic_issue["issue_code"],
                                complaint_id=resolved_complaint["_id"],
                                complaint_code=complaint_code,
                                issue_type=(
                                    civic_issue.get("category")
                                    or resolved_complaint.get("category")
                                    or "Civic issue"
                                ),
                                resolved_at=now,
                                resolution_image_url=(
                                    f"/api/complaints/{resolved_complaint['_id']}"
                                    "/resolution-image"
                                ),
                            )
                        except PyMongoError:
                            logger.exception(
                                "Civic issue resolved, but its citizen "
                                "notification could not be saved."
                            )
                else:
                    try:
                        await run_in_threadpool(
                            create_complaint_resolved_notification,
                            citizen_id=citizen_object_id,
                            complaint_id=resolved_complaint["_id"],
                            complaint_code=complaint_code,
                            issue_type=(
                                resolved_complaint.get("category")
                                or "Civic issue"
                            ),
                            resolved_at=now,
                        )
                    except PyMongoError:
                        logger.exception(
                            "Complaint resolved, but its citizen notification could not be saved."
                        )

            await run_in_threadpool(
                notify_citizen_complaint_resolved,
                citizen_id=citizen_id,
                complaint_id=complaint_code,
                resolved_at=now,
            )
        resolved_complaint_code = (
            complaint_before_update.get("complaint_code")
            or complaint_before_update.get("complaint_id")
            or str(complaint_before_update["_id"])
        )
        try:
            await run_in_threadpool(
                notify_administrators_of_resolution,
                civic_issue_id=(
                    civic_issue.get("_id")
                    if civic_issue is not None
                    else complaint_before_update["_id"]
                ),
                civic_issue_code=(
                    civic_issue.get("issue_code")
                    if civic_issue is not None
                    else None
                ),
                complaint_code=resolved_complaint_code,
                issue_type=(
                    civic_issue.get("category")
                    if civic_issue is not None
                    else complaint_before_update.get("category")
                )
                or "Complaint",
                officer_name=(
                    complaint_before_update.get("assigned_officer_name")
                    or officer.get("name")
                ),
                resolved_at=now,
                location=complaint_before_update.get("location"),
                severity=complaint_before_update.get("severity"),
                priority=complaint_before_update.get("priority"),
                resolution_image_url=(
                    f"/api/complaints/{complaint_before_update['_id']}/resolution-image"
                    if resolution_image_id is not None
                    else None
                ),
            )
        except PyMongoError:
            logger.exception(
                "Complaint was resolved, but Administrator notification could not be stored."
            )

    try:
        complaint = await run_in_threadpool(
            complaints_collection.find_one,
            complaint_filter,
        )
    except PyMongoError as exc:
        logger.exception("Updated complaint could not be reloaded.")
        raise HTTPException(
            status_code=503,
            detail="Complaint was updated, but its latest details could not be loaded.",
        ) from exc
    if complaint is None:
        raise HTTPException(status_code=404, detail="Complaint not found.")
    return serialize_complaint(
        complaint,
        image_route="/api/complaints/officer",
    )
