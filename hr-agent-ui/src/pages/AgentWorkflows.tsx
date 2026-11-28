import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { GitBranch } from 'lucide-react';
import { listWorkflows } from '../api/agents';
import { Button } from '../components/ui/Button';
import { Card, CardContent } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { QueryBoundary } from '../components/ui/QueryBoundary';
import { StatusBadge } from '../components/ui/StatusBadge';
import { formatDate } from '../lib/format';

export function AgentWorkflowsPage() {
  const query = useQuery({ queryKey: ['workflows'], queryFn: listWorkflows });
  return (
    <>
      <PageHeader
        title="Agent Workflows"
        description="Saved multi-step agent workflows (GET /api/workflows). Open one in the builder to edit or execute it."
        actions={<Link to="/agents/builder"><Button size="sm">Open builder</Button></Link>}
      />
      <QueryBoundary
        query={query}
        loadingLabel="Loading workflows..."
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            icon={<GitBranch className="h-5 w-5" aria-hidden />}
            title="No workflows saved yet"
            description="Open the Agent Builder, adjust the HR Supervisor template and save it to create the first workflow."
            action={<Link to="/agents/builder"><Button size="sm">Open builder</Button></Link>}
          />
        }
      >
        {(workflows) => (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {workflows.map((w, i) => (
              <Card key={String(w.id ?? i)}>
                <CardContent className="space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="flex h-8 w-8 items-center justify-center rounded-md bg-primary/10 text-primary"><GitBranch className="h-4 w-4" aria-hidden /></span>
                      <h3 className="text-sm font-semibold">{w.name}</h3>
                    </div>
                    {w.status && <StatusBadge status={w.status} />}
                  </div>
                  <p className="text-sm text-muted-foreground">{w.description || 'No description provided.'}</p>
                  <p className="text-xs text-muted-foreground">{w.nodes.length} nodes · {w.edges.length} edges{w.updated_at || w.created_at ? ` · updated ${formatDate(w.updated_at ?? w.created_at)}` : ''}</p>
                  {w.nodes.length > 0 && <p className="line-clamp-2 text-xs text-muted-foreground">{w.nodes.map((n) => n.label).join(' > ')}</p>}
                  <Link to={`/agents/builder${w.id !== undefined ? `?workflow=${w.id}` : ''}`}><Button size="sm" variant="outline">Open in builder</Button></Link>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </QueryBoundary>
    </>
  );
}
