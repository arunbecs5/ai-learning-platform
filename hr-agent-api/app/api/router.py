from __future__ import annotations

from fastapi import APIRouter

from app.api.routes import (agents, chat, dashboard, demo, evaluations, health, hrms, knowledge, mcp, providers,
                            usage)

api_router = APIRouter()
for _module in (health, demo, hrms, knowledge, chat, usage, agents, dashboard, mcp, evaluations, providers):
    api_router.include_router(_module.router)
