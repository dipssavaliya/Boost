"""A simple request limit per address, so one misbehaving client can't overload the API."""

import time
from collections import defaultdict, deque

from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse


class RateLimit(BaseHTTPMiddleware):
    def __init__(self, app, per_minute: int = 300):
        super().__init__(app)
        self.per_minute = per_minute
        self.hits: dict[str, deque[float]] = defaultdict(deque)

    async def dispatch(self, request: Request, call_next):
        if not request.url.path.startswith("/api/"):
            return await call_next(request)  # the website's own files
        key = request.client.host if request.client else "unknown"
        moment = time.monotonic()
        window = self.hits[key]
        while window and moment - window[0] > 60:
            window.popleft()
        if len(self.hits) > 5000:  # forget addresses that have been quiet for a minute
            for old in [k for k, w in self.hits.items() if not w or moment - w[-1] > 60]:
                del self.hits[old]
            window = self.hits[key]
        if len(window) >= self.per_minute:
            return JSONResponse(
                status_code=429,
                content={"error": {"code": "slow_down", "message": "Too many requests. Please wait a minute."}},
            )
        window.append(moment)
        return await call_next(request)


class SecurityHeaders(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("Cache-Control", "no-store")
        return response
