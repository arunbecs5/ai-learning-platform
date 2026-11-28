import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, Bot, Boxes, FileSearch, Hash, MessageSquare, Search } from 'lucide-react';
import { errorMessage } from '../api/client';
import { useKnowledgeBases } from '../api/hooks';
import { searchRetrieval } from '../api/knowledge';
import type { AgentStep, RetrievalResponse } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { Field } from '../components/ui/Field';
import { FallbackWarning } from '../components/ui/FallbackWarning';
import { Input } from '../components/ui/Input';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { StepTimeline, agentStepsToTimeline } from '../components/ui/StepTimeline';
import { Textarea } from '../components/ui/Textarea';
import { formatMs, isFallbackMode } from '../lib/format';
import { cn, formatNumber } from '../lib/utils';

type StageState = 'done' | 'skipped' | 'missing';

interface Stage {
  key: string;
  title: string;
  icon: ReactNode;
  state: StageState;
  lines: string[];
}

function stepLatency(steps: AgentStep[], re: RegExp): number | undefined {
  return steps.find((s) => re.test(s.name) || re.test(s.type ?? ''))?.latency_ms;
}

/** Builds the pipeline strip strictly from fields present in the response. */
function buildStages(res: RetrievalResponse, mode: 'retrieval' | 'rag', query: string): Stage[] {
  const embedMs = res.embedding_latency_ms ?? stepLatency(res.steps, /embed/i);
  const searchMs = res.search_latency_ms ?? stepLatency(res.steps, /search|retriev/i);
  const embedKnown = res.embedding_mode || res.embedding_dimensions || embedMs !== undefined || res.steps.some((s) => /embed/i.test(s.name));
  const llmMs = stepLatency(res.steps, /llm|answer|generat/i);
  return [
    { key: 'query', title: 'Query', icon: <Search className="h-4 w-4" />, state: 'done', lines: [`"${query.length > 40 ? `${query.slice(0, 40)}...` : query}"`] },
    {
      key: 'embed',
      title: 'Embed',
      icon: <Hash className="h-4 w-4" />,
      state: embedKnown ? 'done' : 'missing',
      lines: embedKnown ? [res.embedding_mode ?? 'mode n/a', res.embedding_dimensions ? `${res.embedding_dimensions} dims` : 'dims n/a', formatMs(embedMs)] : ['not reported by API'],
    },
    {
      key: 'search',
      title: 'Vector search',
      icon: <Boxes className="h-4 w-4" />,
      state: 'done',
      lines: [res.collection ?? 'collection n/a', res.backend ? `backend: ${res.backend}` : 'backend n/a', formatMs(searchMs)],
    },
    { key: 'chunks', title: 'Chunks', icon: <FileSearch className="h-4 w-4" />, state: 'done', lines: [`${res.results.length} returned`] },
    mode === 'rag'
      ? {
          key: 'llm',
          title: 'LLM answer',
          icon: <Bot className="h-4 w-4" />,
          state: res.answer ? 'done' : 'missing',
          lines: res.answer ? [res.model ?? res.provider ?? 'model n/a', res.usage?.total_tokens !== undefined ? `${formatNumber(res.usage.total_tokens)} tokens` : 'tokens n/a', formatMs(llmMs)] : ['no answer returned'],
        }
      : { key: 'llm', title: 'LLM answer', icon: <MessageSquare className="h-4 w-4" />, state: 'skipped', lines: ['skipped (retrieval mode)'] },
  ];
}

function PipelineStrip({ stages }: { stages: Stage[] }) {
  return (
    <ol className="flex flex-wrap items-stretch gap-2">
      {stages.map((s, i) => (
        <li key={s.key} className="flex items-center gap-2">
          <div className={cn('min-w-[130px] rounded-md border p-3', s.state === 'done' ? 'border-success/40 bg-success/5' : s.state === 'skipped' ? 'border-border bg-muted/40 opacity-70' : 'border-warning/40 bg-warning/5')}>
            <div className="flex items-center gap-1.5 text-xs font-semibold">{s.icon}{s.title}</div>
            <div className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
              {s.lines.map((l, li) => <p key={li}>{l}</p>)}
            </div>
          </div>
          {i < stages.length - 1 && <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
        </li>
      ))}
    </ol>
  );
}

export function RetrievalPlaygroundPage() {
  const bases = useKnowledgeBases();
  const [query, setQuery] = useState('What is the late arrival grace period?');
  const [kb, setKb] = useState('');
  const [topK, setTopK] = useState(5);
  const [threshold, setThreshold] = useState(0);
  const [mode, setMode] = useState<'retrieval' | 'rag'>('retrieval');
  const [ranMode, setRanMode] = useState<'retrieval' | 'rag'>('retrieval');
  const [ranQuery, setRanQuery] = useState('');

  // API requires a knowledge_base_id — default to the first available KB.
  useEffect(() => {
    if (!kb && bases.data && bases.data.length > 0) {
      setKb(String(bases.data[0].id));
    }
  }, [bases.data, kb]);

  const search = useMutation({ mutationFn: searchRetrieval });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!query.trim() || !kb) return;
    setRanMode(mode);
    setRanQuery(query.trim());
    search.mutate({
      query: query.trim(),
      knowledge_base_id: kb,
      top_k: topK,
      score_threshold: threshold > 0 ? threshold : undefined,
      mode,
    });
  };

  const res = search.data;
  const embedFallback = isFallbackMode(res?.embedding_mode);
  const answerFallback = isFallbackMode(res?.provider) || isFallbackMode(res?.model);

  return (
    <>
      <PageHeader title="Retrieval Playground" description="Run a query through the retrieval pipeline. Choose retrieval for ranked chunks only, or RAG to also generate an answer from those chunks." />
      <div className="grid gap-4 xl:grid-cols-[360px_1fr]">
        <Card className="self-start">
          <CardContent>
            <form onSubmit={submit} className="space-y-4">
              <Field label="Query" htmlFor="rq"><Textarea id="rq" value={query} onChange={(e) => setQuery(e.target.value)} rows={3} /></Field>
              <Field label="Knowledge base" htmlFor="rkb" hint="Required — retrieval searches one knowledge base collection.">
                <Select id="rkb" value={kb} onChange={(e) => setKb(e.target.value)} disabled={!bases.data?.length}>
                  {!bases.data?.length && <option value="">Loading knowledge bases…</option>}
                  {bases.data?.map((b) => (
                    <option key={String(b.id)} value={String(b.id)}>
                      {b.name}
                    </option>
                  ))}
                </Select>
                {bases.isError && <p className="mt-1 text-xs text-danger">Could not load knowledge bases.</p>}
                {!bases.isLoading && !bases.isError && !bases.data?.length && (
                  <p className="mt-1 text-xs text-warning">Create a knowledge base and ingest documents first.</p>
                )}
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Top K" htmlFor="rk"><Input id="rk" type="number" min={1} max={50} value={topK} onChange={(e) => setTopK(Math.max(1, Number(e.target.value)))} /></Field>
                <Field label="Score threshold" htmlFor="rt"><Input id="rt" type="number" min={0} max={1} step={0.05} value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} /></Field>
              </div>
              <fieldset>
                <legend className="mb-1 text-xs font-medium">Mode</legend>
                <div className="flex gap-2">
                  {(['retrieval', 'rag'] as const).map((m) => (
                    <label key={m} className={cn('flex flex-1 cursor-pointer items-center justify-center rounded-md border px-3 py-2 text-sm', mode === m ? 'border-primary bg-primary/10 text-primary' : 'border-border')}>
                      <input type="radio" name="mode" value={m} checked={mode === m} onChange={() => setMode(m)} className="sr-only" />
                      {m === 'rag' ? 'RAG (answer)' : 'Retrieval only'}
                    </label>
                  ))}
                </div>
              </fieldset>
              <Button type="submit" disabled={search.isPending || !query.trim() || !kb} className="w-full">
                <Search className="h-4 w-4" aria-hidden />
                {search.isPending ? 'Running...' : 'Run'}
              </Button>
            </form>
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-4">
          {search.isError && <EmptyState title="Search failed" description={errorMessage(search.error)} />}
          {!res && !search.isError && !search.isPending && <EmptyState icon={<Search className="h-5 w-5" aria-hidden />} title="Run a query" description="The pipeline, ranked chunks and (in RAG mode) the generated answer appear here." />}
          {search.isPending && <p className="text-sm text-muted-foreground">Running pipeline...</p>}
          {res && (
            <>
              {embedFallback && <FallbackWarning reason={res.fallback_reason} />}
              {answerFallback && ranMode === 'rag' && <FallbackWarning what="answers" reason={res.notice} />}
              <Card>
                <CardHeader actions={res.latency_ms !== undefined ? <Badge variant="neutral">total {formatMs(res.latency_ms)}</Badge> : undefined}>
                  <CardTitle>Pipeline</CardTitle>
                  <CardDescription>Built from fields in the API response; stages the API did not report are flagged.</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  <PipelineStrip stages={buildStages(res, ranMode, ranQuery)} />
                  {res.steps.length > 0 && <StepTimeline items={agentStepsToTimeline(res.steps)} />}
                </CardContent>
              </Card>

              {ranMode === 'rag' && res.answer && (
                <Card>
                  <CardHeader><CardTitle>Generated answer</CardTitle></CardHeader>
                  <CardContent><p className="whitespace-pre-wrap text-sm leading-relaxed">{res.answer}</p></CardContent>
                </Card>
              )}

              <Card>
                <CardHeader><CardTitle>Retrieved chunks ({res.results.length})</CardTitle></CardHeader>
                {res.results.length === 0 ? (
                  <CardContent><p className="text-sm text-muted-foreground">No chunks matched{threshold > 0 ? ` at threshold ${threshold}` : ''}. Try lowering the threshold or rephrasing.</p></CardContent>
                ) : (
                  <ul className="divide-y divide-border">
                    {res.results.map((h, i) => (
                      <li key={`${h.id}-${i}`} className="space-y-1.5 p-4">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <Badge variant="primary">#{i + 1}</Badge>
                          <span className="font-medium">{h.document_name ?? 'unknown source'}</span>
                          {h.chunk_index !== undefined && <span className="text-muted-foreground">chunk {h.chunk_index}</span>}
                          <span className="ml-auto tabular-nums text-muted-foreground">score {h.score === undefined ? 'n/a' : h.score.toFixed(4)}</span>
                        </div>
                        {h.score !== undefined && <div className="h-1.5 rounded-full bg-muted"><div className="h-1.5 rounded-full bg-primary" style={{ width: `${Math.max(0, Math.min(1, h.score)) * 100}%` }} /></div>}
                        <p className="whitespace-pre-wrap text-sm text-muted-foreground">{h.content || '(no content returned)'}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </Card>
            </>
          )}
        </div>
      </div>
    </>
  );
}
