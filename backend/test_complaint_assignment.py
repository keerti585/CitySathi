import unittest

from app.services.complaint_assignment_service import (
    category_label,
    normalize_category,
    point_in_boundary,
    resolve_department,
    resolve_region,
)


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

    def test_region_resolution_requires_one_active_boundary_match(self):
        region = {
            "region_id": "REG1001",
            "region_name": "Central",
            "status": "active",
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

    def test_department_resolution_requires_one_active_match(self):
        department = {
            "department_id": "DEP1001",
            "department_name": "Water Supply",
            "status": "active",
        }

        matched, reason = resolve_department("water_leakage", [department])
        self.assertEqual(matched["department_id"], "DEP1001")
        self.assertEqual(reason, "")

        missing, reason = resolve_department("water_leakage", [])
        self.assertIsNone(missing)
        self.assertIn("No active", reason)


if __name__ == "__main__":
    unittest.main()
