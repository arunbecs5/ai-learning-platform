import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';
import { Card } from './Card';

export interface MetricCardProps {
  label: string;
  /** Pre-formatted value; pass null/undefined to show the "unavailable" state. */
  value: ReactNode | null | undefined;
  hint?: string;
  icon?: ReactNode;
  loading?: boolean;
  className?: string;
}

export function MetricCard({ label, value, hint, icon, loading, className }: MetricCardProps) {
  const unavailable = value === null || value === undefined || value === '';
  return (
    <Card className={cn('p-4', className)}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
        {icon ? <span className="text-muted-foreground" aria-hidden>{icon}</span> : null}
      </div>
      {loading ? (
        <div className="mt-3 h-8 w-24 animate-pulse rounded bg-muted" aria-label="Loading" />
      ) : (
        <p className={cn('mt-2 text-2xl font-semibold tabular-nums', unavailable && 'text-muted-foreground')}>
          {unavailable ? '—' : value}
        </p>
      )}
      <p className="mt-1 text-xs text-muted-foreground">
        {!loading && unavailable ? 'Not available from API' : hint}
      </p>
    </Card>
  );
}
