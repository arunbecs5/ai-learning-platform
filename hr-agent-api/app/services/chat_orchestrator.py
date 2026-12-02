"""Chat orchestration (keyword routing + knowledge-base retrieval + multi-turn follow-ups)."""
from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass, field
from typing import Any

import asyncpg

from app.schemas.chat import ChatTurn, Question
from app.services import hrms, retrieval, usage
from app.services.embeddings import MODE_DEMO
from app.services.employee_resolve import resolve_employee
from app.services.llm import (
    DEMO_MODEL,
    DOCUMENT_SYSTEM_PROMPT,
    HRMS_SYSTEM_PROMPT,
    LLMService,
    estimate_tokens,
)
from app.services.qdrant_store import KnowledgeStore

logger = logging.getLogger("hr_agent.chat")

DEFAULT_ANSWER = (
    "I can help with company headcount, attendance, leave balances, and HR policies. "
    "Try: “How many employees do we have?”, “Leave balance for EMP0002”, or a policy question."
)
MIN_DEMO_SCORE = 0.05

_POLICY_WORDS = (
    "policy", "policies", "grace", "work from home", "overtime",
    "hipaa", "hippa", "privacy", "phi", "security training", "workforce training",
)
_ATTENDANCE_WORDS = ("attendance", "late", "absent", "punch")
_WORKFORCE_PHRASES = (
    "how many employee", "how many employees", "number of employee", "number of employees",
    "employee count", "employees count", "headcount", "head count", "total employee",
    "total employees", "active employee", "active employees", "company size", "workforce",
    "employees in our company", "employees in the company", "employees in the organisation",
    "employees in the organization", "list out number of employee", "list the number of employee",
    "count of employee", "count of employees", "staff strength", "by department",
)
_FOLLOWUP_RE = re.compile(
    r"^(yes|y|ok|okay|sure|please|go ahead|do it|that|both|total|active|inactive|"
    r"check( it| them| that)?|the total|the active|by department|departments?|"
    r"break( it)? down|more details?|and (the )?active)\b",
    re.IGNORECASE,
)

_AGENT_BY_INTENT = {
    "policy": "HR Policy Agent",
    "attendance": "Attendance Agent",
    "leave": "Leave Agent",
    "workforce": "HR Analytics Agent",
    "general": "HR Assistant",
}


@dataclass
class Route:
    agent: str = "HR Assistant"
    answer: str = DEFAULT_ANSWER
    sources: list[dict[str, str]] = field(default_factory=list)
    embedding_mode: str | None = None
    notices: list[str] = field(default_factory=list)


def _history_blob(history: list[ChatTurn] | None) -> str:
    if not history:
        return ""
    lines = []
    for turn in history[-6:]:
        role = (turn.role or "user").strip().lower()
        content = (turn.content or "").strip()
        if content:
            lines.append(f"{role}: {content}")
    return "\n".join(lines)


def expand_question(question: str, history: list[ChatTurn] | None) -> str:
    """Merge short / follow-up utterances with prior turns so intent + tools see full meaning."""
    q = (question or "").strip()
    if not history:
        return q
    words = q.split()
    looks_followup = len(words) <= 14 or bool(_FOLLOWUP_RE.match(q)) or q.lower() in {
        "total", "active", "inactive", "department", "departments", "both",
    }
    if not looks_followup:
        return q
    blob = _history_blob(history)
    return f"{blob}\nuser: {q}" if blob else q


def _intent(q: str) -> str:
    ql = q.lower()
    # Company headcount / analytics before leave ("how many" appears in both).
    if any(p in ql for p in _WORKFORCE_PHRASES) or (
        "employee" in ql and any(w in ql for w in ("how many", "number", "count", "total", "list out", "headcount"))
    ):
        return "workforce"
    if any(x in ql for x in _POLICY_WORDS):
        return "policy"
    if any(x in ql for x in _ATTENDANCE_WORDS):
        return "attendance"
    if "leave" in ql and any(w in ql for w in ("balance", "days", "remaining", "entitle", "how many")):
        return "leave"
    if "leave" in ql:
        return "leave"
    return "general"


def _format_workforce(data: dict[str, Any], focus: str | None = None) -> str:
    total = data["total_employees"]
    active = data["active_employees"]
    inactive = data["inactive_employees"]
    dept_bits = ", ".join(f"{d['department']}: {d['employees']}" for d in data["by_department"][:8])
    focus_l = (focus or "").lower()
    if "active" in focus_l and "total" not in focus_l and "department" not in focus_l:
        return (f"Active employees in the company: {active} "
                f"(inactive {inactive}; total headcount {total}).")
    if "department" in focus_l or "break" in focus_l:
        return (f"Company headcount is {total} employees ({active} active, {inactive} inactive). "
                f"By department: {dept_bits}.")
    return (f"The company has {total} employees in the HRMS demo data "
            f"({active} active, {inactive} inactive). By department: {dept_bits}.")


def _pack_kb_context(hits: list[dict[str, Any]], limit_chars: int = 6000) -> str:
    """Join top retrieved chunks so the LLM can summarize whole profiles/docs."""
    parts, used = [], 0
    for i, h in enumerate(hits, start=1):
        title = h.get("title") or h.get("filename") or "Document"
        filename = h.get("filename") or ""
        content = (h.get("content") or "").strip()
        if not content:
            continue
        block = f"[{i}] {title} ({filename}): {content}"
        if used + len(block) > limit_chars:
            break
        parts.append(block)
        used += len(block)
    return "\n\n".join(parts)


async def _search_knowledge_bases(pool: asyncpg.Pool, question: str) -> tuple[dict[str, Any] | None, str | None, list[str]]:
    """Best multi-chunk context across indexed knowledge bases (policies, resumes, uploaded docs)."""
    notices: list[str] = []
    async with pool.acquire() as conn:
        kbs = await conn.fetch(
            """SELECT id, name FROM knowledge_bases
               WHERE status <> 'deleted' AND vector_count > 0
               ORDER BY updated_at DESC NULLS LAST, created_at DESC""")
    best: dict[str, Any] | None = None
    embedding_mode: str | None = None
    for kb in kbs:
        out = await retrieval.search_kb(pool, str(kb["id"]), question, top_k=5)
        kb_mode = (out.get("embedding") or {}).get("mode") or MODE_DEMO
        embedding_mode = kb_mode or embedding_mode
        hits = out.get("results") or []
        if not hits:
            continue
        usable = [
            h for h in hits
            if float(h.get("score") or 0) >= (MIN_DEMO_SCORE if kb_mode == MODE_DEMO else 0)
        ]
        if not usable:
            continue
        top = usable[0]
        score = float(top.get("score") or 0)
        if best is None or score > float(best.get("score") or -1):
            packed = _pack_kb_context(usable)
            best = {
                **top,
                "content": packed or top.get("content"),
                "knowledge_base": kb["name"],
                "backend": out.get("backend"),
                "hits": usable,
            }
            embedding_mode = kb_mode
            if out.get("notes"):
                notices.extend(str(n) for n in out["notes"] if n)
    return best, embedding_mode, notices


def _apply_kb_hit(route: Route, hit: dict[str, Any], kb_mode: str | None) -> None:
    route.embedding_mode = kb_mode or hit.get("embedding_mode")
    route.answer = hit.get("content") or "I could not find matching content in your knowledge bases."
    hit_list = hit.get("hits") or [hit]
    seen: set[tuple[str, str]] = set()
    sources: list[dict[str, str]] = []
    for h in hit_list:
        title = str(h.get("title") or h.get("filename") or "Document")
        source = str(h.get("filename") or hit.get("knowledge_base") or "knowledge_base")
        key = (title, source)
        if key in seen:
            continue
        seen.add(key)
        sources.append({"title": title, "source": source})
    route.sources = sources or [{
        "title": str(hit.get("title") or hit.get("filename") or "Document"),
        "source": str(hit.get("filename") or hit.get("knowledge_base") or "knowledge_base"),
    }]
    if route.embedding_mode == MODE_DEMO:
        route.notices.append(
            "Knowledge search used knowledge-base vectors in demo-fallback mode (not OpenAI embeddings).")


async def _route(pool: asyncpg.Pool, store: KnowledgeStore, question: str, employee_code: str,
                 intent: str) -> Route:
    route = Route()
    if intent == "workforce":
        route.agent = "HR Analytics Agent"
        data = await hrms.get_workforce_summary(pool)
        route.answer = _format_workforce(data, focus=question)
        route.sources = [{"title": "HRMS employees", "source": "hrms.workforce_summary"}]
        route.notices.append("Headcount comes from the seeded Postgres employees table (demo data).")
    elif intent == "attendance":
        route.agent = "Attendance Agent"
        data = await hrms.get_attendance(pool, employee_code)
        emp = data["employee"]
        route.answer = (f"Attendance summary for {emp['employee_code']} "
                        f"({emp.get('first_name','')} {emp.get('last_name','')}) ({data['period']}): "
                        + ", ".join(f"{x['status']}: {x['days']} days" for x in data["breakdown"]) + ".")
    elif intent == "leave":
        route.agent = "Leave Agent"
        rows = await hrms.get_leave_balance(pool, employee_code)
        route.answer = (f"Leave balances for {employee_code}: "
                        + ", ".join(
                            f"{x['name']}: {x['remaining']} remaining (entitled {x['entitled']}, used {x['used']})"
                            for x in rows) + ".")
    elif intent == "policy":
        route.agent = "HR Policy Agent"
        hit, kb_mode, kb_notices = await _search_knowledge_bases(pool, question)
        route.notices.extend(kb_notices)
        if hit:
            _apply_kb_hit(route, hit, kb_mode)
        else:
            outcome = await store.search(question, limit=3)
            route.embedding_mode = outcome.embedding_mode
            best = outcome.results[0] if outcome.results else None
            if best and (outcome.embedding_mode != MODE_DEMO or best["score"] >= MIN_DEMO_SCORE):
                payload = best["payload"]
                route.answer = payload["text"]
                route.sources = [{"title": payload["title"], "source": payload["source"]}]
            else:
                route.answer = (
                    "I could not find a matching policy document in your knowledge bases. "
                    "Upload/index the document, then ask again (or use Retrieval Playground and select the KB)."
                )
            if outcome.embedding_mode == MODE_DEMO:
                route.notices.append("Legacy policy store used offline demo-fallback vectors (not OpenAI embeddings).")
    else:
        # general — try indexed knowledge bases (resumes, uploaded docs, policies) before the capability blurb
        hit, kb_mode, kb_notices = await _search_knowledge_bases(pool, question)
        route.notices.extend(kb_notices)
        if hit:
            route.agent = "Knowledge Agent"
            _apply_kb_hit(route, hit, kb_mode)
        else:
            route.agent = "HR Assistant"
            route.answer = DEFAULT_ANSWER
    return route


async def handle_chat(pool: asyncpg.Pool, store: KnowledgeStore, llm: LLMService, req: Question) -> dict[str, Any]:
    started = time.perf_counter()
    history = list(req.history or [])
    effective = expand_question(req.question, history)
    intent = _intent(effective.lower())
    # Prefer employee mentioned in the latest utterance; fall back to earlier turns.
    resolved = await resolve_employee(pool, req.question, employee_code=req.employee_code)
    if resolved.source == "default" and history:
        prior = await resolve_employee(pool, effective, employee_code=req.employee_code)
        if prior.source != "default":
            resolved = prior

    agent = _AGENT_BY_INTENT[intent]
    try:
        route = await _route(pool, store, effective, resolved.employee_code, intent)
        agent = route.agent
        # Document/KB answers use a prompt that allows Q&A over uploaded files (resumes, policies).
        # Structured HRMS tool answers keep the stricter HRMS prompt.
        from_kb = bool(route.sources) and not any(
            (s.get("source") or "").startswith("hrms.") for s in route.sources
        )
        system_prompt = DOCUMENT_SYSTEM_PROMPT if from_kb or intent in ("policy", "general") else HRMS_SYSTEM_PROMPT
        if intent in ("workforce", "attendance", "leave"):
            system_prompt = HRMS_SYSTEM_PROMPT
        result = await llm.complete(
            req.question,
            route.answer,
            history=[{"role": t.role, "content": t.content} for t in history[-6:]],
            system_prompt=system_prompt,
        )
    except Exception:
        latency = int((time.perf_counter() - started) * 1000)
        try:
            await usage.record_usage(pool, user_email=req.user_email, agent=agent, provider=MODE_DEMO,
                                     model=DEMO_MODEL, input_tokens=estimate_tokens(req.question),
                                     output_tokens=0, latency_ms=latency, status="failed")
        except Exception:  # noqa: BLE001
            logger.warning("Could not record failed execution", exc_info=True)
        raise

    latency = int((time.perf_counter() - started) * 1000)
    await usage.record_usage(pool, user_email=req.user_email, agent=agent, provider=result.provider,
                             model=result.model, input_tokens=result.input_tokens,
                             output_tokens=result.output_tokens, latency_ms=latency, status="success")
    notices = list(route.notices)
    if history:
        notices.append(f"Used {min(len(history), 6)} prior turn(s) for follow-up context.")
    if result.mode == MODE_DEMO:
        why = f" ({result.fallback_reason})" if result.fallback_reason else ""
        notices.insert(0, f"Answer is deterministic demo-fallback, not generated by a live LLM{why}.")
    if intent != "workforce":
        if resolved.source == "prompt_code":
            notices.append(f"Employee {resolved.employee_code} was taken from your question.")
        elif resolved.source == "prompt_email":
            notices.append(f"Employee {resolved.employee_code} was resolved from the email in your question.")
        elif resolved.source == "prompt_name":
            notices.append(f"Employee {resolved.employee_code} was resolved from the name in your question.")
    total = result.input_tokens + result.output_tokens
    return {
        "answer": result.text,
        "agent": agent,
        "sources": route.sources,
        "usage": {"input_tokens": result.input_tokens, "output_tokens": result.output_tokens,
                  "total_tokens": total, "latency_ms": latency},
        "mode": result.mode,
        "provider": result.provider,
        "model": result.model,
        "embedding_mode": route.embedding_mode,
        "notice": " ".join(notices) or None,
        "employee_code": None if intent == "workforce" else resolved.employee_code,
        "employee_resolved_from": None if intent == "workforce" else resolved.source,
        "attachment": None,
        "intent": intent,
    }
