import re

from app.db.mongodb import database


departments_collection = database["departments"]
regions_collection = database["regions"]
officers_collection = database["officers"]


def normalize_key(value: str | None) -> str:
    return re.sub(r"[^a-z0-9]", "", str(value or "").casefold())


_CATEGORY_DEPARTMENTS = {
    "garbage": "Sanitation",
    "wastecollection": "Sanitation",
    "garbageoverflow": "Sanitation",
    "pothole": "PWD",
    "roaddamage": "PWD",
    "brokenstreetlight": "Streetlight",
    "brokendamagedstreetlight": "Streetlight",
    "damagedstreetlight": "Streetlight",
    "streetlight": "Streetlight",
    "streetlighting": "Streetlight",
    "electricalissues": "Streetlight",
    "waterleakage": "Water Supply",
    "watersupplyissues": "Water Supply",
}

_DEPARTMENT_ALIASES = {
    "sanitation": {"sanitation", "wastemanagement", "garbagemanagement", "garbage"},
    "pwd": {"pwd", "publicworks", "publicworksdepartment", "roads", "roadsinfrastructure"},
    "streetlight": {"streetlight", "streetlights", "electrical", "electricaldepartment"},
    "watersupply": {"watersupply", "water", "waterdepartment"},
}


def department_for_category(category: str | None) -> str | None:
    return _CATEGORY_DEPARTMENTS.get(normalize_key(category))


def departments_match(left: str | None, right: str | None) -> bool:
    left_key = normalize_key(left)
    right_key = normalize_key(right)
    if not left_key or not right_key:
        return False
    for canonical, aliases in _DEPARTMENT_ALIASES.items():
        if left_key in aliases and right_key in aliases:
            return True
        if left_key == canonical and right_key in aliases:
            return True
        if right_key == canonical and left_key in aliases:
            return True
    return left_key == right_key


def region_records() -> list[dict]:
    return list(
        regions_collection.find(
            {},
            {"region_id": 1, "region_name": 1, "status": 1},
        )
    )


def resolve_region(region: str | None, address: str | None) -> tuple[str, bool]:
    regions = region_records()
    if region and region.strip():
        requested = normalize_key(region)
        for record in regions:
            name = record.get("region_name", "")
            if normalize_key(name) == requested:
                return name, record.get("status", "active") == "active"
        return region.strip(), False

    normalized_address = normalize_key(address)
    candidates = sorted(
        (
            record
            for record in regions
            if record.get("region_name")
            and normalize_key(record["region_name"]) in normalized_address
        ),
        key=lambda record: len(normalize_key(record["region_name"])),
        reverse=True,
    )
    if candidates:
        record = candidates[0]
        return (
            record["region_name"],
            record.get("status", "active") == "active",
        )
    return "", False


def officer_assignment_scope(officer: dict) -> tuple[str, str]:
    department_id = officer.get("department_id")
    region_id = officer.get("region_id")
    department = officer.get("department") or officer.get("department_name") or ""
    region = officer.get("region") or officer.get("region_name") or ""

    if department_id and not department:
        record = departments_collection.find_one({"department_id": department_id})
        department = (record or {}).get("department_name", "")
    if region_id and not region:
        record = regions_collection.find_one({"region_id": region_id})
        region = (record or {}).get("region_name", "")
    return department, region


def is_active_officer(officer: dict) -> bool:
    if str(officer.get("status", "")).casefold() != "active":
        return False
    return "activated" not in officer or officer.get("activated") is True


def eligible_officers(department: str | None, region: str | None) -> list[dict]:
    if not department or not region:
        return []
    eligible = []
    for officer in officers_collection.find({}):
        officer_department, officer_region = officer_assignment_scope(officer)
        if (
            is_active_officer(officer)
            and departments_match(officer_department, department)
            and normalize_key(officer_region) == normalize_key(region)
        ):
            eligible.append(officer)
    return eligible


def complaint_unassigned_reason(
    department: str | None,
    region: str | None,
    region_is_registered: bool,
) -> str:
    if not department:
        return "The complaint category does not map to a department."
    if not region:
        return "The complaint region could not be identified from its location."
    if not region_is_registered:
        return f"{region} is not a registered active service region."
    if not eligible_officers(department, region):
        return f"No active {department} officer is registered in {region}."
    return "No officer has been assigned yet."
