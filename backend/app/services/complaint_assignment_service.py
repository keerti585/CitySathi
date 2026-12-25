import logging
import math
import re
from datetime import datetime, timezone

from bson import ObjectId

from app.db.mongodb import database

logger = logging.getLogger(__name__)

complaints_collection = database["complaints"]
departments_collection = database["departments"]
regions_collection = database["regions"]
officers_collection = database["officers"]
complaint_votes_collection = database["complaint_votes"]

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

DEPARTMENT_NAME_ALIASES = {
    "pothole": {"public works department pwd", "public works department", "pwd"},
    "garbage": {"sanitation", "sanitation department", "waste management department"},
    "water_issue": {"water supply department", "water supply"},
    "streetlight": {"electricity", "electricity department", "electrical department"},
}

DEPARTMENT_LABELS = {
    "pothole": "Public Works Department (PWD)",
    "garbage": "Sanitation",
    "water_issue": "Water Supply Department",
    "streetlight": "Electricity",
}

PENDING_ASSIGNMENT = "pending_assignment"
PENDING_REGION_MATCH = "pending_region_verification"
ASSIGNED = "assigned"
PENDING_ASSIGNMENT_STATUSES = (
    PENDING_ASSIGNMENT,
    PENDING_REGION_MATCH,
)

MAX_BOUNDARY_POSITIONS = 5000
GEOMETRY_EPSILON = 1e-12


def _normalize_text(value: str) -> str:
    value = value.strip().casefold().replace("_", " ").replace("-", " ")
    value = value.replace("&", " and ").replace("/", " ")
    value = re.sub(r"[^a-z0-9 ]", " ", value)
    return re.sub(r"\s+", " ", value).strip()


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
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return False
    try:
        return math.isfinite(value)
    except OverflowError:
        return False


def _normalize_position(position) -> list[float]:
    if not isinstance(position, (list, tuple)) or len(position) < 2:
        raise ValueError("Each GeoJSON position must contain longitude and latitude.")
    ordinates = position
    longitude, latitude = ordinates[:2]
    if (
        not all(_valid_coordinate(ordinate) for ordinate in ordinates)
        or not -180 <= longitude <= 180
        or not -90 <= latitude <= 90
    ):
        raise ValueError(
            "GeoJSON coordinates must be finite values with valid longitude/latitude ranges."
        )
    return list(ordinates)


def _orientation(start, end, point) -> int:
    cross = (
        (end[0] - start[0]) * (point[1] - start[1])
        - (end[1] - start[1]) * (point[0] - start[0])
    )
    if abs(cross) <= GEOMETRY_EPSILON:
        return 0
    return 1 if cross > 0 else -1


def _segments_intersect(first_start, first_end, second_start, second_end) -> bool:
    first_start = first_start[:2]
    first_end = first_end[:2]
    second_start = second_start[:2]
    second_end = second_end[:2]
    first_orientation = _orientation(first_start, first_end, second_start)
    second_orientation = _orientation(first_start, first_end, second_end)
    third_orientation = _orientation(second_start, second_end, first_start)
    fourth_orientation = _orientation(second_start, second_end, first_end)

    if (
        first_orientation * second_orientation < 0
        and third_orientation * fourth_orientation < 0
    ):
        return True

    def on_segment(start, point, end) -> bool:
        return (
            min(start[0], end[0]) - GEOMETRY_EPSILON
            <= point[0]
            <= max(start[0], end[0]) + GEOMETRY_EPSILON
            and min(start[1], end[1]) - GEOMETRY_EPSILON
            <= point[1]
            <= max(start[1], end[1]) + GEOMETRY_EPSILON
        )

    return (
        first_orientation == 0 and on_segment(first_start, second_start, first_end)
    ) or (
        second_orientation == 0 and on_segment(first_start, second_end, first_end)
    ) or (
        third_orientation == 0 and on_segment(second_start, first_start, second_end)
    ) or (
        fourth_orientation == 0 and on_segment(second_start, first_end, second_end)
    )


def _rings_intersect(first_ring, second_ring) -> bool:
    for first_index in range(len(first_ring) - 1):
        first_start = first_ring[first_index]
        first_end = first_ring[first_index + 1]
        first_min_x = min(first_start[0], first_end[0])
        first_max_x = max(first_start[0], first_end[0])
        first_min_y = min(first_start[1], first_end[1])
        first_max_y = max(first_start[1], first_end[1])

        for second_index in range(len(second_ring) - 1):
            second_start = second_ring[second_index]
            second_end = second_ring[second_index + 1]
            if (
                first_max_x + GEOMETRY_EPSILON
                < min(second_start[0], second_end[0])
                or max(second_start[0], second_end[0]) + GEOMETRY_EPSILON
                < first_min_x
                or first_max_y + GEOMETRY_EPSILON
                < min(second_start[1], second_end[1])
                or max(second_start[1], second_end[1]) + GEOMETRY_EPSILON
                < first_min_y
            ):
                continue
            if _segments_intersect(
                first_start,
                first_end,
                second_start,
                second_end,
            ):
                return True
    return False


def _validate_ring(ring) -> None:
    edge_count = len(ring) - 1
    distinct_positions = {(position[0], position[1]) for position in ring[:-1]}
    if len(distinct_positions) < 3:
        raise ValueError("A polygon ring must contain at least three distinct positions.")
    if any(
        ring[index][:2] == ring[index + 1][:2]
        for index in range(edge_count)
    ):
        raise ValueError("A polygon ring cannot contain zero-length edges.")

    area = sum(
        ring[index][0] * ring[index + 1][1]
        - ring[index + 1][0] * ring[index][1]
        for index in range(edge_count)
    )
    if abs(area) <= GEOMETRY_EPSILON:
        raise ValueError("A polygon ring must enclose a non-zero area.")

    for first_index in range(edge_count):
        for second_index in range(first_index + 1, edge_count):
            if (
                second_index == first_index + 1
                or (first_index == 0 and second_index == edge_count - 1)
            ):
                continue
            if _segments_intersect(
                ring[first_index],
                ring[first_index + 1],
                ring[second_index],
                ring[second_index + 1],
            ):
                raise ValueError("A polygon ring cannot self-intersect or touch itself.")


def _normalize_ring(ring, position_count: list[int]) -> list[list[float]]:
    if not isinstance(ring, list) or len(ring) < 4:
        raise ValueError("A polygon ring must contain at least four positions.")
    position_count[0] += len(ring)
    if position_count[0] > MAX_BOUNDARY_POSITIONS:
        raise ValueError(
            "The GeoJSON boundary cannot contain more than "
            f"{MAX_BOUNDARY_POSITIONS:,} positions."
        )

    normalized = [_normalize_position(position) for position in ring]
    if normalized[0] != normalized[-1]:
        raise ValueError("A polygon ring must be closed.")
    _validate_ring(normalized)
    return normalized


def _point_in_ring(longitude, latitude, ring) -> bool:
    inside = False
    previous = ring[-1]
    for current in ring:
        if _point_on_segment(longitude, latitude, previous, current):
            return True
        x1, y1 = previous[:2]
        x2, y2 = current[:2]
        if (y1 > latitude) != (y2 > latitude):
            crossing_x = (x2 - x1) * (latitude - y1) / (y2 - y1) + x1
            if longitude < crossing_x:
                inside = not inside
        previous = current
    return inside


def _validate_polygon_rings(rings) -> None:
    exterior = rings[0]
    for hole in rings[1:]:
        if not _point_in_ring(hole[0][0], hole[0][1], exterior):
            raise ValueError("Each polygon hole must be inside the exterior ring.")
        if _rings_intersect(exterior, hole):
            raise ValueError("Polygon holes cannot intersect or touch the exterior ring.")

    for index, hole in enumerate(rings[1:]):
        for other_hole in rings[1:index + 1]:
            if (
                _rings_intersect(hole, other_hole)
                or _point_in_ring(hole[0][0], hole[0][1], other_hole)
                or _point_in_ring(other_hole[0][0], other_hole[0][1], hole)
            ):
                raise ValueError("Polygon holes cannot overlap or contain one another.")


def _normalize_polygon(polygon, position_count: list[int]) -> list[list[list[float]]]:
    if not isinstance(polygon, list) or not polygon:
        raise ValueError("Each polygon must contain at least one ring.")
    rings = [_normalize_ring(ring, position_count) for ring in polygon]
    _validate_polygon_rings(rings)
    return rings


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
        normalized_coordinates = _normalize_polygon(coordinates, position_count)
    elif geometry_type == "MultiPolygon":
        if not isinstance(coordinates, list) or not coordinates:
            raise ValueError("A MultiPolygon must contain at least one polygon.")
        normalized_coordinates = [
            _normalize_polygon(polygon, position_count) for polygon in coordinates
        ]
        for index, polygon in enumerate(normalized_coordinates):
            for other_polygon in normalized_coordinates[:index]:
                if any(
                    _rings_intersect(ring, other_ring)
                    for ring in polygon
                    for other_ring in other_polygon
                ) or any(
                    _point_in_polygon(position[0], position[1], other_polygon)
                    for position in polygon[0][:-1]
                ) or any(
                    _point_in_polygon(position[0], position[1], polygon)
                    for position in other_polygon[0][:-1]
                ):
                    raise ValueError("MultiPolygon components cannot overlap or touch.")
    else:
        raise ValueError("Boundary must be a GeoJSON Polygon or MultiPolygon geometry.")

    normalized_geometry = dict(value)
    normalized_geometry["type"] = geometry_type
    normalized_geometry["coordinates"] = normalized_coordinates
    return normalized_geometry


def _point_on_segment(x, y, start, end) -> bool:
    x1, y1 = start[:2]
    x2, y2 = end[:2]
    cross = (x - x1) * (y2 - y1) - (y - y1) * (x2 - x1)
    if abs(cross) > 1e-10:
        return False
    return (
        min(x1, x2) - 1e-10 <= x <= max(x1, x2) + 1e-10
        and min(y1, y2) - 1e-10 <= y <= max(y1, y2) + 1e-10
    )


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
    return _point_in_normalized_boundary(longitude, latitude, geometry)


def _point_in_normalized_boundary(longitude, latitude, geometry: dict) -> bool:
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
        return None, "Valid complaint latitude and longitude are required for region routing."

    if regions is None:
        regions = list(regions_collection.find({"status": "active"}))

    matching_regions = []
    valid_boundaries = 0
    unresolved_boundaries = 0
    for region in regions:
        if str(region.get("status", "active")).casefold() != "active":
            continue
        boundary = region.get("boundary_geojson")
        if not boundary:
            unresolved_boundaries += 1
            continue
        try:
            normalized_boundary = normalize_boundary_geojson(boundary)
            if normalized_boundary is None:
                unresolved_boundaries += 1
                continue
            valid_boundaries += 1
            if _point_in_normalized_boundary(
                longitude, latitude, normalized_boundary
            ) and all(
                isinstance(region.get(field), str) and region[field].strip()
                for field in ("region_id", "region_name")
            ):
                matching_regions.append(region)
        except ValueError:
            unresolved_boundaries += 1
            logger.error(
                "Active region %s has an invalid stored boundary.",
                region.get("region_id", "unknown"),
            )

    if len(matching_regions) > 1:
        return (
            None,
            "Coordinates fall within multiple active region boundaries; "
            "region assignment is ambiguous.",
        )
    if len(matching_regions) == 1:
        region = matching_regions[0]
        if not all(
            isinstance(region.get(field), str) and region[field].strip()
            for field in ("region_id", "region_name")
        ):
            return None, "The matched region record is missing a valid ID or name."
        return region, ""
    if unresolved_boundaries:
        return (
            None,
            "Coordinates do not match a valid active region boundary. At least one "
            "active region has a missing or invalid polygon; correct its geometry "
            "before automatic routing.",
        )
    if valid_boundaries == 0:
        return None, "No valid active region polygons are configured for automatic routing."
    return None, "Coordinates do not fall within any valid active region polygon."


def complaint_coordinates(complaint: dict) -> tuple[object, object]:
    location = complaint.get("location")
    if isinstance(location, dict):
        coordinate_pairs = (
            (location.get("latitude"), location.get("longitude")),
            (location.get("lat"), location.get("lng")),
        )
    else:
        coordinate_pairs = ()
    coordinate_pairs += (
        (complaint.get("latitude"), complaint.get("longitude")),
        (complaint.get("lat"), complaint.get("lng")),
    )
    for latitude, longitude in coordinate_pairs:
        if latitude is not None and longitude is not None:
            return latitude, longitude
    return None, None


def resolve_complaint_region(complaint: dict, regions=None) -> tuple[dict | None, str]:
    latitude, longitude = complaint_coordinates(complaint)
    return resolve_region(latitude, longitude, regions)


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

    matches = [
        department
        for department in departments
        if isinstance(department.get("department_name"), str)
        and _normalize_text(department["department_name"])
        in DEPARTMENT_NAME_ALIASES[canonical_category]
    ]
    if not matches:
        return (
            None,
            f"No active department record matches the {category_label(category)} category.",
        )
    if len(matches) > 1:
        return (
            None,
            f"Multiple department records match the {category_label(category)} category.",
        )

    department = matches[0]
    if not _department_is_active(department):
        return None, f"The {department.get('department_name')} department is inactive."
    if not all(
        isinstance(department.get(field), str) and department[field].strip()
        for field in ("department_id", "department_name")
    ):
        return None, "The mapped department record is missing a valid ID or name."
    return department, ""


def backfill_complaint_departments(complaint_codes: list[str]) -> dict:
    report = {
        "updated": [],
        "unchanged": [],
        "missing": [],
        "unsupported_category": [],
        "department_unavailable": [],
        "concurrent_change": [],
    }
    department_fields = (
        "department_id",
        "department_name",
        "department",
        "assigned_department_id",
        "assigned_department_name",
    )

    for raw_code in complaint_codes:
        code = raw_code.strip().upper()
        complaint = complaints_collection.find_one(
            {
                "$or": [
                    {"complaint_code": code},
                    {"complaint_id": code},
                    {"id": code},
                ]
            }
        )
        if complaint is None:
            report["missing"].append(code)
            continue

        category = (
            complaint.get("category")
            or complaint.get("issue_type")
            or complaint.get("issueType")
            or complaint.get("type")
        )
        if normalize_category(category) is None:
            report["unsupported_category"].append(code)
            continue
        department, reason = resolve_department(category)
        if department is None:
            report["department_unavailable"].append(
                {"complaint_code": code, "reason": reason}
            )
            continue

        department_values = {
            "department_id": department["department_id"],
            "department_name": department["department_name"],
            "department": department["department_name"],
            "assigned_department_id": department["department_id"],
            "assigned_department_name": department["department_name"],
        }
        if (
            complaint.get("department_id") == department["department_id"]
            and complaint.get("department_name") == department["department_name"]
        ):
            report["unchanged"].append(code)
            continue

        unchanged_fields = {
            "_id": complaint["_id"],
            **{
                field: complaint.get(field)
                for field in department_fields
            },
        }
        result = complaints_collection.update_one(
            unchanged_fields,
            {"$set": department_values},
        )
        if result.matched_count == 1:
            report["updated"].append(code)
        else:
            report["concurrent_change"].append(code)

    return report


def _serialize_history(history) -> list[dict]:
    if not isinstance(history, list):
        return []
    return [
        {
            key: str(value) if isinstance(value, ObjectId) else value
            for key, value in event.items()
        }
        for event in history
        if isinstance(event, dict)
    ]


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
        "assignment_history": _serialize_history(complaint.get("assignment_history")),
        "status_history": _serialize_history(complaint.get("status_history")),
        "status": complaint.get("status"),
    }


def _officer_profile_is_active(officer: dict) -> bool:
    activated = officer.get("activated")
    return (
        str(officer.get("status", "")).strip().casefold() == "active"
        and isinstance(officer.get("password_hash"), str)
        and bool(officer["password_hash"])
        and (activated is True or "activated" not in officer)
        and officer.get("is_active", True) is not False
    )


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
    now = datetime.now(timezone.utc)

    updates = {
        "category": canonical_category or raw_category,
        "category_label": category_name,
        "department": None,
        "department_id": None,
        "department_name": None,
        "region_id": None,
        "region_name": None,
        "city_name": None,
        "district_name": None,
        "assigned_officer_mongo_id": None,
        "assigned_officer_id": None,
        "assigned_officer_name": None,
        "assigned_at": None,
        "assignment_updated_at": now,
        "updated_at": now,
    }

    confidence = complaint.get("confidence")
    department = None
    department_reason = "The AI category is not supported."
    if canonical_category is not None:
        department, department_reason = resolve_department(canonical_category)
        if department is not None:
            updates.update(
                department_id=department["department_id"],
                department_name=department["department_name"],
                department=department["department_name"],
                assigned_department_id=department["department_id"],
                assigned_department_name=department["department_name"],
            )

    if (
        "ai_analysis" in complaint
        and (
        isinstance(confidence, (int, float))
        and not isinstance(confidence, bool)
        and confidence < 0.5
        )
    ):
        updates.update(
            assignment_status=PENDING_ASSIGNMENT,
            assignment_reason="AI confidence is below the automatic-assignment threshold.",
        )
    elif "ai_analysis" in complaint and confidence is None:
        updates.update(
            assignment_status=PENDING_ASSIGNMENT,
            assignment_reason="Authoritative AI detection is missing or failed.",
        )
    elif canonical_category is None:
        updates.update(
            assignment_status=PENDING_ASSIGNMENT,
            assignment_reason="AI category could not be mapped to a supported category.",
        )
    elif department is None:
        updates.update(
            assignment_status=PENDING_ASSIGNMENT,
            assignment_reason=department_reason,
        )
    else:
        region, region_reason = resolve_complaint_region(complaint)
        if region is None:
            updates.update(
                assignment_status=PENDING_REGION_MATCH,
                assignment_reason=region_reason,
            )
        else:
            updates.update(
                region_id=region.get("region_id"),
                region_name=region.get("region_name"),
                city_name=region.get("city_name"),
                district_name=region.get("district_name"),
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
                if _officer_profile_is_active(officer)
                and isinstance(officer.get("name"), str)
                and officer["name"].strip()
                and isinstance(officer.get("officer_id"), str)
                and officer["officer_id"].strip()
            ]
            if eligible:
                workloads = {
                    officer["_id"]: {"open": 0, "high": 0}
                    for officer in eligible
                }
                for assigned_complaint in complaints_collection.find(
                    {
                        "assigned_officer_mongo_id": {
                            "$in": list(workloads)
                        }
                    }
                ):
                    if (
                        str(assigned_complaint.get("status", ""))
                        .strip()
                        .casefold()
                        == "resolved"
                    ):
                        continue
                    officer_load = workloads.get(
                        assigned_complaint.get("assigned_officer_mongo_id")
                    )
                    if officer_load is None:
                        continue
                    officer_load["open"] += 1
                    if (
                        str(assigned_complaint.get("priority", ""))
                        .strip()
                        .casefold()
                        == "high"
                    ):
                        officer_load["high"] += 1

                is_high_priority = (
                    str(complaint.get("priority", "")).strip().casefold()
                    == "high"
                )
                officer = min(
                    eligible,
                    key=lambda candidate: (
                        workloads[candidate["_id"]]["open"],
                        (
                            workloads[candidate["_id"]]["high"]
                            if is_high_priority
                            else 0
                        ),
                        candidate["officer_id"],
                    ),
                )
                updates.update(
                    assignment_status=ASSIGNED,
                    assignment_reason=None,
                    assigned_officer_mongo_id=officer["_id"],
                    assigned_officer_id=officer["officer_id"],
                    assigned_officer_name=officer["name"],
                    assigned_at=now,
                    status="Assigned",
                )
            else:
                matching_active = [
                    officer
                    for officer in officer_candidates
                    if _officer_profile_is_active(officer)
                ]
                if matching_active:
                    reason = (
                        f"Matching active officer records are missing a valid officer ID or name for "
                        f"{department['department_name']} in {region['region_name']}."
                    )
                else:
                    reason = (
                        f"No matching active officer is configured for "
                        f"{department['department_name']} in {region['region_name']}."
                    )
                updates.update(
                    assignment_status=PENDING_ASSIGNMENT,
                    assignment_reason=reason,
                )

    assignment_event = {
        "department_id": updates.get("department_id"),
        "department_name": updates.get("department_name"),
        "region_id": updates.get("region_id"),
        "region_name": updates.get("region_name"),
        "officer_id": updates.get("assigned_officer_id"),
        "officer_name": updates.get("assigned_officer_name"),
        "assigned_officer_mongo_id": updates.get("assigned_officer_mongo_id"),
        "assigned_at": now,
        "assigned_by_admin_id": None,
        "previous_assignment": {
            "department_id": complaint.get("assigned_department_id"),
            "department_name": complaint.get("assigned_department_name"),
            "officer_id": complaint.get("assigned_officer_id"),
            "officer_name": complaint.get("assigned_officer_name"),
        },
        "actor_role": "system",
    }
    result = complaints_collection.update_one(
        {
            "_id": complaint_id,
            "assignment_status": {"$in": list(PENDING_ASSIGNMENT_STATUSES)},
            "assigned_officer_mongo_id": None,
            "status": "Pending",
        },
        {
            "$set": updates,
            **(
                {
                    "$push": {
                        "assignment_history": assignment_event,
                        "status_history": {
                            "status": "Assigned",
                            "remarks": (
                                f"Automatically assigned to {updates['assigned_officer_name']} "
                                f"({updates['assigned_officer_id']}) for "
                                f"{updates['department_name']} in {updates['region_name']}."
                            ),
                            "actor_role": "system",
                            "actor_id": "system",
                            "assigned_officer_mongo_id": updates[
                                "assigned_officer_mongo_id"
                            ],
                            "assigned_officer_id": updates["assigned_officer_id"],
                            "assigned_officer_name": updates["assigned_officer_name"],
                            "department_id": updates["department_id"],
                            "department_name": updates["department_name"],
                            "region_id": updates["region_id"],
                            "region_name": updates["region_name"],
                            "created_at": now,
                        },
                    }
                }
                if updates.get("assignment_status") == ASSIGNED
                else {}
            ),
        },
    )
    if result.matched_count == 0:
        latest = complaints_collection.find_one({"_id": complaint_id})
        if latest is None:
            raise LookupError("Complaint not found.")
        return _serialize_assignment(latest)

    latest = complaints_collection.find_one({"_id": complaint_id})
    if latest is None:
        raise LookupError("Complaint not found.")
    return _serialize_assignment(latest)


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
    released_count = 0
    release_reason = (
        "The assigned Officer is inactive; the complaint is awaiting "
        "an active Officer for its matching department and region."
    )
    assigned_complaints = complaints_collection.find(
        {
            "assigned_officer_mongo_id": officer_mongo_id,
            "assignment_status": ASSIGNED,
            "status": "Assigned",
        }
    )
    for complaint in assigned_complaints:
        now = datetime.now(timezone.utc)
        history_event = {
            "status": "Pending",
            "event_type": "assignment_released",
            "remarks": (
                f"Assignment to {complaint.get('assigned_officer_name') or 'the officer'} "
                f"({complaint.get('assigned_officer_id') or officer_mongo_id}) was "
                "released because the officer became inactive."
            ),
            "actor_role": "system",
            "actor_id": "system",
            "released_officer_mongo_id": officer_mongo_id,
            "released_officer_id": complaint.get("assigned_officer_id"),
            "released_officer_name": complaint.get("assigned_officer_name"),
            "department_id": complaint.get("department_id"),
            "department_name": complaint.get("department_name"),
            "region_id": complaint.get("region_id"),
            "region_name": complaint.get("region_name"),
            "created_at": now,
        }
        result = complaints_collection.update_one(
            {
                "_id": complaint["_id"],
                "assigned_officer_mongo_id": officer_mongo_id,
                "assignment_status": ASSIGNED,
                "status": "Assigned",
            },
            {
                "$set": {
                    "assignment_status": PENDING_ASSIGNMENT,
                    "assignment_reason": release_reason,
                    "assigned_officer_mongo_id": None,
                    "assigned_officer_id": None,
                    "assigned_officer_name": None,
                    "assigned_at": None,
                    "assignment_updated_at": now,
                    "status": "Pending",
                    "updated_at": now,
                },
                "$push": {"status_history": history_event},
            },
        )
        released_count += result.matched_count
    return released_count


def serialize_complaint(complaint: dict, *, image_route: str, regions=None) -> dict:
    location = complaint.get("location") or {}
    if not isinstance(location, dict):
        location = {"address": location}
    latitude, longitude = complaint_coordinates(complaint)
    region_id = complaint.get("region_id")
    region_name = complaint.get("region_name")
    if regions is not None:
        region, _reason = resolve_complaint_region(complaint, regions)
        region_id = region.get("region_id") if region is not None else None
        region_name = region.get("region_name") if region is not None else None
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
        "latitude": latitude,
        "longitude": longitude,
        "region_id": region_id,
        "region_name": region_name,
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
        "priority": complaint.get("priority", "Medium"),
        "severity": complaint.get("severity", "Medium"),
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
        "status_history": _serialize_history(complaint.get("status_history")),
        "civic_issue_id": (
            str(complaint["civic_issue_id"])
            if complaint.get("civic_issue_id") is not None
            else None
        ),
        "civic_issue_code": complaint.get("civic_issue_code"),
        "civic_issue_report_count": complaint.get("civic_issue_report_count"),
        "support_count": max(int(complaint.get("support_count") or 0), 0),
        "community_support_count": max(int(complaint.get("support_count") or 0), 0),
        "report_count": max(
            int(
                complaint.get("civic_issue_report_count")
                or complaint.get("report_count")
                or 1
            ),
            1,
        ),
        "related_report_count": max(
            int(
                complaint.get("civic_issue_report_count")
                or complaint.get("report_count")
                or 1
            ),
            1,
        ),
        "created_at": complaint.get("created_at"),
        "updated_at": complaint.get("updated_at"),
        "image_id": str(image_id) if image_id is not None else None,
        "image_url": (
            f"{image_route}/{complaint['_id']}/image"
            if image_id is not None or complaint.get("photo") is not None
            else None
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
