import unittest

from app.services.complaint_assignment_service import (
    department_for_category,
    departments_match,
    normalize_key,
)


class ComplaintAssignmentMappingTests(unittest.TestCase):
    def test_required_categories_map_to_the_expected_department(self):
        examples = {
            "Garbage": "Sanitation",
            "Waste Collection": "Sanitation",
            "Garbage_Overflow": "Sanitation",
            "Pothole": "PWD",
            "Road-Damage": "PWD",
            "Broken/Damaged Streetlight": "Streetlight",
            "ELECTRICAL_ISSUES": "Streetlight",
            "Water Leakage": "Water Supply",
            "water-supply-issues": "Water Supply",
        }
        for category, expected in examples.items():
            with self.subTest(category=category):
                self.assertEqual(department_for_category(category), expected)

    def test_department_aliases_are_equivalent(self):
        self.assertTrue(departments_match("Public Works", "PWD"))
        self.assertTrue(departments_match("Waste-Management", "Sanitation"))
        self.assertTrue(departments_match("Electrical", "Streetlight"))
        self.assertFalse(departments_match("PWD", "Water Supply"))

    def test_normalization_ignores_case_spaces_underscores_and_hyphens(self):
        self.assertEqual(normalize_key("Old_Bagalkote"), "oldbagalkote")
        self.assertEqual(normalize_key("OLD-BAGALKOTE"), "oldbagalkote")


if __name__ == "__main__":
    unittest.main()
