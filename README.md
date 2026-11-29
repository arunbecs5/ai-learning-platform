# AI Agent Platform POC

Standalone synthetic HRMS + AI agent management platform. Explore knowledge ingestion, RAG, LangGraph agents, observability, and optional self-hosted **GitLab** / **Redmine** MCP integrations — no existing HRMS required.

![Dashboard](docs/media/01-dashboard.png)

> **Video glimpses**  
> • [Document attach & summarize](docs/videos/doc-summarize-glimpse.mp4)  
> • [HRMS / Policy agent](docs/videos/hrms-agent-glimpse.mp4)  
> • [MCP tour (GitLab · Redmine · registry)](docs/videos/mcp-integrations-glimpse.mp4)  
> • [MCP · GitLab ask](docs/videos/mcp-gitlab-ask-glimpse.mp4) · [MCP · Redmine ask](docs/videos/mcp-redmine-ask-glimpse.mp4)  
> Full notes: [docs/demo-videos.md](docs/demo-videos.md) · [docs/user-guide.md](docs/user-guide.md)

## What you can explore

| Area | What it shows |
|------|----------------|
| **Ask Agent** | Chat modes: Document (RAG), HRMS (attendance/leave/policy), Redmine, GitLab |
| **Knowledge Management** | Knowledge bases, 12-stage ingestion, chunks/embeddings/Qdrant, Retrieval Playground |
| **Agent Management** | LangGraph supervisor, React Flow builder, execution traces, heuristic eval |
| **Integrations** | MCP registry (GitLab :8021 / Redmine :8022), tools, connection status |
| **AI Observability** | Dashboard KPIs, token/cost analytics, model performance |
| **Learning Center** | LLM, embeddings, vectors, RAG, agents, MCP, execution lifecycle |

**LLM providers:** `LLM_PROVIDER=ollama` (local, no API credits), `openai`, or `auto` (OpenAI → Ollama → demo-fallback). Pull models once with `docker compose --profile ollama-pull run --rm ollama-pull`. Defaults: chat `llama3.2`, embeddings `nomic-embed-text` (768-d).

## Quick start

```bash
cp .env.example .env
docker compose up --build
docker compose --profile ollama-pull run --rm ollama-pull   # first time
```

| Service | URL |
|---------|-----|
| UI | http://localhost:5173 |
| API docs | http://localhost:8000/docs |
| Qdrant | http://localhost:6333 |
| MinIO console | http://localhost:9001 |

### Optional integrations (GitLab + Redmine MCP)

```bash
# Fill GITLAB_TOKEN / REDMINE_API_KEY in .env first (see below)
docker compose --profile integrations up --build
# Or start hosts alone:
docker compose --profile gitlab up -d
docker compose --profile redmine up -d
```

| Integration | UI / host | MCP |
|-------------|-----------|-----|
| GitLab CE | http://localhost:8929 (`root` + `initial_root_password`) | http://localhost:8021/mcp |
| Redmine | http://localhost:3000 (`admin` / `admin`) | http://localhost:8022/mcp |

**GitLab token:** User Settings → Access Tokens → `read_api` (or `api`) → set `GITLAB_TOKEN` in `.env`.  
**Redmine key:** My account → API access key → set `REDMINE_API_KEY` in `.env`.

## Suggested demo path

1. **Ask Agent → Document** — attach a TXT/PDF → “Summarize this document” ([glimpse](docs/videos/doc-summarize-glimpse.mp4)).
2. **Ask Agent → HRMS** — “How many employees are in our company?” ([glimpse](docs/videos/hrms-agent-glimpse.mp4)).
3. **Ask Agent → GitLab / Redmine** — list projects via MCP ([GitLab](docs/videos/mcp-gitlab-ask-glimpse.mp4) · [Redmine](docs/videos/mcp-redmine-ask-glimpse.mp4)).
4. **Integrations → MCP Servers / Tools Registry** ([tour](docs/videos/mcp-integrations-glimpse.mp4)).
5. **Knowledge Bases** → Retrieval Playground — e.g. late arrival grace period.
6. **Agent Executions** / **LLM Usage** — traces and token analytics.

## Included stack

- React + TypeScript + Vite UI (Tailwind, React Router, TanStack Query, Zustand, Recharts, React Flow)
- FastAPI + asyncpg API with modular routers/services
- PostgreSQL 16, Qdrant, Redis, MinIO, Ollama
- LangGraph supervisor (`POST /api/agents/execute`)
- Optional GitLab CE + Redmine + streamable-HTTP MCP adapters

## Docs

| Doc | Contents |
|-----|----------|
| [docs/user-guide.md](docs/user-guide.md) | Feature walkthrough with screenshots |
| [docs/demo-videos.md](docs/demo-videos.md) | Short MP4 glimpses and what each shows |
| [docs/architecture.md](docs/architecture.md) | High-level architecture |
| [docs/security-checklist.md](docs/security-checklist.md) | Pre-production hardening checklist |

## Kubernetes

`kubectl apply -f deployment/k8s/namespace.yaml` then apply the remaining manifests. Starter only — not a hardened production deployment.

## Important notes

- Synthetic demo data only.
- Attendance/leave answers use parameterized PostgreSQL queries; policy answers use Qdrant retrieval (or lexical fallback).
- MCP adapters are narrow/read-oriented and need self-hosted URLs + scoped tokens.
- Replace demo identity with OIDC/SSO, add tenant isolation, TLS, secret management, rate limits, backups, and approval gates before production.
