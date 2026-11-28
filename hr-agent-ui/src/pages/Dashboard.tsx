import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Boxes,
  CheckCircle2,
  Coins,
  Database,
  FileText,
  Gauge,
  Library,
  Send,
  Users,
  XCircle,
  Zap,
} from 'lucide-react';
import { chat, dashboard, usage } from '../api/endpoints';
import type { ActivityItem, ChatResponse } from '../api/types';
import { Badge, type BadgeVariant } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { Input } from '../components/ui/Input';
import { LoadingState } from '../components/ui/LoadingState';
import { MetricCard } from '../components/ui/MetricCard';
import { PageHeader } from '../components/ui/PageHeader';
import { formatCurrency, formatNumber } from '../lib/utils';

const QUICK_PROMPTS = [
  'What is the late arrival grace period?',
  'How many leave days do I have?',
  'Explain the missing punch policy.',
  'Show my attendance summary.',
];

const axisStyle = { fontSize: 11, fill: 'hsl(var(--muted-foreground))' };
const tooltipStyle = {
  background: 'hsl(var(--surface))',
  border: '1px solid hsl(var(--border))',
  borderRadius: 8,
  fontSize: 12,
  color: 'hsl(var(--foreground))',
};

function modeVariant(mode: string): BadgeVariant {
  return mode === 'demo-fallback' ? 'warning' : 'success';
}

function activityTime(a: ActivityItem): string {
  const raw = a.timestamp ?? a.created_at;
  if (!raw) return '';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw : d.toLocaleString();
}

export function DashboardPage() {
  const qc = useQueryClient();
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: dashboard });
  const usageQ = useQuery({ queryKey: ['usage'], queryFn: usage });

  const kpis = dash.data?.kpis;
  const charts = dash.data?.charts;
  const provider = dash.data?.provider;
  const activity = dash.data?.recent.executions ?? [];
  const tokensOverTime = charts?.tokens_over_time ?? [];
  const usageRows = usageQ.data;

  const tokensByAgent = useMemo(() => {
    const map = new Map<string, number>();
    (usageRows ?? []).forEach((r) => map.set(r.agent_name, (map.get(r.agent_name) ?? 0) + Number(r.total_tokens)));
    return Array.from(map, ([agent, tokens]) => ({ agent, tokens }));
  }, [usageRows]);

  const successFailure = useMemo(() => {
    if (!charts) return [];
    return [
      { name: 'Success', value: charts.success_failure.success, color: 'hsl(152 55% 40%)' },
      { name: 'Failed', value: charts.success_failure.failure, color: 'hsl(0 72% 51%)' },
    ].filter((d) => d.value > 0);
  }, [charts]);

  const loading = dash.isLoading;

  return (
    <>
      <PageHeader
        title="Dashboard"
        description="Live platform metrics from the HR Agent API. Values the API does not provide are shown as unavailable."
      />

      {dash.isError && (
        <div role="alert" className="mb-4 flex items-start gap-2 rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
          <span>
            Could not load dashboard data: {dash.error instanceof Error ? dash.error.message : 'API unreachable'}. Start the backend and refresh.
          </span>
        </div>
      )}

      {provider?.notes && provider.notes.length > 0 && (
        <div className="mb-4 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm text-foreground">
          <div className="mb-1 flex flex-wrap items-center gap-2">
            <Badge variant={modeVariant(provider.chat_mode)}>chat: {provider.chat_mode}</Badge>
            <Badge variant={modeVariant(provider.embedding_mode)}>embeddings: {provider.embedding_mode}</Badge>
            <span className="text-xs text-muted-foreground">collection: {provider.collection || '—'}</span>
          </div>
          <ul className="list-disc space-y-0.5 pl-4 text-xs text-muted-foreground">
            {provider.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}

      <section aria-label="Key metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Knowledge bases" value={fmt(kpis?.knowledge_bases)} icon={<Library className="h-4 w-4" />} loading={loading} />
        <MetricCard label="Documents" value={fmt(kpis?.documents)} icon={<FileText className="h-4 w-4" />} loading={loading} />
        <MetricCard label="Vector records" value={fmt(kpis?.vector_records)} icon={<Boxes className="h-4 w-4" />} loading={loading} />
        <MetricCard label="Employees" value={fmt(kpis?.employees)} icon={<Users className="h-4 w-4" />} loading={loading} />
        <MetricCard label="Agents" value={fmt(kpis?.agents)} hint={kpis ? `${formatNumber(kpis.active_agents)} active` : undefined} icon={<Bot className="h-4 w-4" />} loading={loading} />
        <MetricCard label="Executions" value={fmt(kpis?.total_executions)} hint={kpis ? `${formatNumber(kpis.successful_executions)} ok · ${formatNumber(kpis.failed_executions)} failed` : undefined} icon={<Activity className="h-4 w-4" />} loading={loading} />
        <MetricCard label="Tokens consumed" value={fmt(kpis?.tokens_consumed)} icon={<Zap className="h-4 w-4" />} loading={loading} />
        <MetricCard
          label="Estimated cost"
          value={kpis ? formatCurrency(kpis.estimated_cost) : undefined}
          icon={<Coins className="h-4 w-4" />}
          loading={loading}
        />
        <MetricCard label="Attendance records" value={fmt(kpis?.attendance_records)} icon={<Database className="h-4 w-4" />} loading={loading} />
        <MetricCard
          label="Avg latency"
          value={charts?.latency.avg_ms != null ? `${formatNumber(Math.round(charts.latency.avg_ms))} ms` : undefined}
          hint={charts?.latency.p95_ms != null ? `p95 ${formatNumber(Math.round(charts.latency.p95_ms))} ms` : undefined}
          icon={<Gauge className="h-4 w-4" />}
          loading={loading}
        />
        <MetricCard label="Successful" value={fmt(kpis?.successful_executions)} icon={<CheckCircle2 className="h-4 w-4" />} loading={loading} />
        <MetricCard label="Failed" value={fmt(kpis?.failed_executions)} icon={<XCircle className="h-4 w-4" />} loading={loading} />
      </section>

      <section aria-label="Charts" className="mt-6 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Token consumption over time</CardTitle>
            <CardDescription>From GET /api/dashboard charts.tokens_over_time</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <LoadingState />
            ) : tokensOverTime.every((d) => d.tokens === 0) ? (
              <EmptyState
                icon={<BarChart3 className="h-5 w-5" aria-hidden />}
                title="No token activity yet"
                description="Ask the agent to generate usage."
                className="py-10"
              />
            ) : (
              <div className="h-64" role="img" aria-label="Tokens over time area chart">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={tokensOverTime} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
                    <defs>
                      <linearGradient id="tokensFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="hsl(var(--primary))" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="hsl(var(--primary))" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="date" tick={axisStyle} tickLine={false} axisLine={false} />
                    <YAxis tick={axisStyle} tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={tooltipStyle} />
                    <Area type="monotone" dataKey="tokens" name="Tokens" stroke="hsl(var(--primary))" strokeWidth={2} fill="url(#tokensFill)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Success vs failure</CardTitle>
            <CardDescription>Execution outcomes</CardDescription>
          </CardHeader>
          <CardContent>
            {loading ? (
              <LoadingState />
            ) : successFailure.length === 0 ? (
              <EmptyState title="No executions yet" className="py-10" />
            ) : (
              <div className="h-64" role="img" aria-label="Success failure pie chart">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={successFailure} dataKey="value" nameKey="name" innerRadius={48} outerRadius={80} paddingAngle={3}>
                      {successFailure.map((d) => (
                        <Cell key={d.name} fill={d.color} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={tooltipStyle} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="xl:col-span-3">
          <CardHeader>
            <CardTitle>Tokens by agent</CardTitle>
            <CardDescription>Aggregated from GET /api/usage</CardDescription>
          </CardHeader>
          <CardContent>
            {usageQ.isLoading ? (
              <LoadingState />
            ) : tokensByAgent.length === 0 ? (
              <EmptyState
                icon={<BarChart3 className="h-5 w-5" aria-hidden />}
                title="No usage recorded yet"
                description="Ask the agent a question to generate usage."
                className="py-10"
              />
            ) : (
              <div className="h-64" role="img" aria-label="Tokens by agent bar chart">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={tokensByAgent} margin={{ top: 4, right: 8, left: -8, bottom: 0 }}>
                    <CartesianGrid stroke="hsl(var(--border))" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="agent" tick={axisStyle} tickLine={false} axisLine={false} />
                    <YAxis tick={axisStyle} tickLine={false} axisLine={false} />
                    <Tooltip contentStyle={tooltipStyle} cursor={{ fill: 'hsl(var(--muted))' }} />
                    <Bar dataKey="tokens" name="Tokens" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      <section className="mt-6 grid gap-4 xl:grid-cols-5">
        <div className="xl:col-span-3">
          <AskAgentPanel
            onAnswered={() => {
              void qc.invalidateQueries({ queryKey: ['dashboard'] });
              void qc.invalidateQueries({ queryKey: ['usage'] });
            }}
          />
        </div>
        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle>Recent activity</CardTitle>
            <CardDescription>Latest agent executions from the API</CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {loading ? (
              <LoadingState />
            ) : activity.length === 0 ? (
              <EmptyState
                icon={<Activity className="h-5 w-5" aria-hidden />}
                title="No recent activity available"
                description="The API did not return recent executions."
                className="m-5 py-8"
              />
            ) : (
              <ul className="divide-y divide-border">
                {activity.slice(0, 8).map((a, i) => (
                  <li key={a.id ?? i} className="flex items-start justify-between gap-3 px-5 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{a.agent_name ?? a.agent ?? 'Agent'}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        {[
                          a.model,
                          a.total_tokens !== undefined ? `${formatNumber(a.total_tokens)} tokens` : null,
                          a.latency_ms !== undefined ? `${a.latency_ms} ms` : null,
                          a.status,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      {activityTime(a) && <p className="text-[11px] text-muted-foreground">{activityTime(a)}</p>}
                    </div>
                    {(a.mode ?? a.provider) && (
                      <Badge variant={modeVariant(a.mode ?? a.provider ?? '')}>{a.mode ?? a.provider}</Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
    </>
  );
}

function fmt(v: unknown): string | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v)) return undefined;
  return formatNumber(v);
}

function AskAgentPanel({ onAnswered }: { onAnswered: () => void }) {
  const [question, setQuestion] = useState(QUICK_PROMPTS[3]);
  const [employeeCode, setEmployeeCode] = useState('EMP0002');

  const mutation = useMutation<ChatResponse, Error, void>({
    mutationFn: () => chat({ question: question.trim(), employee_code: employeeCode.trim() || undefined }),
    onSuccess: onAnswered,
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (question.trim() && !mutation.isPending) mutation.mutate();
  };

  const answer = mutation.data;

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>Ask Agent</CardTitle>
        <CardDescription>
          Quick ask here, or open the dedicated Ask Agent page for attachments and master-data verify.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className="space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              aria-label="Question"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask about attendance, leave or HR policy…"
              className="flex-1"
            />
            <Input
              aria-label="Employee code"
              value={employeeCode}
              onChange={(e) => setEmployeeCode(e.target.value)}
              className="sm:w-28"
              placeholder="EMP0002"
            />
            <Button type="submit" disabled={mutation.isPending || !question.trim()}>
              <Send className="h-4 w-4" aria-hidden />
              {mutation.isPending ? 'Thinking…' : 'Ask'}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            {QUICK_PROMPTS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setQuestion(p)}
                className="rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                {p}
              </button>
            ))}
          </div>
        </form>

        <div className="mt-5" aria-live="polite">
          {mutation.isPending && <LoadingState label="Agent is thinking…" className="py-6" />}

          {mutation.isError && (
            <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
              Chat request failed: {mutation.error.message}
            </div>
          )}

          {answer && !mutation.isPending && (
            <div className="rounded-lg border border-border bg-muted/40 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="primary">
                  <Bot className="h-3 w-3" aria-hidden />
                  {answer.agent}
                </Badge>
                <Badge variant={modeVariant(answer.mode)}>mode: {answer.mode}</Badge>
                {answer.embedding_mode && (
                  <Badge variant={modeVariant(answer.embedding_mode)}>embeddings: {answer.embedding_mode}</Badge>
                )}
              </div>
              {(answer.mode === 'demo-fallback' || answer.notice) && (
                <p className="mt-2 text-xs text-warning">
                  {answer.notice || 'Demo fallback: this response was generated deterministically, not by an LLM.'}
                </p>
              )}
              <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed">{answer.answer}</p>

              {answer.sources?.length > 0 && (
                <div className="mt-3">
                  <p className="text-xs font-medium text-muted-foreground">Sources</p>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {answer.sources.map((s, i) => (
                      <li key={`${s.source}-${i}`}>
                        {s.title} <span className="font-mono text-muted-foreground">({s.source})</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {answer.usage && (
                <dl className="mt-3 flex flex-wrap gap-x-5 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
                  <div>
                    <dt className="inline">Input: </dt>
                    <dd className="inline tabular-nums text-foreground">{formatNumber(answer.usage.input_tokens)}</dd>
                  </div>
                  <div>
                    <dt className="inline">Output: </dt>
                    <dd className="inline tabular-nums text-foreground">{formatNumber(answer.usage.output_tokens)}</dd>
                  </div>
                  <div>
                    <dt className="inline">Total tokens: </dt>
                    <dd className="inline tabular-nums text-foreground">{formatNumber(answer.usage.total_tokens)}</dd>
                  </div>
                  <div>
                    <dt className="inline">Latency: </dt>
                    <dd className="inline tabular-nums text-foreground">{formatNumber(answer.usage.latency_ms)} ms</dd>
                  </div>
                </dl>
              )}
            </div>
          )}

          {!answer && !mutation.isPending && !mutation.isError && (
            <p className="text-sm text-muted-foreground">Responses appear here with the agent, mode, sources and token usage.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
