# Architecture

- PostgreSQL is the system of record for HRMS entities, agent configuration, audit events and token usage.
- Qdrant stores document chunk vectors and filterable payload metadata. Original documents belong in object storage.
- The API exposes constrained HRMS tools and RAG retrieval. Never expose arbitrary SQL execution to the model.
- The runtime delegates to the API. A production LangGraph supervisor can route to Attendance, Leave, HR Policy, Project and HR Analytics agents.
- MCP integrations are separate processes. Start them only when self-hosted GitLab/Redmine endpoints and scoped tokens are configured.
- LLM provider abstraction should normalize provider response usage fields. Record provider-reported input/output tokens; keep estimates explicitly labeled as estimates.
