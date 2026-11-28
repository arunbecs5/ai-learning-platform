import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Route as RouteIcon } from 'lucide-react';
import { getExecution, listExecutions } from '../api/agents';
import type { AgentStep } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState, QueryBoundary } from '../components/ui/QueryBoundary';
import { StatusBadge } from '../components/ui/StatusBadge';
import { formatDate, formatMs, isFailed, truncate } from '../lib/format';
import { cn } from '../lib/utils';

function Waterfall({ steps }: { steps: AgentStep[] }) {
  const timed = steps.filter((s) => s.latency_ms !== undefined);
  if (steps.length === 0) return <p className="text-sm text-muted-foreground">No step trace was returned for this execution.</p>;
  if (timed.length === 0) return <p className="text-sm text-muted-foreground">Steps exist but none reported a latency, so no waterfall can be drawn.</p>;
  const total = timed.reduce((a, s) => a + (s.latency_ms ?? 0), 0) || 1;
  let offset = 0;
  return (
    <div className="space-y-1.5">
      {steps.map((s, i) => {
        const ms = s.latency_ms;
        const left = offset;
        if (ms !== undefined) offset += ms;
        return (
          <div key={i} className="grid grid-cols-[160px_1fr_70px] items-center gap-3 text-xs">
            <span className="truncate" title={s.name}>{s.name}</span>
            <div className="relative h-4 rounded bg-muted">
              {ms !== undefined && <div className={cn('absolute h-4 rounded', isFailed(s.status) ? 'bg-danger' : 'bg-primary')} style={{ left: `${(left / total) * 100}%`, width: `${Math.max((ms / total) * 100, 1)}%` }} />}
            </div>
            <span className="text-right tabular-nums text-muted-foreground">{formatMs(ms)}</span>
          </div>
        );
      })}
      <p className="pt-1 text-xs text-muted-foreground">Bars are laid out back-to-back from per-step latencies; the API does not provide absolute start offsets, so overlapping parallel steps are not represented.</p>
    </div>
  );
}

export function ExecutionTracesPage() {
  const list = useQuery({ queryKey: ['executions', 'list'], queryFn: () => listExecutions(100) });
  const [selected, setSelected] = useState<string>('');
  const activeId = selected || (list.data?.[0] ? String(list.data[0].id) : '');
  const detail = useQuery({ queryKey: ['executions', 'detail', activeId], queryFn: () => getExecution(activeId), enabled: !!activeId });

  return (
    <>
      <PageHeader title="Execution Traces" description="End-to-end timing of an agent execution: where the time went, step by step." />
      <QueryBoundary
        query={list}
        loadingLabel="Loading executions..."
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon={<RouteIcon className="h-5 w-5" aria-hidden />} title="No executions to trace" description="Run an agent to generate a trace." />}
      >
        {(execs) => (
          <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
            <Card className="max-h-[600px] overflow-y-auto">
              <ul>
                {execs.slice(0, 50).map((e) => (
                  <li key={String(e.id)}>
                    <button type="button" onClick={() => setSelected(String(e.id))} className={cn('block w-full border-b border-border px-4 py-2.5 text-left hover:bg-muted/50', String(e.id) === activeId && 'bg-primary/5')}>
                      <div className="flex items-center justify-between gap-2 text-xs"><span className="font-medium">{e.agent_name}</span><StatusBadge status={e.status} /></div>
                      <p className="mt-1 line-clamp-1 text-xs text-muted-foreground">{e.question ? truncate(e.question, 70) : `execution ${String(e.id)}`}</p>
                      <p className="mt-0.5 text-xs text-muted-foreground">{formatDate(e.created_at)} · {formatMs(e.latency_ms)}</p>
                    </button>
                  </li>
                ))}
              </ul>
            </Card>
            <Card>
              <CardHeader actions={activeId ? <Link to={`/agents/executions/${activeId}`} className="text-xs text-primary hover:underline">Open full execution</Link> : undefined}>
                <CardTitle>Trace {activeId}</CardTitle>
                <CardDescription>Per-step latency waterfall</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {detail.isLoading ? <LoadingState label="Loading trace..." /> : detail.isError ? <ErrorState error={detail.error} onRetry={() => void detail.refetch()} /> : detail.data ? (
                  <>
                    <div className="flex flex-wrap gap-2">
                      <Badge variant="primary">{detail.data.agent_name}</Badge>
                      <StatusBadge status={detail.data.status} />
                      <Badge variant="neutral">total {formatMs(detail.data.latency_ms)}</Badge>
                      {detail.data.total_tokens !== undefined && <Badge variant="neutral">{detail.data.total_tokens} tokens</Badge>}
                    </div>
                    <Waterfall steps={detail.data.steps} />
                  </>
                ) : null}
              </CardContent>
            </Card>
          </div>
        )}
      </QueryBoundary>
    </>
  );
}
