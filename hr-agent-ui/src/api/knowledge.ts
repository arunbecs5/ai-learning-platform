import { del, get, patch, post, postForm } from './client';
import { asList, bool, id, num, numArray, pick, rec, str, type Raw } from './normalize';
import { normAgentStep } from './agents';
import type {
  DocChunk,
  EmbeddingCompare,
  EmbeddingResult,
  Id,
  IngestionJob,
  KnowledgeBase,
  KnowledgeBaseInput,
  KnowledgeDocument,
  RetrievalHit,
  RetrievalRequest,
  RetrievalResponse,
  StageInfo,
  VectorCollection,
  VectorPoint,
} from './types';

/* ----------------------------- normalizers ----------------------------- */

export function normKb(r: Raw, i = 0): KnowledgeBase {
  return {
    id: id(r.id, `kb-${i}`),
    name: str(pick(r, 'name', 'title')) ?? `Knowledge base ${r.id ?? i}`,
    description: str(r.description),
    chunk_strategy: str(pick(r, 'chunk_strategy', 'chunking_strategy', 'strategy')),
    chunk_size: num(pick(r, 'chunk_size', 'chunk_size_chars')),
    chunk_overlap: num(pick(r, 'chunk_overlap', 'overlap', 'chunk_overlap_chars')),
    embedding_model: str(pick(r, 'embedding_model', 'embedding')),
    embedding_mode: str(r.embedding_mode),
    embedding_dimensions: num(pick(r, 'embedding_dimensions', 'dimensions')),
    collection: str(pick(r, 'collection', 'collection_name', 'qdrant_collection')),
    document_count: num(pick(r, 'document_count', 'documents_count', 'documents')),
    chunk_count: num(pick(r, 'chunk_count', 'chunks_count', 'chunks')),
    vector_count: num(pick(r, 'vector_count', 'vectors_count', 'points_count')),
    status: str(r.status),
    created_at: str(r.created_at),
    updated_at: str(r.updated_at),
  };
}

function normStages(v: unknown): StageInfo[] {
  const list: Array<[string | undefined, Raw]> = Array.isArray(v)
    ? v.map((s) => [undefined, rec(s)] as [string | undefined, Raw])
    : Object.entries(rec(v)).map(([k, s]) => [k, typeof s === 'string' ? { status: s } : rec(s)] as [string, Raw]);
  return list.map(([key, s], i) => ({
    name: str(pick(s, 'name', 'stage', 'step')) ?? key ?? `stage-${i + 1}`,
    status: str(s.status) ?? 'unknown',
    started_at: str(s.started_at),
    finished_at: str(pick(s, 'finished_at', 'completed_at')),
    duration_ms: num(pick(s, 'duration_ms', 'latency_ms')),
    message: str(pick(s, 'message', 'detail')),
    error: str(s.error),
    details: pick(s, 'details', 'metadata', 'output'),
  }));
}

export function normJob(raw: unknown): IngestionJob {
  const r = rec(raw);
  return {
    id: id(r.id, 'job'),
    document_id: pick(r, 'document_id') as Id | undefined,
    knowledge_base_id: pick(r, 'knowledge_base_id', 'kb_id') as Id | undefined,
    document_name: str(pick(r, 'document_name', 'filename')),
    status: str(r.status) ?? 'unknown',
    current_stage: str(pick(r, 'current_stage', 'stage')),
    stages: normStages(pick(r, 'stages', 'steps')),
    error: str(pick(r, 'error', 'error_message')),
    attempts: num(pick(r, 'attempts', 'retries')),
    created_at: str(r.created_at),
    updated_at: str(r.updated_at),
    raw,
  };
}

export function normDoc(r: Raw, i = 0): KnowledgeDocument {
  const jobObj = pick(r, 'latest_job', 'job', 'ingestion_job');
  const latest = jobObj && typeof jobObj === 'object' ? normJob(jobObj) : undefined;
  const jobId = pick(r, 'job_id', 'latest_job_id', 'ingestion_job_id') ?? latest?.id;
  return {
    id: id(r.id, `doc-${i}`),
    knowledge_base_id: pick(r, 'knowledge_base_id', 'kb_id') as Id | undefined,
    knowledge_base_name: str(r.knowledge_base_name),
    filename: str(pick(r, 'filename', 'file_name', 'name', 'title')) ?? `document ${r.id ?? i}`,
    content_type: str(pick(r, 'content_type', 'mime_type')),
    size_bytes: num(pick(r, 'size_bytes', 'size', 'file_size')),
    status: str(r.status),
    chunk_count: num(pick(r, 'chunk_count', 'chunks_count', 'chunks')),
    error: str(pick(r, 'error', 'error_message')),
    job_id: typeof jobId === 'string' || typeof jobId === 'number' ? jobId : undefined,
    latest_job: latest,
    created_at: str(pick(r, 'created_at', 'uploaded_at')),
    updated_at: str(r.updated_at),
  };
}

export function normChunk(r: Raw, i = 0): DocChunk {
  const content = str(pick(r, 'content', 'text', 'chunk_text')) ?? '';
  return {
    id: id(r.id, `chunk-${i}`),
    document_id: pick(r, 'document_id') as Id | undefined,
    knowledge_base_id: pick(r, 'knowledge_base_id', 'kb_id') as Id | undefined,
    index: num(pick(r, 'chunk_index', 'index', 'position', 'ordinal')) ?? i,
    content,
    char_count: num(pick(r, 'char_count', 'characters', 'length')) ?? content.length,
    token_count: num(pick(r, 'token_count', 'tokens')),
    overlap_chars: num(pick(r, 'overlap_chars', 'overlap_with_previous', 'overlap')),
    start_char: num(pick(r, 'start_char', 'start_offset', 'start')),
    end_char: num(pick(r, 'end_char', 'end_offset', 'end')),
    metadata: r.metadata,
  };
}

function normEmbedding(raw: unknown): EmbeddingResult {
  const r = rec(raw);
  const vec = numArray(pick(r, 'embedding', 'vector', 'values'));
  const preview = numArray(pick(r, 'preview', 'embedding_preview', 'vector_preview'));
  const dims = num(pick(r, 'dimensions', 'dims', 'dimension')) ?? (vec.length || undefined);
  return {
    dimensions: dims,
    mode: str(pick(r, 'mode', 'embedding_mode')),
    provider: str(r.provider),
    model: str(pick(r, 'model', 'embedding_model')),
    latency_ms: num(pick(r, 'latency_ms', 'duration_ms')),
    preview: (preview.length ? preview : vec).slice(0, 16),
    fallback_reason: str(r.fallback_reason),
    raw,
  };
}

function normCompare(raw: unknown): EmbeddingCompare {
  const r = rec(raw);
  const a = rec(pick(r, 'a', 'text_a', 'first'));
  const b = rec(pick(r, 'b', 'text_b', 'second'));
  const prev = (x: Raw, ...keys: string[]) => numArray(pick(x, 'preview', 'embedding_preview', 'embedding', 'vector', ...keys)).slice(0, 16);
  return {
    similarity: num(pick(r, 'cosine_similarity', 'similarity', 'score')),
    dimensions: num(pick(r, 'dimensions', 'dims')),
    mode: str(pick(r, 'mode', 'embedding_mode')),
    provider: str(r.provider),
    model: str(pick(r, 'model', 'embedding_model')),
    latency_ms: num(pick(r, 'latency_ms', 'duration_ms')),
    a_preview: prev(a).length ? prev(a) : prev(r, 'a_preview'),
    b_preview: prev(b).length ? prev(b) : numArray(pick(r, 'b_preview')).slice(0, 16),
    fallback_reason: str(r.fallback_reason),
    raw,
  };
}

function normCollection(r: Raw): VectorCollection {
  return {
    name: str(pick(r, 'name', 'collection')) ?? 'unknown',
    points: num(pick(r, 'points', 'points_count', 'vectors_count', 'count')),
    dimensions: num(pick(r, 'dimensions', 'vector_size', 'size')),
    distance: str(pick(r, 'distance', 'metric')),
    embedding_mode: str(r.embedding_mode),
    exists: bool(r.exists),
    status: str(r.status),
  };
}

function normPoint(r: Raw, i: number): VectorPoint {
  const vec = numArray(pick(r, 'vector', 'embedding'));
  const prev = numArray(pick(r, 'vector_preview', 'preview'));
  return {
    id: id(r.id, `point-${i}`),
    payload: rec(r.payload),
    preview: (prev.length ? prev : vec).slice(0, 8),
    vector_dims: num(pick(r, 'vector_dims', 'dimensions')) ?? (vec.length || undefined),
    score: num(r.score),
  };
}

function normHit(r: Raw, i: number): RetrievalHit {
  const payload = rec(r.payload);
  const meta = rec(pick(r, 'metadata') ?? payload);
  return {
    id: id(r.id, `hit-${i}`),
    score: num(pick(r, 'score', 'similarity', 'distance')),
    content: str(pick(r, 'content', 'text', 'chunk_text')) ?? str(pick(payload, 'content', 'text')) ?? '',
    document_id: pick(r, 'document_id') as Id | undefined ?? (pick(meta, 'document_id') as Id | undefined),
    document_name: str(pick(r, 'document_name', 'filename', 'title', 'source')) ?? str(pick(meta, 'filename', 'title', 'source', 'document_name')),
    chunk_index: num(pick(r, 'chunk_index', 'index')) ?? num(pick(meta, 'chunk_index')),
    metadata: pick(r, 'metadata', 'payload'),
  };
}

function normRetrieval(raw: unknown): RetrievalResponse {
  const r = rec(raw);
  const emb = rec(pick(r, 'embedding'));
  return {
    query: str(r.query),
    mode: str(r.mode),
    results: asList(pick(r, 'results', 'chunks', 'hits', 'matches'), 'results').map(normHit),
    answer: str(pick(r, 'answer', 'response')),
    embedding_mode: str(pick(emb, 'mode', 'embedding_mode') ?? r.embedding_mode),
    embedding_model: str(pick(emb, 'model') ?? r.embedding_model),
    embedding_dimensions: num(pick(emb, 'dimensions') ?? r.embedding_dimensions),
    embedding_latency_ms: num(pick(emb, 'latency_ms') ?? r.embedding_latency_ms),
    search_latency_ms: num(pick(r, 'search_latency_ms', 'retrieval_latency_ms')),
    latency_ms: num(pick(r, 'latency_ms', 'total_latency_ms')),
    collection: str(r.collection),
    backend: str(r.backend),
    fallback_reason: str(r.fallback_reason),
    provider: str(r.provider),
    model: str(pick(r, 'model', 'chat_model')),
    usage: rec(r.usage) as RetrievalResponse['usage'],
    notice: str(r.notice),
    steps: asList(r.steps, 'steps').map(normAgentStep),
    raw,
  };
}

/* ------------------------------- endpoints ------------------------------ */

const KB = '/api/knowledge';

export const listKnowledgeBases = async () => asList(await get<unknown>(`${KB}/bases`), 'bases', 'knowledge_bases').map(normKb);
export const getKnowledgeBase = async (kbId: Id) => normKb(rec(await get<unknown>(`${KB}/bases/${kbId}`)));
export const createKnowledgeBase = async (body: KnowledgeBaseInput) => normKb(rec(await post<unknown>(`${KB}/bases`, body)));
export const updateKnowledgeBase = async (kbId: Id, body: Partial<KnowledgeBaseInput>) =>
  normKb(rec(await patch<unknown>(`${KB}/bases/${kbId}`, body)));
export const deleteKnowledgeBase = (kbId: Id) => del(`${KB}/bases/${kbId}`);

export const listDocuments = async (kbId: Id) =>
  asList(await get<unknown>(`${KB}/bases/${kbId}/documents`), 'documents').map((d, i) => {
    const doc = normDoc(d, i);
    return doc.knowledge_base_id === undefined ? { ...doc, knowledge_base_id: kbId } : doc;
  });
export const getDocument = async (docId: Id) => normDoc(rec(await get<unknown>(`${KB}/documents/${docId}`)));

/**
 * Uploads one file per request. The file is appended under both `file` and `files` so either
 * FastAPI signature (`UploadFile` or `list[UploadFile]`) accepts it; unknown form fields are ignored.
 */
export async function uploadDocument(kbId: Id, file: File): Promise<KnowledgeDocument> {
  const form = new FormData();
  form.append('file', file);
  form.append('files', file);
  const res = rec(await postForm<unknown>(`${KB}/bases/${kbId}/documents`, form));
  const first = asList(pick(res, 'documents', 'items'))[0];
  return normDoc(first ?? res);
}

export const getJob = async (jobId: Id) => normJob(await get<unknown>(`${KB}/jobs/${jobId}`));
export const retryJob = async (jobId: Id) => normJob(await post<unknown>(`${KB}/jobs/${jobId}/retry`, {}));

export const listChunks = async (params: { knowledge_base_id?: Id; document_id?: Id }) => {
  const q = new URLSearchParams();
  if (params.knowledge_base_id !== undefined) q.set('knowledge_base_id', String(params.knowledge_base_id));
  if (params.document_id !== undefined) q.set('document_id', String(params.document_id));
  return asList(await get<unknown>(`${KB}/chunks?${q.toString()}`), 'chunks').map(normChunk);
};

export const generateEmbedding = async (text: string) =>
  normEmbedding(await post<unknown>(`${KB}/embeddings/generate`, { text }));
export const compareEmbeddings = async (textA: string, textB: string) =>
  normCompare(await post<unknown>(`${KB}/embeddings/compare`, { text_a: textA, text_b: textB }));

export const listCollections = async () =>
  asList(await get<unknown>(`${KB}/vectors/collections`), 'collections').map(normCollection);
export async function listPoints(name: string, limit = 20, offset?: string | number) {
  const q = new URLSearchParams({ limit: String(limit) });
  if (offset !== undefined) q.set('offset', String(offset));
  const raw = await get<unknown>(`${KB}/vectors/collections/${encodeURIComponent(name)}/points?${q.toString()}`);
  const r = rec(raw);
  return {
    points: asList(raw, 'points').map(normPoint),
    next_offset: pick(r, 'next_offset', 'next_page_offset') as string | number | undefined,
  };
}

export const searchRetrieval = async (req: RetrievalRequest) => {
  if (!req.knowledge_base_id) {
    throw new Error('Select a knowledge base before running retrieval.');
  }
  return normRetrieval(
    await post<unknown>(`${KB}/retrieval/search`, {
      query: req.query,
      knowledge_base_id: req.knowledge_base_id,
      top_k: req.top_k ?? 5,
      threshold: req.score_threshold,
      score_threshold: req.score_threshold,
      mode: req.mode ?? 'retrieval',
    }),
  );
};
