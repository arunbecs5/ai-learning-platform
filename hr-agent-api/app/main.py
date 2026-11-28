"""HR Agent Platform API entrypoint: `uvicorn app.main:app`."""
from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.router import api_router
from app.core.config import get_settings
from app.core.errors import register_exception_handlers
from app.database.migrate import run_migrations
from app.database.pool import close_pool, create_pool
from app.services import ingestion, orchestration
from app.services.qdrant_store import get_knowledge_store
from app.services.seed import seed_hrms
from app.services.storage import get_storage

logger = logging.getLogger("hr_agent")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    logging.basicConfig(level=settings.log_level, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logger.info("Starting HR Agent API (openai_configured=%s, qdrant=%s, collection=%s)",
                settings.openai_configured, settings.qdrant_url, settings.qdrant_collection)

    app.state.pool = await create_pool(settings.database_url)
    if app.state.pool:
        try:
            await run_migrations(app.state.pool)  # must run before seeding
        except Exception:  # noqa: BLE001
            logger.exception("Database migrations failed")
        try:
            async with app.state.pool.acquire() as conn:
                await seed_hrms(conn)
        except Exception:  # noqa: BLE001
            logger.exception("HRMS seeding failed")

    store = get_knowledge_store()
    try:
        await store.initialize()
    except Exception:  # noqa: BLE001
        logger.exception("Qdrant initialisation failed; will retry in background")

    if app.state.pool:
        try:
            await get_storage().ensure_bucket()
            await ingestion.recover_interrupted(app.state.pool)
            await orchestration.seed_agent_definitions(app.state.pool)
            await ingestion.seed_default_kb(app.state.pool)
        except Exception:  # noqa: BLE001
            logger.exception("Knowledge platform startup tasks failed")
    maintenance = asyncio.create_task(store.maintenance_loop(), name="qdrant-maintenance")

    try:
        yield
    finally:
        maintenance.cancel()
        await asyncio.gather(maintenance, return_exceptions=True)
        await close_pool(app.state.pool)


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="HR Agent Platform API", version="0.2.0", lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=list(settings.cors_origins),
                       allow_methods=["*"], allow_headers=["*"])
    register_exception_handlers(app)
    app.include_router(api_router)
    return app


app = create_app()
