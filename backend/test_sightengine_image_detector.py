import os
import unittest
from unittest.mock import Mock, patch

import requests

from app.ai import sightengine_image_detector


class SightengineImageDetectorTests(unittest.TestCase):
    def setUp(self):
        with sightengine_image_detector._result_cache_lock:
            sightengine_image_detector._result_cache.clear()

    def _detect_with_score(self, score):
        response = Mock(status_code=200)
        response.json.return_value = {
            "status": "success",
            "type": {"ai_generated": score},
        }
        with (
            patch.dict(
                os.environ,
                {
                    "SIGHTENGINE_API_USER": "test-user",
                    "SIGHTENGINE_API_SECRET": "test-secret",
                },
            ),
            patch.object(
                sightengine_image_detector.requests,
                "post",
                return_value=response,
            ) as post,
        ):
            result = sightengine_image_detector.detect_ai_generated_image(
                b"image-bytes",
                "image/jpeg",
            )
        return result, post

    def test_score_at_threshold_is_ai_generated_and_requires_review(self):
        result, post = self._detect_with_score(0.80)

        self.assertTrue(result["success"])
        self.assertEqual(result["ai_generated_score"], 0.80)
        self.assertEqual(result["classification"], "ai_generated")
        self.assertTrue(
            sightengine_image_detector.build_ai_image_analysis(result)[
                "review_required"
            ]
        )
        self.assertEqual(
            post.call_args.kwargs["files"]["media"],
            ("image", b"image-bytes", "image/jpeg"),
        )

    def test_score_below_threshold_is_likely_real_without_review(self):
        result, _ = self._detect_with_score(0.79)

        self.assertTrue(result["success"])
        self.assertEqual(result["classification"], "likely_real")
        self.assertFalse(
            sightengine_image_detector.build_ai_image_analysis(result)[
                "review_required"
            ]
        )

    def test_missing_credentials_are_explicit_and_do_not_make_a_request(self):
        with (
            patch.dict(
                os.environ,
                {
                    "SIGHTENGINE_API_USER": "",
                    "SIGHTENGINE_API_SECRET": "",
                },
            ),
            patch.object(sightengine_image_detector.requests, "post") as post,
        ):
            result = sightengine_image_detector.detect_ai_generated_image(
                b"image-bytes",
                "image/png",
            )

        self.assertEqual(result["classification"], "unavailable")
        self.assertEqual(result["failure_category"], "missing_credentials")
        self.assertIn("SIGHTENGINE_API_USER", result["reason"])
        self.assertIn("SIGHTENGINE_API_SECRET", result["reason"])
        post.assert_not_called()

    def test_http_authentication_and_quota_errors_are_distinguished(self):
        for status_code, expected_category in (
            (401, "authentication"),
            (403, "authentication"),
            (402, "quota"),
            (429, "quota"),
            (408, "timeout"),
            (503, "provider_error"),
        ):
            with self.subTest(status_code=status_code):
                response = Mock(status_code=status_code)
                with (
                    patch.dict(
                        os.environ,
                        {
                            "SIGHTENGINE_API_USER": "test-user",
                            "SIGHTENGINE_API_SECRET": "test-secret",
                        },
                    ),
                    patch.object(
                        sightengine_image_detector.requests,
                        "post",
                        return_value=response,
                    ),
                ):
                    result = sightengine_image_detector.detect_ai_generated_image(
                        f"image-{status_code}".encode(),
                        "image/png",
                    )

                self.assertEqual(result["classification"], "unavailable")
                self.assertEqual(result["failure_category"], expected_category)
                self.assertNotIn("test-secret", str(result))

    def test_quota_error_in_successful_http_response_is_classified(self):
        response = Mock(status_code=200)
        response.json.return_value = {
            "status": "failure",
            "error": {"type": "usage_limit_reached"},
        }
        with (
            patch.dict(
                os.environ,
                {
                    "SIGHTENGINE_API_USER": "test-user",
                    "SIGHTENGINE_API_SECRET": "test-secret",
                },
            ),
            patch.object(
                sightengine_image_detector.requests,
                "post",
                return_value=response,
            ),
        ):
            result = sightengine_image_detector.detect_ai_generated_image(
                b"quota-api-error",
                "image/png",
            )

        self.assertEqual(result["failure_category"], "quota")
        self.assertEqual(result["classification"], "unavailable")
        self.assertNotIn("test-secret", str(result))

    def test_timeout_and_network_errors_are_unavailable(self):
        for exception, expected_category in (
            (requests.Timeout("private details"), "timeout"),
            (requests.ConnectionError("private details"), "network"),
        ):
            with self.subTest(exception=type(exception).__name__):
                with (
                    patch.dict(
                        os.environ,
                        {
                            "SIGHTENGINE_API_USER": "test-user",
                            "SIGHTENGINE_API_SECRET": "test-secret",
                        },
                    ),
                    patch.object(
                        sightengine_image_detector.requests,
                        "post",
                        side_effect=exception,
                    ),
                ):
                    result = sightengine_image_detector.detect_ai_generated_image(
                        f"image-{expected_category}".encode(),
                        "image/png",
                    )

                self.assertEqual(result["failure_category"], expected_category)
                self.assertEqual(result["classification"], "unavailable")
                self.assertNotIn("private details", str(result))
                self.assertNotIn("test-secret", str(result))
                self.assertEqual(
                    sightengine_image_detector.build_ai_image_analysis(result)[
                        "verification_status"
                    ],
                    "unavailable",
                )

    def test_invalid_api_response_is_unavailable(self):
        response = Mock(status_code=200)
        response.json.return_value = {"status": "success", "type": {}}
        with (
            patch.dict(
                os.environ,
                {
                    "SIGHTENGINE_API_USER": "test-user",
                    "SIGHTENGINE_API_SECRET": "test-secret",
                },
            ),
            patch.object(
                sightengine_image_detector.requests,
                "post",
                return_value=response,
            ),
        ):
            result = sightengine_image_detector.detect_ai_generated_image(
                b"image-bytes",
                "image/png",
            )

        self.assertEqual(result["failure_category"], "invalid_response")
        self.assertEqual(result["classification"], "unavailable")

    def test_successful_result_is_reused_for_the_same_image(self):
        response = Mock(status_code=200)
        response.json.return_value = {
            "status": "success",
            "type": {"ai_generated": 0.24},
        }
        with (
            patch.dict(
                os.environ,
                {
                    "SIGHTENGINE_API_USER": "test-user",
                    "SIGHTENGINE_API_SECRET": "test-secret",
                },
            ),
            patch.object(
                sightengine_image_detector.requests,
                "post",
                return_value=response,
            ) as post,
        ):
            first = sightengine_image_detector.detect_ai_generated_image(
                b"same-image",
                "image/png",
            )
            second = sightengine_image_detector.detect_ai_generated_image(
                b"same-image",
                "image/png",
            )

        self.assertEqual(first, second)
        post.assert_called_once()

    def test_failure_result_is_reused_until_explicit_retry(self):
        unavailable = Mock(status_code=429)
        available = Mock(status_code=200)
        available.json.return_value = {
            "status": "success",
            "type": {"ai_generated": 0.24},
        }
        with (
            patch.dict(
                os.environ,
                {
                    "SIGHTENGINE_API_USER": "test-user",
                    "SIGHTENGINE_API_SECRET": "test-secret",
                },
            ),
            patch.object(
                sightengine_image_detector.requests,
                "post",
                side_effect=(unavailable, available),
            ) as post,
        ):
            first = sightengine_image_detector.detect_ai_generated_image(
                b"retry-image",
                "image/png",
            )
            second = sightengine_image_detector.detect_ai_generated_image(
                b"retry-image",
                "image/png",
            )
            retried = sightengine_image_detector.detect_ai_generated_image(
                b"retry-image",
                "image/png",
                force_refresh=True,
            )

        self.assertEqual(first["failure_category"], "quota")
        self.assertEqual(second["failure_category"], "quota")
        self.assertEqual(retried["classification"], "likely_real")
        self.assertEqual(post.call_count, 2)


if __name__ == "__main__":
    unittest.main()
