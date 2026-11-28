import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Gauge } from 'lucide-react';
import { dashboard, usage } from '../api/endpoints';
import { listExecutions } from '../api/agents';
import { axisStyle, chartColors, tooltipStyle } from '../components/ui/chartStyle';
import { Badge } from '../components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { EmptyState } from '../components/ui/EmptyState';
import { MetricCard } from '../components/ui/MetricCard';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState } from '../components/ui/QueryBoundary';
import { formatCurrency } from '../lib/utils';

export function CostAnalyticsPage() {
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: dashboard });
  const usageQ = useQuery({ queryKey: ['usage'], queryFn: usage });
  const execQ = useQuery({ queryKey: ['executions', 'list'], queryFn: () => listExecutions(100), retry: false });

  const rows = usageQ.data ?? [];
  const byModel = useMemo(() => {
    const m = new Map<string, { key: string; provider: string; cost: number; requests: number }>();
    rows.forEach((r) => {
      const key = `${r.provider} / ${r.model}`;
      const e = m.get(key) ?? { key, provider: r.provider, cost: 0, requests: 0 };
      e.cost += Number(r.cost ?? 0);
      e.requests += Number(r.requests);
      m.set(key, e);
    });
    return [...m.values()].sort((a, b) => b.cost - a.cost);
  }, [rows]);

  const overTime = useMemo(() => {
    const m = new Map<string, number>();
    (execQ.data ?? []).forEach((e) => {
      if (e.estimated_cost === undefined || !e.created_at) return;
      const d = e.created_at.slice(0, 10);
      m.set(d, (m.get(d) ?? 0) + e.estimated_cost);
    });
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, cost]) => ({ date, cost }));
  }, [execQ.data]);

  const totalCost = dash.data?.kpis.estimated_cost;
  const hasFallback = rows.some((r) => r.provider === 'demo-fallback');

  if (dash.isError && usageQ.isError) return <><PageHeader title="Cost Analytics" /><ErrorState error={dash.error} onRetry={() => { void dash.refetch(); void usageQ.refetch(); }} /></>;

  return (
    <>
      <PageHeader title="Cost Analytics" description="Estimated spend attributed by provider and model. Costs come from the backend; they are not computed in the browser." />
      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <MetricCard label="Estimated total cost" value={totalCost === undefined ? null : formatCurrency(totalCost)} loading={dash.isLoading} icon={<Gauge className="h-4 w-4" />} />
        <MetricCard label="Priced models" value={usageQ.data ? byModel.filter((m) => m.cost > 0).length : null} loading={usageQ.isLoading} hint={`of ${byModel.length} model/provider pairs`} />
        <MetricCard label="Demo-fallback usage" value={usageQ.data ? (hasFallback ? 'present' : 'none') : null} loading={usageQ.isLoading} hint="Fallback calls carry no real cost" />
      </div>
      <p className="mb-4 text-xs text-muted-foreground">Cost is only meaningful for real provider calls with configured prices. A $0.00 figure for demo-fallback or unpriced models means no cost was recorded, not that the call was free.</p>
      {rows.length === 0 && !usageQ.isLoading ? (
        <EmptyState icon={<Gauge className="h-5 w-5" aria-hidden />} title="No usage recorded yet" description="Cost attribution appears once agents have made LLM calls." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader><CardTitle>Cost by provider / model</CardTitle></CardHeader>
            <CardContent>
              <div className="h-64"><ResponsiveContainer><BarChart data={byModel}><CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} /><XAxis dataKey="key" tick={axisStyle} /><YAxis tick={axisStyle} /><Tooltip contentStyle={tooltipStyle} formatter={(v) => formatCurrency(Number(v))} /><Bar dataKey="cost" fill={chartColors.primary} radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Cost over time</CardTitle><CardDescription>Aggregated from per-execution cost in GET /api/executions.</CardDescription></CardHeader>
            <CardContent>
              {overTime.length === 0 ? <p className="py-12 text-center text-sm text-muted-foreground">{execQ.isError ? 'Executions API unavailable.' : 'No executions reported a cost, so no time series can be drawn.'}</p> : (
                <div className="h-64"><ResponsiveContainer><BarChart data={overTime}><CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} /><XAxis dataKey="date" tick={axisStyle} /><YAxis tick={axisStyle} /><Tooltip contentStyle={tooltipStyle} formatter={(v) => formatCurrency(Number(v))} /><Bar dataKey="cost" fill={chartColors.accent} radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
              )}
            </CardContent>
          </Card>
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Attribution table</CardTitle></CardHeader>
            <DataTable
              rows={byModel}
              rowKey={(r) => r.key}
              columns={[
                { key: 'm', header: 'Provider / model', cell: (r) => <span className="font-mono text-xs">{r.key}</span> },
                { key: 'p', header: 'Provider type', cell: (r) => <Badge variant={r.provider === 'demo-fallback' ? 'warning' : 'primary'}>{r.provider}</Badge> },
                { key: 'r', header: 'Requests', align: 'right', cell: (r) => r.requests },
                { key: 'c', header: 'Cost', align: 'right', cell: (r) => formatCurrency(r.cost) },
              ]}
            />
          </Card>
        </div>
      )}
    </>
  );
}
