"""asyncpg pool helpers."""
from __future__ import annotations

import asyncio
import json
import logging

import asyncpg

logger = logging.getLogger("hr_agent.database")


async def _init_connection(conn: asyncpg.Connection) -> None:
    """Return json/jsonb columns as Python objects (and accept them on write)."""
    for typename in ("json", "jsonb"):
        await conn.set_type_codec(typename, encoder=lambda v: json.dumps(v, default=str),
                                  decoder=json.loads, schema="pg_catalog")


async def create_pool(dsn: str, *, retries: int = 30, delay: float = 2.0) -> asyncpg.Pool | None:
    """Create a pool, retrying while Postgres boots. Returns None if it never comes up."""
    for attempt in range(1, retries + 1):
        try:
            return await asyncpg.create_pool(dsn, min_size=1, max_size=10, init=_init_connection)
        except Exception as exc:  # noqa: BLE001 - startup resilience
            logger.warning("Postgres not ready (attempt %d/%d): %s", attempt, retries, type(exc).__name__)
            await asyncio.sleep(delay)
    logger.error("Postgres unavailable after %d attempts; API will report database=false", retries)
    return None


async def close_pool(pool: asyncpg.Pool | None) -> None:
    if pool is not None:
        await pool.close()
