from __future__ import annotations

import uuid

import asyncpg
from fastapi import Request

from app.core.errors import NotFoundError, ServiceUnavailableError


def parse_uuid(value: str, what: str = "Resource") -> uuid.UUID:
    """Path ids that are not UUIDs can never exist: answer 404 instead of a 500."""
    try:
        return uuid.UUID(str(value))
    except ValueError as exc:
        raise NotFoundError(f"{what} not found") from exc


def get_pool(request: Request) -> asyncpg.Pool:
    pool = getattr(request.app.state, "pool", None)
    if pool is None:
        raise ServiceUnavailableError("Database unavailable")
    return pool
