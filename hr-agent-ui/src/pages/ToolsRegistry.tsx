import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Wrench } from 'lucide-react';
import { listMcpServers } from '../api/platform';
import type { McpTool } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Card } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { Drawer } from '../components/ui/Drawer';
import { EmptyState } from '../components/ui/EmptyState';
import { Input } from '../components/ui/Input';
import { JsonViewer } from '../components/ui/JsonViewer';
import { PageHeader } from '../components/ui/PageHeader';
import { QueryBoundary } from '../components/ui/QueryBoundary';
import { Select } from '../components/ui/Select';
import { truncate } from '../lib/format';

export function ToolsRegistryPage() {
  const query = useQuery({ queryKey: ['mcp', 'servers'], queryFn: listMcpServers });
  const [search, setSearch] = useState('');
  const [server, setServer] = useState('all');
  const [open, setOpen] = useState<McpTool | null>(null);

  const tools = useMemo(() => (query.data ?? []).flatMap((s) => s.tools), [query.data]);
  const serverNames = useMemo(() => [...new Set(tools.map((t) => t.server_name))], [tools]);
  const rows = tools.filter((t) => (server === 'all' || t.server_name === server) && `${t.name} ${t.description ?? ''}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <>
      <PageHeader title="Tools Registry" description="All tools exposed by registered MCP servers, flattened into one catalog agents can call." />
      <QueryBoundary
        query={query}
        loadingLabel="Loading tools..."
        isEmpty={() => tools.length === 0}
        empty={<EmptyState icon={<Wrench className="h-5 w-5" aria-hidden />} title="No tools registered" description="No MCP server returned any tools from GET /api/mcp/servers." />}
      >
        {() => (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2">
              <Input placeholder="Search tools" value={search} onChange={(e) => setSearch(e.target.value)} className="max-w-xs" aria-label="Search tools" />
              <Select value={server} onChange={(e) => setServer(e.target.value)} className="w-52" aria-label="Filter by server">
                <option value="all">All servers</option>
                {serverNames.map((n) => <option key={n}>{n}</option>)}
              </Select>
              <Badge variant="neutral" className="self-center">{rows.length} of {tools.length} tools</Badge>
            </div>
            <Card>
              <DataTable
                rows={rows}
                rowKey={(t, i) => `${t.server_id}-${t.name}-${i}`}
                onRowClick={setOpen}
                columns={[
                  { key: 'name', header: 'Tool', cell: (t) => <span className="font-mono text-xs font-medium">{t.name}</span> },
                  { key: 'server', header: 'Server', cell: (t) => <Badge variant="primary">{t.server_name}</Badge> },
                  { key: 'desc', header: 'Description', cell: (t) => <span className="text-xs text-muted-foreground">{t.description ? truncate(t.description, 140) : '-'}</span> },
                  { key: 'schema', header: 'Input schema', cell: (t) => <span className="text-xs text-muted-foreground">{t.input_schema ? 'view' : 'not reported'}</span> },
                ]}
              />
              {rows.length === 0 && <p className="px-5 py-6 text-center text-sm text-muted-foreground">No tools match the filters.</p>}
            </Card>
          </div>
        )}
      </QueryBoundary>
      <Drawer open={!!open} onClose={() => setOpen(null)} title={open ? open.name : 'Tool'}>
        {open && (
          <div className="space-y-4">
            <p className="text-sm text-muted-foreground">{open.description || 'No description provided.'}</p>
            <p className="text-xs">Server: <strong>{open.server_name}</strong></p>
            {open.input_schema !== undefined ? <JsonViewer label="Input schema" value={open.input_schema} maxHeight="max-h-96" /> : <p className="text-xs text-muted-foreground">The API did not report an input schema.</p>}
          </div>
        )}
      </Drawer>
    </>
  );
}
