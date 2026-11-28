from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.deps import get_pool
from app.services import usage as usage_service

router = APIRouter(prefix="/api", tags=["usage"])


@router.get("/usage")
async def usage(pool=Depends(get_pool)):
    return await usage_service.list_usage(pool)
