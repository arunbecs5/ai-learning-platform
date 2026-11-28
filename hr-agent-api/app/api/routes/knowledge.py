"""Knowledge platform API: bases, documents, ingestion jobs, chunks, embeddings, vectors, retrieval."""
from __future__ import annotations

import re
import time
import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, File, Query, UploadFile
from pydantic import BaseModel, Field

from app.api.deps import get_pool, parse_uuid
from app.core.config import get_settings
from app.core.errors import ConflictError, NotFoundError, ServiceUnavailableError
from app.schemas.chat import KnowledgeSearchRequest
from app.services import ingestion, kb_vectors, retrieval
from app.services.chunking import STRATEGIES
from app.services.embeddings import MODE_DEMO, MODE_OPENAI, _tokens, get_embedding_service, mode_label
from app.services.qdrant_store import get_knowledge_store
from app.services.storage import get_storage

router = APIRouter(prefix="/api/knowledge", tags=["knowledge"])


# --------------------------------------------------------------------------- #
# Legacy search (unchanged contract)
# --------------------------------------------------------------------------- #
@router.post("/search")
async def search(req: KnowledgeSearchRequest):
    outcome = await get_knowledge_store().search(req.question, limit=req.limit)
    return {
        "results": outcome.results,
        "embedding_mode": outcome.embedding_mode,  # "openai" | "demo-fallback"
        "collection": outcome.collection,
        "backend": outcome.backend,  # "qdrant" | "in-memory"
        "fallback_reason": outcome.fallback_reason,
    }


# --------------------------------------------------------------------------- #
# Schemas
# --------------------------------------------------------------------------- #
class KBCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    business_domain: str = "HR"
    chunking_strategy: Literal["fixed", "recursive", "paragraph"] = "recursive"
    chunk_size: int = Field(800, ge=100, le=8000)
    chunk_overlap: int = Field(120, ge=0, le=2000)
    embedding_provider: str = "openai"
    embedding_model: str | None = None
    similarity_metric: Literal["cosine", "dot", "euclid"] = "cosine"


class KBUpdate(BaseModel):
    name: str | None = Field(None, min_length=1, max_length=120)
    description: str | None = None
    business_domain: str | None = None
    chunking_strategy: Literal["fixed", "recursive", "paragraph"] | None = None
    chunk_size: int | None = Field(None, ge=100, le=8000)
    chunk_overlap: int | None = Field(None, ge=0, le=2000)
    status: str | None = None


class TextIn(BaseModel):
    text: str = Field(min_length=1, max_length=20000)


class CompareIn(BaseModel):
    text_a: str = Field(min_length=1, max_length=20000)
    text_b: str = Field(min_length=1, max_length=20000)


class RetrievalIn(BaseModel):
    knowledge_base_id: str = Field(min_length=1)
    query: str = Field(min_length=1, max_length=4000)
    top_k: int = Field(5, ge=1, le=50)
    threshold: float | None = Field(None, ge=-1, le=1)
    # UI historically sent score_threshold; accept both names.
    score_threshold: float | None = Field(None, ge=-1, le=1)
    mode: Literal["retrieval", "rag"] = "retrieval"

    def effective_threshold(self) -> float | None:
        return self.threshold if self.threshold is not None else self.score_threshold


def _slug(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")[:40] or "kb"


# --------------------------------------------------------------------------- #
# Knowledge bases
# --------------------------------------------------------------------------- #
@router.get("/bases")
async def list_bases(pool=Depends(get_pool)):
    async with pool.acquire() as c:
        rows = await c.fetch("SELECT * FROM knowledge_bases ORDER BY created_at")
    return [dict(r) for r in rows]


@router.post("/bases", status_code=201)
async def create_base(body: KBCreate, pool=Depends(get_pool)):
    s = get_settings()
    overlap = min(body.chunk_overlap, body.chunk_size // 2)
    model = body.embedding_model or s.openai_embedding_model
    dims = s.expected_openai_dimensions if s.openai_configured else s.offline_dimensions
    async with pool.acquire() as c:
        if await c.fetchval("SELECT 1 FROM knowledge_bases WHERE lower(name)=lower($1)", body.name):
            raise ConflictError("A knowledge base with this name already exists")
        collection = f"kb_{_slug(body.name)}"
        if await c.fetchval("SELECT 1 FROM knowledge_bases WHERE qdrant_collection=$1", collection):
            collection = f"{collection}_{uuid.uuid4().hex[:6]}"
        row = await c.fetchrow(
            """INSERT INTO knowledge_bases(name,description,business_domain,chunking_strategy,chunk_size,chunk_overlap,
                   embedding_provider,embedding_model,vector_dimensions,similarity_metric,qdrant_collection)
               VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *""",
            body.name, body.description, body.business_domain, body.chunking_strategy, body.chunk_size, overlap,
            body.embedding_provider, model, dims, body.similarity_metric, collection)
    return dict(row)


async def _get_base(pool, kb_id: str) -> dict[str, Any]:
    kid = parse_uuid(kb_id, "Knowledge base")
    async with pool.acquire() as c:
        row = await c.fetchrow("SELECT * FROM knowledge_bases WHERE id=$1", kid)
    if not row:
        raise NotFoundError("Knowledge base not found")
    return dict(row)


@router.get("/bases/{kb_id}")
async def get_base(kb_id: str, pool=Depends(get_pool)):
    kb = await _get_base(pool, kb_id)
    async with pool.acquire() as c:
        statuses = await c.fetch("SELECT status, count(*) n FROM documents WHERE knowledge_base_id=$1 GROUP BY status",
                                 kb["id"])
    kb["documents_by_status"] = {r["status"]: int(r["n"]) for r in statuses}
    try:
        kb["collection_info"] = await kb_vectors.collection_info(kb["qdrant_collection"])
    except Exception:  # noqa: BLE001
        kb["collection_info"] = None
    return kb


@router.patch("/bases/{kb_id}")
async def update_base(kb_id: str, body: KBUpdate, pool=Depends(get_pool)):
    kb = await _get_base(pool, kb_id)
    changes = body.model_dump(exclude_none=True)
    if not changes:
        return kb
    size = changes.get("chunk_size", kb["chunk_size"])
    overlap = min(changes.get("chunk_overlap", kb["chunk_overlap"]), size // 2)
    changes["chunk_overlap"] = overlap
    cols = list(changes)
    sets = ", ".join(f"{col}=${i + 2}" for i, col in enumerate(cols))
    async with pool.acquire() as c:
        if "name" in changes and await c.fetchval(
                "SELECT 1 FROM knowledge_bases WHERE lower(name)=lower($1) AND id<>$2", changes["name"], kb["id"]):
            raise ConflictError("A knowledge base with this name already exists")
        row = await c.fetchrow(f"UPDATE knowledge_bases SET {sets}, updated_at=now() WHERE id=$1 RETURNING *",
                               kb["id"], *[changes[col] for col in cols])
    out = dict(row)
    if {"chunking_strategy", "chunk_size", "chunk_overlap"} & set(body.model_dump(exclude_none=True)):
        out["notice"] = "Chunking settings changed; run POST /bases/{id}/reindex to apply them to existing documents."
    return out


@router.delete("/bases/{kb_id}", status_code=204)
async def delete_base(kb_id: str, pool=Depends(get_pool)):
    await _get_base(pool, kb_id)
    await ingestion.delete_knowledge_base(pool, kb_id)


@router.post("/bases/{kb_id}/reindex", status_code=202)
async def reindex_base(kb_id: str, pool=Depends(get_pool)):
    await _get_base(pool, kb_id)
    return await ingestion.reindex_kb(pool, kb_id)


# --------------------------------------------------------------------------- #
# Documents
# --------------------------------------------------------------------------- #
_DOC_COLS = """d.id, d.knowledge_base_id, kb.name AS knowledge_base_name, d.filename, d.content_type, d.file_size,
    d.checksum, d.storage_bucket, d.storage_key, d.status, d.error_message, d.chunk_count, d.embedding_count,
    d.metadata, d.uploaded_at, d.indexed_at, lj.id AS latest_job_id, lj.status AS latest_job_status,
    lj.current_stage AS latest_job_stage"""
_DOC_FROM = """FROM documents d JOIN knowledge_bases kb ON kb.id=d.knowledge_base_id
    LEFT JOIN LATERAL (SELECT id,status,current_stage FROM ingestion_jobs j WHERE j.document_id=d.id
                       ORDER BY created_at DESC LIMIT 1) lj ON TRUE"""


@router.get("/bases/{kb_id}/documents")
async def list_kb_documents(kb_id: str, pool=Depends(get_pool)):
    kb = await _get_base(pool, kb_id)
    async with pool.acquire() as c:
        rows = await c.fetch(f"SELECT {_DOC_COLS} {_DOC_FROM} WHERE d.knowledge_base_id=$1 ORDER BY d.uploaded_at DESC",
                             kb["id"])
    return [dict(r) for r in rows]


@router.post("/bases/{kb_id}/documents", status_code=202)
async def upload_documents(kb_id: str, files: list[UploadFile] = File(...), pool=Depends(get_pool)):
    await _get_base(pool, kb_id)
    out = []
    for f in files:
        data = await f.read()
        doc, job = await ingestion.create_document(pool, kb_id, f.filename or "upload", f.content_type, data)
        out.append({"document": {k: doc[k] for k in ("id", "filename", "content_type", "file_size", "status")},
                    "job": {"id": job["id"], "status": job["status"]}})
    return {"uploaded": out, "count": len(out)}


@router.get("/documents")
async def list_documents(knowledge_base_id: str | None = None, status: str | None = None,
                         limit: int = Query(200, ge=1, le=1000), pool=Depends(get_pool)):
    where, args = [], []
    if knowledge_base_id:
        args.append(parse_uuid(knowledge_base_id, "Knowledge base"))
        where.append(f"d.knowledge_base_id=${len(args)}")
    if status:
        args.append(status)
        where.append(f"d.status=${len(args)}")
    args.append(limit)
    sql = (f"SELECT {_DOC_COLS} {_DOC_FROM} " + (f"WHERE {' AND '.join(where)} " if where else "")
           + f"ORDER BY d.uploaded_at DESC LIMIT ${len(args)}")
    async with pool.acquire() as c:
        rows = await c.fetch(sql, *args)
    return [dict(r) for r in rows]


@router.get("/documents/{doc_id}")
async def get_document(doc_id: str, pool=Depends(get_pool)):
    did = parse_uuid(doc_id, "Document")
    async with pool.acquire() as c:
        row = await c.fetchrow(f"SELECT {_DOC_COLS}, d.extracted_text {_DOC_FROM} WHERE d.id=$1", did)
    if not row:
        raise NotFoundError("Document not found")
    out = dict(row)
    text = out.pop("extracted_text") or ""
    out["extracted_text_chars"] = len(text)
    out["extracted_text_preview"] = text[:2000]
    return out


@router.delete("/documents/{doc_id}", status_code=204)
async def delete_document(doc_id: str, pool=Depends(get_pool)):
    parse_uuid(doc_id, "Document")
    await ingestion.delete_document(pool, doc_id)


@router.get("/documents/{doc_id}/jobs")
async def document_jobs(doc_id: str, pool=Depends(get_pool)):
    did = parse_uuid(doc_id, "Document")
    async with pool.acquire() as c:
        if not await c.fetchval("SELECT 1 FROM documents WHERE id=$1", did):
            raise NotFoundError("Document not found")
        rows = await c.fetch("SELECT * FROM ingestion_jobs WHERE document_id=$1 ORDER BY created_at DESC", did)
    return [dict(r) for r in rows]


# --------------------------------------------------------------------------- #
# Jobs
# --------------------------------------------------------------------------- #
@router.get("/jobs/{job_id}")
async def get_job(job_id: str, pool=Depends(get_pool)):
    jid = parse_uuid(job_id, "Job")
    async with pool.acquire() as c:
        job = await c.fetchrow(
            """SELECT j.*, d.filename, kb.name AS knowledge_base_name
               FROM ingestion_jobs j JOIN documents d ON d.id=j.document_id
               JOIN knowledge_bases kb ON kb.id=j.knowledge_base_id WHERE j.id=$1""", jid)
        if not job:
            raise NotFoundError("Job not found")
        stages = await c.fetch("SELECT * FROM ingestion_stages WHERE job_id=$1 ORDER BY stage_order", jid)
    out = dict(job)
    out["stages"] = [dict(s) for s in stages]
    return out


@router.post("/jobs/{job_id}/retry", status_code=202)
async def retry_job(job_id: str, pool=Depends(get_pool)):
    parse_uuid(job_id, "Job")
    return await ingestion.retry_job(pool, job_id)


# --------------------------------------------------------------------------- #
# Chunks
# --------------------------------------------------------------------------- #
@router.get("/chunks")
async def list_chunks(knowledge_base_id: str | None = None, document_id: str | None = None,
                      limit: int = Query(100, ge=1, le=1000), offset: int = Query(0, ge=0),
                      pool=Depends(get_pool)):
    where, args = [], []
    if knowledge_base_id:
        args.append(parse_uuid(knowledge_base_id, "Knowledge base"))
        where.append(f"c.knowledge_base_id=${len(args)}")
    if document_id:
        args.append(parse_uuid(document_id, "Document"))
        where.append(f"c.document_id=${len(args)}")
    args += [limit, offset]
    sql = (f"""SELECT c.id, c.document_id, c.knowledge_base_id, d.filename, c.chunk_index, c.char_count,
                      c.token_estimate, c.page_number, c.qdrant_point_id, c.embedding_model, c.embedding_mode,
                      c.embedding_preview, c.metadata, c.created_at, left(c.content, 300) AS content_preview
               FROM document_chunks c JOIN documents d ON d.id=c.document_id """
           + (f"WHERE {' AND '.join(where)} " if where else "")
           + f"ORDER BY d.filename, c.chunk_index LIMIT ${len(args) - 1} OFFSET ${len(args)}")
    async with pool.acquire() as c:
        rows = await c.fetch(sql, *args)
    return [dict(r) for r in rows]


@router.get("/chunks/{chunk_id}")
async def get_chunk(chunk_id: str, pool=Depends(get_pool)):
    cid = parse_uuid(chunk_id, "Chunk")
    async with pool.acquire() as c:
        row = await c.fetchrow(
            """SELECT c.*, d.filename, kb.name AS knowledge_base_name, kb.qdrant_collection
               FROM document_chunks c JOIN documents d ON d.id=c.document_id
               JOIN knowledge_bases kb ON kb.id=c.knowledge_base_id WHERE c.id=$1""", cid)
    if not row:
        raise NotFoundError("Chunk not found")
    return dict(row)


# --------------------------------------------------------------------------- #
# Embeddings playground
# --------------------------------------------------------------------------- #
def _label(mode: str, model: str) -> str:
    return mode_label(mode, model)


def _cosine(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = sum(x * x for x in a) ** 0.5 or 1.0
    nb = sum(y * y for y in b) ** 0.5 or 1.0
    return dot / (na * nb)


@router.post("/embeddings/generate")
async def embeddings_generate(body: TextIn):
    started = time.perf_counter()
    r = await get_embedding_service().embed(body.text)
    return {
        "model": r.model, "mode": r.mode, "label": _label(r.mode, r.model), "dimensions": r.dimensions,
        "vector_preview": [round(x, 6) for x in r.vector[:16]],
        "l2_norm": round(sum(x * x for x in r.vector) ** 0.5, 6),
        "fallback_reason": r.fallback_reason, "latency_ms": int((time.perf_counter() - started) * 1000),
        "input_chars": len(body.text), "token_estimate": max(1, len(body.text) // 4),
    }


@router.post("/embeddings/compare")
async def embeddings_compare(body: CompareIn):
    started = time.perf_counter()
    svc = get_embedding_service()
    a, b = await svc.embed(body.text_a), await svc.embed(body.text_b)
    note = None
    if a.mode != b.mode or a.dimensions != b.dimensions:
        # Never compare vectors from different spaces: re-embed both with the offline model.
        va, vb = svc.embed_offline(body.text_a), svc.embed_offline(body.text_b)
        mode, model, dims = MODE_DEMO, "offline-hashed-bow", len(va)
        reason = a.fallback_reason or b.fallback_reason
        note = "Embedding modes differed between the two texts; both were re-embedded with demo-fallback vectors."
    else:
        va, vb, mode, model, dims, reason = a.vector, b.vector, a.mode, a.model, a.dimensions, a.fallback_reason
    sim = _cosine(va, vb)
    shared = sorted(set(_tokens(body.text_a)) & set(_tokens(body.text_b)))
    band = ("very similar" if sim >= 0.85 else "similar" if sim >= 0.6 else "somewhat related" if sim >= 0.35
            else "weakly related" if sim >= 0.15 else "unrelated")
    return {
        "cosine_similarity": round(sim, 6), "interpretation": band, "mode": mode, "model": model,
        "label": _label(mode, model), "dimensions": dims, "fallback_reason": reason, "note": note,
        "explanation": {
            "method": "cosine similarity = dot(a,b) / (|a|·|b|), range -1..1",
            "shared_terms": shared[:30],
            "caveat": ("Demo-fallback vectors only capture shared words/bigrams, not meaning." if mode == MODE_DEMO
                       else "Live-model embeddings capture semantic similarity."),
        },
        "vector_a_preview": [round(x, 6) for x in va[:8]], "vector_b_preview": [round(x, 6) for x in vb[:8]],
        "latency_ms": int((time.perf_counter() - started) * 1000),
    }


# --------------------------------------------------------------------------- #
# Vector store inspection
# --------------------------------------------------------------------------- #
@router.get("/vectors/collections")
async def vector_collections(pool=Depends(get_pool)):
    try:
        cols = await kb_vectors.list_collections()
    except Exception as exc:  # noqa: BLE001
        raise ServiceUnavailableError(f"Qdrant unavailable ({type(exc).__name__})") from exc
    async with pool.acquire() as c:
        kbs = await c.fetch("SELECT id,name,qdrant_collection FROM knowledge_bases")
    by_collection = {k["qdrant_collection"]: k for k in kbs}
    return [{**col, "knowledge_base_id": str(by_collection[col["name"]]["id"]) if col["name"] in by_collection else None,
             "knowledge_base_name": by_collection[col["name"]]["name"] if col["name"] in by_collection else None}
            for col in cols]


@router.get("/vectors/collections/{name}/points")
async def collection_points(name: str, limit: int = Query(20, ge=1, le=200)):
    try:
        info = await kb_vectors.collection_info(name)
        if info is None:
            raise NotFoundError("Collection not found")
        points = await kb_vectors.scroll_points(name, limit)
    except NotFoundError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise ServiceUnavailableError(f"Qdrant unavailable ({type(exc).__name__})") from exc
    for p in points:
        payload = dict(p["payload"])
        text = payload.get("content") or payload.get("text")
        if isinstance(text, str) and len(text) > 300:
            payload["content" if "content" in payload else "text"] = text[:300] + "…"
        p["payload"] = payload
    return {"collection": info, "limit": limit, "points": points}


# --------------------------------------------------------------------------- #
# Retrieval playground
# --------------------------------------------------------------------------- #
@router.post("/retrieval/search")
async def retrieval_search(body: RetrievalIn, pool=Depends(get_pool)):
    return await retrieval.search(
        pool, body.knowledge_base_id, body.query, body.top_k, body.effective_threshold(), body.mode
    )


@router.get("/storage/status")
async def storage_status():
    return await get_storage().status()
