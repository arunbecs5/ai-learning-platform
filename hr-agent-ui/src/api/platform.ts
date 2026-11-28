import { get, post } from './client';
import { asList, bool, id, num, pick, rec, str, strArray, type Raw } from './normalize';
import type {
  EvalCaseResult,
  EvalDataset,
  EvalRun,
  Id,
  LlmProvider,
  McpHealth,
  McpServer,
  McpTool,
  ProviderTestResult,
} from './types';

/* ---------------------------------- MCP --------------------------------- */

function normTool(t: unknown, server: { id: Id; name: string }): McpTool {
  const r = typeof t === 'string' ? { name: t } : rec(t);
  return {
    name: str(r.name) ?? 'unnamed tool',
    description: str(r.description),
    input_schema: pick(r, 'input_schema', 'inputSchema', 'parameters'),
    server_id: server.id,
    server_name: server.name,
  };
}

function normServer(r: Raw, i: number): McpServer {
  const sid = id(r.id, `mcp-${i}`);
  const name = str(pick(r, 'name', 'slug')) ?? `MCP server ${sid}`;
  const toolsRaw = pick(r, 'tools', 'capabilities');
  return {
    id: sid,
    name,
    description: str(r.description),
    transport: str(pick(r, 'transport', 'type')),
    url: str(pick(r, 'url', 'endpoint', 'command')),
    status: str(pick(r, 'status', 'health')),
    enabled: bool(r.enabled),
    tools: Array.isArray(toolsRaw) ? toolsRaw.map((t) => normTool(t, { id: sid, name })) : [],
    last_checked_at: str(pick(r, 'last_checked_at', 'last_health_at')),
    latency_ms: num(r.latency_ms),
  };
}

export const listMcpServers = async () => asList(await get<unknown>('/api/mcp/servers'), 'servers', 'mcp_servers').map(normServer);

export async function checkMcpHealth(serverId: Id): Promise<McpHealth> {
  const raw = await post<unknown>(`/api/mcp/servers/${serverId}/health`, {});
  const r = rec(raw);
  const ok = bool(pick(r, 'ok', 'healthy', 'reachable'));
  const status = str(r.status) ?? (ok === undefined ? 'unknown' : ok ? 'healthy' : 'unhealthy');
  return {
    ok: ok ?? (['ok', 'healthy', 'connected', 'success'].includes(status.toLowerCase()) ? true : undefined),
    status,
    latency_ms: num(pick(r, 'latency_ms', 'duration_ms')),
    message: str(pick(r, 'message', 'detail', 'error')),
    tools_count: num(pick(r, 'tools_count', 'tool_count')) ?? (Array.isArray(r.tools) ? r.tools.length : undefined),
    raw,
  };
}

/* ------------------------------- evaluations ---------------------------- */

const normDataset = (r: Raw, i: number): EvalDataset => ({
  id: id(r.id, `ds-${i}`),
  name: str(pick(r, 'name', 'title')) ?? `Dataset ${r.id ?? i}`,
  description: str(r.description),
  agent: str(pick(r, 'agent', 'agent_name')),
  case_count: num(pick(r, 'case_count', 'cases_count', 'size', 'num_cases')) ?? (Array.isArray(r.cases) ? r.cases.length : undefined),
  created_at: str(r.created_at),
});

function normCaseResult(r: Raw, i: number): EvalCaseResult {
  const score = num(r.score);
  return {
    id: id(pick(r, 'id', 'case_id'), `case-${i}`),
    question: str(pick(r, 'question', 'input', 'prompt', 'query')) ?? '',
    expected: str(pick(r, 'expected', 'expected_answer', 'reference')),
    actual: str(pick(r, 'actual', 'answer', 'output', 'response')),
    score,
    passed: bool(pick(r, 'passed', 'pass', 'success')),
    latency_ms: num(r.latency_ms),
    mode: str(r.mode),
    reason: str(pick(r, 'reason', 'explanation', 'notes')),
  };
}

export function normRun(raw: unknown): EvalRun {
  const r = rec(raw);
  const summary = rec(pick(r, 'summary', 'metrics'));
  const results = asList(pick(r, 'results', 'cases', 'case_results'), 'results').map(normCaseResult);
  const passedCount = num(pick(r, 'passed', 'passed_count') ?? summary.passed);
  const failedCount = num(pick(r, 'failed', 'failed_count') ?? summary.failed);
  const total = num(pick(r, 'total', 'total_cases') ?? summary.total) ?? (results.length || undefined);
  return {
    id: id(pick(r, 'id', 'run_id'), 'run'),
    dataset_id: pick(r, 'dataset_id') as Id | undefined,
    status: str(r.status) ?? 'unknown',
    score: num(pick(r, 'score', 'avg_score', 'average_score', 'accuracy') ?? pick(summary, 'score', 'avg_score', 'accuracy')),
    passed: passedCount ?? (results.some((x) => x.passed !== undefined) ? results.filter((x) => x.passed).length : undefined),
    failed: failedCount ?? (results.some((x) => x.passed !== undefined) ? results.filter((x) => x.passed === false).length : undefined),
    total,
    started_at: str(pick(r, 'started_at', 'created_at')),
    finished_at: str(pick(r, 'finished_at', 'completed_at')),
    error: str(pick(r, 'error', 'error_message')),
    mode: str(r.mode),
    results,
  };
}

export const listEvalDatasets = async () => asList(await get<unknown>('/api/evaluations/datasets'), 'datasets').map(normDataset);
export const runEvalDataset = async (datasetId: Id) => normRun(await post<unknown>(`/api/evaluations/datasets/${datasetId}/run`, {}));
export const getEvalRun = async (runId: Id) => normRun(await get<unknown>(`/api/evaluations/runs/${runId}`));

/* -------------------------------- providers ----------------------------- */

function normProvider(r: Raw, i: number, fallbackName?: string): LlmProvider {
  const configured = bool(pick(r, 'configured', 'openai_configured', 'has_api_key', 'enabled', 'ollama_enabled'));
  return {
    id: id(r.id, fallbackName ?? `provider-${i}`),
    name: str(pick(r, 'name', 'provider', 'label')) ?? fallbackName ?? `Provider ${i + 1}`,
    kind: str(pick(r, 'kind', 'type', 'provider_type', 'provider')),
    configured,
    status: str(r.status),
    mode: str(pick(r, 'mode', 'chat_mode')),
    chat_model: str(pick(r, 'chat_model', 'default_chat_model', 'model')),
    embedding_model: str(pick(r, 'embedding_model', 'default_embedding_model')),
    embedding_dimensions: num(r.embedding_dimensions),
    base_url: str(pick(r, 'base_url', 'endpoint')),
    notes: strArray(r.notes),
    last_error: str(pick(r, 'last_error', 'openai_last_error', 'error')),
  };
}

export async function listProviders(): Promise<LlmProvider[]> {
  const raw = await get<unknown>('/api/providers');
  const list = asList(raw, 'providers');
  if (list.length) return list.map((p, i) => normProvider(p, i));
  const r = rec(raw);
  const entries = Object.entries(r);
  if (entries.length && entries.every(([, v]) => v && typeof v === 'object' && !Array.isArray(v))) {
    return entries.map(([k, v], i) => normProvider(rec(v), i, k));
  }
  return entries.length ? [normProvider(r, 0)] : [];
}

/** POST /api/providers/:id/test (falls back to /openai/test). */
export async function testProvider(providerId: Id): Promise<ProviderTestResult> {
  let raw: unknown;
  try {
    raw = await post<unknown>(`/api/providers/${providerId}/test`, {});
  } catch {
    raw = await post<unknown>('/api/providers/openai/test', {});
  }
  const r = rec(raw);
  const chat = rec(r.chat);
  const emb = rec(r.embeddings);
  const ok = bool(pick(r, 'ok', 'success', 'healthy')) ?? (bool(chat.ok) === true && bool(emb.ok) === true);
  const latency = num(chat.latency_ms) ?? num(emb.latency_ms) ?? num(r.latency_ms);
  const message =
    str(pick(r, 'message', 'detail', 'error')) ??
    str(pick(chat, 'error', 'reply')) ??
    str(pick(emb, 'error')) ??
    (typeof r.fallback === 'object' ? JSON.stringify(r.fallback) : undefined);
  return {
    ok,
    status: str(r.status) ?? (ok === undefined ? 'unknown' : ok ? 'ok' : 'failed'),
    latency_ms: latency,
    message,
  };
}
