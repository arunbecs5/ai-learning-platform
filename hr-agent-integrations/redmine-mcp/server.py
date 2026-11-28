import os, httpx
from mcp.server.fastmcp import FastMCP
mcp=FastMCP("redmine-mcp")
BASE=os.getenv("REDMINE_URL","").rstrip("/")
TOKEN=os.getenv("REDMINE_API_KEY","")
@mcp.tool()
async def list_redmine_projects():
    """List projects from the configured self-hosted service (read-only)."""
    if not BASE or not TOKEN:
        return "Integration is not configured. Set REDMINE_URL and REDMINE_API_KEY."
    headers={'X-Redmine-API-Key': TOKEN}
    async with httpx.AsyncClient(timeout=15) as client:
        r=await client.get(BASE+"/projects.json?limit=20",headers=headers)
        r.raise_for_status()
        data=r.json()
    return str(data)[:12000]
if __name__=="__main__":
    mcp.run(transport="streamable-http")
