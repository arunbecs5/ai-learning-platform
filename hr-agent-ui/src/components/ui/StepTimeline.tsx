import { useState, type ReactNode } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Circle, Loader2, MinusCircle, XCircle } from 'lucide-react';
import type { AgentStep } from '../../api/types';
import { formatMs, isActive, isDone, isFailed } from '../../lib/format';
import { cn } from '../../lib/utils';
import { Badge } from './Badge';
import { JsonViewer } from './JsonViewer';

export interface TimelineItem {
  key: string;
  title: string;
  status: string;
  subtitle?: ReactNode;
  latency_ms?: number;
  badge?: string;
  error?: string;
  /** Expandable JSON sections. */
  details?: Array<{ label: string; value: unknown }>;
}

function StatusIcon({ status }: { status: string }) {
  const cls = 'h-5 w-5';
  if (isDone(status)) return <CheckCircle2 className={cn(cls, 'text-success')} aria-label="completed" />;
  if (isFailed(status)) return <XCircle className={cn(cls, 'text-danger')} aria-label="failed" />;
  if (isActive(status) && status.toLowerCase() !== 'pending' && status.toLowerCase() !== 'queued') return <Loader2 className={cn(cls, 'animate-spin text-info')} aria-label="running" />;
  if (status.toLowerCase() === 'skipped') return <MinusCircle className={cn(cls, 'text-muted-foreground')} aria-label="skipped" />;
  return <Circle className={cn(cls, 'text-muted-foreground')} aria-label={status || 'pending'} />;
}

export function StepTimeline({ items, emptyLabel }: { items: TimelineItem[]; emptyLabel?: string }) {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{emptyLabel ?? 'No steps were reported.'}</p>;

  return (
    <ol className="relative space-y-0">
      {items.map((item, i) => {
        const hasDetails = !!item.error || (item.details?.some((d) => d.value !== undefined && d.value !== null) ?? false);
        const expanded = open[item.key];
        return (
          <li key={item.key} className="relative flex gap-3 pb-4 last:pb-0">
            {i < items.length - 1 && <span className="absolute left-[9.5px] top-6 h-[calc(100%-1.25rem)] w-px bg-border" aria-hidden />}
            <span className="relative z-10 mt-0.5 shrink-0 bg-surface">
              <StatusIcon status={item.status} />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-medium">{item.title}</span>
                {item.badge && <Badge variant="neutral">{item.badge}</Badge>}
                <Badge variant={isDone(item.status) ? 'success' : isFailed(item.status) ? 'danger' : 'neutral'}>{item.status || 'unknown'}</Badge>
                {item.latency_ms !== undefined && <span className="text-xs tabular-nums text-muted-foreground">{formatMs(item.latency_ms)}</span>}
              </div>
              {item.subtitle ? <div className="mt-0.5 text-xs text-muted-foreground">{item.subtitle}</div> : null}
              {item.error ? <p className="mt-1 text-xs text-danger">{item.error}</p> : null}
              {hasDetails && (
                <button
                  type="button"
                  className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline"
                  onClick={() => setOpen((o) => ({ ...o, [item.key]: !o[item.key] }))}
                  aria-expanded={!!expanded}
                >
                  {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                  {expanded ? 'Hide details' : 'Show details'}
                </button>
              )}
              {expanded && (
                <div className="mt-2 grid gap-2">
                  {item.details?.map((d) => (d.value !== undefined && d.value !== null ? <JsonViewer key={d.label} label={d.label} value={d.value} maxHeight="max-h-48" /> : null))}
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function agentStepsToTimeline(steps: AgentStep[]): TimelineItem[] {
  return steps.map((s, i) => ({
    key: `${s.id ?? i}-${s.name}`,
    title: s.name,
    status: s.status,
    badge: s.type && s.type !== s.name ? s.type : undefined,
    subtitle: s.message ?? (s.tool ? `tool: ${s.tool}` : undefined),
    latency_ms: s.latency_ms,
    error: s.error,
    details: [
      { label: 'Input', value: s.input },
      { label: 'Output', value: s.output },
    ],
  }));
}
