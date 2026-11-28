"""Resolve an employee from an explicit code or from natural-language text."""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

import asyncpg

_CODE_RE = re.compile(r"\bEMP\d{1,6}\b", re.IGNORECASE)
_EMAIL_RE = re.compile(r"\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b", re.IGNORECASE)
_DEMO_NAME_RE = re.compile(r"\bDemo\d{1,4}\b", re.IGNORECASE)


@dataclass(frozen=True)
class ResolvedEmployee:
    employee_code: str
    source: str  # "prompt_code" | "prompt_email" | "prompt_name" | "explicit" | "default"
    employee: dict[str, Any] | None = None


async def lookup_employee(pool: asyncpg.Pool, *, code: str | None = None,
                          email: str | None = None) -> dict[str, Any] | None:
    async with pool.acquire() as c:
        if code:
            raw = code.strip().upper()
            row = await c.fetchrow(
                """SELECT e.id, e.employee_code, e.first_name, e.last_name, e.email, e.designation,
                          d.name AS department
                   FROM employees e LEFT JOIN departments d ON d.id=e.department_id
                   WHERE upper(e.employee_code)=$1""", raw)
            if row:
                return dict(row)
            # EMP2 → EMP0002
            if raw.startswith("EMP"):
                digits = "".join(ch for ch in raw[3:] if ch.isdigit())
                if digits:
                    padded = f"EMP{int(digits):04d}"
                    if padded != raw:
                        row = await c.fetchrow(
                            """SELECT e.id, e.employee_code, e.first_name, e.last_name, e.email, e.designation,
                                      d.name AS department
                               FROM employees e LEFT JOIN departments d ON d.id=e.department_id
                               WHERE upper(e.employee_code)=$1""", padded)
                        if row:
                            return dict(row)
            return None
        if email:
            row = await c.fetchrow(
                """SELECT e.id, e.employee_code, e.first_name, e.last_name, e.email, e.designation,
                          d.name AS department
                   FROM employees e LEFT JOIN departments d ON d.id=e.department_id
                   WHERE lower(e.email)=lower($1)""", email.strip())
            return dict(row) if row else None
    return None


async def resolve_employee(pool: asyncpg.Pool, question: str, *,
                           employee_code: str | None = None,
                           default_code: str = "EMP0002") -> ResolvedEmployee:
    """Prompt identifiers win (combined single-prompt UX); else explicit picker; else default."""
    prompt = question or ""

    code_match = _CODE_RE.search(prompt)
    if code_match:
        emp = await lookup_employee(pool, code=code_match.group(0))
        if emp:
            return ResolvedEmployee(emp["employee_code"], "prompt_code", emp)

    email_match = _EMAIL_RE.search(prompt)
    if email_match:
        emp = await lookup_employee(pool, email=email_match.group(0))
        if emp:
            return ResolvedEmployee(emp["employee_code"], "prompt_email", emp)

    name_match = _DEMO_NAME_RE.search(prompt)
    if name_match:
        async with pool.acquire() as c:
            row = await c.fetchrow(
                """SELECT e.id, e.employee_code, e.first_name, e.last_name, e.email, e.designation,
                          d.name AS department
                   FROM employees e LEFT JOIN departments d ON d.id=e.department_id
                   WHERE lower(e.first_name)=lower($1) LIMIT 1""", name_match.group(0))
        if row:
            return ResolvedEmployee(row["employee_code"], "prompt_name", dict(row))

    explicit = (employee_code or "").strip()
    if explicit:
        emp = await lookup_employee(pool, code=explicit)
        if emp:
            return ResolvedEmployee(emp["employee_code"], "explicit", emp)

    emp = await lookup_employee(pool, code=default_code)
    return ResolvedEmployee(
        emp["employee_code"] if emp else default_code,
        "default",
        emp,
    )
