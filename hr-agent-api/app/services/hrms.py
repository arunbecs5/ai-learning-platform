"""HRMS reads (Postgres)."""
from __future__ import annotations

from typing import Any

import asyncpg

from app.core.errors import NotFoundError


async def get_attendance(pool: asyncpg.Pool, code: str) -> dict[str, Any]:
    async with pool.acquire() as c:
        emp = await c.fetchrow(
            "SELECT id,employee_code,first_name,last_name FROM employees WHERE employee_code=$1", code)
        if not emp:
            raise NotFoundError("Employee not found")
        rows = await c.fetch(
            """SELECT status,count(*) days,coalesce(sum(late_minutes),0) late_minutes
               FROM attendance WHERE employee_id=$1
               AND attendance_date>=date_trunc('month',CURRENT_DATE)-interval '1 month'
               AND attendance_date<date_trunc('month',CURRENT_DATE) GROUP BY status ORDER BY status""",
            emp["id"])
    return {"employee": dict(emp), "period": "previous calendar month", "breakdown": [dict(r) for r in rows]}


async def get_leave_balance(pool: asyncpg.Pool, code: str) -> list[dict[str, Any]]:
    async with pool.acquire() as c:
        rows = await c.fetch(
            """SELECT lt.name,lb.entitled,lb.used,lb.entitled-lb.used remaining
               FROM employees e JOIN leave_balances lb ON lb.employee_id=e.id
               JOIN leave_types lt ON lt.id=lb.leave_type_id
               WHERE e.employee_code=$1 ORDER BY lt.name""", code)
    if not rows:
        raise NotFoundError("Employee not found")
    return [dict(r) for r in rows]


async def list_employees(pool: asyncpg.Pool, *, q: str | None = None, limit: int = 50,
                         offset: int = 0) -> dict[str, Any]:
    limit = max(1, min(limit, 200))
    offset = max(0, offset)
    pattern = f"%{(q or '').strip()}%" if (q or "").strip() else None
    async with pool.acquire() as c:
        if pattern:
            total = await c.fetchval(
                """SELECT count(*) FROM employees e
                   WHERE e.employee_code ILIKE $1 OR e.first_name ILIKE $1 OR e.last_name ILIKE $1
                      OR e.email ILIKE $1""", pattern)
            rows = await c.fetch(
                """SELECT e.id, e.employee_code, e.first_name, e.last_name, e.email, e.designation,
                          e.active, d.name AS department,
                          (SELECT coalesce(sum(lb.entitled-lb.used),0) FROM leave_balances lb
                           WHERE lb.employee_id=e.id) AS leave_remaining_total
                   FROM employees e LEFT JOIN departments d ON d.id=e.department_id
                   WHERE e.employee_code ILIKE $1 OR e.first_name ILIKE $1 OR e.last_name ILIKE $1
                      OR e.email ILIKE $1
                   ORDER BY e.employee_code LIMIT $2 OFFSET $3""", pattern, limit, offset)
        else:
            total = await c.fetchval("SELECT count(*) FROM employees")
            rows = await c.fetch(
                """SELECT e.id, e.employee_code, e.first_name, e.last_name, e.email, e.designation,
                          e.active, d.name AS department,
                          (SELECT coalesce(sum(lb.entitled-lb.used),0) FROM leave_balances lb
                           WHERE lb.employee_id=e.id) AS leave_remaining_total
                   FROM employees e LEFT JOIN departments d ON d.id=e.department_id
                   ORDER BY e.employee_code LIMIT $1 OFFSET $2""", limit, offset)
    return {
        "total": int(total or 0),
        "limit": limit,
        "offset": offset,
        "employees": [
            {**dict(r), "leave_remaining_total": float(r["leave_remaining_total"] or 0)} for r in rows
        ],
    }


async def get_employee_detail(pool: asyncpg.Pool, code: str) -> dict[str, Any]:
    async with pool.acquire() as c:
        emp = await c.fetchrow(
            """SELECT e.id, e.employee_code, e.first_name, e.last_name, e.email, e.designation,
                      e.joined_on, e.active, d.name AS department,
                      m.employee_code AS manager_code
               FROM employees e
               LEFT JOIN departments d ON d.id=e.department_id
               LEFT JOIN employees m ON m.id=e.manager_id
               WHERE e.employee_code=$1""", code)
        if not emp:
            raise NotFoundError("Employee not found")
        balances = await c.fetch(
            """SELECT lt.name, lb.entitled, lb.used, lb.entitled-lb.used remaining
               FROM leave_balances lb JOIN leave_types lt ON lt.id=lb.leave_type_id
               WHERE lb.employee_id=$1 ORDER BY lt.name""", emp["id"])
        apps = await c.fetch(
            """SELECT la.id, lt.name AS leave_type, la.start_date, la.end_date, la.days, la.status, la.reason
               FROM leave_applications la JOIN leave_types lt ON lt.id=la.leave_type_id
               WHERE la.employee_id=$1 ORDER BY la.start_date DESC LIMIT 20""", emp["id"])
        attendance = await c.fetch(
            """SELECT status, count(*) days, coalesce(sum(late_minutes),0) late_minutes
               FROM attendance WHERE employee_id=$1
               AND attendance_date>=date_trunc('month',CURRENT_DATE)-interval '1 month'
               AND attendance_date<date_trunc('month',CURRENT_DATE)
               GROUP BY status ORDER BY status""", emp["id"])
    return {
        "employee": {
            "id": emp["id"], "employee_code": emp["employee_code"], "first_name": emp["first_name"],
            "last_name": emp["last_name"], "email": emp["email"], "designation": emp["designation"],
            "department": emp["department"], "joined_on": emp["joined_on"].isoformat() if emp["joined_on"] else None,
            "active": emp["active"], "manager_code": emp["manager_code"],
        },
        "leave_balances": [
            {"name": r["name"], "entitled": float(r["entitled"]), "used": float(r["used"]),
             "remaining": float(r["remaining"])} for r in balances
        ],
        "leave_applications": [
            {**dict(r), "start_date": r["start_date"].isoformat(), "end_date": r["end_date"].isoformat(),
             "days": float(r["days"])} for r in apps
        ],
        "attendance": {
            "period": "previous calendar month",
            "breakdown": [dict(r) for r in attendance],
        },
    }


async def get_workforce_summary(pool: asyncpg.Pool) -> dict[str, Any]:
    """Company-level headcount (not tied to a single employee)."""
    async with pool.acquire() as c:
        total = int(await c.fetchval("SELECT count(*) FROM employees") or 0)
        active = int(await c.fetchval("SELECT count(*) FROM employees WHERE active") or 0)
        inactive = total - active
        by_dept = await c.fetch(
            """SELECT coalesce(d.name, 'Unassigned') AS department, count(*) AS employees
               FROM employees e LEFT JOIN departments d ON d.id=e.department_id
               GROUP BY coalesce(d.name, 'Unassigned') ORDER BY employees DESC, department""")
        by_designation = await c.fetch(
            """SELECT designation, count(*) AS employees FROM employees
               GROUP BY designation ORDER BY employees DESC, designation LIMIT 12""")
    return {
        "total_employees": total,
        "active_employees": active,
        "inactive_employees": inactive,
        "by_department": [{"department": r["department"], "employees": int(r["employees"])} for r in by_dept],
        "by_designation": [{"designation": r["designation"], "employees": int(r["employees"])} for r in by_designation],
    }


async def get_demo_summary(pool: asyncpg.Pool) -> dict[str, Any]:
    async with pool.acquire() as c:
        employees = await c.fetchval("SELECT count(*) FROM employees")
        attendance = await c.fetchval("SELECT count(*) FROM attendance")
        late = await c.fetchval(
            "SELECT count(*) FROM attendance WHERE date_trunc('month',attendance_date)=date_trunc('month',CURRENT_DATE) AND status='late'")
        absent = await c.fetchval(
            "SELECT count(*) FROM attendance WHERE date_trunc('month',attendance_date)=date_trunc('month',CURRENT_DATE) AND status='absent'")
        usage = await c.fetchrow(
            "SELECT coalesce(sum(total_tokens),0) tokens,coalesce(sum(estimated_cost),0) cost FROM ai_usage")
    return {"employees": employees, "attendance_records": attendance, "late_this_month": late,
            "absent_this_month": absent, "tokens": usage["tokens"], "estimated_cost": float(usage["cost"])}
