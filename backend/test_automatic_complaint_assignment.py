import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch

from bson import ObjectId
from pymongo.errors import OperationFailure

from app.services import complaint_service


class FakeCursor:
    def __init__(self, documents):
        self.documents = documents

    def sort(self, field, direction):
        self.documents.sort(
            key=lambda document: document.get(field),
            reverse=direction < 0,
        )
        return self

    def __iter__(self):
        return iter(self.documents)


class FakeCollection:
    def __init__(self, transaction_lock):
        self.documents = []
        self.lock = transaction_lock

    @classmethod
    def _matches(cls, document, query):
        for key, expected in query.items():
            if key == "$and":
                if not all(cls._matches(document, item) for item in expected):
                    return False
                continue
            if key == "$or":
                if not any(cls._matches(document, item) for item in expected):
                    return False
                continue

            actual = document.get(key)
            if isinstance(expected, dict):
                for operator, value in expected.items():
                    if operator == "$ne" and actual == value:
                        return False
                    if operator == "$nin" and actual in value:
                        return False
                    if (
                        operator == "$not"
                        and actual is not None
                        and value.search(str(actual))
                    ):
                        return False
                    if operator == "$gte" and (
                        actual is None or actual < value
                    ):
                        return False
                    if operator == "$lte" and (
                        actual is None or actual > value
                    ):
                        return False
                    if operator == "$exists" and (key in document) != value:
                        return False
            elif isinstance(actual, list):
                if expected not in actual:
                    return False
            elif actual != expected:
                return False
        return True

    @staticmethod
    def _project(document, projection):
        if not projection:
            return deepcopy(document)
        included = [key for key, value in projection.items() if value]
        if included:
            result = {key: deepcopy(document[key]) for key in included if key in document}
            if projection.get("_id", 1) and "_id" in document:
                result["_id"] = deepcopy(document["_id"])
            return result
        return {
            key: deepcopy(value)
            for key, value in document.items()
            if projection.get(key, 1)
        }

    def find_one(self, query, projection=None, **kwargs):
        with self.lock:
            for document in self.documents:
                if self._matches(document, query):
                    return self._project(document, projection)
        return None

    def find(self, query, projection=None, **kwargs):
        with self.lock:
            records = [
                self._project(document, projection)
                for document in self.documents
                if self._matches(document, query)
            ]
        return FakeCursor(records)

    def insert_one(self, document, **kwargs):
        with self.lock:
            stored = deepcopy(document)
            stored["_id"] = ObjectId()
            self.documents.append(stored)
        return SimpleNamespace(inserted_id=stored["_id"])

    def update_one(self, query, update, upsert=False, **kwargs):
        with self.lock:
            for document in self.documents:
                if not self._matches(document, query):
                    continue
                for key, value in update.get("$inc", {}).items():
                    document[key] = document.get(key, 0) + value
                document.update(deepcopy(update.get("$set", {})))
                for key, value in update.get("$setOnInsert", {}).items():
                    document.setdefault(key, deepcopy(value))
                for key, value in update.get("$push", {}).items():
                    document.setdefault(key, []).append(deepcopy(value))
                return SimpleNamespace(matched_count=1, modified_count=1)

            if upsert:
                created = {
                    key: value
                    for key, value in query.items()
                    if not key.startswith("$") and not isinstance(value, dict)
                }
                for key, value in update.get("$setOnInsert", {}).items():
                    created[key] = deepcopy(value)
                for key, value in update.get("$inc", {}).items():
                    created[key] = created.get(key, 0) + value
                created.update(deepcopy(update.get("$set", {})))
                created["_id"] = ObjectId()
                self.documents.append(created)
                return SimpleNamespace(matched_count=0, modified_count=0)

        return SimpleNamespace(matched_count=0, modified_count=0)

    def count_documents(self, query, **kwargs):
        with self.lock:
            return sum(self._matches(document, query) for document in self.documents)


class FakeSession:
    def __init__(self, transaction_lock):
        self.transaction_lock = transaction_lock

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False

    def with_transaction(self, callback):
        with self.transaction_lock:
            return callback(self)


class AutomaticComplaintAssignmentTests(unittest.TestCase):
    def setUp(self):
        self.transaction_lock = threading.RLock()
        self.original_collections = {
            name: getattr(complaint_service, name)
            for name in (
                "complaints_collection",
                "departments_collection",
                "officers_collection",
                "regions_collection",
                "counters_collection",
            )
        }
        self.complaints = FakeCollection(self.transaction_lock)
        self.departments = FakeCollection(self.transaction_lock)
        self.officers = FakeCollection(self.transaction_lock)
        self.regions = FakeCollection(self.transaction_lock)
        self.counters = FakeCollection(self.transaction_lock)
        self.complaints.database = SimpleNamespace(
            client=SimpleNamespace(
                start_session=lambda: FakeSession(self.transaction_lock)
            )
        )
        complaint_service.complaints_collection = self.complaints
        complaint_service.departments_collection = self.departments
        complaint_service.officers_collection = self.officers
        complaint_service.regions_collection = self.regions
        complaint_service.counters_collection = self.counters
        self.counters.documents.extend(
            {
                "_id": f"complaint_duplicate_lock:{category}",
                "sequence": 0,
            }
            for category in complaint_service.SUPPORTED_AI_CATEGORIES
        )
        self.indexes_patch = patch.object(
            complaint_service,
            "ensure_complaint_indexes",
        )
        self.indexes_patch.start()
        self.addCleanup(self.indexes_patch.stop)
        self.addCleanup(self._restore_collections)

        self.departments.documents.append(
            {
                "_id": ObjectId(),
                "department_id": "DEP1001",
                "department_name": "Roads",
                "status": "active",
                "ai_categories": ["pothole"],
            }
        )
        self.regions.documents.append(
            {
                "_id": ObjectId(),
                "region_id": "REG1001",
                "region_name": "North Region",
                "location_names": ["Vidyagiri"],
                "status": "active",
            }
        )
        self.officers.documents.append(
            {
                "_id": ObjectId(),
                "officer_id": "OFF1001",
                "name": "Officer One",
                "email": "officer@example.test",
                "department_id": "DEP1001",
                "region_id": "REG1001",
                "status": "active",
                "is_active": True,
                "password_set_at": datetime.now(timezone.utc),
            }
        )

    def _restore_collections(self):
        for name, collection in self.original_collections.items():
            setattr(complaint_service, name, collection)

    def submit(self, citizen_id, **overrides):
        values = {
            "citizen_id": citizen_id,
            "citizen_name": "Citizen",
            "citizen_email": f"{citizen_id}@example.test",
            "category": "Pothole",
            "location": "Vidyagiri, Bagalkot",
            "description": "A damaged road surface",
            "latitude": 16.1778,
            "longitude": 75.6961,
            "gps_accuracy": 8,
            "location_source": "gps",
            "image_data": None,
            "ai_category": "pothole",
            "detected_issue": "potholes",
            "confidence": 0.9,
            "verified_location": "Vidyagiri, Bagalkot",
            "location_verification_reason": None,
        }
        values.update(overrides)
        if "verified_location" not in overrides:
            values["verified_location"] = values["location"]
        return complaint_service.create_complaint(**values)

    def test_primary_is_assigned_using_category_region_and_eligible_officer(self):
        result = self.submit("citizen-1")

        self.assertFalse(result["is_duplicate"])
        self.assertEqual(result["report_count"], 1)
        self.assertEqual(result["region_id"], "REG1001")
        self.assertEqual(result["department_id"], "DEP1001")
        self.assertEqual(result["assigned_officer_id"], "OFF1001")
        self.assertEqual(result["assignment_source"], "automatic")
        self.assertEqual(len(result["assignment_history"]), 1)

    def test_nearby_report_is_separate_citizen_record_and_increments_root(self):
        primary = self.submit("citizen-1")
        duplicate = self.submit("citizen-2", latitude=16.1779)

        stored_primary = self.complaints.find_one(
            {"complaint_id": primary["complaint_id"]}
        )
        stored_duplicate = self.complaints.find_one(
            {"complaint_id": duplicate["complaint_id"]}
        )
        self.assertTrue(duplicate["is_duplicate"])
        self.assertEqual(duplicate["duplicate_of"], primary["complaint_id"])
        self.assertEqual(stored_duplicate["citizen_id"], "citizen-2")
        self.assertIsNone(stored_duplicate["assigned_officer_id"])
        self.assertEqual(stored_primary["report_count"], 2)

    def test_normalized_matching_descriptions_aggregate(self):
        primary = self.submit("citizen-1")
        duplicate = self.submit(
            "citizen-2",
            description="a DAMAGED road surface!",
        )

        self.assertTrue(duplicate["is_duplicate"])
        self.assertEqual(duplicate["duplicate_of"], primary["complaint_id"])
        self.assertEqual(
            self.complaints.find_one(
                {"complaint_id": primary["complaint_id"]}
            )["report_count"],
            2,
        )

    def test_different_nearby_descriptions_remain_separate(self):
        self.submit("citizen-1")

        nearby_different_issue = self.submit(
            "citizen-2",
            description="Overflowing garbage bins block the sidewalk",
        )

        self.assertFalse(nearby_different_issue["is_duplicate"])
        self.assertEqual(nearby_different_issue["report_count"], 1)

    def test_empty_or_insufficient_descriptions_never_aggregate(self):
        self.submit("citizen-1", description="Pothole on road")
        empty_description = self.submit("citizen-2", description="")
        insufficient_description = self.submit(
            "citizen-3",
            description="Pothole on road",
        )

        self.assertFalse(empty_description["is_duplicate"])
        self.assertFalse(insufficient_description["is_duplicate"])

    def test_concurrent_nearby_reports_create_one_primary_and_exact_count(self):
        with ThreadPoolExecutor(max_workers=8) as executor:
            results = list(
                executor.map(
                    lambda index: self.submit(f"citizen-{index}"),
                    range(8),
                )
            )

        primaries = [item for item in results if not item["is_duplicate"]]
        self.assertEqual(len(primaries), 1)
        self.assertEqual(
            self.complaints.find_one(
                {"complaint_id": primaries[0]["complaint_id"]}
            )["report_count"],
            8,
        )
        self.assertEqual(
            len({item["duplicate_of"] for item in results if item["is_duplicate"]}),
            1,
        )

    def test_distant_different_category_and_resolved_reports_do_not_aggregate(self):
        first = self.submit("citizen-1")
        distant = self.submit("citizen-2", latitude=16.19)
        other_category = self.submit(
            "citizen-3",
            ai_category="garbage",
            detected_issue="overflowing bin",
        )

        self.complaints.update_one(
            {"complaint_id": first["complaint_id"]},
            {"$set": {"status": "Resolved"}},
        )
        after_resolution = self.submit("citizen-4")

        self.assertFalse(distant["is_duplicate"])
        self.assertFalse(other_category["is_duplicate"])
        self.assertFalse(after_resolution["is_duplicate"])

    def test_pending_setup_officer_is_not_eligible(self):
        self.officers.documents[0].update(
            {"status": "pending_setup", "password_set_at": None}
        )

        result = self.submit("citizen-1")

        self.assertIsNone(result["assigned_officer_id"])
        self.assertEqual(result["auto_assignment_reason"], "no_eligible_officer")

    def test_inactive_or_mismatched_officer_is_not_eligible(self):
        self.officers.documents[0]["is_active"] = False
        self.officers.documents.append(
            {
                "_id": ObjectId(),
                "officer_id": "OFF1002",
                "name": "Wrong Region",
                "email": "wrong-region@example.test",
                "department_id": "DEP1001",
                "region_id": "REG9999",
                "status": "active",
                "is_active": True,
                "password_set_at": datetime.now(timezone.utc),
            }
        )

        result = self.submit("citizen-1")

        self.assertIsNone(result["assigned_officer_id"])
        self.assertEqual(result["auto_assignment_reason"], "no_eligible_officer")

    def test_inactive_department_is_not_assigned(self):
        self.departments.documents[0]["status"] = "inactive"

        result = self.submit("citizen-1")

        self.assertEqual(result["auto_assignment_reason"], "department_inactive")
        self.assertIsNone(result["assigned_officer_id"])

    def test_invalid_ai_category_is_not_used_for_assignment(self):
        result = self.submit("citizen-1", ai_category="client-selected")

        self.assertEqual(result["auto_assignment_reason"], "ai_detection_unavailable")
        self.assertIsNone(result["assigned_officer_id"])

    def test_missing_gps_keeps_report_unassigned(self):
        result = self.submit(
            "citizen-1",
            latitude=None,
            longitude=None,
        )

        self.assertEqual(result["auto_assignment_reason"], "gps_location_required")
        self.assertIsNone(result["assigned_officer_id"])
        self.assertFalse(result["is_duplicate"])


    def test_missing_department_mapping_is_visible_for_admin_review(self):
        self.departments.documents.clear()

        result = self.submit("citizen-1")

        self.assertEqual(result["auto_assignment_reason"], "department_mapping_missing")
        self.assertIsNone(result["assigned_officer_id"])
        self.assertEqual(result["region_id"], "REG1001")

    def test_location_without_a_mapped_region_is_not_assigned(self):
        result = self.submit("citizen-1", location="Unknown address")

        self.assertEqual(result["auto_assignment_reason"], "region_mapping_missing")
        self.assertIsNone(result["region_id"])
        self.assertIsNone(result["assigned_officer_id"])

    def test_region_uses_verified_address_instead_of_submitted_address(self):
        result = self.submit(
            "citizen-1",
            location="Vidyagiri, Bagalkot",
            verified_location="Unmapped place, Bagalkot",
        )

        self.assertEqual(result["auto_assignment_reason"], "region_mapping_missing")
        self.assertIsNone(result["region_id"])
        self.assertIsNone(result["assigned_officer_id"])

    def test_unverified_location_keeps_complaint_unassigned_for_admin_review(self):
        result = self.submit(
            "citizen-1",
            verified_location=None,
            location_verification_reason="location_address_mismatch",
        )

        self.assertEqual(
            result["auto_assignment_reason"],
            "location_address_mismatch",
        )
        self.assertIsNone(result["region_id"])
        self.assertIsNone(result["assigned_officer_id"])

    def test_duplicate_does_not_replace_manual_assignment_on_primary(self):
        primary = self.submit("citizen-1")
        self.complaints.update_one(
            {"complaint_id": primary["complaint_id"]},
            {
                "$set": {
                    "assigned_officer_id": "OFF-MANUAL",
                    "assigned_officer_name": "Manual Officer",
                    "assignment_source": "manual",
                    "assignment_history": [{"assigned_by_admin_id": "admin-1"}],
                }
            },
        )

        duplicate = self.submit("citizen-2", latitude=16.1779)
        updated_primary = self.complaints.find_one(
            {"complaint_id": primary["complaint_id"]}
        )

        self.assertTrue(duplicate["is_duplicate"])
        self.assertEqual(updated_primary["assigned_officer_id"], "OFF-MANUAL")
        self.assertEqual(
            updated_primary["assignment_history"],
            [{"assigned_by_admin_id": "admin-1"}],
        )

    def test_officer_feed_returns_only_canonical_assigned_complaints(self):
        primary = self.submit("citizen-1")
        self.submit("citizen-2", latitude=16.1779)

        result = complaint_service.list_officer_complaints(
            {
                "officer_id": "OFF1001",
                "email": "officer@example.test",
                "status": "active",
                "is_active": True,
            }
        )

        self.assertEqual(len(result["complaints"]), 1)
        complaint = result["complaints"][0]
        self.assertEqual(complaint["complaint_id"], primary["complaint_id"])
        self.assertEqual(complaint["report_count"], 2)
        self.assertNotIn("citizen_name", complaint)
        self.assertNotIn("citizen_email", complaint)

    def test_location_matching_is_case_insensitive_and_ambiguous_names_fail(self):
        region, reason = complaint_service._resolve_complaint_region(
            "Main road, VIDYAGIRI, Bagalkot",
            None,
        )
        self.assertEqual(region["region_id"], "REG1001")
        self.assertIsNone(reason)

        self.regions.documents.append(
            {
                "_id": ObjectId(),
                "region_id": "REG1002",
                "region_name": "South Region",
                "location_names": ["Vidyagiri"],
                "status": "active",
            }
        )
        region, reason = complaint_service._resolve_complaint_region(
            "Vidyagiri, Bagalkot",
            None,
        )
        self.assertIsNone(region)
        self.assertEqual(reason, "region_mapping_ambiguous")

    def test_longest_region_phrase_wins_and_partial_words_do_not_match(self):
        self.regions.documents.append(
            {
                "_id": ObjectId(),
                "region_id": "REG1002",
                "region_name": "North Region Heights",
                "location_names": [],
                "status": "active",
            }
        )

        region, reason = complaint_service._resolve_complaint_region(
            "North Region Heights, Bagalkot",
            None,
        )
        self.assertEqual(region["region_id"], "REG1002")
        self.assertIsNone(reason)

        region, reason = complaint_service._resolve_complaint_region(
            "Northeast Region, Bagalkot",
            None,
        )
        self.assertIsNone(region)
        self.assertEqual(reason, "region_mapping_missing")

    def test_inactive_region_is_ignored_when_active_region_matches(self):
        self.regions.documents.append(
            {
                "_id": ObjectId(),
                "region_id": "REG1002",
                "region_name": "Inactive Area",
                "location_names": ["Vidyagiri"],
                "status": "inactive",
            }
        )

        region, reason = complaint_service._resolve_complaint_region(
            "Vidyagiri, Bagalkot",
            None,
        )
        self.assertEqual(region["region_id"], "REG1001")
        self.assertIsNone(reason)

        self.regions.documents[0]["status"] = "inactive"
        region, reason = complaint_service._resolve_complaint_region(
            "Vidyagiri, Bagalkot",
            None,
        )
        self.assertIsNone(region)
        self.assertEqual(reason, "region_inactive")

    def test_standalone_mongodb_fallback_saves_unassigned_report(self):
        self.complaints.database.client.start_session = lambda: (_ for _ in ()).throw(
            OperationFailure("transactions are not supported", code=20)
        )

        result = self.submit("citizen-1")

        self.assertEqual(
            result["auto_assignment_reason"],
            "duplicate_aggregation_requires_replica_set",
        )
        self.assertFalse(result["is_duplicate"])
        self.assertIsNone(result["assigned_officer_id"])


if __name__ == "__main__":
    unittest.main()
