import logging
import re
import threading
from datetime import datetime, timezone

from bson import ObjectId
from bson.errors import InvalidId
from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from gridfs.errors import NoFile
from pymongo import ASCENDING, DESCENDING
from pymongo.errors import DuplicateKeyError, PyMongoError

from app.db.mongodb import database
from app.dependencies.auth_dependencies import require_role
from app.services import complaint_service
from app.services.gridfs_service import retrieve_complaint_image


logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/community", tags=["Community Issues"])

complaints_collection = database["complaints"]
regions_collection = database["regions"]
complaint_votes_collection = database["complaint_votes"]
civic_issues_collection = database["civic_issues"]
civic_issue_reports_collection = database["civic_issue_reports"]

_indexes_ready = False
_indexes_lock = threading.Lock()


def ensure_community_indexes() -> None:
    global _indexes_ready
    if _indexes_ready:
        return
    with _indexes_lock:
        if _indexes_ready:
            return
        complaint_service.ensure_complaint_indexes()
        complaints_collection.create_index(
            [("category", ASCENDING)],
            name="community_complaints_category",
        )
        complaints_collection.create_index(
            [("complaint_code", ASCENDING)],
            name="community_complaints_code_lookup",
        )
        complaints_collection.create_index(
            [("priority", ASCENDING)],
            name="community_complaints_priority",
        )
        complaints_collection.create_index(
            [("created_at", DESCENDING)],
            name="community_complaints_created",
        )
        complaint_votes_collection.create_index(
            [("complaint_id", ASCENDING), ("citizen_id", ASCENDING)],
            unique=True,
            name="complaint_votes_complaint_citizen_unique",
        )
        complaint_votes_collection.create_index(
            [("citizen_id", ASCENDING), ("complaint_id", ASCENDING)],
            name="complaint_votes_citizen_complaint",
        )
        for count_row in complaint_votes_collection.aggregate([
            {"$group": {"_id": "$complaint_id", "support_count": {"$sum": 1}}},
        ]):
            try:
                complaint_object_id = ObjectId(str(count_row["_id"]))
            except (InvalidId, TypeError):
                continue
            complaints_collection.update_one(
                {"_id": complaint_object_id},
                {"$set": {"support_count": int(count_row["support_count"])}},
            )
        complaints_collection.update_many(
            {"support_count": {"$exists": False}},
            {"$set": {"support_count": 0}},
        )
        _indexes_ready = True


def _complaint_object_id(complaint_id: str) -> ObjectId:
    try:
        return ObjectId(complaint_id)
    except (InvalidId, TypeError):
        raise HTTPException(status_code=404, detail="Complaint not found.")


def _public_complaint_filter() -> dict:
    return {
        "status": {"$regex": "^pending$|^assigned$|^in progress$|^resolved$", "$options": "i"}
    }


def _normalize_status_filter(value: str | None) -> str | None:
    if value is None:
        return None
    normalized = re.sub(r"[_-]+", " ", value.strip()).casefold()
    statuses = {
        "pending": "Pending",
        "assigned": "Assigned",
        "in progress": "In Progress",
        "resolved": "Resolved",
        "rejected": "Rejected",
    }
    if normalized not in statuses:
        raise HTTPException(status_code=422, detail="Invalid complaint status filter.")
    return statuses[normalized]


def _normalize_priority_filter(value: str | None) -> str | None:
    if value is None:
        return None
    priorities = {
        "low": "Low",
        "medium": "Medium",
        "high": "High",
        "critical": "Critical",
    }
    normalized = value.strip().casefold()
    if normalized not in priorities:
        raise HTTPException(status_code=422, detail="Invalid complaint priority filter.")
    return priorities[normalized]


def _category_name(document: dict) -> str:
    return (
        document.get("category")
        or document.get("issue_type")
        or document.get("issueType")
        or document.get("type")
        or "Other"
    )


def _location_name(document: dict) -> str:
    location = document.get("location")
    if isinstance(location, dict):
        return (
            location.get("address")
            or location.get("name")
            or location.get("formatted_address")
            or "Locality not provided"
        )
    if isinstance(location, str) and location.strip():
        return location.strip()
    return document.get("locationName") or document.get("address") or "Locality not provided"


def _iso_datetime(value) -> str | None:
    if not isinstance(value, datetime):
        return value.isoformat() if isinstance(value, str) else None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.isoformat()


def _public_complaint(
    document: dict,
    region_names: dict,
    support_count: int,
    has_voted: bool,
) -> dict:
    complaint_id = str(document["_id"])
    public_id = document.get("complaint_code") or document.get("complaint_id") or complaint_id
    region_id = document.get("region_id")
    region_name = region_names.get(region_id) if region_id else None
    region_name = region_name or document.get("region_name")
    image_id = document.get("original_image_id") or document.get("image_id")
    return {
        "complaint_id": str(public_id),
        "mongo_id": complaint_id,
        "category": _category_name(document),
        "title": document.get("title") or _category_name(document),
        "description": document.get("description") or "",
        "locality": _location_name(document),
        "region_id": region_id,
        "region_name": region_name,
        "reported_at": _iso_datetime(document.get("created_at")),
        "priority": document.get("priority") or document.get("severity") or "Medium",
        "status": document.get("status") or "Pending",
        "support_count": max(support_count, 0),
        "report_count": max(int(document.get("report_count") or document.get("civic_issue_report_count") or 1), 1),
        "has_voted": has_voted,
        "reported_by": "Anonymous",
        "image_url": (
            f"/api/community/complaints/{complaint_id}/image"
            if image_id is not None or document.get("photo") is not None
            else None
        ),
    }


def _community_pipeline(
    *,
    region_id: str | None,
    category: str | None,
    status_filter: str | None,
    priority: str | None,
    search: str | None,
) -> list[dict]:
    pipeline = [
        {"$match": _public_complaint_filter()},
        {
            "$graphLookup": {
                "from": "complaints",
                "startWith": "$duplicate_of",
                "connectFromField": "duplicate_of",
                "connectToField": "_id",
                "as": "_duplicate_ancestors",
            }
        },
        {
            "$graphLookup": {
                "from": "complaints",
                "startWith": "$duplicate_of",
                "connectFromField": "duplicate_of",
                "connectToField": "complaint_code",
                "as": "_duplicate_code_ancestors",
            }
        },
        {
            "$graphLookup": {
                "from": "complaints",
                "startWith": "$duplicate_of",
                "connectFromField": "duplicate_of",
                "connectToField": "complaint_id",
                "as": "_duplicate_id_ancestors",
            }
        },
        {
            "$lookup": {
                "from": "civic_issue_reports",
                "let": {"issue_id": "$civic_issue_id"},
                "pipeline": [
                    {
                        "$match": {
                            "$expr": {
                                "$and": [
                                    {"$ne": ["$$issue_id", None]},
                                    {"$eq": ["$civic_issue_id", "$$issue_id"]},
                                ]
                            }
                        }
                    },
                    {"$sort": {"created_at": 1, "_id": 1}},
                    {"$limit": 1},
                    {"$project": {"complaint_object_id": 1}},
                ],
                "as": "_civic_issue_root",
            }
        },
        {
            "$set": {
                "_duplicate_ancestors": {
                    "$concatArrays": [
                        "$_duplicate_ancestors",
                        "$_duplicate_code_ancestors",
                        "$_duplicate_id_ancestors",
                    ]
                }
            }
        },
        {
            "$set": {
                "_duplicate_roots": {
                    "$filter": {
                        "input": "$_duplicate_ancestors",
                        "as": "ancestor",
                        "cond": {
                            "$or": [
                                {
                                    "$eq": [
                                        {"$ifNull": ["$$ancestor.duplicate_of", None]},
                                        None,
                                    ]
                                },
                                {"$eq": ["$$ancestor.duplicate_of", ""]},
                            ]
                        },
                    }
                }
            }
        },
        {
            "$set": {
                "_canonical_id": {
                    "$ifNull": [
                        {"$arrayElemAt": ["$_duplicate_roots._id", 0]},
                        {
                            "$ifNull": [
                                {
                                    "$arrayElemAt": [
                                        "$_civic_issue_root.complaint_object_id",
                                        0,
                                    ]
                                },
                                "$_id",
                            ]
                        },
                    ]
                }
            }
        },
        {
            "$group": {
                "_id": "$_canonical_id",
                "documents": {"$push": "$$ROOT"},
                "related_count": {"$sum": 1},
            }
        },
        {
            "$set": {
                "canonical": {
                    "$arrayElemAt": [
                        {
                            "$filter": {
                                "input": "$documents",
                                "as": "item",
                                "cond": {"$eq": ["$$item._id", "$_id"]},
                            }
                        },
                        0,
                    ]
                }
            }
        },
        {"$match": {"canonical": {"$ne": None}}},
        {
            "$lookup": {
                "from": "civic_issues",
                "localField": "canonical.civic_issue_id",
                "foreignField": "_id",
                "as": "_civic_issue",
            }
        },
        {
            "$set": {
                "_stored_report_count": {
                    "$ifNull": [
                        {"$arrayElemAt": ["$_civic_issue.report_count", 0]},
                        {
                            "$ifNull": [
                                "$canonical.civic_issue_report_count",
                                "$canonical.report_count",
                            ]
                        },
                    ]
                }
            }
        },
        {
            "$set": {
                "report_count": {
                    "$cond": [
                        {"$gt": ["$_stored_report_count", "$related_count"]},
                        "$_stored_report_count",
                        "$related_count",
                    ]
                }
            }
        },
        {
            "$replaceRoot": {
                "newRoot": {
                    "$mergeObjects": [
                        "$canonical",
                        {"report_count": "$report_count"},
                    ]
                }
            }
        },
    ]
    filters = {}
    if region_id:
        filters["region_id"] = region_id
    if category:
        filters["category"] = {"$regex": re.escape(category), "$options": "i"}
    if status_filter:
        filters["status"] = {"$regex": f"^{re.escape(status_filter)}$", "$options": "i"}
    if priority:
        filters["priority"] = {"$regex": f"^{re.escape(priority)}$", "$options": "i"}
    if search:
        escaped = re.escape(search)
        filters["$or"] = [
            {"description": {"$regex": escaped, "$options": "i"}},
            {"category": {"$regex": escaped, "$options": "i"}},
            {"issue_type": {"$regex": escaped, "$options": "i"}},
            {"location": {"$regex": escaped, "$options": "i"}},
            {"location.address": {"$regex": escaped, "$options": "i"}},
            {"region_name": {"$regex": escaped, "$options": "i"}},
        ]
    if filters:
        pipeline.append({"$match": filters})
    return pipeline


def _resolve_complaint_reference(reference):
    if isinstance(reference, ObjectId):
        return complaints_collection.find_one({"_id": reference})
    if not isinstance(reference, str) or not reference.strip():
        return None
    value = reference.strip()
    if ObjectId.is_valid(value):
        complaint = complaints_collection.find_one({"_id": ObjectId(value)})
        if complaint is not None:
            return complaint
    return complaints_collection.find_one(
        {"$or": [{"complaint_code": value}, {"complaint_id": value}]}
    )


def _canonical_complaint(document: dict) -> dict:
    current = document
    visited = {str(current["_id"])}
    resolved_duplicate = False
    while True:
        parent_ref = current.get("duplicate_of")
        if parent_ref is None or parent_ref == "":
            break
        parent = _resolve_complaint_reference(parent_ref)
        if parent is None:
            break
        parent_id = str(parent["_id"])
        if parent_id in visited:
            logger.error("Cycle found in complaint duplicate_of chain for %s.", document["_id"])
            break
        visited.add(parent_id)
        current = parent
        resolved_duplicate = True

    issue_id = current.get("civic_issue_id")
    if issue_id is not None and not resolved_duplicate:
        first_report = civic_issue_reports_collection.find_one(
            {"civic_issue_id": issue_id},
            sort=[("created_at", ASCENDING), ("_id", ASCENDING)],
        )
        if first_report is not None:
            original = complaints_collection.find_one(
                {"_id": first_report.get("complaint_object_id")}
            )
            if original is not None:
                current = original
    return current


@router.get("/regions")
def list_public_regions(
    citizen: dict = Depends(require_role("citizen")),
):
    try:
        regions = list(
            regions_collection.find(
                {"status": "active"},
                {"region_id": 1, "region_name": 1, "_id": 0},
            ).sort("region_name", ASCENDING)
        )
        return {
            "regions": [
                {
                    "region_id": region["region_id"],
                    "region_name": region["region_name"],
                }
                for region in regions
                if isinstance(region.get("region_id"), str)
                and isinstance(region.get("region_name"), str)
            ]
        }
    except PyMongoError as exc:
        logger.exception("Community region listing failed.")
        raise HTTPException(status_code=503, detail="Unable to load regions.") from exc


@router.get("/complaints")
def list_community_complaints(
    region_id: str | None = Query(default=None, max_length=50),
    category: str | None = Query(default=None, max_length=100),
    status_filter: str | None = Query(default=None, alias="status", max_length=30),
    priority: str | None = Query(default=None, max_length=20),
    search: str | None = Query(default=None, max_length=300),
    page: int = Query(default=1, ge=1),
    limit: int = Query(default=12, ge=1, le=50),
    citizen: dict = Depends(require_role("citizen")),
):
    try:
        ensure_community_indexes()
        normalized_status = _normalize_status_filter(status_filter)
        normalized_priority = _normalize_priority_filter(priority)
        pipeline = _community_pipeline(
            region_id=region_id,
            category=category,
            status_filter=normalized_status,
            priority=normalized_priority,
            search=search,
        )
        total_rows = list(
            complaints_collection.aggregate([*pipeline, {"$count": "total"}])
        )
        total = int(total_rows[0]["total"]) if total_rows else 0
        documents = list(
            complaints_collection.aggregate([
                *pipeline,
                {"$sort": {"created_at": DESCENDING, "_id": ASCENDING}},
                {"$skip": (page - 1) * limit},
                {"$limit": limit},
            ])
        )

        region_ids = {doc.get("region_id") for doc in documents if doc.get("region_id")}
        region_names = {
            region["region_id"]: region["region_name"]
            for region in regions_collection.find(
                {"region_id": {"$in": list(region_ids)}},
                {"region_id": 1, "region_name": 1, "_id": 0},
            )
        }

        citizen_id = str(citizen["_id"])
        complaint_ids = [str(document["_id"]) for document in documents]
        vote_counts = {
            vote["_id"]: {
                "support_count": int(vote["support_count"]),
                "has_voted": bool(vote["has_voted"]),
            }
            for vote in complaint_votes_collection.aggregate([
                {"$match": {"complaint_id": {"$in": complaint_ids}}},
                {
                    "$group": {
                        "_id": "$complaint_id",
                        "support_count": {"$sum": 1},
                        "has_voted": {
                            "$max": {
                                "$cond": [
                                    {"$eq": ["$citizen_id", citizen_id]},
                                    1,
                                    0,
                                ]
                            }
                        },
                    }
                },
            ])
        }
        public_items = [
            _public_complaint(
                document,
                region_names,
                vote_counts.get(str(document["_id"]), {}).get("support_count", 0),
                vote_counts.get(str(document["_id"]), {}).get("has_voted", False),
            )
            for document in documents
        ]

        return {
            "items": public_items,
            "page": page,
            "limit": limit,
            "total": total,
            "total_pages": (total + limit - 1) // limit,
        }
    except PyMongoError as exc:
        logger.exception("Community complaint listing failed.")
        raise HTTPException(status_code=503, detail="Unable to load community complaints.") from exc


@router.get("/complaints/{complaint_id}")
def get_community_complaint(
    complaint_id: str,
    citizen: dict = Depends(require_role("citizen")),
):
    try:
        ensure_community_indexes()
        object_id = _complaint_object_id(complaint_id)
        document = complaints_collection.find_one({"_id": object_id})
        if document is None:
            raise HTTPException(status_code=404, detail="Public complaint not found.")
        document = _canonical_complaint(document)
        if not re.match(
            _public_complaint_filter()["status"]["$regex"],
            str(document.get("status", "")),
            re.IGNORECASE,
        ):
            raise HTTPException(status_code=404, detail="Public complaint not found.")
        region = None
        if document.get("region_id"):
            region = regions_collection.find_one(
                {"region_id": document["region_id"]},
                {"region_id": 1, "region_name": 1, "_id": 0},
            )
        region_names = {
            region["region_id"]: region["region_name"]
        } if region else {}
        civic_issue_id = document.get("civic_issue_id")
        if civic_issue_id is not None:
            try:
                issue = civic_issues_collection.find_one(
                    {"_id": ObjectId(str(civic_issue_id))},
                    {"report_count": 1},
                )
                if issue:
                    document["report_count"] = int(issue.get("report_count") or 1)
            except (InvalidId, TypeError):
                pass
        vote = complaint_votes_collection.find_one(
            {
                "complaint_id": str(document["_id"]),
                "citizen_id": str(citizen["_id"]),
            },
            {"_id": 1},
        )
        support_count = complaint_votes_collection.count_documents(
            {"complaint_id": str(document["_id"])}
        )
        return _public_complaint(
            document,
            region_names,
            support_count,
            vote is not None,
        )
    except PyMongoError as exc:
        logger.exception("Community complaint detail lookup failed.")
        raise HTTPException(status_code=503, detail="Unable to load complaint.") from exc


@router.get("/complaints/{complaint_id}/image")
def get_public_complaint_image(
    complaint_id: str,
    citizen: dict = Depends(require_role("citizen")),
):
    object_id = _complaint_object_id(complaint_id)
    try:
        document = complaints_collection.find_one(
            {"$and": [{"_id": object_id}, _public_complaint_filter()]},
            {
                "photo": 1,
                "photo_content_type": 1,
                "image_id": 1,
                "original_image_id": 1,
            },
        )
    except PyMongoError as exc:
        logger.exception("Community complaint image lookup failed.")
        raise HTTPException(status_code=503, detail="Unable to load complaint image.") from exc
    if document is None:
        raise HTTPException(status_code=404, detail="Public complaint image not found.")

    if document.get("photo") is not None:
        content_type = document.get("photo_content_type") or "image/jpeg"
        if content_type not in {"image/jpeg", "image/png", "image/webp", "image/gif"}:
            content_type = "application/octet-stream"
        photo = document["photo"]
        content = bytes(photo) if not isinstance(photo, bytes) else photo
        return Response(
            content=content,
            media_type=content_type,
            headers={
                "Cache-Control": "private, no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )

    image_id = document.get("original_image_id") or document.get("image_id")
    if image_id is not None:
        try:
            stored = retrieve_complaint_image(ObjectId(str(image_id)))
            return Response(
                content=stored["content"],
                media_type=stored["content_type"],
                headers={
                    "Cache-Control": "private, no-store",
                    "X-Content-Type-Options": "nosniff",
                },
            )
        except (InvalidId, TypeError, NoFile) as exc:
            raise HTTPException(status_code=404, detail="Public complaint image not found.") from exc
        except PyMongoError as exc:
            logger.exception("Community complaint GridFS image lookup failed.")
            raise HTTPException(status_code=503, detail="Unable to load complaint image.") from exc
    raise HTTPException(status_code=404, detail="Public complaint image not found.")


@router.post("/complaints/{complaint_id}/vote", status_code=201)
def support_community_complaint(
    complaint_id: str,
    citizen: dict = Depends(require_role("citizen")),
):
    object_id = _complaint_object_id(complaint_id)
    citizen_id = str(citizen["_id"])
    try:
        ensure_community_indexes()
        document = complaints_collection.find_one({"_id": object_id})
        if document is None:
            raise HTTPException(status_code=404, detail="Complaint not found or not eligible for support.")
        document = _canonical_complaint(document)
        if not re.match(
            _public_complaint_filter()["status"]["$regex"],
            str(document.get("status", "")),
            re.IGNORECASE,
        ):
            raise HTTPException(status_code=404, detail="Complaint not found or not eligible for support.")
        if str(document.get("citizen_id")) == citizen_id:
            raise HTTPException(status_code=409, detail="You cannot support your own complaint.")
        canonical_id = document["_id"]
        try:
            with database.client.start_session() as session:
                with session.start_transaction():
                    complaint_votes_collection.insert_one(
                        {
                            "complaint_id": str(canonical_id),
                            "citizen_id": citizen_id,
                            "created_at": datetime.now(timezone.utc),
                        },
                        session=session,
                    )
                    complaints_collection.update_one(
                        {"_id": canonical_id},
                        {"$inc": {"support_count": 1}},
                        session=session,
                    )
        except DuplicateKeyError:
            raise HTTPException(status_code=409, detail="You have already supported this complaint.")
        public_id = (
            document.get("complaint_code")
            or document.get("complaint_id")
            or str(canonical_id)
        )
        return {
            "complaint_id": str(public_id),
            "support_count": complaint_votes_collection.count_documents(
                {"complaint_id": str(canonical_id)}
            ),
            "has_voted": True,
        }
    except HTTPException:
        raise
    except PyMongoError as exc:
        logger.exception("Community complaint support failed.")
        raise HTTPException(status_code=503, detail="Unable to update support.") from exc


@router.delete("/complaints/{complaint_id}/vote")
def withdraw_support(
    complaint_id: str,
    citizen: dict = Depends(require_role("citizen")),
):
    object_id = _complaint_object_id(complaint_id)
    citizen_id = str(citizen["_id"])
    try:
        ensure_community_indexes()
        document = complaints_collection.find_one({"_id": object_id})
        if document is None:
            raise HTTPException(status_code=404, detail="Complaint not found.")
        document = _canonical_complaint(document)
        canonical_id = document["_id"]
        with database.client.start_session() as session:
            with session.start_transaction():
                deleted = complaint_votes_collection.delete_one(
                    {
                        "complaint_id": str(canonical_id),
                        "citizen_id": citizen_id,
                    },
                    session=session,
                )
                if deleted.deleted_count == 0:
                    raise HTTPException(
                        status_code=404,
                        detail="You have not supported this complaint.",
                    )
                complaints_collection.update_one(
                    {"_id": canonical_id, "support_count": {"$gt": 0}},
                    {"$inc": {"support_count": -1}},
                    session=session,
                )
        public_id = (
            document.get("complaint_code")
            or document.get("complaint_id")
            or str(canonical_id)
        )
        return {
            "complaint_id": str(public_id),
            "support_count": complaint_votes_collection.count_documents(
                {"complaint_id": str(canonical_id)}
            ),
            "has_voted": False,
        }
    except HTTPException:
        raise
    except PyMongoError as exc:
        logger.exception("Community complaint support withdrawal failed.")
        raise HTTPException(status_code=503, detail="Unable to withdraw support.") from exc


@router.get("/complaints/{complaint_id}/vote-status")
def get_support_status(
    complaint_id: str,
    citizen: dict = Depends(require_role("citizen")),
):
    object_id = _complaint_object_id(complaint_id)
    citizen_id = str(citizen["_id"])
    try:
        ensure_community_indexes()
        document = complaints_collection.find_one({"_id": object_id})
        if document is None:
            raise HTTPException(status_code=404, detail="Complaint not found.")
        document = _canonical_complaint(document)
        if not re.match(
            _public_complaint_filter()["status"]["$regex"],
            str(document.get("status", "")),
            re.IGNORECASE,
        ):
            raise HTTPException(status_code=404, detail="Complaint not found.")
        vote = complaint_votes_collection.find_one(
            {"complaint_id": str(document["_id"]), "citizen_id": citizen_id},
            {"_id": 1},
        )
        return {
            "complaint_id": str(document.get("complaint_code") or document["_id"]),
            "support_count": complaint_votes_collection.count_documents(
                {"complaint_id": str(document["_id"])}
            ),
            "has_voted": vote is not None,
        }
    except HTTPException:
        raise
    except PyMongoError as exc:
        logger.exception("Community complaint vote status lookup failed.")
        raise HTTPException(status_code=503, detail="Unable to load vote status.") from exc
