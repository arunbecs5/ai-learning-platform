import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Library } from 'lucide-react';
import { useKnowledgeBases } from '../api/hooks';
import { listDocuments } from '../api/knowledge';
import { ChunkBrowser } from '../components/knowledge/ChunkBrowser';
import { Card, CardContent } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState } from '../components/ui/QueryBoundary';
import { Select } from '../components/ui/Select';

export function ChunkExplorerPage() {
  const bases = useKnowledgeBases();
  const [kbId, setKbId] = useState('');

  useEffect(() => {
    if (!kbId && bases.data && bases.data.length > 0) setKbId(String(bases.data[0].id));
  }, [kbId, bases.data]);

  const docs = useQuery({ queryKey: ['kb', 'documents', kbId], queryFn: () => listDocuments(kbId), enabled: !!kbId });

  return (
    <>
      <PageHeader title="Chunk Explorer" description="See exactly how a document was split. Each chunk is embedded separately, and overlap keeps boundary sentences retrievable." />
      {bases.isLoading ? (
        <LoadingState label="Loading knowledge bases..." />
      ) : bases.isError ? (
        <ErrorState error={bases.error} onRetry={() => void bases.refetch()} />
      ) : !bases.data || bases.data.length === 0 ? (
        <EmptyState icon={<Library className="h-5 w-5" aria-hidden />} title="No knowledge bases" description="Create a knowledge base and upload a document first." />
      ) : (
        <div className="space-y-4">
          <Card>
            <CardContent className="flex flex-wrap items-center gap-3 py-3">
              <label htmlFor="chunk-kb" className="text-xs font-medium">Knowledge base</label>
              <Select id="chunk-kb" value={kbId} onChange={(e) => setKbId(e.target.value)} className="max-w-sm">
                {bases.data.map((b) => <option key={String(b.id)} value={String(b.id)}>{b.name}</option>)}
              </Select>
              {(() => {
                const kb = bases.data.find((b) => String(b.id) === kbId);
                return kb ? <span className="text-xs text-muted-foreground">{kb.chunk_strategy ?? 'strategy n/a'} · size {kb.chunk_size ?? 'n/a'} · overlap {kb.chunk_overlap ?? 'n/a'}</span> : null;
              })()}
            </CardContent>
          </Card>
          {docs.isLoading ? <LoadingState label="Loading documents..." /> : docs.isError ? <ErrorState error={docs.error} onRetry={() => void docs.refetch()} /> : kbId ? <ChunkBrowser key={kbId} knowledgeBaseId={kbId} documents={docs.data ?? []} /> : null}
        </div>
      )}
    </>
  );
}
