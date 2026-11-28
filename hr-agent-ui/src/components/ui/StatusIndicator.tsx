import { cn } from '../../lib/utils';

export type Status = 'ok' | 'warning' | 'error' | 'unknown' | 'loading';

const dot: Record<Status, string> = {
  ok: 'bg-success',
  warning: 'bg-warning',
  error: 'bg-danger',
  unknown: 'bg-muted-foreground/60',
  loading: 'bg-muted-foreground/60 animate-pulse',
};

export function StatusIndicator({ status, label, className }: { status: Status; label?: string; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-xs text-muted-foreground', className)}>
      <span className={cn('h-2 w-2 rounded-full', dot[status])} aria-hidden />
      {label ? <span>{label}</span> : <span className="sr-only">{status}</span>}
    </span>
  );
}
