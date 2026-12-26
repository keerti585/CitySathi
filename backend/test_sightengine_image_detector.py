import os
import unittest
from unittest.mock import Mock, patch

import requests

from app.ai import sightengine_image_detector


class SightengineImageDetectorTests(unittest.TestCase):
    def _detect_with_score(self, score):
        response = Mock()
        response.json.return_value = {"type": {"ai_generated": score}}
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

    def test_timeout_returns_unavailable_review_required_analysis(self):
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
                side_effect=requests.Timeout("secret must not be returned"),
            ),
        ):
            result = sightengine_image_detector.detect_ai_generated_image(
                b"image-bytes",
                "image/png",
            )

        self.assertFalse(result["success"])
        self.assertNotIn("test-secret", str(result))
        self.assertEqual(
            sightengine_image_detector.build_ai_image_analysis(result),
            {
                "provider": "Sightengine",
                "ai_generated_score": None,
                "classification": "unavailable",
                "review_required": True,
                "verification_status": "unavailable",
            },
        )

    def test_api_failure_is_unavailable_without_exposing_credentials(self):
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
                side_effect=requests.HTTPError("test-secret"),
            ),
        ):
            result = sightengine_image_detector.detect_ai_generated_image(
                b"image-bytes",
                "image/png",
            )

        self.assertFalse(result["success"])
        self.assertEqual(result["classification"], "unavailable")
        self.assertNotIn("test-secret", str(result))


if __name__ == "__main__":
    unittest.main()
