import asyncio
import httpx
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from app.ai import gemini_image_classifier
from app.ai import sightengine_image_detector
from app.services import memory_admission


class MemoryAdmissionTests(unittest.IsolatedAsyncioTestCase):
    async def test_global_admission_bounds_concurrent_operations(self):
        original = memory_admission._global_memory_slots
        original_timeout = memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS
        memory_admission._global_memory_slots = asyncio.Semaphore(2)
        memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = 1
        active = 0
        peak = 0
        release = asyncio.Event()

        async def operation():
            nonlocal active, peak
            async with memory_admission.admit_memory_operation():
                active += 1
                peak = max(peak, active)
                await release.wait()
                active -= 1

        try:
            tasks = [asyncio.create_task(operation()) for _ in range(6)]
            await asyncio.sleep(0.02)
            self.assertEqual(peak, 2)
            release.set()
            await asyncio.gather(*tasks)
            self.assertEqual(peak, 2)
        finally:
            release.set()
            memory_admission._global_memory_slots = original
            memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = original_timeout

    async def test_admission_permit_released_after_exception_and_cancellation(self):
        original = memory_admission._global_memory_slots
        memory_admission._global_memory_slots = asyncio.Semaphore(1)

        async def hold_until_cancelled():
            async with memory_admission.admit_memory_operation():
                await asyncio.Event().wait()

        try:
            with self.assertRaisesRegex(RuntimeError, "operation failed"):
                async with memory_admission.admit_memory_operation():
                    raise RuntimeError("operation failed")

            task = asyncio.create_task(hold_until_cancelled())
            await asyncio.sleep(0)
            task.cancel()
            with self.assertRaises(asyncio.CancelledError):
                await task

            async with memory_admission.admit_memory_operation():
                pass
        finally:
            memory_admission._global_memory_slots = original

    async def test_global_admission_timeout_releases_available_slots(self):
        original = memory_admission._global_memory_slots
        original_timeout = memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS
        memory_admission._global_memory_slots = asyncio.Semaphore(1)
        memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = 0.01
        try:
            async with memory_admission.admit_memory_operation():
                with self.assertRaises(memory_admission.MemoryAdmissionUnavailable):
                    async with memory_admission.admit_memory_operation():
                        pass

            async with memory_admission.admit_memory_operation():
                pass
        finally:
            memory_admission._global_memory_slots = original
            memory_admission.GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS = original_timeout

    async def test_guard_returns_http_503_on_admission_timeout(self):
        with (
            patch.object(
                memory_admission,
                "_global_memory_slots",
                asyncio.Semaphore(1),
            ) as slots,
            patch.object(
                memory_admission,
                "GLOBAL_MEMORY_ADMISSION_TIMEOUT_SECONDS",
                0.01,
            ),
        ):
            async with memory_admission.admit_memory_operation():
                with self.assertRaises(memory_admission.MemoryAdmissionUnavailable):
                    async with memory_admission.admit_memory_operation():
                        pass


class ProviderConcurrencyTests(unittest.TestCase):
    def test_gemini_http_options_configure_sdk_timeout(self):
        with patch.object(gemini_image_classifier.genai, "Client") as client_factory:
            gemini_image_classifier._create_client("test-api-key")

        http_options = client_factory.call_args.kwargs["http_options"]
        self.assertEqual(
            http_options.timeout,
            gemini_image_classifier.GEMINI_REQUEST_TIMEOUT_MS,
        )

    def test_gemini_slots_release_after_exception(self):
        original_slots = gemini_image_classifier._gemini_slots
        original_client = gemini_image_classifier.client
        gemini_image_classifier._gemini_slots = __import__("threading").BoundedSemaphore(1)
        try:
            gemini_image_classifier.client = object()
            gemini_image_classifier.client = type(
                "Client",
                (),
                {
                    "models": type(
                        "Models",
                        (),
                        {
                            "generate_content": lambda *_args, **_kwargs: (
                                (_ for _ in ()).throw(RuntimeError("provider failure"))
                            )
                        },
                    )()
                },
            )()
            gemini_image_classifier._result_cache.clear()
            result = gemini_image_classifier.classify_civic_image(
                b"gemini-concurrency-image",
                "image/png",
            )
            self.assertFalse(result["success"])
            self.assertTrue(
                gemini_image_classifier._gemini_slots.acquire(timeout=0.01)
            )
            gemini_image_classifier._gemini_slots.release()
        finally:
            gemini_image_classifier._gemini_slots = original_slots
            gemini_image_classifier.client = original_client

    def test_gemini_request_timeout_keeps_existing_failure_result_and_releases_slot(self):
        original_slots = gemini_image_classifier._gemini_slots
        original_client = gemini_image_classifier.client
        gemini_image_classifier._gemini_slots = __import__("threading").BoundedSemaphore(1)
        gemini_image_classifier._result_cache.clear()
        gemini_image_classifier.client = SimpleNamespace(
            models=SimpleNamespace(
                generate_content=unittest.mock.Mock(
                    side_effect=httpx.ReadTimeout("request timed out"),
                )
            )
        )
        try:
            result = gemini_image_classifier.classify_civic_image(
                b"gemini-timeout-image",
                "image/png",
            )

            self.assertEqual(
                result,
                {
                    "success": False,
                    "message": "Gemini image classification failed.",
                },
            )
            self.assertTrue(
                gemini_image_classifier._gemini_slots.acquire(timeout=0.01)
            )
            gemini_image_classifier._gemini_slots.release()
        finally:
            gemini_image_classifier._gemini_slots = original_slots
            gemini_image_classifier.client = original_client
            gemini_image_classifier._result_cache.clear()

    def test_sightengine_slot_releases_after_request_exception(self):
        import requests

        original_slots = sightengine_image_detector._sightengine_slots
        sightengine_image_detector._sightengine_slots = __import__("threading").BoundedSemaphore(1)
        try:
            sightengine_image_detector._result_cache.clear()
            with (
                unittest.mock.patch.dict(
                    "os.environ",
                    {
                        "SIGHTENGINE_API_USER": "test-user",
                        "SIGHTENGINE_API_SECRET": "test-secret",
                    },
                ),
                patch.object(
                    sightengine_image_detector.requests,
                    "post",
                    side_effect=requests.ConnectionError("offline"),
                ),
            ):
                result = sightengine_image_detector.detect_ai_generated_image(
                    b"sightengine-concurrency-image",
                    "image/png",
                )
            self.assertFalse(result["success"])
            self.assertTrue(
                sightengine_image_detector._sightengine_slots.acquire(timeout=0.01)
            )
            sightengine_image_detector._sightengine_slots.release()
        finally:
            sightengine_image_detector._sightengine_slots = original_slots


class GeminiCacheTests(unittest.TestCase):
    def setUp(self):
        gemini_image_classifier._result_cache.clear()

    def tearDown(self):
        gemini_image_classifier._result_cache.clear()

    def test_cache_bounds_entries(self):
        original = gemini_image_classifier.RESULT_CACHE_MAX_ENTRIES
        gemini_image_classifier.RESULT_CACHE_MAX_ENTRIES = 2
        try:
            for index in range(3):
                key = (bytes([index]), bytes([index]))
                gemini_image_classifier._cache_result(
                    key,
                    {
                        "success": True,
                        "classification": "civic",
                        "reason": "pothole visible",
                        "confidence": 0.9,
                    },
                )
            self.assertLessEqual(
                len(gemini_image_classifier._result_cache),
                2,
            )
        finally:
            gemini_image_classifier.RESULT_CACHE_MAX_ENTRIES = original

    def test_cache_skips_entries_over_serialized_size_limit(self):
        key = (b"large-result", b"config")
        result = {
            "success": True,
            "classification": "civic",
            "reason": "x" * (gemini_image_classifier.MAX_RESULT_CACHE_ENTRY_BYTES + 1),
            "confidence": 0.9,
        }

        gemini_image_classifier._cache_result(key, result)

        self.assertNotIn(key, gemini_image_classifier._result_cache)

    def test_cache_expiration(self):
        key = (b"image", b"config")
        gemini_image_classifier._cache_result(
            key,
            {
                "success": True,
                "classification": "civic",
                "reason": "pothole visible",
                "confidence": 0.9,
            },
        )
        with gemini_image_classifier._result_cache_lock:
            expires_at, result = gemini_image_classifier._result_cache[key]
            gemini_image_classifier._result_cache[key] = (
                expires_at - gemini_image_classifier.RESULT_CACHE_TTL_SECONDS - 1,
                result,
            )
        self.assertIsNone(gemini_image_classifier._get_cached_result(key))
