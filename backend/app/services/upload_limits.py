import re
from collections.abc import Awaitable, Callable
from typing import Any

from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.responses import JSONResponse


MAX_IMAGE_BYTES = 5 * 1024 * 1024
MAX_REQUEST_OVERHEAD_BYTES = 64 * 1024
MAX_MULTIPART_REQUEST_BYTES = MAX_IMAGE_BYTES + MAX_REQUEST_OVERHEAD_BYTES
MAX_BASE64_IMAGE_BYTES = 4 * ((MAX_IMAGE_BYTES + 2) // 3)
MAX_IMAGE_DATA_URL_BYTES = max(
    len(f"data:{content_type};base64,")
    for content_type in ("image/jpeg", "image/png", "image/webp")
) + MAX_BASE64_IMAGE_BYTES
MAX_JSON_REQUEST_BYTES = MAX_IMAGE_DATA_URL_BYTES + MAX_REQUEST_OVERHEAD_BYTES


class ImageTooLargeError(ValueError):
    pass


class _RequestBodyTooLarge(StarletteHTTPException):
    def __init__(self) -> None:
        super().__init__(
            status_code=413,
            detail="Request body exceeds the maximum allowed size.",
        )


class RequestBodyLimitMiddleware:
    def __init__(self, app: Callable[..., Awaitable[None]]) -> None:
        self.app = app

    @staticmethod
    def _limit_for_request(scope: dict[str, Any]) -> int | None:
        if scope.get("type") != "http":
            return None

        path = scope.get("path")
        method = scope.get("method")
        if (
            method == "PATCH"
            and path.startswith("/api/complaints/officer/")
            and path.endswith("/status")
        ):
            return MAX_MULTIPART_REQUEST_BYTES
        if method != "POST":
            return None

        headers = {
            key.lower(): value.lower()
            for key, value in scope.get("headers", [])
        }
        content_type = headers.get(b"content-type", b"")

        if path == "/api/ai/detect":
            return MAX_MULTIPART_REQUEST_BYTES
        if path in ("/api/complaints", "/api/complaints/"):
            if content_type.startswith(b"multipart/form-data"):
                return MAX_MULTIPART_REQUEST_BYTES
            return MAX_JSON_REQUEST_BYTES
        return None

    @staticmethod
    async def _respond(
        scope: dict[str, Any],
        receive: Callable[..., Awaitable[dict[str, Any]]],
        send: Callable[..., Awaitable[None]],
        status_code: int,
        detail: str,
    ) -> None:
        response = JSONResponse(
            status_code=status_code,
            content={"detail": detail},
        )
        await response(scope, receive, send)

    async def __call__(
        self,
        scope: dict[str, Any],
        receive: Callable[..., Awaitable[dict[str, Any]]],
        send: Callable[..., Awaitable[None]],
    ) -> None:
        body_limit = self._limit_for_request(scope)
        if body_limit is None:
            await self.app(scope, receive, send)
            return

        content_lengths = [
            value
            for key, value in scope.get("headers", [])
            if key.lower() == b"content-length"
        ]
        if content_lengths:
            if len(content_lengths) != 1 or not re.fullmatch(
                rb"[0-9]+", content_lengths[0].strip()
            ):
                await self._respond(
                    scope,
                    receive,
                    send,
                    400,
                    "Invalid Content-Length header.",
                )
                return
            if int(content_lengths[0]) > body_limit:
                await self._respond(
                    scope,
                    receive,
                    send,
                    413,
                    "Request body exceeds the maximum allowed size.",
                )
                return

        bytes_received = 0
        response_started = False

        async def limited_receive() -> dict[str, Any]:
            nonlocal bytes_received
            message = await receive()
            if message.get("type") == "http.request":
                bytes_received += len(message.get("body", b""))
                if bytes_received > body_limit:
                    raise _RequestBodyTooLarge
            return message

        async def tracked_send(message: dict[str, Any]) -> None:
            nonlocal response_started
            if message.get("type") == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, limited_receive, tracked_send)
        except _RequestBodyTooLarge:
            if not response_started:
                await self._respond(
                    scope,
                    receive,
                    send,
                    413,
                    "Request body exceeds the maximum allowed size.",
                )
