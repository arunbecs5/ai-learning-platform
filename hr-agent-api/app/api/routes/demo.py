from __future__ import annotations

from fastapi import APIRouter, Depends

from app.api.deps import get_pool
from app.schemas.hrms import DemoSummary
from app.services import hrms

router = APIRouter(prefix="/api/demo", tags=["demo"])


@router.get("/summary", response_model=DemoSummary)
async def summary(pool=Depends(get_pool)):
    return await hrms.get_demo_summary(pool)
