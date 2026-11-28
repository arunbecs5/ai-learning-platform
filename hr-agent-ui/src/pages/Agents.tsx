import { useQuery } from '@tanstack/react-query';
import { Bot } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '../components/ui/Button';
import { agents } from '../api/endpoints';
import { Badge } from '../components/ui/Badge';
import { Card, CardContent } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';

export function AgentsPage() {
  const { data, isLoading, isError, error } = useQuery({ queryKey: ['agents'], queryFn: agents });

  return (
    <>
      <PageHeader
        title="Agents"
        description="Agents configured on the platform (from GET /api/agents)."
        actions={
          <>
            <Link to="/agents/builder"><Button size="sm">Open builder</Button></Link>
            <Link to="/agents/executions"><Button size="sm" variant="outline">Executions</Button></Link>
          </>
        }
      />
      {isLoading ? (
        <LoadingState label="Loading agents…" />
      ) : isError ? (
        <EmptyState
          icon={<Bot className="h-5 w-5" aria-hidden />}
          title="Agents unavailable"
          description={error instanceof Error ? error.message : 'Could not reach the API.'}
        />
      ) : !data || data.length === 0 ? (
        <EmptyState icon={<Bot className="h-5 w-5" aria-hidden />} title="No agents configured" />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {data.map((agent) => (
            <Card key={agent.id}>
              <CardContent>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/10 text-primary">
                      <Bot className="h-4 w-4" aria-hidden />
                    </span>
                    <h3 className="text-sm font-semibold">{agent.name}</h3>
                  </div>
                  <Badge variant={agent.enabled ? 'success' : 'neutral'}>{agent.enabled ? 'Enabled' : 'Disabled'}</Badge>
                </div>
                <p className="mt-3 text-sm text-muted-foreground">{agent.description || 'No description provided.'}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
