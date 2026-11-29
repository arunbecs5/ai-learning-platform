-- Knowledge platform + agent execution foundation (idempotent)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS knowledge_bases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  business_domain TEXT NOT NULL DEFAULT 'HR',
  chunking_strategy TEXT NOT NULL DEFAULT 'recursive',
  chunk_size INT NOT NULL DEFAULT 800,
  chunk_overlap INT NOT NULL DEFAULT 120,
  embedding_provider TEXT NOT NULL DEFAULT 'openai',
  embedding_model TEXT NOT NULL DEFAULT 'text-embedding-3-small',
  vector_dimensions INT NOT NULL DEFAULT 1536,
  similarity_metric TEXT NOT NULL DEFAULT 'cosine',
  qdrant_collection TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'ready',
  document_count INT NOT NULL DEFAULT 0,
  chunk_count INT NOT NULL DEFAULT 0,
  vector_count INT NOT NULL DEFAULT 0,
  last_indexed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  knowledge_base_id UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  content_type TEXT NOT NULL DEFAULT 'application/octet-stream',
  file_size BIGINT NOT NULL DEFAULT 0,
  checksum TEXT,
  storage_bucket TEXT,
  storage_key TEXT,
  status TEXT NOT NULL DEFAULT 'uploaded',
  error_message TEXT,
  extracted_text TEXT,
  chunk_count INT NOT NULL DEFAULT 0,
  embedding_count INT NOT NULL DEFAULT 0,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  indexed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_documents_kb ON documents(knowledge_base_id);
CREATE INDEX IF NOT EXISTS idx_documents_status ON documents(status);

CREATE TABLE IF NOT EXISTS ingestion_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  knowledge_base_id UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  current_stage TEXT,
  error_message TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_doc ON ingestion_jobs(document_id);

CREATE TABLE IF NOT EXISTS ingestion_stages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES ingestion_jobs(id) ON DELETE CASCADE,
  stage_key TEXT NOT NULL,
  stage_name TEXT NOT NULL,
  stage_order INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  input_count INT NOT NULL DEFAULT 0,
  output_count INT NOT NULL DEFAULT 0,
  error_message TEXT,
  logs JSONB NOT NULL DEFAULT '[]'::jsonb,
  input_preview JSONB,
  output_preview JSONB,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  duration_ms INT,
  UNIQUE(job_id, stage_key)
);

CREATE INDEX IF NOT EXISTS idx_ingestion_stages_job ON ingestion_stages(job_id);

CREATE TABLE IF NOT EXISTS document_chunks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  knowledge_base_id UUID NOT NULL REFERENCES knowledge_bases(id) ON DELETE CASCADE,
  chunk_index INT NOT NULL,
  content TEXT NOT NULL,
  char_count INT NOT NULL DEFAULT 0,
  token_estimate INT NOT NULL DEFAULT 0,
  page_number INT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  qdrant_point_id TEXT,
  embedding_model TEXT,
  embedding_mode TEXT,
  embedding_preview JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(document_id, chunk_index)
);

CREATE INDEX IF NOT EXISTS idx_chunks_kb ON document_chunks(knowledge_base_id);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON document_chunks(document_id);

CREATE TABLE IF NOT EXISTS agent_definitions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  agent_type TEXT NOT NULL DEFAULT 'rag',
  system_prompt TEXT NOT NULL DEFAULT '',
  llm_provider TEXT NOT NULL DEFAULT 'openai',
  model TEXT NOT NULL DEFAULT 'gpt-4.1-mini',
  temperature DOUBLE PRECISION NOT NULL DEFAULT 0.2,
  max_tokens INT NOT NULL DEFAULT 1024,
  knowledge_base_ids UUID[] NOT NULL DEFAULT '{}',
  tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  execution_count INT NOT NULL DEFAULT 0,
  success_count INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent_workflows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  definition JSONB NOT NULL DEFAULT '{"nodes":[],"edges":[]}'::jsonb,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS agent_executions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workflow_id UUID REFERENCES agent_workflows(id) ON DELETE SET NULL,
  agent_name TEXT,
  user_email TEXT,
  query TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'running',
  final_answer TEXT,
  mode TEXT,
  total_tokens INT NOT NULL DEFAULT 0,
  estimated_cost NUMERIC(12,6) NOT NULL DEFAULT 0,
  latency_ms INT NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_agent_executions_started ON agent_executions(started_at DESC);

CREATE TABLE IF NOT EXISTS agent_execution_steps (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  execution_id UUID NOT NULL REFERENCES agent_executions(id) ON DELETE CASCADE,
  step_order INT NOT NULL,
  step_type TEXT NOT NULL,
  step_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  input_json JSONB,
  output_json JSONB,
  model TEXT,
  tokens INT NOT NULL DEFAULT 0,
  latency_ms INT NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_execution_steps_exec ON agent_execution_steps(execution_id);

CREATE TABLE IF NOT EXISTS mcp_servers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  url TEXT NOT NULL,
  transport TEXT NOT NULL DEFAULT 'streamable-http',
  status TEXT NOT NULL DEFAULT 'unknown',
  last_health_at TIMESTAMPTZ,
  tools JSONB NOT NULL DEFAULT '[]'::jsonb,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS llm_providers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  provider_type TEXT NOT NULL DEFAULT 'openai',
  base_url TEXT,
  configured BOOLEAN NOT NULL DEFAULT FALSE,
  default_chat_model TEXT,
  default_embedding_model TEXT,
  status TEXT NOT NULL DEFAULT 'unknown',
  last_checked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS model_pricing (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  input_cost_per_1m NUMERIC(12,6) NOT NULL DEFAULT 0,
  output_cost_per_1m NUMERIC(12,6) NOT NULL DEFAULT 0,
  embedding_cost_per_1m NUMERIC(12,6) NOT NULL DEFAULT 0,
  UNIQUE(provider, model)
);

CREATE TABLE IF NOT EXISTS evaluation_datasets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS evaluation_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id UUID NOT NULL REFERENCES evaluation_datasets(id) ON DELETE CASCADE,
  question TEXT NOT NULL,
  expected_answer TEXT,
  expected_agent TEXT,
  expected_source TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS evaluation_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  dataset_id UUID NOT NULL REFERENCES evaluation_datasets(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending',
  summary JSONB NOT NULL DEFAULT '{}'::jsonb,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  completed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS evaluation_results (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id UUID NOT NULL REFERENCES evaluation_runs(id) ON DELETE CASCADE,
  case_id UUID NOT NULL REFERENCES evaluation_cases(id) ON DELETE CASCADE,
  actual_answer TEXT,
  actual_agent TEXT,
  retrieved_sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  scores JSONB NOT NULL DEFAULT '{}'::jsonb,
  latency_ms INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending'
);

INSERT INTO knowledge_bases (name, description, business_domain, chunking_strategy, chunk_size, chunk_overlap,
  embedding_provider, embedding_model, vector_dimensions, qdrant_collection, status)
SELECT 'HR Policies', 'Seeded HR attendance and leave policies for the demo domain', 'HR',
  'recursive', 800, 120, 'openai', 'text-embedding-3-small', 384, 'kb_hr_policies', 'ready'
WHERE NOT EXISTS (SELECT 1 FROM knowledge_bases WHERE name = 'HR Policies');

INSERT INTO llm_providers (name, provider_type, base_url, configured, default_chat_model, default_embedding_model, status)
SELECT 'OpenAI', 'openai', 'https://api.openai.com/v1', FALSE, 'gpt-4.1-mini', 'text-embedding-3-small', 'unknown'
WHERE NOT EXISTS (SELECT 1 FROM llm_providers WHERE name = 'OpenAI');

INSERT INTO model_pricing (provider, model, input_cost_per_1m, output_cost_per_1m, embedding_cost_per_1m)
VALUES
  ('openai', 'gpt-4.1-mini', 0.40, 1.60, 0),
  ('openai', 'text-embedding-3-small', 0, 0, 0.02)
ON CONFLICT (provider, model) DO NOTHING;

INSERT INTO mcp_servers (name, url, transport, status, tools)
SELECT 'GitLab MCP', 'http://gitlab-mcp:8021/mcp', 'streamable-http', 'unknown',
  '[{"name":"list_gitlab_projects","description":"List GitLab projects/repos"},{"name":"get_gitlab_project","description":"Get one GitLab project"},{"name":"list_gitlab_merge_requests","description":"List merge requests for a project"},{"name":"list_gitlab_issues","description":"List GitLab issues"},{"name":"search_gitlab","description":"Search GitLab projects/issues/MRs"}]'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM mcp_servers WHERE name = 'GitLab MCP');

INSERT INTO mcp_servers (name, url, transport, status, tools)
SELECT 'Redmine MCP', 'http://redmine-mcp:8022/mcp', 'streamable-http', 'unknown',
  '[{"name":"list_redmine_projects","description":"List Redmine projects"},{"name":"list_redmine_issues","description":"List Redmine issues"},{"name":"get_redmine_issue","description":"Get one Redmine issue by id"}]'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM mcp_servers WHERE name = 'Redmine MCP');

INSERT INTO evaluation_datasets (name, description)
SELECT 'HR Demo Eval Set', 'Starter questions for attendance, leave and policy agents'
WHERE NOT EXISTS (SELECT 1 FROM evaluation_datasets WHERE name = 'HR Demo Eval Set');

INSERT INTO evaluation_cases (dataset_id, question, expected_answer, expected_agent, expected_source)
SELECT d.id, c.question, c.expected_answer, c.expected_agent, c.expected_source
FROM evaluation_datasets d
CROSS JOIN (VALUES
  ('What is the casual leave balance?', 'remaining casual leave days', 'Leave Agent', NULL),
  ('What is the late arrival grace period?', '10-minute grace period', 'HR Policy Agent', 'Attendance Policy'),
  ('Show my attendance summary.', 'attendance breakdown', 'Attendance Agent', NULL),
  ('What is the leave application process?', 'submit in advance and manager approval', 'HR Policy Agent', 'Leave Policy')
) AS c(question, expected_answer, expected_agent, expected_source)
WHERE d.name = 'HR Demo Eval Set'
  AND NOT EXISTS (SELECT 1 FROM evaluation_cases ec WHERE ec.dataset_id = d.id AND ec.question = c.question);

INSERT INTO agent_workflows (name, description, definition)
SELECT 'HR Supervisor Workflow', 'Default supervisor routing for attendance, leave and policy questions',
  '{"nodes":[{"id":"input","type":"user_input","label":"User Query"},{"id":"supervisor","type":"supervisor","label":"Supervisor"},{"id":"attendance","type":"agent","label":"Attendance Agent"},{"id":"leave","type":"agent","label":"Leave Agent"},{"id":"policy","type":"agent","label":"HR Policy Agent"},{"id":"response","type":"response","label":"Final Answer"}],"edges":[{"source":"input","target":"supervisor"},{"source":"supervisor","target":"attendance","label":"attendance"},{"source":"supervisor","target":"leave","label":"leave"},{"source":"supervisor","target":"policy","label":"policy"},{"source":"attendance","target":"response"},{"source":"leave","target":"response"},{"source":"policy","target":"response"}]}'::jsonb
WHERE NOT EXISTS (SELECT 1 FROM agent_workflows WHERE name = 'HR Supervisor Workflow');
