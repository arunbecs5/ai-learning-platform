"""Tiny SQL migration runner.

Applies every ``*.sql`` file (sorted by name) found in ``MIGRATIONS_PATH``
(default ``/app/migrations``) exactly once and records it in
``schema_migrations(filename, applied_at)``.
"""
from __future__ import annotations

import logging
from pathlib import Path

import asyncpg

from app.core.config import get_settings

logger = logging.getLogger("hr_agent.migrate")

_LOCK_KEY = 7_424_001  # arbitrary advisory-lock id so concurrent API replicas don't race


async def run_migrations(pool: asyncpg.Pool, path: str | None = None) -> list[str]:
    """Apply pending migrations. Returns the filenames applied in this run."""
    directory = Path(path or get_settings().migrations_path)
    if not directory.is_dir():
        logger.warning("Migrations directory %s not found; skipping", directory)
        return []
    files = sorted(directory.glob("*.sql"), key=lambda p: p.name)
    applied_now: list[str] = []
    async with pool.acquire() as conn:
        await conn.execute("SELECT pg_advisory_lock($1)", _LOCK_KEY)
        try:
            await conn.execute(
                """CREATE TABLE IF NOT EXISTS schema_migrations(
                       filename TEXT PRIMARY KEY,
                       applied_at TIMESTAMPTZ NOT NULL DEFAULT now())""")
            done = {r["filename"] for r in await conn.fetch("SELECT filename FROM schema_migrations")}
            for file in files:
                if file.name in done:
                    continue
                sql = file.read_text(encoding="utf-8")
                try:
                    async with conn.transaction():
                        await conn.execute(sql)
                        await conn.execute("INSERT INTO schema_migrations(filename) VALUES($1)", file.name)
                except Exception:
                    logger.exception("Migration %s failed", file.name)
                    raise
                applied_now.append(file.name)
                logger.info("Applied migration %s", file.name)
        finally:
            await conn.execute("SELECT pg_advisory_unlock($1)", _LOCK_KEY)
    if not applied_now:
        logger.info("Database schema up to date (%d migration files)", len(files))
    return applied_now
