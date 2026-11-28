import type { ReactNode } from 'react';
import { AlertTriangle, PlugZap } from 'lucide-react';
import type { UseQueryResult } from '@tanstack/react-query';
import { errorMessage, isMissingEndpoint } from '../../api/client';
import { Button } from './Button';
import { EmptyState } from './EmptyState';
import { LoadingState } from './LoadingState';

export function ErrorState({ error, title, onRetry }: { error: unknown; title?: string; onRetry?: () => void }) {
  const missing = isMissingEndpoint(error);
  return (
    <EmptyState
      icon={missing ? <PlugZap className="h-5 w-5" aria-hidden /> : <AlertTriangle className="h-5 w-5" aria-hidden />}
      title={title ?? (missing ? 'Backend endpoint not available yet' : 'Could not load data')}
      description={errorMessage(error)}
      action={
        onRetry ? (
          <Button variant="outline" size="sm" onClick={onRetry}>
            Retry
          </Button>
        ) : undefined
      }
    />
  );
}

export interface QueryBoundaryProps<T> {
  query: UseQueryResult<T>;
  loadingLabel?: string;
  /** Return true when data is present but has nothing to show. */
  isEmpty?: (data: T) => boolean;
  empty?: ReactNode;
  children: (data: T) => ReactNode;
}

/** Standard loading / error / empty handling around a TanStack query. */
export function QueryBoundary<T>({ query, loadingLabel, isEmpty, empty, children }: QueryBoundaryProps<T>) {
  if (query.isLoading) return <LoadingState label={loadingLabel ?? 'Loading...'} />;
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data === undefined) return <>{empty ?? null}</>;
  if (isEmpty?.(query.data)) return <>{empty ?? null}</>;
  return <>{children(query.data)}</>;
}
