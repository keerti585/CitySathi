import logging
from datetime import datetime, timezone

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field
from pymongo.errors import PyMongoError

from app.db.mongodb import database
from app.routes.admin_auth_routes import get_current_admin
from app.services.complaint_assignment_service import (
    complaint_unassigned_reason,
    department_for_category,
    departments_match,
    eligible_officers,
    is_active_officer,
    normalize_key,
    officer_assignment_scope,
    resolve_region,
)


logger = logging.getLogger(__name__)
router = APIRouter(prefix="/admin/complaints", tags=["Administrator Complaints"])
complaints_collection = database["complaints"]
officers_collection = database["officers"]

STATUS_TRANSITIONS = {
    "Pending": {"In Progress"},
    "In Progress": {"Pending", "Resolved"},
    "Resolved": {"Pending"},
}


class AssignmentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    officer_id: str | None


class ComplaintStatusUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: str = Field(pattern=r"^(Pending|In Progress|Resolved)$")


def _complaint_query(complaint_id: str) -> dict:
    alternatives = [{"complaint_code": complaint_id}]
    try:
        alternatives.append({"_id": ObjectId(complaint_id)})
    except (InvalidId, TypeError):
        pass
    return {"$or": alternatives}


def _complaint_location(complaint: dict) -> tuple[str, str | None]:
    location = complaint.get("location") or {}
    if isinstance(location, dict):
        return str(location.get("address") or ""), location.get("region")
    return str(location), complaint.get("address_region")


def _assignment_id(complaint: dict) -> str | None:
    value = (
        complaint.get("assigned_officer_id")
        or complaint.get("assignedOfficerId")
        or complaint.get("assigned_to")
        or complaint.get("assignedToId")
    )
    return str(value) if value else None


def _officer_lookup(officer_id: str | None) -> dict | None:
    if not officer_id:
        return None
    return officers_collection.find_one(
        {"officer_id": officer_id},
        {
            "officer_id": 1,
            "name": 1,
            "status": 1,
            "activated": 1,
            "department": 1,
            "department_id": 1,
            "region": 1,
            "region_id": 1,
        },
    )


def _serialize_complaint(complaint: dict) -> dict:
    category = (
        complaint.get("category")
        or complaint.get("issue_type")
        or complaint.get("issueType")
        or ""
    )
    address, nested_region = _complaint_location(complaint)
    region, region_is_registered = resolve_region(
        complaint.get("region") or complaint.get("assigned_region") or nested_region,
        address,
    )
    department = department_for_category(category) or (
        complaint.get("department") or complaint.get("assigned_department")
    )

    officer_id = _assignment_id(complaint)
    officer = _officer_lookup(officer_id)
    assignment_status = (
        "assigned" if officer_id else "unassigned"
    )
    assignment_reason = complaint.get("assignment_reason") or ""
    if officer_id and officer:
        officer_department, officer_region = officer_assignment_scope(officer)
        if (
            not is_active_officer(officer)
            or not departments_match(officer_department, department)
            or normalize_key(officer_region) != normalize_key(region)
        ):
            assignment_status = "needs_reassignment"
            assignment_reason = (
                "The saved officer is inactive or does not match this complaint's "
                "department and region. Reassign the complaint."
            )
    elif officer_id:
        assignment_status = "needs_reassignment"
        assignment_reason = "The assigned officer record could not be found. Reassign the complaint."
    elif not officer_id:
        current_reason = complaint_unassigned_reason(
            department,
            region,
            region_is_registered,
        )
        if current_reason == "No officer has been assigned yet." and assignment_reason:
            current_reason = assignment_reason
        assignment_reason = current_reason

    created_at = complaint.get("created_at")
    return {
        "id": complaint.get("complaint_code") or str(complaint["_id"]),
        "complaint_code": complaint.get("complaint_code"),
        "category": category,
        "type": category,
        "description": complaint.get("description", ""),
        "address": address,
        "location": address,
        "latitude": (
            complaint.get("location", {}).get("latitude")
            if isinstance(complaint.get("location"), dict)
            else complaint.get("latitude")
        ),
        "longitude": (
            complaint.get("location", {}).get("longitude")
            if isinstance(complaint.get("location"), dict)
            else complaint.get("longitude")
        ),
        "region": region,
        "department": department or "Unassigned",
        "priority": complaint.get("priority") or "Medium",
        "status": complaint.get("status") or "Pending",
        "assigned_officer_id": officer_id,
        "assigned_officer_name": (officer or {}).get("name"),
        "assignment_status": assignment_status,
        "assignment_reason": assignment_reason,
        "created_at": created_at,
        "reportedOn": created_at,
    }


def _database_unavailable(exc: PyMongoError) -> None:
    logger.exception("Administrator complaint database operation failed.")
    raise HTTPException(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        detail="Complaint service is temporarily unavailable.",
    ) from exc


@router.get("")
def list_complaints(_admin: dict = Depends(get_current_admin)):
    try:
        records = complaints_collection.find({}).sort("created_at", -1)
        return {"complaints": [_serialize_complaint(record) for record in records]}
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.patch("/{complaint_id}/assignment")
def update_assignment(
    complaint_id: str,
    request: AssignmentUpdate,
    _admin: dict = Depends(get_current_admin),
):
    try:
        complaint = complaints_collection.find_one(_complaint_query(complaint_id))
        if complaint is None:
            raise HTTPException(status_code=404, detail="Complaint not found.")
        if complaint.get("status") == "Resolved":
            raise HTTPException(
                status_code=409,
                detail="Resolved complaints cannot be assigned. Reopen the complaint first.",
            )

        updates = {
            "updated_at": datetime.now(timezone.utc),
        }
        if request.officer_id is None:
            updates.update(
                {
                    "assigned_officer_id": None,
                    "assignment_status": "unassigned",
                    "assignment_reason": "Unassigned by an administrator.",
                }
            )
        else:
            officer_id = request.officer_id.strip().upper()
            officer = officers_collection.find_one({"officer_id": officer_id})
            if officer is None:
                raise HTTPException(status_code=404, detail="Officer not found.")
            if not is_active_officer(officer):
                raise HTTPException(status_code=400, detail="Only active officers can be assigned.")

            address, nested_region = _complaint_location(complaint)
            region, region_registered = resolve_region(
                complaint.get("region") or complaint.get("assigned_region") or nested_region,
                address,
            )
            category = (
                complaint.get("category")
                or complaint.get("issue_type")
                or complaint.get("issueType")
            )
            department = department_for_category(category) or (
                complaint.get("department") or complaint.get("assigned_department")
            )
            officer_department, officer_region = officer_assignment_scope(officer)
            if not department or not departments_match(officer_department, department):
                raise HTTPException(
                    status_code=400,
                    detail="The officer does not belong to this complaint's department.",
                )
            if (
                not region
                or not region_registered
                or normalize_key(officer_region) != normalize_key(region)
            ):
                raise HTTPException(
                    status_code=400,
                    detail="The officer does not belong to this complaint's registered region.",
                )
            if not any(
                str(candidate.get("officer_id", "")).upper() == officer_id
                for candidate in eligible_officers(department, region)
            ):
                raise HTTPException(
                    status_code=400,
                    detail="The officer is not eligible for this complaint.",
                )
            updates.update(
                {
                    "department": department,
                    "region": region,
                    "assigned_officer_id": officer_id,
                    "assignment_status": "assigned",
                    "assignment_reason": "",
                }
            )

        result = complaints_collection.update_one(
            {"_id": complaint["_id"], "status": {"$ne": "Resolved"}},
            {"$set": updates},
        )
        if result.matched_count != 1:
            raise HTTPException(
                status_code=409,
                detail="The complaint changed while it was being assigned. Refresh and try again.",
            )
        updated = complaints_collection.find_one({"_id": complaint["_id"]})
        return {"complaint": _serialize_complaint(updated)}
    except HTTPException:
        raise
    except PyMongoError as exc:
        _database_unavailable(exc)


@router.patch("/{complaint_id}/status")
def update_complaint_status(
    complaint_id: str,
    request: ComplaintStatusUpdate,
    _admin: dict = Depends(get_current_admin),
):
    try:
        complaint = complaints_collection.find_one(_complaint_query(complaint_id))
        if complaint is None:
            raise HTTPException(status_code=404, detail="Complaint not found.")
        current_status = complaint.get("status") or "Pending"
        if request.status not in STATUS_TRANSITIONS.get(current_status, set()):
            raise HTTPException(
                status_code=400,
                detail=f"A {current_status} complaint cannot be changed to {request.status}.",
            )
        if request.status == "In Progress":
            assigned_id = _assignment_id(complaint)
            officer = _officer_lookup(assigned_id)
            if officer is None or not is_active_officer(officer):
                raise HTTPException(
                    status_code=400,
                    detail="Assign an active eligible officer before moving this complaint to In Progress.",
                )
            address, nested_region = _complaint_location(complaint)
            region, registered = resolve_region(
                complaint.get("region") or complaint.get("assigned_region") or nested_region,
                address,
            )
            category = (
                complaint.get("category")
                or complaint.get("issue_type")
                or complaint.get("issueType")
            )
            department = department_for_category(category) or (
                complaint.get("department") or complaint.get("assigned_department")
            )
            officer_department, officer_region = officer_assignment_scope(officer)
            if (
                not registered
                or not departments_match(officer_department, department)
                or normalize_key(officer_region) != normalize_key(region)
            ):
                raise HTTPException(
                    status_code=400,
                    detail="The assigned officer does not match this complaint's department and region.",
                )

        result = complaints_collection.update_one(
            {"_id": complaint["_id"], "status": current_status},
            {
                "$set": {
                    "status": request.status,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
        if result.matched_count != 1:
            raise HTTPException(
                status_code=409,
                detail="The complaint changed while it was being updated. Refresh and try again.",
            )
        updated = complaints_collection.find_one({"_id": complaint["_id"]})
        return {"complaint": _serialize_complaint(updated)}
    except HTTPException:
        raise
    except PyMongoError as exc:
        _database_unavailable(exc)
