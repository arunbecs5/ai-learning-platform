import { Link } from 'react-router-dom';
import type { AgentStep, ChatSource, ChatUsage, Id } from '../../api/types';
import { formatMs, isFallbackMode } from '../../lib/format';
import { formatNumber } from '../../lib/utils';
import { Badge } from '../ui/Badge';
import { FallbackWarning } from '../ui/FallbackWarning';
import { StatusBadge } from '../ui/StatusBadge';
import { StepTimeline, agentStepsToTimeline } from '../ui/StepTimeline';

export interface ExecutionViewProps {
  answer?: string;
  agent?: string;
  status?: string;
  mode?: string;
  provider?: string;
  model?: string;
  notice?: string;
  error?: string;
  sources: ChatSource[];
  usage?: Partial<ChatUsage>;
  steps: AgentStep[];
  executionId?: Id;
  linkToDetail?: boolean;
}

/** Answer + metadata + step timeline for one agent execution. */
export function ExecutionView(p: ExecutionViewProps) {
  const fallback = isFallbackMode(p.mode) || isFallbackMode(p.provider);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {p.agent && <Badge variant="primary">{p.agent}</Badge>}
        {p.status && <StatusBadge status={p.status} />}
        {p.mode && <Badge variant={fallback ? 'warning' : 'success'}>mode: {p.mode}</Badge>}
        {p.model && <Badge variant="neutral">{p.model}</Badge>}
        {p.executionId !== undefined && (p.linkToDetail ? <Link to={`/agents/executions/${p.executionId}`} className="text-xs text-primary hover:underline">execution {String(p.executionId)}</Link> : <span className="font-mono text-xs text-muted-foreground">execution {String(p.executionId)}</span>)}
      </div>
      {fallback && <FallbackWarning what="answers" reason={p.notice} />}
      {p.error && <p className="rounded-md border border-danger/30 bg-danger/10 p-2 text-xs text-danger">{p.error}</p>}
      {p.answer ? <p className="whitespace-pre-wrap text-sm leading-relaxed">{p.answer}</p> : <p className="text-sm text-muted-foreground">No answer text was returned.</p>}

      {p.sources.length > 0 && (
        <div>
          <p className="text-xs font-medium text-muted-foreground">Sources</p>
          <ul className="mt-1 space-y-0.5 text-xs">
            {p.sources.map((s, i) => (
              <li key={`${s.source}-${i}`}>{s.title}{s.source && s.source !== s.title ? <span className="font-mono text-muted-foreground"> ({s.source})</span> : null}</li>
            ))}
          </ul>
        </div>
      )}

      {p.usage && Object.keys(p.usage).length > 0 && (
        <dl className="flex flex-wrap gap-x-5 gap-y-1 border-t border-border pt-3 text-xs text-muted-foreground">
          <div><dt className="inline">Input: </dt><dd className="inline tabular-nums text-foreground">{formatNumber(p.usage.input_tokens)}</dd></div>
          <div><dt className="inline">Output: </dt><dd className="inline tabular-nums text-foreground">{formatNumber(p.usage.output_tokens)}</dd></div>
          <div><dt className="inline">Total: </dt><dd className="inline tabular-nums text-foreground">{formatNumber(p.usage.total_tokens)}</dd></div>
          <div><dt className="inline">Latency: </dt><dd className="inline tabular-nums text-foreground">{formatMs(p.usage.latency_ms)}</dd></div>
        </dl>
      )}

      <div className="border-t border-border pt-3">
        <p className="mb-3 text-xs font-medium text-muted-foreground">Execution steps</p>
        <StepTimeline items={agentStepsToTimeline(p.steps)} emptyLabel="The API returned no step trace for this execution." />
      </div>
    </div>
  );
}
