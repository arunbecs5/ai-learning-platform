import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Database } from 'lucide-react';
import { listCollections, listPoints } from '../api/knowledge';
import type { VectorPoint } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardHeader, CardTitle, CardDescription } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { EmptyState } from '../components/ui/EmptyState';
import { FallbackWarning } from '../components/ui/FallbackWarning';
import { JsonViewer } from '../components/ui/JsonViewer';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState, QueryBoundary } from '../components/ui/QueryBoundary';
import { formatVector, isFallbackMode, truncate } from '../lib/format';
import { cn, formatNumber } from '../lib/utils';

const PAGE_SIZE = 20;

function payloadSummary(p: Record<string, unknown>): string {
  const text = p.content ?? p.text ?? p.chunk_text;
  if (typeof text === 'string') return truncate(text, 140);
  return truncate(JSON.stringify(p), 140);
}

function PointsPanel({ name, fallback }: { name: string; fallback: boolean }) {
  const [history, setHistory] = useState<Array<string | number | undefined>>([undefined]);
  const [open, setOpen] = useState<VectorPoint | null>(null);
  useEffect(() => setHistory([undefined]), [name]);
  const offset = history[history.length - 1];

  const query = useQuery({ queryKey: ['kb', 'points', name, offset], queryFn: () => listPoints(name, PAGE_SIZE, offset) });

  return (
    <Card>
      <CardHeader actions={<><Button size="sm" variant="outline" disabled={history.length <= 1} onClick={() => setHistory((h) => h.slice(0, -1))}>Previous</Button><Button size="sm" variant="outline" disabled={query.data?.next_offset === undefined || query.data?.next_offset === null} onClick={() => query.data?.next_offset !== undefined && setHistory((h) => [...h, query.data?.next_offset])}>Next</Button></>}>
        <CardTitle>Points in <span className="font-mono">{name}</span></CardTitle>
        <CardDescription>Showing payload and the first dimensions only; full vectors are intentionally not rendered.</CardDescription>
      </CardHeader>
      {fallback && <div className="p-4 pb-0"><FallbackWarning what="vectors in this collection" /></div>}
      {query.isLoading ? (
        <LoadingState label="Loading points..." />
      ) : query.isError ? (
        <div className="p-4"><ErrorState error={query.error} onRetry={() => void query.refetch()} /></div>
      ) : !query.data || query.data.points.length === 0 ? (
        <div className="p-4"><EmptyState icon={<Database className="h-5 w-5" aria-hidden />} title="No points in this collection" description="Ingest a document so its chunks are embedded and upserted." /></div>
      ) : (
        <DataTable
          rows={query.data.points}
          rowKey={(p) => p.id}
          onRowClick={setOpen}
          columns={[
            { key: 'id', header: 'Point id', cell: (p) => <span className="font-mono text-xs">{String(p.id)}</span> },
            { key: 'payload', header: 'Payload', cell: (p) => <span className="line-clamp-2 text-xs">{payloadSummary(p.payload)}</span> },
            { key: 'vec', header: 'Vector preview', cell: (p) => (p.preview.length ? <span className="font-mono text-xs text-muted-foreground">[{formatVector(p.preview.slice(0, 4))}, ...]</span> : <span className="text-xs text-muted-foreground">not returned</span>) },
            { key: 'dims', header: 'Dims', align: 'right', cell: (p) => p.vector_dims ?? '-' },
          ]}
        />
      )}
      <Drawer open={!!open} onClose={() => setOpen(null)} title={open ? `Point ${String(open.id)}` : 'Point'}>
        {open && (
          <div className="space-y-4">
            <JsonViewer label="Payload" value={open.payload} maxHeight="max-h-96" />
            {open.preview.length > 0 && <JsonViewer label={`Vector preview (first ${open.preview.length}${open.vector_dims ? ` of ${open.vector_dims}` : ''})`} value={open.preview} />}
          </div>
        )}
      </Drawer>
    </Card>
  );
}

export function VectorExplorerPage() {
  const collections = useQuery({ queryKey: ['kb', 'collections'], queryFn: listCollections });
  const [selected, setSelected] = useState('');

  useEffect(() => {
    if (!selected && collections.data && collections.data.length > 0) setSelected(collections.data[0].name);
  }, [selected, collections.data]);

  return (
    <>
      <PageHeader title="Vector Explorer" description="Browse the vector collections stored in Qdrant and inspect individual points with their payloads." />
      <QueryBoundary
        query={collections}
        loadingLabel="Loading collections..."
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon={<Database className="h-5 w-5" aria-hidden />} title="No vector collections" description="Collections are created when documents are first indexed." />}
      >
        {(list) => {
          const current = list.find((c) => c.name === selected);
          return (
            <div className="space-y-4">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {list.map((c) => (
                  <button key={c.name} type="button" onClick={() => setSelected(c.name)} className={cn('rounded-lg border bg-surface p-4 text-left shadow-card hover:border-primary/50', c.name === selected ? 'border-primary ring-1 ring-primary/40' : 'border-border')}>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-medium">{c.name}</span>
                      {c.exists === false && <Badge variant="warning">not created</Badge>}
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-1 text-xs text-muted-foreground">
                      <dt>Points</dt><dd className="text-right tabular-nums text-foreground">{formatNumber(c.points)}</dd>
                      <dt>Dimensions</dt><dd className="text-right tabular-nums text-foreground">{c.dimensions ?? '-'}</dd>
                      <dt>Distance</dt><dd className="text-right text-foreground">{c.distance ?? '-'}</dd>
                      <dt>Embedding mode</dt><dd className="text-right">{c.embedding_mode ? <Badge variant={isFallbackMode(c.embedding_mode) ? 'warning' : 'success'}>{c.embedding_mode}</Badge> : '-'}</dd>
                    </dl>
                  </button>
                ))}
              </div>
              {selected && <PointsPanel name={selected} fallback={isFallbackMode(current?.embedding_mode)} />}
            </div>
          );
        }}
      </QueryBoundary>
    </>
  );
}
