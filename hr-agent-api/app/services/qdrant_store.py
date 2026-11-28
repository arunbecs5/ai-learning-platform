"""Qdrant knowledge store with resilient, mode-aware seeding.

Two collections are managed, one per embedding mode, and are never mixed:

* ``QDRANT_COLLECTION``        - real OpenAI vectors (mode ``openai``)
* ``QDRANT_COLLECTION_demo``   - offline hashed vectors (mode ``demo-fallback``)

Startup / maintenance flow:
1. Offline collection is always (re)seeded - it needs no network, so policy
   search works even when OpenAI is rate limited or not configured.
2. If an OpenAI key exists, embeddings are requested with retries. On success
   the primary collection is created/validated and (re)seeded.
3. If OpenAI fails, the primary collection is left untouched (an already
   populated OpenAI collection is still used while OpenAI is reachable); a
   background loop retries periodically.
4. A collection with an incompatible vector size is only dropped/recreated
   when it is empty (or QDRANT_RECREATE_ON_MISMATCH=true). Otherwise a warning
   is logged and the other mode keeps serving.
"""
from __future__ import annotations

import asyncio
import logging
import math
from dataclasses import dataclass, field
from functools import lru_cache
from typing import Any

from qdrant_client import QdrantClient, models

from app.core.config import Settings, get_settings
from app.services.embeddings import MODE_DEMO, MODE_OPENAI, EmbeddingService, get_embedding_service
from app.services.openai_client import OpenAIUnavailable

logger = logging.getLogger("hr_agent.qdrant")

POLICIES = [
    ("Attendance Policy", "The general shift starts at 09:00. A 10-minute grace period applies. Repeated late arrivals may be reviewed by the manager and HR."),
    ("Leave Policy", "Planned leave should be submitted in advance and requires manager approval. Casual leave quota is 12 days, sick leave 10 days and earned leave 15 days per year in this demo."),
    ("Missing Punch Policy", "Employees who miss punch-in or punch-out should submit an attendance regularization request with the correct time and reason. Manager and HR approval are required."),
    ("Work From Home Policy", "Remote work requires manager approval. Employees should remain available during agreed working hours and follow the approved attendance process."),
    ("Overtime Policy", "Overtime must be approved by the manager before it is worked. Approved overtime is recorded for payroll or compensatory-off processing."),
]


@dataclass
class SearchOutcome:
    results: list[dict[str, Any]]
    embedding_mode: str  # "openai" | "demo-fallback"
    collection: str | None
    backend: str  # "qdrant" | "in-memory"
    fallback_reason: str | None = None


@dataclass
class _Inspect:
    size: int | None
    count: int


def _payload(index: int, mode: str, model: str) -> dict[str, Any]:
    title, body = POLICIES[index]
    return {"title": title, "text": body, "source": title.lower().replace(" ", "-") + ".md",
            "access_level": "employee", "department": "HR",
            "embedding_mode": mode, "embedding_model": model}


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a)) or 1.0
    nb = math.sqrt(sum(y * y for y in b)) or 1.0
    return dot / (na * nb)


class KnowledgeStore:
    def __init__(self, settings: Settings, embeddings: EmbeddingService):
        self._s = settings
        self.embeddings = embeddings
        self.client: QdrantClient | None = None
        self.connected = False
        self.openai_ready = False
        self.openai_dim: int | None = None
        self.demo_ready = False
        self._notes: dict[str, str] = {}
        self._lock = asyncio.Lock()
        self._memory_vectors: list[list[float]] | None = None

    # ---- names / state -------------------------------------------------
    @property
    def primary_collection(self) -> str:
        return self._s.qdrant_collection

    @property
    def demo_collection(self) -> str:
        return self._s.qdrant_demo_collection

    @property
    def notes(self) -> list[str]:
        return list(self._notes.values())

    def _note(self, key: str, message: str | None) -> None:
        if message:
            self._notes[key] = message
        else:
            self._notes.pop(key, None)

    def effective(self) -> tuple[str, str, int]:
        """(embedding_mode, collection, dimensions) currently used for search."""
        if self.openai_ready and self.openai_dim and self.embeddings.openai_available:
            return MODE_OPENAI, self.primary_collection, self.openai_dim
        return MODE_DEMO, self.demo_collection, self._s.offline_dimensions

    # ---- lifecycle -----------------------------------------------------
    async def initialize(self, connect_retries: int = 10, delay: float = 2.0) -> None:
        for attempt in range(1, connect_retries + 1):
            if await self._connect():
                break
            logger.warning("Qdrant not reachable (attempt %d/%d)", attempt, connect_retries)
            await asyncio.sleep(delay)
        await self.ensure_seeded()

    async def maintenance_loop(self) -> None:
        interval = max(10.0, self._s.qdrant_reseed_interval)
        while True:
            await asyncio.sleep(interval)
            try:
                await self.ensure_seeded()
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001
                logger.exception("Qdrant maintenance iteration failed")

    async def _connect(self) -> bool:
        try:
            client = QdrantClient(url=self._s.qdrant_url, timeout=15)
            await asyncio.to_thread(client.get_collections)
        except Exception as exc:  # noqa: BLE001
            self.client, self.connected = None, False
            self._note("qdrant", f"Qdrant unreachable: {type(exc).__name__}")
            return False
        self.client, self.connected = client, True
        self._note("qdrant", None)
        return True

    async def ensure_seeded(self) -> None:
        async with self._lock:
            if not self.connected and not await self._connect():
                return
            try:
                await self._verify_ready()
                if not self.demo_ready:
                    await self._seed_demo()
                if not self.openai_ready:
                    if self.embeddings.openai_configured:
                        await self._seed_openai()
                    if not self.openai_ready:
                        await self._adopt_existing_openai()
            except Exception as exc:  # noqa: BLE001
                logger.exception("Qdrant seeding failed")
                self.connected = False
                self._note("qdrant", f"Qdrant error during seeding: {type(exc).__name__}")

    async def _verify_ready(self) -> None:
        """Detect lost data (e.g. Qdrant volume wiped) so we reseed."""
        if self.demo_ready:
            info = await asyncio.to_thread(self._inspect, self.demo_collection)
            self.demo_ready = bool(info and info.count >= len(POLICIES))
        if self.openai_ready:
            info = await asyncio.to_thread(self._inspect, self.primary_collection)
            self.openai_ready = bool(info and info.count > 0 and info.size == self.openai_dim)

    # ---- low level (sync, run in threads) -------------------------------
    def _inspect(self, name: str) -> _Inspect | None:
        assert self.client is not None
        if not self.client.collection_exists(name):
            return None
        info = self.client.get_collection(name)
        vectors = info.config.params.vectors
        size = vectors.size if isinstance(vectors, models.VectorParams) else None
        return _Inspect(size=size, count=self.client.count(name, exact=True).count)

    def _ensure_collection(self, name: str, dim: int) -> bool:
        """Make `name` usable with vectors of size `dim`. Never silently drops populated data."""
        assert self.client is not None
        info = self._inspect(name)
        create = models.VectorParams(size=dim, distance=models.Distance.COSINE)
        if info is None:
            self.client.create_collection(name, vectors_config=create)
            return True
        if info.size == dim:
            return True
        if info.count == 0 or self._s.qdrant_recreate_on_mismatch:
            logger.warning("Recreating Qdrant collection %s (size %s -> %d, %d points)",
                           name, info.size, dim, info.count)
            self.client.delete_collection(name)
            self.client.create_collection(name, vectors_config=create)
            return True
        logger.warning(
            "Qdrant collection %s has vector size %s with %d points but %d is required; NOT deleting it. "
            "Delete it manually or set QDRANT_RECREATE_ON_MISMATCH=true to rebuild.",
            name, info.size, info.count, dim)
        return False

    def _upsert(self, name: str, vectors: list[list[float]], mode: str, model: str) -> None:
        assert self.client is not None
        points = [models.PointStruct(id=i + 1, vector=vec, payload=_payload(i, mode, model))
                  for i, vec in enumerate(vectors)]
        self.client.upsert(collection_name=name, points=points, wait=True)

    # ---- seeding ---------------------------------------------------------
    async def _seed_demo(self) -> None:
        vectors = [self.embeddings.embed_offline(body) for _, body in POLICIES]
        ok = await asyncio.to_thread(self._ensure_collection, self.demo_collection, self._s.offline_dimensions)
        if not ok:
            self._note("demo_collection", f"Collection {self.demo_collection} is incompatible and non-empty; "
                                          "demo search uses in-memory fallback")
            return
        await asyncio.to_thread(self._upsert, self.demo_collection, vectors, MODE_DEMO, "offline-hashed-bow")
        self.demo_ready = True
        self._note("demo_collection", None)
        logger.info("Seeded %d demo-fallback policy vectors into %s", len(vectors), self.demo_collection)

    async def _seed_openai(self) -> None:
        try:
            vectors = await self.embeddings.embed_openai_batch(
                [body for _, body in POLICIES], force=True, attempts=self._s.openai_seed_attempts)
        except OpenAIUnavailable as exc:
            self._note("openai_seed", f"OpenAI embeddings unavailable at seed time ({exc.reason}); "
                                      "serving demo-fallback vectors, will retry in background")
            logger.warning("OpenAI seeding failed (%s); using demo-fallback vectors", exc.reason)
            return
        dim = len(vectors[0])
        ok = await asyncio.to_thread(self._ensure_collection, self.primary_collection, dim)
        if not ok:
            self._note("openai_seed", f"Collection {self.primary_collection} has an incompatible vector size and "
                                      "data; OpenAI vectors not stored, serving demo-fallback")
            return
        await asyncio.to_thread(self._upsert, self.primary_collection, vectors, MODE_OPENAI,
                                self.embeddings.model)
        self.openai_ready, self.openai_dim = True, dim
        self._note("openai_seed", None)
        logger.info("Seeded %d OpenAI policy vectors (dim=%d) into %s", len(vectors), dim, self.primary_collection)

    async def _adopt_existing_openai(self) -> None:
        """Use an already-populated OpenAI-sized collection even if re-seeding failed just now."""
        expected = self._s.expected_openai_dimensions
        info = await asyncio.to_thread(self._inspect, self.primary_collection)
        if info and info.count > 0 and info.size == expected and info.size != self._s.offline_dimensions:
            self.openai_ready, self.openai_dim = True, info.size
            logger.info("Using existing populated collection %s (dim=%d, %d points)",
                        self.primary_collection, info.size, info.count)

    # ---- search ------------------------------------------------------------
    async def search(self, query: str, limit: int = 3) -> SearchOutcome:
        reason: str | None = None
        if self.connected and self.openai_ready and self.openai_dim:
            try:
                vector = (await self.embeddings.embed_openai_batch([query]))[0]
                if len(vector) != self.openai_dim:
                    raise OpenAIUnavailable(f"embedding size {len(vector)} != collection size {self.openai_dim}")
                hits = await self._query(self.primary_collection, vector, limit)
                return SearchOutcome(hits, MODE_OPENAI, self.primary_collection, "qdrant")
            except OpenAIUnavailable as exc:
                reason = exc.reason
            except Exception as exc:  # noqa: BLE001
                logger.warning("OpenAI-mode knowledge search failed: %s", type(exc).__name__)
                reason = type(exc).__name__
        elif self.embeddings.openai_configured:
            reason = "OpenAI-embedded collection not ready"
        else:
            reason = "OPENAI_API_KEY is not configured"

        vector = self.embeddings.embed_offline(query)
        if self.connected and self.demo_ready:
            try:
                hits = await self._query(self.demo_collection, vector, limit)
                return SearchOutcome(hits, MODE_DEMO, self.demo_collection, "qdrant", reason)
            except Exception as exc:  # noqa: BLE001
                logger.warning("Demo-mode knowledge search failed: %s", type(exc).__name__)
        return SearchOutcome(self._memory_search(vector, limit), MODE_DEMO, None, "in-memory", reason)

    async def _query(self, collection: str, vector: list[float], limit: int) -> list[dict[str, Any]]:
        assert self.client is not None
        client = self.client
        res = await asyncio.to_thread(
            lambda: client.query_points(collection_name=collection, query=vector, limit=limit, with_payload=True))
        return [{"score": h.score, "payload": h.payload} for h in res.points]

    def _memory_search(self, vector: list[float], limit: int) -> list[dict[str, Any]]:
        if self._memory_vectors is None:
            self._memory_vectors = [self.embeddings.embed_offline(body) for _, body in POLICIES]
        scored = sorted(((_cosine(vector, v), i) for i, v in enumerate(self._memory_vectors)), reverse=True)
        return [{"score": s, "payload": _payload(i, MODE_DEMO, "offline-hashed-bow")} for s, i in scored[:limit]]

    # ---- reporting -----------------------------------------------------------
    async def stats(self) -> list[dict[str, Any]]:
        """Per-collection info straight from Qdrant (real points_count)."""
        out: list[dict[str, Any]] = []
        for name, mode in ((self.primary_collection, MODE_OPENAI), (self.demo_collection, MODE_DEMO)):
            entry: dict[str, Any] = {"name": name, "embedding_mode": mode, "exists": False,
                                     "dimensions": None, "points": 0}
            if self.connected and self.client is not None:
                try:
                    info = await asyncio.to_thread(self._inspect, name)
                    if info:
                        entry.update(exists=True, dimensions=info.size, points=info.count)
                except Exception as exc:  # noqa: BLE001
                    entry["error"] = type(exc).__name__
            out.append(entry)
        return out


@lru_cache
def get_knowledge_store() -> KnowledgeStore:
    return KnowledgeStore(get_settings(), get_embedding_service())
