import base64
import io
import unittest
from unittest.mock import MagicMock, patch

import requests
from pydantic import ValidationError

from PIL import Image

from app.ai import issue_detector
from app.routes import citizen_complaint_routes
from app.services import complaint_service


def image_data_url():
    buffer = io.BytesIO()
    Image.new("RGB", (2, 2), color="white").save(buffer, format="PNG")
    encoded = base64.b64encode(buffer.getvalue()).decode("ascii")
    return f"data:image/png;base64,{encoded}"


class CitizenComplaintAIDetectionTests(unittest.TestCase):
    def setUp(self):
        with citizen_complaint_routes._reverse_geocode_cache_lock:
            citizen_complaint_routes._reverse_geocode_cache.clear()
        self.body = citizen_complaint_routes.CitizenComplaintCreateRequest(
            category="Pothole",
            location="Main Street",
            image_data=image_data_url(),
            detected_issue="client-forged-label",
            confidence=0.99,
        )
        self.citizen = {
            "id": "citizen-1",
            "name": "Citizen",
            "email": "citizen@example.test",
        }

    def submit_with_detection(self, detection):
        detector_patch = (
            patch.object(citizen_complaint_routes, "detect_issue", side_effect=detection)
            if isinstance(detection, Exception)
            else patch.object(citizen_complaint_routes, "detect_issue", return_value=detection)
        )
        with (
            patch.object(
                citizen_complaint_routes.complaint_service,
                "create_complaint",
                return_value={"complaint_id": "CMP-test"},
            ) as create_complaint,
            detector_patch,
        ):
            result = citizen_complaint_routes.submit_complaint(self.body, self.citizen)
        return result, create_complaint

    def test_detector_failure_does_not_block_complaint_submission(self):
        result, create_complaint = self.submit_with_detection(
            RuntimeError("model unavailable")
        )

        self.assertEqual(result["complaint_id"], "CMP-test")
        arguments = create_complaint.call_args.kwargs
        self.assertIsNone(arguments["ai_category"])
        self.assertIsNone(arguments["detected_issue"])
        self.assertIsNone(arguments["confidence"])

    def test_gps_submission_without_reverse_geocoded_address_is_allowed(self):
        body = citizen_complaint_routes.CitizenComplaintCreateRequest(
            category="Pothole",
            location="",
            latitude=16.1778,
            longitude=75.6961,
        )
        with patch.object(
            citizen_complaint_routes.complaint_service,
            "create_complaint",
            return_value={"complaint_id": "CMP-test"},
        ) as create_complaint:
            result = citizen_complaint_routes.submit_complaint(body, self.citizen)

        self.assertEqual(result["complaint_id"], "CMP-test")
        self.assertEqual(create_complaint.call_args.kwargs["location"], "")
        self.assertEqual(
            create_complaint.call_args.kwargs["latitude"],
            16.1778,
        )

    def test_server_detection_is_used_instead_of_client_detection_fields(self):
        result, create_complaint = self.submit_with_detection(
            {
                "success": True,
                "category": "garbage",
                "detected_issue": "overflowing bin",
                "confidence": 0.87,
            }
        )

        self.assertEqual(result["complaint_id"], "CMP-test")
        arguments = create_complaint.call_args.kwargs
        self.assertEqual(arguments["ai_category"], "garbage")
        self.assertEqual(arguments["detected_issue"], "overflowing bin")
        self.assertEqual(arguments["confidence"], 0.87)

    def test_invalid_server_category_is_not_saved_as_ai_result(self):
        _, create_complaint = self.submit_with_detection(
            {
                "success": True,
                "category": "unconfigured-department",
                "detected_issue": "unknown label",
                "confidence": 0.99,
            }
        )

        arguments = create_complaint.call_args.kwargs
        self.assertIsNone(arguments["ai_category"])
        self.assertIsNone(arguments["detected_issue"])
        self.assertIsNone(arguments["confidence"])

    def test_verified_gps_address_is_passed_to_complaint_creation(self):
        verified_address = "Vidyagiri, Bagalkot, Karnataka, India"
        body = citizen_complaint_routes.CitizenComplaintCreateRequest(
            category="Pothole",
            location=verified_address,
            latitude=16.1778,
            longitude=75.6961,
            image_data=image_data_url(),
        )
        detection = {
            "success": True,
            "category": "pothole",
            "detected_issue": "potholes",
            "confidence": 0.9,
        }
        with (
            patch.object(citizen_complaint_routes, "detect_issue", return_value=detection),
            patch.object(
                citizen_complaint_routes,
                "_reverse_geocode_address",
                return_value=verified_address,
            ),
            patch.object(
                citizen_complaint_routes.complaint_service,
                "create_complaint",
                return_value={"complaint_id": "CMP-test"},
            ) as create_complaint,
        ):
            result = citizen_complaint_routes.submit_complaint(body, self.citizen)

        self.assertEqual(result["complaint_id"], "CMP-test")
        arguments = create_complaint.call_args.kwargs
        self.assertEqual(arguments["verified_location"], verified_address)
        self.assertIsNone(arguments["location_verification_reason"])

    def test_inconsistent_address_is_saved_without_verified_location(self):
        body = citizen_complaint_routes.CitizenComplaintCreateRequest(
            category="Pothole",
            location="Vidyagiri, Bagalkot",
            latitude=16.1778,
            longitude=75.6961,
            image_data=image_data_url(),
        )
        detection = {
            "success": True,
            "category": "pothole",
            "detected_issue": "potholes",
            "confidence": 0.9,
        }
        with (
            patch.object(citizen_complaint_routes, "detect_issue", return_value=detection),
            patch.object(
                citizen_complaint_routes,
                "_reverse_geocode_address",
                return_value="Mudhola, Bagalkot, Karnataka, India",
            ),
            patch.object(
                citizen_complaint_routes.complaint_service,
                "create_complaint",
                return_value={"complaint_id": "CMP-test"},
            ) as create_complaint,
        ):
            result = citizen_complaint_routes.submit_complaint(body, self.citizen)

        self.assertEqual(result["complaint_id"], "CMP-test")
        arguments = create_complaint.call_args.kwargs
        self.assertIsNone(arguments["verified_location"])
        self.assertEqual(
            arguments["location_verification_reason"],
            "location_address_mismatch",
        )

    def test_address_verification_normalizes_case_whitespace_and_punctuation(self):
        verified_address = "Vidyagiri, Bagalkot"
        with patch.object(
            citizen_complaint_routes,
            "_reverse_geocode_address",
            return_value=verified_address,
        ):
            result = citizen_complaint_routes._verify_location_address(
                "  VIDYAGIRI,,   BAGALKOT! ",
                16.1778,
                75.6961,
            )

        self.assertEqual(result, (verified_address, None))

    def test_reverse_geocoding_timeout_does_not_block_submission(self):
        body = citizen_complaint_routes.CitizenComplaintCreateRequest(
            category="Pothole",
            location="Vidyagiri, Bagalkot",
            latitude=16.1778,
            longitude=75.6961,
            image_data=image_data_url(),
        )
        detection = {
            "success": True,
            "category": "pothole",
            "detected_issue": "potholes",
            "confidence": 0.9,
        }
        with (
            patch.object(citizen_complaint_routes, "detect_issue", return_value=detection),
            patch.object(
                citizen_complaint_routes.requests,
                "get",
                side_effect=requests.Timeout("geocoder timed out"),
            ) as reverse_request,
            patch.object(
                citizen_complaint_routes.complaint_service,
                "create_complaint",
                return_value={"complaint_id": "CMP-test"},
            ) as create_complaint,
        ):
            result = citizen_complaint_routes.submit_complaint(body, self.citizen)

        self.assertEqual(result["complaint_id"], "CMP-test")
        arguments = create_complaint.call_args.kwargs
        self.assertIsNone(arguments["verified_location"])
        self.assertEqual(
            arguments["location_verification_reason"],
            "location_verification_unavailable",
        )
        reverse_request.assert_called_once()
        self.assertEqual(
            reverse_request.call_args.kwargs["timeout"],
            citizen_complaint_routes.REVERSE_GEOCODE_TIMEOUT_SECONDS,
        )

    def test_reverse_geocode_result_is_cached_for_repeated_coordinates(self):
        response = MagicMock()
        response.json.return_value = {
            "display_name": "Vidyagiri, Bagalkot, Karnataka, India"
        }
        with patch.object(
            citizen_complaint_routes.requests,
            "get",
            return_value=response,
        ) as reverse_request:
            first = citizen_complaint_routes._reverse_geocode_address(
                16.1778,
                75.6961,
            )
            second = citizen_complaint_routes._reverse_geocode_address(
                16.1778,
                75.6961,
            )

        self.assertEqual(first, second)
        reverse_request.assert_called_once()

    def test_missing_gps_and_invalid_coordinate_ranges_are_rejected_safely(self):
        self.assertEqual(
            citizen_complaint_routes._verify_location_address(
                "Vidyagiri, Bagalkot",
                None,
                None,
            ),
            (None, "gps_location_required"),
        )
        with self.assertRaises(ValidationError):
            citizen_complaint_routes.CitizenComplaintCreateRequest(
                category="Pothole",
                location="Vidyagiri, Bagalkot",
                latitude=91,
                longitude=75.6961,
            )
        with self.assertRaises(ValidationError):
            citizen_complaint_routes.CitizenComplaintCreateRequest(
                category="Pothole",
                location="Vidyagiri, Bagalkot",
                latitude=float("nan"),
                longitude=75.6961,
            )

    def test_my_reports_query_keeps_each_citizens_duplicate_record(self):
        class Cursor:
            def sort(self, *_):
                return self

            def skip(self, *_):
                return self

            def limit(self, *_):
                return self

            def __iter__(self):
                return iter(
                    [
                        {
                            "complaint_id": "CMP-duplicate",
                            "citizen_id": "citizen-1",
                            "is_duplicate": True,
                        }
                    ]
                )

        with (
            patch.object(
                complaint_service,
                "ensure_complaint_indexes",
            ),
            patch.object(
                complaint_service.complaints_collection,
                "find",
                return_value=Cursor(),
            ) as find_complaints,
            patch.object(
                complaint_service,
                "serialize_complaint",
                side_effect=lambda document: document,
            ),
        ):
            reports = citizen_complaint_routes.list_my_complaints(
                1,
                100,
                self.citizen,
            )

        self.assertEqual(len(reports), 1)
        self.assertEqual(reports[0]["complaint_id"], "CMP-duplicate")
        self.assertTrue(reports[0]["is_duplicate"])
        find_complaints.assert_called_once_with(
            {"citizen_id": "citizen-1"},
            {"photo": 0},
        )

    def test_detector_model_is_loaded_once_and_cached(self):
        previous_model = issue_detector._model
        issue_detector._model = None
        self.addCleanup(setattr, issue_detector, "_model", previous_model)
        loaded_model = object()

        with patch.object(issue_detector, "_load_model", return_value=loaded_model) as load_model:
            self.assertIs(issue_detector._get_model(), loaded_model)
            self.assertIs(issue_detector._get_model(), loaded_model)

        load_model.assert_called_once_with()

    def test_create_complaint_persists_server_ai_result(self):
        with patch.object(
            complaint_service, "ensure_complaint_indexes"
        ), patch.object(
            complaint_service, "_set_automatic_assignment"
        ), patch.object(
            complaint_service.complaints_collection,
            "insert_one",
        ) as insert_one:
            result = complaint_service.create_complaint(
                citizen_id="citizen-1",
                citizen_name="Citizen",
                citizen_email="citizen@example.test",
                category="Pothole",
                location="Main Street",
                description="Road damage",
                latitude=None,
                longitude=None,
                gps_accuracy=None,
                location_source="manual",
                image_data=None,
                ai_category="pothole",
                detected_issue="potholes",
                confidence=0.92,
            )

        stored = insert_one.call_args.args[0]
        self.assertEqual(stored["ai_category"], "pothole")
        self.assertEqual(result["ai_category"], "pothole")


if __name__ == "__main__":
    unittest.main()
