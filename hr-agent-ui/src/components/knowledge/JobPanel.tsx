import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { errorMessage } from '../../api/client';
import { getJob, retryJob } from '../../api/knowledge';
import type { Id, IngestionJob } from '../../api/types';
import { formatDate, isActive, isFailed } from '../../lib/format';
import { Button } from '../ui/Button';
import { ErrorState } from '../ui/QueryBoundary';
import { LoadingState } from '../ui/LoadingState';
import { StatusBadge } from '../ui/StatusBadge';
import { StepTimeline, type TimelineItem } from '../ui/StepTimeline';

export function jobToTimeline(job: IngestionJob): TimelineItem[] {
  return job.stages.map((s, i) => ({
    key: `${s.name}-${i}`,
    title: s.name,
    // Status is passed through exactly as the API reports it; nothing is marked done client-side.
    status: s.status,
    latency_ms: s.duration_ms,
    subtitle: s.message ?? (s.finished_at ? `finished ${formatDate(s.finished_at)}` : s.started_at ? `started ${formatDate(s.started_at)}` : undefined),
    error: s.error,
    details: [{ label: 'Details', value: s.details }],
  }));
}

/** Fetches one ingestion job (polling while it is running) and renders its API-reported stage timeline. */
export function JobPanel({ jobId, fallbackStatus }: { jobId: Id | undefined; fallbackStatus?: string }) {
  const qc = useQueryClient();
  const query = useQuery({
    queryKey: ['kb', 'job', jobId],
    queryFn: () => getJob(jobId as Id),
    enabled: jobId !== undefined,
    refetchInterval: (q) => (q.state.data && isActive(q.state.data.status) ? 3000 : false),
  });
  const retry = useMutation({
    mutationFn: () => retryJob(jobId as Id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['kb'] });
    },
  });

  if (jobId === undefined) {
    return (
      <p className="text-sm text-muted-foreground">
        The API did not return an ingestion job for this document{fallbackStatus ? ` (document status: ${fallbackStatus})` : ''}. No stage information is available.
      </p>
    );
  }
  if (query.isLoading) return <LoadingState label="Loading job..." />;
  if (query.isError) return <ErrorState error={query.error} title="Could not load ingestion job" onRetry={() => void query.refetch()} />;
  const job = query.data;
  if (!job) return null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <StatusBadge status={job.status} />
        <span className="font-mono text-xs text-muted-foreground">job {String(job.id)}</span>
        {job.current_stage && <span className="text-xs text-muted-foreground">current stage: {job.current_stage}</span>}
        {job.attempts !== undefined && <span className="text-xs text-muted-foreground">attempts: {job.attempts}</span>}
        <span className="text-xs text-muted-foreground">updated {formatDate(job.updated_at ?? job.created_at)}</span>
        {isFailed(job.status) && (
          <Button size="sm" variant="outline" onClick={() => retry.mutate()} disabled={retry.isPending}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden /> {retry.isPending ? 'Retrying...' : 'Retry job'}
          </Button>
        )}
      </div>
      {job.error && <p className="rounded-md border border-danger/30 bg-danger/10 p-2 text-xs text-danger">{job.error}</p>}
      {retry.isError && <p className="text-xs text-danger">{errorMessage(retry.error)}</p>}
      <StepTimeline items={jobToTimeline(job)} emptyLabel="The API did not report per-stage progress for this job; only the overall status above is known." />
    </div>
  );
}
