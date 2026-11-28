import { Link } from 'react-router-dom';
import { ArrowRight, Lightbulb } from 'lucide-react';
import { LEARN_TOPICS, topicBySlug, type Diagram } from '../lib/learnContent';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/Card';
import { EmptyState } from '../components/ui/EmptyState';
import { PageHeader } from '../components/ui/PageHeader';
import { cn } from '../lib/utils';

const BOX_W = 150;
const BOX_H = 52;
const GAP = 34;

/** Simple left-to-right flow diagram rendered as SVG. */
function FlowDiagram({ diagram }: { diagram: Diagram }) {
  const n = diagram.nodes.length;
  const width = n * BOX_W + (n - 1) * GAP;
  return (
    <figure className="my-3 overflow-x-auto rounded-md border border-border bg-muted/30 p-4">
      <svg viewBox={`0 0 ${width} ${BOX_H + 4}`} style={{ minWidth: Math.min(width, 720) }} className="mx-auto block w-full max-w-4xl" role="img" aria-label={diagram.caption}>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
            <path d="M 0 0 L 10 5 L 0 10 z" fill="hsl(var(--muted-foreground))" />
          </marker>
        </defs>
        {diagram.nodes.map((label, i) => {
          const x = i * (BOX_W + GAP);
          const words = label.split(' ');
          const mid = Math.ceil(words.length / 2);
          const lines = label.length > 18 && words.length > 1 ? [words.slice(0, mid).join(' '), words.slice(mid).join(' ')] : [label];
          return (
            <g key={`${label}-${i}`}>
              <rect x={x} y={2} width={BOX_W} height={BOX_H} rx={8} fill="hsl(var(--surface))" stroke="hsl(var(--primary))" strokeWidth={1.5} />
              <text x={x + BOX_W / 2} y={2 + BOX_H / 2 - (lines.length - 1) * 7} textAnchor="middle" dominantBaseline="middle" fontSize={13} fontWeight={600} fill="hsl(var(--foreground))">
                {lines.map((l, li) => (
                  <tspan key={li} x={x + BOX_W / 2} dy={li === 0 ? 0 : 15}>
                    {l}
                  </tspan>
                ))}
              </text>
              {i < n - 1 && <line x1={x + BOX_W + 3} y1={2 + BOX_H / 2} x2={x + BOX_W + GAP - 3} y2={2 + BOX_H / 2} stroke="hsl(var(--muted-foreground))" strokeWidth={1.5} markerEnd="url(#arrow)" />}
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 text-center text-xs text-muted-foreground">{diagram.caption}</figcaption>
    </figure>
  );
}

export function LearningCenterPage({ topic }: { topic: string }) {
  const t = topicBySlug(topic);
  if (!t) return <EmptyState title="Unknown topic" description="That learning topic does not exist." />;

  return (
    <>
      <PageHeader title={t.title} description={t.intro} />
      <div className="mb-5 flex flex-wrap gap-1.5" aria-label="Learning topics">
        {LEARN_TOPICS.map((x) => (
          <Link key={x.slug} to={x.path} className={cn('rounded-full border px-3 py-1 text-xs font-medium', x.slug === t.slug ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground')}>
            {x.title}
          </Link>
        ))}
      </div>

      <div className="grid gap-4 xl:grid-cols-[1fr_300px]">
        <div className="space-y-4">
          {t.sections.map((s, i) => (
            <Card key={s.heading}>
              <CardHeader>
                <CardTitle>
                  <span className="mr-2 text-muted-foreground">{i + 1}.</span>
                  {s.heading}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm leading-relaxed">
                {s.paragraphs?.map((p, pi) => <p key={pi}>{p}</p>)}
                {s.diagram && <FlowDiagram diagram={s.diagram} />}
                {s.steps && (
                  <ol className="space-y-2">
                    {s.steps.map((st, si) => (
                      <li key={si} className="flex gap-3">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{si + 1}</span>
                        <span>{st}</span>
                      </li>
                    ))}
                  </ol>
                )}
                {s.bullets && <ul className="list-disc space-y-1 pl-5">{s.bullets.map((b, bi) => <li key={bi}>{b}</li>)}</ul>}
                {s.callout && (
                  <p className="flex gap-2 rounded-md border border-info/30 bg-info/10 p-3 text-xs text-info">
                    <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    {s.callout}
                  </p>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
        <aside className="self-start xl:sticky xl:top-4">
          <Card>
            <CardHeader><CardTitle>Try it on the platform</CardTitle></CardHeader>
            <ul className="divide-y divide-border">
              {t.tryIt.map((l) => (
                <li key={l.to}>
                  <Link to={l.to} className="group flex items-start justify-between gap-2 px-5 py-3 hover:bg-muted/50">
                    <span>
                      <span className="block text-sm font-medium text-primary">{l.label}</span>
                      <span className="block text-xs text-muted-foreground">{l.why}</span>
                    </span>
                    <ArrowRight className="mt-1 h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        </aside>
      </div>
    </>
  );
}
