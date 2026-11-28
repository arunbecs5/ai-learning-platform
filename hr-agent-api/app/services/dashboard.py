"""Dashboard aggregates. Everything comes from Postgres / Qdrant; nothing is fabricated."""
from __future__ import annotations

from typing import Any

import asyncpg

from app.core.config import get_settings
from app.services.embeddings import MODE_DEMO, MODE_OLLAMA, MODE_OPENAI, EmbeddingService
from app.services.llm import LLMService
from app.services.qdrant_store import KnowledgeStore


async def build_provider_info(store: KnowledgeStore, embeddings: EmbeddingService, llm: LLMService,
                              collections: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    s = get_settings()
    embedding_mode, collection, dims = store.effective()
    if collections is None:
        collections = await store.stats()
    notes = list(store.notes)
    chat_mode = llm.live_mode or MODE_DEMO
    if embedding_mode == MODE_DEMO:
        notes.append("Seed/legacy embeddings are in demo-fallback mode (offline hashed vectors).")
    if chat_mode == MODE_DEMO:
        notes.append("Chat answers are deterministic demo-fallback (no live LLM response).")
    notes.append(f"LLM_PROVIDER={s.provider_preference} (OpenAI key={'set' if s.openai_configured else 'missing'}, "
                 f"Ollama={'on' if s.ollama_enabled else 'off'} @ {s.ollama_base_url})")
    if chat_mode == MODE_OLLAMA:
        chat_model = s.ollama_chat_model
    elif chat_mode == MODE_OPENAI:
        chat_model = s.openai_model
    else:
        chat_model = None
    if embedding_mode == MODE_OPENAI:
        emb_model = s.openai_embedding_model
    elif embedding_mode == MODE_OLLAMA:
        emb_model = s.ollama_embedding_model
    else:
        emb_model = "offline-hashed-bow"
    return {
        "openai_configured": s.openai_configured,
        "ollama_enabled": s.ollama_enabled,
        "llm_provider": s.provider_preference,
        "embedding_mode": embedding_mode,
        "chat_mode": chat_mode,
        "embedding_dimensions": dims,
        "collection": collection,
        "chat_model": chat_model,
        "embedding_model": emb_model,
        "qdrant_connected": store.connected,
        "openai_last_error": llm.last_error or embeddings.last_error,
        "collections": collections,
        "notes": notes,
    }


async def build_dashboard(pool: asyncpg.Pool, store: KnowledgeStore, embeddings: EmbeddingService,
                          llm: LLMService, days: int = 14) -> dict[str, Any]:
    async with pool.acquire() as c:
        employees = await c.fetchval("SELECT count(*) FROM employees")
        attendance = await c.fetchval("SELECT count(*) FROM attendance")
        agents = await c.fetchrow(
            "SELECT count(*) total, count(*) FILTER (WHERE enabled) active FROM agent_configs")
        agg = await c.fetchrow(
            """SELECT count(*) total,
                      count(*) FILTER (WHERE status='success') ok,
                      coalesce(sum(total_tokens),0) tokens,
                      coalesce(sum(estimated_cost),0) cost,
                      avg(latency_ms) avg_ms,
                      percentile_cont(0.5) WITHIN GROUP (ORDER BY latency_ms) p50,
                      percentile_cont(0.95) WITHIN GROUP (ORDER BY latency_ms) p95
               FROM ai_usage""")
        series = await c.fetch(
            """SELECT to_char(d.day,'YYYY-MM-DD') AS date, count(u.id) AS count,
                      coalesce(sum(u.total_tokens),0) AS tokens
               FROM generate_series(((now() AT TIME ZONE 'UTC')::date - ($1::int - 1))::timestamp,
                                    (now() AT TIME ZONE 'UTC')::date::timestamp, interval '1 day') AS d(day)
               LEFT JOIN ai_usage u ON (u.created_at AT TIME ZONE 'UTC')::date = d.day::date
               GROUP BY d.day ORDER BY d.day""", days)
        models = await c.fetch(
            """SELECT coalesce(model,'unknown') model, coalesce(provider,'unknown') provider,
                      coalesce(sum(total_tokens),0) tokens, count(*) requests
               FROM ai_usage GROUP BY 1,2 ORDER BY tokens DESC, requests DESC""")
        recent = await c.fetch(
            """SELECT id,user_email,agent_name,provider,model,
                      coalesce(input_tokens,0) input_tokens, coalesce(output_tokens,0) output_tokens,
                      coalesce(total_tokens,0) total_tokens, coalesce(estimated_cost,0) estimated_cost,
                      coalesce(latency_ms,0) latency_ms, status, created_at
               FROM ai_usage ORDER BY created_at DESC, id DESC LIMIT 10""")
        # Knowledge platform tables (created by migration 002); tolerate their absence.
        kp = {"kbs": 0, "docs": 0, "indexed": 0, "chunks": 0, "vectors": 0}
        recent_docs: list[dict[str, Any]] = []
        failures: list[dict[str, Any]] = []
        if await c.fetchval("SELECT to_regclass('public.knowledge_bases') IS NOT NULL"):
            row = await c.fetchrow(
                """SELECT (SELECT count(*) FROM knowledge_bases) kbs,
                          (SELECT count(*) FROM documents) docs,
                          (SELECT count(*) FROM documents WHERE status='indexed') indexed,
                          (SELECT count(*) FROM document_chunks) chunks,
                          (SELECT count(*) FROM document_chunks WHERE qdrant_point_id IS NOT NULL) vectors""")
            kp = {k: int(v) for k, v in dict(row).items()}
            recent_docs = [dict(r) for r in await c.fetch(
                """SELECT d.id, d.filename, d.status, d.chunk_count, d.uploaded_at, kb.name AS knowledge_base
                   FROM documents d JOIN knowledge_bases kb ON kb.id=d.knowledge_base_id
                   ORDER BY d.uploaded_at DESC LIMIT 5""")]
            failures = [dict(r) for r in await c.fetch(
                """SELECT j.id, d.filename, j.current_stage, j.error_message, j.created_at
                   FROM ingestion_jobs j JOIN documents d ON d.id=j.document_id
                   WHERE j.status='failed' ORDER BY j.created_at DESC LIMIT 5""")]

    collections = await store.stats()
    provider = await build_provider_info(store, embeddings, llm, collections)
    active = next((x for x in collections if x["name"] == provider["collection"]), None)
    vector_records = int(active["points"]) if active else 0

    total, ok = int(agg["total"]), int(agg["ok"])

    def _num(v: Any) -> float | None:
        return None if v is None else round(float(v), 1)

    return {
        "kpis": {
            "knowledge_bases": kp["kbs"] if kp["kbs"] else (1 if vector_records > 0 else 0),
            "documents": kp["docs"],
            "indexed_documents": kp["indexed"],
            "vector_records": vector_records + kp["vectors"],
            "chunks": kp["chunks"],
            "agents": int(agents["total"]),
            "active_agents": int(agents["active"]),
            "total_executions": total,
            "successful_executions": ok,
            "failed_executions": total - ok,
            "tokens_consumed": int(agg["tokens"]),
            "estimated_cost": float(agg["cost"]),
            "employees": int(employees),
            "attendance_records": int(attendance),
        },
        "charts": {
            "executions_over_time": [{"date": r["date"], "count": int(r["count"])} for r in series],
            "tokens_over_time": [{"date": r["date"], "tokens": int(r["tokens"])} for r in series],
            "model_usage": [{"model": r["model"], "provider": r["provider"], "tokens": int(r["tokens"]),
                             "requests": int(r["requests"])} for r in models],
            "success_failure": {"success": ok, "failure": total - ok},
            "latency": {"avg_ms": _num(agg["avg_ms"]), "p50_ms": _num(agg["p50"]), "p95_ms": _num(agg["p95"])},
        },
        "recent": {
            "executions": [{**dict(r), "estimated_cost": float(r["estimated_cost"])} for r in recent],
            "documents": recent_docs,
            "ingestion_failures": failures,
            "mcp_calls": [],
        },
        "provider": provider,
    }
