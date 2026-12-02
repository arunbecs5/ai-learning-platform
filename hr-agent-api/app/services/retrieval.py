"""Knowledge-base retrieval and RAG.

Vector search runs against the KB's own Qdrant collection. The query is embedded
in the *same space as the collection*: OpenAI / Ollama when the collection holds
those vectors and the provider works, offline demo vectors when the collection
holds demo vectors. If neither is possible a lexical scan over Postgres chunks
is used and labeled.
"""
from __future__ import annotations

import logging
import time
import uuid
from typing import Any

import asyncpg

from app.core.config import get_settings
from app.core.errors import NotFoundError
from app.services import kb_vectors
from app.services.embeddings import MODE_DEMO, get_embedding_service, mode_label, offline_vector
from app.services.llm import DOCUMENT_SYSTEM_PROMPT, get_llm_service

logger = logging.getLogger("hr_agent.retrieval")

DEMO_MODEL = "offline-hashed-bow"


def _result_from_payload(score: float, payload: dict[str, Any], point_id: str | None = None) -> dict[str, Any]:
    return {
        "chunk_id": payload.get("chunk_id") or point_id,
        "document_id": payload.get("document_id"),
        "filename": payload.get("filename"),
        "title": payload.get("title") or payload.get("filename"),
        "chunk_index": payload.get("chunk_index"),
        "page_number": payload.get("page_number"),
        "score": round(float(score), 6),
        "content": payload.get("content", ""),
        "embedding_mode": payload.get("embedding_mode"),
    }


async def _lexical_search(pool: asyncpg.Pool, kb_id: uuid.UUID, query: str, top_k: int,
                          threshold: float | None) -> list[dict[str, Any]]:
    dim = get_settings().offline_dimensions
    qv = offline_vector(query, dim)
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """SELECT c.id, c.document_id, c.chunk_index, c.content, c.page_number, d.filename,
                      c.metadata->>'title' AS title
               FROM document_chunks c JOIN documents d ON d.id=c.document_id
               WHERE c.knowledge_base_id=$1 LIMIT 5000""", kb_id)
    scored = []
    for r in rows:
        cv = offline_vector(r["content"], dim)
        score = sum(a * b for a, b in zip(qv, cv))
        if threshold is not None and score < threshold:
            continue
        scored.append(_result_from_payload(score, {
            "chunk_id": str(r["id"]), "document_id": str(r["document_id"]), "filename": r["filename"],
            "title": r["title"], "chunk_index": r["chunk_index"], "page_number": r["page_number"],
            "content": r["content"], "embedding_mode": MODE_DEMO}))
    scored.sort(key=lambda x: x["score"], reverse=True)
    return scored[:top_k]


async def search_kb(pool: asyncpg.Pool, kb_id: str, query: str, top_k: int = 5,
                    threshold: float | None = None) -> dict[str, Any]:
    started = time.perf_counter()
    try:
        kid = uuid.UUID(kb_id)
    except ValueError as exc:
        raise NotFoundError("Knowledge base not found") from exc
    async with pool.acquire() as conn:
        kb = await conn.fetchrow("SELECT * FROM knowledge_bases WHERE id=$1", kid)
    if not kb:
        raise NotFoundError("Knowledge base not found")
    emb = get_embedding_service()
    offline_dim = get_settings().offline_dimensions
    collection = kb["qdrant_collection"]

    info = None
    notes: list[str] = []
    try:
        info = await kb_vectors.collection_info(collection)
    except Exception as exc:  # noqa: BLE001
        notes.append(f"Qdrant unavailable ({type(exc).__name__})")

    backend, mode, model, dims, results = "qdrant", MODE_DEMO, DEMO_MODEL, None, []
    fallback_reason: str | None = None
    vector: list[float] | None = None
    if info and info["points"]:
        dims = info["dimensions"]
        emb_result = await emb.embed_for_collection(
            query, dimensions=dims, embedding_provider=kb.get("embedding_provider"))
        mode, model = emb_result.mode, emb_result.model
        fallback_reason = emb_result.fallback_reason
        if mode == MODE_DEMO and dims != offline_dim:
            # Live embedder failed for a live-indexed KB — do not search with wrong-space vectors.
            notes.append(fallback_reason or "Query embedding unavailable for this collection")
            vector = None
        elif emb_result.dimensions != dims:
            notes.append(f"Query vector is {emb_result.dimensions}-d but collection is {dims}-d")
            vector = None
        else:
            vector = emb_result.vector
    else:
        notes.append("Collection is missing or empty" if not notes else "")
    notes = [n for n in notes if n]

    if vector is not None:
        try:
            hits = await kb_vectors.search(collection, vector, top_k, threshold)
            results = [_result_from_payload(h["score"], h["payload"], h["id"]) for h in hits]
        except Exception as exc:  # noqa: BLE001
            logger.warning("Vector search failed for %s: %s", collection, type(exc).__name__)
            notes.append(f"Vector search failed ({type(exc).__name__})")
            vector = None
    if vector is None:
        backend, mode, model = "postgres-lexical", MODE_DEMO, DEMO_MODEL
        results = await _lexical_search(pool, kid, query, top_k, threshold)
        notes.append("Used lexical demo-fallback scan over Postgres chunks (not vector search)")
    elif mode == MODE_DEMO:
        model = DEMO_MODEL

    return {
        "knowledge_base_id": kb_id, "knowledge_base": kb["name"], "query": query, "top_k": top_k,
        "threshold": threshold, "collection": collection, "backend": backend,
        "embedding": {"mode": mode, "model": model, "dimensions": dims or (len(vector) if vector else offline_dim),
                      "fallback_reason": fallback_reason, "label": mode_label(mode, model)},
        "results": results, "notes": notes, "latency_ms": int((time.perf_counter() - started) * 1000),
    }


def _build_context(results: list[dict[str, Any]], limit_chars: int = 6000) -> str:
    parts, used = [], 0
    for i, r in enumerate(results, start=1):
        block = f"[{i}] {r['title']} ({r['filename']}): {r['content']}"
        if used + len(block) > limit_chars:
            break
        parts.append(block)
        used += len(block)
    return "\n\n".join(parts)


def sources_of(results: list[dict[str, Any]]) -> list[dict[str, str]]:
    seen, out = set(), []
    for r in results:
        key = (r["title"], r["filename"])
        if key not in seen:
            seen.add(key)
            out.append({"title": str(r["title"] or r["filename"]), "source": str(r["filename"] or "")})
    return out


async def rag_answer(query: str, results: list[dict[str, Any]]) -> dict[str, Any]:
    """Build context from `results` and call the LLM (labeled extractive fallback when OpenAI fails)."""
    if not results:
        return {"answer": "I could not find relevant information in this knowledge base.", "context": "",
                "llm": {"mode": MODE_DEMO, "provider": MODE_DEMO, "model": "none", "input_tokens": 0,
                        "output_tokens": 0, "fallback_reason": "No retrieved context"}, "sources": []}
    context = _build_context(results)
    llm = await get_llm_service().complete(query, context, system_prompt=DOCUMENT_SYSTEM_PROMPT)
    answer = llm.text
    if llm.mode == MODE_DEMO:
        answer = f"Based on the most relevant document passage ({results[0]['title']}): {results[0]['content']}"
    return {"answer": answer, "context": context, "sources": sources_of(results),
            "llm": {"mode": llm.mode, "provider": llm.provider, "model": llm.model,
                    "input_tokens": llm.input_tokens, "output_tokens": llm.output_tokens,
                    "fallback_reason": llm.fallback_reason}}


async def search(pool: asyncpg.Pool, kb_id: str, query: str, top_k: int = 5, threshold: float | None = None,
                 mode: str = "retrieval") -> dict[str, Any]:
    out = await search_kb(pool, kb_id, query, top_k, threshold)
    out["mode"] = mode
    if mode == "rag":
        started = time.perf_counter()
        rag = await rag_answer(query, out["results"])
        out.update(rag)
        out["generation_latency_ms"] = int((time.perf_counter() - started) * 1000)
    return out
