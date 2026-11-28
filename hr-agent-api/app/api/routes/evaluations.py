"""Evaluation datasets and runs.

Scores are a simple *heuristic* (keyword overlap with the expected answer, agent
match, source match). They are NOT produced by an LLM judge and every score object
says so (``"method": "heuristic"``).
"""
from __future__ import annotations

import logging
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.api.deps import get_pool, parse_uuid
from app.core.errors import AppError, NotFoundError
from app.services import orchestration
from app.services.embeddings import _tokens

logger = logging.getLogger("hr_agent.evaluations")
router = APIRouter(prefix="/api/evaluations", tags=["evaluations"])

PASS_THRESHOLD = 0.5


class RunIn(BaseModel):
    employee_code: str = "EMP0002"
    user_email: str = "eval@demo.local"
    limit: int | None = Field(None, ge=1, le=100)


def score_case(expected_answer: str | None, expected_agent: str | None, expected_source: str | None,
               answer: str, agent: str, sources: list[dict[str, str]]) -> dict[str, Any]:
    scores: dict[str, Any] = {"method": "heuristic"}
    parts: list[float] = []
    if expected_answer:
        exp = set(_tokens(expected_answer))
        got = set(_tokens(answer))
        overlap = len(exp & got) / len(exp) if exp else 0.0
        scores["keyword_overlap"] = round(overlap, 3)
        parts.append(overlap)
    if expected_agent:
        match = agent.strip().lower() == expected_agent.strip().lower()
        scores["agent_match"] = match
        parts.append(1.0 if match else 0.0)
    if expected_source:
        needle = expected_source.strip().lower()
        hit = any(needle in f"{s.get('title', '')} {s.get('source', '')}".lower() for s in sources)
        scores["source_match"] = hit
        parts.append(1.0 if hit else 0.0)
    overall = sum(parts) / len(parts) if parts else 0.0
    scores["overall"] = round(overall, 3)
    scores["passed"] = overall >= PASS_THRESHOLD
    return scores


@router.get("/datasets")
async def list_datasets(pool=Depends(get_pool)):
    async with pool.acquire() as c:
        rows = await c.fetch(
            """SELECT d.*, (SELECT count(*) FROM evaluation_cases c WHERE c.dataset_id=d.id) AS case_count,
                      (SELECT max(started_at) FROM evaluation_runs r WHERE r.dataset_id=d.id) AS last_run_at
               FROM evaluation_datasets d ORDER BY d.created_at""")
    return [dict(r) for r in rows]


@router.get("/datasets/{dataset_id}/cases")
async def dataset_cases(dataset_id: str, pool=Depends(get_pool)):
    did = parse_uuid(dataset_id, "Dataset")
    async with pool.acquire() as c:
        if not await c.fetchval("SELECT 1 FROM evaluation_datasets WHERE id=$1", did):
            raise NotFoundError("Dataset not found")
        rows = await c.fetch("SELECT * FROM evaluation_cases WHERE dataset_id=$1 ORDER BY question", did)
    return [dict(r) for r in rows]


@router.post("/datasets/{dataset_id}/run", status_code=201)
async def run_dataset(dataset_id: str, body: RunIn | None = None, pool=Depends(get_pool)):
    body = body or RunIn()
    did = parse_uuid(dataset_id, "Dataset")
    async with pool.acquire() as c:
        if not await c.fetchval("SELECT 1 FROM evaluation_datasets WHERE id=$1", did):
            raise NotFoundError("Dataset not found")
        cases = await c.fetch("SELECT * FROM evaluation_cases WHERE dataset_id=$1 ORDER BY question", did)
        if not cases:
            raise AppError("Dataset has no cases")
        run_id = await c.fetchval("INSERT INTO evaluation_runs(dataset_id,status) VALUES($1,'running') RETURNING id", did)
    if body.limit:
        cases = cases[:body.limit]

    results: list[dict[str, Any]] = []
    for case in cases:
        try:
            out = await orchestration.execute(pool, case["question"], body.employee_code, body.user_email)
            scores = score_case(case["expected_answer"], case["expected_agent"], case["expected_source"],
                                out["answer"], out["agent"], out["sources"])
            row = dict(actual_answer=out["answer"], actual_agent=out["agent"], sources=out["sources"], scores=scores,
                       latency_ms=out["usage"]["latency_ms"], status="completed", mode=out["mode"],
                       execution_id=out["execution_id"])
        except Exception as exc:  # noqa: BLE001 - one bad case must not abort the run
            logger.warning("Evaluation case failed: %s", type(exc).__name__)
            msg = exc.message if isinstance(exc, AppError) else type(exc).__name__
            row = dict(actual_answer=None, actual_agent=None, sources=[], scores={"method": "heuristic",
                       "overall": 0.0, "passed": False, "error": msg}, latency_ms=0, status="failed", mode=None,
                       execution_id=None)
        results.append({"case_id": case["id"], **row})

    ok = [r for r in results if r["status"] == "completed"]

    def _avg(key: str) -> float | None:
        vals = [r["scores"][key] for r in ok if key in r["scores"]]
        vals = [float(v) for v in vals]
        return round(sum(vals) / len(vals), 3) if vals else None

    summary = {
        "scoring_method": "heuristic",
        "note": "Scores are heuristic (keyword overlap, agent match, source match); no LLM judge was used.",
        "cases": len(results), "completed": len(ok), "failed": len(results) - len(ok),
        "passed": sum(1 for r in results if r["scores"].get("passed")),
        "avg_overall": _avg("overall"), "avg_keyword_overlap": _avg("keyword_overlap"),
        "agent_match_rate": _avg("agent_match"), "source_match_rate": _avg("source_match"),
        "avg_latency_ms": round(sum(r["latency_ms"] for r in ok) / len(ok)) if ok else None,
        "answer_modes": {m: sum(1 for r in ok if r["mode"] == m) for m in {r["mode"] for r in ok}},
        "pass_threshold": PASS_THRESHOLD,
    }
    async with pool.acquire() as c:
        for r in results:
            await c.execute(
                """INSERT INTO evaluation_results(run_id,case_id,actual_answer,actual_agent,retrieved_sources,scores,
                       latency_ms,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8)""",
                run_id, r["case_id"], r["actual_answer"], r["actual_agent"], r["sources"],
                {**r["scores"], "answer_mode": r["mode"], "execution_id": r["execution_id"]}, r["latency_ms"],
                r["status"])
        await c.execute("UPDATE evaluation_runs SET status='completed', summary=$2, completed_at=now() WHERE id=$1",
                        run_id, summary)
    return {"id": str(run_id), "dataset_id": dataset_id, "status": "completed", "summary": summary}


@router.get("/runs")
async def list_runs(dataset_id: str | None = None, limit: int = Query(50, ge=1, le=200), pool=Depends(get_pool)):
    args: list[Any] = []
    where = ""
    if dataset_id:
        args.append(parse_uuid(dataset_id, "Dataset"))
        where = "WHERE r.dataset_id=$1"
    args.append(limit)
    async with pool.acquire() as c:
        rows = await c.fetch(
            f"""SELECT r.*, d.name AS dataset_name FROM evaluation_runs r
                JOIN evaluation_datasets d ON d.id=r.dataset_id {where}
                ORDER BY r.started_at DESC LIMIT ${len(args)}""", *args)
    return [dict(r) for r in rows]


@router.get("/runs/{run_id}")
async def get_run(run_id: str, pool=Depends(get_pool)):
    rid = parse_uuid(run_id, "Run")
    async with pool.acquire() as c:
        run = await c.fetchrow(
            """SELECT r.*, d.name AS dataset_name FROM evaluation_runs r
               JOIN evaluation_datasets d ON d.id=r.dataset_id WHERE r.id=$1""", rid)
        if not run:
            raise NotFoundError("Run not found")
        results = await c.fetch(
            """SELECT res.*, c.question, c.expected_answer, c.expected_agent, c.expected_source
               FROM evaluation_results res JOIN evaluation_cases c ON c.id=res.case_id
               WHERE res.run_id=$1 ORDER BY c.question""", rid)
    return {**dict(run), "results": [dict(r) for r in results]}
