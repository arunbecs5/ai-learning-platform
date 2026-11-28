import type { BadgeVariant } from '../components/ui/Badge';

export function formatDate(value: string | undefined | null): string {
  if (!value) return '-';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString();
}

export function formatMs(value: number | undefined | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '-';
  return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

export function formatBytes(value: number | undefined | null): string {
  if (value === undefined || value === null || Number.isNaN(value)) return '-';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(2)} MB`;
}

export function truncate(text: string, max = 120): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

export function formatVector(values: number[]): string {
  return values.map((v) => v.toFixed(4)).join(', ');
}

const SUCCESS = ['completed', 'complete', 'done', 'success', 'succeeded', 'ok', 'indexed', 'ready', 'healthy', 'passed', 'active', 'connected', 'configured', 'enabled', 'finished'];
const DANGER = ['failed', 'error', 'errored', 'unhealthy', 'down', 'unreachable', 'cancelled', 'canceled', 'timeout', 'rejected'];
const RUNNING = ['running', 'processing', 'in_progress', 'in-progress', 'started', 'embedding', 'chunking', 'parsing', 'indexing', 'extracting', 'uploading'];
const WARN = ['degraded', 'warning', 'demo-fallback', 'partial', 'skipped', 'not_configured', 'disabled'];

export function statusVariant(status: string | undefined | null): BadgeVariant {
  const s = (status ?? '').toLowerCase();
  if (SUCCESS.includes(s)) return 'success';
  if (DANGER.includes(s)) return 'danger';
  if (RUNNING.includes(s)) return 'info';
  if (WARN.includes(s)) return 'warning';
  return 'neutral';
}

export const isDone = (status: string | undefined | null) => SUCCESS.includes((status ?? '').toLowerCase());
export const isFailed = (status: string | undefined | null) => DANGER.includes((status ?? '').toLowerCase());
export const isActive = (status: string | undefined | null) =>
  RUNNING.includes((status ?? '').toLowerCase()) || ['pending', 'queued', 'waiting'].includes((status ?? '').toLowerCase());

export const isFallbackMode = (mode: string | undefined | null) => (mode ?? '').toLowerCase().includes('fallback') || (mode ?? '').toLowerCase() === 'demo';
