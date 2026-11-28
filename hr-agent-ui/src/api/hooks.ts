import { useQueries, useQuery } from '@tanstack/react-query';
import { dashboard, health } from './endpoints';
import { isMissingEndpoint } from './client';
import { listDocuments, listKnowledgeBases } from './knowledge';
import { listProviders } from './platform';
import type { KnowledgeDocument, LlmProvider } from './types';

export const useKnowledgeBases = () => useQuery({ queryKey: ['kb', 'bases'], queryFn: listKnowledgeBases });

/**
 * There is no global "list documents" endpoint, so documents are gathered per knowledge base
 * (GET /api/knowledge/bases/:id/documents) and flattened.
 */
export function useAllDocuments() {
  const bases = useKnowledgeBases();
  const results = useQueries({
    queries: (bases.data ?? []).map((b) => ({
      queryKey: ['kb', 'documents', b.id],
      queryFn: async (): Promise<KnowledgeDocument[]> =>
        (await listDocuments(b.id)).map((d) => ({ ...d, knowledge_base_id: d.knowledge_base_id ?? b.id, knowledge_base_name: d.knowledge_base_name ?? b.name })),
    })),
  });
  const documents = results.flatMap((r) => r.data ?? []);
  const firstError = results.find((r) => r.isError)?.error;
  return {
    bases,
    documents,
    isLoading: bases.isLoading || results.some((r) => r.isLoading),
    error: bases.error ?? firstError ?? null,
    partialError: bases.isSuccess && !!firstError,
    refetch: () => {
      void bases.refetch();
      results.forEach((r) => void r.refetch());
    },
  };
}

/**
 * Providers from GET /api/providers. If that route does not exist yet, a single provider entry is
 * derived from the real values in /health + /api/dashboard (flagged via `source`), never invented.
 */
export function useProviderInfo() {
  const providersQ = useQuery({ queryKey: ['providers'], queryFn: listProviders, retry: false });
  const missing = providersQ.isError && isMissingEndpoint(providersQ.error);
  const dashQ = useQuery({ queryKey: ['dashboard'], queryFn: dashboard });
  const healthQ = useQuery({ queryKey: ['health'], queryFn: health });

  const p = dashQ.data?.provider;
  const h = healthQ.data;
  let derived: LlmProvider[] = [];
  if (missing && (p || h)) {
    const configured = p?.openai_configured ?? (h as { openai_configured?: boolean } | undefined)?.openai_configured;
    derived = [
      {
        id: 'openai',
        name: 'OpenAI',
        kind: 'openai',
        configured,
        mode: p?.chat_mode ?? h?.chat_mode,
        chat_model: p?.chat_model ?? undefined,
        embedding_model: p?.embedding_model ?? undefined,
        embedding_dimensions: p?.embedding_dimensions ?? h?.embedding_dimensions,
        notes: [...new Set([...(p?.notes ?? []), ...(h?.notes ?? [])])],
        last_error: p?.openai_last_error ?? undefined,
      },
    ];
  }

  return {
    providers: providersQ.data ?? derived,
    source: providersQ.data ? ('api' as const) : derived.length ? ('derived' as const) : ('none' as const),
    isLoading: providersQ.isLoading || (missing && dashQ.isLoading && healthQ.isLoading),
    error: missing ? null : providersQ.error,
    providersMissing: missing,
    dashboard: dashQ.data,
    health: h,
    refetch: () => {
      void providersQ.refetch();
      void dashQ.refetch();
      void healthQ.refetch();
    },
  };
}
