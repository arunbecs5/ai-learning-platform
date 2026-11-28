import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Coins } from 'lucide-react';
import { dashboard, usage } from '../api/endpoints';
import { axisStyle, chartColors, tooltipStyle } from '../components/ui/chartStyle';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { ErrorState } from '../components/ui/QueryBoundary';
import { MetricCard } from '../components/ui/MetricCard';
import { PageHeader } from '../components/ui/PageHeader';
import { formatNumber } from '../lib/utils';

export function TokenAnalyticsPage() {
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: dashboard });
  const usageQ = useQuery({ queryKey: ['usage'], queryFn: usage });

  const rows = usageQ.data ?? [];
  const totals = useMemo(
    () => rows.reduce((a, r) => ({ input: a.input + Number(r.input_tokens), output: a.output + Number(r.output_tokens), requests: a.requests + Number(r.requests) }), { input: 0, output: 0, requests: 0 }),
    [rows],
  );
  const byAgent = useMemo(() => {
    const m = new Map<string, { agent: string; input: number; output: number }>();
    rows.forEach((r) => {
      const e = m.get(r.agent_name) ?? { agent: r.agent_name, input: 0, output: 0 };
      e.input += Number(r.input_tokens);
      e.output += Number(r.output_tokens);
      m.set(r.agent_name, e);
    });
    return [...m.values()];
  }, [rows]);

  const over = dash.data?.charts.tokens_over_time ?? [];
  const models = dash.data?.charts.model_usage ?? [];
  const noData = !dash.isLoading && !usageQ.isLoading && rows.length === 0 && over.length === 0;

  if (dash.isError && usageQ.isError) return <><PageHeader title="Token Analytics" /><ErrorState error={dash.error} onRetry={() => { void dash.refetch(); void usageQ.refetch(); }} /></>;

  return (
    <>
      <PageHeader title="Token Analytics" description="Token consumption over time and by model and agent, from /api/dashboard and /api/usage." />
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <MetricCard label="Total tokens" value={dash.data ? formatNumber(dash.data.kpis.tokens_consumed) : null} loading={dash.isLoading} icon={<Coins className="h-4 w-4" />} />
        <MetricCard label="Input tokens" value={usageQ.data ? formatNumber(totals.input) : null} loading={usageQ.isLoading} hint="Sum of /api/usage" />
        <MetricCard label="Output tokens" value={usageQ.data ? formatNumber(totals.output) : null} loading={usageQ.isLoading} hint="Sum of /api/usage" />
        <MetricCard label="LLM requests" value={usageQ.data ? formatNumber(totals.requests) : null} loading={usageQ.isLoading} />
      </div>
      {noData ? (
        <EmptyState icon={<Coins className="h-5 w-5" aria-hidden />} title="No token usage yet" description="Ask an agent a question to generate usage records." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card className="lg:col-span-2">
            <CardHeader><CardTitle>Tokens over time</CardTitle><CardDescription>Daily totals reported by the dashboard API.</CardDescription></CardHeader>
            <CardContent>
              {over.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">The dashboard API returned no time series.</p> : (
                <div className="h-64"><ResponsiveContainer><AreaChart data={over}><CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} /><XAxis dataKey="date" tick={axisStyle} /><YAxis tick={axisStyle} /><Tooltip contentStyle={tooltipStyle} /><Area dataKey="tokens" stroke={chartColors.primary} fill={chartColors.primary} fillOpacity={0.15} /></AreaChart></ResponsiveContainer></div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Tokens by model</CardTitle></CardHeader>
            <CardContent>
              {models.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">No per-model data from the dashboard API.</p> : (
                <div className="h-64"><ResponsiveContainer><BarChart data={models}><CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} /><XAxis dataKey="model" tick={axisStyle} /><YAxis tick={axisStyle} /><Tooltip contentStyle={tooltipStyle} /><Bar dataKey="tokens" fill={chartColors.primary} radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>Input vs output by agent</CardTitle></CardHeader>
            <CardContent>
              {byAgent.length === 0 ? <p className="py-8 text-center text-sm text-muted-foreground">No usage rows.</p> : (
                <div className="h-64"><ResponsiveContainer><BarChart data={byAgent}><CartesianGrid strokeDasharray="3 3" stroke={chartColors.grid} /><XAxis dataKey="agent" tick={axisStyle} /><YAxis tick={axisStyle} /><Tooltip contentStyle={tooltipStyle} /><Legend /><Bar dataKey="input" stackId="a" fill={chartColors.primary} name="Input" /><Bar dataKey="output" stackId="a" fill={chartColors.accent} name="Output" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
