import { ApiError, get, post } from './client';
import type {
  Agent,
  ChatRequest,
  ChatResponse,
  DashboardStats,
  DemoSummary,
  Health,
  UsageRow,
} from './types';

export const health = () => get<Health>('/health');

export const demoSummary = () => get<DemoSummary>('/api/demo/summary');

/**
 * GET /api/dashboard. Falls back to demo summary + empty charts if the
 * nested dashboard endpoint is unavailable.
 */
export async function dashboard(): Promise<DashboardStats> {
  try {
    return await get<DashboardStats>('/api/dashboard');
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 405)) {
      const s = await demoSummary();
      return {
        kpis: {
          knowledge_bases: 0,
          documents: 0,
          indexed_documents: 0,
          vector_records: 0,
          agents: 0,
          active_agents: 0,
          total_executions: 0,
          successful_executions: 0,
          failed_executions: 0,
          tokens_consumed: s.tokens,
          estimated_cost: s.estimated_cost,
          employees: s.employees,
          attendance_records: s.attendance_records,
        },
        charts: {
          executions_over_time: [],
          tokens_over_time: [],
          model_usage: [],
          success_failure: { success: 0, failure: 0 },
          latency: { avg_ms: null, p50_ms: null, p95_ms: null },
        },
        recent: { executions: [], documents: [], ingestion_failures: [], mcp_calls: [] },
        provider: {
          openai_configured: false,
          embedding_mode: 'unknown',
          chat_mode: 'unknown',
          embedding_dimensions: 0,
          collection: '',
          notes: ['Dashboard endpoint unavailable; showing demo summary fallback.'],
        },
      };
    }
    throw error;
  }
}

export const chat = (req: ChatRequest) => post<ChatResponse, ChatRequest>('/api/chat', req);

export const agents = () => get<Agent[]>('/api/agents');

export const usage = () => get<UsageRow[]>('/api/usage');
