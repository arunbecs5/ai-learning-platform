import { useMemo, useState } from 'react';
import { useQueries } from '@tanstack/react-query';
import { Workflow } from 'lucide-react';
import { useAllDocuments } from '../api/hooks';
import { getJob } from '../api/knowledge';
import type { IngestionJob, KnowledgeDocument } from '../api/types';
import { JobPanel } from '../components/knowledge/JobPanel';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState } from '../components/ui/QueryBoundary';
import { StatusBadge } from '../components/ui/StatusBadge';
import { formatDate, isActive, isDone, isFailed } from '../lib/format';
import { cn } from '../lib/utils';

const MAX_JOBS = 30;

interface Row {
  doc: KnowledgeDocument;
  job?: IngestionJob;
  loading: boolean;
  failedToLoad: boolean;
}

function StageDots({ job }: { job?: IngestionJob }) {
  if (!job) return <span className="text-xs text-muted-foreground">-</span>;
  if (job.stages.length === 0) return <span className="text-xs text-muted-foreground">stages not reported</span>;
  const done = job.stages.filter((s) => isDone(s.status)).length;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-1" aria-label={`${done} of ${job.stages.length} stages complete`}>
        {job.stages.map((s, i) => (
          <span
            key={`${s.name}-${i}`}
            title={`${s.name}: ${s.status}`}
            className={cn('h-2 w-8 rounded-full', isDone(s.status) ? 'bg-success' : isFailed(s.status) ? 'bg-danger' : isActive(s.status) ? 'animate-pulse bg-info' : 'bg-muted')}
          />
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{done}/{job.stages.length} stages complete{job.current_stage ? ` · ${job.current_stage}` : ''}</p>
    </div>
  );
}

export function PipelinesPage() {
  const { documents, isLoading, error, refetch } = useAllDocuments();
  const [openRow, setOpenRow] = useState<Row | null>(null);

  const candidates = useMemo(
    () =>
      documents
        .filter((d) => d.job_id !== undefined)
        .sort((a, b) => (b.updated_at ?? b.created_at ?? '').localeCompare(a.updated_at ?? a.created_at ?? ''))
        .slice(0, MAX_JOBS),
    [documents],
  );

  const jobQueries = useQueries({
    queries: candidates.map((d) => ({
      queryKey: ['kb', 'job', d.job_id],
      queryFn: () => getJob(d.job_id as string | number),
      refetchInterval: (q: { state: { data?: IngestionJob } }) => (q.state.data && isActive(q.state.data.status) ? 4000 : false),
    })),
  });

  const rows: Row[] = candidates.map((doc, i) => ({ doc, job: jobQueries[i]?.data, loading: !!jobQueries[i]?.isLoading, failedToLoad: !!jobQueries[i]?.isError }));
  const withoutJob = documents.length - documents.filter((d) => d.job_id !== undefined).length;

  return (
    <>
      <PageHeader
        title="Ingestion Pipelines"
        description="Recent ingestion jobs and their stage progress (upload > parse > chunk > embed > index). Stage states come straight from the jobs API."
        actions={<Button variant="outline" size="sm" onClick={refetch}>Refresh</Button>}
      />
      {isLoading ? (
        <LoadingState label="Loading ingestion jobs..." />
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : candidates.length === 0 ? (
        <EmptyState
          icon={<Workflow className="h-5 w-5" aria-hidden />}
          title="No ingestion jobs found"
          description={documents.length > 0 ? 'Documents exist but none reported a job id, so no pipeline data can be shown.' : 'Upload a document to a knowledge base to create an ingestion job.'}
        />
      ) : (
        <div className="space-y-3">
          <Card>
            <DataTable
              rows={rows}
              rowKey={(r) => `${r.doc.knowledge_base_id}-${r.doc.id}`}
              onRowClick={setOpenRow}
              columns={[
                { key: 'doc', header: 'Document', cell: (r) => <div><p className="font-medium">{r.doc.filename}</p><p className="text-xs text-muted-foreground">{r.doc.knowledge_base_name}</p></div> },
                { key: 'status', header: 'Job status', cell: (r) => (r.loading ? <span className="text-xs text-muted-foreground">loading...</span> : r.failedToLoad ? <span className="text-xs text-danger">unavailable</span> : <StatusBadge status={r.job?.status ?? r.doc.status} />) },
                { key: 'stages', header: 'Stage progress', cell: (r) => <StageDots job={r.job} /> },
                { key: 'updated', header: 'Updated', cell: (r) => <span className="text-xs text-muted-foreground">{formatDate(r.job?.updated_at ?? r.job?.created_at ?? r.doc.updated_at ?? r.doc.created_at)}</span> },
              ]}
            />
          </Card>
          {withoutJob > 0 && <p className="text-xs text-muted-foreground">{withoutJob} document(s) did not report a job id and are not listed. Showing up to {MAX_JOBS} most recent jobs.</p>}
        </div>
      )}
      <Drawer open={!!openRow} onClose={() => setOpenRow(null)} title={openRow ? `Job for ${openRow.doc.filename}` : 'Job'}>
        {openRow && <JobPanel jobId={openRow.doc.job_id} fallbackStatus={openRow.doc.status} />}
      </Drawer>
    </>
  );
}
