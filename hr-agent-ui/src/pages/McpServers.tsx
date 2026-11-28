import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { HeartPulse, Server } from 'lucide-react';
import { errorMessage } from '../api/client';
import { checkMcpHealth, listMcpServers } from '../api/platform';
import type { McpHealth, McpServer } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { QueryBoundary } from '../components/ui/QueryBoundary';
import { StatusBadge } from '../components/ui/StatusBadge';
import { formatDate, formatMs } from '../lib/format';

type HealthState = { loading?: boolean; result?: McpHealth; error?: string; at: string };

function ServerCard({ server }: { server: McpServer }) {
  const [health, setHealth] = useState<HealthState | null>(null);
  const check = useMutation({
    mutationFn: () => checkMcpHealth(server.id),
    onMutate: () => setHealth({ loading: true, at: new Date().toISOString() }),
    onSuccess: (result) => setHealth({ result, at: new Date().toISOString() }),
    onError: (e) => setHealth({ error: errorMessage(e), at: new Date().toISOString() }),
  });

  const status = health?.result?.status ?? server.status;
  return (
    <Card>
      <CardContent className="space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/10 text-primary"><Server className="h-4 w-4" aria-hidden /></span>
            <div>
              <h3 className="text-sm font-semibold">{server.name}</h3>
              {server.transport && <p className="text-xs text-muted-foreground">{server.transport}</p>}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {server.enabled === false && <Badge variant="neutral">disabled</Badge>}
            <StatusBadge status={status ?? 'unchecked'} />
          </div>
        </div>
        {server.description && <p className="text-sm text-muted-foreground">{server.description}</p>}
        {server.url && <p className="break-all font-mono text-xs text-muted-foreground">{server.url}</p>}
        <p className="text-xs text-muted-foreground">
          {server.tools.length} tool{server.tools.length === 1 ? '' : 's'} registered
          {server.tools.length > 0 && <> · <Link to="/integrations/tools" className="text-primary hover:underline">view in Tools Registry</Link></>}
          {server.last_checked_at ? ` · last checked ${formatDate(server.last_checked_at)}` : ''}
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <Button size="sm" variant="outline" onClick={() => check.mutate()} disabled={check.isPending}>
            <HeartPulse className="h-3.5 w-3.5" aria-hidden /> {check.isPending ? 'Checking...' : 'Check health'}
          </Button>
          {health && !health.loading && (
            <span className="text-xs">
              {health.error ? (
                <span className="text-danger">{health.error}</span>
              ) : (
                <span className="text-muted-foreground">
                  {health.result?.status}
                  {health.result?.latency_ms !== undefined && ` · ${formatMs(health.result.latency_ms)}`}
                  {health.result?.tools_count !== undefined && ` · ${health.result.tools_count} tools`}
                  {health.result?.message && ` · ${health.result.message}`}
                </span>
              )}
            </span>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function McpServersPage() {
  const query = useQuery({ queryKey: ['mcp', 'servers'], queryFn: listMcpServers });
  return (
    <>
      <PageHeader title="MCP Servers" description="Model Context Protocol servers that expose tools to agents. Run a health check to verify a server is reachable." actions={<Button variant="outline" size="sm" onClick={() => void query.refetch()}>Refresh</Button>} />
      <QueryBoundary
        query={query}
        loadingLabel="Loading MCP servers..."
        isEmpty={(d) => d.length === 0}
        empty={<EmptyState icon={<Server className="h-5 w-5" aria-hidden />} title="No MCP servers registered" description="The backend returned an empty list from GET /api/mcp/servers." />}
      >
        {(servers) => <div className="grid gap-4 lg:grid-cols-2">{servers.map((s) => <ServerCard key={String(s.id)} server={s} />)}</div>}
      </QueryBoundary>
    </>
  );
}
