from __future__ import annotations

from typing import Any

from pydantic import BaseModel, ConfigDict


class ErrorResponse(BaseModel):
    detail: str
    message: str | None = None
    request_id: str | None = None


class ProviderInfo(BaseModel):
    """Which provider is actually serving embeddings/chat right now."""
    model_config = ConfigDict(extra="allow")

    openai_configured: bool
    embedding_mode: str  # "openai" | "demo-fallback"
    chat_mode: str  # "openai" | "demo-fallback"
    embedding_dimensions: int
    collection: str | None = None
    chat_model: str | None = None
    embedding_model: str | None = None
    qdrant_connected: bool = False
    openai_last_error: str | None = None
    collections: list[dict[str, Any]] = []
    notes: list[str] = []
