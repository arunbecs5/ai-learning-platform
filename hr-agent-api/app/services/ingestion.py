"""Document ingestion pipeline with real, persisted stage tracking.

Stages (rows in ``ingestion_stages``) are created when a job is created and
updated as the pipeline runs in a background ``asyncio`` task::

    upload_received -> file_validation -> original_storage -> document_parsing ->
    text_extraction -> text_cleaning -> metadata_extraction -> document_chunking ->
    embedding_generation -> vector_indexing -> index_validation -> completed

Jobs of one knowledge base run one at a time (per-KB lock) so the Qdrant
collection dimension is decided consistently. A failed job can be retried; the
retry restarts from the first stage that did not complete (with a few stages
re-run together because their in-memory output is not persisted).
"""
from __future__ import annotations

import asyncio
import hashlib
import logging
import re
import time
import uuid
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any

import asyncpg

from app.core.config import get_settings
from app.core.errors import AppError, ConflictError, NotFoundError
from app.services import kb_vectors
from app.services.chunking import chunk_text
from app.services.embeddings import MODE_DEMO, MODE_OLLAMA, MODE_OPENAI, _tokens, get_embedding_service, mode_label
from app.services.parsing import SUPPORTED_EXTENSIONS, ParsingError, extension_of, parse_document
from app.services.storage import LOCAL_BUCKET, get_storage, safe_filename

logger = logging.getLogger("hr_agent.ingestion")

STAGES: list[tuple[str, str]] = [
    ("upload_received", "Upload received"),
    ("file_validation", "File validation"),
    ("original_storage", "Original file storage"),
    ("document_parsing", "Document parsing"),
    ("text_extraction", "Text extraction"),
    ("text_cleaning", "Text cleaning"),
    ("metadata_extraction", "Metadata extraction"),
    ("document_chunking", "Document chunking"),
    ("embedding_generation", "Embedding generation"),
    ("vector_indexing", "Vector indexing"),
    ("index_validation", "Index validation"),
    ("completed", "Completed"),
]
STAGE_INDEX = {key: i for i, (key, _) in enumerate(STAGES)}
# Stages whose in-memory output is not persisted: restart from an earlier stage on retry.
_RESTART_FROM = {"text_extraction": "document_parsing", "text_cleaning": "document_parsing",
                 "metadata_extraction": "document_parsing", "document_chunking": "document_parsing",
                 "vector_indexing": "embedding_generation"}

DEMO_LABEL = mode_label(MODE_DEMO, "offline-hashed-bow")
EMBED_BATCH = 64

_tasks: dict[str, asyncio.Task] = {}
_task_docs: dict[str, str] = {}
_kb_locks: dict[str, asyncio.Lock] = {}


def _lock_for(kb_id: str) -> asyncio.Lock:
    return _kb_locks.setdefault(kb_id, asyncio.Lock())


def _snip(text: str, n: int = 300) -> str:
    text = text.strip()
    return text if len(text) <= n else text[:n] + "…"


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


@dataclass
class Ctx:
    pool: asyncpg.Pool
    job_id: str
    doc: dict[str, Any]
    kb: dict[str, Any]
    raw: bytes | None = None
    pages: list[str] = field(default_factory=list)
    text: str = ""
    parse_meta: dict[str, Any] = field(default_factory=dict)
    doc_meta: dict[str, Any] = field(default_factory=dict)
    chunks: list[dict[str, Any]] = field(default_factory=list)
    vectors: list[list[float]] = field(default_factory=list)
    emb: dict[str, Any] = field(default_factory=dict)
    logs: list[dict[str, str]] = field(default_factory=list)

    def log(self, message: str, level: str = "info") -> None:
        self.logs.append({"ts": _now_iso(), "level": level, "message": message})


# --------------------------------------------------------------------------- #
# Creation / scheduling
# --------------------------------------------------------------------------- #
async def _insert_job(conn: asyncpg.Connection, doc_id, kb_id, preview: dict[str, Any]) -> asyncpg.Record:
    job = await conn.fetchrow(
        """INSERT INTO ingestion_jobs(document_id, knowledge_base_id, status, current_stage)
           VALUES($1,$2,'pending','upload_received') RETURNING *""", doc_id, kb_id)
    for order, (key, name) in enumerate(STAGES, start=1):
        if key == "upload_received":
            await conn.execute(
                """INSERT INTO ingestion_stages(job_id,stage_key,stage_name,stage_order,status,input_count,
                       output_count,logs,output_preview,started_at,ended_at,duration_ms)
                   VALUES($1,$2,$3,$4,'completed',1,1,$5,$6,now(),now(),0)""",
                job["id"], key, name, order,
                [{"ts": _now_iso(), "level": "info", "message": "File received by the API"}], preview)
        else:
            await conn.execute(
                "INSERT INTO ingestion_stages(job_id,stage_key,stage_name,stage_order) VALUES($1,$2,$3,$4)",
                job["id"], key, name, order)
    return job


async def create_document(pool: asyncpg.Pool, kb_id: str, filename: str, content_type: str | None,
                          data: bytes) -> tuple[dict[str, Any], dict[str, Any]]:
    """Persist the document + job rows, stage the bytes, and start the background pipeline."""
    storage = get_storage()
    safe = safe_filename(filename)
    async with pool.acquire() as conn:
        kb = await conn.fetchrow("SELECT id FROM knowledge_bases WHERE id=$1", uuid.UUID(str(kb_id)))
        if not kb:
            raise NotFoundError("Knowledge base not found")
        doc = await conn.fetchrow(
            """INSERT INTO documents(knowledge_base_id, filename, content_type, file_size, status)
               VALUES($1,$2,$3,$4,'uploaded') RETURNING *""",
            kb["id"], safe, content_type or "application/octet-stream", len(data))
    await storage.stage(str(doc["id"]), data)
    async with pool.acquire() as conn:
        job = await _insert_job(conn, doc["id"], kb["id"], {"filename": safe, "size_bytes": len(data),
                                                           "content_type": content_type})
        await _refresh_kb_counts(conn, kb["id"])
    schedule_job(pool, str(job["id"]))
    return dict(doc), dict(job)


def schedule_job(pool: asyncpg.Pool, job_id: str) -> None:
    task = asyncio.create_task(_run_job(pool, job_id), name=f"ingest-{job_id}")
    _tasks[job_id] = task
    task.add_done_callback(lambda _t, j=job_id: (_tasks.pop(j, None), _task_docs.pop(j, None)))


async def retry_job(pool: asyncpg.Pool, job_id: str) -> dict[str, Any]:
    async with pool.acquire() as conn:
        job = await conn.fetchrow("SELECT * FROM ingestion_jobs WHERE id=$1", uuid.UUID(job_id))
        if not job:
            raise NotFoundError("Job not found")
        if job["status"] in ("running",) or job_id in _tasks:
            raise ConflictError("Job is already running")
        if job["status"] == "completed":
            raise ConflictError("Job already completed; re-upload or reindex instead")
        stages = await conn.fetch("SELECT stage_key,status FROM ingestion_stages WHERE job_id=$1 ORDER BY stage_order",
                                  job["id"])
        first = next((s["stage_key"] for s in stages if s["status"] != "completed"), "completed")
        restart = _RESTART_FROM.get(first, first)
        keys = [k for k, _ in STAGES[STAGE_INDEX[restart]:]]
        await conn.execute(
            """UPDATE ingestion_stages SET status='pending', input_count=0, output_count=0, error_message=NULL,
                      logs='[]'::jsonb, input_preview=NULL, output_preview=NULL, started_at=NULL, ended_at=NULL,
                      duration_ms=NULL WHERE job_id=$1 AND stage_key = ANY($2::text[])""", job["id"], keys)
        await conn.execute(
            """UPDATE ingestion_jobs SET status='pending', error_message=NULL, completed_at=NULL,
                      current_stage=$2 WHERE id=$1""", job["id"], restart)
        await conn.execute("UPDATE documents SET status='processing', error_message=NULL WHERE id=$1",
                           job["document_id"])
    schedule_job(pool, job_id)
    return {"job_id": job_id, "restart_from": restart}


async def reindex_kb(pool: asyncpg.Pool, kb_id: str) -> dict[str, Any]:
    """Drop the KB collection and requeue every document (new jobs, run sequentially)."""
    kid = uuid.UUID(kb_id)
    async with pool.acquire() as conn:
        kb = await conn.fetchrow("SELECT * FROM knowledge_bases WHERE id=$1", kid)
        if not kb:
            raise NotFoundError("Knowledge base not found")
        docs = await conn.fetch("SELECT id,filename,file_size,content_type FROM documents WHERE knowledge_base_id=$1 "
                                "ORDER BY uploaded_at", kid)
    # Cancel running/pending jobs for this KB so the rebuild starts clean.
    for job_id, doc_id in list(_task_docs.items()):
        if doc_id in {str(d["id"]) for d in docs} and job_id in _tasks:
            _tasks[job_id].cancel()
    async with _lock_for(kb_id):
        try:
            await kb_vectors.delete_collection(kb["qdrant_collection"])
        except Exception as exc:  # noqa: BLE001
            logger.warning("Could not drop collection %s: %s", kb["qdrant_collection"], type(exc).__name__)
        async with pool.acquire() as conn:
            await conn.execute("UPDATE document_chunks SET qdrant_point_id=NULL WHERE knowledge_base_id=$1", kid)
            await conn.execute(
                "UPDATE ingestion_jobs SET status='failed', error_message='Superseded by KB reindex' "
                "WHERE knowledge_base_id=$1 AND status IN ('pending','running')", kid)
            await conn.execute("UPDATE documents SET status='queued', error_message=NULL WHERE knowledge_base_id=$1", kid)
            await conn.execute("UPDATE knowledge_bases SET status='reindexing', vector_count=0, updated_at=now() "
                               "WHERE id=$1", kid)
    jobs = []
    for d in docs:
        async with pool.acquire() as conn:
            job = await _insert_job(conn, d["id"], kid, {"filename": d["filename"], "size_bytes": d["file_size"],
                                                        "content_type": d["content_type"], "reindex": True})
        schedule_job(pool, str(job["id"]))
        jobs.append(str(job["id"]))
    return {"knowledge_base_id": kb_id, "queued_documents": len(docs), "job_ids": jobs}


async def delete_document(pool: asyncpg.Pool, doc_id: str) -> None:
    did = uuid.UUID(doc_id)
    async with pool.acquire() as conn:
        doc = await conn.fetchrow(
            """SELECT d.*, kb.qdrant_collection FROM documents d
               JOIN knowledge_bases kb ON kb.id=d.knowledge_base_id WHERE d.id=$1""", did)
    if not doc:
        raise NotFoundError("Document not found")
    running = [t for j, t in _tasks.items() if _task_docs.get(j) == doc_id]
    for t in running:
        t.cancel()
    if running:
        await asyncio.gather(*running, return_exceptions=True)
    try:
        await kb_vectors.delete_document_points(doc["qdrant_collection"], doc_id)
    except Exception as exc:  # noqa: BLE001
        logger.warning("Could not delete Qdrant points for %s: %s", doc_id, type(exc).__name__)
    storage = get_storage()
    await storage.delete_object(doc["storage_bucket"], doc["storage_key"])
    await storage.clear_staged(doc_id)
    async with pool.acquire() as conn:
        await conn.execute("DELETE FROM documents WHERE id=$1", did)  # cascades chunks/jobs/stages
        await _refresh_kb_counts(conn, doc["knowledge_base_id"])


async def delete_knowledge_base(pool: asyncpg.Pool, kb_id: str) -> None:
    kid = uuid.UUID(kb_id)
    async with pool.acquire() as conn:
        kb = await conn.fetchrow("SELECT * FROM knowledge_bases WHERE id=$1", kid)
        docs = await conn.fetch("SELECT id,storage_bucket,storage_key FROM documents WHERE knowledge_base_id=$1", kid)
    if not kb:
        raise NotFoundError("Knowledge base not found")
    doc_ids = {str(d["id"]) for d in docs}
    running = [t for j, t in _tasks.items() if _task_docs.get(j) in doc_ids]
    for t in running:
        t.cancel()
    if running:
        await asyncio.gather(*running, return_exceptions=True)
    try:
        await kb_vectors.delete_collection(kb["qdrant_collection"])
    except Exception as exc:  # noqa: BLE001
        logger.warning("Could not delete collection %s: %s", kb["qdrant_collection"], type(exc).__name__)
    storage = get_storage()
    for d in docs:
        await storage.delete_object(d["storage_bucket"], d["storage_key"])
        await storage.clear_staged(str(d["id"]))
    async with pool.acquire() as conn:
        await conn.execute("DELETE FROM knowledge_bases WHERE id=$1", kid)
    _kb_locks.pop(kb_id, None)


async def recover_interrupted(pool: asyncpg.Pool) -> int:
    """Jobs left 'running'/'pending' by a previous process can never finish: mark them failed (retryable)."""
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """UPDATE ingestion_jobs SET status='failed', error_message='Interrupted by API restart; retry the job'
               WHERE status IN ('running','pending') RETURNING id, document_id""")
        for r in rows:
            await conn.execute(
                """UPDATE ingestion_stages SET status='failed', error_message='Interrupted by API restart'
                   WHERE job_id=$1 AND status='running'""", r["id"])
            await conn.execute("UPDATE documents SET status='failed', error_message='Interrupted by API restart' "
                               "WHERE id=$1 AND status IN ('processing','uploaded','queued')", r["document_id"])
    return len(rows)


# --------------------------------------------------------------------------- #
# Counters
# --------------------------------------------------------------------------- #
async def _refresh_kb_counts(conn: asyncpg.Connection, kb_id, indexed_now: bool = False) -> None:
    await conn.execute(
        """UPDATE documents d SET
               chunk_count=(SELECT count(*) FROM document_chunks c WHERE c.document_id=d.id),
               embedding_count=(SELECT count(*) FROM document_chunks c WHERE c.document_id=d.id
                                AND c.qdrant_point_id IS NOT NULL)
           WHERE d.knowledge_base_id=$1""", kb_id)
    await conn.execute(
        """UPDATE knowledge_bases SET
               document_count=(SELECT count(*) FROM documents WHERE knowledge_base_id=$1),
               chunk_count=(SELECT count(*) FROM document_chunks WHERE knowledge_base_id=$1),
               vector_count=(SELECT count(*) FROM document_chunks WHERE knowledge_base_id=$1
                             AND qdrant_point_id IS NOT NULL),
               last_indexed_at=CASE WHEN $2 THEN now() ELSE last_indexed_at END,
               status=CASE WHEN status='reindexing' AND NOT EXISTS (
                               SELECT 1 FROM documents WHERE knowledge_base_id=$1
                               AND status IN ('queued','processing','uploaded')) THEN 'ready' ELSE status END,
               updated_at=now()
           WHERE id=$1""", kb_id, indexed_now)


# --------------------------------------------------------------------------- #
# Pipeline runner
# --------------------------------------------------------------------------- #
async def _run_job(pool: asyncpg.Pool, job_id: str) -> None:
    jid = uuid.UUID(job_id)
    async with pool.acquire() as conn:
        job = await conn.fetchrow("SELECT * FROM ingestion_jobs WHERE id=$1", jid)
    if not job:
        return
    _task_docs[job_id] = str(job["document_id"])
    try:
        async with _lock_for(str(job["knowledge_base_id"])):
            await _execute(pool, job_id)
    except asyncio.CancelledError:
        async with pool.acquire() as conn:
            await conn.execute("UPDATE ingestion_jobs SET status='failed', error_message='Cancelled' "
                               "WHERE id=$1 AND status IN ('pending','running')", jid)
        raise
    except Exception:  # noqa: BLE001
        logger.exception("Ingestion job %s crashed", job_id)
        async with pool.acquire() as conn:
            await conn.execute("UPDATE ingestion_jobs SET status='failed', error_message='Internal pipeline error' "
                               "WHERE id=$1 AND status IN ('pending','running')", jid)


async def _execute(pool: asyncpg.Pool, job_id: str) -> None:
    jid = uuid.UUID(job_id)
    async with pool.acquire() as conn:
        job = await conn.fetchrow("SELECT * FROM ingestion_jobs WHERE id=$1", jid)
        if not job or job["status"] not in ("pending",):
            return
        doc = await conn.fetchrow("SELECT * FROM documents WHERE id=$1", job["document_id"])
        kb = await conn.fetchrow("SELECT * FROM knowledge_bases WHERE id=$1", job["knowledge_base_id"])
        stages = await conn.fetch("SELECT stage_key,status FROM ingestion_stages WHERE job_id=$1 ORDER BY stage_order", jid)
        if not doc or not kb:
            return
        await conn.execute("UPDATE ingestion_jobs SET status='running', started_at=coalesce(started_at, now()), "
                           "error_message=NULL WHERE id=$1", jid)
        await conn.execute("UPDATE documents SET status='processing', error_message=NULL WHERE id=$1", doc["id"])

    ctx = Ctx(pool=pool, job_id=job_id, doc=dict(doc), kb=dict(kb))
    status = {s["stage_key"]: s["status"] for s in stages}
    handlers = {
        "file_validation": _st_validate, "original_storage": _st_store, "document_parsing": _st_parse,
        "text_extraction": _st_extract, "text_cleaning": _st_clean, "metadata_extraction": _st_metadata,
        "document_chunking": _st_chunk, "embedding_generation": _st_embed, "vector_indexing": _st_index,
        "index_validation": _st_validate_index, "completed": _st_complete,
    }
    first_pending = next((k for k, _ in STAGES if status.get(k) != "completed"), None)
    if first_pending == "embedding_generation":
        await _hydrate_chunks(ctx)

    for key, name in STAGES:
        if status.get(key) == "completed":
            continue
        ctx.logs = []
        started = time.perf_counter()
        async with pool.acquire() as conn:
            await conn.execute("UPDATE ingestion_stages SET status='running', started_at=now(), ended_at=NULL, "
                               "error_message=NULL WHERE job_id=$1 AND stage_key=$2", jid, key)
            await conn.execute("UPDATE ingestion_jobs SET current_stage=$2 WHERE id=$1", jid, key)
        try:
            result = await handlers[key](ctx)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001
            message = exc.message if isinstance(exc, AppError) else (str(exc) or type(exc).__name__)
            if not isinstance(exc, (ParsingError, AppError, kb_vectors.VectorStoreError, StageError)):
                logger.exception("Stage %s failed for job %s", key, job_id)
                message = f"{type(exc).__name__}: {message}"
            ctx.log(message, "error")
            await _finish_stage(pool, jid, key, "failed", {}, started, ctx.logs, message)
            await _fail_job(pool, ctx, key, message)
            return
        await _finish_stage(pool, jid, key, "completed", result, started, ctx.logs, None)
    # `completed` handler already finalised job + document.


async def _finish_stage(pool, jid, key, status, result: dict[str, Any], started: float, logs, error: str | None) -> None:
    duration = int((time.perf_counter() - started) * 1000)
    async with pool.acquire() as conn:
        await conn.execute(
            """UPDATE ingestion_stages SET status=$3, input_count=$4, output_count=$5, error_message=$6, logs=$7,
                      input_preview=$8, output_preview=$9, ended_at=now(), duration_ms=$10
               WHERE job_id=$1 AND stage_key=$2""",
            jid, key, status, int(result.get("input_count", 0)), int(result.get("output_count", 0)), error,
            logs, result.get("input_preview"), result.get("output_preview"), duration)


async def _fail_job(pool, ctx: Ctx, stage_key: str, message: str) -> None:
    async with pool.acquire() as conn:
        await conn.execute("UPDATE ingestion_jobs SET status='failed', error_message=$2, current_stage=$3, "
                           "completed_at=now() WHERE id=$1", uuid.UUID(ctx.job_id), f"{stage_key}: {message}", stage_key)
        await conn.execute("UPDATE documents SET status='failed', error_message=$2 WHERE id=$1",
                           ctx.doc["id"], f"{stage_key}: {message}")
        await _refresh_kb_counts(conn, ctx.kb["id"])


class StageError(Exception):
    pass


# --------------------------------------------------------------------------- #
# Stage handlers
# --------------------------------------------------------------------------- #
async def _get_raw(ctx: Ctx) -> bytes:
    if ctx.raw is not None:
        return ctx.raw
    storage = get_storage()
    data = await storage.read_staged(str(ctx.doc["id"]))
    if data is None and ctx.doc.get("storage_key"):
        try:
            data = await storage.get_object(ctx.doc.get("storage_bucket"), ctx.doc["storage_key"])
        except Exception as exc:  # noqa: BLE001
            raise StageError(f"Original file is unavailable in storage ({type(exc).__name__})") from exc
    if data is None:
        raise StageError("Original file bytes are no longer available; re-upload the document")
    ctx.raw = data
    return data


async def _st_validate(ctx: Ctx) -> dict[str, Any]:
    raw = await _get_raw(ctx)
    name = ctx.doc["filename"]
    ext = extension_of(name)
    limit = get_settings().max_upload_mb * 1024 * 1024
    if ext not in SUPPORTED_EXTENSIONS:
        raise StageError(f"Unsupported file type '{ext or 'unknown'}' (allowed: {', '.join(sorted(SUPPORTED_EXTENSIONS))})")
    if not raw:
        raise StageError("File is empty")
    if len(raw) > limit:
        raise StageError(f"File is {len(raw)//1024//1024} MB; limit is {get_settings().max_upload_mb} MB")
    if ext == ".pdf" and not raw[:1024].lstrip().startswith(b"%PDF"):
        raise StageError("File does not look like a PDF (missing %PDF header)")
    if ext == ".docx" and not raw.startswith(b"PK"):
        raise StageError("File does not look like a DOCX (not a zip container)")
    checksum = hashlib.sha256(raw).hexdigest()
    async with ctx.pool.acquire() as conn:
        await conn.execute("UPDATE documents SET checksum=$2, file_size=$3 WHERE id=$1", ctx.doc["id"], checksum, len(raw))
        dup = await conn.fetchval(
            "SELECT filename FROM documents WHERE knowledge_base_id=$1 AND checksum=$2 AND id<>$3 LIMIT 1",
            ctx.kb["id"], checksum, ctx.doc["id"])
    ctx.log(f"Validated {ext} file, {len(raw)} bytes, sha256={checksum[:12]}…")
    if dup:
        ctx.log(f"Warning: identical content already exists in this KB as '{dup}'", "warning")
    return {"input_count": 1, "output_count": 1, "input_preview": {"filename": name, "size_bytes": len(raw)},
            "output_preview": {"extension": ext, "sha256": checksum, "duplicate_of": dup}}


async def _st_store(ctx: Ctx) -> dict[str, Any]:
    raw = await _get_raw(ctx)
    key = f"{ctx.kb['id']}/{ctx.doc['id']}/{safe_filename(ctx.doc['filename'])}"
    bucket = await get_storage().put_object(key, raw, ctx.doc.get("content_type") or "application/octet-stream")
    if bucket == LOCAL_BUCKET:
        ctx.log("MinIO unavailable; original stored on local disk fallback", "warning")
    else:
        ctx.log(f"Stored original in MinIO bucket '{bucket}'")
    async with ctx.pool.acquire() as conn:
        await conn.execute("UPDATE documents SET storage_bucket=$2, storage_key=$3 WHERE id=$1", ctx.doc["id"], bucket, key)
    ctx.doc.update(storage_bucket=bucket, storage_key=key)
    return {"input_count": 1, "output_count": 1, "input_preview": {"size_bytes": len(raw)},
            "output_preview": {"storage_bucket": bucket, "storage_key": key,
                               "backend": "local-fallback" if bucket == LOCAL_BUCKET else "minio"}}


async def _st_parse(ctx: Ctx) -> dict[str, Any]:
    raw = await _get_raw(ctx)
    parsed = await asyncio.to_thread(parse_document, ctx.doc["filename"], raw)
    ctx.pages, ctx.text, ctx.parse_meta = parsed.pages, parsed.text, dict(parsed.meta)
    ctx.log(f"Parsed with {parsed.meta.get('parser')} ({len(parsed.pages)} page(s))")
    if parsed.meta.get("warning"):
        ctx.log(parsed.meta["warning"], "warning")
    return {"input_count": len(raw), "output_count": len(parsed.pages),
            "input_preview": {"bytes": len(raw)}, "output_preview": {"parser_meta": parsed.meta}}


async def _st_extract(ctx: Ctx) -> dict[str, Any]:
    text = ctx.text
    if not text.strip():
        raise StageError("No extractable text found in document")
    async with ctx.pool.acquire() as conn:
        await conn.execute("UPDATE documents SET extracted_text=$2 WHERE id=$1", ctx.doc["id"], text)
    words = len(text.split())
    ctx.log(f"Extracted {len(text)} characters / {words} words")
    return {"input_count": len(ctx.pages), "output_count": len(text),
            "input_preview": {"pages": len(ctx.pages)},
            "output_preview": {"chars": len(text), "words": words, "text_snippet": _snip(text)}}


_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def _clean(text: str, pdf: bool) -> str:
    text = _CTRL_RE.sub("", text.replace("\r\n", "\n").replace("\r", "\n").replace("\u00a0", " "))
    if pdf:
        text = re.sub(r"(\w)-\n(\w)", r"\1\2", text)  # de-hyphenate line-wrapped words
    text = re.sub(r"[ \t]+\n", "\n", text)
    text = re.sub(r"[ \t]{2,}", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


async def _st_clean(ctx: Ctx) -> dict[str, Any]:
    before = len(ctx.text)
    pdf = extension_of(ctx.doc["filename"]) == ".pdf"
    ctx.pages = [_clean(p, pdf) for p in ctx.pages]
    ctx.text = "\n\n".join(ctx.pages).strip() if len(ctx.pages) > 1 else (ctx.pages[0] if ctx.pages else "")
    if not ctx.text:
        raise StageError("Document has no text after cleaning")
    async with ctx.pool.acquire() as conn:
        await conn.execute("UPDATE documents SET extracted_text=$2 WHERE id=$1", ctx.doc["id"], ctx.text)
    ctx.log(f"Cleaned text: {before} -> {len(ctx.text)} characters")
    return {"input_count": before, "output_count": len(ctx.text),
            "input_preview": {"chars": before}, "output_preview": {"chars": len(ctx.text), "text_snippet": _snip(ctx.text)}}


async def _st_metadata(ctx: Ctx) -> dict[str, Any]:
    text = ctx.text
    headings = [m.group(1).strip() for m in re.finditer(r"^#{1,3}\s+(.+)$", text, re.M)][:10]
    first_line = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
    stem = ctx.doc["filename"].rsplit(".", 1)[0].replace("_", " ").replace("-", " ").title()
    title = headings[0] if headings else (first_line if 0 < len(first_line) <= 120 else stem)
    freq = Counter(_tokens(text))
    keywords = [w for w, _ in freq.most_common(8)]
    meta = {"title": title, "word_count": len(text.split()), "char_count": len(text), "pages": len(ctx.pages),
            "headings": headings, "keywords": keywords, "parser": ctx.parse_meta.get("parser"),
            "file_extension": extension_of(ctx.doc["filename"])}
    ctx.doc_meta = meta
    async with ctx.pool.acquire() as conn:
        await conn.execute("UPDATE documents SET metadata = metadata || $2::jsonb WHERE id=$1",
                           ctx.doc["id"], {**ctx.parse_meta, **meta})
    ctx.log(f"Title: {title}")
    return {"input_count": len(text), "output_count": len(meta), "input_preview": {"chars": len(text)},
            "output_preview": meta}


async def _st_chunk(ctx: Ctx) -> dict[str, Any]:
    kb = ctx.kb
    pages = ctx.pages if len(ctx.pages) > 1 else None
    chunks = await asyncio.to_thread(chunk_text, ctx.text, kb["chunking_strategy"], kb["chunk_size"],
                                     kb["chunk_overlap"], pages)
    if not chunks:
        raise StageError("Chunking produced no chunks")
    title = ctx.doc_meta.get("title") or ctx.doc["filename"]
    rows, ctx.chunks = [], []
    for c in chunks:
        cid = str(uuid.uuid4())
        meta = {"title": title, "filename": ctx.doc["filename"], "strategy": c["strategy"],
                "start_char": c["start_char"], "overlap_chars": c["overlap_chars"], "overlap_note": c["overlap_note"]}
        rows.append((uuid.UUID(cid), ctx.doc["id"], kb["id"], c["index"], c["content"], c["char_count"],
                     c["token_estimate"], c["page_number"], meta))
        ctx.chunks.append({"id": cid, "index": c["index"], "content": c["content"], "metadata": meta,
                           "page_number": c["page_number"]})
    async with ctx.pool.acquire() as conn:
        async with conn.transaction():
            await conn.execute("DELETE FROM document_chunks WHERE document_id=$1", ctx.doc["id"])
            await conn.executemany(
                """INSERT INTO document_chunks(id,document_id,knowledge_base_id,chunk_index,content,char_count,
                       token_estimate,page_number,metadata) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)""", rows)
            await conn.execute("UPDATE documents SET chunk_count=$2, embedding_count=0 WHERE id=$1", ctx.doc["id"], len(rows))
    sizes = [c["char_count"] for c in chunks]
    ctx.log(f"Created {len(chunks)} chunks using '{kb['chunking_strategy']}' "
            f"(size={kb['chunk_size']}, overlap={kb['chunk_overlap']})")
    return {"input_count": len(ctx.text), "output_count": len(chunks),
            "input_preview": {"strategy": kb["chunking_strategy"], "chunk_size": kb["chunk_size"],
                              "chunk_overlap": kb["chunk_overlap"]},
            "output_preview": {"avg_chars": round(sum(sizes) / len(sizes)), "min_chars": min(sizes),
                               "max_chars": max(sizes),
                               "samples": [{"index": c["index"], "chars": c["char_count"],
                                            "overlap_note": c["overlap_note"], "snippet": _snip(c["content"], 160)}
                                           for c in chunks[:3]]}}


async def _hydrate_chunks(ctx: Ctx) -> None:
    async with ctx.pool.acquire() as conn:
        rows = await conn.fetch("SELECT id,chunk_index,content,metadata,page_number FROM document_chunks "
                                "WHERE document_id=$1 ORDER BY chunk_index", ctx.doc["id"])
        title = ctx.doc.get("metadata", {}).get("title") if isinstance(ctx.doc.get("metadata"), dict) else None
    ctx.chunks = [{"id": str(r["id"]), "index": r["chunk_index"], "content": r["content"],
                   "metadata": r["metadata"] or {}, "page_number": r["page_number"]} for r in rows]
    ctx.doc_meta = {"title": title}


async def _st_embed(ctx: Ctx) -> dict[str, Any]:
    if not ctx.chunks:
        await _hydrate_chunks(ctx)
    if not ctx.chunks:
        raise StageError("No chunks to embed")
    emb = get_embedding_service()
    texts = [c["content"] for c in ctx.chunks]

    required_dim: int | None = None
    try:
        info = await kb_vectors.collection_info(ctx.kb["qdrant_collection"])
        if info and info["points"]:
            own = await kb_vectors.count_document_points(ctx.kb["qdrant_collection"], str(ctx.doc["id"]))
            if info["points"] - own > 0:
                required_dim = info["dimensions"]
    except Exception as exc:  # noqa: BLE001
        ctx.log(f"Could not inspect Qdrant collection ({type(exc).__name__}); continuing", "warning")

    vectors: list[list[float]] = []
    mode, model, reason = MODE_DEMO, "offline-hashed-bow", None
    try:
        for i in range(0, len(texts), EMBED_BATCH):
            batch = await emb.embed_texts(texts[i:i + EMBED_BATCH], required_dim=required_dim)
            if i == 0:
                mode, model, reason = batch.mode, batch.model, batch.fallback_reason
            elif batch.mode != mode:
                raise StageError(f"Embedding provider changed mid-job ({mode} -> {batch.mode}); retry ingestion")
            vectors.extend(batch.vectors)
    except RuntimeError as exc:
        raise StageError(str(exc)) from exc
    if mode == MODE_DEMO and reason:
        ctx.log(f"Live embeddings unavailable ({reason}); using {DEMO_LABEL}", "warning")
    dim = len(vectors[0])
    ctx.vectors = vectors
    ctx.emb = {"mode": mode, "model": model, "dimensions": dim, "fallback_reason": reason,
               "label": mode_label(mode, model)}
    async with ctx.pool.acquire() as conn:
        await conn.executemany(
            "UPDATE document_chunks SET embedding_model=$2, embedding_mode=$3, embedding_preview=$4 WHERE id=$1",
            [(uuid.UUID(c["id"]), model, mode, [round(float(x), 6) for x in v[:8]])
             for c, v in zip(ctx.chunks, vectors)])
    ctx.log(f"Generated {len(vectors)} embeddings, mode={mode}, model={model}, dims={dim}")
    return {"input_count": len(texts), "output_count": len(vectors),
            "input_preview": {"first_chunk": _snip(texts[0], 160)},
            "output_preview": {**ctx.emb, "first_vector_preview": [round(float(x), 6) for x in vectors[0][:8]]}}


async def _st_index(ctx: Ctx) -> dict[str, Any]:
    name = ctx.kb["qdrant_collection"]
    dim = ctx.emb["dimensions"]
    try:
        await kb_vectors.ensure_collection(name, dim, ctx.kb.get("similarity_metric") or "cosine")
    except kb_vectors.DimensionMismatch as exc:
        raise StageError(f"{exc}. Reindex the KB to rebuild its collection.") from exc
    except Exception as exc:  # noqa: BLE001
        raise StageError(f"Qdrant unavailable ({type(exc).__name__})") from exc
    doc_id = str(ctx.doc["id"])
    await kb_vectors.delete_document_points(name, doc_id)
    points = []
    for c, vec in zip(ctx.chunks, ctx.vectors):
        payload = {"knowledge_base_id": str(ctx.kb["id"]), "document_id": doc_id, "chunk_id": c["id"],
                   "chunk_index": c["index"], "filename": ctx.doc["filename"],
                   "title": c["metadata"].get("title"), "content": c["content"], "page_number": c["page_number"],
                   "embedding_mode": ctx.emb["mode"], "embedding_model": ctx.emb["model"]}
        points.append((c["id"], vec, payload))
    await kb_vectors.upsert_points(name, points)
    provider = ctx.emb["mode"] if ctx.emb["mode"] in {MODE_OPENAI, MODE_OLLAMA} else MODE_DEMO
    async with ctx.pool.acquire() as conn:
        await conn.execute("UPDATE document_chunks SET qdrant_point_id=id::text WHERE document_id=$1", ctx.doc["id"])
        await conn.execute(
            "UPDATE knowledge_bases SET vector_dimensions=$2, embedding_model=$3, embedding_provider=$4, "
            "updated_at=now() WHERE id=$1", ctx.kb["id"], dim, ctx.emb["model"], provider)
    ctx.log(f"Upserted {len(points)} points into Qdrant collection '{name}' ({dim}-d)")
    return {"input_count": len(points), "output_count": len(points),
            "input_preview": {"collection": name, "dimensions": dim},
            "output_preview": {"collection": name, "points_upserted": len(points), "embedding_mode": ctx.emb["mode"]}}


async def _st_validate_index(ctx: Ctx) -> dict[str, Any]:
    name = ctx.kb["qdrant_collection"]
    async with ctx.pool.acquire() as conn:
        expected = await conn.fetchval("SELECT count(*) FROM document_chunks WHERE document_id=$1", ctx.doc["id"])
    try:
        found = await kb_vectors.count_document_points(name, str(ctx.doc["id"]))
    except Exception as exc:  # noqa: BLE001
        raise StageError(f"Qdrant unavailable during validation ({type(exc).__name__})") from exc
    if found != expected:
        raise StageError(f"Index mismatch: {expected} chunks in Postgres but {found} points in Qdrant")
    probe: dict[str, Any] = {}
    if ctx.vectors and ctx.chunks:
        # Near-duplicate chunks (e.g. the same text uploaded twice) can tie, so accept top-5 or a ~1.0 top score.
        hits = await kb_vectors.search(name, ctx.vectors[0], 5, None)
        ok = bool(hits) and (any(h["id"] == ctx.chunks[0]["id"] for h in hits) or hits[0]["score"] >= 0.99)
        probe = {"self_retrieval_ok": ok, "top_score": round(hits[0]["score"], 4) if hits else None}
        if not ok:
            raise StageError("Probe query for the first chunk did not return that chunk")
    ctx.log(f"Validated {found}/{expected} points" + (" and self-retrieval probe" if probe else ""))
    return {"input_count": expected, "output_count": found, "input_preview": {"expected_points": expected},
            "output_preview": {"points_found": found, **probe}}


async def _st_complete(ctx: Ctx) -> dict[str, Any]:
    jid = uuid.UUID(ctx.job_id)
    async with ctx.pool.acquire() as conn:
        n = await conn.fetchval("SELECT count(*) FROM document_chunks WHERE document_id=$1", ctx.doc["id"])
        await conn.execute("UPDATE documents SET status='indexed', indexed_at=now(), error_message=NULL WHERE id=$1",
                           ctx.doc["id"])
        await conn.execute("UPDATE ingestion_jobs SET status='completed', completed_at=now(), error_message=NULL, "
                           "current_stage='completed' WHERE id=$1", jid)
        await _refresh_kb_counts(conn, ctx.kb["id"], indexed_now=True)
    await get_storage().clear_staged(str(ctx.doc["id"]))
    ctx.log("Document indexed")
    return {"input_count": n, "output_count": n, "output_preview": {"status": "indexed", "chunks": n}}


# --------------------------------------------------------------------------- #
# Seed sample policies into the default KB
# --------------------------------------------------------------------------- #
SAMPLE_POLICIES: list[tuple[str, str]] = [
    ("attendance-policy.md", """# Attendance Policy

## Working hours
The general shift starts at 09:00 and ends at 18:00, Monday to Friday.

## Grace period
A 10-minute grace period applies to the shift start. Arrivals after the grace period are recorded as late.
Repeated late arrivals may be reviewed by the manager and HR.

## Missing punch
Employees who miss punch-in or punch-out should submit an attendance regularization request with the correct
time and reason. Manager and HR approval are required.
"""),
    ("leave-policy.md", """# Leave Policy

## Leave application process
Planned leave should be submitted in advance and requires manager approval. Emergency leave should be
reported to the manager as soon as possible.

## Annual quotas
In this demo organisation the casual leave quota is 12 days, sick leave is 10 days and earned leave is
15 days per year. Unused earned leave may be carried forward as per HR rules.

## Sick leave
Sick leave of more than two consecutive days may require a medical certificate.
"""),
    ("remote-work-policy.md", """# Work From Home and Overtime Policy

## Remote work
Remote work requires manager approval. Employees should remain available during agreed working hours
and follow the approved attendance process.

## Overtime
Overtime must be approved by the manager before it is worked. Approved overtime is recorded for payroll
or compensatory-off processing.
"""),
]


async def seed_default_kb(pool: asyncpg.Pool) -> int:
    """If the default 'HR Policies' KB is empty, ingest sample policy markdown files."""
    async with pool.acquire() as conn:
        kb = await conn.fetchrow("SELECT id FROM knowledge_bases WHERE name='HR Policies'")
        if not kb:
            return 0
        count = await conn.fetchval("SELECT count(*) FROM documents WHERE knowledge_base_id=$1", kb["id"])
    if count:
        return 0
    # The sample policies are short; use small chunks so the demo shows real multi-chunk retrieval.
    async with pool.acquire() as conn:
        await conn.execute("UPDATE knowledge_bases SET chunk_size=350, chunk_overlap=60, updated_at=now() "
                           "WHERE id=$1 AND chunk_size=800 AND chunk_overlap=120", kb["id"])
    for filename, body in SAMPLE_POLICIES:
        await create_document(pool, str(kb["id"]), filename, "text/markdown", body.encode("utf-8"))
    logger.info("Queued %d sample policy documents for the 'HR Policies' knowledge base", len(SAMPLE_POLICIES))
    return len(SAMPLE_POLICIES)
