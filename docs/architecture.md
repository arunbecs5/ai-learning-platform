# Architecture

## Overview

```text
┌─────────────┐     ┌──────────────────┐     ┌────────────┐
│  React UI   │────▶│  FastAPI (API)   │────▶│ PostgreSQL │
│  :5173      │     │  :8000           │     │  HRMS+meta │
└─────────────┘     │  LangGraph       │     └────────────┘
                    │  RAG / tools     │────────▶ Qdrant
                    └────────┬─────────┘         Redis / MinIO / Ollama
                             │
              ┌──────────────┴──────────────┐
              ▼                             ▼
     GitLab MCP :8021              Redmine MCP :8022
              │                             │
              ▼                             ▼
        GitLab CE :8929               Redmine :3000
```

- **PostgreSQL** is the system of record for HRMS entities, agent configuration, audit events, and token usage.
- **Qdrant** stores document chunk vectors and filterable payload. Original files live in **MinIO** (filesystem fallback if MinIO is down).
- The API exposes constrained HRMS tools and RAG retrieval — never arbitrary SQL to the model.
- **LangGraph** supervisor routes Ask / execute traffic (Attendance, Leave, Policy, plus Redmine/GitLab ask paths when configured).
- **MCP** adapters are separate Compose services (`integrations` profile). Start them only with self-hosted URLs and scoped tokens.
- **LLM** abstraction normalizes provider usage fields. Provider-reported tokens are recorded; estimates are labeled as estimates.

## Ask Agent modes

| Mode | Path | Data plane |
|------|------|------------|
| Document | RAG services + Qdrant | Knowledge bases |
| HRMS | LangGraph + SQL tools | PostgreSQL seed HRMS |
| Redmine | `redmine_ask` → MCP | Redmine REST API |
| GitLab | `gitlab_ask` → MCP | GitLab REST API |

## Compose profiles

| Profile | Adds |
|---------|------|
| *(default)* | postgres, qdrant, redis, ollama, minio, api, ui, … |
| `ollama-pull` | One-shot model pull (`llama3.2`, `nomic-embed-text`) |
| `gitlab` | GitLab CE (:8929) |
| `redmine` | Redmine + DB (:3000) |
| `integrations` | GitLab + Redmine hosts and both MCP adapters |

## Related docs

- [user-guide.md](user-guide.md) — UI tour with screenshots  
- [demo-videos.md](demo-videos.md) — short MP4 glimpses  
- [security-checklist.md](security-checklist.md) — hardening before production  
