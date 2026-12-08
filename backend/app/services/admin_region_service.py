import re
import threading
from datetime import datetime, timezone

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
    return {
        "_id": str(region["_id"]),
        "region_id": region["region_id"],
        "region_name": region["region_name"],
        "description": region.get("description"),
        "city_name": region.get("city_name"),
        "district_name": region.get("district_name"),
        "boundary_geojson": region.get("boundary_geojson"),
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

    region_id = allocate_region_id()
    now = datetime.now(timezone.utc)
    region = {
        "region_id": region_id,
        "region_name": name,
        "region_name_key": _region_name_key(name),
        "description": _normalize_description(description),
        "city_name": _normalize_scope_name(city_name),
        "district_name": _normalize_scope_name(district_name),
        "boundary_geojson": _normalize_boundary(boundary_geojson),
        "status": "active",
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
        updates["boundary_geojson"] = _normalize_boundary(boundary_geojson)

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
    result = regions_collection.update_one(
        {"region_id": normalized_id},
        {
            "$set": {
                "status": status,
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    if result.matched_count == 0:
        raise RegionNotFoundError("Region not found.")

    updated = regions_collection.find_one({"region_id": normalized_id})
    if updated is None:
        raise RegionNotFoundError("Region not found.")
    return _serialize_region(updated)
