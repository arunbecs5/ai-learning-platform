from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_pool
from app.schemas.dashboard import DashboardResponse
from app.services.dashboard import build_dashboard
from app.services.embeddings import get_embedding_service
from app.services.llm import get_llm_service
from app.services.qdrant_store import get_knowledge_store

router = APIRouter(prefix="/api", tags=["dashboard"])


@router.get("/dashboard", response_model=DashboardResponse)
async def dashboard(days: int = Query(14, ge=1, le=90), pool=Depends(get_pool)):
    return await build_dashboard(pool, get_knowledge_store(), get_embedding_service(), get_llm_service(), days)
