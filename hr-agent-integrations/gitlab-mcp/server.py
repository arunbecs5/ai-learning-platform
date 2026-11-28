import os, httpx
from mcp.server.fastmcp import FastMCP
mcp=FastMCP("gitlab-mcp")
BASE=os.getenv("GITLAB_URL","").rstrip("/")
TOKEN=os.getenv("GITLAB_TOKEN","")
@mcp.tool()
async def list_gitlab_projects():
    """List projects from the configured self-hosted service (read-only)."""
    if not BASE or not TOKEN:
        return "Integration is not configured. Set GITLAB_URL and GITLAB_TOKEN."
    headers={'PRIVATE-TOKEN': TOKEN}
    async with httpx.AsyncClient(timeout=15) as client:
        r=await client.get(BASE+"/api/v4/projects?membership=true&per_page=20",headers=headers)
        r.raise_for_status()
        data=r.json()
    return str(data)[:12000]
if __name__=="__main__":
    mcp.run(transport="streamable-http")
