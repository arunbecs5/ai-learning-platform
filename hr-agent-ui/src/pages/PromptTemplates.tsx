import { useQuery } from '@tanstack/react-query';
import { agents } from '../api/endpoints';
import { Badge } from '../components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { PageHeader } from '../components/ui/PageHeader';
import { PlaceholderNotice } from '../components/ui/PlaceholderNotice';
import { QueryBoundary } from '../components/ui/QueryBoundary';

export function PromptTemplatesPage() {
  const query = useQuery({ queryKey: ['agents'], queryFn: agents });
  return (
    <>
      <PageHeader title="Prompt Templates" description="Prompts that steer each agent. Template storage and versioning are not available from the API yet." />
      <div className="space-y-4">
        <PlaceholderNotice title="Versioned prompt management">
          There is no prompt-template API yet, so nothing here can be edited or versioned. Planned: named templates per agent, version history, diff view, and a test-run against the Retrieval Playground. System prompts are currently defined in backend code.
        </PlaceholderNotice>
        <Card>
          <CardHeader><CardTitle>Agent descriptions (from GET /api/agents)</CardTitle><CardDescription>The closest real data available today: what each configured agent is described to do.</CardDescription></CardHeader>
          <CardContent>
            <QueryBoundary query={query} loadingLabel="Loading agents..." isEmpty={(d) => d.length === 0} empty={<p className="text-sm text-muted-foreground">No agents configured.</p>}>
              {(list) => (
                <ul className="divide-y divide-border">
                  {list.map((a) => (
                    <li key={String(a.id)} className="py-3 first:pt-0 last:pb-0">
                      <div className="flex items-center gap-2"><span className="text-sm font-medium">{a.name}</span><Badge variant={a.enabled ? 'success' : 'neutral'}>{a.enabled ? 'enabled' : 'disabled'}</Badge></div>
                      <p className="mt-1 text-sm text-muted-foreground">{a.description || 'No description provided.'}</p>
                    </li>
                  ))}
                </ul>
              )}
            </QueryBoundary>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
