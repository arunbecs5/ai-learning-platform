import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Plug } from 'lucide-react';
import { errorMessage, isMissingEndpoint } from '../api/client';
import { useProviderInfo } from '../api/hooks';
import { testProvider } from '../api/platform';
import type { LlmProvider, ProviderTestResult } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { KeyValue } from '../components/ui/Field';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState } from '../components/ui/QueryBoundary';
import { StatusBadge } from '../components/ui/StatusBadge';
import { FallbackWarning } from '../components/ui/FallbackWarning';
import { formatMs, isFallbackMode } from '../lib/format';

function ProviderCard({ p, canTest }: { p: LlmProvider; canTest: boolean }) {
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const test = useMutation({
    mutationFn: () => testProvider(p.id),
    onSuccess: (r: ProviderTestResult) => setResult({ ok: r.ok ?? false, text: `${r.status}${r.latency_ms !== undefined ? ` · ${formatMs(r.latency_ms)}` : ''}${r.message ? ` · ${r.message}` : ''}` }),
    onError: (e) => setResult({ ok: false, text: isMissingEndpoint(e) ? 'Test endpoint (POST /api/providers/:id/test) is not available on this backend.' : errorMessage(e) }),
  });

  return (
    <Card>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/10 text-primary"><Plug className="h-4 w-4" aria-hidden /></span>
            <div><h3 className="text-sm font-semibold">{p.name}</h3>{p.kind && <p className="text-xs text-muted-foreground">{p.kind}</p>}</div>
          </div>
          <div className="flex gap-1.5">
            {p.configured !== undefined && <Badge variant={p.configured ? 'success' : 'warning'}>{p.configured ? 'configured' : 'not configured'}</Badge>}
            {p.status && <StatusBadge status={p.status} />}
          </div>
        </div>
        {isFallbackMode(p.mode) && <FallbackWarning what="responses" />}
        <KeyValue items={[
          { label: 'Mode', value: p.mode && <Badge variant={isFallbackMode(p.mode) ? 'warning' : 'success'}>{p.mode}</Badge> },
          { label: 'Chat model', value: p.chat_model && <span className="font-mono text-xs">{p.chat_model}</span> },
          { label: 'Embedding model', value: p.embedding_model && <span className="font-mono text-xs">{p.embedding_model}</span> },
          { label: 'Embedding dimensions', value: p.embedding_dimensions },
          { label: 'Base URL', value: p.base_url && <span className="break-all font-mono text-xs">{p.base_url}</span> },
        ]} />
        {p.last_error && <p className="rounded-md border border-danger/30 bg-danger/10 p-2 text-xs text-danger">Last error: {p.last_error}</p>}
        {p.notes.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">{p.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" disabled={!canTest || test.isPending} onClick={() => test.mutate()} title={canTest ? undefined : 'Requires GET /api/providers on the backend'}>
            {test.isPending ? 'Testing...' : 'Test connection'}
          </Button>
          {result && <span className={`text-xs ${result.ok ? 'text-success' : 'text-danger'}`}>{result.text}</span>}
        </div>
      </CardContent>
    </Card>
  );
}

export function LlmProvidersPage() {
  const info = useProviderInfo();
  return (
    <>
      <PageHeader title="LLM Providers" description="Chat and embedding providers the platform can call (OpenAI, Ollama, or demo-fallback). Credentials are never shown in the browser. Set LLM_PROVIDER in .env to choose preference." actions={<Button variant="outline" size="sm" onClick={info.refetch}>Refresh</Button>} />
      {info.source === 'derived' && <p className="mb-4 rounded-md border border-info/30 bg-info/10 p-2 text-xs text-info">GET /api/providers is not available yet. This entry is derived from the real values in /health and /api/dashboard.</p>}
      <p className="mb-4 text-xs text-muted-foreground">For local models: start Compose (includes Ollama), then pull once with <code className="font-mono">docker compose --profile ollama-pull run --rm ollama-pull</code>. After switching embedding providers, reindex affected knowledge bases.</p>
      {info.isLoading ? <LoadingState label="Loading providers..." /> : info.error ? <ErrorState error={info.error} onRetry={info.refetch} /> : info.providers.length === 0 ? (
        <EmptyState icon={<Plug className="h-5 w-5" aria-hidden />} title="No provider information available" description="Neither /api/providers nor /health returned provider details." />
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">{info.providers.map((p) => <ProviderCard key={String(p.id)} p={p} canTest={info.source === 'api'} />)}</div>
      )}
    </>
  );
}
