"""Refuse a request that says it is bigger than its route ever needs, before reading it.

Lesson videos may be up to 1 GB; other uploads at most 100 MB; JSON bodies are small.
A client that lies about Content-Length is still stopped by each upload's own size check.
"""

from __future__ import annotations

from starlette.types import ASGIApp, Receive, Scope, Send

MB = 1024 * 1024
VIDEO_LIMIT = 1100 * MB
UPLOAD_LIMIT = 110 * MB
JSON_LIMIT = 20 * MB


def limit_for(path: str, content_type: str) -> int:
    if path.startswith("/api/uploads/video"):
        return VIDEO_LIMIT
    if "multipart/form-data" in content_type or "octet-stream" in content_type:
        return UPLOAD_LIMIT
    return JSON_LIMIT


class BodySizeLimitMiddleware:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            headers = {key.decode("latin-1").lower(): value.decode("latin-1") for key, value in scope.get("headers", [])}
            raw = headers.get("content-length")
            if raw and raw.isdigit() and int(raw) > limit_for(scope.get("path", ""), headers.get("content-type", "")):
                body = b'{"detail":"This request is too large."}'
                await send({
                    "type": "http.response.start",
                    "status": 413,
                    "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
                })
                await send({"type": "http.response.body", "body": body})
                return
        await self.app(scope, receive, send)
