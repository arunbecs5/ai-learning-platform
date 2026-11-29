# User guide

Short tour of the AI Agent Platform POC UI. Pair with the [demo video glimpses](demo-videos.md).

## Document attach & summarize

![Attach document](media/05-doc-attach.png)

**Ask Agent → Document (any PDF)** — attach PDF/TXT/DOCX/MD/CSV, then ask “Summarize this document” (or a specific question).

![Summarize result](media/06-doc-summarize-result.png)

Document Agent extracts text and answers via Ollama when available.  
**Video:** [doc-summarize-glimpse.mp4](videos/doc-summarize-glimpse.mp4)

---

## HRMS / Policy agents

![HRMS agent](media/07-hrms-agent.png)

**Ask Agent → HRMS / Policy agents** — headcount, leave, attendance, or policy questions against synthetic Postgres HRMS data. The verify panel shows live workforce totals from the API.

Quick prompts include leave for `EMP0002`, attendance for `EMP0003`, and late-arrival grace period (RAG policy).  
**Video:** [hrms-agent-glimpse.mp4](videos/hrms-agent-glimpse.mp4)

---

## MCP · GitLab

![GitLab Ask](media/08-mcp-gitlab-ask.png)

**Ask Agent → GitLab** — projects, MRs, issues, and search via the same tools as GitLab MCP (`list_gitlab_projects`, etc.). Host UI: http://localhost:8929  
**Video:** [mcp-gitlab-ask-glimpse.mp4](videos/mcp-gitlab-ask-glimpse.mp4)

---

## MCP · Redmine

![Redmine Ask](media/09-mcp-redmine-ask.png)

**Ask Agent → Redmine** — projects and issues via Redmine MCP tools. Host UI: http://localhost:3000  
**Video:** [mcp-redmine-ask-glimpse.mp4](videos/mcp-redmine-ask-glimpse.mp4)

---

## MCP Servers & Tools Registry

![MCP Servers](media/10-mcp-servers.png)

**Integrations → MCP Servers** — GitLab (:8021) and Redmine (:8022) adapters with health checks.

![Tools Registry](media/11-mcp-tools-registry.png)

**Integrations → Tools Registry** — flattened catalog of MCP tools agents can call.  
**Video:** [mcp-integrations-glimpse.mp4](videos/mcp-integrations-glimpse.mp4)

Tokens stay in `.env` (`GITLAB_TOKEN`, `REDMINE_API_KEY`) — the UI never echoes secrets.

---

## Dashboard & knowledge

![Dashboard](media/01-dashboard.png)

Home KPIs and quick links. **Knowledge Bases** supports ingestion, chunk/embedding/vector explorers, and the Retrieval Playground.

---

## Agents & observability

- **Agent Builder** — React Flow workflow graphs  
- **Agent Executions** — step timeline / traces  
- **LLM Usage** — tokens and estimated cost  
- **Config → LLM Providers** — Ollama / OpenAI status  

---

## Learning Center

Educational pages for LLMs, embeddings, vectors, RAG, agents, MCP, and the execution lifecycle.
