export interface Health {
  status: string;
  database?: boolean;
  qdrant?: boolean;
  embedding_mode?: string;
  chat_mode?: string;
  collection?: string;
  embedding_dimensions?: number;
  notes?: string[];
  [key: string]: unknown;
}

export interface DemoSummary {
  employees: number;
  attendance_records: number;
  late_this_month: number;
  absent_this_month: number;
  tokens: number;
  estimated_cost: number;
}

export interface DashboardKpis {
  knowledge_bases: number;
  documents: number;
  indexed_documents: number;
  vector_records: number;
  agents: number;
  active_agents: number;
  total_executions: number;
  successful_executions: number;
  failed_executions: number;
  tokens_consumed: number;
  estimated_cost: number;
  employees: number;
  attendance_records: number;
}

export interface DashboardCharts {
  executions_over_time: Array<{ date: string; count: number }>;
  tokens_over_time: Array<{ date: string; tokens: number }>;
  model_usage: Array<{ model: string; provider?: string; tokens: number; requests: number }>;
  success_failure: { success: number; failure: number };
  latency: { avg_ms: number | null; p50_ms: number | null; p95_ms: number | null };
}

export interface ActivityItem {
  id?: string | number;
  timestamp?: string;
  created_at?: string;
  agent_name?: string;
  agent?: string;
  provider?: string;
  model?: string;
  mode?: string;
  status?: string;
  total_tokens?: number;
  latency_ms?: number;
  user_email?: string;
  summary?: string;
  input_tokens?: number;
  output_tokens?: number;
  estimated_cost?: number;
}

export interface DashboardProvider {
  openai_configured: boolean;
  embedding_mode: string;
  chat_mode: string;
  embedding_dimensions: number;
  collection: string;
  chat_model?: string | null;
  embedding_model?: string | null;
  qdrant_connected?: boolean;
  openai_last_error?: string | null;
  notes?: string[];
  collections?: Array<{
    name: string;
    embedding_mode: string;
    exists: boolean;
    dimensions: number;
    points: number;
  }>;
}

/** Shape of GET /api/dashboard */
export interface DashboardStats {
  kpis: DashboardKpis;
  charts: DashboardCharts;
  recent: {
    executions: ActivityItem[];
    documents: unknown[];
    ingestion_failures: unknown[];
    mcp_calls: unknown[];
  };
  provider: DashboardProvider;
}

export interface ChatRequest {
  question: string;
  employee_code?: string;
  user_email?: string;
}

export interface ChatSource {
  title: string;
  source: string;
}

export interface ChatUsage {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  latency_ms: number;
}

export interface ChatResponse {
  answer: string;
  agent: string;
  sources: ChatSource[];
  usage: ChatUsage;
  mode: string;
  provider?: string;
  model?: string;
  embedding_mode?: string;
  notice?: string;
  employee_code?: string;
  employee_resolved_from?: string;
  intent?: string;
  attachment?: {
    filename?: string;
    extension?: string;
    chars?: number;
    pages?: number;
    parser?: string;
    truncated?: boolean;
  } | null;
}

export interface Agent {
  id: number | string;
  name: string;
  description?: string | null;
  enabled: boolean;
}

export interface UsageRow {
  agent_name: string;
  provider: string;
  model: string;
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
  cost: number | string | null;
  requests: number;
}


/* ------------------------------------------------------------------ */
/* Knowledge / agents / integrations (normalized client-side models)   */
/* ------------------------------------------------------------------ */

export type Id = string | number;

export interface KnowledgeBase {
  id: Id;
  name: string;
  description?: string;
  chunk_strategy?: string;
  chunk_size?: number;
  chunk_overlap?: number;
  embedding_model?: string;
  embedding_mode?: string;
  embedding_dimensions?: number;
  collection?: string;
  document_count?: number;
  chunk_count?: number;
  vector_count?: number;
  status?: string;
  created_at?: string;
  updated_at?: string;
}

export interface KnowledgeBaseInput {
  name: string;
  description?: string;
  chunk_strategy?: string;
  chunk_size?: number;
  chunk_overlap?: number;
  embedding_model?: string;
}

export interface StageInfo {
  name: string;
  status: string;
  started_at?: string;
  finished_at?: string;
  duration_ms?: number;
  message?: string;
  error?: string;
  details?: unknown;
}

export interface IngestionJob {
  id: Id;
  document_id?: Id;
  knowledge_base_id?: Id;
  document_name?: string;
  status: string;
  current_stage?: string;
  stages: StageInfo[];
  error?: string;
  attempts?: number;
  created_at?: string;
  updated_at?: string;
  raw: unknown;
}

export interface KnowledgeDocument {
  id: Id;
  knowledge_base_id?: Id;
  knowledge_base_name?: string;
  filename: string;
  content_type?: string;
  size_bytes?: number;
  status?: string;
  chunk_count?: number;
  error?: string;
  job_id?: Id;
  latest_job?: IngestionJob;
  created_at?: string;
  updated_at?: string;
}

export interface DocChunk {
  id: Id;
  document_id?: Id;
  knowledge_base_id?: Id;
  index: number;
  content: string;
  char_count: number;
  token_count?: number;
  /** Overlap with the previous chunk, in characters, as reported by the API. */
  overlap_chars?: number;
  start_char?: number;
  end_char?: number;
  metadata?: unknown;
}

export interface EmbeddingResult {
  dimensions?: number;
  mode?: string;
  provider?: string;
  model?: string;
  latency_ms?: number;
  preview: number[];
  fallback_reason?: string;
  raw: unknown;
}

export interface EmbeddingCompare {
  similarity?: number;
  dimensions?: number;
  mode?: string;
  provider?: string;
  model?: string;
  latency_ms?: number;
  a_preview: number[];
  b_preview: number[];
  fallback_reason?: string;
  raw: unknown;
}

export interface VectorCollection {
  name: string;
  points?: number;
  dimensions?: number;
  distance?: string;
  embedding_mode?: string;
  exists?: boolean;
  status?: string;
}

export interface VectorPoint {
  id: Id;
  payload: Record<string, unknown>;
  preview: number[];
  vector_dims?: number;
  score?: number;
}

export interface RetrievalHit {
  id: Id;
  score?: number;
  content: string;
  document_id?: Id;
  document_name?: string;
  chunk_index?: number;
  metadata?: unknown;
}

export interface RetrievalRequest {
  query: string;
  knowledge_base_id?: Id;
  top_k: number;
  score_threshold?: number;
  mode: 'retrieval' | 'rag';
}

export interface RetrievalResponse {
  query?: string;
  mode?: string;
  results: RetrievalHit[];
  answer?: string;
  embedding_mode?: string;
  embedding_model?: string;
  embedding_dimensions?: number;
  embedding_latency_ms?: number;
  search_latency_ms?: number;
  latency_ms?: number;
  collection?: string;
  backend?: string;
  fallback_reason?: string;
  provider?: string;
  model?: string;
  usage?: Partial<ChatUsage>;
  notice?: string;
  steps: AgentStep[];
  raw: unknown;
}

export interface AgentStep {
  id?: Id;
  name: string;
  type?: string;
  status: string;
  latency_ms?: number;
  input?: unknown;
  output?: unknown;
  error?: string;
  message?: string;
  tool?: string;
  started_at?: string;
}

export interface AgentExecuteRequest {
  question?: string;
  query?: string;
  agent?: string;
  workflow_id?: Id;
  user_email?: string;
  employee_code?: string;
}

export interface AgentExecuteResponse {
  answer: string;
  agent: string;
  sources: ChatSource[];
  usage?: Partial<ChatUsage>;
  mode: string;
  execution_id?: Id;
  steps: AgentStep[];
  provider?: string;
  model?: string;
  notice?: string;
  raw: unknown;
}

export interface ExecutionSummary {
  id: Id;
  agent_name: string;
  status: string;
  mode?: string;
  question?: string;
  created_at?: string;
  latency_ms?: number;
  total_tokens?: number;
  input_tokens?: number;
  output_tokens?: number;
  estimated_cost?: number;
  model?: string;
  provider?: string;
  user_email?: string;
  error?: string;
}

export interface ExecutionDetail extends ExecutionSummary {
  answer?: string;
  sources: ChatSource[];
  steps: AgentStep[];
  input?: unknown;
  output?: unknown;
  raw: unknown;
}

export interface WorkflowNode {
  id: string;
  label: string;
  kind: string;
  position: { x: number; y: number };
  config?: Record<string, unknown>;
}

export interface WorkflowEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
}

export interface Workflow {
  id?: Id;
  name: string;
  description?: string;
  status?: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  created_at?: string;
  updated_at?: string;
}

export interface McpTool {
  name: string;
  description?: string;
  input_schema?: unknown;
  server_id: Id;
  server_name: string;
}

export interface McpServer {
  id: Id;
  name: string;
  description?: string;
  transport?: string;
  url?: string;
  status?: string;
  enabled?: boolean;
  tools: McpTool[];
  last_checked_at?: string;
  latency_ms?: number;
}

export interface McpHealth {
  ok?: boolean;
  status: string;
  latency_ms?: number;
  message?: string;
  tools_count?: number;
  raw: unknown;
}

export interface EvalDataset {
  id: Id;
  name: string;
  description?: string;
  agent?: string;
  case_count?: number;
  created_at?: string;
}

export interface EvalCaseResult {
  id: Id;
  question: string;
  expected?: string;
  actual?: string;
  score?: number;
  passed?: boolean;
  latency_ms?: number;
  mode?: string;
  reason?: string;
}

export interface EvalRun {
  id: Id;
  dataset_id?: Id;
  status: string;
  score?: number;
  passed?: number;
  failed?: number;
  total?: number;
  started_at?: string;
  finished_at?: string;
  error?: string;
  mode?: string;
  results: EvalCaseResult[];
}

export interface LlmProvider {
  id: Id;
  name: string;
  kind?: string;
  configured?: boolean;
  status?: string;
  mode?: string;
  chat_model?: string;
  embedding_model?: string;
  embedding_dimensions?: number;
  base_url?: string;
  notes: string[];
  last_error?: string;
}

export interface ProviderTestResult {
  ok?: boolean;
  status: string;
  latency_ms?: number;
  message?: string;
}
