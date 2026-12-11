import argparse
import math
import time
from collections import Counter

from app.services.complaint_assignment_service import complaint_coordinates
from app.services.priority_service import evaluate_complaint_priority


PRIORITY_FIELDS = (
    "severity",
    "severity_source",
    "is_emergency",
    "road_type",
    "road_importance",
    "road_importance_score",
    "road_distance_m",
    "road_classification_status",
    "priority",
    "priority_score",
    "priority_basis",
)


def _coordinates(complaint):
    latitude, longitude = complaint_coordinates(complaint)
    if latitude is None or longitude is None:
        return None, None
    try:
        latitude = float(latitude)
        longitude = float(longitude)
    except (TypeError, ValueError):
        return None, None
    if (
        not math.isfinite(latitude)
        or not math.isfinite(longitude)
        or not -90 <= latitude <= 90
        or not -180 <= longitude <= 180
    ):
        return None, None
    return latitude, longitude


def _category_and_detected_issue(complaint):
    analysis = complaint.get("ai_analysis")
    if not isinstance(analysis, dict):
        analysis = {}
    category = (
        complaint.get("category")
        or complaint.get("issue_type")
        or complaint.get("issueType")
        or analysis.get("category")
    )
    detected_issue = (
        complaint.get("detected_issue")
        or analysis.get("detected_issue")
        or ""
    )
    return category, detected_issue


def _migration_fields(complaint, *, lookup_roads=True):
    category, detected_issue = _category_and_detected_issue(complaint)
    latitude, longitude = _coordinates(complaint)
    return evaluate_complaint_priority(
        category=category,
        description=complaint.get("description") or "",
        detected_issue=detected_issue,
        latitude=latitude,
        longitude=longitude,
        severity_override=complaint.get("severity"),
        road_type_fallback=complaint.get("road_type"),
        road_distance_fallback=complaint.get("road_distance_m"),
        lookup_roads=lookup_roads,
    )


def migrate_complaint_priorities(
    complaints_collection,
    *,
    apply=False,
    request_delay_seconds=1.0,
    lookup_roads=True,
):
    projection = {
        "_id": 1,
        "category": 1,
        "issue_type": 1,
        "issueType": 1,
        "description": 1,
        "detected_issue": 1,
        "ai_analysis": 1,
        "severity": 1,
        "road_type": 1,
        "road_distance_m": 1,
        "location": 1,
        "latitude": 1,
        "longitude": 1,
        "lat": 1,
        "lng": 1,
    }
    summary = {
        "processed_count": 0,
        "matched_count": 0,
        "modified_count": 0,
        "conflict_count": 0,
        "dry_run": not apply,
        "priorities": Counter(),
        "road_statuses": Counter(),
    }
    seen_coordinates = set()

    for complaint in complaints_collection.find({}, projection):
        latitude, longitude = _coordinates(complaint)
        if lookup_roads and latitude is not None:
            coordinate_key = (round(latitude, 5), round(longitude, 5))
            if coordinate_key not in seen_coordinates:
                if seen_coordinates and request_delay_seconds:
                    time.sleep(request_delay_seconds)
                seen_coordinates.add(coordinate_key)

        calculated = _migration_fields(
            complaint,
            lookup_roads=lookup_roads,
        )
        updates = {
            field: calculated[field]
            for field in PRIORITY_FIELDS
        }
        summary["processed_count"] += 1
        summary["priorities"][calculated["priority"]] += 1
        summary["road_statuses"][
            calculated["road_classification_status"]
        ] += 1

        if apply:
            result = complaints_collection.update_one(
                {"_id": complaint["_id"]},
                {"$set": updates},
            )
            summary["matched_count"] += result.matched_count
            summary["modified_count"] += result.modified_count
            if result.matched_count != 1:
                summary["conflict_count"] += 1

    return summary


def main():
    parser = argparse.ArgumentParser(
        description=(
            "Recalculate stored complaint severity and priority using OSM roads."
        )
    )
    parser.add_argument(
        "--apply",
        action="store_true",
        help="Write calculated priority fields to existing complaints.",
    )
    parser.add_argument(
        "--request-delay-seconds",
        type=float,
        default=1.0,
        help="Minimum delay between unique-coordinate OSM lookups.",
    )
    parser.add_argument(
        "--skip-osm",
        action="store_true",
        help="Skip OSM requests and use stored road classifications or fallback.",
    )
    args = parser.parse_args()
    if args.request_delay_seconds < 0:
        parser.error("--request-delay-seconds must not be negative.")

    from app.db.mongodb import database

    summary = migrate_complaint_priorities(
        database["complaints"],
        apply=args.apply,
        request_delay_seconds=args.request_delay_seconds,
        lookup_roads=not args.skip_osm,
    )
    mode = "applied" if args.apply else "dry run"
    print(
        f"Complaint priority migration {mode}: "
        f"{summary['processed_count']} processed, "
        f"{summary['matched_count']} matched, "
        f"{summary['modified_count']} modified, "
        f"{summary['conflict_count']} conflicts."
    )
    print("Priorities: {}".format(dict(summary["priorities"])))
    print("Road classification: {}".format(dict(summary["road_statuses"])))


if __name__ == "__main__":
    main()
