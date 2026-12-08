import logging
import math
import re
from datetime import datetime, timezone

from app.db.mongodb import database

logger = logging.getLogger(__name__)

complaints_collection = database["complaints"]
departments_collection = database["departments"]
regions_collection = database["regions"]
officers_collection = database["officers"]
users_collection = database["users"]

CATEGORY_LABELS = {
    "pothole": "Pothole",
    "streetlight": "Broken/Damaged Streetlight",
    "garbage": "Garbage",
    "water_issue": "Water Leakage",
}

CATEGORY_ALIASES = {
    "pothole": {"pothole", "potholes"},
    "streetlight": {
        "streetlight",
        "streetlights",
        "street light",
        "street lights",
        "streetlight fault",
        "street light fault",
        "broken streetlight",
        "broken streetlights",
        "broken street light",
        "broken street lights",
        "broken damaged streetlight",
        "broken damaged street light",
        "damaged streetlight",
        "damaged streetlights",
        "damaged street light",
        "damaged street lights",
    },
    "garbage": {
        "garbage",
        "overflowing bin",
        "overflowing bins",
        "illegal dumping",
        "trash",
        "rubbish",
    },
    "water_issue": {
        "water issue",
        "water leakage",
        "water leak",
        "water leaks",
        "waterlogging",
        "water logged",
        "waterlogged",
    },
}

DEPARTMENT_LABELS = {
    "pothole": "PWD / Road Maintenance",
    "streetlight": "Electrical",
    "garbage": "Sanitation",
    "water_issue": "Water Supply",
}

DEPARTMENT_ALIASES = {
    "pothole": {
        "pwd",
        "pwd road maintenance",
        "road maintenance",
        "roads infrastructure",
        "roads and infrastructure",
        "public works",
        "public works department",
    },
    "streetlight": {
        "electrical",
        "electrical department",
        "electrical street lighting",
        "street lighting",
    },
    "garbage": {"sanitation", "sanitation department", "waste management"},
    "water_issue": {"water supply", "water supply department", "waterworks"},
}

PENDING_ASSIGNMENT = "pending_assignment"
PENDING_REGION_VERIFICATION = "pending_region_verification"
ASSIGNED = "assigned"
PENDING_ASSIGNMENT_STATUSES = (
    PENDING_ASSIGNMENT,
    PENDING_REGION_VERIFICATION,
)

MAX_BOUNDARY_POSITIONS = 50000


def _normalize_text(value: str) -> str:
    value = value.strip().casefold().replace("_", " ").replace("-", " ")
    value = value.replace("&", " and ").replace("/", " ")
    value = re.sub(r"[^a-z0-9 ]", " ", value)
    return re.sub(r"\s+", " ", value)


def normalize_category(value: str | None) -> str | None:
    if not isinstance(value, str):
        return None

    normalized = _normalize_text(value)
    for category, aliases in CATEGORY_ALIASES.items():
        if normalized in aliases:
            return category
    return None


def category_label(category: str | None) -> str | None:
    normalized = normalize_category(category)
    return CATEGORY_LABELS.get(normalized) if normalized else None


def department_label(category: str | None) -> str | None:
    normalized = normalize_category(category)
    return DEPARTMENT_LABELS.get(normalized) if normalized else None


def _valid_coordinate(value) -> bool:
    return (
        not isinstance(value, bool)
        and isinstance(value, (int, float))
        and math.isfinite(value)
    )


def _normalize_position(position) -> list[float]:
    if not isinstance(position, (list, tuple)) or len(position) < 2:
        raise ValueError("Each GeoJSON position must contain longitude and latitude.")
    longitude, latitude = position[:2]
    if (
        not _valid_coordinate(longitude)
        or not _valid_coordinate(latitude)
        or not -180 <= longitude <= 180
        or not -90 <= latitude <= 90
    ):
        raise ValueError("GeoJSON coordinates must be valid longitude/latitude values.")
    return [float(longitude), float(latitude)]


def _normalize_ring(ring, position_count: list[int]) -> list[list[float]]:
    if not isinstance(ring, list) or len(ring) < 4:
        raise ValueError("A polygon ring must contain at least four positions.")
    position_count[0] += len(ring)
    if position_count[0] > MAX_BOUNDARY_POSITIONS:
        raise ValueError("The GeoJSON boundary contains too many positions.")

    normalized = [_normalize_position(position) for position in ring]
    if normalized[0] != normalized[-1]:
        raise ValueError("A polygon ring must be closed.")
    return normalized


def normalize_boundary_geojson(value: dict | None) -> dict | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise ValueError("Boundary must be a GeoJSON Polygon or MultiPolygon.")

    geometry_type = value.get("type")
    coordinates = value.get("coordinates")
    position_count = [0]

    if geometry_type == "Polygon":
        if not isinstance(coordinates, list) or not coordinates:
            raise ValueError("A Polygon must contain at least one ring.")
        normalized_coordinates = [
            _normalize_ring(ring, position_count) for ring in coordinates
        ]
    elif geometry_type == "MultiPolygon":
        if not isinstance(coordinates, list) or not coordinates:
            raise ValueError("A MultiPolygon must contain at least one polygon.")
        normalized_coordinates = []
        for polygon in coordinates:
            if not isinstance(polygon, list) or not polygon:
                raise ValueError("Each MultiPolygon member must contain at least one ring.")
            normalized_coordinates.append(
                [_normalize_ring(ring, position_count) for ring in polygon]
            )
    else:
        raise ValueError("Boundary must be a GeoJSON Polygon or MultiPolygon geometry.")

    return {"type": geometry_type, "coordinates": normalized_coordinates}


def _point_on_segment(x, y, start, end) -> bool:
    x1, y1 = start
    x2, y2 = end
    cross = (x - x1) * (y2 - y1) - (y - y1) * (x2 - x1)
    if abs(cross) > 1e-10:
        return False
    return (
        min(x1, x2) - 1e-10 <= x <= max(x1, x2) + 1e-10
        and min(y1, y2) - 1e-10 <= y <= max(y1, y2) + 1e-10
    )


def _point_in_ring(longitude, latitude, ring) -> bool:
    inside = False
    previous = ring[-1]
    for current in ring:
        if _point_on_segment(longitude, latitude, previous, current):
            return True
        x1, y1 = previous
        x2, y2 = current
        if (y1 > latitude) != (y2 > latitude):
            crossing_x = (x2 - x1) * (latitude - y1) / (y2 - y1) + x1
            if longitude < crossing_x:
                inside = not inside
        previous = current
    return inside


def _point_in_polygon(longitude, latitude, rings) -> bool:
    if not _point_in_ring(longitude, latitude, rings[0]):
        return False
    return not any(
        _point_in_ring(longitude, latitude, hole)
        for hole in rings[1:]
    )


def point_in_boundary(longitude, latitude, boundary: dict) -> bool:
    geometry = normalize_boundary_geojson(boundary)
    if geometry is None:
        return False
    if geometry["type"] == "Polygon":
        polygons = [geometry["coordinates"]]
    else:
        polygons = geometry["coordinates"]
    return any(
        _point_in_polygon(longitude, latitude, polygon)
        for polygon in polygons
    )


def resolve_region(latitude, longitude, regions=None) -> tuple[dict | None, str]:
    if (
        not _valid_coordinate(latitude)
        or not _valid_coordinate(longitude)
        or not -90 <= latitude <= 90
        or not -180 <= longitude <= 180
    ):
        return None, "Valid complaint coordinates are required for region verification."

    if regions is None:
        regions = list(regions_collection.find({"status": "active"}))

    matching_regions = []
    configured_boundaries = 0
    for region in regions:
        if str(region.get("status", "active")).casefold() != "active":
            continue
        boundary = region.get("boundary_geojson")
        if not boundary:
            continue
        configured_boundaries += 1
        try:
            if point_in_boundary(longitude, latitude, boundary):
                matching_regions.append(region)
        except ValueError:
            logger.error(
                "Ignoring invalid stored boundary for region %s.",
                region.get("region_id", "unknown"),
            )

    if len(matching_regions) == 1:
        return matching_regions[0], ""
    if len(matching_regions) > 1:
        return None, "Coordinates fall within multiple region boundaries; verification is required."
    if configured_boundaries == 0:
        return None, "No verified region boundaries are configured; verification is required."
    return None, "Coordinates do not fall within a verified region boundary."


def _department_is_active(department: dict) -> bool:
    status = str(department.get("status", "")).strip().casefold()
    return (
        status == "active"
        or (
            not status
            and department.get("is_active") is True
        )
    ) and department.get("is_active") is not False


def resolve_department(category: str, departments=None) -> tuple[dict | None, str]:
    canonical_category = normalize_category(category)
    if canonical_category is None:
        return None, "The AI category is not supported."

    if departments is None:
        departments = list(departments_collection.find({}))

    aliases = DEPARTMENT_ALIASES[canonical_category]
    matches = []
    inactive_matches = []
    for department in departments:
        fields = (
            department.get("department_name"),
            department.get("department_code"),
            department.get("department_id"),
        )
        if not any(
            isinstance(value, str) and _normalize_text(value) in aliases
            for value in fields
        ):
            continue
        if _department_is_active(department):
            matches.append(department)
        else:
            inactive_matches.append(department)

    if len(matches) == 1:
        return matches[0], ""
    if len(matches) > 1:
        return None, f"Multiple active departments match {DEPARTMENT_LABELS[canonical_category]}."
    if inactive_matches:
        return None, f"The {DEPARTMENT_LABELS[canonical_category]} department is inactive."
    return None, f"No active {DEPARTMENT_LABELS[canonical_category]} department is configured."


def _active_officer_account(officer: dict) -> bool:
    email = officer.get("email")
    officer_id = officer.get("officer_id")
    if not isinstance(email, str) or not isinstance(officer_id, str):
        return False
    account = users_collection.find_one(
        {
            "role": "officer",
            "officer_id": officer_id,
            "email": email.casefold(),
        },
        {"_id": 1, "status": 1, "is_active": 1},
    )
    if account is None:
        return False
    status = str(account.get("status", "")).strip().casefold()
    return status not in {"inactive", "pending_setup"} and account.get("is_active") is not False


def _serialize_assignment(complaint: dict) -> dict:
    officer_mongo_id = complaint.get("assigned_officer_mongo_id")
    return {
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
        "assigned_officer_mongo_id": (
            str(officer_mongo_id) if officer_mongo_id is not None else None
        ),
        "assigned_officer_id": complaint.get("assigned_officer_id"),
        "assigned_officer_name": complaint.get("assigned_officer_name"),
        "assigned_at": complaint.get("assigned_at"),
    }


def assign_complaint(complaint_id) -> dict:
    complaint = complaints_collection.find_one({"_id": complaint_id})
    if complaint is None:
        raise LookupError("Complaint not found.")

    if complaint.get("assignment_status") == ASSIGNED and complaint.get(
        "assigned_officer_mongo_id"
    ):
        return _serialize_assignment(complaint)

    raw_category = (
        complaint.get("category")
        or complaint.get("issue_type")
        or complaint.get("issueType")
    )
    canonical_category = normalize_category(raw_category)
    category_name = category_label(raw_category)
    department_name = department_label(raw_category)
    now = datetime.now(timezone.utc)

    updates = {
        "category": canonical_category or raw_category,
        "category_label": category_name,
        "department": department_name,
        "department_id": None,
        "department_name": department_name,
        "region_id": None,
        "region_name": None,
        "city_name": None,
        "district_name": None,
        "assigned_officer_mongo_id": None,
        "assigned_officer_id": None,
        "assigned_officer_name": None,
        "assigned_at": None,
        "assignment_updated_at": now,
    }

    if canonical_category is None:
        updates.update(
            assignment_status=PENDING_ASSIGNMENT,
            assignment_reason="AI category could not be mapped to a supported category.",
        )
    else:
        location = complaint.get("location") or {}
        latitude = (
            location.get("latitude")
            if isinstance(location, dict)
            else complaint.get("latitude")
        )
        longitude = (
            location.get("longitude")
            if isinstance(location, dict)
            else complaint.get("longitude")
        )
        region, region_reason = resolve_region(latitude, longitude)
        if region is None:
            updates.update(
                assignment_status=PENDING_REGION_VERIFICATION,
                assignment_reason=region_reason,
            )
        else:
            updates.update(
                region_id=region.get("region_id"),
                region_name=region.get("region_name"),
                city_name=region.get("city_name"),
                district_name=region.get("district_name"),
            )
            department, department_reason = resolve_department(canonical_category)
            if department is None:
                updates.update(
                    assignment_status=PENDING_ASSIGNMENT,
                    assignment_reason=department_reason,
                )
            else:
                updates.update(
                    department_id=department.get("department_id"),
                    department_name=department.get("department_name")
                    or department_name,
                )
                officer_candidates = list(
                    officers_collection.find(
                        {
                            "department_id": department.get("department_id"),
                            "region_id": region.get("region_id"),
                        }
                    )
                )
                eligible = [
                    officer
                    for officer in officer_candidates
                    if str(officer.get("status", "")).casefold() == "active"
                    and _active_officer_account(officer)
                ]
                if len(eligible) == 1:
                    officer = eligible[0]
                    updates.update(
                        assignment_status=ASSIGNED,
                        assignment_reason=None,
                        assigned_officer_mongo_id=officer["_id"],
                        assigned_officer_id=officer["officer_id"],
                        assigned_officer_name=officer.get("name"),
                        assigned_at=now,
                    )
                elif len(eligible) > 1:
                    updates.update(
                        assignment_status=PENDING_ASSIGNMENT,
                        assignment_reason=(
                            "More than one active officer matches this department and region; "
                            "the officer directory needs verification."
                        ),
                    )
                else:
                    updates.update(
                        assignment_status=PENDING_ASSIGNMENT,
                        assignment_reason=(
                            "No matching active officer with a completed account is available."
                        ),
                    )

    result = complaints_collection.update_one(
        {
            "_id": complaint_id,
            "assignment_status": {"$in": list(PENDING_ASSIGNMENT_STATUSES)},
            "assigned_officer_mongo_id": None,
        },
        {"$set": updates},
    )
    if result.matched_count == 0:
        latest = complaints_collection.find_one({"_id": complaint_id})
        if latest is None:
            raise LookupError("Complaint not found.")
        return _serialize_assignment(latest)

    updated = complaints_collection.find_one({"_id": complaint_id})
    if updated is None:
        raise LookupError("Complaint not found after assignment update.")
    return _serialize_assignment(updated)


def reconcile_pending_complaints(
    *,
    region_id: str | None = None,
    department_id: str | None = None,
) -> int:
    query = {
        "assignment_status": {"$in": list(PENDING_ASSIGNMENT_STATUSES)},
        "assigned_officer_mongo_id": None,
    }
    if region_id:
        query["region_id"] = region_id
    if department_id:
        query["department_id"] = department_id

    updated_count = 0
    for complaint in complaints_collection.find(query, {"_id": 1}):
        before = complaints_collection.find_one(
            {"_id": complaint["_id"]},
            {"assignment_status": 1, "assigned_officer_mongo_id": 1},
        )
        assignment = assign_complaint(complaint["_id"])
        if (
            assignment.get("assignment_status") == ASSIGNED
            and before
            and before.get("assignment_status") != ASSIGNED
        ):
            updated_count += 1
    return updated_count


def release_officer_complaints(officer_mongo_id) -> int:
    now = datetime.now(timezone.utc)
    result = complaints_collection.update_many(
        {
            "assigned_officer_mongo_id": officer_mongo_id,
            "assignment_status": ASSIGNED,
        },
        {
            "$set": {
                "assignment_status": PENDING_ASSIGNMENT,
                "assignment_reason": (
                    "The assigned Officer is inactive; the complaint is awaiting "
                    "an active Officer for its verified department and region."
                ),
                "assigned_officer_mongo_id": None,
                "assigned_officer_id": None,
                "assigned_officer_name": None,
                "assigned_at": None,
                "assignment_updated_at": now,
            }
        },
    )
    return result.modified_count


def serialize_complaint(complaint: dict, *, image_route: str) -> dict:
    location = complaint.get("location") or {}
    if not isinstance(location, dict):
        location = {"address": location}
    image_id = complaint.get("image_id")
    serialized = {
        "complaint_id": str(complaint["_id"]),
        "complaint_code": complaint.get("complaint_code"),
        "citizen_id": str(complaint["citizen_id"])
        if complaint.get("citizen_id") is not None
        else None,
        "description": complaint.get("description", ""),
        "category": complaint.get("category"),
        "category_label": category_label(complaint.get("category")),
        "detected_issue": complaint.get("detected_issue"),
        "confidence": complaint.get("confidence"),
        "ai_analysis": complaint.get("ai_analysis"),
        "department_id": complaint.get("department_id"),
        "department_name": complaint.get("department_name"),
        "address": location.get("address"),
        "latitude": location.get("latitude"),
        "longitude": location.get("longitude"),
        "region_id": complaint.get("region_id"),
        "region_name": complaint.get("region_name"),
        "city_name": complaint.get("city_name"),
        "district_name": complaint.get("district_name"),
        "assignment_status": complaint.get(
            "assignment_status", PENDING_ASSIGNMENT
        ),
        "assignment_reason": complaint.get("assignment_reason"),
        "assigned_officer_mongo_id": (
            str(complaint["assigned_officer_mongo_id"])
            if complaint.get("assigned_officer_mongo_id") is not None
            else None
        ),
        "assigned_officer_id": complaint.get("assigned_officer_id"),
        "assigned_officer_name": complaint.get("assigned_officer_name"),
        "assigned_at": complaint.get("assigned_at"),
        "status": complaint.get("status", "Pending"),
        "status_remarks": complaint.get("status_remarks"),
        "status_history": complaint.get("status_history", []),
        "created_at": complaint.get("created_at"),
        "updated_at": complaint.get("updated_at"),
        "image_id": str(image_id) if image_id is not None else None,
        "image_url": (
            f"{image_route}/{complaint['_id']}/image" if image_id is not None else None
        ),
        "resolution_image_id": (
            str(complaint["resolution_image_id"])
            if complaint.get("resolution_image_id") is not None
            else None
        ),
        "resolution_image_url": (
            f"{image_route}/{complaint['_id']}/resolution-image"
            if complaint.get("resolution_image_id") is not None
            else None
        ),
    }
    return serialized
