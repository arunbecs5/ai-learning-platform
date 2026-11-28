# HR Agent Platform — Greenfield POC

Standalone synthetic HRMS + AI agent management platform. No existing HRMS or PeoplePulse repository is required.

## What you can explore

- **Knowledge Management** — create knowledge bases, upload documents (PDF/DOCX/TXT/MD/CSV), watch a 12-stage ingestion pipeline, inspect chunks/embeddings/Qdrant points, and run the Retrieval Playground (retrieval-only or full RAG).
- **Agent Management** — LangGraph supervisor routing (Attendance / Leave / Policy), React Flow workflow builder, execution history with step traces, and heuristic evaluation runs.
- **Integrations** — MCP server registry (GitLab/Redmine adapters under the `integrations` profile), tools registry, connection status.
- **AI Observability** — dashboard KPIs, token/cost analytics, execution traces, model performance.
- **Platform Configuration** — LLM provider status/test (never returns API keys).
- **Learning Center** — educational pages for LLM, embeddings, vectors, RAG, agents, MCP, and execution lifecycle.

**LLM providers:** set `LLM_PROVIDER` to `ollama` (local, no API credits), `openai`, or `auto` (OpenAI → Ollama → demo-fallback). Ollama runs as a Compose service; pull models once with `docker compose --profile ollama-pull run --rm ollama-pull`. Defaults: chat `llama3.2`, embeddings `nomic-embed-text` (768-d). If no live provider works, the platform continues in clearly labeled **demo-fallback** mode. Demo vectors are never presented as live-model embeddings. Reindex a knowledge base after switching embedding providers/dimensions.

## Included services

- React + TypeScript + Vite UI (Tailwind, React Router, TanStack Query, Zustand, Recharts, React Flow)
- FastAPI + asyncpg backend with modular routers/services
- PostgreSQL 16 (HRMS seed + knowledge/agent platform tables via SQL migrations)
- Qdrant vector store
- Redis, MinIO (document object storage; local filesystem fallback if MinIO is down)
- LangGraph supervisor in the API (`POST /api/agents/execute`)
- Optional GitLab / Redmine MCP adapters

## Start locally

1. `cp .env.example .env`
2. Prefer local models: leave `LLM_PROVIDER=ollama` (or set `OPENAI_API_KEY` and `LLM_PROVIDER=openai` / `auto`).
3. `docker compose up --build`
4. Pull Ollama models (first time, ~a few GB): `docker compose --profile ollama-pull run --rm ollama-pull`
5. UI: http://localhost:5173 — API docs: http://localhost:8000/docs — Providers: **Config → LLM Providers**

Optional MCP adapters: `docker compose --profile integrations up --build`.

## Suggested demo path

1. Open **Knowledge Bases** → open **HR Policies** (seeded with 3 policy docs).
2. Open a document’s ingestion job and inspect pipeline stages.
3. Use **Chunk Explorer**, **Embedding Explorer**, and **Vector Explorer**.
4. Run **Retrieval Playground** with “What is the late arrival grace period?”.
5. Open **Agent Builder** / **Ask Agent** on the Dashboard and run an attendance or policy question.
6. Inspect **Agent Executions** step timeline and **LLM Usage**.
7. Browse the **Learning Center** for how each piece fits together.

## Kubernetes

`kubectl apply -f deployment/k8s/namespace.yaml` then apply the remaining manifests. Starter only — not a hardened production deployment.

## Important notes

- Synthetic demo data only.
- Attendance/leave answers use parameterized PostgreSQL queries; policy answers use retrieval over Qdrant (or lexical fallback).
- Configure model pricing env vars before treating cost figures as billable.
- Replace demo identity with OIDC/SSO, add tenant isolation, TLS, secret management, rate limits, backups, and approval gates before production.
- MCP adapters are narrow/read-oriented and need self-hosted URLs + scoped tokens.
