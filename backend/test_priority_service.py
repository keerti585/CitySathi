import unittest
from unittest.mock import Mock, patch

import requests

from app.services import priority_service


class PriorityServiceTests(unittest.TestCase):
    def setUp(self):
        with priority_service._ROAD_CACHE_LOCK:
            priority_service._ROAD_CACHE.clear()

    def test_explicit_score_thresholds(self):
        cases = [
            ("residential", "Medium", 4, "Medium"),
            ("motorway", "Low", 4, "Medium"),
            ("service", "Low", 2, "Low"),
            ("primary", "High", 6, "High"),
        ]
        for road, severity, score, expected in cases:
            with self.subTest(road=road, severity=severity):
                result = priority_service.calculate_priority(severity, road)
                self.assertEqual(result["priority_score"], score)
                self.assertEqual(result["priority"], expected)

    def test_emergency_overrides_road_score(self):
        result = priority_service.calculate_priority(
            "Low",
            "service",
            emergency=True,
        )
        self.assertEqual(result["priority"], "High")
        self.assertEqual(result["priority_basis"], "emergency_override")

    def test_severity_inference_uses_category_and_description(self):
        self.assertEqual(
            priority_service.infer_severity("Garbage", "small amount")[0],
            "Low",
        )
        self.assertEqual(
            priority_service.infer_severity("Pothole", "medium severity")[0],
            "Medium",
        )
        self.assertEqual(
            priority_service.infer_severity(
                "Water Leakage",
                "severe leak impacting the road",
            )[0],
            "High",
        )

    @patch.object(priority_service.requests, "post")
    def test_nearest_osm_road_uses_road_geometry_and_importance(self, post):
        response = Mock()
        response.json.return_value = {
            "elements": [
                {
                    "tags": {"highway": "residential"},
                    "geometry": [
                        {"lat": 16.0, "lon": 75.0},
                        {"lat": 16.0, "lon": 75.001},
                    ],
                },
                {
                    "tags": {"highway": "primary"},
                    "geometry": [
                        {"lat": 16.0001, "lon": 75.0},
                        {"lat": 16.0001, "lon": 75.001},
                    ],
                },
            ]
        }
        post.return_value = response
        result = priority_service.find_nearest_road(16.0, 75.0005)
        self.assertEqual(result["road_type"], "residential")
        self.assertEqual(result["road_importance"], "Medium")
        self.assertEqual(result["status"], "detected")
        post.assert_called_once()

    @patch.object(priority_service.requests, "post")
    def test_nearby_coordinates_reuse_cached_road_classification(self, post):
        response = Mock()
        response.json.return_value = {"elements": []}
        post.return_value = response
        first = priority_service.find_nearest_road(16.0, 75.0)
        second = priority_service.find_nearest_road(16.000001, 75.000001)
        self.assertEqual(first, second)
        post.assert_called_once()

    @patch.object(priority_service.requests, "post")
    def test_osm_failure_falls_back_to_inferred_severity(self, post):
        post.side_effect = requests.Timeout("timeout")
        result = priority_service.evaluate_complaint_priority(
            category="Garbage",
            description="small local pile",
            latitude=16.0,
            longitude=75.0,
        )
        self.assertEqual(result["road_classification_status"], "unavailable")
        self.assertIsNone(result["road_type"])
        self.assertEqual(result["priority"], "Low")
        self.assertEqual(result["priority_basis"], "severity_fallback")

    @patch.object(priority_service.requests, "post")
    def test_missing_coordinates_skip_osm_request(self, post):
        result = priority_service.evaluate_complaint_priority(
            category="Pothole",
            description="",
        )
        post.assert_not_called()
        self.assertEqual(
            result["road_classification_status"],
            "missing_coordinates",
        )
        self.assertEqual(result["priority"], "Medium")

    @patch.object(priority_service.requests, "post")
    def test_emergency_accident_overrides_minor_road(self, post):
        response = Mock()
        response.json.return_value = {
            "elements": [
                {
                    "tags": {"highway": "service"},
                    "geometry": [
                        {"lat": 16.0, "lon": 75.0},
                        {"lat": 16.0, "lon": 75.001},
                    ],
                }
            ]
        }
        post.return_value = response
        result = priority_service.evaluate_complaint_priority(
            category="Pothole",
            description="A vehicle accident on this minor road",
            latitude=16.0,
            longitude=75.0005,
        )
        self.assertEqual(result["road_type"], "service")
        self.assertTrue(result["is_emergency"])
        self.assertEqual(result["priority"], "High")


if __name__ == "__main__":
    unittest.main()
