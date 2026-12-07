import argparse
import re

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError


COUNTER_ID = "complaint_code"
COMPLAINT_CODE_PATTERN = re.compile(r"^CI(\d{6,})$")


def _next_complaint_code(counters_collection) -> tuple[str, int]:
    query = {"_id": COUNTER_ID}
    update = {"$inc": {"sequence": 1}}

    try:
        counter = counters_collection.find_one_and_update(
            query,
            update,
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        counter = counters_collection.find_one_and_update(
            query,
            update,
            return_document=ReturnDocument.AFTER,
        )

    if counter is None:
        raise RuntimeError("Unable to allocate a complaint code.")

    sequence = counter["sequence"]
    return f"CI{sequence:06d}", sequence


def backfill_missing_complaint_codes(
    complaints_collection,
    counters_collection,
) -> dict[str, int]:
    highest_existing_sequence = 0
    observed_codes = set()

    for complaint in complaints_collection.find(
        {"complaint_code": {"$exists": True}},
        {"complaint_code": 1},
    ):
        code = complaint.get("complaint_code")
        if not isinstance(code, str):
            continue

        if code in observed_codes:
            raise ValueError(f"Duplicate complaint_code found: {code}")
        observed_codes.add(code)

        match = COMPLAINT_CODE_PATTERN.fullmatch(code)
        if match:
            highest_existing_sequence = max(
                highest_existing_sequence,
                int(match.group(1)),
            )

    counter_query = {"_id": COUNTER_ID}
    existing_counter = counters_collection.find_one(
        counter_query,
        {"sequence": 1},
    )
    counter_sequence = 0 if existing_counter is None else existing_counter.get("sequence")
    if (
        not isinstance(counter_sequence, int)
        or isinstance(counter_sequence, bool)
        or counter_sequence < 0
    ):
        raise ValueError("The complaint-code counter sequence must be a non-negative integer.")

    counter_floor = max(highest_existing_sequence, counter_sequence)
    try:
        counter = counters_collection.find_one_and_update(
            counter_query,
            {"$max": {"sequence": counter_floor}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        counter = counters_collection.find_one_and_update(
            counter_query,
            {"$max": {"sequence": counter_floor}},
            return_document=ReturnDocument.AFTER,
        )

    if counter is None:
        raise RuntimeError("Unable to initialize the complaint-code counter.")

    assigned_count = 0
    last_sequence = counter["sequence"]
    for complaint in complaints_collection.find(
        {"complaint_code": {"$exists": False}},
        {"_id": 1},
    ):
        code, last_sequence = _next_complaint_code(counters_collection)
        result = complaints_collection.update_one(
            {
                "_id": complaint["_id"],
                "complaint_code": {"$exists": False},
            },
            {"$set": {"complaint_code": code}},
        )
        assigned_count += result.modified_count

    return {
        "assigned_count": assigned_count,
        "counter_sequence": last_sequence,
    }


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Backfill public codes on legacy complaint documents."
    )
    parser.add_argument(
        "--confirm-no-concurrent-submissions",
        action="store_true",
        help="Confirm complaint submissions are paused during counter initialization.",
    )
    args = parser.parse_args()
    if not args.confirm_no_concurrent_submissions:
        parser.error(
            "pause complaint submissions and pass "
            "--confirm-no-concurrent-submissions"
        )

    from app.db.mongodb import database

    result = backfill_missing_complaint_codes(
        database["complaints"],
        database["counters"],
    )
    print(
        "Complaint-code backfill complete: "
        f"{result['assigned_count']} assigned; "
        f"counter at {result['counter_sequence']}."
    )


if __name__ == "__main__":
    main()
