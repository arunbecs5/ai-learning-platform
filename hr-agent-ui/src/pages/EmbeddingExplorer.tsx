import { useState, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { errorMessage } from '../api/client';
import { compareEmbeddings, generateEmbedding } from '../api/knowledge';
import type { EmbeddingCompare, EmbeddingResult } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { FallbackWarning } from '../components/ui/FallbackWarning';
import { JsonViewer } from '../components/ui/JsonViewer';
import { PageHeader } from '../components/ui/PageHeader';
import { Textarea } from '../components/ui/Textarea';
import { formatMs, formatVector, isFallbackMode } from '../lib/format';
import { cn } from '../lib/utils';

const isFallback = (r: { mode?: string; provider?: string }) => isFallbackMode(r.mode) || isFallbackMode(r.provider);

function ModeBadge({ mode }: { mode?: string }) {
  if (!mode) return <Badge variant="neutral">mode not reported</Badge>;
  return <Badge variant={isFallbackMode(mode) ? 'warning' : 'success'}>{mode}</Badge>;
}

function VectorBars({ values }: { values: number[] }) {
  if (values.length === 0) return <p className="text-xs text-muted-foreground">No vector preview returned by the API.</p>;
  const max = Math.max(...values.map(Math.abs), 1e-9);
  return (
    <div className="relative flex h-16 gap-1" role="img" aria-label="First embedding dimensions">
      <div className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-border" aria-hidden />
      {values.map((v, i) => (
        <div key={i} className="relative h-full flex-1" title={`dim ${i}: ${v.toFixed(5)}`}>
          <div
            className={cn('absolute inset-x-0 rounded-sm', v >= 0 ? 'bg-primary/70' : 'bg-accent/70')}
            style={v >= 0 ? { bottom: '50%', height: `${(Math.abs(v) / max) * 50}%` } : { top: '50%', height: `${(Math.abs(v) / max) * 50}%` }}
          />
        </div>
      ))}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-0.5 text-sm font-medium">{value ?? '-'}</p>
    </div>
  );
}

function GenerateResult({ r }: { r: EmbeddingResult }) {
  return (
    <div className="space-y-4">
      {isFallback(r) && <FallbackWarning reason={r.fallback_reason} />}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <Stat label="Dimensions" value={r.dimensions ?? 'not reported'} />
        <Stat label="Mode" value={<ModeBadge mode={r.mode} />} />
        <Stat label="Model" value={r.model ?? 'not reported'} />
        <Stat label="Latency" value={formatMs(r.latency_ms)} />
      </div>
      <div>
        <p className="mb-1 text-xs font-medium">First {r.preview.length} dimensions</p>
        <VectorBars values={r.preview} />
        {r.preview.length > 0 && <p className="mt-2 break-all font-mono text-xs text-muted-foreground">[{formatVector(r.preview)}, ...]</p>}
      </div>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">Raw response</summary>
        <JsonViewer className="mt-2" value={r.raw} maxHeight="max-h-48" />
      </details>
    </div>
  );
}

function CompareResult({ r }: { r: EmbeddingCompare }) {
  const sim = r.similarity;
  return (
    <div className="space-y-4">
      {isFallback(r) && <FallbackWarning reason={r.fallback_reason} />}
      <div className="flex flex-wrap items-end gap-6">
        <div>
          <p className="text-xs text-muted-foreground">Cosine similarity</p>
          <p className="text-3xl font-semibold tabular-nums">{sim === undefined ? '-' : sim.toFixed(4)}</p>
        </div>
        <Stat label="Dimensions" value={r.dimensions ?? 'not reported'} />
        <Stat label="Mode" value={<ModeBadge mode={r.mode} />} />
        <Stat label="Model" value={r.model ?? 'not reported'} />
        <Stat label="Latency" value={formatMs(r.latency_ms)} />
      </div>
      {sim !== undefined && (
        <div className="h-2 w-full rounded-full bg-muted" role="img" aria-label={`Similarity ${sim.toFixed(2)}`}>
          <div className="h-2 rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(1, sim)) * 100}%` }} />
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <p className="mb-1 text-xs font-medium">Text A preview</p>
          <VectorBars values={r.a_preview} />
        </div>
        <div>
          <p className="mb-1 text-xs font-medium">Text B preview</p>
          <VectorBars values={r.b_preview} />
        </div>
      </div>
      <details>
        <summary className="cursor-pointer text-xs text-muted-foreground">Raw response</summary>
        <JsonViewer className="mt-2" value={r.raw} maxHeight="max-h-48" />
      </details>
    </div>
  );
}

export function EmbeddingExplorerPage() {
  const [text, setText] = useState('Employees may arrive up to 10 minutes late without penalty.');
  const [a, setA] = useState('What is the late arrival grace period?');
  const [b, setB] = useState('How many minutes late can I be before it is marked?');
  const gen = useMutation({ mutationFn: generateEmbedding });
  const cmp = useMutation({ mutationFn: ({ x, y }: { x: string; y: string }) => compareEmbeddings(x, y) });

  return (
    <>
      <PageHeader title="Embedding Explorer" description="Turn text into a vector, and compare two texts by cosine similarity. This is the core operation behind semantic search." />
      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Generate embedding</CardTitle>
            <CardDescription>POST /api/knowledge/embeddings/generate</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={4} aria-label="Text to embed" />
            <Button onClick={() => gen.mutate(text)} disabled={!text.trim() || gen.isPending}>{gen.isPending ? 'Generating...' : 'Generate embedding'}</Button>
            {gen.isError && <p className="text-sm text-danger">{errorMessage(gen.error)}</p>}
            {gen.data && <GenerateResult r={gen.data} />}
            {!gen.data && !gen.isError && !gen.isPending && <p className="text-xs text-muted-foreground">Results show dimensions, embedding mode, latency and a preview of the first values (full vectors are not rendered).</p>}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Compare two texts</CardTitle>
            <CardDescription>POST /api/knowledge/embeddings/compare</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Textarea value={a} onChange={(e) => setA(e.target.value)} rows={2} aria-label="Text A" />
            <Textarea value={b} onChange={(e) => setB(e.target.value)} rows={2} aria-label="Text B" />
            <Button onClick={() => cmp.mutate({ x: a, y: b })} disabled={!a.trim() || !b.trim() || cmp.isPending}>{cmp.isPending ? 'Comparing...' : 'Compare'}</Button>
            {cmp.isError && <p className="text-sm text-danger">{errorMessage(cmp.error)}</p>}
            {cmp.data && <CompareResult r={cmp.data} />}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
