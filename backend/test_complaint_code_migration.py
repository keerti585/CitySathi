import unittest
from types import SimpleNamespace
from unittest.mock import Mock, call

from bson import ObjectId
from pymongo import ReturnDocument

from app.services.complaint_code_migration import (
    backfill_missing_complaint_codes,
)


class ComplaintCodeMigrationTests(unittest.TestCase):
    def setUp(self):
        self.complaints = Mock()
        self.counters = Mock()
        self.counters.find_one.return_value = {"sequence": 3}

    def test_backfill_starts_above_existing_codes_and_preserves_ids(self):
        first_id = ObjectId()
        second_id = ObjectId()
        self.complaints.find.side_effect = [
            [{"complaint_code": "CI000009"}],
            [{"_id": first_id}, {"_id": second_id}],
        ]
        self.counters.find_one_and_update.side_effect = [
            {"sequence": 9},
            {"sequence": 10},
            {"sequence": 11},
        ]
        self.complaints.update_one.side_effect = [
            SimpleNamespace(modified_count=1),
            SimpleNamespace(modified_count=1),
        ]

        result = backfill_missing_complaint_codes(
            self.complaints,
            self.counters,
        )

        self.assertEqual(
            result,
            {"assigned_count": 2, "counter_sequence": 11},
        )
        self.assertEqual(
            self.counters.find_one_and_update.call_args_list,
            [
                call(
                    {"_id": "complaint_code"},
                    {"$max": {"sequence": 9}},
                    upsert=True,
                    return_document=ReturnDocument.AFTER,
                ),
                call(
                    {"_id": "complaint_code"},
                    {"$inc": {"sequence": 1}},
                    upsert=True,
                    return_document=ReturnDocument.AFTER,
                ),
                call(
                    {"_id": "complaint_code"},
                    {"$inc": {"sequence": 1}},
                    upsert=True,
                    return_document=ReturnDocument.AFTER,
                ),
            ],
        )
        self.assertEqual(
            self.complaints.update_one.call_args_list,
            [
                call(
                    {
                        "_id": first_id,
                        "complaint_code": {"$exists": False},
                    },
                    {"$set": {"complaint_code": "CI000010"}},
                ),
                call(
                    {
                        "_id": second_id,
                        "complaint_code": {"$exists": False},
                    },
                    {"$set": {"complaint_code": "CI000011"}},
                ),
            ],
        )

    def test_counter_ahead_of_existing_codes_is_never_lowered(self):
        complaint_id = ObjectId()
        self.complaints.find.side_effect = [
            [{"complaint_code": "CI000009"}],
            [{"_id": complaint_id}],
        ]
        self.counters.find_one.return_value = {"sequence": 20}
        self.counters.find_one_and_update.side_effect = [
            {"sequence": 20},
            {"sequence": 21},
        ]
        self.complaints.update_one.return_value = SimpleNamespace(
            modified_count=1,
        )

        result = backfill_missing_complaint_codes(
            self.complaints,
            self.counters,
        )

        self.assertEqual(
            self.counters.find_one_and_update.call_args_list[0].args[1],
            {"$max": {"sequence": 20}},
        )
        self.assertEqual(result["counter_sequence"], 21)
        self.assertEqual(
            self.complaints.update_one.call_args.args[1],
            {"$set": {"complaint_code": "CI000021"}},
        )

    def test_duplicate_existing_codes_abort_before_counter_or_complaint_updates(self):
        self.complaints.find.return_value = [
            {"complaint_code": "CI000009"},
            {"complaint_code": "CI000009"},
        ]

        with self.assertRaisesRegex(ValueError, "Duplicate complaint_code"):
            backfill_missing_complaint_codes(
                self.complaints,
                self.counters,
            )

        self.counters.find_one.assert_not_called()
        self.counters.find_one_and_update.assert_not_called()
        self.complaints.update_one.assert_not_called()

    def test_already_migrated_complaints_are_unchanged_on_rerun(self):
        self.complaints.find.side_effect = [
            [{"complaint_code": "CI000009"}],
            [],
        ]
        self.counters.find_one_and_update.return_value = {"sequence": 9}

        result = backfill_missing_complaint_codes(
            self.complaints,
            self.counters,
        )

        self.assertEqual(
            result,
            {"assigned_count": 0, "counter_sequence": 9},
        )
        self.assertEqual(self.counters.find_one_and_update.call_count, 1)
        self.complaints.update_one.assert_not_called()

    def test_conditional_update_does_not_replace_code_set_concurrently(self):
        complaint_id = ObjectId()
        self.complaints.find.side_effect = [
            [],
            [{"_id": complaint_id}],
        ]
        self.counters.find_one_and_update.side_effect = [
            {"sequence": 0},
            {"sequence": 1},
        ]
        self.complaints.update_one.return_value = SimpleNamespace(
            modified_count=0,
        )

        result = backfill_missing_complaint_codes(
            self.complaints,
            self.counters,
        )

        self.assertEqual(result["assigned_count"], 0)
        self.complaints.update_one.assert_called_once_with(
            {
                "_id": complaint_id,
                "complaint_code": {"$exists": False},
            },
            {"$set": {"complaint_code": "CI000001"}},
        )


if __name__ == "__main__":
    unittest.main()
