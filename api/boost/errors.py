"""Errors in plain words.

Every error the API returns has the same shape: {"error": {"code": "...", "message": "..."}}.
The message is written for the student, so the screens can show it as it is.
"""

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException


class AppError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


class NotFound(AppError):
    def __init__(self, what: str = "item"):
        super().__init__(404, "not_found", f"We couldn't find that {what}. It may have been deleted.")


class Forbidden(AppError):
    def __init__(self, message: str = "You don't have access to this."):
        super().__init__(403, "forbidden", message)


class BadRequest(AppError):
    def __init__(self, message: str, code: str = "bad_request"):
        super().__init__(400, code, message)


def _body(code: str, message: str, fields: dict | None = None) -> dict:
    error: dict = {"code": code, "message": message}
    if fields:
        error["fields"] = fields
    return {"error": error}


def _field_name(loc: tuple) -> str:
    parts = [str(p) for p in loc if p not in ("body", "query", "path")]
    return ".".join(parts) or "request"


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError):
        return JSONResponse(status_code=exc.status, content=_body(exc.code, exc.message))

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError):
        fields = {}
        for err in exc.errors():
            fields[_field_name(tuple(err.get("loc", ())))] = err.get("msg", "Check this value.")
        return JSONResponse(
            status_code=422,
            content=_body("invalid", "Some details need another look.", fields),
        )

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException):
        messages = {
            401: "Please sign in again.",
            404: "We couldn't find that page.",
            405: "That action isn't available here.",
        }
        message = exc.detail if isinstance(exc.detail, str) and exc.status_code not in messages else None
        return JSONResponse(
            status_code=exc.status_code,
            content=_body("http_error", message or messages.get(exc.status_code, "Something went wrong.")),
        )

    @app.exception_handler(Exception)
    async def _unexpected(_: Request, exc: Exception):  # pragma: no cover - safety net
        import logging

        logging.getLogger("boost").exception("Unexpected error", exc_info=exc)
        return JSONResponse(
            status_code=500,
            content=_body("server_error", "Something went wrong on our side. Please try again in a minute."),
        )
