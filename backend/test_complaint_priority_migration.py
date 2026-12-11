import unittest
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId

from app.services.complaint_priority_migration import (
    PRIORITY_FIELDS,
    migrate_complaint_priorities,
)


class FakeCollection:
    def __init__(self, documents):
        self.documents = deepcopy(documents)
        self.updates = []

    def find(self, _query, _projection):
        return deepcopy(self.documents)

    def update_one(self, query, update):
        self.updates.append((query, deepcopy(update)))
        document = next(
            item for item in self.documents if item["_id"] == query["_id"]
        )
        document.update(deepcopy(update["$set"]))
        return SimpleNamespace(matched_count=1, modified_count=1)


class ComplaintPriorityMigrationTests(unittest.TestCase):
    def complaint(self):
        return {
            "_id": ObjectId(),
            "category": "Pothole",
            "description": "Small pothole in a local street",
            "citizen_id": "citizen-record",
            "status": "In Progress",
            "status_history": [{"status": "In Progress"}],
            "assigned_officer_id": "OFF1001",
        }

    @patch("app.services.complaint_priority_migration.time.sleep")
    def test_dry_run_does_not_write_to_complaints(self, _sleep):
        collection = FakeCollection([self.complaint()])
        result = migrate_complaint_priorities(
            collection,
            request_delay_seconds=0,
        )
        self.assertTrue(result["dry_run"])
        self.assertEqual(result["processed_count"], 1)
        self.assertEqual(collection.updates, [])

    @patch("app.services.complaint_priority_migration.time.sleep")
    def test_apply_only_updates_priority_metadata(self, _sleep):
        complaint = self.complaint()
        collection = FakeCollection([complaint])
        result = migrate_complaint_priorities(
            collection,
            apply=True,
            request_delay_seconds=0,
        )
        updated = collection.documents[0]
        self.assertEqual(result["matched_count"], 1)
        self.assertEqual(result["modified_count"], 1)
        self.assertEqual(updated["status"], complaint["status"])
        self.assertEqual(updated["status_history"], complaint["status_history"])
        self.assertEqual(updated["citizen_id"], complaint["citizen_id"])
        self.assertEqual(updated["assigned_officer_id"], complaint["assigned_officer_id"])
        self.assertEqual(updated["priority"], "Low")
        self.assertEqual(updated["road_classification_status"], "missing_coordinates")
        self.assertEqual(
            set(collection.updates[0][1]["$set"]),
            set(PRIORITY_FIELDS),
        )

    @patch("app.services.complaint_priority_migration.time.sleep")
    def test_existing_severity_and_road_classification_are_reused(self, _sleep):
        complaint = self.complaint()
        complaint.update(
            severity="High",
            road_type="primary",
            road_distance_m=8.5,
        )
        collection = FakeCollection([complaint])
        result = migrate_complaint_priorities(
            collection,
            apply=True,
            request_delay_seconds=0,
        )
        updated = collection.documents[0]
        self.assertEqual(updated["severity"], "High")
        self.assertEqual(updated["road_type"], "primary")
        self.assertEqual(updated["road_classification_status"], "stored_classification")
        self.assertEqual(updated["priority"], "High")
        self.assertEqual(result["priorities"]["High"], 1)

    @patch("app.services.complaint_priority_migration.time.sleep")
    def test_skip_osm_uses_fallback_without_looking_up_roads(self, _sleep):
        complaint = self.complaint()
        complaint["location"] = {"latitude": 16.0, "longitude": 75.0}
        collection = FakeCollection([complaint])
        with patch(
            "app.services.priority_service.find_nearest_road"
        ) as find_nearest_road:
            result = migrate_complaint_priorities(
                collection,
                apply=True,
                request_delay_seconds=1,
                lookup_roads=False,
            )
        find_nearest_road.assert_not_called()
        self.assertEqual(result["road_statuses"]["unavailable"], 1)
        self.assertIsNone(collection.documents[0]["road_type"])
        self.assertEqual(collection.documents[0]["priority"], "Low")

    @patch("app.services.complaint_priority_migration.time.sleep")
    def test_string_coordinates_are_coerced_and_lookups_are_deduplicated(self, _sleep):
        first = self.complaint()
        first["location"] = {"latitude": "16.0", "longitude": "75.0"}
        second = self.complaint()
        second["location"] = {"latitude": "16.000001", "longitude": "75.000001"}
        collection = FakeCollection([first, second])
        with patch(
            "app.services.complaint_priority_migration.evaluate_complaint_priority",
            return_value={
                "severity": "Medium",
                "severity_source": "category_description_inference",
                "is_emergency": False,
                "road_type": "residential",
                "road_importance": "Medium",
                "road_importance_score": 2,
                "road_distance_m": 2.0,
                "road_classification_status": "detected",
                "priority": "Medium",
                "priority_score": 4,
                "priority_basis": "road_plus_severity",
            },
        ) as evaluate:
            result = migrate_complaint_priorities(
                collection,
                request_delay_seconds=0,
            )
        self.assertEqual(result["processed_count"], 2)
        self.assertEqual(evaluate.call_count, 2)
        for call in evaluate.call_args_list:
            self.assertAlmostEqual(call.kwargs["latitude"], 16.0, places=5)
            self.assertAlmostEqual(call.kwargs["longitude"], 75.0, places=5)


if __name__ == "__main__":
    unittest.main()
