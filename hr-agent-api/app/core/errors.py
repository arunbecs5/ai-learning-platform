"""Domain errors and FastAPI exception handlers."""
from __future__ import annotations

import logging
import uuid

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.core.config import get_settings

logger = logging.getLogger("hr_agent.errors")


class AppError(Exception):
    status_code = 500

    def __init__(self, message: str):
        super().__init__(message)
        self.message = message


class NotFoundError(AppError):
    status_code = 404


class ConflictError(AppError):
    status_code = 409


class ServiceUnavailableError(AppError):
    status_code = 503


def _cors_headers(request: Request) -> dict[str, str]:
    """Errors raised by ServerErrorMiddleware bypass CORSMiddleware, so add the
    headers ourselves for allowed origins; otherwise browsers hide the 500."""
    origin = request.headers.get("origin")
    if origin and origin in get_settings().cors_origins:
        return {"Access-Control-Allow-Origin": origin, "Vary": "Origin"}
    return {}


async def _app_error_handler(request: Request, exc: AppError) -> JSONResponse:
    if exc.status_code >= 500:
        logger.warning("%s %s -> %s: %s", request.method, request.url.path, exc.status_code, exc.message)
    return JSONResponse({"detail": exc.message}, status_code=exc.status_code, headers=_cors_headers(request))


async def _unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    request_id = uuid.uuid4().hex[:12]
    logger.error(
        "Unhandled error [%s] on %s %s",
        request_id, request.method, request.url.path,
        exc_info=(type(exc), exc, exc.__traceback__),
    )
    return JSONResponse(
        {
            "detail": "Internal server error",
            "message": "The server hit an unexpected error. Please retry; if it persists, quote the request_id.",
            "request_id": request_id,
        },
        status_code=500,
        headers=_cors_headers(request),
    )


def register_exception_handlers(app: FastAPI) -> None:
    app.add_exception_handler(AppError, _app_error_handler)  # type: ignore[arg-type]
    app.add_exception_handler(Exception, _unhandled_exception_handler)
    # HTTPException / validation errors keep FastAPI's default {"detail": ...} handlers.
