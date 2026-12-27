import base64
from io import BytesIO
import unittest
from unittest.mock import Mock, patch

from app.ai import ai_routes
from app.main import app
from app.routes import citizen_complaint_routes, complaint_routes
from app.services import complaint_service
from app.services.upload_limits import (
    MAX_BASE64_IMAGE_BYTES,
    MAX_IMAGE_BYTES,
    MAX_IMAGE_DATA_URL_BYTES,
    MAX_JSON_REQUEST_BYTES,
    MAX_MULTIPART_REQUEST_BYTES,
    ImageTooLargeError,
    RequestBodyLimitMiddleware,
)
from PIL import Image


async def invoke_asgi(
    application,
    *,
    path,
    body_chunks,
    headers,
    method="POST",
):
    sent = []
    chunk_index = 0

    async def receive():
        nonlocal chunk_index
        if chunk_index >= len(body_chunks):
            return {"type": "http.disconnect"}
        body = body_chunks[chunk_index]
        chunk_index += 1
        return {
            "type": "http.request",
            "body": body,
            "more_body": chunk_index < len(body_chunks),
        }

    async def send(message):
        sent.append(message)

    await application(
        {
            "type": "http",
            "asgi": {"version": "3.0", "spec_version": "2.3"},
            "http_version": "1.1",
            "method": method,
            "scheme": "http",
            "path": path,
            "raw_path": path.encode("ascii"),
            "query_string": b"",
            "headers": headers,
            "client": ("test", 123),
            "server": ("test", 80),
        },
        receive,
        send,
    )
    response_start = next(
        message
        for message in sent
        if message["type"] == "http.response.start"
    )
    response_body = b"".join(
        message.get("body", b"")
        for message in sent
        if message["type"] == "http.response.body"
    )
    return response_start["status"], response_body


class UploadLimitTests(unittest.IsolatedAsyncioTestCase):
    def test_base64_decoder_accepts_exactly_five_mib(self):
        contents = b"x" * MAX_IMAGE_BYTES
        encoded = base64.b64encode(contents).decode("ascii")
        self.assertEqual(len(encoded), MAX_BASE64_IMAGE_BYTES)

        content_type, decoded = complaint_service.decode_image_data(
            f"data:image/png;base64,{encoded}"
        )

        self.assertEqual(content_type, "image/png")
        self.assertEqual(len(decoded), MAX_IMAGE_BYTES)

    def test_base64_decoder_rejects_oversize_before_decoding(self):
        encoded = base64.b64encode(
            b"x" * (MAX_IMAGE_BYTES + 1)
        ).decode("ascii")

        with (
            patch.object(
                complaint_service.base64,
                "b64decode",
            ) as decode,
            self.assertRaises(ImageTooLargeError),
        ):
            complaint_service.decode_image_data(
                f"data:image/png;base64,{encoded}"
            )

        decode.assert_not_called()

    def test_base64_decoder_rejects_malformed_data(self):
        with self.assertRaisesRegex(ValueError, "valid base64"):
            complaint_service.decode_image_data(
                "data:image/png;base64,not-valid!"
            )

    async def test_request_middleware_accepts_exact_multipart_body_limit(self):
        async def consume_body(scope, receive, send):
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                if not message.get("more_body", False):
                    break
            await send(
                {
                    "type": "http.response.start",
                    "status": 204,
                    "headers": [],
                }
            )
            await send(
                {
                    "type": "http.response.body",
                    "body": b"",
                    "more_body": False,
                }
            )

        middleware = RequestBodyLimitMiddleware(consume_body)
        body = b"x" * MAX_MULTIPART_REQUEST_BYTES
        status, _ = await invoke_asgi(
            middleware,
            path="/api/ai/detect",
            body_chunks=[body],
            headers=[
                (b"content-type", b"multipart/form-data; boundary=test"),
                (b"content-length", str(len(body)).encode("ascii")),
            ],
        )

        self.assertEqual(status, 204)

    async def test_oversized_resolution_patch_body_is_rejected(self):
        status, response_body = await invoke_asgi(
            app,
            path="/api/complaints/officer/CI000045/status",
            method="PATCH",
            body_chunks=[],
            headers=[
                (b"content-type", b"multipart/form-data; boundary=test"),
                (
                    b"content-length",
                    str(MAX_MULTIPART_REQUEST_BYTES + 1).encode("ascii"),
                ),
            ],
        )

        self.assertEqual(status, 413)
        self.assertIn(b"maximum allowed size", response_body)

    async def test_resolution_patch_multipart_body_within_limit_is_passed(self):
        async def consume_body(scope, receive, send):
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                if not message.get("more_body", False):
                    break
            await send(
                {
                    "type": "http.response.start",
                    "status": 204,
                    "headers": [],
                }
            )
            await send(
                {
                    "type": "http.response.body",
                    "body": b"",
                    "more_body": False,
                }
            )

        middleware = RequestBodyLimitMiddleware(consume_body)
        body = b"--test-boundary\r\n"
        status, _ = await invoke_asgi(
            middleware,
            path="/api/complaints/officer/CI000045/status",
            method="PATCH",
            body_chunks=[body],
            headers=[
                (b"content-type", b"multipart/form-data; boundary=test-boundary"),
                (b"content-length", str(len(body)).encode("ascii")),
            ],
        )

        self.assertEqual(status, 204)

    async def test_unrelated_patch_routes_are_not_given_upload_body_limit(self):
        self.assertIsNone(
            RequestBodyLimitMiddleware._limit_for_request(
                {
                    "type": "http",
                    "method": "PATCH",
                    "path": "/api/complaints/CI000045",
                    "headers": [],
                }
            )
        )

    async def test_chunked_request_over_limit_is_rejected(self):
        boundary = b"chunked-ai-boundary"
        body = (
            b"--"
            + boundary
            + b"\r\nContent-Disposition: form-data; name=\"file\"; "
            b"filename=\"large.png\"\r\nContent-Type: image/png\r\n\r\n"
            + b"x" * (MAX_MULTIPART_REQUEST_BYTES + 1)
        )
        chunks = [
            body[index : index + 64 * 1024]
            for index in range(0, len(body), 64 * 1024)
        ]
        status, response_body = await invoke_asgi(
            app,
            path="/api/ai/detect",
            body_chunks=chunks,
            headers=[
                (
                    b"content-type",
                    b"multipart/form-data; boundary=" + boundary,
                ),
                (b"transfer-encoding", b"chunked"),
            ],
        )

        self.assertEqual(status, 413)
        self.assertIn(b"maximum allowed size", response_body)

    async def test_chunked_oversize_request_does_not_call_ai_providers(self):
        boundary = b"chunked-ai-boundary"
        body = (
            b"--"
            + boundary
            + b"\r\nContent-Disposition: form-data; name=\"file\"; "
            b"filename=\"large.png\"\r\nContent-Type: image/png\r\n\r\n"
            + b"x" * (MAX_MULTIPART_REQUEST_BYTES + 1)
        )
        chunks = [
            body[index : index + 64 * 1024]
            for index in range(0, len(body), 64 * 1024)
        ]
        with (
            patch.object(ai_routes, "verify_civic_image") as verify,
            patch.object(ai_routes, "detect_ai_generated_image") as sightengine,
            patch.object(ai_routes, "detect_issue") as detect,
        ):
            status, _ = await invoke_asgi(
                app,
                path="/api/ai/detect",
                body_chunks=chunks,
                headers=[
                    (
                        b"content-type",
                        b"multipart/form-data; boundary=" + boundary,
                    ),
                    (b"transfer-encoding", b"chunked"),
                ],
            )

        self.assertEqual(status, 413)
        verify.assert_not_called()
        sightengine.assert_not_called()
        detect.assert_not_called()

    async def test_multipart_image_at_five_mib_is_accepted_by_preview_endpoint(self):
        boundary = b"citysathi-test-boundary"
        image_bytes = b"x" * MAX_IMAGE_BYTES
        body = (
            b"--"
            + boundary
            + b"\r\nContent-Disposition: form-data; name=\"file\"; "
            b"filename=\"image.png\"\r\nContent-Type: image/png\r\n\r\n"
            + image_bytes
            + b"\r\n--"
            + boundary
            + b"--\r\n"
        )
        prepared = BytesIO()
        Image.new("RGB", (1, 1), "white").save(prepared, format="PNG")
        prepared_image = prepared.getvalue()

        with (
            patch.object(
                ai_routes,
                "prepare_compressed_complaint_image",
                return_value=(prepared_image, "image/png", "image.png"),
            ) as prepare,
            patch.object(
                ai_routes,
                "verify_civic_image",
                return_value="civic",
            ) as verify,
            patch.object(
                ai_routes,
                "detect_ai_generated_image",
                return_value={
                    "success": True,
                    "ai_generated_score": 0.15,
                    "classification": "likely_real",
                },
            ) as sightengine,
            patch.object(
                ai_routes,
                "detect_issue",
                return_value={
                    "success": True,
                    "is_civic": True,
                    "category": "pothole",
                    "detected_issue": "Pothole",
                    "confidence": 0.91,
                },
            ) as detect,
        ):
            status, response_body = await invoke_asgi(
                app,
                path="/api/ai/detect",
                body_chunks=[body],
                headers=[
                    (
                        b"content-type",
                        b"multipart/form-data; boundary="
                        + boundary,
                    ),
                    (b"content-length", str(len(body)).encode("ascii")),
                ],
            )

        self.assertEqual(status, 200)
        prepare.assert_called_once_with(image_bytes)
        verify.assert_called_once()
        sightengine.assert_called_once()
        detect.assert_called_once()
        self.assertIn(b'"success":true', response_body)

    async def test_chunked_oversized_multipart_complaint_is_rejected(self):
        boundary = b"chunked-complaint-boundary"
        body = (
            b"--"
            + boundary
            + b"\r\nContent-Disposition: form-data; name=\"image\"; "
            b"filename=\"large.png\"\r\nContent-Type: image/png\r\n\r\n"
            + b"x" * (MAX_MULTIPART_REQUEST_BYTES + 1)
        )
        chunks = [
            body[index : index + 64 * 1024]
            for index in range(0, len(body), 64 * 1024)
        ]
        with (
            patch.object(complaint_routes, "verify_civic_image") as verify,
            patch.object(
                complaint_routes,
                "detect_ai_generated_image",
            ) as sightengine,
            patch.object(complaint_routes, "detect_issue") as detect,
        ):
            status, _ = await invoke_asgi(
                app,
                path="/api/complaints/",
                body_chunks=chunks,
                headers=[
                    (
                        b"content-type",
                        b"multipart/form-data; boundary=" + boundary,
                    ),
                    (b"transfer-encoding", b"chunked"),
                ],
            )

        self.assertEqual(status, 413)
        verify.assert_not_called()
        sightengine.assert_not_called()
        detect.assert_not_called()

    async def test_oversized_json_complaint_body_is_rejected_before_ai(self):
        with (
            patch.object(
                citizen_complaint_routes,
                "verify_civic_image",
            ) as verify,
            patch.object(
                citizen_complaint_routes,
                "detect_ai_generated_image",
            ) as sightengine,
            patch.object(citizen_complaint_routes, "detect_issue") as detect,
        ):
            status, _ = await invoke_asgi(
                app,
                path="/api/complaints",
                body_chunks=[],
                headers=[
                    (b"content-type", b"application/json"),
                    (
                        b"content-length",
                        str(MAX_JSON_REQUEST_BYTES + 1).encode("ascii"),
                    ),
                ],
            )

        self.assertEqual(status, 413)
        verify.assert_not_called()
        sightengine.assert_not_called()
        detect.assert_not_called()

    async def test_oversized_content_length_is_rejected_before_reading(self):
        async def unreadable_receive():
            raise AssertionError("The middleware should reject before reading.")

        sent = []

        async def send(message):
            sent.append(message)

        await RequestBodyLimitMiddleware(
            lambda scope, receive, send: None
        )(
            {
                "type": "http",
                "method": "POST",
                "path": "/api/ai/detect",
                "headers": [
                    (
                        b"content-length",
                        str(MAX_MULTIPART_REQUEST_BYTES + 1).encode("ascii"),
                    ),
                ],
            },
            unreadable_receive,
            send,
        )

        response_start = next(
            message
            for message in sent
            if message["type"] == "http.response.start"
        )
        self.assertEqual(response_start["status"], 413)

    async def test_malformed_content_length_returns_bad_request(self):
        status, response_body = await invoke_asgi(
            app,
            path="/api/ai/detect",
            body_chunks=[],
            headers=[(b"content-length", b"unknown")],
        )

        self.assertEqual(status, 400)
        self.assertIn(b"Invalid Content-Length", response_body)

    async def test_json_body_limit_includes_encoded_image_and_overhead(self):
        async def consume_body(scope, receive, send):
            while True:
                message = await receive()
                if message["type"] == "http.disconnect":
                    return
                if not message.get("more_body", False):
                    break
            await send(
                {
                    "type": "http.response.start",
                    "status": 204,
                    "headers": [],
                }
            )
            await send(
                {
                    "type": "http.response.body",
                    "body": b"",
                    "more_body": False,
                }
            )

        middleware = RequestBodyLimitMiddleware(consume_body)
        self.assertGreater(MAX_JSON_REQUEST_BYTES, MAX_IMAGE_DATA_URL_BYTES)
        body = b"x" * MAX_JSON_REQUEST_BYTES
        status, _ = await invoke_asgi(
            middleware,
            path="/api/complaints",
            body_chunks=[body],
            headers=[
                (b"content-type", b"application/json"),
                (b"content-length", str(len(body)).encode("ascii")),
            ],
        )

        self.assertEqual(status, 204)


if __name__ == "__main__":
    unittest.main()
