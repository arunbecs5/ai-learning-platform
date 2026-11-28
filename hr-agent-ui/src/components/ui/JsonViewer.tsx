import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '../../lib/utils';

export function JsonViewer({ value, label, className, maxHeight = 'max-h-64' }: { value: unknown; label?: string; className?: string; maxHeight?: string }) {
  const [copied, setCopied] = useState(false);
  if (value === undefined) return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <div className={cn('rounded-md border border-border bg-muted/40', className)}>
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5">
        <span className="text-xs font-medium text-muted-foreground">{label ?? 'JSON'}</span>
        <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" aria-label="Copy to clipboard">
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className={cn('overflow-auto p-3 font-mono text-xs leading-relaxed', maxHeight)}>{text}</pre>
    </div>
  );
}
