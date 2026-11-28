"""ai_usage recording and reporting."""
from __future__ import annotations

from typing import Any

import asyncpg

from app.core.config import Settings, get_settings


def estimate_cost(settings: Settings, provider: str, input_tokens: int, output_tokens: int) -> float:
    """Cost only for real OpenAI calls and only when prices are configured (otherwise 0, never guessed)."""
    if provider != "openai":
        return 0.0
    return round((input_tokens * settings.openai_input_cost_per_1m
                  + output_tokens * settings.openai_output_cost_per_1m) / 1_000_000, 6)


async def record_usage(pool: asyncpg.Pool, *, user_email: str, agent: str, provider: str, model: str,
                       input_tokens: int, output_tokens: int, latency_ms: int, status: str = "success") -> None:
    cost = estimate_cost(get_settings(), provider, input_tokens, output_tokens)
    async with pool.acquire() as c:
        await c.execute(
            """INSERT INTO ai_usage(user_email,agent_name,provider,model,input_tokens,output_tokens,
                                    total_tokens,estimated_cost,latency_ms,status)
               VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)""",
            user_email, agent, provider, model, input_tokens, output_tokens,
            input_tokens + output_tokens, cost, latency_ms, status)


async def list_usage(pool: asyncpg.Pool) -> list[dict[str, Any]]:
    async with pool.acquire() as c:
        rows = await c.fetch(
            """SELECT agent_name,provider,model,sum(input_tokens) input_tokens,
               sum(output_tokens) output_tokens,sum(total_tokens) total_tokens,
               round(sum(estimated_cost),6) cost,count(*) requests
               FROM ai_usage GROUP BY agent_name,provider,model ORDER BY total_tokens DESC""")
    return [dict(r) for r in rows]


async def list_agents(pool: asyncpg.Pool) -> list[dict[str, Any]]:
    async with pool.acquire() as c:
        rows = await c.fetch("SELECT id,name,description,enabled FROM agent_configs ORDER BY id")
    return [dict(r) for r in rows]
