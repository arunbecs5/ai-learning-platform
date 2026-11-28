"""Ask Agent → Redmine (same REST surface as the Redmine MCP tools)."""
from __future__ import annotations

import json
import logging
import re
import time
from typing import Any

import httpx

from app.core.config import get_settings
from app.schemas.chat import ChatTurn
from app.services.llm import LLMService, estimate_tokens
from app.services.usage import record_usage

logger = logging.getLogger("hr_agent.redmine_ask")

REDMINE_AGENT = "Redmine Agent"
_ISSUE_ID_RE = re.compile(r"(?:issue|ticket|bug)\s*#?\s*(\d+)|#(\d+)\b", re.IGNORECASE)


def _configured() -> tuple[str, str] | None:
    s = get_settings()
    base = (s.redmine_url or "").rstrip("/")
    key = s.redmine_api_key or ""
    if not base or not key:
        return None
    return base, key


def _headers(token: str) -> dict[str, str]:
    return {"X-Redmine-API-Key": token, "Content-Type": "application/json"}


def _intent(question: str) -> str:
    ql = question.lower()
    if _ISSUE_ID_RE.search(question) or "details" in ql or "summarize issue" in ql or "show issue" in ql:
        return "issue"
    if any(w in ql for w in ("issue", "ticket", "bug", "open", "assigned")):
        return "issues"
    if any(w in ql for w in ("project", "projects")):
        return "projects"
    return "projects"


async def _get_json(client: httpx.AsyncClient, url: str, headers: dict[str, str], params: dict | None = None) -> Any:
    r = await client.get(url, headers=headers, params=params or {})
    r.raise_for_status()
    return r.json()


async def _tool_projects(base: str, token: str) -> tuple[str, list[dict[str, str]]]:
    async with httpx.AsyncClient(timeout=20) as client:
        data = await _get_json(client, f"{base}/projects.json", _headers(token), {"limit": 20})
    projects = data.get("projects") or []
    slim = [
        {
            "id": p.get("id"),
            "identifier": p.get("identifier"),
            "name": p.get("name"),
            "description": (p.get("description") or "")[:200],
        }
        for p in projects
    ]
    text = json.dumps({"count": len(slim), "projects": slim}, indent=2)
    return text, [{"title": "Redmine projects", "source": "redmine.list_projects"}]


async def _tool_issues(base: str, token: str, question: str) -> tuple[str, list[dict[str, str]]]:
    params: dict[str, Any] = {"limit": 10, "status_id": "open"}
    ql = question.lower()
    if "closed" in ql:
        params["status_id"] = "closed"
    if "all issue" in ql or "every issue" in ql:
        params["status_id"] = "*"
    # project by identifier/name keyword
    m = re.search(r"project\s+[\"']?([a-z0-9\-]+)[\"']?", ql)
    if m:
        params["project_id"] = m.group(1)
    elif "hr-agent" in ql or "hr agent demo" in ql:
        params["project_id"] = "hr-agent-demo"
    async with httpx.AsyncClient(timeout=20) as client:
        data = await _get_json(client, f"{base}/issues.json", _headers(token), params)
    issues = data.get("issues") or []
    slim = [
        {
            "id": i.get("id"),
            "subject": i.get("subject"),
            "project": (i.get("project") or {}).get("name"),
            "tracker": (i.get("tracker") or {}).get("name"),
            "status": (i.get("status") or {}).get("name"),
            "priority": (i.get("priority") or {}).get("name"),
            "assigned_to": (i.get("assigned_to") or {}).get("name"),
        }
        for i in issues
    ]
    text = json.dumps({"count": len(slim), "filter": params, "issues": slim}, indent=2)
    return text, [{"title": "Redmine issues", "source": "redmine.list_issues"}]


async def _tool_issue(base: str, token: str, question: str) -> tuple[str, list[dict[str, str]]]:
    m = _ISSUE_ID_RE.search(question)
    issue_id = int(m.group(1) or m.group(2)) if m else 1
    async with httpx.AsyncClient(timeout=20) as client:
        data = await _get_json(
            client,
            f"{base}/issues/{issue_id}.json",
            _headers(token),
            {"include": "journals,attachments"},
        )
    issue = data.get("issue") or {}
    journals = [
        {
            "user": (j.get("user") or {}).get("name"),
            "created_on": j.get("created_on"),
            "notes": j.get("notes"),
        }
        for j in issue.get("journals") or []
        if j.get("notes")
    ]
    slim = {
        "id": issue.get("id"),
        "subject": issue.get("subject"),
        "description": issue.get("description"),
        "project": (issue.get("project") or {}).get("name"),
        "tracker": (issue.get("tracker") or {}).get("name"),
        "status": (issue.get("status") or {}).get("name"),
        "priority": (issue.get("priority") or {}).get("name"),
        "assigned_to": (issue.get("assigned_to") or {}).get("name"),
        "author": (issue.get("author") or {}).get("name"),
        "created_on": issue.get("created_on"),
        "updated_on": issue.get("updated_on"),
        "journals": journals[-10:],
    }
    text = json.dumps(slim, indent=2)
    return text, [{"title": f"Redmine issue #{issue_id}", "source": f"redmine.issue.{issue_id}"}]


def _expand(question: str, history: list[ChatTurn] | None) -> str:
    q = (question or "").strip()
    if not history or len(q.split()) > 12:
        return q
    prior = "\n".join(
        f"{(t.role or 'user').strip()}: {(t.content or '').strip()}"
        for t in history[-6:]
        if (t.content or "").strip()
    )
    return f"{prior}\nuser: {q}" if prior else q


async def handle_redmine_ask(
    pool,
    llm: LLMService,
    *,
    question: str,
    history: list[ChatTurn] | None = None,
    user_email: str = "employee@demo.local",
) -> dict[str, Any]:
    started = time.perf_counter()
    cfg = _configured()
    if not cfg:
        latency = int((time.perf_counter() - started) * 1000)
        return {
            "answer": (
                "Redmine is not configured for Ask Agent. "
                "Set REDMINE_URL and REDMINE_API_KEY (API key from Redmine → My account → API access key; "
                "enable REST under Administration → Settings → API)."
            ),
            "agent": REDMINE_AGENT,
            "sources": [],
            "usage": {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0, "latency_ms": latency},
            "mode": "demo-fallback",
            "provider": "none",
            "model": "n/a",
            "embedding_mode": None,
            "notice": "Missing REDMINE_URL / REDMINE_API_KEY.",
            "employee_code": None,
            "employee_resolved_from": None,
            "intent": "redmine",
        }

    base, token = cfg
    expanded = _expand(question, history)
    intent = _intent(expanded)

    try:
        if intent == "issue":
            context, sources = await _tool_issue(base, token, expanded)
            tool_name = "get_redmine_issue"
        elif intent == "issues":
            context, sources = await _tool_issues(base, token, expanded)
            tool_name = "list_redmine_issues"
        else:
            context, sources = await _tool_projects(base, token)
            tool_name = "list_redmine_projects"
    except httpx.HTTPError as exc:
        latency = int((time.perf_counter() - started) * 1000)
        logger.warning("Redmine tool call failed: %s", exc)
        return {
            "answer": f"Could not reach Redmine at {base}: {exc}",
            "agent": REDMINE_AGENT,
            "sources": [],
            "usage": {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0, "latency_ms": latency},
            "mode": "demo-fallback",
            "provider": "none",
            "model": "n/a",
            "embedding_mode": None,
            "notice": str(exc),
            "employee_code": None,
            "employee_resolved_from": None,
            "intent": f"redmine.{intent}",
        }

    prompt = (
        f"User question: {question}\n\n"
        f"Redmine tool used: {tool_name}\n"
        f"Tool result (JSON):\n{context}\n\n"
        "Answer clearly for an HR/ops user. Use the JSON facts; do not invent issue ids or projects."
    )
    result = await llm.complete(prompt, context)
    latency = int((time.perf_counter() - started) * 1000)
    in_tok = result.input_tokens or estimate_tokens(prompt)
    out_tok = result.output_tokens or estimate_tokens(result.text)

    try:
        await record_usage(
            pool,
            user_email=user_email,
            agent=REDMINE_AGENT,
            provider=result.provider,
            model=result.model,
            input_tokens=in_tok,
            output_tokens=out_tok,
            latency_ms=latency,
            status="success",
        )
    except Exception:  # noqa: BLE001
        logger.warning("Could not record redmine-ask usage", exc_info=True)

    notices = [f"Used Redmine tool `{tool_name}` via REST (same data as Redmine MCP)."]
    if result.fallback_reason:
        notices.append(f"Live LLM unavailable ({result.fallback_reason}); answer may be less polished.")

    return {
        "answer": result.text if result.text.strip() else context,
        "agent": REDMINE_AGENT,
        "sources": sources,
        "usage": {
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "total_tokens": in_tok + out_tok,
            "latency_ms": latency,
        },
        "mode": result.mode,
        "provider": result.provider,
        "model": result.model,
        "embedding_mode": None,
        "notice": " ".join(notices),
        "employee_code": None,
        "employee_resolved_from": None,
        "intent": f"redmine.{intent}",
        "attachment": {"tool": tool_name, "redmine_url": base},
    }
