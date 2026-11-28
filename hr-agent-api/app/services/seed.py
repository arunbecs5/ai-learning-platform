"""Synthetic HRMS seed data (employees, attendance, leave). Idempotent: skips if employees exist."""
from __future__ import annotations

import logging
import random
from datetime import date, timedelta

import asyncpg

logger = logging.getLogger("hr_agent.seed")


async def seed_hrms(conn: asyncpg.Connection) -> None:
    if await conn.fetchval("SELECT count(*) FROM employees"):
        return
    logger.info("Seeding synthetic HRMS data")
    async with conn.transaction():  # all-or-nothing so a crash can't leave a half-seeded DB
        deps = await conn.fetch("SELECT id FROM departments ORDER BY id")
        rng = random.Random(17)
        ids = []
        for i in range(1, 201):
            dep = deps[(i - 1) % len(deps)]["id"]
            row = await conn.fetchrow(
                """INSERT INTO employees(employee_code,first_name,last_name,email,department_id,designation,joined_on)
                   VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id""",
                f"EMP{i:04d}", f"Demo{i:03d}", ["Kumar", "Sharma", "Rao", "Patel", "Nair", "Iyer"][i % 6],
                f"employee{i:03d}@demo.local", dep, ["Associate", "Senior Associate", "Lead", "Manager"][i % 4],
                date.today() - timedelta(days=500 + i))
            ids.append(row["id"])
        for idx, eid in enumerate(ids):
            manager = ids[(idx // 10) * 10] if idx % 10 else None
            if manager:
                await conn.execute("UPDATE employees SET manager_id=$1 WHERE id=$2", manager, eid)

        leave_types = await conn.fetch("SELECT id,annual_quota FROM leave_types")
        for eid in ids:
            attendance_rows = []
            for n in range(180):
                day = date.today() - timedelta(days=n)
                if day.weekday() > 4:
                    continue
                x = rng.random()
                status = "absent" if x < .035 else "late" if x < .16 else "missing_punch" if x < .18 else "present"
                attendance_rows.append((eid, day, status, rng.randint(11, 45) if status == "late" else 0))
            await conn.executemany(
                "INSERT INTO attendance(employee_id,attendance_date,status,late_minutes) VALUES($1,$2,$3,$4)",
                attendance_rows)
            balance_rows = []
            for lt in leave_types:
                used = round(rng.uniform(0, min(7, float(lt["annual_quota"]))), 1)
                balance_rows.append((eid, lt["id"], lt["annual_quota"], used))
            await conn.executemany("INSERT INTO leave_balances VALUES($1,$2,$3,$4)", balance_rows)

        ltypes = await conn.fetch("SELECT id FROM leave_types")
        for _ in range(300):
            eid = rng.choice(ids)
            start = date.today() - timedelta(days=rng.randint(1, 170))
            days = rng.choice([1, 1, 2, 3])
            await conn.execute(
                """INSERT INTO leave_applications(employee_id,leave_type_id,start_date,end_date,days,status,reason)
                   VALUES($1,$2,$3,$4,$5,$6,$7)""",
                eid, rng.choice(ltypes)["id"], start, start + timedelta(days=days - 1), days,
                rng.choice(["approved", "approved", "pending", "rejected"]), "Personal / family reason")
    logger.info("HRMS seed complete (%d employees)", len(ids))
