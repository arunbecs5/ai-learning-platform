"""LLM provider registry + live connectivity tests. API keys are never returned."""
from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, Depends

from app.api.deps import get_pool
from app.core.config import get_settings
from app.services.embeddings import MODE_DEMO, MODE_OLLAMA, MODE_OPENAI, get_embedding_service
from app.services.llm import get_llm_service
from app.services.ollama_client import OllamaUnavailable
from app.services.openai_client import OpenAIUnavailable

router = APIRouter(prefix="/api/providers", tags=["providers"])


async def _list(pool) -> list[dict[str, Any]]:
    s = get_settings()
    llm, emb = get_llm_service(), get_embedding_service()
    async with pool.acquire() as c:
        rows = await c.fetch(
            "SELECT id,name,provider_type,base_url,configured,default_chat_model,default_embedding_model,status,"
            "last_checked_at,created_at FROM llm_providers ORDER BY name")
    out = []
    for r in rows:
        d = dict(r)
        ptype = d["provider_type"]
        if ptype == "openai":
            d["configured"] = s.openai_configured
            d["base_url"] = s.openai_base_url
            d["default_chat_model"] = s.openai_model
            d["default_embedding_model"] = s.openai_embedding_model
            d["chat_model"] = s.openai_model
            d["embedding_model"] = s.openai_embedding_model
            d["embedding_dimensions"] = s.expected_openai_dimensions
            d["chat_mode"] = MODE_OPENAI if llm.openai_available else MODE_DEMO
            d["embedding_mode"] = MODE_OPENAI if emb.openai_available else MODE_DEMO
            d["mode"] = d["chat_mode"]
            d["last_error"] = llm.client.last_error or emb.client.last_error
            d["preferred"] = s.provider_preference in {"auto", "openai"}
        elif ptype == "ollama":
            d["configured"] = s.ollama_enabled
            d["base_url"] = s.ollama_base_url
            d["default_chat_model"] = s.ollama_chat_model
            d["default_embedding_model"] = s.ollama_embedding_model
            d["chat_model"] = s.ollama_chat_model
            d["embedding_model"] = s.ollama_embedding_model
            d["embedding_dimensions"] = s.expected_ollama_dimensions
            ollama_ok = s.ollama_enabled and not (llm.ollama.last_error or emb.ollama.last_error)
            d["chat_mode"] = MODE_OLLAMA if ollama_ok else MODE_DEMO
            d["embedding_mode"] = MODE_OLLAMA if ollama_ok else MODE_DEMO
            d["mode"] = d["chat_mode"]
            d["last_error"] = llm.ollama.last_error or emb.ollama.last_error
            d["preferred"] = s.provider_preference in {"auto", "ollama"}
            d["notes"] = [
                f"LLM_PROVIDER={s.provider_preference}",
                "Pull models with: ollama pull llama3.2 && ollama pull nomic-embed-text",
            ]
        out.append(d)
    return out


@router.get("")
@router.get("/", include_in_schema=False)
async def list_providers(pool=Depends(get_pool)):
    return await _list(pool)


async def _run_openai_test(pool) -> dict[str, Any]:
    s = get_settings()
    llm, emb = get_llm_service(), get_embedding_service()
    result: dict[str, Any] = {"configured": s.openai_configured, "base_url": s.openai_base_url,
                              "provider_type": "openai",
                              "chat": {"model": s.openai_model}, "embeddings": {"model": s.openai_embedding_model}}
    if not s.openai_configured:
        reason = "OPENAI_API_KEY is not configured"
        result["chat"].update(ok=False, mode=MODE_DEMO, error=reason)
        result["embeddings"].update(ok=False, mode=MODE_DEMO, error=reason)
    else:
        t = time.perf_counter()
        try:
            data = await llm.client.post(
                "/chat/completions",
                {"model": s.openai_model, "max_tokens": 8,
                 "messages": [{"role": "user", "content": "Reply with the single word: ok"}]},
                timeout=s.openai_chat_timeout, attempts=1, force=True)
            reply = (data["choices"][0]["message"]["content"] or "").strip()
            result["chat"].update(ok=True, mode=MODE_OPENAI, reply=reply[:40],
                                  latency_ms=int((time.perf_counter() - t) * 1000))
        except (OpenAIUnavailable, KeyError, IndexError, TypeError) as exc:
            reason = exc.reason if isinstance(exc, OpenAIUnavailable) else "Unexpected response shape"
            result["chat"].update(ok=False, mode=MODE_DEMO, error=reason, latency_ms=int((time.perf_counter() - t) * 1000))
        t = time.perf_counter()
        try:
            vec = (await emb.embed_openai_batch(["connectivity test"], force=True, attempts=1))[0]
            result["embeddings"].update(ok=True, mode=MODE_OPENAI, dimensions=len(vec),
                                        latency_ms=int((time.perf_counter() - t) * 1000))
        except OpenAIUnavailable as exc:
            result["embeddings"].update(ok=False, mode=MODE_DEMO, error=exc.reason,
                                        latency_ms=int((time.perf_counter() - t) * 1000))
    ok = result["chat"]["ok"] and result["embeddings"]["ok"]
    partial = result["chat"]["ok"] or result["embeddings"]["ok"]
    result["status"] = "healthy" if ok else "degraded" if partial else "unavailable"
    result["ok"] = ok
    result["fallback"] = {
        "chat": None if result["chat"]["ok"] else "Chat answers will fall through to Ollama (if enabled) or demo-fallback",
        "embeddings": None if result["embeddings"]["ok"]
        else "Embeddings will fall through to Ollama (if enabled) or offline demo-fallback vectors",
    }
    async with pool.acquire() as c:
        await c.execute("UPDATE llm_providers SET status=$1, configured=$2, last_checked_at=now() "
                        "WHERE provider_type='openai'", result["status"], s.openai_configured)
    return result


async def _run_ollama_test(pool) -> dict[str, Any]:
    s = get_settings()
    llm, emb = get_llm_service(), get_embedding_service()
    result: dict[str, Any] = {
        "configured": s.ollama_enabled, "base_url": s.ollama_base_url, "provider_type": "ollama",
        "chat": {"model": s.ollama_chat_model}, "embeddings": {"model": s.ollama_embedding_model},
    }
    if not s.ollama_enabled:
        reason = "Ollama is disabled (OLLAMA_ENABLED=false)"
        result["chat"].update(ok=False, mode=MODE_DEMO, error=reason)
        result["embeddings"].update(ok=False, mode=MODE_DEMO, error=reason)
    else:
        t = time.perf_counter()
        try:
            health = await llm.ollama.health()
            result["models"] = health.get("models") or []
            data = await llm.ollama.chat([{"role": "user", "content": "Reply with the single word: ok"}])
            result["chat"].update(ok=True, mode=MODE_OLLAMA, reply=(data.get("content") or "")[:40],
                                  latency_ms=int((time.perf_counter() - t) * 1000))
        except OllamaUnavailable as exc:
            result["chat"].update(ok=False, mode=MODE_DEMO, error=exc.reason,
                                  latency_ms=int((time.perf_counter() - t) * 1000))
        t = time.perf_counter()
        try:
            vec = (await emb.embed_ollama_batch(["connectivity test"]))[0]
            result["embeddings"].update(ok=True, mode=MODE_OLLAMA, dimensions=len(vec),
                                        latency_ms=int((time.perf_counter() - t) * 1000))
        except OllamaUnavailable as exc:
            result["embeddings"].update(ok=False, mode=MODE_DEMO, error=exc.reason,
                                        latency_ms=int((time.perf_counter() - t) * 1000))
    ok = result["chat"].get("ok") and result["embeddings"].get("ok")
    partial = result["chat"].get("ok") or result["embeddings"].get("ok")
    result["status"] = "healthy" if ok else "degraded" if partial else "unavailable"
    result["ok"] = bool(ok)
    result["fallback"] = {
        "chat": None if result["chat"].get("ok") else "Chat answers will use demo-fallback (or OpenAI if preferred/available)",
        "embeddings": None if result["embeddings"].get("ok")
        else "Embeddings will use demo-fallback (or OpenAI if preferred/available)",
    }
    result["message"] = None if ok else (
        result["chat"].get("error") or result["embeddings"].get("error")
        or "Ollama unreachable — start the ollama compose service and pull models")
    async with pool.acquire() as c:
        await c.execute("UPDATE llm_providers SET status=$1, configured=$2, last_checked_at=now() "
                        "WHERE provider_type='ollama'", result["status"], s.ollama_enabled)
    return result


@router.post("/openai/test")
async def test_openai(pool=Depends(get_pool)):
    return await _run_openai_test(pool)


@router.post("/ollama/test")
async def test_ollama(pool=Depends(get_pool)):
    return await _run_ollama_test(pool)


@router.post("/{provider_id}/test")
async def test_provider(provider_id: str, pool=Depends(get_pool)):
    """UI-friendly alias: route by provider_type (openai | ollama)."""
    async with pool.acquire() as c:
        row = await c.fetchrow(
            "SELECT id,name,provider_type FROM llm_providers WHERE id::text=$1 OR lower(name)=lower($1)",
            provider_id)
    ptype = row["provider_type"] if row else (
        "ollama" if provider_id.lower() in {"ollama", "local"} else "openai")
    if ptype == "ollama":
        result = await _run_ollama_test(pool)
    elif ptype == "openai":
        result = await _run_openai_test(pool)
    else:
        return {"ok": False, "status": "unsupported",
                "message": f"No live test for provider type '{ptype}'"}
    result["provider_id"] = str(row["id"]) if row else provider_id
    return result
