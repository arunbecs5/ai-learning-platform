import { useQuery } from '@tanstack/react-query';
import { Database, HardDrive, Layers, Server, Zap, type LucideIcon } from 'lucide-react';
import { dashboard, health } from '../api/endpoints';
import type { Health } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { ErrorState } from '../components/ui/QueryBoundary';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { StatusIndicator, type Status } from '../components/ui/StatusIndicator';
import { rec } from '../api/normalize';
import { formatNumber } from '../lib/utils';

interface Conn {
  key: string;
  name: string;
  icon: LucideIcon;
  status: Status;
  label: string;
  details: string[];
}

/** Looks for a service flag in /health under `name`, `services.name` or `dependencies.name`. */
function lookup(h: Health | undefined, name: string): { found: boolean; ok?: boolean; detail?: string } {
  if (!h) return { found: false };
  const raw = h as Record<string, unknown>;
  const v = raw[name] ?? rec(raw.services)[name] ?? rec(raw.dependencies)[name] ?? rec(raw.checks)[name];
  if (v === undefined || v === null) return { found: false };
  if (typeof v === 'boolean') return { found: true, ok: v };
  if (typeof v === 'string') return { found: true, ok: ['ok', 'up', 'healthy', 'connected'].includes(v.toLowerCase()), detail: v };
  const r = rec(v);
  const s = r.status ?? r.ok ?? r.connected;
  const ok = typeof s === 'boolean' ? s : typeof s === 'string' ? ['ok', 'up', 'healthy', 'connected'].includes(s.toLowerCase()) : undefined;
  return { found: true, ok, detail: typeof r.detail === 'string' ? r.detail : typeof r.message === 'string' ? r.message : undefined };
}

const NOT_REPORTED = 'Not reported by GET /health. The backend does not currently expose this check.';

export function ExternalConnectionsPage() {
  const healthQ = useQuery({ queryKey: ['health'], queryFn: health, refetchInterval: 30_000 });
  const dashQ = useQuery({ queryKey: ['dashboard'], queryFn: dashboard });
  const h = healthQ.data;
  const provider = dashQ.data?.provider;

  const conns: Conn[] = [];
  if (h) {
    const db = lookup(h, 'postgres').found ? lookup(h, 'postgres') : lookup(h, 'database');
    conns.push({ key: 'pg', name: 'PostgreSQL', icon: Database, status: db.ok === undefined ? 'unknown' : db.ok ? 'ok' : 'error', label: db.ok === undefined ? 'unknown' : db.ok ? 'connected' : 'unreachable', details: [db.found ? `/health.database = ${String(db.ok)}` : NOT_REPORTED] });

    const q = lookup(h, 'qdrant');
    const qOk = q.ok ?? provider?.qdrant_connected;
    const cols = provider?.collections ?? [];
    conns.push({
      key: 'qd',
      name: 'Qdrant (vector DB)',
      icon: Layers,
      status: qOk === undefined ? 'unknown' : qOk ? 'ok' : 'warning',
      label: qOk === undefined ? 'unknown' : qOk ? 'connected' : 'not connected',
      details: [
        qOk === false ? 'Not connected: the backend may be using its in-memory vector fallback.' : qOk ? 'Vector search is served by Qdrant.' : NOT_REPORTED,
        ...(provider?.collection ? [`Default collection: ${provider.collection}`] : []),
        ...cols.map((c) => `${c.name}: ${c.exists ? `${formatNumber(c.points)} points, ${c.dimensions} dims` : 'does not exist'} (${c.embedding_mode})`),
      ],
    });

    for (const [name, label, icon] of [['minio', 'MinIO (object storage)', HardDrive], ['redis', 'Redis (cache / queue)', Zap]] as const) {
      const s = lookup(h, name);
      conns.push({ key: name, name: label, icon, status: !s.found || s.ok === undefined ? 'unknown' : s.ok ? 'ok' : 'error', label: !s.found ? 'not reported' : s.ok === undefined ? 'unknown' : s.ok ? 'connected' : 'unreachable', details: [s.found ? s.detail ?? `/health.${name} reported` : NOT_REPORTED] });
    }
  }

  const notes = [...(h?.notes ?? []), ...(provider?.notes ?? [])];
  const uniqueNotes = [...new Set(notes)];

  return (
    <>
      <PageHeader title="External Connections" description="Live status of the infrastructure behind the platform, read from GET /health and GET /api/dashboard. Anything the backend does not report is shown as unknown, never guessed." actions={<Button variant="outline" size="sm" onClick={() => { void healthQ.refetch(); void dashQ.refetch(); }}>Refresh</Button>} />
      {healthQ.isLoading ? (
        <LoadingState label="Checking connections..." />
      ) : healthQ.isError ? (
        <ErrorState error={healthQ.error} title="API unreachable" onRetry={() => void healthQ.refetch()} />
      ) : (
        <div className="space-y-4">
          <Card>
            <CardContent className="flex flex-wrap items-center gap-3">
              <Server className="h-4 w-4 text-muted-foreground" aria-hidden />
              <span className="text-sm font-medium">HR Agent API</span>
              <StatusIndicator status={h?.status === 'ok' ? 'ok' : 'warning'} label={h?.status ?? 'unknown'} />
              {h?.embedding_mode && <Badge variant={h.embedding_mode.includes('fallback') ? 'warning' : 'success'}>embeddings: {h.embedding_mode}</Badge>}
              {h?.chat_mode && <Badge variant={h.chat_mode.includes('fallback') ? 'warning' : 'success'}>chat: {h.chat_mode}</Badge>}
            </CardContent>
          </Card>
          <div className="grid gap-4 md:grid-cols-2">
            {conns.map((c) => {
              const Icon = c.icon;
              return (
                <Card key={c.key}>
                  <CardHeader actions={<StatusIndicator status={c.status} label={c.label} />}>
                    <CardTitle className="flex items-center gap-2"><Icon className="h-4 w-4 text-muted-foreground" aria-hidden />{c.name}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <ul className="space-y-1 text-xs text-muted-foreground">{c.details.map((d, i) => <li key={i}>{d}</li>)}</ul>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <Card>
            <CardHeader><CardTitle>Provider notes</CardTitle><CardDescription>Verbatim from /health and /api/dashboard.</CardDescription></CardHeader>
            <CardContent>
              {uniqueNotes.length === 0 ? <p className="text-sm text-muted-foreground">The API reported no notes.</p> : <ul className="list-disc space-y-1 pl-5 text-sm">{uniqueNotes.map((n) => <li key={n}>{n}</li>)}</ul>}
              {provider?.openai_last_error && <p className="mt-3 text-xs text-danger">Last OpenAI error: {provider.openai_last_error}</p>}
              {dashQ.isError && <p className="mt-3 text-xs text-warning">Dashboard endpoint unavailable; provider details are limited to /health.</p>}
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
