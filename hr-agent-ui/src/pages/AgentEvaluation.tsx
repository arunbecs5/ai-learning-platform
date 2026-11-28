import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FlaskConical, Play } from 'lucide-react';
import { errorMessage } from '../api/client';
import { getEvalRun, listEvalDatasets, runEvalDataset } from '../api/platform';
import type { EvalCaseResult, EvalDataset, EvalRun } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { MetricCard } from '../components/ui/MetricCard';
import { PageHeader } from '../components/ui/PageHeader';
import { QueryBoundary } from '../components/ui/QueryBoundary';
import { StatusBadge } from '../components/ui/StatusBadge';
import { formatDate, formatMs, isActive, isFallbackMode, truncate } from '../lib/format';
import { formatNumber } from '../lib/utils';

/** Scores in 0..1 are shown as a percentage; anything larger is shown as reported. */
function fmtScore(s: number | undefined): string {
  if (s === undefined) return '-';
  return s <= 1 ? `${(s * 100).toFixed(1)}%` : s.toFixed(2);
}

function RunResults({ run }: { run: EvalRun }) {
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-4">
        <MetricCard label="Score" value={run.score === undefined ? null : fmtScore(run.score)} hint={`run ${String(run.id)}`} />
        <MetricCard label="Passed" value={run.passed === undefined ? null : formatNumber(run.passed)} />
        <MetricCard label="Failed" value={run.failed === undefined ? null : formatNumber(run.failed)} />
        <MetricCard label="Total cases" value={run.total === undefined ? null : formatNumber(run.total)} />
      </div>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <StatusBadge status={run.status} />
        {run.mode && <Badge variant={isFallbackMode(run.mode) ? 'warning' : 'neutral'}>mode: {run.mode}</Badge>}
        <span>started {formatDate(run.started_at)}</span>
        {run.finished_at && <span>finished {formatDate(run.finished_at)}</span>}
      </div>
      {isFallbackMode(run.mode) && <p className="text-xs text-warning">This run used the demo fallback; scores do not reflect real model quality.</p>}
      {run.error && <p className="rounded-md border border-danger/30 bg-danger/10 p-2 text-xs text-danger">{run.error}</p>}
      {isActive(run.status) && <LoadingState label="Run in progress, refreshing..." className="py-3" />}
      {run.results.length === 0 ? (
        !isActive(run.status) && <p className="text-sm text-muted-foreground">The API returned no per-case results for this run.</p>
      ) : (
        <Card>
          <DataTable<EvalCaseResult>
            rows={run.results}
            rowKey={(r) => r.id}
            columns={[
              { key: 'q', header: 'Question', cell: (r) => <span className="text-xs">{truncate(r.question, 90)}</span> },
              { key: 'expected', header: 'Expected', cell: (r) => <span className="text-xs text-muted-foreground">{r.expected ? truncate(r.expected, 80) : '-'}</span> },
              { key: 'actual', header: 'Actual', cell: (r) => <span className="text-xs">{r.actual ? truncate(r.actual, 80) : '-'}{r.reason && <span className="block text-muted-foreground">{truncate(r.reason, 100)}</span>}</span> },
              { key: 'result', header: 'Result', cell: (r) => (r.passed === undefined ? <span className="text-xs text-muted-foreground">-</span> : <Badge variant={r.passed ? 'success' : 'danger'}>{r.passed ? 'pass' : 'fail'}</Badge>) },
              { key: 'score', header: 'Score', align: 'right', cell: (r) => fmtScore(r.score) },
              { key: 'lat', header: 'Latency', align: 'right', cell: (r) => formatMs(r.latency_ms) },
            ]}
          />
        </Card>
      )}
    </div>
  );
}

function DatasetRun({ dataset, runId }: { dataset: EvalDataset; runId: string | number | undefined }) {
  const query = useQuery({
    queryKey: ['eval', 'run', runId],
    queryFn: () => getEvalRun(runId as string | number),
    enabled: runId !== undefined,
    refetchInterval: (q) => (q.state.data && isActive(q.state.data.status) ? 2500 : false),
  });
  if (runId === undefined) return <p className="text-sm text-muted-foreground">No run yet for <strong>{dataset.name}</strong>. Press Run to evaluate it against the agent.</p>;
  if (query.isLoading) return <LoadingState label="Loading run..." />;
  if (!query.data) return <p className="text-sm text-danger">{query.isError ? errorMessage(query.error) : 'No run data.'}</p>;
  return <RunResults run={query.data} />;
}

export function AgentEvaluationPage() {
  const qc = useQueryClient();
  const datasets = useQuery({ queryKey: ['eval', 'datasets'], queryFn: listEvalDatasets });
  const [selected, setSelected] = useState<string>('');
  const [runs, setRuns] = useState<Record<string, string | number>>({});

  const run = useMutation({
    mutationFn: (d: EvalDataset) => runEvalDataset(d.id),
    onSuccess: (r, d) => {
      qc.setQueryData(['eval', 'run', r.id], r);
      setRuns((x) => ({ ...x, [String(d.id)]: r.id }));
    },
  });

  return (
    <>
      <PageHeader title="Agent Evaluation" description="Run evaluation datasets against the agent and inspect per-case results. Scores come from the evaluation API; nothing is computed in the browser." />
      <QueryBoundary
        query={datasets}
        loadingLabel="Loading datasets..."
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon={<FlaskConical className="h-5 w-5" aria-hidden />} title="No evaluation datasets" description="Datasets are provided by the backend (GET /api/evaluations/datasets). None are configured yet." />}
      >
        {(list) => {
          const active = list.find((d) => String(d.id) === selected) ?? list[0];
          return (
            <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
              <div className="space-y-3">
                {list.map((d) => (
                  <Card key={String(d.id)} className={String(d.id) === String(active.id) ? 'border-primary ring-1 ring-primary/30' : ''}>
                    <CardContent className="space-y-2">
                      <button type="button" className="block w-full text-left" onClick={() => setSelected(String(d.id))}>
                        <p className="text-sm font-semibold">{d.name}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{d.description || 'No description.'}</p>
                      </button>
                      <p className="text-xs text-muted-foreground">{d.case_count !== undefined ? `${d.case_count} cases` : 'case count n/a'}{d.agent ? ` · agent: ${d.agent}` : ''}</p>
                      <Button size="sm" disabled={run.isPending} onClick={() => { setSelected(String(d.id)); run.mutate(d); }}>
                        <Play className="h-3.5 w-3.5" aria-hidden /> {run.isPending && run.variables?.id === d.id ? 'Starting...' : 'Run evaluation'}
                      </Button>
                    </CardContent>
                  </Card>
                ))}
                {run.isError && <p className="text-xs text-danger">{errorMessage(run.error)}</p>}
              </div>
              <Card>
                <CardHeader><CardTitle>{active.name}</CardTitle><CardDescription>Latest run in this session</CardDescription></CardHeader>
                <CardContent><DatasetRun dataset={active} runId={runs[String(active.id)]} /></CardContent>
              </Card>
            </div>
          );
        }}
      </QueryBoundary>
    </>
  );
}
