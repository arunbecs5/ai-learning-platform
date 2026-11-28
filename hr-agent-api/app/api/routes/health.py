from __future__ import annotations

from fastapi import APIRouter, Request

from app.services.dashboard import build_provider_info
from app.services.embeddings import get_embedding_service
from app.services.llm import get_llm_service
from app.services.qdrant_store import get_knowledge_store

router = APIRouter(tags=["health"])


@router.get("/health")
async def health(request: Request):
    store = get_knowledge_store()
    provider = await build_provider_info(store, get_embedding_service(), get_llm_service(), collections=[])
    return {
        "status": "ok",
        "database": getattr(request.app.state, "pool", None) is not None,
        "qdrant": store.connected,
        "openai_configured": provider["openai_configured"],
        "ollama_enabled": provider.get("ollama_enabled"),
        "llm_provider": provider.get("llm_provider"),
        "embedding_mode": provider["embedding_mode"],
        "chat_mode": provider["chat_mode"],
        "embedding_dimensions": provider["embedding_dimensions"],
        "collection": provider["collection"],
        "notes": provider["notes"],
    }
