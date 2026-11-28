import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Telescope } from 'lucide-react';
import { dashboard } from '../api/endpoints';
import { listExecutions } from '../api/agents';
import { axisStyle, chartColors, tooltipStyle } from '../components/ui/chartStyle';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { EmptyState } from '../components/ui/EmptyState';
import { MetricCard } from '../components/ui/MetricCard';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState } from '../components/ui/QueryBoundary';
import { LoadingState } from '../components/ui/LoadingState';
import { formatMs, isDone, isFailed } from '../lib/format';
import { formatNumber } from '../lib/utils';

interface Perf {
  model: string;
  count: number;
  success: number;
  failed: number;
  avgLatency?: number;
  p95Latency?: number;
  avgTokens?: number;
}

function percentile(sorted: number[], p: number): number | undefined {
  if (sorted.length === 0) return undefined;
  return sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)];
}

export function ModelPerformancePage() {
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: dashboard });
  const execs = useQuery({ queryKey: ['executions', 'list'], queryFn: () => listExecutions(100) });

  const perf = useMemo<Perf[]>(() => {
    const groups = new Map<string, NonNullable<typeof execs.data>>();
    (execs.data ?? []).forEach((e) => {
      const key = e.model ?? e.mode ?? 'unknown';
      groups.set(key, [...(groups.get(key) ?? []), e]);
    });
    return [...groups.entries()].map(([model, list]) => {
      const lat = list.map((e) => e.latency_ms).filter((x): x is number => x !== undefined).sort((a, b) => a - b);
      const tok = list.map((e) => e.total_tokens).filter((x): x is number => x !== undefined);
      return {
        model,
        count: list.length,
        success: list.filter((e) => isDone(e.status)).length,
        failed: list.filter((e) => isFailed(e.status)).length,
        avgLatency: lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : undefined,
        p95Latency: percentile(lat, 0.95),
        avgTokens: tok.length ? tok.reduce((a, b) => a + b, 0) / tok.length : undefined,
      };
    });
  }, [execs.data]);

  const latency = dash.data?.charts.latency;

  return (
    <>
      <PageHeader title="Model Performance" description="Latency and reliability per model. Platform-wide latency comes from the dashboard API; per-model figures are computed from the most recent executions returned by GET /api/executions." />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <MetricCard label="Avg latency" value={latency?.avg_ms != null ? formatMs(latency.avg_ms) : null} loading={dash.isLoading} />
        <MetricCard label="p50 latency" value={latency?.p50_ms != null ? formatMs(latency.p50_ms) : null} loading={dash.isLoading} />
        <MetricCard label="p95 latency" value={latency?.p95_ms != null ? formatMs(latency.p95_ms) : null} loading={dash.isLoading} />
      </div>
      {execs.isLoading ? (
        <LoadingState label="Loading executions..." />
      ) : execs.isError ? (
        <ErrorState error={execs.error} title="Per-model data unavailable" onRetry={() => void execs.refetch()} />
      ) : perf.length === 0 ? (
        <EmptyState icon={<Telescope className="h-5 w-5" aria-hidden />} title="No executions yet" description="Run agents to build up per-model performance data." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Average latency by model</CardTitle><CardDescription>Based on {execs.data?.length ?? 0} recent executions.</CardDescription></CardHeader>
            <CardContent>
              <div className="h-64"><ResponsiveContainer><BarChart data={perf}><CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} /><XAxis dataKey="model" tick={axisStyle} /><YAxis tick={axisStyle} /><Tooltip contentStyle={tooltipStyle} formatter={(v) => formatMs(Number(v))} /><Bar dataKey="avgLatency" name="Avg latency" fill={chartColors.primary} radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Success vs failure by model</CardTitle></CardHeader>
            <CardContent>
              <div className="h-64"><ResponsiveContainer><BarChart data={perf}><CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} /><XAxis dataKey="model" tick={axisStyle} /><YAxis tick={axisStyle} allowDecimals={false} /><Tooltip contentStyle={tooltipStyle} /><Bar dataKey="success" stackId="a" fill={chartColors.success} name="Success" /><Bar dataKey="failed" stackId="a" fill={chartColors.danger} name="Failed" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <DataTable
              rows={perf}
              rowKey={(p) => p.model}
              columns={[
                { key: 'm', header: 'Model / mode', cell: (p) => <span className="font-mono text-xs">{p.model}</span> },
                { key: 'n', header: 'Executions', align: 'right', cell: (p) => p.count },
                { key: 's', header: 'Success rate', align: 'right', cell: (p) => `${((p.success / p.count) * 100).toFixed(0)}%` },
                { key: 'a', header: 'Avg latency', align: 'right', cell: (p) => formatMs(p.avgLatency) },
                { key: 'p', header: 'p95 latency', align: 'right', cell: (p) => formatMs(p.p95Latency) },
                { key: 't', header: 'Avg tokens', align: 'right', cell: (p) => (p.avgTokens === undefined ? '-' : formatNumber(Math.round(p.avgTokens))) },
              ]}
            />
          </Card>
        </div>
      )}
    </>
  );
}
