import { useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, FileText, Trash2, UploadCloud } from 'lucide-react';
import { errorMessage } from '../api/client';
import { deleteKnowledgeBase, getDocument, getKnowledgeBase, listDocuments, updateKnowledgeBase, uploadDocument } from '../api/knowledge';
import type { KnowledgeBase, KnowledgeDocument } from '../api/types';
import { ChunkBrowser } from '../components/knowledge/ChunkBrowser';
import { JobPanel } from '../components/knowledge/JobPanel';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { EmptyState } from '../components/ui/EmptyState';
import { Field, KeyValue } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { QueryBoundary } from '../components/ui/QueryBoundary';
import { Select } from '../components/ui/Select';
import { StatusBadge } from '../components/ui/StatusBadge';
import { Tabs } from '../components/ui/Tabs';
import { Textarea } from '../components/ui/Textarea';
import { formatBytes, formatDate, isActive } from '../lib/format';
import { formatNumber } from '../lib/utils';
import { CHUNK_STRATEGIES, EMBEDDING_MODELS } from './KnowledgeBases';

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'documents', label: 'Documents' },
  { id: 'pipeline', label: 'Pipeline' },
  { id: 'chunks', label: 'Chunks' },
  { id: 'settings', label: 'Settings' },
];

interface UploadState {
  name: string;
  status: 'uploading' | 'done' | 'failed';
  error?: string;
}

function OverviewTab({ kb, documents }: { kb: KnowledgeBase; documents: KnowledgeDocument[] }) {
  const failed = documents.filter((d) => ['failed', 'error'].includes((d.status ?? '').toLowerCase())).length;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        {[
          { label: 'Documents', value: kb.document_count ?? documents.length },
          { label: 'Chunks', value: kb.chunk_count },
          { label: 'Vectors', value: kb.vector_count },
        ].map((m) => (
          <Card key={m.label} className="p-4">
            <p className="text-xs uppercase tracking-wide text-muted-foreground">{m.label}</p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">{m.value === undefined ? <span className="text-muted-foreground">-</span> : formatNumber(m.value)}</p>
            {m.value === undefined && <p className="mt-1 text-xs text-muted-foreground">Not reported by API</p>}
          </Card>
        ))}
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Configuration</CardTitle>
          <CardDescription>Applied to documents ingested into this knowledge base.</CardDescription>
        </CardHeader>
        <CardContent>
          <KeyValue
            items={[
              { label: 'Description', value: kb.description },
              { label: 'Chunk strategy', value: kb.chunk_strategy },
              { label: 'Chunk size', value: kb.chunk_size !== undefined ? `${kb.chunk_size} chars` : undefined },
              { label: 'Chunk overlap', value: kb.chunk_overlap !== undefined ? `${kb.chunk_overlap} chars` : undefined },
              { label: 'Embedding model', value: kb.embedding_model && <span className="font-mono text-xs">{kb.embedding_model}</span> },
              { label: 'Embedding mode', value: kb.embedding_mode && <Badge variant={kb.embedding_mode.includes('fallback') ? 'warning' : 'success'}>{kb.embedding_mode}</Badge> },
              { label: 'Vector collection', value: kb.collection && <span className="font-mono text-xs">{kb.collection}</span> },
              { label: 'Dimensions', value: kb.embedding_dimensions },
              { label: 'Created', value: kb.created_at ? formatDate(kb.created_at) : undefined },
              { label: 'Failed documents', value: documents.length ? failed : undefined },
            ]}
          />
        </CardContent>
      </Card>
      <Card>
        <CardContent className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Try this knowledge base:</span>
          <Link to="/knowledge/retrieval" className="text-primary hover:underline">Retrieval Playground</Link>
          <span className="text-muted-foreground">·</span>
          <Link to="/knowledge/vectors" className="text-primary hover:underline">Vector Explorer</Link>
          <span className="text-muted-foreground">·</span>
          <Link to="/knowledge/chunks" className="text-primary hover:underline">Chunk Explorer</Link>
        </CardContent>
      </Card>
    </div>
  );
}

function DocumentsTab({ kbId, documents, onOpenPipeline }: { kbId: string; documents: KnowledgeDocument[]; onOpenPipeline: (docId: string) => void }) {
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploads, setUploads] = useState<UploadState[]>([]);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);

  const upload = async (files: File[]) => {
    if (files.length === 0) return;
    setBusy(true);
    setUploads(files.map((f) => ({ name: f.name, status: 'uploading' })));
    for (let i = 0; i < files.length; i++) {
      try {
        await uploadDocument(kbId, files[i]);
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, status: 'done' } : x)));
      } catch (e) {
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, status: 'failed', error: errorMessage(e) } : x)));
      }
    }
    setBusy(false);
    void qc.invalidateQueries({ queryKey: ['kb'] });
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void upload(Array.from(e.dataTransfer.files));
  };

  return (
    <div className="space-y-4">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors ${dragging ? 'border-primary bg-primary/5' : 'border-border bg-surface/50'}`}
      >
        <UploadCloud className="h-6 w-6 text-muted-foreground" aria-hidden />
        <p className="mt-2 text-sm font-medium">Drag and drop files here</p>
        <p className="text-xs text-muted-foreground">PDF, DOCX, TXT or Markdown. Multiple files are uploaded one after another.</p>
        <input ref={inputRef} type="file" multiple className="sr-only" aria-label="Choose files to upload" onChange={(e) => { void upload(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
        <Button className="mt-3" variant="outline" size="sm" disabled={busy} onClick={() => inputRef.current?.click()}>
          {busy ? 'Uploading...' : 'Choose files'}
        </Button>
      </div>

      {uploads.length > 0 && (
        <Card>
          <ul className="divide-y divide-border text-sm">
            {uploads.map((u, i) => (
              <li key={`${u.name}-${i}`} className="flex items-center justify-between gap-3 px-4 py-2">
                <span className="truncate">{u.name}</span>
                <span className="flex items-center gap-2 text-xs">
                  {u.error && <span className="max-w-xs truncate text-danger" title={u.error}>{u.error}</span>}
                  <Badge variant={u.status === 'done' ? 'success' : u.status === 'failed' ? 'danger' : 'info'}>{u.status === 'done' ? 'uploaded' : u.status}</Badge>
                </span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {documents.length === 0 ? (
        <EmptyState icon={<FileText className="h-5 w-5" aria-hidden />} title="No documents yet" description="Upload files above to start ingestion." />
      ) : (
        <Card>
          <DataTable
            rows={documents}
            rowKey={(d) => d.id}
            columns={[
              { key: 'name', header: 'File', cell: (d) => <span className="font-medium">{d.filename}</span> },
              { key: 'status', header: 'Status', cell: (d) => <StatusBadge status={d.status} /> },
              { key: 'size', header: 'Size', align: 'right', cell: (d) => formatBytes(d.size_bytes) },
              { key: 'chunks', header: 'Chunks', align: 'right', cell: (d) => formatNumber(d.chunk_count) },
              { key: 'created', header: 'Uploaded', cell: (d) => <span className="text-xs text-muted-foreground">{formatDate(d.created_at)}</span> },
              { key: 'a', header: '', cell: (d) => <Button size="sm" variant="ghost" onClick={() => onOpenPipeline(String(d.id))}>View pipeline</Button> },
            ]}
          />
        </Card>
      )}
    </div>
  );
}

function PipelineTab({ documents, initialDoc }: { documents: KnowledgeDocument[]; initialDoc: string }) {
  const [docId, setDocId] = useState(initialDoc);
  useEffect(() => {
    if (!docId && documents.length > 0) setDocId(String(documents[0].id));
  }, [docId, documents]);
  useEffect(() => {
    if (initialDoc) setDocId(initialDoc);
  }, [initialDoc]);

  const listed = documents.find((d) => String(d.id) === docId);
  const detail = useQuery({ queryKey: ['kb', 'document', docId], queryFn: () => getDocument(docId), enabled: !!docId, retry: false });
  const jobId = detail.data?.job_id ?? listed?.job_id;

  if (documents.length === 0) return <EmptyState icon={<FileText className="h-5 w-5" aria-hidden />} title="No documents to inspect" description="Upload a document first." />;

  return (
    <Card>
      <CardHeader actions={<Select value={docId} onChange={(e) => setDocId(e.target.value)} className="w-64" aria-label="Document">{documents.map((d) => <option key={String(d.id)} value={String(d.id)}>{d.filename}</option>)}</Select>}>
        <CardTitle>Ingestion pipeline</CardTitle>
        <CardDescription>Stage status is shown exactly as reported by the API. Stages are only marked complete when the API says so.</CardDescription>
      </CardHeader>
      <CardContent>
        <JobPanel jobId={jobId} fallbackStatus={detail.data?.status ?? listed?.status} />
      </CardContent>
    </Card>
  );
}

function SettingsTab({ kb }: { kb: KnowledgeBase }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState(kb.name);
  const [description, setDescription] = useState(kb.description ?? '');
  const [strategy, setStrategy] = useState(kb.chunk_strategy ?? 'recursive');
  const [size, setSize] = useState(kb.chunk_size ?? 800);
  const [overlap, setOverlap] = useState(kb.chunk_overlap ?? 100);
  const [model, setModel] = useState(kb.embedding_model ?? EMBEDDING_MODELS[0]);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const save = useMutation({
    mutationFn: () => updateKnowledgeBase(kb.id, { name: name.trim(), description: description.trim(), chunk_strategy: strategy, chunk_size: size, chunk_overlap: overlap, embedding_model: model }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['kb'] }),
  });
  const remove = useMutation({
    mutationFn: () => deleteKnowledgeBase(kb.id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['kb'] });
      navigate('/knowledge/bases');
    },
  });

  const invalid = !name.trim() || overlap < 0 || overlap >= size;
  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!invalid) save.mutate();
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Settings</CardTitle>
          <CardDescription>Chunking and embedding changes apply to future ingestions; existing chunks are not re-processed automatically.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="max-w-xl space-y-4">
            <Field label="Name" htmlFor="s-name"><Input id="s-name" value={name} onChange={(e) => setName(e.target.value)} /></Field>
            <Field label="Description" htmlFor="s-desc"><Textarea id="s-desc" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
            <Field label="Chunk strategy" htmlFor="s-strategy">
              <Select id="s-strategy" value={strategy} onChange={(e) => setStrategy(e.target.value)}>
                {CHUNK_STRATEGIES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                {!CHUNK_STRATEGIES.some((s) => s.value === strategy) && <option value={strategy}>{strategy}</option>}
              </Select>
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Chunk size" htmlFor="s-size"><Input id="s-size" type="number" min={50} value={size} onChange={(e) => setSize(Number(e.target.value))} /></Field>
              <Field label="Overlap" htmlFor="s-overlap" hint={overlap >= size ? 'Overlap must be smaller than chunk size.' : undefined}><Input id="s-overlap" type="number" min={0} value={overlap} onChange={(e) => setOverlap(Number(e.target.value))} /></Field>
            </div>
            <Field label="Embedding model" htmlFor="s-model">
              <Select id="s-model" value={model} onChange={(e) => setModel(e.target.value)}>
                {[...new Set([...EMBEDDING_MODELS, model])].map((m) => <option key={m}>{m}</option>)}
              </Select>
            </Field>
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={invalid || save.isPending}>{save.isPending ? 'Saving...' : 'Save changes'}</Button>
              {save.isSuccess && <span className="text-xs text-success">Saved.</span>}
              {save.isError && <span className="text-xs text-danger">{errorMessage(save.error)}</span>}
            </div>
          </form>
        </CardContent>
      </Card>
      <Card className="border-danger/30">
        <CardHeader>
          <CardTitle className="text-danger">Danger zone</CardTitle>
          <CardDescription>Deleting a knowledge base removes it from the platform. This cannot be undone.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="danger" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" aria-hidden /> Delete knowledge base</Button>
        </CardContent>
      </Card>
      <Modal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete knowledge base?"
        footer={<><Button variant="outline" onClick={() => setConfirmDelete(false)}>Cancel</Button><Button variant="danger" onClick={() => remove.mutate()} disabled={remove.isPending}>{remove.isPending ? 'Deleting...' : 'Delete'}</Button></>}
      >
        <p>
          Delete <strong>{kb.name}</strong>? Whether documents, chunks and vectors are also removed depends on the backend.
        </p>
        {remove.isError && <p className="mt-2 text-xs text-danger">{errorMessage(remove.error)}</p>}
      </Modal>
    </div>
  );
}

export function KnowledgeBaseDetailPage() {
  const { id = '' } = useParams();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'documents';
  const docParam = params.get('doc') ?? '';

  const kbQuery = useQuery({ queryKey: ['kb', 'base', id], queryFn: () => getKnowledgeBase(id) });
  const docsQuery = useQuery({
    queryKey: ['kb', 'documents', id],
    queryFn: () => listDocuments(id),
    refetchInterval: (q) => (q.state.data?.some((d) => isActive(d.status)) ? 4000 : false),
  });
  const documents = docsQuery.data ?? [];

  const setTab = (t: string, doc?: string) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    if (doc) next.set('doc', doc);
    else next.delete('doc');
    setParams(next, { replace: true });
  };

  return (
    <>
      <Link to="/knowledge/bases" className="mb-3 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> All knowledge bases
      </Link>
      <QueryBoundary query={kbQuery} loadingLabel="Loading knowledge base...">
        {(kb) => (
          <>
            <PageHeader title={kb.name} description={kb.description || 'No description.'} actions={kb.status ? <StatusBadge status={kb.status} /> : undefined} />
            <Tabs tabs={TABS} value={tab} onChange={(t) => setTab(t)} ariaLabel="Knowledge base sections" className="mb-5" />
            {tab === 'overview' && <OverviewTab kb={kb} documents={documents} />}
            {tab === 'documents' && <DocumentsTab kbId={id} documents={documents} onOpenPipeline={(d) => setTab('pipeline', d)} />}
            {tab === 'pipeline' && <PipelineTab documents={documents} initialDoc={docParam} />}
            {tab === 'chunks' && <ChunkBrowser knowledgeBaseId={id} documents={documents} />}
            {tab === 'settings' && <SettingsTab kb={kb} />}
          </>
        )}
      </QueryBoundary>
    </>
  );
}
