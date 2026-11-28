import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PlayCircle } from 'lucide-react';
import { getExecution, listExecutions } from '../api/agents';
import { ExecutionView } from '../components/agents/ExecutionView';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { EmptyState } from '../components/ui/EmptyState';
import { Input } from '../components/ui/Input';
import { JsonViewer } from '../components/ui/JsonViewer';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState, QueryBoundary } from '../components/ui/QueryBoundary';
import { Select } from '../components/ui/Select';
import { StatusBadge } from '../components/ui/StatusBadge';
import { formatDate, formatMs, isFallbackMode, truncate } from '../lib/format';
import { formatNumber } from '../lib/utils';

export function ExecutionDetail({ id }: { id: string }) {
  const query = useQuery({ queryKey: ['executions', 'detail', id], queryFn: () => getExecution(id) });
  if (query.isLoading) return <LoadingState label="Loading execution..." />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  const e = query.data;
  if (!e) return null;
  return (
    <div className="space-y-5">
      {e.question && (
        <div>
          <p className="text-xs font-medium text-muted-foreground">Question</p>
          <p className="mt-1 text-sm">{e.question}</p>
        </div>
      )}
      <ExecutionView
        answer={e.answer}
        agent={e.agent_name}
        status={e.status}
        mode={e.mode}
        provider={e.provider}
        model={e.model}
        error={e.error}
        sources={e.sources}
        usage={{ input_tokens: e.input_tokens, output_tokens: e.output_tokens, total_tokens: e.total_tokens, latency_ms: e.latency_ms }}
        steps={e.steps}
        executionId={e.id}
      />
      <div className="space-y-3 border-t border-border pt-4">
        <p className="text-xs font-medium text-muted-foreground">Raw payloads</p>
        {e.input !== undefined && <JsonViewer label="Input" value={e.input} />}
        {e.output !== undefined && <JsonViewer label="Output" value={e.output} />}
        <JsonViewer label="Full API response" value={e.raw} maxHeight="max-h-80" />
      </div>
    </div>
  );
}

/** Serves both /agents/executions (list) and /agents/executions/:id (list with the detail drawer open). */
export function AgentExecutionsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const query = useQuery({ queryKey: ['executions', 'list'], queryFn: () => listExecutions(100) });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');

  const statuses = useMemo(() => [...new Set((query.data ?? []).map((e) => e.status))].sort(), [query.data]);
  const rows = useMemo(
    () => (query.data ?? []).filter((e) => (status === 'all' || e.status === status) && `${e.question ?? ''} ${e.agent_name}`.toLowerCase().includes(search.toLowerCase())),
    [query.data, search, status],
  );

  return (
    <>
      <PageHeader title="Agent Executions" description="Every agent run with its steps, tokens and latency. Select a row to open the full trace." actions={<Button variant="outline" size="sm" onClick={() => void query.refetch()}>Refresh</Button>} />
      <QueryBoundary
        query={query}
        loadingLabel="Loading executions..."
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon={<PlayCircle className="h-5 w-5" aria-hidden />} title="No executions recorded yet" description="Run an agent from the Dashboard or Agent Builder and it will appear here." />}
      >
        {() => (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Input placeholder="Search question or agent" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label="Search executions" />
              <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-40" aria-label="Filter by status">
                <option value="all">All statuses</option>
                {statuses.map((s) => <option key={s}>{s}</option>)}
              </Select>
            </div>
            <Card>
              <DataTable
                rows={rows}
                rowKey={(e) => e.id}
                selectedKey={id ?? null}
                onRowClick={(e) => navigate(`/agents/executions/${e.id}`)}
                columns={[
                  { key: 'time', header: 'Time', cell: (e) => <span className="text-xs text-muted-foreground">{formatDate(e.created_at)}</span> },
                  { key: 'agent', header: 'Agent', cell: (e) => <span className="font-medium">{e.agent_name}</span> },
                  { key: 'q', header: 'Question', cell: (e) => <span className="text-xs">{e.question ? truncate(e.question, 80) : '-'}</span> },
                  { key: 'status', header: 'Status', cell: (e) => <StatusBadge status={e.status} /> },
                  { key: 'mode', header: 'Mode', cell: (e) => (e.mode ? <Badge variant={isFallbackMode(e.mode) ? 'warning' : 'neutral'}>{e.mode}</Badge> : '-') },
                  { key: 'tokens', header: 'Tokens', align: 'right', cell: (e) => formatNumber(e.total_tokens) },
                  { key: 'lat', header: 'Latency', align: 'right', cell: (e) => formatMs(e.latency_ms) },
                ]}
              />
              {rows.length === 0 && <p className="px-5 py-6 text-center text-sm text-muted-foreground">No executions match the filters.</p>}
            </Card>
          </div>
        )}
      </QueryBoundary>
      <Drawer open={!!id} onClose={() => navigate('/agents/executions')} title={`Execution ${id ?? ''}`}>
        {id && <ExecutionDetail id={id} />}
      </Drawer>
    </>
  );
}
