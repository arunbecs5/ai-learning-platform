import { useQuery } from '@tanstack/react-query';
import { Activity } from 'lucide-react';
import { usage } from '../api/endpoints';
import { Badge } from '../components/ui/Badge';
import { Card, CardHeader, CardTitle } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { formatCurrency, formatNumber } from '../lib/utils';

export function LlmUsagePage() {
  const { data, isLoading, isError, error } = useQuery({ queryKey: ['usage'], queryFn: usage });

  return (
    <>
      <PageHeader title="LLM Usage" description="Requests, tokens and cost grouped by agent, provider and model (from GET /api/usage)." />
      {isLoading ? (
        <LoadingState label="Loading usage…" />
      ) : isError ? (
        <EmptyState
          icon={<Activity className="h-5 w-5" aria-hidden />}
          title="Usage unavailable"
          description={error instanceof Error ? error.message : 'Could not reach the API.'}
        />
      ) : !data || data.length === 0 ? (
        <EmptyState
          icon={<Activity className="h-5 w-5" aria-hidden />}
          title="No usage recorded yet"
          description="Ask the agent a question from the dashboard to generate usage records."
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Usage by agent / model</CardTitle>
          </CardHeader>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-muted-foreground">
                <tr className="border-b border-border">
                  {['Agent', 'Provider', 'Model', 'Requests', 'Input tokens', 'Output tokens', 'Total tokens', 'Cost'].map((h, i) => (
                    <th key={h} scope="col" className={`px-5 py-2.5 font-medium ${i >= 3 ? 'text-right' : ''}`}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.map((row, i) => (
                  <tr key={`${row.agent_name}-${row.provider}-${row.model}-${i}`} className="border-b border-border last:border-0">
                    <td className="px-5 py-2.5 font-medium">{row.agent_name}</td>
                    <td className="px-5 py-2.5">
                      <Badge variant={row.provider === 'demo-fallback' ? 'warning' : 'primary'}>{row.provider}</Badge>
                    </td>
                    <td className="px-5 py-2.5 font-mono text-xs">{row.model}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{formatNumber(Number(row.requests))}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{formatNumber(Number(row.input_tokens))}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{formatNumber(Number(row.output_tokens))}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">{formatNumber(Number(row.total_tokens))}</td>
                    <td className="px-5 py-2.5 text-right tabular-nums">
                      {row.cost === null || row.cost === undefined ? '—' : formatCurrency(Number(row.cost))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
