"""Ollama HTTP client (local models). No API key required."""
from __future__ import annotations

import logging
from typing import Any

import httpx

from app.core.config import Settings

logger = logging.getLogger("hr_agent.ollama")


class OllamaUnavailable(Exception):
    def __init__(self, reason: str, *, code: str | None = None):
        super().__init__(reason)
        self.reason = reason
        self.code = code


class OllamaClient:
    def __init__(self, settings: Settings):
        self._settings = settings
        self.last_error: str | None = None

    @property
    def enabled(self) -> bool:
        return self._settings.ollama_enabled

    @property
    def base_url(self) -> str:
        return self._settings.ollama_base_url

    @property
    def available(self) -> bool:
        return self.enabled

    async def _request(self, method: str, path: str, *, json: dict[str, Any] | None = None,
                       timeout: float | None = None) -> dict[str, Any] | list[Any]:
        if not self.enabled:
            raise OllamaUnavailable("Ollama is disabled (OLLAMA_ENABLED=false)", code="disabled")
        url = f"{self.base_url}{path}"
        try:
            async with httpx.AsyncClient(timeout=timeout or self._settings.ollama_timeout) as client:
                response = await client.request(method, url, json=json)
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            reason = f"{type(exc).__name__} calling Ollama at {self.base_url}"
            self.last_error = reason
            raise OllamaUnavailable(reason, code="network") from exc
        if response.status_code >= 400:
            try:
                detail = response.json()
                msg = detail.get("error") if isinstance(detail, dict) else str(detail)
            except ValueError:
                msg = response.text[:200]
            reason = f"HTTP {response.status_code}" + (f" ({msg})" if msg else "")
            self.last_error = reason
            raise OllamaUnavailable(reason, code=str(response.status_code))
        self.last_error = None
        if not response.content:
            return {}
        return response.json()

    async def health(self) -> dict[str, Any]:
        data = await self._request("GET", "/api/tags", timeout=5)
        models = []
        if isinstance(data, dict):
            models = [m.get("name") for m in (data.get("models") or []) if isinstance(m, dict)]
        return {"ok": True, "base_url": self.base_url, "models": models}

    async def chat(self, messages: list[dict[str, str]], *, model: str | None = None) -> dict[str, Any]:
        payload = {
            "model": model or self._settings.ollama_chat_model,
            "messages": messages,
            "stream": False,
        }
        data = await self._request("POST", "/api/chat", json=payload)
        if not isinstance(data, dict):
            raise OllamaUnavailable("Unexpected Ollama chat response", code="bad_response")
        message = data.get("message") or {}
        content = message.get("content") if isinstance(message, dict) else None
        if not content:
            raise OllamaUnavailable("Ollama returned an empty chat message", code="bad_response")
        return {
            "content": content,
            "model": data.get("model") or payload["model"],
            "prompt_eval_count": data.get("prompt_eval_count"),
            "eval_count": data.get("eval_count"),
        }

    async def embed(self, texts: list[str], *, model: str | None = None) -> list[list[float]]:
        model_name = model or self._settings.ollama_embedding_model
        # Prefer newer /api/embed (supports batch input); fall back to /api/embeddings.
        try:
            data = await self._request("POST", "/api/embed", json={"model": model_name, "input": texts})
            if isinstance(data, dict) and "embeddings" in data:
                vectors = data["embeddings"]
                if isinstance(vectors, list) and len(vectors) == len(texts):
                    return [[float(x) for x in vec] for vec in vectors]
        except OllamaUnavailable as exc:
            if exc.code not in {"404", "405"}:
                # Older servers may not have /api/embed — try legacy path.
                if exc.code != "404":
                    logger.info("Ollama /api/embed failed (%s); trying /api/embeddings", exc.reason)
            else:
                logger.info("Ollama /api/embed not available; using /api/embeddings")

        vectors: list[list[float]] = []
        for text in texts:
            data = await self._request("POST", "/api/embeddings", json={"model": model_name, "prompt": text})
            if not isinstance(data, dict) or "embedding" not in data:
                raise OllamaUnavailable("Unexpected Ollama embeddings response", code="bad_response")
            vectors.append([float(x) for x in data["embedding"]])
        return vectors

    async def pull(self, model: str) -> None:
        await self._request("POST", "/api/pull", json={"name": model, "stream": False}, timeout=600)
