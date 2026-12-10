import json
import math
import re
import threading
from pathlib import Path
from datetime import datetime, timezone

from bson import ObjectId
from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError
from pyproj import CRS, Transformer
from pyproj.exceptions import ProjError

from app.db.mongodb import database
from app.services.complaint_assignment_service import normalize_boundary_geojson

regions_collection = database["regions"]
counters_collection = database["counters"]
region_audit_collection = database["region_audit_logs"]
complaints_collection = database["complaints"]
officers_collection = database["officers"]
departments_collection = database["departments"]

REGION_ID_PATTERN = re.compile(r"^REG\d{4,}$")
REGION_ID_OFFSET = 1000

_indexes_ready = False
_indexes_lock = threading.Lock()


class InvalidRegionIdError(ValueError):
    pass


class InvalidRegionNameError(ValueError):
    pass


class RegionNotFoundError(LookupError):
    pass


class DuplicateRegionNameError(ValueError):
    pass


class InvalidRegionBoundaryError(ValueError):
    pass


class UnverifiedRegionBoundaryError(ValueError):
    pass


class ActiveRegionBoundaryClearError(ValueError):
    pass


class RegionUpdateConflictError(ValueError):
    pass


_UNSET = object()


def ensure_region_indexes() -> None:
    global _indexes_ready

    if _indexes_ready:
        return

    with _indexes_lock:
        if _indexes_ready:
            return

        regions_collection.create_index(
            [("region_id", ASCENDING)],
            unique=True,
            name="regions_id_unique",
        )
        regions_collection.create_index(
            [("region_name_key", ASCENDING)],
            unique=True,
            name="regions_name_unique",
        )
        regions_collection.create_index(
            [("created_at", DESCENDING)],
            name="regions_created_at_desc",
        )
        _indexes_ready = True


def normalize_region_name(value: str) -> str:
    name = " ".join(value.split())
    if not name:
        raise InvalidRegionNameError("Region name is required.")
    return name


def _region_name_key(name: str) -> str:
    return name.casefold()


def _normalize_description(value: str | None) -> str | None:
    if value is None:
        return None
    description = value.strip()
    return description or None


def _normalize_scope_name(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = " ".join(value.split())
    if len(normalized) > 100:
        raise ValueError("City and district names must be 100 characters or fewer.")
    return normalized or None


def _normalize_boundary(value: dict | None) -> dict | None:
    try:
        return normalize_boundary_geojson(value)
    except ValueError as exc:
        raise InvalidRegionBoundaryError(str(exc)) from exc


def _validate_region_id(region_id: str) -> str:
    normalized_id = region_id.strip().upper()
    if not REGION_ID_PATTERN.fullmatch(normalized_id):
        raise InvalidRegionIdError("Region ID format is invalid.")
    return normalized_id


def _region_name_exists(
    name: str,
    exclude_region_id: str | None = None,
) -> bool:
    query = {"region_name_key": _region_name_key(name)}
    if exclude_region_id is not None:
        query["region_id"] = {"$ne": exclude_region_id}
    return regions_collection.find_one(query) is not None


def allocate_region_id() -> str:
    counter_key = {"_id": "region_id"}
    increment = {"$inc": {"sequence": 1}}
    try:
        counter = counters_collection.find_one_and_update(
            counter_key,
            increment,
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        counter = counters_collection.find_one_and_update(
            counter_key,
            increment,
            upsert=False,
            return_document=ReturnDocument.AFTER,
        )
    if counter is None:
        raise PyMongoError("Region ID counter could not be allocated.")
    return f"REG{REGION_ID_OFFSET + counter['sequence']}"


def _record_region_audit(
    *,
    region_id: str,
    operation: str,
    admin_id: ObjectId | None,
    details: dict | None = None,
) -> None:
    region_audit_collection.insert_one(
        {
            "region_id": region_id,
            "operation": operation,
            "admin_id": admin_id,
            "details": details or {},
            "created_at": datetime.now(timezone.utc),
        }
    )


def _convert_geometry_to_wgs84(geometry: dict, source_crs) -> dict:
    if not isinstance(geometry, dict):
        raise InvalidRegionBoundaryError("Feature geometry is missing or malformed.")

    try:
        source = CRS.from_user_input(source_crs or "EPSG:4326")
        transformer = Transformer.from_crs(source, "EPSG:4326", always_xy=True)
    except Exception as exc:
        raise InvalidRegionBoundaryError(
            "The GeoJSON coordinate reference system is not recognized."
        ) from exc

    def convert_position(position):
        if not isinstance(position, list) or len(position) < 2:
            raise InvalidRegionBoundaryError(
                "Each GeoJSON position must contain longitude and latitude."
            )
        if any(
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not math.isfinite(value)
            for value in position
        ):
            raise InvalidRegionBoundaryError(
                "GeoJSON coordinates must contain finite numeric values."
            )
        try:
            longitude, latitude = transformer.transform(position[0], position[1])
        except (TypeError, ValueError, OverflowError, ProjError) as exc:
            raise InvalidRegionBoundaryError(
                "GeoJSON coordinates could not be converted to WGS84."
            ) from exc
        return [longitude, latitude, *position[2:]]

    def convert_coordinates(value, depth):
        if depth == 1:
            return convert_position(value)
        if not isinstance(value, list):
            raise InvalidRegionBoundaryError("GeoJSON coordinates are malformed.")
        return [convert_coordinates(item, depth - 1) for item in value]

    geometry_type = geometry.get("type")
    coordinate_depth = {"Polygon": 3, "MultiPolygon": 4}.get(geometry_type)
    if coordinate_depth is None:
        raise InvalidRegionBoundaryError(
            "Boundary must be a GeoJSON Polygon or MultiPolygon geometry."
        )
    converted = dict(geometry)
    converted["coordinates"] = convert_coordinates(
        geometry.get("coordinates"),
        coordinate_depth,
    )
    return converted


def _remove_redundant_consecutive_positions(geometry: dict) -> dict:
    converted = dict(geometry)

    def clean_ring(ring):
        if not isinstance(ring, list):
            return ring
        cleaned = []
        for position in ring:
            if (
                cleaned
                and isinstance(position, list)
                and isinstance(cleaned[-1], list)
                and position[:2] == cleaned[-1][:2]
            ):
                continue
            cleaned.append(position)
        if (
            len(cleaned) > 1
            and isinstance(cleaned[0], list)
            and isinstance(cleaned[-1], list)
            and cleaned[0][:2] == cleaned[-1][:2]
            and cleaned[-1] != cleaned[0]
        ):
            cleaned[-1] = cleaned[0]
        return cleaned

    def clean_polygon(polygon):
        if not isinstance(polygon, list):
            return polygon
        return [clean_ring(ring) for ring in polygon]

    coordinates = geometry.get("coordinates")
    if geometry.get("type") == "Polygon" and isinstance(coordinates, list):
        converted["coordinates"] = clean_polygon(coordinates)
    elif geometry.get("type") == "MultiPolygon" and isinstance(coordinates, list):
        converted["coordinates"] = [clean_polygon(polygon) for polygon in coordinates]
    return converted


def import_qgis_region_boundaries(
    *,
    data_directory: str | Path | None = None,
    admin_id: ObjectId | None = None,
) -> dict:
    """Import the four authoritative QGIS files without creating or guessing regions."""
    base_directory = (
        Path(data_directory)
        if data_directory is not None
        else Path(__file__).resolve().parents[2] / "data"
    )
    filenames = (
        "Bagalkote.geojson",
        "Gaddankeri.geojson",
        "Navanagar.geojson",
        "Vidyagiri.geojson",
    )
    imported = []
    rejected = []

    for filename in filenames:
        path = base_directory / filename
        if not path.is_file():
            rejected.append(
                {"filename": filename, "reason": "GeoJSON file is missing."}
            )
            continue
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (json.JSONDecodeError, OSError) as exc:
            rejected.append(
                {"filename": filename, "reason": f"Invalid GeoJSON file: {exc}"}
            )
            continue

        if not isinstance(payload, dict):
            rejected.append(
                {"filename": filename, "reason": "GeoJSON root must be an object."}
            )
            continue
        crs = payload.get("crs")
        crs_properties = crs.get("properties") if isinstance(crs, dict) else None
        source_crs = (
            crs_properties.get("name")
            if isinstance(crs_properties, dict)
            else "EPSG:4326"
        )

        features = payload.get("features") if isinstance(payload, dict) else None
        if not isinstance(features, list) or not features:
            rejected.append(
                {"filename": filename, "reason": "No GeoJSON features were found."}
            )
            continue

        for feature in features:
            if not isinstance(feature, dict):
                rejected.append(
                    {"filename": filename, "reason": "A feature is malformed."}
                )
                continue
            properties = feature.get("properties")
            if not isinstance(properties, dict):
                rejected.append(
                    {
                        "filename": filename,
                        "reason": "Feature properties do not identify an existing region.",
                    }
                )
                continue

            region_id = properties.get("region_id")
            region_name = properties.get("region_name")
            if not isinstance(region_id, str) or not isinstance(region_name, str):
                rejected.append(
                    {
                        "filename": filename,
                        "reason": "Feature requires both region_id and region_name.",
                    }
                )
                continue

            try:
                normalized_id = _validate_region_id(region_id)
            except InvalidRegionIdError as exc:
                rejected.append({"filename": filename, "reason": str(exc)})
                continue

            region = regions_collection.find_one({"region_id": normalized_id})
            if region is None:
                rejected.append(
                    {
                        "filename": filename,
                        "reason": (
                            f"Region {normalized_id} does not exist; no region was created."
                        ),
                    }
                )
                continue
            saved_name = region.get("region_name")
            if (
                not isinstance(saved_name, str)
                or saved_name.strip().casefold() != region_name.strip().casefold()
            ):
                rejected.append(
                    {
                        "filename": filename,
                        "reason": (
                            f"Region name mismatch for {normalized_id}: "
                            f"database has {region.get('region_name')!r}, "
                            f"GeoJSON has {region_name!r}."
                        ),
                    }
                )
                continue

            try:
                wgs84_geometry = _convert_geometry_to_wgs84(
                    feature.get("geometry"),
                    source_crs,
                )
                boundary = _normalize_boundary(
                    _remove_redundant_consecutive_positions(wgs84_geometry)
                )
            except InvalidRegionBoundaryError as exc:
                rejected.append({"filename": filename, "reason": str(exc)})
                continue
            if boundary is None:
                rejected.append(
                    {"filename": filename, "reason": "Feature geometry is missing."}
                )
                continue

            now = datetime.now(timezone.utc)
            boundary_changed = region.get("boundary_geojson") != boundary
            boundary_updates = {
                "boundary_geojson": boundary,
                "updated_at": now,
            }
            if boundary_changed:
                boundary_updates.update(
                    boundary_verified_by=None,
                    boundary_verified_at=None,
                    boundary_verification_source=None,
                )
            update_result = regions_collection.update_one(
                {
                    "region_id": normalized_id,
                    "boundary_geojson": region.get("boundary_geojson"),
                },
                {"$set": boundary_updates},
            )
            if update_result.matched_count != 1:
                rejected.append(
                    {
                        "filename": filename,
                        "reason": (
                            f"Region {normalized_id} disappeared before its boundary "
                            "could be persisted."
                        ),
                    }
                )
                continue
            _record_region_audit(
                region_id=normalized_id,
                operation="qgis_boundary_import",
                admin_id=admin_id,
                details={"filename": filename, "source_feature": filename},
            )
            imported.append(normalized_id)

    return {
        "imported_region_ids": imported,
        "rejected": rejected,
        "boundary_verified": False,
    }


def _serialize_region(region: dict) -> dict:
    boundary = region.get("boundary_geojson")
    if boundary is None:
        verification_status = "missing"
    else:
        try:
            normalized_boundary = _normalize_boundary(boundary)
        except InvalidRegionBoundaryError:
            verification_status = "invalid"
        else:
            if normalized_boundary is None:
                verification_status = "missing"
            elif (
                isinstance(region.get("boundary_verified_by"), ObjectId)
                and isinstance(region.get("boundary_verified_at"), datetime)
                and isinstance(region.get("boundary_verification_source"), str)
                and bool(region["boundary_verification_source"].strip())
            ):
                verification_status = "verified"
            else:
                verification_status = "unverified"
    return {
        "_id": str(region["_id"]),
        "region_id": region["region_id"],
        "region_name": region["region_name"],
        "boundary_verified_by": (
            str(region["boundary_verified_by"])
            if isinstance(region.get("boundary_verified_by"), ObjectId)
            else None
        ),
        "description": region.get("description"),
        "city_name": region.get("city_name"),
        "district_name": region.get("district_name"),
        "boundary_geojson": boundary,
        "boundary_verification_status": verification_status,
        "boundary_verification_source": region.get("boundary_verification_source"),
        "boundary_verified_at": region.get("boundary_verified_at"),
        "status": region["status"],
        "created_at": region["created_at"],
        "updated_at": region["updated_at"],
    }


def _add_region_statistics(regions: list[dict]) -> list[dict]:
    region_ids = [region["region_id"] for region in regions]
    if not region_ids:
        return []

    region_names = {
        region["region_id"]: region["region_name"]
        for region in regions
    }
    statistics = {
        region_id: {
            "complaint_count": complaints_collection.count_documents(
                {
                    "$or": [
                        {"region_id": region_id},
                        {"region_name": region_names[region_id]},
                    ]
                }
            ),
            "assigned_officer_count": 0,
            "departments": [],
        }
        for region_id in region_ids
    }

    department_ids = set()
    officers_by_region = {region_id: [] for region_id in region_ids}
    for officer in officers_collection.find(
        {"region_id": {"$in": region_ids}},
        {"_id": 0, "region_id": 1, "department_id": 1},
    ):
        region_id = officer.get("region_id")
        department_id = officer.get("department_id")
        if region_id not in officers_by_region:
            continue
        statistics[region_id]["assigned_officer_count"] += 1
        officers_by_region[region_id].append(department_id)
        if isinstance(department_id, str) and department_id:
            department_ids.add(department_id)

    department_names = {
        department.get("department_id"): department.get("department_name")
        for department in departments_collection.find(
            {"department_id": {"$in": list(department_ids)}},
            {"_id": 0, "department_id": 1, "department_name": 1},
        )
    }
    for region_id, assigned_departments in officers_by_region.items():
        statistics[region_id]["departments"] = [
            {
                "department_id": department_id,
                "department_name": department_names.get(department_id)
                or department_id,
            }
            for department_id in sorted(set(assigned_departments))
            if isinstance(department_id, str) and department_id
        ]

    return [
        {**region, **statistics[region["region_id"]]}
        for region in regions
    ]


def create_region(
    region_name: str,
    description: str | None = None,
    city_name: str | None = None,
    district_name: str | None = None,
    boundary_geojson: dict | None = None,
) -> dict:
    ensure_region_indexes()
    name = normalize_region_name(region_name)
    if _region_name_exists(name):
        raise DuplicateRegionNameError("A region with this name already exists.")

    normalized_boundary = _normalize_boundary(boundary_geojson)
    region_id = allocate_region_id()
    now = datetime.now(timezone.utc)
    region = {
        "region_id": region_id,
        "region_name": name,
        "region_name_key": _region_name_key(name),
        "description": _normalize_description(description),
        "city_name": _normalize_scope_name(city_name),
        "district_name": _normalize_scope_name(district_name),
        "boundary_geojson": normalized_boundary,
        "boundary_verified_by": None,
        "boundary_verified_at": None,
        "boundary_verification_source": None,
        "status": "inactive",
        "created_at": now,
        "updated_at": now,
    }

    try:
        result = regions_collection.insert_one(region)
    except DuplicateKeyError as exc:
        if _region_name_exists(name):
            raise DuplicateRegionNameError(
                "A region with this name already exists."
            ) from exc
        raise

    region["_id"] = result.inserted_id
    return _serialize_region(region)


def list_regions() -> list[dict]:
    ensure_region_indexes()
    regions = regions_collection.find({}).sort("created_at", DESCENDING)
    return _add_region_statistics(
        [_serialize_region(region) for region in regions]
    )


def get_region(region_id: str) -> dict:
    ensure_region_indexes()
    normalized_id = _validate_region_id(region_id)
    region = regions_collection.find_one({"region_id": normalized_id})
    if region is None:
        raise RegionNotFoundError("Region not found.")
    return _add_region_statistics([_serialize_region(region)])[0]


def update_region(
    region_id: str,
    region_name: str,
    description: str | None = None,
    city_name: str | None | object = _UNSET,
    district_name: str | None | object = _UNSET,
    boundary_geojson: dict | None | object = _UNSET,
    admin_id: ObjectId | None = None,
) -> dict:
    ensure_region_indexes()
    normalized_id = _validate_region_id(region_id)
    name = normalize_region_name(region_name)

    if regions_collection.find_one({"region_id": normalized_id}) is None:
        raise RegionNotFoundError("Region not found.")
    if _region_name_exists(name, normalized_id):
        raise DuplicateRegionNameError("A region with this name already exists.")

    updates = {
        "region_name": name,
        "region_name_key": _region_name_key(name),
        "description": _normalize_description(description),
        "updated_at": datetime.now(timezone.utc),
    }
    if city_name is not _UNSET:
        updates["city_name"] = _normalize_scope_name(city_name)
    if district_name is not _UNSET:
        updates["district_name"] = _normalize_scope_name(district_name)
    if boundary_geojson is not _UNSET:
        if boundary_geojson is None:
            raise InvalidRegionBoundaryError(
                "A boundary cannot be cleared with a region update. Use the explicit clear action."
            )
        updates["boundary_geojson"] = _normalize_boundary(boundary_geojson)
        updates["boundary_verified_by"] = None
        updates["boundary_verified_at"] = None
        updates["boundary_verification_source"] = None

    try:
        regions_collection.update_one(
            {"region_id": normalized_id},
            {"$set": updates},
        )
    except DuplicateKeyError as exc:
        if _region_name_exists(name, normalized_id):
            raise DuplicateRegionNameError(
                "A region with this name already exists."
            ) from exc
        raise

    updated = regions_collection.find_one({"region_id": normalized_id})
    if updated is None:
        raise RegionNotFoundError("Region not found.")
    if boundary_geojson is not _UNSET:
        _record_region_audit(
            region_id=normalized_id,
            operation="boundary_replaced",
            admin_id=admin_id,
            details={"boundary_verified": False},
        )
    return _serialize_region(updated)


def update_region_status(region_id: str, status: str) -> dict:
    ensure_region_indexes()
    normalized_id = _validate_region_id(region_id)
    region = regions_collection.find_one({"region_id": normalized_id})
    if region is None:
        raise RegionNotFoundError("Region not found.")
    if status == "active":
        boundary = _normalize_boundary(region.get("boundary_geojson"))
        if boundary is None:
            raise InvalidRegionBoundaryError(
                "A valid GeoJSON boundary is required before activating this region."
            )
        if not (
            isinstance(region.get("boundary_verified_by"), ObjectId)
            and bool(region["boundary_verified_by"])
            and isinstance(region.get("boundary_verified_at"), datetime)
            and isinstance(region.get("boundary_verification_source"), str)
            and bool(region["boundary_verification_source"].strip())
        ):
            raise UnverifiedRegionBoundaryError(
                "The boundary must be verified by an administrator before activating this region."
            )

    query = {
        "region_id": normalized_id,
        "status": region.get("status"),
    }
    if status == "active":
        query["boundary_geojson"] = region.get("boundary_geojson")
    result = regions_collection.update_one(
        query,
        {
            "$set": {
                "status": status,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    if result.matched_count == 0:
        if regions_collection.find_one({"region_id": normalized_id}) is None:
            raise RegionNotFoundError("Region not found.")
        raise RegionUpdateConflictError(
            "The region changed during this update. Reload it and try again."
        )

    updated = regions_collection.find_one({"region_id": normalized_id})
    if updated is None:
        raise RegionNotFoundError("Region not found.")
    return _serialize_region(updated)


def verify_region_boundary(
    region_id: str,
    admin_id: ObjectId,
    source_reference: str,
) -> dict:
    ensure_region_indexes()
    normalized_id = _validate_region_id(region_id)
    source = " ".join(source_reference.split())
    if not 5 <= len(source) <= 300:
        raise InvalidRegionBoundaryError(
            "Verification source reference must be between 5 and 300 characters."
        )

    region = regions_collection.find_one({"region_id": normalized_id})
    if region is None:
        raise RegionNotFoundError("Region not found.")
    boundary = _normalize_boundary(region.get("boundary_geojson"))
    if boundary is None:
        raise InvalidRegionBoundaryError(
            "A valid GeoJSON boundary is required before it can be verified."
        )

    now = datetime.now(timezone.utc)
    result = regions_collection.update_one(
        {
            "region_id": normalized_id,
            "boundary_geojson": region.get("boundary_geojson"),
        },
        {
            "$set": {
                "boundary_verified_by": admin_id,
                "boundary_verified_at": now,
                "boundary_verification_source": source,
                "updated_at": now,
            }
        },
    )
    if result.matched_count == 0:
        if regions_collection.find_one({"region_id": normalized_id}) is None:
            raise RegionNotFoundError("Region not found.")
        raise RegionUpdateConflictError(
            "The boundary changed during verification. Reload it and try again."
        )

    updated = regions_collection.find_one({"region_id": normalized_id})
    if updated is None:
        raise RegionNotFoundError("Region not found.")
    _record_region_audit(
        region_id=normalized_id,
        operation="boundary_verified",
        admin_id=admin_id,
        details={"source_reference": source},
    )
    return _serialize_region(updated)


def clear_region_boundary(region_id: str, admin_id: ObjectId | None = None) -> dict:
    ensure_region_indexes()
    normalized_id = _validate_region_id(region_id)
    region = regions_collection.find_one({"region_id": normalized_id})
    if region is None:
        raise RegionNotFoundError("Region not found.")
    if region.get("status") == "active":
        raise ActiveRegionBoundaryClearError(
            "Deactivate the region before explicitly clearing its boundary."
        )

    now = datetime.now(timezone.utc)
    result = regions_collection.update_one(
        {"region_id": normalized_id, "status": "inactive"},
        {
            "$set": {
                "boundary_geojson": None,
                "boundary_verified_by": None,
                "boundary_verified_at": None,
                "boundary_verification_source": None,
                "updated_at": now,
            }
        },
    )
    if result.matched_count == 0:
        if regions_collection.find_one({"region_id": normalized_id}) is None:
            raise RegionNotFoundError("Region not found.")
        raise RegionUpdateConflictError(
            "The region changed during this update. Reload it and try again."
        )

    updated = regions_collection.find_one({"region_id": normalized_id})
    if updated is None:
        raise RegionNotFoundError("Region not found.")
    _record_region_audit(
        region_id=normalized_id,
        operation="boundary_rejected",
        admin_id=admin_id,
        details={"reason": "Boundary explicitly cleared by administrator"},
    )
    return _serialize_region(updated)
