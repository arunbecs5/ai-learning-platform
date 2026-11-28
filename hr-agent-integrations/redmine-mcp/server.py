"""Redmine MCP server — sample read-only tools over the Redmine REST API.

Env:
  REDMINE_URL      e.g. http://redmine:3000 (from Docker) or http://localhost:3000
  REDMINE_API_KEY  from Redmine → My account → API access key
"""
import json
import os
from typing import Dict

import httpx
from mcp.server.fastmcp import FastMCP

mcp = FastMCP("redmine-mcp")
BASE = os.getenv("REDMINE_URL", "").rstrip("/")
TOKEN = os.getenv("REDMINE_API_KEY", "")


def _headers():
    return {"X-Redmine-API-Key": TOKEN, "Content-Type": "application/json"}


def _not_configured():
    return "Integration is not configured. Set REDMINE_URL and REDMINE_API_KEY."


@mcp.tool()
async def list_redmine_projects() -> str:
    """List Redmine projects (read-only, up to 20)."""
    if not BASE or not TOKEN:
        return _not_configured()
    async with httpx.AsyncClient(timeout=15) as client:
        r = await client.get(f"{BASE}/projects.json?limit=20", headers=_headers())
        r.raise_for_status()
        projects = r.json().get("projects", [])
    slim = [
        {
            "id": p.get("id"),
            "identifier": p.get("identifier"),
            "name": p.get("name"),
            "status": p.get("status"),
            "description": (p.get("description") or "")[:200],
        }
        for p in projects
    ]
    return json.dumps({"count": len(slim), "projects": slim}, indent=2)[:12000]


@mcp.tool()
async def list_redmine_issues(project_id: str = "", status_id: str = "open", limit: int = 10) -> str:
    """List Redmine issues. Optional project_id (numeric id or identifier). status_id: open|closed|*|numeric."""
    if not BASE or not TOKEN:
        return _not_configured()
    params = {"limit": min(max(limit, 1), 50), "status_id": status_id or "open"}  # type: Dict
    if project_id:
        params["project_id"] = project_id
    async with httpx.AsyncClient(timeout=15) as client:
        r = await client.get(f"{BASE}/issues.json", headers=_headers(), params=params)
        r.raise_for_status()
        issues = r.json().get("issues", [])
    slim = [
        {
            "id": i.get("id"),
            "subject": i.get("subject"),
            "project": (i.get("project") or {}).get("name"),
            "tracker": (i.get("tracker") or {}).get("name"),
            "status": (i.get("status") or {}).get("name"),
            "priority": (i.get("priority") or {}).get("name"),
            "assigned_to": (i.get("assigned_to") or {}).get("name"),
            "updated_on": i.get("updated_on"),
        }
        for i in issues
    ]
    return json.dumps({"count": len(slim), "issues": slim}, indent=2)[:12000]


@mcp.tool()
async def get_redmine_issue(issue_id: int) -> str:
    """Fetch one Redmine issue by id, including journals (comments/history)."""
    if not BASE or not TOKEN:
        return _not_configured()
    async with httpx.AsyncClient(timeout=15) as client:
        r = await client.get(
            f"{BASE}/issues/{issue_id}.json",
            headers=_headers(),
            params={"include": "journals,attachments"},
        )
        r.raise_for_status()
        issue = r.json().get("issue", {})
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
    return json.dumps(slim, indent=2)[:12000]


if __name__ == "__main__":
    # streamable-http is what the platform registers as transport for Redmine MCP
    mcp.run(transport="streamable-http")
