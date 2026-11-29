# Demo video glimpses

Short silent MP4s from live UI captures. Open the files locally (GitHub may not inline-play every binary).

## Featured flows

| Video | What it shows |
|-------|----------------|
| [doc-summarize-glimpse.mp4](videos/doc-summarize-glimpse.mp4) | **Attach a document** → ask “Summarize this document” → Document Agent answer (Ollama) |
| [hrms-agent-glimpse.mp4](videos/hrms-agent-glimpse.mp4) | **HRMS / Policy agents** — headcount question with live workforce verify panel |
| [mcp-integrations-glimpse.mp4](videos/mcp-integrations-glimpse.mp4) | **MCP tour** — GitLab ask → Redmine ask → MCP Servers → Tools Registry |
| [mcp-gitlab-ask-glimpse.mp4](videos/mcp-gitlab-ask-glimpse.mp4) | Ask Agent · GitLab listing projects via MCP tools |
| [mcp-redmine-ask-glimpse.mp4](videos/mcp-redmine-ask-glimpse.mp4) | Ask Agent · Redmine listing projects via MCP tools |
| [platform-glimpse.mp4](videos/platform-glimpse.mp4) | Dashboard → Ask → MCP Servers → Knowledge Bases |
| [ask-agent-gitlab-glimpse.mp4](videos/ask-agent-gitlab-glimpse.mp4) | Ask Agent GitLab mode (empty prompt state) |

## Screenshots

### Document attach & summarize

| Still | Screen |
|-------|--------|
| [05-doc-attach.png](media/05-doc-attach.png) | Document mode with `sample-hr-policy-snippet.txt` attached |
| [06-doc-summarize-result.png](media/06-doc-summarize-result.png) | Summarize result from Document Agent |

### HR agent

| Still | Screen |
|-------|--------|
| [07-hrms-agent.png](media/07-hrms-agent.png) | “How many employees…?” → HR Analytics Agent (200) + verify panel |

### MCP

| Still | Screen |
|-------|--------|
| [08-mcp-gitlab-ask.png](media/08-mcp-gitlab-ask.png) | GitLab Agent · `list_gitlab_projects` |
| [09-mcp-redmine-ask.png](media/09-mcp-redmine-ask.png) | Redmine Agent · `list_redmine_projects` |
| [10-mcp-servers.png](media/10-mcp-servers.png) | MCP Servers (GitLab + Redmine online) |
| [11-mcp-tools-registry.png](media/11-mcp-tools-registry.png) | Tools Registry (8 MCP tools) |

### Other

| Still | Screen |
|-------|--------|
| [01-dashboard.png](media/01-dashboard.png) | Dashboard |
| [02-ask-gitlab.png](media/02-ask-gitlab.png) | Ask Agent · GitLab (prompt) |
| [03-mcp-servers.png](media/03-mcp-servers.png) | MCP Servers (earlier capture) |
| [04-knowledge-bases.png](media/04-knowledge-bases.png) | Knowledge Bases |

Sample attachment used in the doc demo: [sample-hr-policy-snippet.txt](media/sample-hr-policy-snippet.txt).

## Narrated talking points

1. **Document** — attach TXT/PDF → “Summarize this document”.  
2. **HRMS** — headcount / leave / attendance; confirm against verify panel.  
3. **GitLab MCP** — list projects / MRs / issues.  
4. **Redmine MCP** — list projects / open issues.  
5. **MCP Servers + Tools Registry** — health + tool catalog.  
6. **Knowledge / Observability** — bases, executions, LLM usage.

## Regenerate

```bash
# Document summarize (doc01.png, doc02.png)
docker run --rm -v "${PWD}/docs/media:/media" -v "${PWD}/docs/videos:/videos" linuxserver/ffmpeg:latest \
  -y -framerate 1/3.5 -i /media/doc%02d.png \
  -vf "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2" \
  -c:v libx264 -r 30 -pix_fmt yuv420p /videos/doc-summarize-glimpse.mp4

# MCP tour (mcp01.png … mcp04.png)
docker run --rm -v "${PWD}/docs/media:/media" -v "${PWD}/docs/videos:/videos" linuxserver/ffmpeg:latest \
  -y -framerate 1/3.5 -i /media/mcp%02d.png \
  -vf "scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2" \
  -c:v libx264 -r 30 -pix_fmt yuv420p /videos/mcp-integrations-glimpse.mp4
```
