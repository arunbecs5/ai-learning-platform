"""MCP server registry + health checks. Server `config` (may hold secrets) is never returned."""
from __future__ import annotations

import time
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import httpx
from fastapi import APIRouter, Depends

from app.api.deps import get_pool, parse_uuid
from app.core.errors import NotFoundError

router = APIRouter(prefix="/api/mcp", tags=["mcp"])

_PUBLIC_COLS = "id, name, url, transport, status, last_health_at, tools, created_at"


def _safe_url(url: str) -> str:
    """Strip credentials and query strings (tokens) from a URL before returning it."""
    parts = urlsplit(url)
    host = parts.hostname or ""
    if parts.port:
        host = f"{host}:{parts.port}"
    return urlunsplit((parts.scheme, host, parts.path, "", ""))


def _public(row) -> dict[str, Any]:
    out = dict(row)
    out["url"] = _safe_url(out["url"])
    return out


@router.get("/servers")
async def list_servers(pool=Depends(get_pool)):
    async with pool.acquire() as c:
        rows = await c.fetch(f"SELECT {_PUBLIC_COLS} FROM mcp_servers ORDER BY name")
    return [_public(r) for r in rows]


@router.post("/servers/{server_id}/health")
async def server_health(server_id: str, pool=Depends(get_pool)):
    sid = parse_uuid(server_id, "MCP server")
    async with pool.acquire() as c:
        row = await c.fetchrow("SELECT id,name,url FROM mcp_servers WHERE id=$1", sid)
    if not row:
        raise NotFoundError("MCP server not found")
    started = time.perf_counter()
    http_status: int | None = None
    error: str | None = None
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(4.0, connect=3.0), follow_redirects=False) as client:
            # Stream so we only wait for response headers (an SSE endpoint would never finish its body).
            async with client.stream("GET", row["url"],
                                     headers={"Accept": "application/json, text/event-stream"}) as resp:
                http_status = resp.status_code
        # Streamable-HTTP MCP endpoints often answer GET with 4xx (405/406); any non-5xx reply proves reachability.
        status = "online" if http_status < 500 else "degraded"
    except httpx.HTTPError as exc:
        status, error = "offline", type(exc).__name__
    latency = int((time.perf_counter() - started) * 1000)
    async with pool.acquire() as c:
        await c.execute("UPDATE mcp_servers SET status=$2, last_health_at=now() WHERE id=$1", sid, status)
    return {"id": str(sid), "name": row["name"], "url": _safe_url(row["url"]), "status": status,
            "http_status": http_status, "latency_ms": latency, "error": error}
