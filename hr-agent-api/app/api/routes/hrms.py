from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.api.deps import get_pool
from app.schemas.hrms import AttendanceResponse, LeaveBalance
from app.services import hrms

router = APIRouter(prefix="/api/hrms", tags=["hrms"])


@router.get("/workforce")
async def workforce(pool=Depends(get_pool)):
    return await hrms.get_workforce_summary(pool)


@router.get("/employees")
async def employees(q: str | None = None, limit: int = Query(50, ge=1, le=200),
                    offset: int = Query(0, ge=0), pool=Depends(get_pool)):
    return await hrms.list_employees(pool, q=q, limit=limit, offset=offset)


@router.get("/employees/{code}")
async def employee_detail(code: str, pool=Depends(get_pool)):
    return await hrms.get_employee_detail(pool, code.upper())


@router.get("/attendance/{code}", response_model=AttendanceResponse)
async def attendance(code: str, pool=Depends(get_pool)):
    return await hrms.get_attendance(pool, code.upper())


@router.get("/leave-balance/{code}", response_model=list[LeaveBalance])
async def leave_balance(code: str, pool=Depends(get_pool)):
    return await hrms.get_leave_balance(pool, code.upper())
