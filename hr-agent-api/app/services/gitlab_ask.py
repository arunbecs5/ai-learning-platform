"""Ask Agent → GitLab (same REST surface as the GitLab MCP tools)."""
from __future__ import annotations

import json
import logging
import re
import time
from typing import Any
from urllib.parse import quote

import httpx

from app.core.config import get_settings
from app.schemas.chat import ChatTurn
from app.services.llm import LLMService, estimate_tokens
from app.services.usage import record_usage

logger = logging.getLogger("hr_agent.gitlab_ask")

GITLAB_AGENT = "GitLab Agent"
_MR_RE = re.compile(r"(?:mr|merge\s*request)\s*!?\s*(\d+)|!(\d+)\b", re.IGNORECASE)
_ISSUE_RE = re.compile(r"(?:issue|ticket)\s*#?\s*(\d+)|#(\d+)\b", re.IGNORECASE)
_PROJECT_RE = re.compile(
    r"(?:project|repo(?:sitory)?)\s+[\"']?([a-zA-Z0-9_.\-]+(?:/[a-zA-Z0-9_.\-]+)?)[\"']?",
    re.IGNORECASE,
)


def _configured() -> tuple[str, str] | None:
    s = get_settings()
    base = (s.gitlab_url or "").rstrip("/")
    token = s.gitlab_token or ""
    if not base or not token:
        return None
    return base, token


def _headers(token: str) -> dict[str, str]:
    return {"PRIVATE-TOKEN": token, "Content-Type": "application/json"}


def _project_path(project_id: str) -> str:
    pid = (project_id or "").strip()
    if not pid:
        return ""
    if pid.isdigit():
        return pid
    return quote(pid, safe="")


def _intent(question: str) -> str:
    ql = question.lower()
    if _MR_RE.search(question) or "merge request" in ql or "merge requests" in ql or " open mrs" in ql or ql.startswith("mrs"):
        return "merge_requests"
    if _ISSUE_RE.search(question) or "issues" in ql:
        return "issues"
    if any(w in ql for w in ("search", "find repo", "find project")):
        return "search"
    if any(w in ql for w in ("detail", "describe", "about project", "about repo", "get project")):
        return "project"
    if any(w in ql for w in ("repo", "repos", "repository", "repositories", "project", "projects", "gitlab")):
        return "projects"
    return "projects"


def _extract_project(question: str) -> str:
    m = _PROJECT_RE.search(question)
    if m:
        return m.group(1)
    ql = question.lower()
    for hint in ("root/hr-agent-demo", "hr-agent-demo", "ai-learning-platform"):
        if hint in ql:
            return hint if "/" in hint else f"root/{hint}"
    return ""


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


async def _get_json(client: httpx.AsyncClient, url: str, headers: dict[str, str], params: dict | None = None) -> Any:
    r = await client.get(url, headers=headers, params=params or {})
    r.raise_for_status()
    return r.json()


async def _tool_projects(base: str, token: str, question: str) -> tuple[str, list[dict[str, str]]]:
    params: dict[str, Any] = {"per_page": 20, "order_by": "last_activity_at", "simple": "true", "membership": "true"}
    # free-text search fragment
    m = re.search(r"(?:named|called|matching|search(?:ing)?(?:\s+for)?)\s+[\"']?([a-zA-Z0-9_.\-]+)[\"']?", question, re.I)
    if m:
        params["search"] = m.group(1)
    async with httpx.AsyncClient(timeout=20) as client:
        data = await _get_json(client, f"{base}/api/v4/projects", _headers(token), params)
    slim = [
        {
            "id": p.get("id"),
            "name": p.get("name"),
            "path_with_namespace": p.get("path_with_namespace"),
            "description": (p.get("description") or "")[:200],
            "default_branch": p.get("default_branch"),
            "web_url": p.get("web_url"),
            "last_activity_at": p.get("last_activity_at"),
        }
        for p in data
    ]
    return json.dumps({"count": len(slim), "projects": slim}, indent=2), [
        {"title": "GitLab projects", "source": "gitlab.list_projects"}
    ]


async def _tool_project(base: str, token: str, question: str) -> tuple[str, list[dict[str, str]]]:
    project_id = _extract_project(question) or "1"
    path = _project_path(project_id)
    async with httpx.AsyncClient(timeout=20) as client:
        p = await _get_json(client, f"{base}/api/v4/projects/{path}", _headers(token))
    slim = {
        "id": p.get("id"),
        "name": p.get("name"),
        "path_with_namespace": p.get("path_with_namespace"),
        "description": p.get("description"),
        "default_branch": p.get("default_branch"),
        "web_url": p.get("web_url"),
        "visibility": p.get("visibility"),
        "open_issues_count": p.get("open_issues_count"),
        "topics": p.get("topics") or p.get("tag_list") or [],
        "last_activity_at": p.get("last_activity_at"),
    }
    return json.dumps(slim, indent=2), [
        {"title": f"GitLab project {slim.get('path_with_namespace')}", "source": f"gitlab.project.{p.get('id')}"}
    ]


async def _tool_mrs(base: str, token: str, question: str) -> tuple[str, list[dict[str, str]]]:
    project_id = _extract_project(question)
    state = "opened"
    ql = question.lower()
    if "merged" in ql:
        state = "merged"
    elif "closed" in ql:
        state = "closed"
    elif "all mr" in ql or "all merge" in ql:
        state = "all"
    async with httpx.AsyncClient(timeout=20) as client:
        if project_id:
            path = _project_path(project_id)
            url = f"{base}/api/v4/projects/{path}/merge_requests"
            params: dict[str, Any] = {"per_page": 20, "state": state}
        else:
            # fall back to listing projects then first project's MRs
            projects = await _get_json(
                client,
                f"{base}/api/v4/projects",
                _headers(token),
                {"per_page": 1, "membership": "true", "order_by": "last_activity_at"},
            )
            if not projects:
                return json.dumps({"count": 0, "merge_requests": [], "note": "No projects visible to token"}), [
                    {"title": "GitLab MRs", "source": "gitlab.list_mrs"}
                ]
            pid = projects[0]["id"]
            url = f"{base}/api/v4/projects/{pid}/merge_requests"
            params = {"per_page": 20, "state": state}
            project_id = projects[0].get("path_with_namespace") or str(pid)
        mrs = await _get_json(client, url, _headers(token), params)
    slim = [
        {
            "iid": m.get("iid"),
            "title": m.get("title"),
            "state": m.get("state"),
            "author": (m.get("author") or {}).get("username"),
            "source_branch": m.get("source_branch"),
            "target_branch": m.get("target_branch"),
            "web_url": m.get("web_url"),
        }
        for m in mrs
    ]
    return json.dumps({"project": project_id, "count": len(slim), "merge_requests": slim}, indent=2), [
        {"title": "GitLab merge requests", "source": "gitlab.list_mrs"}
    ]


async def _tool_issues(base: str, token: str, question: str) -> tuple[str, list[dict[str, str]]]:
    project_id = _extract_project(question)
    state = "opened"
    ql = question.lower()
    if "closed" in ql:
        state = "closed"
    elif "all issue" in ql:
        state = "all"
    params: dict[str, Any] = {"per_page": 20, "state": state}
    async with httpx.AsyncClient(timeout=20) as client:
        if project_id:
            path = _project_path(project_id)
            url = f"{base}/api/v4/projects/{path}/issues"
        else:
            url = f"{base}/api/v4/issues"
        issues = await _get_json(client, url, _headers(token), params)
    slim = [
        {
            "iid": i.get("iid"),
            "project_id": i.get("project_id"),
            "title": i.get("title"),
            "state": i.get("state"),
            "labels": i.get("labels") or [],
            "author": (i.get("author") or {}).get("username"),
            "web_url": i.get("web_url"),
        }
        for i in issues
    ]
    return json.dumps({"count": len(slim), "issues": slim}, indent=2), [
        {"title": "GitLab issues", "source": "gitlab.list_issues"}
    ]


async def _tool_search(base: str, token: str, question: str) -> tuple[str, list[dict[str, str]]]:
    ql = question.lower()
    scope = "projects"
    if "issue" in ql:
        scope = "issues"
    elif "merge" in ql or "mr" in ql:
        scope = "merge_requests"
    m = re.search(r"(?:search|find)\s+(?:for\s+)?[\"']?(.+?)[\"']?\s*$", question, re.I)
    query = (m.group(1).strip() if m else question).strip()
    for noise in ("search", "find", "gitlab", "projects", "repos", "repositories"):
        query = re.sub(rf"\b{noise}\b", " ", query, flags=re.I).strip()
    query = query or "demo"
    async with httpx.AsyncClient(timeout=20) as client:
        hits = await _get_json(
            client,
            f"{base}/api/v4/search",
            _headers(token),
            {"scope": scope, "search": query, "per_page": 20},
        )
    return json.dumps({"count": len(hits), "scope": scope, "query": query, "results": hits}, indent=2)[:12000], [
        {"title": "GitLab search", "source": f"gitlab.search.{scope}"}
    ]


async def handle_gitlab_ask(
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
                "GitLab is not configured for Ask Agent. "
                "Set GITLAB_URL and GITLAB_TOKEN (Personal Access Token with `read_api` or `api` scope). "
                "Optional self-hosted CE: `docker compose --profile gitlab up -d gitlab` → http://localhost:8929"
            ),
            "agent": GITLAB_AGENT,
            "sources": [],
            "usage": {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0, "latency_ms": latency},
            "mode": "demo-fallback",
            "provider": "none",
            "model": "n/a",
            "embedding_mode": None,
            "notice": "Missing GITLAB_URL / GITLAB_TOKEN.",
            "employee_code": None,
            "employee_resolved_from": None,
            "intent": "gitlab",
        }

    base, token = cfg
    expanded = _expand(question, history)
    intent = _intent(expanded)

    try:
        if intent == "merge_requests":
            context, sources = await _tool_mrs(base, token, expanded)
            tool_name = "list_gitlab_merge_requests"
        elif intent == "issues":
            context, sources = await _tool_issues(base, token, expanded)
            tool_name = "list_gitlab_issues"
        elif intent == "search":
            context, sources = await _tool_search(base, token, expanded)
            tool_name = "search_gitlab"
        elif intent == "project":
            context, sources = await _tool_project(base, token, expanded)
            tool_name = "get_gitlab_project"
        else:
            context, sources = await _tool_projects(base, token, expanded)
            tool_name = "list_gitlab_projects"
    except httpx.HTTPError as exc:
        latency = int((time.perf_counter() - started) * 1000)
        logger.warning("GitLab tool call failed: %s", exc)
        return {
            "answer": f"Could not reach GitLab at {base}: {exc}",
            "agent": GITLAB_AGENT,
            "sources": [],
            "usage": {"input_tokens": 0, "output_tokens": 0, "total_tokens": 0, "latency_ms": latency},
            "mode": "demo-fallback",
            "provider": "none",
            "model": "n/a",
            "embedding_mode": None,
            "notice": str(exc),
            "employee_code": None,
            "employee_resolved_from": None,
            "intent": f"gitlab.{intent}",
        }

    prompt = (
        f"User question: {question}\n\n"
        f"GitLab tool used: {tool_name}\n"
        f"Tool result (JSON):\n{context}\n\n"
        "Answer clearly for an engineer. Use the JSON facts; do not invent project ids, MRs, or issues."
    )
    result = await llm.complete(prompt, context)
    latency = int((time.perf_counter() - started) * 1000)
    in_tok = result.input_tokens or estimate_tokens(prompt)
    out_tok = result.output_tokens or estimate_tokens(result.text)

    try:
        await record_usage(
            pool,
            user_email=user_email,
            agent=GITLAB_AGENT,
            provider=result.provider,
            model=result.model,
            input_tokens=in_tok,
            output_tokens=out_tok,
            latency_ms=latency,
            status="success",
        )
    except Exception:  # noqa: BLE001
        logger.warning("Could not record gitlab-ask usage", exc_info=True)

    notices = [f"Used GitLab tool `{tool_name}` via REST (same data as GitLab MCP)."]
    if result.fallback_reason:
        notices.append(f"Live LLM unavailable ({result.fallback_reason}); answer may be less polished.")

    return {
        "answer": result.text if result.text.strip() else context,
        "agent": GITLAB_AGENT,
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
        "intent": f"gitlab.{intent}",
        "attachment": {"tool": tool_name, "gitlab_url": base},
    }
