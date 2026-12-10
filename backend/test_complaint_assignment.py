from copy import deepcopy
from datetime import datetime, timezone
from types import SimpleNamespace
import unittest
from unittest.mock import patch

from bson import ObjectId

from app.services import complaint_assignment_service
from app.services.complaint_assignment_service import (
    ASSIGNED,
    PENDING_ASSIGNMENT,
    assign_complaint,
    backfill_complaint_departments,
    category_label,
    department_label,
    normalize_boundary_geojson,
    normalize_category,
    point_in_boundary,
    reconcile_pending_complaints,
    release_officer_complaints,
    resolve_department,
    resolve_region,
)


class FakeCollection:
    def __init__(self, documents):
        self.documents = deepcopy(documents)

    def find_one(self, query, projection=None):
        return next(
            (
                deepcopy(document)
                for document in self.documents
                if self._matches(document, query)
            ),
            None,
        )

    def find(self, query=None, projection=None):
        query = query or {}
        return [
            deepcopy(document)
            for document in self.documents
            if self._matches(document, query)
        ]

    def update_one(self, query, update):
        for document in self.documents:
            if not self._matches(document, query):
                continue
            document.update(deepcopy(update.get("$set", {})))
            for key, value in update.get("$push", {}).items():
                document.setdefault(key, []).append(deepcopy(value))
            return SimpleNamespace(matched_count=1)
        return SimpleNamespace(matched_count=0)

    def update_many(self, query, update):
        modified_count = 0
        for document in self.documents:
            if not self._matches(document, query):
                continue
            document.update(deepcopy(update.get("$set", {})))
            for key, value in update.get("$push", {}).items():
                document.setdefault(key, []).append(deepcopy(value))
            modified_count += 1
        return SimpleNamespace(modified_count=modified_count)

    @staticmethod
    def _matches(document, query):
        for key, expected in query.items():
            if key == "$or":
                if not any(
                    FakeCollection._matches(document, clause)
                    for clause in expected
                ):
                    return False
                continue
            actual = document.get(key)
            if isinstance(expected, dict):
                if "$in" in expected and actual not in expected["$in"]:
                    return False
            elif actual != expected:
                return False
        return True


class ComplaintAssignmentTests(unittest.TestCase):
    def test_supported_ai_categories_normalize_to_routing_categories(self):
        cases = {
            "pothole": ("pothole", "Pothole"),
            "garbage": ("garbage", "Garbage"),
            "water_leakage": ("water_issue", "Water Leakage"),
            "streetlight_fault": ("streetlight", "Broken/Damaged Streetlight"),
        }

        for prediction, (category, label) in cases.items():
            with self.subTest(prediction=prediction):
                self.assertEqual(normalize_category(prediction), category)
                self.assertEqual(category_label(prediction), label)

    def test_department_labels_use_the_canonical_category_aliases(self):
        cases = {
            "Pothole": "Public Works Department (PWD)",
            "Garbage": "Sanitation",
            "Water Leakage": "Water Supply Department",
            "Streetlight Fault": "Electricity",
        }
        for category, expected in cases.items():
            with self.subTest(category=category):
                self.assertEqual(department_label(category), expected)

    def test_polygon_hole_is_excluded_and_boundary_is_included(self):
        boundary = {
            "type": "Polygon",
            "coordinates": [
                [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
                [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]],
            ],
        }

        self.assertTrue(point_in_boundary(1, 1, boundary))
        self.assertFalse(point_in_boundary(5, 5, boundary))
        self.assertTrue(point_in_boundary(0, 5, boundary))

    def test_geojson_validation_rejects_malformed_and_topologically_invalid_rings(self):
        invalid_boundaries = [
            {
                "type": "Polygon",
                "coordinates": [[[0, 0], [1, 0], [1, 1], [0, 1]]],
            },
            {
                "type": "Polygon",
                "coordinates": [[[0, 0], [1, 0], [0, 0]]],
            },
            {
                "type": "Polygon",
                "coordinates": [
                    [[0, 0], [10, 10], [0, 10], [10, 0], [0, 0]]
                ],
            },
            {
                "type": "Polygon",
                "coordinates": [
                    [[0, 0], [1, 0], [2, 0], [0, 0]]
                ],
            },
            {
                "type": "Polygon",
                "coordinates": [
                    [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]],
                    [[20, 20], [21, 20], [21, 21], [20, 21], [20, 20]],
                ],
            },
            {
                "type": "MultiPolygon",
                "coordinates": [
                    [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]],
                    [[[5, 5], [15, 5], [15, 15], [5, 15], [5, 5]]],
                ],
            },
        ]

        for boundary in invalid_boundaries:
            with self.subTest(boundary=boundary):
                with self.assertRaises(ValueError):
                    normalize_boundary_geojson(boundary)

    def test_geojson_validation_accepts_disjoint_multipolygon_and_preserves_dimensions(self):
        boundary = {
            "type": "MultiPolygon",
            "coordinates": [
                [[[0, 0, 12], [1, 0, 12], [1, 1, 12], [0, 1, 12], [0, 0, 12]]],
                [[[2, 2], [3, 2], [3, 3], [2, 3], [2, 2]]],
            ],
            "bbox": [0, 0, 3, 3],
        }

        self.assertEqual(normalize_boundary_geojson(boundary), boundary)

    def test_geojson_validation_rejects_out_of_range_and_non_finite_coordinates(self):
        for longitude in (181, float("inf"), 10**400):
            boundary = {
                "type": "Polygon",
                "coordinates": [
                    [
                        [longitude, 0],
                        [1, 0],
                        [1, 1],
                        [0, 1],
                        [longitude, 0],
                    ]
                ],
            }
            with self.subTest(longitude=longitude):
                with self.assertRaises(ValueError):
                    normalize_boundary_geojson(boundary)

    def test_geojson_validation_enforces_maximum_position_count(self):
        boundary = {
            "type": "Polygon",
            "coordinates": [[[0, 0]] * 5001],
        }

        with self.assertRaisesRegex(ValueError, "5,000 positions"):
            normalize_boundary_geojson(boundary)

    def test_region_resolution_requires_one_active_boundary_match(self):
        region = {
            "region_id": "REG1001",
            "region_name": "Central",
            "status": "active",
            "boundary_verified_by": ObjectId(),
            "boundary_verified_at": datetime.now(timezone.utc),
            "boundary_verification_source": "Official survey map 2025",
            "boundary_geojson": {
                "type": "Polygon",
                "coordinates": [
                    [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
                ],
            },
        }

        matched, reason = resolve_region(5, 5, [region])
        self.assertEqual(matched["region_id"], "REG1001")
        self.assertEqual(reason, "")

        unmatched, reason = resolve_region(15, 15, [region])
        self.assertIsNone(unmatched)
        self.assertIn("do not fall within", reason)

        ambiguous, reason = resolve_region(5, 5, [region, {**region, "region_id": "REG1002"}])
        self.assertIsNone(ambiguous)
        self.assertIn("multiple region boundaries", reason)

        with self.assertLogs(
            "app.services.complaint_assignment_service",
            level="ERROR",
        ):
            invalid, reason = resolve_region(
                5,
                5,
                [
                    {
                        **region,
                        "boundary_geojson": {
                            "type": "Polygon",
                            "coordinates": [
                                [[0, 0], [10, 10], [0, 10], [10, 0], [0, 0]]
                            ],
                        },
                    }
                ],
            )
        self.assertIsNone(invalid)
        self.assertIn("missing or invalid", reason)

        unverified, reason = resolve_region(
            5,
            5,
            [
                {
                    key: value
                    for key, value in region.items()
                    if not key.startswith("boundary_verified")
                    and key != "boundary_verification_source"
                }
            ],
        )
        self.assertIsNone(unverified)
        self.assertIn("verified by an administrator", reason)

        incomplete, reason = resolve_region(
            5,
            5,
            [
                region,
                {
                    "region_id": "REG1002",
                    "region_name": "Old Bagalkote",
                    "status": "active",
                },
            ],
        )
        self.assertEqual(incomplete["region_id"], "REG1001")
        self.assertEqual(reason, "")

        unrelated_invalid = {
            "region_id": "REG1003",
            "region_name": "Invalid elsewhere",
            "status": "active",
            "boundary_geojson": {
                "type": "Polygon",
                "coordinates": [
                    [[20, 20], [30, 30], [20, 30], [30, 20], [20, 20]]
                ],
            },
        }
        matched, reason = resolve_region(5, 5, [region, unrelated_invalid])
        self.assertEqual(matched["region_id"], "REG1001")
        self.assertEqual(reason, "")

        unverified_overlap = {
            **region,
            "region_id": "REG1002",
            "region_name": "Unverified overlap",
            "boundary_verified_by": None,
            "boundary_verified_at": None,
            "boundary_verification_source": None,
        }
        ambiguous, reason = resolve_region(5, 5, [region, unverified_overlap])
        self.assertIsNone(ambiguous)
        self.assertIn("multiple region boundaries", reason)

    def test_department_resolution_requires_one_active_match(self):
        department = {
            "department_id": "DEP1004",
            "department_name": "Water Supply Department",
            "status": "active",
        }

        matched, reason = resolve_department("water_leakage", [department])
        self.assertEqual(matched["department_id"], "DEP1004")
        self.assertEqual(reason, "")

        missing, reason = resolve_department("water_leakage", [])
        self.assertIsNone(missing)
        self.assertIn("No active", reason)

    def test_department_resolution_rejects_inactive_and_ambiguous_matches(self):
        department = {
            "department_id": "DEP1002",
            "department_name": "Electricity",
            "status": "active",
        }

        inactive, reason = resolve_department(
            "streetlight_fault",
            [{**department, "status": "inactive"}],
        )
        self.assertIsNone(inactive)
        self.assertIn("inactive", reason)

        ambiguous, reason = resolve_department(
            "streetlight_fault",
            [department, {**department, "department_name": "Electricity Duplicate"}],
        )
        self.assertIsNone(ambiguous)
        self.assertIn("Multiple department records", reason)

    def test_supported_categories_resolve_to_the_configured_active_department_ids(self):
        cases = {
            "pothole": ("DEP1003", "Public Works Department (PWD)"),
            "garbage": ("DEP1001", "Sanitation"),
            "water_leakage": ("DEP1004", "Water Supply Department"),
            "streetlight_fault": ("DEP1002", "Electricity"),
        }
        departments = [
            {
                "department_id": department_id,
                "department_name": department_name,
                "status": "active",
                "is_active": True,
            }
            for department_id, department_name in cases.values()
        ]

        aliases = {
            "Pothole": "pothole",
            "overflowing bin": "garbage",
            "Water Leakage": "water_leakage",
            "streetlight fault": "streetlight_fault",
        }
        for category, expected in cases.items():
            with self.subTest(category=category):
                department, reason = resolve_department(
                    category,
                    departments,
                )
                self.assertEqual(
                    (department["department_id"], department["department_name"]),
                    expected,
                )
                self.assertEqual(reason, "")
        for alias, category in aliases.items():
            with self.subTest(alias=alias):
                department, reason = resolve_department(alias, departments)
                self.assertEqual(department["department_id"], cases[category][0])
                self.assertEqual(reason, "")

    def test_department_resolution_rejects_missing_or_inactive_mapped_record(self):
        missing, reason = resolve_department("pothole", [])
        self.assertIsNone(missing)
        self.assertIn("DEP1003", reason)

        inactive, reason = resolve_department(
            "pothole",
            [
                {
                    "department_id": "DEP1003",
                    "department_name": "Public Works Department (PWD)",
                    "status": "inactive",
                }
            ],
        )
        self.assertIsNone(inactive)
        self.assertIn("inactive", reason)

    def test_unique_completed_officer_assignment_updates_status_and_history(self):
        complaint_id = ObjectId()
        officer_mongo_id = ObjectId()
        created_at = datetime.now(timezone.utc)
        boundary = {
            "type": "Polygon",
            "coordinates": [
                [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
            ],
        }
        complaint = {
            "_id": complaint_id,
            "category": "streetlight_fault",
            "location": {"latitude": 5, "longitude": 5},
            "status": "Pending",
            "assignment_status": PENDING_ASSIGNMENT,
            "assigned_officer_mongo_id": None,
            "status_history": [
                {
                    "status": "Pending",
                    "remarks": "Complaint submitted.",
                    "actor_role": "citizen",
                    "created_at": created_at,
                }
            ],
        }
        officer = {
            "_id": officer_mongo_id,
            "officer_id": "OFF1001",
            "name": "Officer One",
            "email": "officer@example.com",
            "department_id": "DEP1002",
            "region_id": "REG1001",
            "status": "active",
            "password_hash": "profile-hash",
        }
        collections = {
            "complaints_collection": FakeCollection([complaint]),
            "regions_collection": FakeCollection(
                [
                    {
                        "region_id": "REG1001",
                        "region_name": "Vidyagiri",
                        "status": "active",
                        "boundary_verified_by": ObjectId(),
                        "boundary_verified_at": datetime.now(timezone.utc),
                        "boundary_verification_source": "Official map",
                        "boundary_geojson": boundary,
                    }
                ]
            ),
            "departments_collection": FakeCollection(
                [
                    {
                        "department_id": "DEP1002",
                        "department_name": "Electricity",
                        "status": "active",
                        "is_active": True,
                    }
                ]
            ),
            "officers_collection": FakeCollection([officer]),
            "users_collection": FakeCollection(
                [
                    {
                        "role": "officer",
                        "officer_id": "OFF1001",
                        "email": "officer@example.com",
                        "status": "active",
                        "is_active": True,
                        "password_hash": "account-hash",
                    }
                ]
            ),
        }

        with (
            patch.multiple(complaint_assignment_service, **collections),
        ):
            assignment = assign_complaint(complaint_id)

        stored = collections["complaints_collection"].find_one(
            {"_id": complaint_id}
        )
        self.assertEqual(assignment["assignment_status"], ASSIGNED)
        self.assertEqual(stored["assigned_officer_mongo_id"], officer_mongo_id)
        self.assertEqual(stored["assigned_officer_id"], "OFF1001")
        self.assertEqual(stored["assigned_officer_name"], "Officer One")
        self.assertEqual(stored["department_id"], "DEP1002")
        self.assertEqual(stored["department_name"], "Electricity")
        self.assertEqual(stored["region_id"], "REG1001")
        self.assertEqual(stored["region_name"], "Vidyagiri")
        self.assertEqual(stored["status"], "Assigned")
        self.assertEqual(len(stored["status_history"]), 2)
        self.assertEqual(stored["status_history"][0]["remarks"], "Complaint submitted.")
        event = stored["status_history"][1]
        self.assertEqual(event["status"], "Assigned")
        self.assertEqual(event["actor_role"], "system")
        self.assertEqual(event["assigned_officer_mongo_id"], officer_mongo_id)
        self.assertEqual(event["department_id"], "DEP1002")
        self.assertEqual(event["region_id"], "REG1001")
        self.assertIsNotNone(event["created_at"])

    def test_incomplete_officer_account_remains_pending_without_officer_details(self):
        complaint_id = ObjectId()
        officer = {
            "_id": ObjectId(),
            "officer_id": "OFF1001",
            "name": "Officer One",
            "email": "officer@example.com",
            "department_id": "DEP1003",
            "region_id": "REG1001",
            "status": "active",
            "password_hash": "profile-hash",
        }
        collections = {
            "complaints_collection": FakeCollection(
                [
                    {
                        "_id": complaint_id,
                        "category": "pothole",
                        "location": {"latitude": 5, "longitude": 5},
                        "status": "Pending",
                        "assignment_status": PENDING_ASSIGNMENT,
                        "assigned_officer_mongo_id": None,
                        "status_history": [{"status": "Pending"}],
                    }
                ]
            ),
            "regions_collection": FakeCollection(
                [
                    {
                        "region_id": "REG1001",
                        "region_name": "Vidyagiri",
                        "status": "active",
                        "boundary_verified_by": ObjectId(),
                        "boundary_verified_at": datetime.now(timezone.utc),
                        "boundary_verification_source": "Official map",
                        "boundary_geojson": {
                            "type": "Polygon",
                            "coordinates": [
                                [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
                            ],
                        },
                    }
                ]
            ),
            "departments_collection": FakeCollection(
                [
                    {
                        "department_id": "DEP1003",
                        "department_name": "Public Works Department (PWD)",
                        "status": "active",
                        "is_active": True,
                    }
                ]
            ),
            "officers_collection": FakeCollection([officer]),
            "users_collection": FakeCollection(
                [
                    {
                        "role": "officer",
                        "officer_id": "OFF1001",
                        "email": "officer@example.com",
                        "status": "pending_setup",
                        "is_active": False,
                        "password_hash": None,
                    }
                ]
            ),
        }

        with patch.multiple(complaint_assignment_service, **collections):
            assignment = assign_complaint(complaint_id)

        stored = collections["complaints_collection"].find_one(
            {"_id": complaint_id}
        )
        self.assertEqual(assignment["assignment_status"], PENDING_ASSIGNMENT)
        self.assertIn("completed account", assignment["assignment_reason"])
        self.assertEqual(stored["status"], "Pending")
        self.assertIsNone(stored["assigned_officer_mongo_id"])
        self.assertIsNone(stored["assigned_officer_id"])
        self.assertIsNone(stored["assigned_officer_name"])
        self.assertEqual(len(stored["status_history"]), 1)

    def test_multiple_eligible_officers_use_lowest_load_then_officer_id(self):
        complaint_id = ObjectId()
        boundary = {
            "type": "Polygon",
            "coordinates": [
                [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
            ],
        }
        officers = [
            {
                "_id": ObjectId(),
                "officer_id": f"OFF{index}",
                "name": f"Officer {index}",
                "department_id": "DEP1003",
                "region_id": "REG1001",
                "status": "active",
            }
            for index in (1001, 1002)
        ]
        existing_complaint_id = ObjectId()
        collections = {
            "complaints_collection": FakeCollection(
                [
                    {
                        "_id": complaint_id,
                        "category": "pothole",
                        "location": {"latitude": 5, "longitude": 5},
                        "status": "Pending",
                        "assignment_status": PENDING_ASSIGNMENT,
                        "assigned_officer_mongo_id": None,
                        "status_history": [{"status": "Pending"}],
                    },
                    {
                        "_id": existing_complaint_id,
                        "assigned_officer_mongo_id": officers[0]["_id"],
                        "status": "In Progress",
                        "priority": "Medium",
                    },
                ]
            ),
            "regions_collection": FakeCollection(
                [
                    {
                        "region_id": "REG1001",
                        "region_name": "Vidyagiri",
                        "status": "active",
                        "boundary_verified_by": ObjectId(),
                        "boundary_verified_at": datetime.now(timezone.utc),
                        "boundary_verification_source": "Official map",
                        "boundary_geojson": boundary,
                    }
                ]
            ),
            "departments_collection": FakeCollection(
                [
                    {
                        "department_id": "DEP1003",
                        "department_name": "Public Works Department (PWD)",
                        "status": "active",
                        "is_active": True,
                    }
                ]
            ),
            "officers_collection": FakeCollection(officers),
            "users_collection": FakeCollection([]),
        }

        with (
            patch.multiple(complaint_assignment_service, **collections),
            patch.object(
                complaint_assignment_service,
                "_active_officer_account",
                return_value=True,
            ),
        ):
            assignment = assign_complaint(complaint_id)

        stored = collections["complaints_collection"].find_one(
            {"_id": complaint_id}
        )
        self.assertEqual(assignment["assignment_status"], ASSIGNED)
        self.assertEqual(stored["assigned_officer_id"], "OFF1002")
        self.assertEqual(stored["status"], "Assigned")
        self.assertEqual(len(stored["status_history"]), 2)

    def test_complaint_with_missing_active_boundary_remains_pending(self):
        complaint_id = ObjectId()
        complaint = {
            "_id": complaint_id,
            "category": "pothole",
            "location": {"latitude": 5, "longitude": 5},
            "status": "Pending",
            "assignment_status": PENDING_ASSIGNMENT,
            "assigned_officer_mongo_id": None,
            "status_history": [{"status": "Pending"}],
        }
        collections = {
            "complaints_collection": FakeCollection([complaint]),
            "regions_collection": FakeCollection(
                [
                    {
                        "region_id": "REG1001",
                        "region_name": "Vidyagiri",
                        "status": "active",
                    }
                ]
            ),
            "departments_collection": FakeCollection(
                [
                    {
                        "department_id": "DEP1003",
                        "department_name": "Public Works Department (PWD)",
                        "status": "active",
                        "is_active": True,
                    }
                ]
            ),
            "officers_collection": FakeCollection([]),
            "users_collection": FakeCollection([]),
        }

        with patch.multiple(complaint_assignment_service, **collections):
            assignment = assign_complaint(complaint_id)

        stored = collections["complaints_collection"].find_one(
            {"_id": complaint_id}
        )
        self.assertEqual(assignment["assignment_status"], "pending_region_verification")
        self.assertIn("missing or invalid", assignment["assignment_reason"])
        self.assertEqual(stored["status"], "Pending")
        self.assertEqual(stored["department_id"], "DEP1003")
        self.assertEqual(
            stored["department_name"], "Public Works Department (PWD)"
        )
        self.assertIsNone(stored["assigned_officer_mongo_id"])
        self.assertEqual(len(stored["status_history"]), 1)

    def test_backfill_updates_only_department_fields_for_pothole_complaints(self):
        preserved_fields = {
            "status": "In Progress",
            "priority": "High",
            "location": {"latitude": 16.2, "longitude": 75.7},
            "image_id": ObjectId(),
            "assigned_officer_id": "OFF1001",
            "assignment_history": [{"officer_id": "OFF1001"}],
        }
        complaint_codes = ["CI000016", "CI000015", "CI000014", "CI000013"]
        documents = [
            {
                "_id": ObjectId(),
                "complaint_code": code,
                "category": "Pothole",
                **deepcopy(preserved_fields),
                **(
                    {
                        "department_id": "DEP1003",
                        "department_name": "Public Works Department (PWD)",
                    }
                    if code == "CI000016"
                    else {}
                ),
            }
            for code in complaint_codes
        ]
        collections = {
            "complaints_collection": FakeCollection(documents),
            "departments_collection": FakeCollection(
                [
                    {
                        "department_id": "DEP1003",
                        "department_name": "Public Works Department (PWD)",
                        "status": "active",
                        "is_active": True,
                    }
                ]
            ),
        }

        with patch.multiple(complaint_assignment_service, **collections):
            report = backfill_complaint_departments(complaint_codes)

        self.assertEqual(report["updated"], complaint_codes[1:])
        self.assertEqual(report["unchanged"], ["CI000016"])
        for document in collections["complaints_collection"].documents:
            self.assertEqual(document["department_id"], "DEP1003")
            self.assertEqual(
                document["department_name"], "Public Works Department (PWD)"
            )
            for key, value in preserved_fields.items():
                self.assertEqual(document[key], value)

    def test_missing_department_and_missing_officer_remain_pending(self):
        boundary = {
            "type": "Polygon",
            "coordinates": [
                [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
            ],
        }
        region = {
            "region_id": "REG1001",
            "region_name": "Vidyagiri",
            "status": "active",
            "boundary_verified_by": ObjectId(),
            "boundary_verified_at": datetime.now(timezone.utc),
            "boundary_verification_source": "Official map",
            "boundary_geojson": boundary,
        }
        department = {
            "department_id": "DEP1003",
            "department_name": "Public Works Department (PWD)",
            "status": "active",
            "is_active": True,
        }

        for departments, expected_reason in (
            ([], "No active"),
            ([department], "No matching active officer"),
        ):
            complaint_id = ObjectId()
            collections = {
                "complaints_collection": FakeCollection(
                    [
                        {
                            "_id": complaint_id,
                            "category": "pothole",
                            "location": {"latitude": 5, "longitude": 5},
                            "status": "Pending",
                            "assignment_status": PENDING_ASSIGNMENT,
                            "assigned_officer_mongo_id": None,
                            "status_history": [{"status": "Pending"}],
                        }
                    ]
                ),
                "regions_collection": FakeCollection([region]),
                "departments_collection": FakeCollection(departments),
                "officers_collection": FakeCollection([]),
                "users_collection": FakeCollection([]),
            }

            with patch.multiple(complaint_assignment_service, **collections):
                assignment = assign_complaint(complaint_id)

            self.assertEqual(assignment["assignment_status"], PENDING_ASSIGNMENT)
            self.assertIn(expected_reason, assignment["assignment_reason"])
            self.assertIsNone(assignment["assigned_officer_mongo_id"])
            self.assertIsNone(assignment["assigned_officer_id"])
            if departments:
                stored = collections["complaints_collection"].find_one(
                    {"_id": complaint_id}
                )
                self.assertEqual(stored["department_id"], "DEP1003")
                self.assertEqual(
                    stored["department_name"],
                    "Public Works Department (PWD)",
                )

    def test_inactive_officer_is_not_selected(self):
        complaint_id = ObjectId()
        officer_id = ObjectId()
        boundary = {
            "type": "Polygon",
            "coordinates": [
                [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
            ],
        }
        collections = {
            "complaints_collection": FakeCollection(
                [
                    {
                        "_id": complaint_id,
                        "category": "pothole",
                        "location": {"latitude": 5, "longitude": 5},
                        "status": "Pending",
                        "assignment_status": PENDING_ASSIGNMENT,
                        "assigned_officer_mongo_id": None,
                        "status_history": [{"status": "Pending"}],
                    }
                ]
            ),
            "regions_collection": FakeCollection(
                [
                    {
                        "region_id": "REG1001",
                        "region_name": "Vidyagiri",
                        "status": "active",
                        "boundary_verified_by": ObjectId(),
                        "boundary_verified_at": datetime.now(timezone.utc),
                        "boundary_verification_source": "Official map",
                        "boundary_geojson": boundary,
                    }
                ]
            ),
            "departments_collection": FakeCollection(
                [
                    {
                        "department_id": "DEP1003",
                        "department_name": "Public Works Department (PWD)",
                        "status": "active",
                        "is_active": True,
                    }
                ]
            ),
            "officers_collection": FakeCollection(
                [
                    {
                        "_id": officer_id,
                        "officer_id": "OFF1001",
                        "name": "Inactive Officer",
                        "department_id": "DEP1003",
                        "region_id": "REG1001",
                        "status": "inactive",
                    }
                ]
            ),
            "users_collection": FakeCollection([]),
        }

        with (
            patch.multiple(complaint_assignment_service, **collections),
            patch.object(
                complaint_assignment_service,
                "_active_officer_account",
                return_value=True,
            ),
        ):
            assignment = assign_complaint(complaint_id)

        self.assertEqual(assignment["assignment_status"], PENDING_ASSIGNMENT)
        self.assertIsNone(assignment["assigned_officer_mongo_id"])
        self.assertIn("No matching active officer", assignment["assignment_reason"])

    def test_officer_release_is_idempotent_and_reassignment_adds_single_history_event(self):
        complaint_id = ObjectId()
        former_officer_id = ObjectId()
        replacement_officer_id = ObjectId()
        boundary = {
            "type": "Polygon",
            "coordinates": [
                [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
            ],
        }
        complaint = {
            "_id": complaint_id,
            "category": "pothole",
            "location": {"latitude": 5, "longitude": 5},
            "status": "Assigned",
            "assignment_status": ASSIGNED,
            "assigned_officer_mongo_id": former_officer_id,
            "assigned_officer_id": "OFF1001",
            "assigned_officer_name": "Former Officer",
            "department_id": "DEP1003",
            "department_name": "Public Works Department (PWD)",
            "region_id": "REG1001",
            "region_name": "Vidyagiri",
            "assigned_at": datetime.now(timezone.utc),
            "status_history": [
                {"status": "Pending", "remarks": "Complaint submitted."},
                {"status": "Assigned", "remarks": "Initially assigned."},
            ],
        }
        collections = {
            "complaints_collection": FakeCollection([complaint]),
            "regions_collection": FakeCollection(
                [
                    {
                        "region_id": "REG1001",
                        "region_name": "Vidyagiri",
                        "status": "active",
                        "boundary_verified_by": ObjectId(),
                        "boundary_verified_at": datetime.now(timezone.utc),
                        "boundary_verification_source": "Official map",
                        "boundary_geojson": boundary,
                    }
                ]
            ),
            "departments_collection": FakeCollection(
                [
                    {
                        "department_id": "DEP1003",
                        "department_name": "Public Works Department (PWD)",
                        "status": "active",
                        "is_active": True,
                    }
                ]
            ),
            "officers_collection": FakeCollection(
                [
                    {
                        "_id": former_officer_id,
                        "officer_id": "OFF1001",
                        "name": "Former Officer",
                        "department_id": "DEP1003",
                        "region_id": "REG1001",
                        "status": "inactive",
                    },
                    {
                        "_id": replacement_officer_id,
                        "officer_id": "OFF1002",
                        "name": "Replacement Officer",
                        "email": "replacement@example.com",
                        "department_id": "DEP1003",
                        "region_id": "REG1001",
                        "status": "active",
                        "password_hash": "profile-hash",
                    },
                ]
            ),
            "users_collection": FakeCollection([]),
        }

        with (
            patch.multiple(complaint_assignment_service, **collections),
            patch.object(
                complaint_assignment_service,
                "_active_officer_account",
                return_value=True,
            ),
        ):
            released_count = release_officer_complaints(former_officer_id)
            released_again = release_officer_complaints(former_officer_id)
            released_complaint = collections["complaints_collection"].find_one(
                {"_id": complaint_id}
            )
            assignment = reconcile_pending_complaints()
            retry_assignment = reconcile_pending_complaints()

        stored = collections["complaints_collection"].find_one({"_id": complaint_id})
        release_events = [
            event
            for event in stored["status_history"]
            if event.get("event_type") == "assignment_released"
        ]
        assigned_events = [
            event
            for event in stored["status_history"]
            if event.get("status") == "Assigned"
        ]
        self.assertEqual(released_count, 1)
        self.assertEqual(released_again, 0)
        self.assertEqual(released_complaint["status"], "Pending")
        self.assertEqual(released_complaint["assignment_status"], PENDING_ASSIGNMENT)
        self.assertEqual(len(release_events), 1)
        self.assertEqual(release_events[0]["released_officer_mongo_id"], former_officer_id)
        self.assertEqual(assignment, 1)
        self.assertEqual(retry_assignment, 0)
        self.assertEqual(stored["status"], "Assigned")
        self.assertEqual(stored["assigned_officer_mongo_id"], replacement_officer_id)
        self.assertEqual(stored["assigned_officer_id"], "OFF1002")
        self.assertEqual(len(assigned_events), 2)

    def test_already_assigned_complaint_is_not_reassigned_on_retry(self):
        complaint_id = ObjectId()
        assigned_officer_id = ObjectId()
        complaint = {
            "_id": complaint_id,
            "status": "Assigned",
            "assignment_status": ASSIGNED,
            "assigned_officer_mongo_id": assigned_officer_id,
            "assigned_officer_id": "OFF1001",
            "assigned_officer_name": "Current Officer",
            "status_history": [{"status": "Assigned"}],
        }
        collections = {
            "complaints_collection": FakeCollection([complaint]),
        }

        with patch.multiple(complaint_assignment_service, **collections):
            assignment = reconcile_pending_complaints()

        stored = collections["complaints_collection"].find_one(
            {"_id": complaint_id}
        )
        self.assertEqual(assignment, 0)
        self.assertEqual(stored["assigned_officer_mongo_id"], assigned_officer_id)
        self.assertEqual(len(stored["status_history"]), 1)


if __name__ == "__main__":
    unittest.main()
