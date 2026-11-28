"""Qdrant helpers for knowledge-base collections (thin async wrappers over the sync client)."""
from __future__ import annotations

import asyncio
import logging
from functools import lru_cache
from typing import Any

from qdrant_client import QdrantClient, models

from app.core.config import get_settings

logger = logging.getLogger("hr_agent.kb_vectors")

_DISTANCES = {"cosine": models.Distance.COSINE, "dot": models.Distance.DOT,
              "euclid": models.Distance.EUCLID, "euclidean": models.Distance.EUCLID}


class VectorStoreError(Exception):
    pass


class DimensionMismatch(VectorStoreError):
    def __init__(self, name: str, existing: int | None, required: int, points: int):
        super().__init__(f"Collection {name} holds {points} vectors of size {existing}; {required} required")
        self.existing, self.required, self.points = existing, required, points


@lru_cache
def _client() -> QdrantClient:
    return QdrantClient(url=get_settings().qdrant_url, timeout=15)


def _run(fn, *args, **kwargs):
    return asyncio.to_thread(fn, *args, **kwargs)


def _info_sync(name: str) -> dict[str, Any] | None:
    c = _client()
    if not c.collection_exists(name):
        return None
    info = c.get_collection(name)
    vectors = info.config.params.vectors
    size = vectors.size if isinstance(vectors, models.VectorParams) else None
    dist = vectors.distance.value if isinstance(vectors, models.VectorParams) else None
    return {"name": name, "dimensions": size, "distance": dist,
            "points": c.count(name, exact=True).count}


async def collection_info(name: str) -> dict[str, Any] | None:
    return await _run(_info_sync, name)


async def list_collections() -> list[dict[str, Any]]:
    def _list() -> list[dict[str, Any]]:
        names = [c.name for c in _client().get_collections().collections]
        return [i for i in (_info_sync(n) for n in sorted(names)) if i]
    return await _run(_list)


def _ensure_sync(name: str, dim: int, metric: str) -> None:
    c = _client()
    info = _info_sync(name)
    params = models.VectorParams(size=dim, distance=_DISTANCES.get(metric, models.Distance.COSINE))
    if info is None:
        c.create_collection(name, vectors_config=params)
        return
    if info["dimensions"] == dim:
        return
    if info["points"] == 0:
        c.delete_collection(name)
        c.create_collection(name, vectors_config=params)
        return
    raise DimensionMismatch(name, info["dimensions"], dim, info["points"])


async def ensure_collection(name: str, dim: int, metric: str = "cosine") -> None:
    await _run(_ensure_sync, name, dim, metric)


async def upsert_points(name: str, points: list[tuple[str, list[float], dict[str, Any]]]) -> None:
    def _up() -> None:
        structs = [models.PointStruct(id=pid, vector=vec, payload=payload) for pid, vec, payload in points]
        for i in range(0, len(structs), 128):
            _client().upsert(collection_name=name, points=structs[i:i + 128], wait=True)
    await _run(_up)


def _doc_filter(document_id: str) -> models.Filter:
    return models.Filter(must=[models.FieldCondition(key="document_id",
                                                     match=models.MatchValue(value=document_id))])


async def delete_document_points(name: str, document_id: str) -> None:
    def _del() -> None:
        c = _client()
        if c.collection_exists(name):
            c.delete(collection_name=name, points_selector=models.FilterSelector(filter=_doc_filter(document_id)),
                     wait=True)
    await _run(_del)


async def count_document_points(name: str, document_id: str) -> int:
    def _count() -> int:
        c = _client()
        if not c.collection_exists(name):
            return 0
        return c.count(name, count_filter=_doc_filter(document_id), exact=True).count
    return await _run(_count)


async def delete_collection(name: str) -> None:
    def _del() -> None:
        c = _client()
        if c.collection_exists(name):
            c.delete_collection(name)
    await _run(_del)


async def search(name: str, vector: list[float], limit: int, threshold: float | None) -> list[dict[str, Any]]:
    def _search() -> list[dict[str, Any]]:
        res = _client().query_points(collection_name=name, query=vector, limit=limit, with_payload=True,
                                     score_threshold=threshold)
        return [{"id": str(h.id), "score": float(h.score), "payload": h.payload or {}} for h in res.points]
    return await _run(_search)


async def scroll_points(name: str, limit: int) -> list[dict[str, Any]]:
    def _scroll() -> list[dict[str, Any]]:
        points, _ = _client().scroll(collection_name=name, limit=limit, with_payload=True, with_vectors=True)
        out = []
        for p in points:
            vec = p.vector if isinstance(p.vector, list) else []
            out.append({"id": str(p.id), "payload": p.payload or {}, "dimensions": len(vec),
                        "vector_preview": [round(float(x), 6) for x in vec[:8]]})
        return out
    return await _run(_scroll)
