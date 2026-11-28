import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Layers } from 'lucide-react';
import { listChunks } from '../../api/knowledge';
import type { DocChunk, Id, KnowledgeDocument } from '../../api/types';
import { cn, formatNumber } from '../../lib/utils';
import { truncate } from '../../lib/format';
import { Badge } from '../ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/Card';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/QueryBoundary';
import { LoadingState } from '../ui/LoadingState';
import { Select } from '../ui/Select';

/** Longest suffix of `prev` that is also a prefix of `cur` (>= 5 chars), searched up to 2000 chars. */
function detectOverlap(prev: string, cur: string): number {
  const max = Math.min(prev.length, cur.length, 2000);
  for (let k = max; k >= 5; k--) {
    if (prev.endsWith(cur.slice(0, k))) return k;
  }
  return 0;
}

export function ChunkBrowser({ knowledgeBaseId, documents }: { knowledgeBaseId: Id; documents: KnowledgeDocument[] }) {
  const [docId, setDocId] = useState<string>('');
  const [selected, setSelected] = useState<number>(0);

  useEffect(() => {
    if (!docId && documents.length > 0) setDocId(String(documents[0].id));
  }, [docId, documents]);
  useEffect(() => setSelected(0), [docId]);

  const query = useQuery({
    queryKey: ['kb', 'chunks', knowledgeBaseId, docId],
    queryFn: () => listChunks({ knowledge_base_id: knowledgeBaseId, document_id: docId }),
    enabled: !!docId,
  });

  const chunks = useMemo(() => [...(query.data ?? [])].sort((a, b) => a.index - b.index), [query.data]);
  const current: DocChunk | undefined = chunks[selected];
  const prev: DocChunk | undefined = selected > 0 ? chunks[selected - 1] : undefined;

  const overlapInfo = useMemo(() => {
    if (!current || !prev) return { chars: 0, source: 'none' as const };
    if (current.overlap_chars !== undefined) return { chars: Math.min(current.overlap_chars, current.content.length), source: 'api' as const };
    const d = detectOverlap(prev.content, current.content);
    return { chars: d, source: d > 0 ? ('detected' as const) : ('none' as const) };
  }, [current, prev]);

  if (documents.length === 0) {
    return <EmptyState icon={<Layers className="h-5 w-5" aria-hidden />} title="No documents" description="Upload a document to this knowledge base to see its chunks." />;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="chunk-doc" className="text-xs font-medium">
          Document
        </label>
        <Select id="chunk-doc" value={docId} onChange={(e) => setDocId(e.target.value)} className="max-w-sm">
          {documents.map((d) => (
            <option key={String(d.id)} value={String(d.id)}>
              {d.filename}
            </option>
          ))}
        </Select>
        {query.data && <Badge variant="neutral">{chunks.length} chunks</Badge>}
      </div>

      {query.isLoading ? (
        <LoadingState label="Loading chunks..." />
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : chunks.length === 0 ? (
        <EmptyState icon={<Layers className="h-5 w-5" aria-hidden />} title="No chunks for this document" description="The document may still be ingesting, or ingestion failed. Check the Pipeline view." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[320px_1fr]">
          <Card className="max-h-[560px] overflow-y-auto">
            <ul>
              {chunks.map((c, i) => (
                <li key={`${c.id}-${i}`}>
                  <button
                    type="button"
                    onClick={() => setSelected(i)}
                    className={cn('block w-full border-b border-border px-4 py-2.5 text-left hover:bg-muted/50', i === selected && 'bg-primary/5')}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium">Chunk #{c.index}</span>
                      <span className="tabular-nums text-muted-foreground">{formatNumber(c.char_count)} chars</span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{truncate(c.content, 140)}</p>
                  </button>
                </li>
              ))}
            </ul>
          </Card>

          {current && (
            <Card>
              <CardHeader actions={<Badge variant="primary">#{current.index}</Badge>}>
                <CardTitle>Chunk #{current.index}</CardTitle>
                <CardDescription>
                  {formatNumber(current.char_count)} characters ·{' '}
                  {current.token_count !== undefined ? `${formatNumber(current.token_count)} tokens` : `~${formatNumber(Math.ceil(current.char_count / 4))} tokens (estimate: chars / 4; API did not report tokens)`}
                  {current.start_char !== undefined && current.end_char !== undefined ? ` · source chars ${current.start_char}-${current.end_char}` : ''}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="whitespace-pre-wrap rounded-md border border-border bg-muted/30 p-3 text-sm leading-relaxed">
                  {overlapInfo.chars > 0 && <mark className="rounded bg-warning/25 px-0.5 text-foreground">{current.content.slice(0, overlapInfo.chars)}</mark>}
                  {current.content.slice(overlapInfo.chars)}
                </p>
                <div className="rounded-md border border-border p-3 text-xs">
                  <p className="font-medium">Overlap explanation</p>
                  {!prev ? (
                    <p className="mt-1 text-muted-foreground">This is the first chunk, so it has no previous chunk to overlap with.</p>
                  ) : overlapInfo.chars > 0 ? (
                    <p className="mt-1 text-muted-foreground">
                      The highlighted first <strong className="text-foreground">{overlapInfo.chars}</strong> characters repeat the end of chunk #{prev.index} ({overlapInfo.source === 'api' ? 'reported by the API' : 'detected by comparing the two chunks'}). Overlap keeps sentences that straddle a boundary retrievable from either chunk.
                    </p>
                  ) : (
                    <p className="mt-1 text-muted-foreground">No overlap with chunk #{prev.index} was reported or detected. The knowledge base may use zero overlap, or the splitter broke at a natural boundary.</p>
                  )}
                </div>
                {current.metadata !== undefined && current.metadata !== null && (
                  <pre className="max-h-40 overflow-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs">{JSON.stringify(current.metadata, null, 2)}</pre>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      )}
    </div>
  );
}
