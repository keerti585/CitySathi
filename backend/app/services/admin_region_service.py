import re
import threading
from datetime import datetime, timezone

from bson import ObjectId
from pymongo import ASCENDING, DESCENDING, ReturnDocument
from pymongo.errors import DuplicateKeyError, PyMongoError

from app.db.mongodb import database
from app.services.complaint_assignment_service import normalize_boundary_geojson

regions_collection = database["regions"]
counters_collection = database["counters"]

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
    return [_serialize_region(region) for region in regions]


def get_region(region_id: str) -> dict:
    ensure_region_indexes()
    normalized_id = _validate_region_id(region_id)
    region = regions_collection.find_one({"region_id": normalized_id})
    if region is None:
        raise RegionNotFoundError("Region not found.")
    return _serialize_region(region)


def update_region(
    region_id: str,
    region_name: str,
    description: str | None = None,
    city_name: str | None | object = _UNSET,
    district_name: str | None | object = _UNSET,
    boundary_geojson: dict | None | object = _UNSET,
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
    return _serialize_region(updated)


def clear_region_boundary(region_id: str) -> dict:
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
    return _serialize_region(updated)
