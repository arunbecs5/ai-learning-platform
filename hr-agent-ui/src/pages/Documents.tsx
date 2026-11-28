import { useMemo, useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { FileText, UploadCloud } from 'lucide-react';
import { errorMessage } from '../api/client';
import { useAllDocuments, useKnowledgeBases } from '../api/hooks';
import { uploadDocument } from '../api/knowledge';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { EmptyState } from '../components/ui/EmptyState';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState } from '../components/ui/QueryBoundary';
import { Select } from '../components/ui/Select';
import { StatusBadge } from '../components/ui/StatusBadge';
import { formatBytes, formatDate } from '../lib/format';
import { formatNumber } from '../lib/utils';

interface UploadState {
  name: string;
  status: 'uploading' | 'done' | 'failed';
  error?: string;
}

export function DocumentsPage() {
  const qc = useQueryClient();
  const { documents, isLoading, error, partialError, refetch } = useAllDocuments();
  const kbQuery = useKnowledgeBases();
  const bases = kbQuery.data ?? [];
  const inputRef = useRef<HTMLInputElement>(null);

  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('all');
  const [kbId, setKbId] = useState('');
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploads, setUploads] = useState<UploadState[]>([]);

  // Prefer first KB once list loads if none selected yet.
  const selectedKb = kbId || (bases[0] ? String(bases[0].id) : '');

  const statuses = useMemo(() => [...new Set(documents.map((d) => d.status ?? 'unknown'))].sort(), [documents]);
  const rows = useMemo(
    () =>
      documents
        .filter((d) => (status === 'all' || (d.status ?? 'unknown') === status) && d.filename.toLowerCase().includes(search.toLowerCase()))
        .sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '')),
    [documents, search, status],
  );

  const upload = async (files: File[]) => {
    if (files.length === 0 || !selectedKb) return;
    setBusy(true);
    setUploads(files.map((f) => ({ name: f.name, status: 'uploading' })));
    for (let i = 0; i < files.length; i++) {
      try {
        await uploadDocument(selectedKb, files[i]);
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, status: 'done' } : x)));
      } catch (e) {
        setUploads((u) => u.map((x, j) => (j === i ? { ...x, status: 'failed', error: errorMessage(e) } : x)));
      }
    }
    setBusy(false);
    void qc.invalidateQueries({ queryKey: ['kb'] });
    refetch();
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void upload(Array.from(e.dataTransfer.files));
  };

  return (
    <>
      <PageHeader
        title="Documents"
        description="Upload source files into a knowledge base, then browse every ingested document."
        actions={
          <Button variant="outline" size="sm" onClick={refetch}>
            Refresh
          </Button>
        }
      />

      <Card className="mb-4 p-4">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="min-w-[220px] flex-1">
            <Field label="Upload into knowledge base" htmlFor="upload-kb">
              <Select
                id="upload-kb"
                value={selectedKb}
                onChange={(e) => setKbId(e.target.value)}
                disabled={bases.length === 0}
                aria-label="Knowledge base for upload"
              >
                {bases.length === 0 && <option value="">No knowledge bases yet</option>}
                {bases.map((b) => (
                  <option key={String(b.id)} value={String(b.id)}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          {selectedKb && (
            <Link to={`/knowledge/bases/${selectedKb}?tab=documents`} className="mb-1 text-xs text-primary hover:underline">
              Open knowledge base →
            </Link>
          )}
        </div>

        {kbQuery.isLoading ? (
          <LoadingState label="Loading knowledge bases..." className="py-8" />
        ) : kbQuery.isError ? (
          <ErrorState error={kbQuery.error} onRetry={() => void kbQuery.refetch()} />
        ) : bases.length === 0 ? (
          <EmptyState
            icon={<FileText className="h-5 w-5" aria-hidden />}
            title="Create a knowledge base first"
            description="Documents must belong to a knowledge base before they can be uploaded."
            action={
              <Link to="/knowledge/bases">
                <Button size="sm">Go to knowledge bases</Button>
              </Link>
            }
            className="py-8"
          />
        ) : (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-8 text-center transition-colors ${
              dragging ? 'border-primary bg-primary/5' : 'border-border bg-surface/50'
            }`}
          >
            <UploadCloud className="h-6 w-6 text-muted-foreground" aria-hidden />
            <p className="mt-2 text-sm font-medium">Drag and drop files here</p>
            <p className="text-xs text-muted-foreground">PDF, DOCX, TXT, Markdown or CSV. Uploads go into the knowledge base selected above.</p>
            <input
              ref={inputRef}
              type="file"
              multiple
              accept=".pdf,.docx,.txt,.md,.csv,application/pdf,text/plain,text/markdown,text/csv"
              className="sr-only"
              aria-label="Choose files to upload"
              onChange={(e) => {
                void upload(Array.from(e.target.files ?? []));
                e.target.value = '';
              }}
            />
            <Button className="mt-3" size="sm" disabled={busy || !selectedKb} onClick={() => inputRef.current?.click()}>
              {busy ? 'Uploading…' : 'Choose files'}
            </Button>
          </div>
        )}

        {uploads.length > 0 && (
          <ul className="mt-3 divide-y divide-border rounded-md border border-border text-sm">
            {uploads.map((u, i) => (
              <li key={`${u.name}-${i}`} className="flex items-center justify-between gap-3 px-4 py-2">
                <span className="truncate">{u.name}</span>
                <span className="flex items-center gap-2 text-xs">
                  {u.error && (
                    <span className="max-w-xs truncate text-danger" title={u.error}>
                      {u.error}
                    </span>
                  )}
                  <Badge variant={u.status === 'done' ? 'success' : u.status === 'failed' ? 'danger' : 'info'}>
                    {u.status === 'done' ? 'uploaded' : u.status}
                  </Badge>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {isLoading ? (
        <LoadingState label="Loading documents..." />
      ) : error ? (
        <ErrorState error={error} onRetry={refetch} />
      ) : documents.length === 0 ? (
        <EmptyState
          icon={<FileText className="h-5 w-5" aria-hidden />}
          title="No documents yet"
          description="Use the upload area above to add your first file."
        />
      ) : (
        <div className="space-y-3">
          {partialError && (
            <p className="text-xs text-warning">Some knowledge bases failed to return documents; the list may be incomplete.</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Input
              placeholder="Search by file name"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-xs"
              aria-label="Search documents"
            />
            <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-40" aria-label="Filter by status">
              <option value="all">All statuses</option>
              {statuses.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </Select>
          </div>
          <Card>
            <DataTable
              rows={rows}
              rowKey={(d) => `${d.knowledge_base_id}-${d.id}`}
              columns={[
                {
                  key: 'name',
                  header: 'File',
                  cell: (d) => (
                    <Link
                      to={`/knowledge/bases/${d.knowledge_base_id}?tab=pipeline&doc=${d.id}`}
                      className="font-medium text-primary hover:underline"
                    >
                      {d.filename}
                    </Link>
                  ),
                },
                {
                  key: 'kb',
                  header: 'Knowledge base',
                  cell: (d) => (
                    <Link to={`/knowledge/bases/${d.knowledge_base_id}?tab=documents`} className="hover:underline">
                      {d.knowledge_base_name ?? d.knowledge_base_id}
                    </Link>
                  ),
                },
                {
                  key: 'status',
                  header: 'Status',
                  cell: (d) => (
                    <div>
                      <StatusBadge status={d.status} />
                      {d.error && (
                        <p className="mt-1 max-w-xs truncate text-xs text-danger" title={d.error}>
                          {d.error}
                        </p>
                      )}
                    </div>
                  ),
                },
                { key: 'type', header: 'Type', cell: (d) => <span className="text-xs text-muted-foreground">{d.content_type ?? '-'}</span> },
                { key: 'size', header: 'Size', align: 'right', cell: (d) => formatBytes(d.size_bytes) },
                { key: 'chunks', header: 'Chunks', align: 'right', cell: (d) => formatNumber(d.chunk_count) },
                {
                  key: 'created',
                  header: 'Uploaded',
                  cell: (d) => <span className="text-xs text-muted-foreground">{formatDate(d.created_at)}</span>,
                },
              ]}
            />
            {rows.length === 0 && <p className="px-5 py-6 text-center text-sm text-muted-foreground">No documents match the current filters.</p>}
          </Card>
        </div>
      )}
    </>
  );
}
