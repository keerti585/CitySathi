import threading
import unittest
from copy import deepcopy
from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch

from bson import ObjectId

from app.services import civic_issue_service


def _value(document, key):
    current = document
    for part in key.split("."):
        if not isinstance(current, dict):
            return None
        current = current.get(part)
    return current


def _matches(document, query):
    for key, expected in query.items():
        if key == "$and":
            if not all(_matches(document, item) for item in expected):
                return False
            continue
        if key == "$or":
            if not any(_matches(document, item) for item in expected):
                return False
            continue
        actual = _value(document, key)
        if isinstance(expected, dict):
            for operator, value in expected.items():
                if operator == "$in" and actual not in value:
                    return False
                if operator == "$nin" and actual in value:
                    return False
                if operator == "$gt" and not (actual is not None and actual > value):
                    return False
                if operator == "$lte" and not (actual is not None and actual <= value):
                    return False
                if operator == "$ne" and actual == value:
                    return False
                if operator == "$exists" and (actual is not None) != value:
                    return False
        elif actual != expected:
            return False
    return True


def _apply_update(document, update, inserting=False):
    for key, value in update.get("$setOnInsert", {}).items():
        if inserting:
            document[key] = deepcopy(value)
    for key, value in update.get("$set", {}).items():
        document[key] = deepcopy(value)
    for key, value in update.get("$inc", {}).items():
        document[key] = document.get(key, 0) + value
    for key in update.get("$unset", {}):
        document.pop(key, None)
    for key, value in update.get("$push", {}).items():
        document.setdefault(key, []).append(deepcopy(value))
    for key, value in update.get("$pull", {}).items():
        document[key] = [
            item for item in document.get(key, []) if item != value
        ]


class FakeCursor(list):
    def sort(self, key, direction=1):
        super().sort(key=lambda item: _value(item, key), reverse=direction < 0)
        return self


class FakeCollection:
    def __init__(self):
        self.documents = []
        self.lock = threading.RLock()
        self.unique_fields = set()

    def create_index(self, keys, unique=False, **_kwargs):
        if unique:
            self.unique_fields.add(keys[0][0])

    def find_one(self, query, _projection=None):
        with self.lock:
            document = next(
                (item for item in self.documents if _matches(item, query)),
                None,
            )
            return deepcopy(document) if document is not None else None

    def find(self, query=None, _projection=None):
        query = query or {}
        with self.lock:
            return FakeCursor(
                deepcopy(
                    [item for item in self.documents if _matches(item, query)]
                )
            )

    def insert_one(self, document):
        with self.lock:
            inserted = deepcopy(document)
            inserted.setdefault("_id", ObjectId())
            for field in self.unique_fields:
                if any(
                    _value(item, field) == _value(inserted, field)
                    for item in self.documents
                ):
                    from pymongo.errors import DuplicateKeyError

                    raise DuplicateKeyError(f"duplicate {field}")
            self.documents.append(inserted)
            return SimpleNamespace(inserted_id=inserted["_id"])

    def update_one(self, query, update, upsert=False, **_kwargs):
        with self.lock:
            document = next(
                (item for item in self.documents if _matches(item, query)),
                None,
            )
            if document is None and upsert:
                document = {
                    key: value
                    for key, value in query.items()
                    if not key.startswith("$") and not isinstance(value, dict)
                }
                _apply_update(document, update, inserting=True)
                self.documents.append(document)
                return SimpleNamespace(matched_count=0, upserted_id=document.get("_id"))
            if document is None:
                return SimpleNamespace(matched_count=0, modified_count=0)
            before = deepcopy(document)
            _apply_update(document, update)
            return SimpleNamespace(
                matched_count=1,
                modified_count=int(document != before),
            )

    def update_many(self, query, update, **_kwargs):
        matched = 0
        with self.lock:
            for document in self.documents:
                if _matches(document, query):
                    _apply_update(document, update)
                    matched += 1
        return SimpleNamespace(matched_count=matched, modified_count=matched)

    def find_one_and_update(self, query, update, upsert=False, **_kwargs):
        self.update_one(query, update, upsert=upsert)
        return self.find_one(query)

    def count_documents(self, query):
        with self.lock:
            return sum(_matches(item, query) for item in self.documents)


class CivicIssueServiceTests(unittest.TestCase):
    def setUp(self):
        self.complaints = FakeCollection()
        self.issues = FakeCollection()
        self.reports = FakeCollection()
        self.locks = FakeCollection()
        self.counters = FakeCollection()
        self.admin_duplicate_notifier = Mock()
        self.patches = [
            patch.object(civic_issue_service, "complaints_collection", self.complaints),
            patch.object(civic_issue_service, "civic_issues_collection", self.issues),
            patch.object(
                civic_issue_service,
                "civic_issue_reports_collection",
                self.reports,
            ),
            patch.object(
                civic_issue_service,
                "civic_issue_locks_collection",
                self.locks,
            ),
            patch.object(civic_issue_service, "counters_collection", self.counters),
            patch.object(
                civic_issue_service,
                "notify_administrators_of_duplicate_reports",
                self.admin_duplicate_notifier,
            ),
            patch.object(civic_issue_service, "_indexes_ready", False),
            patch.dict("os.environ", {"CIVIC_ISSUE_PROXIMITY_METERS": "50"}),
        ]
        for patcher in self.patches:
            patcher.start()
            self.addCleanup(patcher.stop)

    def _complaint(
        self,
        *,
        latitude=16.17,
        longitude=75.69,
        category="Pothole",
        detected_issue="Pothole",
        address="Main Street",
        department_id="roads",
        region_id="north",
        status="Assigned",
        priority="Medium",
    ):
        return {
            "_id": ObjectId(),
            "complaint_code": f"CI{ObjectId()}",
            "description": "Damaged road surface.",
            "category": category,
            "detected_issue": detected_issue,
            "department_id": department_id,
            "department_name": "Roads",
            "region_id": region_id,
            "region_name": "North",
            "assigned_officer_id": "OFF1001",
            "assigned_officer_mongo_id": ObjectId("65aa00000000000000000001"),
            "assigned_officer_name": "Officer One",
            "status": status,
            "priority": priority,
            "assignment_status": "assigned",
            "location": {
                "address": address,
                "latitude": latitude,
                "longitude": longitude,
            },
            "created_at": datetime.now(timezone.utc),
            "status_history": [],
        }

    def test_nearby_reports_with_same_assignment_scope_share_one_group(self):
        first = self._complaint()
        second = self._complaint(
            latitude=16.17005,
            longitude=75.69005,
            priority="High",
        )
        self.complaints.insert_one(first)
        self.complaints.insert_one(second)

        first_issue = civic_issue_service.ensure_civic_issue(first["_id"])
        second_issue = civic_issue_service.ensure_civic_issue(second["_id"])

        self.assertEqual(first_issue["_id"], second_issue["_id"])
        self.assertEqual(second_issue["report_count"], 2)
        self.assertEqual(second_issue["priority"], "High")
        self.assertEqual(self.reports.count_documents({}), 2)
        self.assertEqual(
            self.complaints.find_one({"_id": second["_id"]})["civic_issue_id"],
            first_issue["_id"],
        )
        self.admin_duplicate_notifier.assert_called_once()
        self.assertEqual(
            self.admin_duplicate_notifier.call_args.kwargs["report_count"],
            2,
        )

    def test_duplicate_of_report_joins_the_assigned_canonical_issue(self):
        canonical = self._complaint()
        self.complaints.insert_one(canonical)
        canonical_issue = civic_issue_service.ensure_civic_issue(canonical["_id"])

        duplicate = self._complaint()
        duplicate["duplicate_of"] = canonical["_id"]
        duplicate["assigned_officer_id"] = "OFF2002"
        self.complaints.insert_one(duplicate)

        duplicate_issue = civic_issue_service.ensure_civic_issue(duplicate["_id"])
        stored_duplicate = self.complaints.find_one({"_id": duplicate["_id"]})

        self.assertEqual(duplicate_issue["_id"], canonical_issue["_id"])
        self.assertEqual(duplicate_issue["report_count"], 2)
        self.assertEqual(stored_duplicate["assigned_officer_id"], "OFF1001")
        self.assertEqual(
            stored_duplicate["civic_issue_id"],
            canonical_issue["_id"],
        )

    def test_assignment_sync_updates_the_issue_and_every_linked_report(self):
        first_id = self.complaints.insert_one(self._complaint()).inserted_id
        second_id = self.complaints.insert_one(self._complaint()).inserted_id
        issue_id = self.issues.insert_one(
            {
                "issue_code": "ISS000501",
                "assigned_officer_id": "OFF1001",
            }
        ).inserted_id
        for complaint_id in (first_id, second_id):
            self.reports.insert_one(
                {
                    "civic_issue_id": issue_id,
                    "complaint_object_id": complaint_id,
                    "created_at": datetime.now(timezone.utc),
                }
            )

        class FakeSession:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def start_transaction(self):
                return self

        fake_database = SimpleNamespace(
            client=SimpleNamespace(start_session=FakeSession)
        )
        assignment_fields = {
            "assigned_officer_id": "OFF2002",
            "assignment_status": "assigned",
            "assigned_at": datetime.now(timezone.utc),
        }
        event = {"officer_id": "OFF2002", "actor_role": "admin"}

        with patch.object(civic_issue_service, "database", fake_database):
            updated_issue = civic_issue_service.sync_civic_issue_assignment(
                issue_id,
                assignment_fields=assignment_fields,
                complaint_fields=assignment_fields,
                assignment_event=event,
            )

        self.assertEqual(updated_issue["assigned_officer_id"], "OFF2002")
        for complaint_id in (first_id, second_id):
            report = self.complaints.find_one({"_id": complaint_id})
            self.assertEqual(report["assigned_officer_id"], "OFF2002")
            self.assertEqual(report["assignment_history"][-1], event)

    def test_different_category_department_region_or_ai_issue_do_not_merge(self):
        first = self._complaint()
        different_category = self._complaint(category="Streetlight")
        different_department = self._complaint(department_id="utility")
        different_region = self._complaint(region_id="south")
        different_ai_issue = self._complaint(detected_issue="Road collapse")
        far_away = self._complaint(latitude=16.172)
        reports = [
            first,
            different_category,
            different_department,
            different_region,
            different_ai_issue,
            far_away,
        ]
        for report in reports:
            self.complaints.insert_one(report)

        issues = [
            civic_issue_service.ensure_civic_issue(report["_id"])
            for report in reports
        ]

        self.assertEqual(len({issue["_id"] for issue in issues}), len(reports))
        self.assertEqual(self.issues.count_documents({}), len(reports))

    def test_nearby_reports_at_different_addresses_remain_separate(self):
        first = self._complaint(
            latitude=16.17,
            longitude=75.69,
            address="Kerudi Cancer Hospital, Vidyagiri, Bagalkote, 587103",
        )
        nearby_different_place = self._complaint(
            latitude=16.17005,
            longitude=75.69005,
            address="Andhra Mess, Bagalkot, 587102",
        )
        self.complaints.insert_one(first)
        self.complaints.insert_one(nearby_different_place)

        first_issue = civic_issue_service.ensure_civic_issue(first["_id"])
        second_issue = civic_issue_service.ensure_civic_issue(
            nearby_different_place["_id"]
        )

        self.assertNotEqual(first_issue["_id"], second_issue["_id"])
        self.assertEqual(first_issue["report_count"], 1)
        self.assertEqual(second_issue["report_count"], 1)

    def test_same_formatted_address_is_preserved_and_matches_nearby_reports(self):
        first = self._complaint()
        second = self._complaint(latitude=16.17005, longitude=75.69005)
        first["location"] = {
            "formatted_address": "Kerudi Cancer Hospital, Vidyagiri, 587103",
            "latitude": 16.17,
            "longitude": 75.69,
        }
        second["location"] = {
            "formatted_address": "Kerudi Cancer Hospital, Vidyagiri, 587103",
            "latitude": 16.17005,
            "longitude": 75.69005,
        }
        self.complaints.insert_one(first)
        self.complaints.insert_one(second)

        first_issue = civic_issue_service.ensure_civic_issue(first["_id"])
        second_issue = civic_issue_service.ensure_civic_issue(second["_id"])

        self.assertEqual(first_issue["_id"], second_issue["_id"])
        self.assertEqual(
            first_issue["location"]["address"],
            "Kerudi Cancer Hospital, Vidyagiri, 587103",
        )

    def test_same_location_name_is_preserved_and_matches_nearby_reports(self):
        first = self._complaint()
        second = self._complaint(latitude=16.17005, longitude=75.69005)
        first["location"] = {
            "name": "Kerudi Cancer Hospital",
            "latitude": 16.17,
            "longitude": 75.69,
        }
        second["location"] = {
            "name": "Kerudi Cancer Hospital",
            "latitude": 16.17005,
            "longitude": 75.69005,
        }
        self.complaints.insert_one(first)
        self.complaints.insert_one(second)

        first_issue = civic_issue_service.ensure_civic_issue(first["_id"])
        second_issue = civic_issue_service.ensure_civic_issue(second["_id"])

        self.assertEqual(first_issue["_id"], second_issue["_id"])
        self.assertEqual(
            first_issue["location"]["address"],
            "Kerudi Cancer Hospital",
        )

    def test_missing_address_or_detected_issue_does_not_merge(self):
        first = self._complaint(address="")
        missing_address = self._complaint(address="")
        missing_issue_label = self._complaint(detected_issue=None)
        for report in (first, missing_address, missing_issue_label):
            self.complaints.insert_one(report)

        issues = [
            civic_issue_service.ensure_civic_issue(report["_id"])
            for report in (first, missing_address, missing_issue_label)
        ]

        self.assertEqual(len({issue["_id"] for issue in issues}), 3)

    def test_resolved_issue_starts_a_new_group_for_later_reports(self):
        first = self._complaint()
        later = self._complaint(latitude=16.17005, longitude=75.69005)
        self.complaints.insert_one(first)
        self.complaints.insert_one(later)
        first_issue = civic_issue_service.ensure_civic_issue(first["_id"])
        self.issues.update_one(
            {"_id": first_issue["_id"]},
            {"$set": {"status": "Resolved"}},
        )

        later_issue = civic_issue_service.ensure_civic_issue(later["_id"])

        self.assertNotEqual(first_issue["_id"], later_issue["_id"])
        self.assertEqual(later_issue["report_count"], 1)

    def test_text_only_location_does_not_merge_without_valid_coordinates(self):
        first = self._complaint(latitude=None, longitude=None)
        second = self._complaint(latitude=None, longitude=None)
        self.complaints.insert_one(first)
        self.complaints.insert_one(second)

        first_issue = civic_issue_service.ensure_civic_issue(first["_id"])
        second_issue = civic_issue_service.ensure_civic_issue(second["_id"])

        self.assertNotEqual(first_issue["_id"], second_issue["_id"])
        self.assertEqual(first_issue["report_count"], 1)
        self.assertEqual(second_issue["report_count"], 1)

    def test_concurrent_nearby_reports_create_one_group_and_exact_count(self):
        reports = [
            self._complaint(latitude=16.17 + index * 0.00001)
            for index in range(8)
        ]
        for report in reports:
            self.complaints.insert_one(report)

        threads = [
            threading.Thread(
                target=civic_issue_service.ensure_civic_issue,
                args=(report["_id"],),
            )
            for report in reports
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=5)

        self.assertTrue(all(not thread.is_alive() for thread in threads))
        self.assertEqual(self.issues.count_documents({}), 1)
        self.assertEqual(self.reports.count_documents({}), len(reports))
        issue = self.issues.find_one({})
        self.assertEqual(issue["report_count"], len(reports))

    def test_status_update_synchronizes_every_original_report(self):
        first = self._complaint()
        second = self._complaint(latitude=16.17005, longitude=75.69005)
        self.complaints.insert_one(first)
        self.complaints.insert_one(second)
        issue = civic_issue_service.ensure_civic_issue(first["_id"])
        civic_issue_service.ensure_civic_issue(second["_id"])
        now = datetime.now(timezone.utc)
        history_event = {
            "status": "In Progress",
            "remarks": "",
            "actor_role": "officer",
            "actor_id": "OFF1001",
            "created_at": now,
        }

        updated_issue, reports = civic_issue_service.update_civic_issue_status(
            issue,
            ownership_filter={"assigned_officer_id": "OFF1001"},
            assigned_status="assigned",
            allowed_current_statuses=["Assigned"],
            update_fields={
                "status": "In Progress",
                "status_remarks": None,
                "updated_at": now,
            },
            status_history_event=history_event,
        )

        self.assertIsNotNone(updated_issue)
        self.assertEqual(len(reports), 2)
        self.assertEqual(
            {report["status"] for report in self.complaints.find({})},
            {"In Progress"},
        )
        self.assertEqual(
            self.issues.find_one({"_id": issue["_id"]})["status"],
            "In Progress",
        )


if __name__ == "__main__":
    unittest.main()
