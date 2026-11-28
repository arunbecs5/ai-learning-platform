import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Library, Plus } from 'lucide-react';
import { errorMessage } from '../api/client';
import { useKnowledgeBases } from '../api/hooks';
import { createKnowledgeBase } from '../api/knowledge';
import type { KnowledgeBase } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { EmptyState } from '../components/ui/EmptyState';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { Modal } from '../components/ui/Modal';
import { PageHeader } from '../components/ui/PageHeader';
import { QueryBoundary } from '../components/ui/QueryBoundary';
import { Select } from '../components/ui/Select';
import { Textarea } from '../components/ui/Textarea';
import { formatDate } from '../lib/format';
import { formatNumber } from '../lib/utils';

export const CHUNK_STRATEGIES = [
  { value: 'recursive', label: 'Recursive (paragraph > sentence > word)' },
  { value: 'fixed', label: 'Fixed size' },
  { value: 'sentence', label: 'Sentence' },
  { value: 'paragraph', label: 'Paragraph' },
];

export const EMBEDDING_MODELS = ['text-embedding-3-small', 'text-embedding-3-large', 'text-embedding-ada-002'];

function CreateKnowledgeBaseModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (kb: KnowledgeBase) => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [strategy, setStrategy] = useState('recursive');
  const [size, setSize] = useState(800);
  const [overlap, setOverlap] = useState(100);
  const [model, setModel] = useState(EMBEDDING_MODELS[0]);

  const mutation = useMutation({
    mutationFn: createKnowledgeBase,
    onSuccess: (kb) => {
      void qc.invalidateQueries({ queryKey: ['kb'] });
      setName('');
      setDescription('');
      onCreated(kb);
    },
  });

  const overlapInvalid = overlap < 0 || overlap >= size;
  const canSubmit = name.trim().length > 0 && size > 0 && !overlapInvalid && !mutation.isPending;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    mutation.mutate({
      name: name.trim(),
      description: description.trim() || undefined,
      chunk_strategy: strategy,
      chunk_size: size,
      chunk_overlap: overlap,
      embedding_model: model,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Create knowledge base"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form="create-kb-form" disabled={!canSubmit}>
            {mutation.isPending ? 'Creating...' : 'Create'}
          </Button>
        </>
      }
    >
      <form id="create-kb-form" onSubmit={submit} className="space-y-4">
        <Field label="Name" htmlFor="kb-name">
          <Input id="kb-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="HR Policies" required autoFocus />
        </Field>
        <Field label="Description" htmlFor="kb-desc">
          <Textarea id="kb-desc" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder="What documents belong here?" />
        </Field>
        <Field label="Chunk strategy" htmlFor="kb-strategy" hint="How documents are split before embedding.">
          <Select id="kb-strategy" value={strategy} onChange={(e) => setStrategy(e.target.value)}>
            {CHUNK_STRATEGIES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Chunk size (chars)" htmlFor="kb-size">
            <Input id="kb-size" type="number" min={50} value={size} onChange={(e) => setSize(Number(e.target.value))} />
          </Field>
          <Field label="Overlap (chars)" htmlFor="kb-overlap" hint={overlapInvalid ? 'Overlap must be smaller than chunk size.' : 'Shared text between neighbouring chunks.'}>
            <Input id="kb-overlap" type="number" min={0} value={overlap} onChange={(e) => setOverlap(Number(e.target.value))} aria-invalid={overlapInvalid} />
          </Field>
        </div>
        <Field label="Embedding model" htmlFor="kb-model" hint="If no OpenAI key is configured the backend uses a deterministic demo fallback.">
          <Select id="kb-model" value={model} onChange={(e) => setModel(e.target.value)}>
            {EMBEDDING_MODELS.map((m) => (
              <option key={m}>{m}</option>
            ))}
          </Select>
        </Field>
        {mutation.isError && <p className="text-xs text-danger">{errorMessage(mutation.error)}</p>}
      </form>
    </Modal>
  );
}

export function KnowledgeBasesPage() {
  const navigate = useNavigate();
  const query = useKnowledgeBases();
  const [open, setOpen] = useState(false);

  return (
    <>
      <PageHeader
        title="Knowledge Bases"
        description="Collections of HR documents. Each knowledge base owns its chunking settings, embedding model and vector collection."
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="h-4 w-4" aria-hidden /> New knowledge base
          </Button>
        }
      />
      <QueryBoundary
        query={query}
        loadingLabel="Loading knowledge bases..."
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            icon={<Library className="h-5 w-5" aria-hidden />}
            title="No knowledge bases yet"
            description="Create one, upload documents, then watch them flow through parse > chunk > embed > index."
            action={<Button onClick={() => setOpen(true)}>Create knowledge base</Button>}
          />
        }
      >
        {(bases) => (
          <Card>
            <DataTable
              rows={bases}
              rowKey={(b) => b.id}
              onRowClick={(b) => navigate(`/knowledge/bases/${b.id}`)}
              columns={[
                {
                  key: 'name',
                  header: 'Name',
                  cell: (b) => (
                    <div>
                      <p className="font-medium">{b.name}</p>
                      {b.description && <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{b.description}</p>}
                    </div>
                  ),
                },
                { key: 'chunking', header: 'Chunking', cell: (b) => <span className="text-xs">{b.chunk_strategy ?? '-'} {b.chunk_size ? `/ ${b.chunk_size}` : ''}{b.chunk_overlap !== undefined ? ` / +${b.chunk_overlap}` : ''}</span> },
                { key: 'model', header: 'Embedding', cell: (b) => <span className="font-mono text-xs">{b.embedding_model ?? '-'}</span> },
                { key: 'docs', header: 'Docs', align: 'right', cell: (b) => formatNumber(b.document_count) },
                { key: 'chunks', header: 'Chunks', align: 'right', cell: (b) => formatNumber(b.chunk_count) },
                { key: 'status', header: 'Status', cell: (b) => (b.status ? <Badge variant="neutral">{b.status}</Badge> : <span className="text-muted-foreground">-</span>) },
                { key: 'created', header: 'Created', cell: (b) => <span className="text-xs text-muted-foreground">{formatDate(b.created_at)}</span> },
                {
                  key: 'actions',
                  header: '',
                  cell: (b) => (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={(e) => {
                        e.stopPropagation();
                        navigate(`/knowledge/bases/${b.id}?tab=documents`);
                      }}
                    >
                      Upload
                    </Button>
                  ),
                },
              ]}
            />
          </Card>
        )}
      </QueryBoundary>
      <CreateKnowledgeBaseModal
        open={open}
        onClose={() => setOpen(false)}
        onCreated={(kb) => {
          setOpen(false);
          navigate(`/knowledge/bases/${kb.id}`);
        }}
      />
    </>
  );
}
