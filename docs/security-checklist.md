# Before production
- Replace demo identity with OIDC/SSO and enforce role/tenant/employee scope in every tool.
- Do not trust employee IDs supplied in prompts or request bodies; derive them from verified identity claims.
- Store secrets in Secret Manager/Vault/Kubernetes Secrets with encryption at rest; rotate scoped GitLab/Redmine tokens.
- Add approval gates for writes, immutable audit trails, rate limits, quotas and abuse detection.
- Add TLS, ingress restrictions, NetworkPolicies and private database/vector endpoints.
- Use real embedding models, test retrieval quality, enforce metadata ACL filters before reranking.
- Add database backups, Qdrant snapshots, restore tests, observability and incident alerts.
- Pin images by digest, scan dependencies/images and run containers as non-root.
