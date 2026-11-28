import { AlertTriangle } from 'lucide-react';
import { cn } from '../../lib/utils';

/** Prominent notice shown whenever data was produced by the deterministic demo fallback, not a real model. */
export function FallbackWarning({ what = 'embeddings', reason, className }: { what?: string; reason?: string; className?: string }) {
  return (
    <div role="alert" className={cn('flex gap-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-xs text-warning', className)}>
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <div>
        <p className="font-semibold">Demo fallback: these {what} are NOT from a real model.</p>
        <p className="mt-0.5">
          They are generated deterministically (hash-based) so the pipeline can run without an OpenAI key. Similarity scores and rankings do not reflect true semantic meaning.
          {reason ? ` Reason: ${reason}` : ''}
        </p>
      </div>
    </div>
  );
}
