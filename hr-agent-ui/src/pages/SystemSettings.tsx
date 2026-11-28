import { useQuery } from '@tanstack/react-query';
import { API_BASE } from '../api/client';
import { health } from '../api/endpoints';
import { Badge } from '../components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { KeyValue } from '../components/ui/Field';
import { PageHeader } from '../components/ui/PageHeader';
import { PlaceholderNotice } from '../components/ui/PlaceholderNotice';
import { StatusIndicator } from '../components/ui/StatusIndicator';

export function SystemSettingsPage() {
  const h = useQuery({ queryKey: ['health'], queryFn: health });
  return (
    <>
      <PageHeader title="System Settings" description="Read-only view of how this UI is wired and what the backend reports about itself." />
      <div className="space-y-4">
        <Card>
          <CardHeader><CardTitle>Frontend</CardTitle><CardDescription>Resolved at build time from Vite environment variables.</CardDescription></CardHeader>
          <CardContent>
            <KeyValue items={[
              { label: 'API base URL', value: <span className="font-mono text-xs">{API_BASE}</span> },
              { label: 'Override variable', value: <span className="font-mono text-xs">VITE_API_BASE_URL</span> },
              { label: 'Build mode', value: import.meta.env.MODE },
              { label: 'Environment', value: <Badge variant="warning">Demo / synthetic data</Badge> },
            ]} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader actions={<StatusIndicator status={h.isLoading ? 'loading' : h.isError ? 'error' : h.data?.status === 'ok' ? 'ok' : 'warning'} label={h.isError ? 'unreachable' : h.data?.status} />}>
            <CardTitle>Backend (GET /health)</CardTitle>
          </CardHeader>
          <CardContent>
            {h.isError ? <p className="text-sm text-danger">Could not reach the API.</p> : (
              <KeyValue items={[
                { label: 'Database', value: h.data?.database === undefined ? undefined : h.data.database ? 'connected' : 'not connected' },
                { label: 'Qdrant', value: h.data?.qdrant === undefined ? undefined : h.data.qdrant ? 'connected' : 'not connected' },
                { label: 'Chat mode', value: h.data?.chat_mode },
                { label: 'Embedding mode', value: h.data?.embedding_mode },
                { label: 'Embedding dimensions', value: h.data?.embedding_dimensions },
                { label: 'Collection', value: h.data?.collection && <span className="font-mono text-xs">{h.data.collection}</span> },
              ]} />
            )}
          </CardContent>
        </Card>
        <PlaceholderNotice title="Editable platform settings">
          Authentication, roles, data retention, rate limits and feature flags are not exposed by any API yet. This page will become editable once a settings endpoint exists.
        </PlaceholderNotice>
      </div>
    </>
  );
}
