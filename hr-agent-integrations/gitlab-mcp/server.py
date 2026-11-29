"""GitLab MCP server — sample read-only tools over the GitLab REST API.

Env:
  GITLAB_URL    e.g. http://gitlab (from Docker) or http://localhost:8929
  GITLAB_TOKEN  personal access token (api / read_api scope)
"""
import json
import os
from urllib.parse import quote

import httpx
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("gitlab-mcp")
BASE = os.getenv("GITLAB_URL", "").rstrip("/")
TOKEN = os.getenv("GITLAB_TOKEN", "")


def _headers():
    return {"PRIVATE-TOKEN": TOKEN, "Content-Type": "application/json"}


def _not_configured():
    return "Integration is not configured. Set GITLAB_URL and GITLAB_TOKEN."


def _project_path(project_id: str) -> str:
    """Accept numeric id or URL-encoded path like group%2Frepo / group/repo."""
    pid = (project_id or "").strip()
    if not pid:
        return ""
    if pid.isdigit():
        return pid
    return quote(pid, safe="")


@mcp.tool()
async def list_gitlab_projects(search: str = "", membership: bool = True) -> str:
    """List GitLab projects/repos visible to the token (up to 20). Optional search filter."""
    if not BASE or not TOKEN:
        return _not_configured()
    params = {"per_page": 20, "order_by": "last_activity_at", "simple": "true"}
    if membership:
        params["membership"] = "true"
    if search:
        params["search"] = search
    async with httpx.AsyncClient(timeout=20) as client:
        r = await client.get(f"{BASE}/api/v4/projects", headers=_headers(), params=params)
        r.raise_for_status()
        projects = r.json()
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
        for p in projects
    ]
    return json.dumps({"count": len(slim), "projects": slim}, indent=2)[:12000]


@mcp.tool()
async def get_gitlab_project(project_id: str) -> str:
    """Get one GitLab project by numeric id or path (e.g. root/hr-agent-demo)."""
    if not BASE or not TOKEN:
        return _not_configured()
    path = _project_path(project_id)
    if not path:
        return "project_id is required (numeric id or namespace/project path)."
    async with httpx.AsyncClient(timeout=20) as client:
        r = await client.get(f"{BASE}/api/v4/projects/{path}", headers=_headers())
        r.raise_for_status()
        p = r.json()
    slim = {
        "id": p.get("id"),
        "name": p.get("name"),
        "path_with_namespace": p.get("path_with_namespace"),
        "description": p.get("description"),
        "default_branch": p.get("default_branch"),
        "web_url": p.get("web_url"),
        "visibility": p.get("visibility"),
        "star_count": p.get("star_count"),
        "forks_count": p.get("forks_count"),
        "open_issues_count": p.get("open_issues_count"),
        "topics": p.get("topics") or p.get("tag_list") or [],
        "created_at": p.get("created_at"),
        "last_activity_at": p.get("last_activity_at"),
    }
    return json.dumps(slim, indent=2)[:12000]


@mcp.tool()
async def list_gitlab_merge_requests(project_id: str, state: str = "opened") -> str:
    """List merge requests for a project. state: opened|closed|merged|all."""
    if not BASE or not TOKEN:
        return _not_configured()
    path = _project_path(project_id)
    if not path:
        return "project_id is required."
    params = {"per_page": 20, "state": state or "opened"}
    async with httpx.AsyncClient(timeout=20) as client:
        r = await client.get(
            f"{BASE}/api/v4/projects/{path}/merge_requests",
            headers=_headers(),
            params=params,
        )
        r.raise_for_status()
        mrs = r.json()
    slim = [
        {
            "iid": m.get("iid"),
            "title": m.get("title"),
            "state": m.get("state"),
            "author": (m.get("author") or {}).get("username"),
            "source_branch": m.get("source_branch"),
            "target_branch": m.get("target_branch"),
            "web_url": m.get("web_url"),
            "updated_at": m.get("updated_at"),
        }
        for m in mrs
    ]
    return json.dumps({"count": len(slim), "merge_requests": slim}, indent=2)[:12000]


@mcp.tool()
async def list_gitlab_issues(project_id: str = "", state: str = "opened") -> str:
    """List GitLab issues. Optional project_id; state: opened|closed|all."""
    if not BASE or not TOKEN:
        return _not_configured()
    params = {"per_page": 20, "state": state or "opened"}
    async with httpx.AsyncClient(timeout=20) as client:
        if project_id:
            path = _project_path(project_id)
            url = f"{BASE}/api/v4/projects/{path}/issues"
        else:
            url = f"{BASE}/api/v4/issues"
        r = await client.get(url, headers=_headers(), params=params)
        r.raise_for_status()
        issues = r.json()
    slim = [
        {
            "iid": i.get("iid"),
            "project_id": i.get("project_id"),
            "title": i.get("title"),
            "state": i.get("state"),
            "labels": i.get("labels") or [],
            "author": (i.get("author") or {}).get("username"),
            "assignees": [a.get("username") for a in (i.get("assignees") or [])],
            "web_url": i.get("web_url"),
            "updated_at": i.get("updated_at"),
        }
        for i in issues
    ]
    return json.dumps({"count": len(slim), "issues": slim}, indent=2)[:12000]


@mcp.tool()
async def search_gitlab(query: str, scope: str = "projects") -> str:
    """Search GitLab. scope: projects|issues|merge_requests|blobs|users."""
    if not BASE or not TOKEN:
        return _not_configured()
    q = (query or "").strip()
    if not q:
        return "query is required."
    params = {"scope": scope or "projects", "search": q, "per_page": 20}
    async with httpx.AsyncClient(timeout=20) as client:
        r = await client.get(f"{BASE}/api/v4/search", headers=_headers(), params=params)
        r.raise_for_status()
        hits = r.json()
    return json.dumps({"count": len(hits), "scope": scope, "results": hits}, indent=2)[:12000]


if __name__ == "__main__":
    mcp.run(transport="streamable-http")
