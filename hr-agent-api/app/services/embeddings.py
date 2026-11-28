"""Embeddings: OpenAI / Ollama when available, otherwise labeled offline vectors.

Offline vectors are a deterministic hashed bag-of-words projection. They give
rough lexical matching only and are NEVER live-model embeddings: every result is
tagged `mode="demo-fallback"` so callers/UI can say so.
"""
from __future__ import annotations

import hashlib
import logging
import math
import re
from dataclasses import dataclass
from functools import lru_cache

from app.core.config import (
    LLM_PROVIDER_OLLAMA,
    LLM_PROVIDER_OPENAI,
    OFFLINE_EMBEDDING_DIM,
    Settings,
    get_settings,
)
from app.services.ollama_client import OllamaClient, OllamaUnavailable
from app.services.openai_client import OpenAIClient, OpenAIUnavailable

logger = logging.getLogger("hr_agent.embeddings")

MODE_OPENAI = "openai"
MODE_OLLAMA = "ollama"
MODE_DEMO = "demo-fallback"

_TOKEN_RE = re.compile(r"[a-z0-9]+")
_STOPWORDS = frozenset(
    "a an and are as at be by can do does for from has have how i in is it my of on or our should "
    "that the their this to was what when which who will with you your me we they them".split()
)


@dataclass(frozen=True)
class EmbeddingResult:
    vector: list[float]
    mode: str  # "openai" | "ollama" | "demo-fallback"
    model: str
    dimensions: int
    fallback_reason: str | None = None


@dataclass(frozen=True)
class BatchEmbeddingResult:
    vectors: list[list[float]]
    mode: str
    model: str
    dimensions: int
    fallback_reason: str | None = None


def _tokens(text: str) -> list[str]:
    out = []
    for tok in _TOKEN_RE.findall(text.lower()):
        if tok in _STOPWORDS:
            continue
        if len(tok) > 3 and tok.endswith("s"):
            tok = tok[:-1]
        out.append(tok)
    return out


def offline_vector(text: str, dim: int = OFFLINE_EMBEDDING_DIM) -> list[float]:
    """Deterministic, L2-normalised hashed unigram+bigram vector (demo only)."""
    toks = _tokens(text)
    features = toks + [f"{a}_{b}" for a, b in zip(toks, toks[1:])]
    vec = [0.0] * dim
    for feat in features:
        digest = hashlib.sha256(feat.encode()).digest()
        idx = int.from_bytes(digest[:4], "big") % dim
        sign = 1.0 if digest[4] & 1 else -1.0
        vec[idx] += sign * (1.0 if "_" not in feat else 0.5)
    norm = math.sqrt(sum(v * v for v in vec))
    if norm == 0:
        vec[int.from_bytes(hashlib.sha256(text.encode()).digest()[:4], "big") % dim] = 1.0
        return vec
    return [v / norm for v in vec]


def mode_label(mode: str, model: str) -> str:
    if mode == MODE_OPENAI:
        return f"OpenAI {model}"
    if mode == MODE_OLLAMA:
        return f"Ollama {model}"
    return "demo-fallback (offline hashed bag-of-words vectors, NOT live-model embeddings)"


class EmbeddingService:
    def __init__(self, settings: Settings):
        self._settings = settings
        self.client = OpenAIClient(settings, "embeddings")
        self.ollama = OllamaClient(settings)
        self.model = settings.openai_embedding_model

    @property
    def openai_configured(self) -> bool:
        return self.client.configured

    @property
    def openai_available(self) -> bool:
        return self.client.available

    @property
    def ollama_enabled(self) -> bool:
        return self.ollama.enabled

    @property
    def last_error(self) -> str | None:
        return self.client.last_error or self.ollama.last_error

    def embed_offline(self, text: str) -> list[float]:
        return offline_vector(text, self._settings.offline_dimensions)

    def _live_order(self) -> list[str]:
        pref = self._settings.provider_preference
        if pref == LLM_PROVIDER_OLLAMA:
            return [MODE_OLLAMA]
        if pref == LLM_PROVIDER_OPENAI:
            return [MODE_OPENAI]
        if self.openai_configured:
            return [MODE_OPENAI, MODE_OLLAMA]
        return [MODE_OLLAMA, MODE_OPENAI]

    def _provider_expected_dim(self, provider: str) -> int | None:
        if provider == MODE_OPENAI:
            return self._settings.expected_openai_dimensions
        if provider == MODE_OLLAMA:
            return self._settings.expected_ollama_dimensions
        if provider == MODE_DEMO:
            return self._settings.offline_dimensions
        return None

    def providers_for_dim(self, required_dim: int | None) -> list[str]:
        order = self._live_order()
        if required_dim is None:
            return order
        if required_dim == self._settings.offline_dimensions:
            return []
        matched = [p for p in order if self._provider_expected_dim(p) == required_dim]
        return matched or order

    async def embed_openai_batch(self, texts: list[str], *, force: bool = False,
                                 attempts: int = 2) -> list[list[float]]:
        """OpenAI only. Raises OpenAIUnavailable on any failure (no silent fallback)."""
        payload: dict = {"model": self.model, "input": texts}
        if self._settings.openai_embedding_dimensions:
            payload["dimensions"] = self._settings.openai_embedding_dimensions
        data = await self.client.post("/embeddings", payload, timeout=self._settings.openai_embedding_timeout,
                                      attempts=attempts, force=force)
        try:
            rows = sorted(data["data"], key=lambda r: r["index"])
            vectors = [r["embedding"] for r in rows]
        except (KeyError, TypeError) as exc:
            raise OpenAIUnavailable("Unexpected OpenAI embeddings response shape", code="bad_response") from exc
        if len(vectors) != len(texts):
            raise OpenAIUnavailable("OpenAI returned a wrong number of embeddings", code="bad_response")
        return vectors

    async def embed_ollama_batch(self, texts: list[str]) -> list[list[float]]:
        return await self.ollama.embed(texts)

    async def embed_live_batch(self, texts: list[str], *, required_dim: int | None = None,
                               force_openai: bool = False) -> BatchEmbeddingResult | None:
        reasons: list[str] = []
        for provider in self.providers_for_dim(required_dim):
            try:
                if provider == MODE_OPENAI:
                    if not self.openai_configured:
                        reasons.append("OPENAI_API_KEY is not configured")
                        continue
                    vectors = await self.embed_openai_batch(texts, force=force_openai)
                    model = self.model
                elif provider == MODE_OLLAMA:
                    if not self.ollama_enabled:
                        reasons.append("Ollama is disabled")
                        continue
                    vectors = await self.embed_ollama_batch(texts)
                    model = self._settings.ollama_embedding_model
                else:
                    continue
                dim = len(vectors[0]) if vectors else 0
                if required_dim and dim != required_dim:
                    reasons.append(f"{provider} vectors are {dim}-d but collection expects {required_dim}-d")
                    continue
                return BatchEmbeddingResult(vectors, provider, model, dim)
            except OpenAIUnavailable as exc:
                reasons.append(exc.reason)
            except OllamaUnavailable as exc:
                reasons.append(exc.reason)
            except Exception as exc:  # noqa: BLE001
                logger.exception("Unexpected %s embedding failure", provider)
                reasons.append(type(exc).__name__)
        if reasons:
            msg = "; ".join(dict.fromkeys(reasons))
            if not self.client.last_error:
                self.client.last_error = msg
            if not self.ollama.last_error:
                self.ollama.last_error = msg
        return None

    async def embed_texts(self, texts: list[str], *, required_dim: int | None = None) -> BatchEmbeddingResult:
        """Batch embed for ingestion (live preferred, demo as last resort when dims allow)."""
        offline_dim = self._settings.offline_dimensions
        if required_dim == offline_dim:
            vectors = [self.embed_offline(t) for t in texts]
            return BatchEmbeddingResult(
                vectors, MODE_DEMO, "offline-hashed-bow", offline_dim,
                f"KB collection already holds {offline_dim}-d demo-fallback vectors; reindex the KB to switch")

        live = await self.embed_live_batch(texts, required_dim=required_dim)
        if live is not None:
            return live

        reason = self.last_error or "No live embedding provider available"
        if required_dim and required_dim != offline_dim:
            raise RuntimeError(
                f"Live embeddings unavailable ({reason}) and the KB collection holds {required_dim}-d "
                "vectors, so demo-fallback vectors cannot be mixed in. Retry later or reindex the KB.")
        vectors = [self.embed_offline(t) for t in texts]
        return BatchEmbeddingResult(vectors, MODE_DEMO, "offline-hashed-bow", offline_dim, reason)

    async def embed(self, text: str, *, required_dim: int | None = None) -> EmbeddingResult:
        batch = await self.embed_texts([text], required_dim=required_dim)
        return EmbeddingResult(batch.vectors[0], batch.mode, batch.model, batch.dimensions, batch.fallback_reason)

    async def embed_for_collection(self, text: str, *, dimensions: int | None,
                                   embedding_provider: str | None = None) -> EmbeddingResult:
        """Pick the embedder that matches an existing KB collection."""
        offline_dim = self._settings.offline_dimensions
        provider = (embedding_provider or "").lower()
        if dimensions == offline_dim or provider in {MODE_DEMO, "offline"}:
            vector = self.embed_offline(text)
            return EmbeddingResult(vector, MODE_DEMO, "offline-hashed-bow", len(vector),
                                   "KB was indexed with demo-fallback vectors")
        if provider == MODE_OLLAMA or (dimensions and dimensions == self._settings.expected_ollama_dimensions):
            try:
                vector = (await self.embed_ollama_batch([text]))[0]
                if dimensions and len(vector) != dimensions:
                    return EmbeddingResult(self.embed_offline(text), MODE_DEMO, "offline-hashed-bow", offline_dim,
                                           f"Ollama vector is {len(vector)}-d but collection is {dimensions}-d")
                return EmbeddingResult(vector, MODE_OLLAMA, self._settings.ollama_embedding_model, len(vector))
            except OllamaUnavailable as exc:
                return EmbeddingResult(self.embed_offline(text), MODE_DEMO, "offline-hashed-bow", offline_dim,
                                       f"Ollama embeddings unavailable ({exc.reason})")
        if provider == MODE_OPENAI or (dimensions and dimensions == self._settings.expected_openai_dimensions):
            try:
                vector = (await self.embed_openai_batch([text]))[0]
                if dimensions and len(vector) != dimensions:
                    return EmbeddingResult(self.embed_offline(text), MODE_DEMO, "offline-hashed-bow", offline_dim,
                                           f"OpenAI vector is {len(vector)}-d but collection is {dimensions}-d")
                return EmbeddingResult(vector, MODE_OPENAI, self.model, len(vector))
            except OpenAIUnavailable as exc:
                return EmbeddingResult(self.embed_offline(text), MODE_DEMO, "offline-hashed-bow", offline_dim,
                                       f"OpenAI embeddings unavailable ({exc.reason})")
        return await self.embed(text, required_dim=dimensions)


@lru_cache
def get_embedding_service() -> EmbeddingService:
    return EmbeddingService(get_settings())
