from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, EmailStr, Field
from pymongo.errors import PyMongoError
from bson import ObjectId
from fastapi.encoders import jsonable_encoder
from datetime import datetime, timezone

from app.db.mongodb import database
from app.services import civic_issue_service
from app.services.officer_service import (
    OfficerServiceError,
    activate_officer,
    authenticate_officer,
    change_officer_password,
    create_officer,
    get_active_officer,
    list_officers,
    reset_officer_password,
    reset_officer_activation_code,
    update_officer,
    update_officer_profile,
    verify_officer_activation,
)
from app.services.officer_security_services import (
    OfficerSecurityDependencyUnavailable,
    check_officer_rate_limit,
    get_officer_security_store,
)
from app.services.security import (
    create_officer_access_token,
    require_admin,
    require_officer,
)

router = APIRouter(prefix="/officers", tags=["Officers"])
officers_collection = database["officers"]
users_collection = database["users"]
complaints_collection = database["complaints"]


def _officer_deadline_status(report):
    deadline = report.get("resolution_deadline")
    if isinstance(deadline, str):
        try:
            deadline = datetime.fromisoformat(deadline.replace("Z", "+00:00"))
        except ValueError:
            deadline = None
    if not isinstance(deadline, datetime):
        return None, "Not configured", None
    if deadline.tzinfo is None:
        deadline = deadline.replace(tzinfo=timezone.utc)
    else:
        deadline = deadline.astimezone(timezone.utc)
    status = str(report.get("status") or "")
    if status.strip().lower() in {"resolved", "closed", "completed"}:
        return deadline, "Resolved", False
    now = datetime.now(timezone.utc)
    remaining = deadline.date() - now.date()
    if remaining.days < 0:
        overdue = max((now.date() - deadline.date()).days, 1)
        return deadline, f"Overdue by {overdue} day{'s' if overdue != 1 else ''}", True
    if remaining.days == 0:
        return deadline, "Due today", False
    return deadline, f"{remaining.days} day{'s' if remaining.days != 1 else ''} remaining", False


def _mongo_json_value(value):
    if isinstance(value, ObjectId):
        return str(value)
    if isinstance(value, dict):
        return {key: _mongo_json_value(item) for key, item in value.items()}
    if isinstance(value, (list, tuple, set)):
        return [_mongo_json_value(item) for item in value]
    return value


def _officer_assignment_values(officer_id):
    assignment_values = {officer_id}
    officer_records = [
        officers_collection.find_one(
            {"officer_id": officer_id},
            {"_id": 1},
        ),
        users_collection.find_one(
            {
                "role": "officer",
                "$or": [
                    {"officer_id": officer_id},
                    {"id": officer_id},
                ],
            },
            {"_id": 1},
        ),
    ]
    for officer in officer_records:
        if officer is not None:
            assignment_values.add(officer["_id"])
            assignment_values.add(str(officer["_id"]))
    return assignment_values


def _serialize_civic_issue(issue, reports):
    canonical = civic_issue_service.canonical_civic_issue_report(reports)
    deadline, deadline_status, is_overdue = _officer_deadline_status(canonical or {})
    location = issue.get("location") or {}
    if not isinstance(location, dict):
        location = {"address": location}
    canonical_location = (canonical or {}).get("location") or {}
    if not isinstance(canonical_location, dict):
        canonical_location = {"address": canonical_location}
    canonical_id = (canonical or {}).get("_id")
    image_id = (
        (canonical or {}).get("original_image_id")
        or (canonical or {}).get("image_id")
    )
    ordered_reports = (
        [canonical]
        + [report for report in reports if report.get("_id") != canonical_id]
        if canonical is not None
        else reports
    )
    complaint_ids = []
    for report in ordered_reports:
        complaint_id = (
            report.get("complaint_code")
            or report.get("complaint_id")
            or str(report["_id"])
        )
        if complaint_id not in complaint_ids:
            complaint_ids.append(complaint_id)
    primary_complaint_id = (
        (canonical or {}).get("complaint_code")
        or (canonical or {}).get("complaint_id")
        or (str(canonical_id) if canonical_id is not None else None)
    )
    report_count = len(reports)
    support_count = max(int((canonical or {}).get("support_count") or 0), 0)
    resolution_image_url = (
        f"/api/complaints/officer/{canonical_id}/resolution-image"
        if canonical_id is not None
        and (canonical or {}).get("resolution_image_id") is not None
        else None
    )
    return {
        "id": issue["issue_code"],
        "issueCode": issue["issue_code"],
        "mongoId": str(issue["_id"]),
        "canonicalComplaintId": str(canonical_id) if canonical_id is not None else None,
        "canonical_complaint_id": str(canonical_id) if canonical_id is not None else None,
        "primaryComplaintId": primary_complaint_id,
        "primary_complaint_id": primary_complaint_id,
        "complaintIds": complaint_ids,
        "associatedComplaintIds": complaint_ids,
        "associated_complaint_ids": complaint_ids,
        "type": issue.get("category") or "Complaint",
        "detectedIssue": issue.get("detected_issue"),
        "description": (canonical or {}).get("description") or "",
        "location": canonical_location.get("address") or location.get("address") or "",
        "lat": canonical_location.get("latitude", location.get("latitude")),
        "lng": canonical_location.get("longitude", location.get("longitude")),
        "status": (canonical or {}).get("status") or issue.get("status") or "",
        "priority": issue.get("priority") or "",
        "department": issue.get("department_name") or "",
        "departmentId": issue.get("department_id") or "",
        "region": issue.get("region_name") or (canonical or {}).get("region_name") or "",
        "imageUrl": (
            f"/api/complaints/officer/{canonical_id}/image"
            if canonical_id is not None
            and (
                image_id is not None
                or (canonical or {}).get("photo") is not None
            )
            else None
        ),
        "image_url": (
            f"/api/complaints/officer/{canonical_id}/image"
            if canonical_id is not None
            and (
                image_id is not None
                or (canonical or {}).get("photo") is not None
            )
            else None
        ),
        "assignedOfficerId": issue.get("assigned_officer_id") or "",
        "assignedOfficerName": issue.get("assigned_officer_name") or "",
        "assignedAt": (
            issue.get("assigned_at")
            or (canonical or {}).get("assigned_at")
        ),
        "assignmentStatus": issue.get("assignment_status") or "",
        "resolutionRemarks": (
            (canonical or {}).get("resolution_remarks")
            or (canonical or {}).get("status_remarks")
            or ""
        ),
        "department_name": issue.get("department_name") or "",
        "assigned_officer_name": issue.get("assigned_officer_name") or "",
        "assigned_officer_id": issue.get("assigned_officer_id"),
        "assigned_at": issue.get("assigned_at"),
        "assignment_status": issue.get("assignment_status") or "",
        "region_name": issue.get("region_name") or (canonical or {}).get("region_name") or "",
        "resolution_remarks": (
            (canonical or {}).get("resolution_remarks")
            or (canonical or {}).get("status_remarks")
            or ""
        ),
        "resolutionPhotoUrl": resolution_image_url,
        "resolutionImageUrl": resolution_image_url,
        "reportCount": report_count,
        "report_count": report_count,
        "supportCount": support_count,
        "support_count": support_count,
        "createdAt": issue.get("created_at"),
        "updatedAt": issue.get("updated_at"),
        "resolutionDeadline": deadline.isoformat() if deadline is not None else None,
        "resolution_deadline": deadline.isoformat() if deadline is not None else None,
        "deadlineStatus": deadline_status,
        "deadline_status": deadline_status,
        "isOverdue": bool(is_overdue),
    }


def _serialize_civic_issue_report(report):
    location = report.get("location") or {}
    if isinstance(location, dict):
        address = location.get("address") or ""
        latitude = location.get(
            "latitude",
            location.get("lat", report.get("latitude")),
        )
        longitude = location.get(
            "longitude",
            location.get("lng", report.get("longitude")),
        )
    else:
        address = location
        latitude = report.get("latitude")
        longitude = report.get("longitude")
    complaint_id = report.get("complaint_code") or report.get("complaint_id") or str(report["_id"])
    return {
        "id": complaint_id,
        "mongoId": str(report["_id"]),
        "type": (
            report.get("category")
            or report.get("issue_type")
            or report.get("issueType")
            or "Complaint"
        ),
        "description": report.get("description") or "",
        "location": address,
        "region": report.get("region_name") or "",
        "department": report.get("department_name") or "",
        "lat": latitude,
        "lng": longitude,
        "status": report.get("status") or "",
        "priority": report.get("priority") or report.get("severity") or "",
        "date": report.get("created_at"),
        "assignedAt": report.get("assigned_at"),
        "assignedOfficerId": report.get("assigned_officer_id") or "",
        "assignedOfficerName": report.get("assigned_officer_name") or "",
        "departmentId": report.get("department_id") or "",
        "department_name": report.get("department_name"),
        "assigned_officer_name": report.get("assigned_officer_name"),
        "assigned_officer_id": report.get("assigned_officer_id"),
        "assigned_at": report.get("assigned_at"),
        "assignment_history": report.get("assignment_history") or [],
        "status_history": report.get("status_history") or [],
        "imageUrl": (
            f"/api/complaints/officer/{report['_id']}/image"
            if report.get("original_image_id") is not None
            or report.get("image_id") is not None
            or report.get("photo") is not None
            else None
        ),
        "aiImageUrl": (
            f"/api/complaints/officer/{report['_id']}/ai-image"
            if report.get("ai_annotated_image_id") is not None
            else None
        ),
        "resolutionPhotoUrl": (
            f"/api/complaints/officer/{report['_id']}/resolution-image"
            if report.get("resolution_image_id") is not None
            else None
        ),
        "resolutionImageUrl": (
            f"/api/complaints/officer/{report['_id']}/resolution-image"
            if report.get("resolution_image_id") is not None
            else None
        ),
        "resolutionRemarks": (
            report.get("resolution_remarks")
            or report.get("status_remarks")
            or ""
        ),
        "resolutionImageUrl": (
            f"/api/complaints/officer/{report['_id']}/resolution-image"
            if report.get("resolution_image_id") is not None
            else None
        ),
        "resolutionDate": report.get("resolution_date"),
    }


class OfficerLoginRequest(BaseModel):
    officer_id: str = Field(min_length=3, max_length=32)
    password: str = Field(min_length=1, max_length=128)


class VerifyActivationRequest(BaseModel):
    officer_id: str = Field(min_length=3, max_length=32)
    activation_code: str = Field(min_length=32, max_length=128)


class ActivateOfficerRequest(BaseModel):
    setup_token: str = Field(min_length=20, max_length=200)
    new_password: str = Field(min_length=8, max_length=128)


class CreateOfficerRequest(BaseModel):
    officer_id: str = Field(min_length=3, max_length=32)
    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    phone: str = Field(min_length=1, max_length=32)
    department: str = Field(min_length=1, max_length=100)
    region: str = Field(min_length=1, max_length=100)
    status: str = Field(pattern=r"^(Active|Inactive)$")
    activation_code: str = Field(min_length=32, max_length=128)


class UpdateOfficerRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    phone: str = Field(min_length=1, max_length=32)
    department: str = Field(min_length=1, max_length=100)
    region: str = Field(min_length=1, max_length=100)
    status: str = Field(pattern=r"^(Active|Inactive)$")


class UpdateOfficerProfileRequest(BaseModel):
    model_config = {"extra": "forbid"}

    name: str | None = Field(default=None, min_length=1, max_length=100)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, min_length=1, max_length=32)


class ChangeOfficerPasswordRequest(BaseModel):
    model_config = {"extra": "forbid"}

    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)


class ResetOfficerPasswordRequest(BaseModel):
    new_password: str = Field(min_length=8, max_length=128)


class ResetActivationCodeRequest(BaseModel):
    activation_code: str = Field(min_length=32, max_length=128)


def _service_error(exc: OfficerServiceError):
    message = str(exc)
    status_code = 400
    if "not found" in message:
        status_code = 404
    elif "already assigned" in message:
        status_code = 409
    elif "unavailable" in message or "configuration" in message or "not configured" in message:
        status_code = 503
    return HTTPException(status_code=status_code, detail=message)


def _enforce_rate_limit(
    request: Request,
    scope: str,
    limit_env: str,
    window_env: str,
) -> None:
    client_key = request.client.host if request.client else "unknown"
    try:
        allowed, retry_after = check_officer_rate_limit(
            scope,
            client_key,
            limit_env,
            window_env,
        )
    except OfficerSecurityDependencyUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not allowed:
        raise HTTPException(
            status_code=429,
            detail="Too many requests. Try again later.",
            headers={"Retry-After": str(retry_after)},
        )


def officer_login_rate_limit(request: Request) -> None:
    _enforce_rate_limit(
        request,
        "login",
        "OFFICER_LOGIN_RATE_LIMIT",
        "OFFICER_LOGIN_RATE_WINDOW_SECONDS",
    )


def officer_activation_rate_limit(request: Request) -> None:
    _enforce_rate_limit(
        request,
        "activation",
        "OFFICER_ACTIVATION_RATE_LIMIT",
        "OFFICER_ACTIVATION_RATE_WINDOW_SECONDS",
    )


@router.post("/verify-activation")
def verify_activation(
    request: VerifyActivationRequest,
    _rate_limit=Depends(officer_activation_rate_limit),
):
    try:
        setup_token = verify_officer_activation(request.officer_id, request.activation_code)
    except OfficerServiceError as exc:
        raise _service_error(exc) from exc
    return {"setup_token": setup_token, "expires_in": 600}


@router.post("/activate")
def activate(request: ActivateOfficerRequest):
    try:
        activate_officer(request.setup_token, request.new_password)
    except OfficerServiceError as exc:
        raise _service_error(exc) from exc
    return {"message": "Officer account activated successfully."}


@router.post("/login")
def login(
    request: OfficerLoginRequest,
    _rate_limit=Depends(officer_login_rate_limit),
):
    try:
        with get_officer_security_store().officer_lock(
            request.officer_id.strip().upper()
        ):
            try:
                officer = authenticate_officer(request.officer_id, request.password)
            except OfficerServiceError as exc:
                if "unavailable" in str(exc).lower():
                    raise _service_error(exc) from exc
                raise HTTPException(
                    status_code=401,
                    detail="Invalid Officer ID or password.",
                ) from exc
            token = create_officer_access_token(officer["id"])
    except OfficerSecurityDependencyUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    return {
        "message": "Login successful.",
        "access_token": token,
        "token_type": "bearer",
        "user": officer,
    }


@router.get("/me")
def officer_session(payload=Depends(require_officer)):
    try:
        officer = get_active_officer(payload["officer_id"])
    except OfficerServiceError as exc:
        if "unavailable" in str(exc).lower() and str(exc).lower() != "officer account is unavailable.":
            raise _service_error(exc) from exc
        raise HTTPException(status_code=401, detail="Officer session is no longer active.") from exc
    return {"user": officer}


@router.get("/complaints")
def list_assigned_complaints(payload=Depends(require_officer)):
    officer_id = payload["officer_id"]

    try:
        assignment_values = _officer_assignment_values(officer_id)

        assignment_query = {
            "$or": [
                {field: {"$in": list(assignment_values)}}
                for field in (
                    "assigned_officer_id",
                    "assignedOfficerId",
                    "assigned_to",
                    "assignedToId",
                )
            ]
        }
        projection = {
            "complaint_code": 1,
            "complaint_id": 1,
            "description": 1,
            "category": 1,
            "issue_type": 1,
            "issueType": 1,
            "location": 1,
            "latitude": 1,
            "longitude": 1,
            "status": 1,
            "priority": 1,
            "severity": 1,
            "severity_source": 1,
            "is_emergency": 1,
            "priority_score": 1,
            "priority_basis": 1,
            "road_type": 1,
            "road_importance": 1,
            "road_importance_score": 1,
            "road_distance_m": 1,
            "road_classification_status": 1,
            "department": 1,
            "assigned_department": 1,
            "department_id": 1,
            "department_name": 1,
            "region": 1,
            "assigned_region": 1,
            "region_id": 1,
            "region_name": 1,
            "area": 1,
            "ward": 1,
            "assigned_officer_id": 1,
            "assignedOfficerId": 1,
            "assigned_to": 1,
            "assignedToId": 1,
            "assigned_officer": 1,
            "assignedOfficer": 1,
            "assigned_officer_name": 1,
            "assigned_at": 1,
            "assignment_history": 1,
            "status_history": 1,
            "worker": 1,
            "worker_name": 1,
            "worker_id": 1,
            "worker_location": 1,
            "worker_latitude": 1,
            "worker_longitude": 1,
            "task": 1,
            "created_at": 1,
            "image_id": 1,
            "original_image_id": 1,
            "ai_annotated_image_id": 1,
            "photo": 1,
            "photo_content_type": 1,
            "resolution_image_id": 1,
            "resolution_remarks": 1,
            "status_remarks": 1,
            "support_count": 1,
            "resolution_date": 1,
            "resolution_deadline": 1,
            "resolution_period_days": 1,
            "escalation_history": 1,
            "_id": 1,
            "complaint_code": 1,
        }
        records = list(
            complaints_collection.find(assignment_query, projection).sort(
                "created_at",
                -1,
            )
        )
        civic_issue_records = civic_issue_service.list_civic_issues_for_complaints(
            records
        )
    except PyMongoError as exc:
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve assigned complaints. Please try again.",
        ) from exc
    except (TimeoutError, ValueError) as exc:
        raise HTTPException(
            status_code=503,
            detail="Unable to group assigned civic issues. Please try again.",
        ) from exc

    assignment_value_keys = {str(value) for value in assignment_values}
    authorized_issue_records = [
        (issue, reports)
        for issue, reports in civic_issue_records
        if (
            issue.get("assigned_officer_id_key") in assignment_value_keys
            or issue.get("assigned_officer_mongo_id_key") in assignment_value_keys
        )
    ]
    authorized_report_ids = {
        report["_id"]
        for _issue, reports in authorized_issue_records
        for report in reports
    }
    issue_by_report_id = {
        report["_id"]: issue
        for issue, reports in authorized_issue_records
        for report in reports
    }
    records = [
        record for record in records if record.get("_id") in authorized_report_ids
    ]

    serialized = []
    for complaint in records:
        deadline, deadline_status, is_overdue = _officer_deadline_status(complaint)
        location = complaint.get("location") or {}
        if isinstance(location, dict):
            address = location.get("address") or ""
            latitude = location.get(
                "latitude",
                location.get("lat", complaint.get("latitude")),
            )
            longitude = location.get(
                "longitude",
                location.get("lng", complaint.get("longitude")),
            )
        else:
            address = location
            latitude = complaint.get("latitude")
            longitude = complaint.get("longitude")

        worker = complaint.get("worker")
        worker_record = worker if isinstance(worker, dict) else {}
        worker_location = complaint.get("worker_location") or {}
        worker_location = (
            worker_location if isinstance(worker_location, dict) else {}
        )
        assigned_officer = (
            complaint.get("assigned_officer")
            or complaint.get("assignedOfficer")
            or {}
        )
        if not isinstance(assigned_officer, dict):
            assigned_officer = {}

        serialized.append(
            {
                "id": complaint.get("complaint_code") or str(complaint["_id"]),
                "complaint_id": (
                    complaint.get("complaint_code")
                    or complaint.get("complaint_id")
                    or str(complaint["_id"])
                ),
                "complaintCode": (
                    complaint.get("complaint_code")
                    or complaint.get("complaint_id")
                    or str(complaint["_id"])
                ),
                "type": (
                    complaint.get("category")
                    or complaint.get("issue_type")
                    or complaint.get("issueType")
                    or "Complaint"
                ),
                "description": complaint.get("description", ""),
                "location": address,
                "region": (
                    complaint.get("region")
                    or complaint.get("assigned_region")
                    or complaint.get("area")
                    or complaint.get("ward")
                    or complaint.get("region_name")
                    or ""
                ),
                "priority": complaint.get("priority") or "",
                "severity": complaint.get("severity", "Medium"),
                "isEmergency": complaint.get("is_emergency", False),
                "priorityScore": complaint.get("priority_score"),
                "roadType": complaint.get("road_type"),
                "roadImportance": complaint.get("road_importance"),
                "roadDistanceM": complaint.get("road_distance_m"),
                "roadClassificationStatus": complaint.get(
                    "road_classification_status", "not_classified"
                ),
                "status": complaint.get("status") or "",
                "department": (
                    complaint.get("department")
                    or complaint.get("assigned_department")
                    or complaint.get("department_name")
                    or ""
                ),
                "assignedOfficerId": (
                    complaint.get("assigned_officer_id")
                    or complaint.get("assignedOfficerId")
                    or complaint.get("assigned_to")
                    or complaint.get("assignedToId")
                    or officer_id
                ),
                "assignedOfficer": (
                    assigned_officer.get("name")
                    or complaint.get("assigned_officer_name")
                    or ""
                ),
                "lat": latitude,
                "lng": longitude,
                "worker": (
                    worker_record.get("name")
                    or complaint.get("worker_name")
                    or (worker if isinstance(worker, str) else "")
                ),
                "workerId": (
                    worker_record.get("id")
                    or worker_record.get("worker_id")
                    or complaint.get("worker_id")
                    or ""
                ),
                "workerLat": worker_location.get(
                    "latitude",
                    worker_location.get(
                        "lat",
                        worker_record.get(
                            "latitude",
                            worker_record.get(
                                "lat",
                                complaint.get("worker_latitude"),
                            ),
                        ),
                    ),
                ),
                "workerLng": worker_location.get(
                    "longitude",
                    worker_location.get(
                        "lng",
                        worker_record.get(
                            "longitude",
                            worker_record.get(
                                "lng",
                                complaint.get("worker_longitude"),
                            ),
                        ),
                    ),
                ),
                "task": complaint.get("task") or "",
                "date": complaint.get("created_at"),
                "department_name": complaint.get("department_name"),
                "assigned_officer_name": complaint.get("assigned_officer_name"),
                "assigned_officer_id": complaint.get("assigned_officer_id"),
                "assigned_at": complaint.get("assigned_at"),
                "assignment_history": complaint.get("assignment_history") or [],
                "status_history": complaint.get("status_history") or [],
                "mongoId": str(complaint["_id"]),
                "civicIssueId": str(
                    issue_by_report_id[complaint["_id"]]["_id"]
                )
                if complaint["_id"] in issue_by_report_id
                else None,
                "civicIssueCode": (
                    issue_by_report_id[complaint["_id"]]["issue_code"]
                    if complaint["_id"] in issue_by_report_id
                    else None
                ),
                "imageUrl": (
                    f"/api/complaints/officer/{complaint['_id']}/image"
                    if complaint.get("original_image_id") is not None
                    or complaint.get("image_id") is not None
                    or complaint.get("photo") is not None
                    else None
                ),
                "aiImageUrl": (
                    f"/api/complaints/officer/{complaint['_id']}/ai-image"
                    if complaint.get("ai_annotated_image_id") is not None
                    else None
                ),
                "resolutionPhotoUrl": (
                    f"/api/complaints/officer/{complaint['_id']}/resolution-image"
                    if complaint.get("resolution_image_id") is not None
                    else None
                ),
                "resolutionRemarks": (
                    complaint.get("resolution_remarks")
                    or complaint.get("status_remarks")
                    or ""
                ),
                "resolutionDate": complaint.get("resolution_date"),
                "resolutionDeadline": (
                    complaint.get("resolution_deadline").isoformat()
                    if isinstance(complaint.get("resolution_deadline"), datetime)
                    else complaint.get("resolution_deadline")
                ),
                "resolution_deadline": (
                    complaint.get("resolution_deadline").isoformat()
                    if isinstance(complaint.get("resolution_deadline"), datetime)
                    else complaint.get("resolution_deadline")
                ),
                "escalationHistory": complaint.get("escalation_history") or [],
                "deadlineStatus": deadline_status,
                "deadline_status": deadline_status,
                "isOverdue": bool(is_overdue),
            }
        )

    return jsonable_encoder(_mongo_json_value({
        "complaints": serialized,
        "civic_issues": [
            _serialize_civic_issue(issue, reports)
            for issue, reports in authorized_issue_records
        ],
    }), custom_encoder={ObjectId: str})


@router.get("/civic-issues/{issue_code}")
def get_assigned_civic_issue(issue_code: str, payload=Depends(require_officer)):
    try:
        issue = civic_issue_service.get_civic_issue(issue_code)
    except PyMongoError as exc:
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve civic issue details. Please try again.",
        ) from exc
    if issue is None:
        raise HTTPException(status_code=404, detail="Civic issue not found.")

    try:
        assignment_values = _officer_assignment_values(payload["officer_id"])
    except PyMongoError as exc:
        raise HTTPException(
            status_code=503,
            detail="Unable to validate civic issue access. Please try again.",
        ) from exc
    assignment_value_keys = {str(value) for value in assignment_values}
    if not (
        issue.get("assigned_officer_id_key") in assignment_value_keys
        or issue.get("assigned_officer_mongo_id_key") in assignment_value_keys
    ):
        raise HTTPException(status_code=404, detail="Civic issue not found.")

    try:
        reports = civic_issue_service.get_civic_issue_reports(issue["_id"])
    except PyMongoError as exc:
        raise HTTPException(
            status_code=503,
            detail="Unable to retrieve civic issue reports. Please try again.",
        ) from exc
    if not reports:
        raise HTTPException(status_code=404, detail="Civic issue reports not found.")
    canonical_report = civic_issue_service.canonical_civic_issue_report(reports)
    if canonical_report is not None and reports[0]["_id"] != canonical_report["_id"]:
        reports = [canonical_report] + [
            report
            for report in reports
            if report["_id"] != canonical_report["_id"]
        ]
    return jsonable_encoder(_mongo_json_value({
        "civic_issue": _serialize_civic_issue(issue, reports),
        "reports": [_serialize_civic_issue_report(report) for report in reports],
    }), custom_encoder={ObjectId: str})


@router.patch("/me")
def edit_own_profile(
    request: UpdateOfficerProfileRequest,
    payload=Depends(require_officer),
):
    try:
        officer = update_officer_profile(
            payload["officer_id"],
            request.model_dump(exclude_unset=True),
        )
    except OfficerServiceError as exc:
        raise _service_error(exc) from exc
    return {"officer": officer}


@router.post("/me/password")
def change_own_password(
    request: ChangeOfficerPasswordRequest,
    payload=Depends(require_officer),
):
    try:
        change_officer_password(
            payload["officer_id"],
            request.current_password,
            request.new_password,
        )
    except OfficerServiceError as exc:
        raise _service_error(exc) from exc
    return {"message": "Officer password changed successfully."}


@router.get("")
def get_officers(_admin=Depends(require_admin)):
    try:
        return {"officers": list_officers()}
    except OfficerServiceError as exc:
        raise _service_error(exc) from exc


@router.post("", status_code=201)
def add_officer(request: CreateOfficerRequest, _admin=Depends(require_admin)):
    try:
        officer = create_officer(
            officer_id=request.officer_id,
            name=request.name,
            email=str(request.email),
            phone=request.phone,
            department=request.department,
            region=request.region,
            status=request.status,
            activation_code=request.activation_code,
        )
    except OfficerServiceError as exc:
        raise _service_error(exc) from exc
    return {"message": "Officer account created.", "officer": officer}


@router.patch("/{officer_id}")
def edit_officer(
    officer_id: str,
    request: UpdateOfficerRequest,
    _admin=Depends(require_admin),
):
    try:
        officer = update_officer(officer_id, request.model_dump())
    except OfficerServiceError as exc:
        raise _service_error(exc) from exc
    return {"officer": officer}


@router.post("/{officer_id}/reset-password")
def reset_password(
    officer_id: str,
    request: ResetOfficerPasswordRequest,
    _admin=Depends(require_admin),
):
    try:
        reset_officer_password(officer_id, request.new_password)
    except OfficerServiceError as exc:
        raise _service_error(exc) from exc
    return {"message": "Officer password reset successfully."}


@router.post("/{officer_id}/activation-code")
def replace_activation_code(
    officer_id: str,
    request: ResetActivationCodeRequest,
    _admin=Depends(require_admin),
):
    try:
        reset_officer_activation_code(officer_id, request.activation_code)
    except OfficerServiceError as exc:
        raise _service_error(exc) from exc
    return {"message": "Officer activation code replaced successfully."}
