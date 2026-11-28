import { get, patch, post, postForm } from './client';
import { asList, id, num, pick, rec, str, type Raw } from './normalize';
import type {
  AgentExecuteRequest,
  AgentExecuteResponse,
  AgentStep,
  ChatSource,
  ExecutionDetail,
  ExecutionSummary,
  Id,
  Workflow,
  WorkflowEdge,
  WorkflowNode,
} from './types';

/* ----------------------------- normalizers ----------------------------- */

export function normAgentStep(r: Raw, i = 0): AgentStep {
  return {
    id: pick(r, 'id', 'step_id') as Id | undefined,
    name: str(pick(r, 'name', 'step', 'title', 'stage', 'type')) ?? `step ${i + 1}`,
    type: str(pick(r, 'type', 'kind')),
    status: str(r.status) ?? 'unknown',
    latency_ms: num(pick(r, 'latency_ms', 'duration_ms')),
    input: pick(r, 'input', 'inputs', 'request'),
    output: pick(r, 'output', 'outputs', 'result', 'response'),
    error: str(r.error),
    message: str(pick(r, 'message', 'summary', 'description')),
    tool: str(pick(r, 'tool', 'tool_name')),
    started_at: str(pick(r, 'started_at', 'timestamp')),
  };
}

function normSources(v: unknown): ChatSource[] {
  if (!Array.isArray(v)) return [];
  return v.map((s) => {
    if (typeof s === 'string') return { title: s, source: s };
    const r = rec(s);
    return { title: str(pick(r, 'title', 'name', 'document_name')) ?? str(r.source) ?? 'source', source: str(pick(r, 'source', 'filename', 'document_id')) ?? '' };
  });
}

function normExecuteResponse(raw: unknown): AgentExecuteResponse {
  const r = rec(raw);
  return {
    answer: str(pick(r, 'answer', 'response', 'output')) ?? '',
    agent: str(pick(r, 'agent', 'agent_name')) ?? 'unknown',
    sources: normSources(r.sources),
    usage: rec(r.usage) as AgentExecuteResponse['usage'],
    mode: str(r.mode) ?? 'unknown',
    execution_id: pick(r, 'execution_id', 'id') as Id | undefined,
    steps: asList(r.steps, 'steps').map(normAgentStep),
    provider: str(r.provider),
    model: str(r.model),
    notice: str(r.notice),
    raw,
  };
}

export function normExecution(raw: unknown, i = 0): ExecutionSummary {
  const r = rec(raw);
  const usage = rec(r.usage);
  return {
    id: id(pick(r, 'id', 'execution_id'), `exec-${i}`),
    agent_name: str(pick(r, 'agent_name', 'agent')) ?? 'unknown',
    status: str(r.status) ?? 'unknown',
    mode: str(r.mode),
    question: str(pick(r, 'question', 'input', 'query', 'prompt')),
    created_at: str(pick(r, 'created_at', 'started_at', 'timestamp')),
    latency_ms: num(pick(r, 'latency_ms', 'duration_ms') ?? usage.latency_ms),
    total_tokens: num(pick(r, 'total_tokens') ?? usage.total_tokens),
    input_tokens: num(pick(r, 'input_tokens') ?? usage.input_tokens),
    output_tokens: num(pick(r, 'output_tokens') ?? usage.output_tokens),
    estimated_cost: num(pick(r, 'estimated_cost', 'cost')),
    model: str(r.model),
    provider: str(r.provider),
    user_email: str(r.user_email),
    error: str(pick(r, 'error', 'error_message')),
  };
}

export function normExecutionDetail(raw: unknown): ExecutionDetail {
  const r = rec(raw);
  return {
    ...normExecution(raw),
    answer: str(pick(r, 'answer', 'response')),
    sources: normSources(r.sources),
    steps: asList(pick(r, 'steps', 'trace', 'events'), 'steps').map(normAgentStep),
    input: pick(r, 'input', 'request'),
    output: pick(r, 'output', 'result'),
    raw,
  };
}

function normWorkflow(raw: unknown): Workflow {
  const r = rec(raw);
  const def = rec(pick(r, 'definition', 'graph', 'canvas', 'flow'));
  const nodesRaw = asList(pick(def, 'nodes') ?? r.nodes, 'nodes');
  const edgesRaw = asList(pick(def, 'edges') ?? r.edges, 'edges');
  const nodes: WorkflowNode[] = nodesRaw.map((n, ni) => {
    const data = rec(n.data);
    const pos = rec(n.position);
    return {
      id: str(n.id) ?? `node-${ni}`,
      label: str(pick(data, 'label', 'name') ?? pick(n, 'label', 'name')) ?? `Node ${ni + 1}`,
      kind: str(pick(n, 'type', 'kind') ?? pick(data, 'kind', 'type')) ?? 'step',
      position: { x: num(pos.x) ?? 80 + (ni % 4) * 230, y: num(pos.y) ?? 60 + Math.floor(ni / 4) * 140 },
      config: Object.keys(data).length ? data : undefined,
    };
  });
  const edges: WorkflowEdge[] = edgesRaw.map((e, ei) => ({
    id: str(e.id) ?? `edge-${ei}`,
    source: str(pick(e, 'source', 'from')) ?? '',
    target: str(pick(e, 'target', 'to')) ?? '',
    label: str(e.label),
  }));
  return {
    id: pick(r, 'id') as Id | undefined,
    name: str(r.name) ?? 'Untitled workflow',
    description: str(r.description),
    status: str(pick(r, 'status', 'state')) ?? (r.enabled === false ? 'disabled' : undefined),
    nodes,
    edges,
    created_at: str(r.created_at),
    updated_at: str(r.updated_at),
  };
}

/* ------------------------------- endpoints ------------------------------ */

export const listWorkflows = async () => asList(await get<unknown>('/api/workflows'), 'workflows').map((w) => normWorkflow(w));

function workflowBody(w: Workflow) {
  const nodes = w.nodes.map((n) => ({ id: n.id, type: n.kind, label: n.label, position: n.position, data: { ...n.config, label: n.label, kind: n.kind } }));
  const edges = w.edges.map((e) => ({ id: e.id, source: e.source, target: e.target, label: e.label }));
  return { name: w.name, description: w.description, definition: { nodes, edges }, nodes, edges };
}

/** PATCH when the workflow already exists, otherwise POST. */
export async function saveWorkflow(w: Workflow): Promise<Workflow> {
  const body = workflowBody(w);
  const raw = w.id !== undefined ? await patch<unknown>(`/api/workflows/${w.id}`, body) : await post<unknown>('/api/workflows', body);
  const saved = normWorkflow(raw);
  // Some backends reply with only {id}; keep the local graph in that case.
  return saved.nodes.length ? saved : { ...w, id: saved.id ?? w.id };
}

export async function executeAgent(req: AgentExecuteRequest & { file?: File | null }) {
  if (req.file) {
    const form = new FormData();
    form.append('question', req.question || req.query || 'Summarize this document');
    if (req.employee_code) form.append('employee_code', req.employee_code);
    if (req.workflow_id != null) form.append('workflow_id', String(req.workflow_id));
    form.append('file', req.file, req.file.name);
    return normExecuteResponse(await postForm<unknown>('/api/agents/ask', form));
  }
  return normExecuteResponse(await post<unknown>('/api/agents/execute', req));
}

export const listExecutions = async (limit = 100) =>
  asList(await get<unknown>(`/api/executions?limit=${limit}`), 'executions').map(normExecution);
export const getExecution = async (execId: Id) => normExecutionDetail(await get<unknown>(`/api/executions/${execId}`));
