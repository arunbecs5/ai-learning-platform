import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Background, Controls, MiniMap, ReactFlow, addEdge, useEdgesState, useNodesState, type Connection, type Edge, type Node } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { Paperclip, Play, Plus, Save, Trash2, X } from 'lucide-react';
import { agents } from '../api/endpoints';
import { executeAgent, listWorkflows, saveWorkflow } from '../api/agents';
import { errorMessage } from '../api/client';
import type { Workflow, WorkflowEdge, WorkflowNode } from '../api/types';
import { ExecutionView } from '../components/agents/ExecutionView';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { Field } from '../components/ui/Field';
import { Input } from '../components/ui/Input';
import { JsonViewer } from '../components/ui/JsonViewer';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { Textarea } from '../components/ui/Textarea';
import { useThemeStore } from '../store/theme';
import { cn } from '../lib/utils';

const KINDS = ['input', 'router', 'agent', 'retriever', 'tool', 'llm', 'condition', 'output'];

/** Local starting point used only when the API has no workflows. It is clearly labelled and not persisted until saved. */
const TEMPLATE: Workflow = {
  name: 'HR Supervisor',
  description: 'Supervisor routes the question to a specialist agent, then composes the final answer.',
  nodes: [
    { id: 'input', kind: 'input', label: 'User question', position: { x: 0, y: 140 } },
    { id: 'supervisor', kind: 'router', label: 'HR Supervisor', position: { x: 220, y: 140 } },
    { id: 'attendance', kind: 'agent', label: 'Attendance Agent', position: { x: 460, y: 20 } },
    { id: 'policy', kind: 'agent', label: 'Policy RAG Agent', position: { x: 460, y: 140 } },
    { id: 'leave', kind: 'agent', label: 'Leave Agent', position: { x: 460, y: 260 } },
    { id: 'output', kind: 'output', label: 'Final answer', position: { x: 700, y: 140 } },
  ],
  edges: [
    { id: 'e1', source: 'input', target: 'supervisor' },
    { id: 'e2', source: 'supervisor', target: 'attendance' },
    { id: 'e3', source: 'supervisor', target: 'policy' },
    { id: 'e4', source: 'supervisor', target: 'leave' },
    { id: 'e5', source: 'attendance', target: 'output' },
    { id: 'e6', source: 'policy', target: 'output' },
    { id: 'e7', source: 'leave', target: 'output' },
  ],
};

const kindClass: Record<string, string> = {
  router: '!border-primary !bg-primary/10',
  agent: '!border-accent !bg-accent/10',
  retriever: '!border-info !bg-info/10',
  tool: '!border-warning !bg-warning/10',
  llm: '!border-success !bg-success/10',
};

const toRfNode = (n: WorkflowNode): Node => ({
  id: n.id,
  position: n.position,
  type: n.kind === 'input' ? 'input' : n.kind === 'output' ? 'output' : 'default',
  data: { label: n.label, kind: n.kind, config: n.config },
  className: cn('!rounded-md !border !text-xs !text-foreground', kindClass[n.kind] ?? '!border-border !bg-surface'),
});
const toRfEdge = (e: WorkflowEdge): Edge => ({ id: e.id, source: e.source, target: e.target, label: e.label, animated: false });

export function AgentBuilderPage() {
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const theme = useThemeStore((s) => s.theme);
  const workflows = useQuery({ queryKey: ['workflows'], queryFn: listWorkflows, refetchOnWindowFocus: false });
  const agentList = useQuery({ queryKey: ['agents'], queryFn: agents });

  const [selectedKey, setSelectedKey] = useState<string>(''); // '' = not chosen yet, 'template' = local template
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [nodes, setNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [newKind, setNewKind] = useState('agent');
  const [dirty, setDirty] = useState(false);

  const list = workflows.data ?? [];
  const current: Workflow | undefined = selectedKey === 'template' ? TEMPLATE : list.find((w) => String(w.id) === selectedKey);

  // Pick a default once workflows load: prefer "HR Supervisor", else first, else the local template.
  useEffect(() => {
    if (selectedKey || workflows.isLoading) return;
    const requested = params.get('workflow');
    const preferred = list.find((w) => requested !== null && String(w.id) === requested) ?? list.find((w) => /hr.*supervisor/i.test(w.name)) ?? list[0];
    setSelectedKey(preferred ? String(preferred.id) : 'template');
  }, [selectedKey, workflows.isLoading, list]);

  useEffect(() => {
    if (!current) return;
    setName(current.name);
    setDescription(current.description ?? '');
    setNodes(current.nodes.map(toRfNode));
    setEdges(current.edges.map(toRfEdge));
    setSelectedNode(null);
    setDirty(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey, workflows.dataUpdatedAt]);

  const onConnect = useCallback(
    (c: Connection) => {
      setEdges((eds) => addEdge(c, eds));
      setDirty(true);
    },
    [setEdges],
  );

  const selected = nodes.find((n) => n.id === selectedNode);

  const addNode = () => {
    const id = `${newKind}-${Date.now().toString(36)}`;
    const wn: WorkflowNode = { id, kind: newKind, label: `New ${newKind}`, position: { x: 120 + nodes.length * 20, y: 40 + nodes.length * 20 } };
    setNodes((ns) => [...ns, toRfNode(wn)]);
    setSelectedNode(id);
    setDirty(true);
  };

  const removeSelected = () => {
    if (!selectedNode) return;
    setNodes((ns) => ns.filter((n) => n.id !== selectedNode));
    setEdges((es) => es.filter((e) => e.source !== selectedNode && e.target !== selectedNode));
    setSelectedNode(null);
    setDirty(true);
  };

  const relabel = (label: string) => {
    setNodes((ns) => ns.map((n) => (n.id === selectedNode ? { ...n, data: { ...n.data, label } } : n)));
    setDirty(true);
  };

  const buildWorkflow = (): Workflow => ({
    id: current?.id,
    name: name.trim() || 'Untitled workflow',
    description: description.trim() || undefined,
    nodes: nodes.map((n) => ({
      id: n.id,
      label: String(n.data.label ?? n.id),
      kind: String(n.data.kind ?? 'step'),
      position: n.position,
      config: n.data.config as Record<string, unknown> | undefined,
    })),
    edges: edges.map((e) => ({ id: e.id, source: e.source, target: e.target, label: typeof e.label === 'string' ? e.label : undefined })),
  });

  const save = useMutation({
    mutationFn: () => saveWorkflow(buildWorkflow()),
    onSuccess: (saved) => {
      setDirty(false);
      void qc.invalidateQueries({ queryKey: ['workflows'] });
      if (saved.id !== undefined) setSelectedKey(String(saved.id));
    },
  });

  // Execute panel (optional PDF → Document Agent; otherwise supervisor routes)
  const [question, setQuestion] = useState('What is the late arrival grace period?');
  const [agentName, setAgentName] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const run = useMutation({
    mutationFn: () =>
      executeAgent({
        question: question.trim() || (file ? 'Summarize this document' : ''),
        agent: agentName || undefined,
        workflow_id: current?.id,
        file,
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['executions'] }),
  });
  const onRun = (e: FormEvent) => {
    e.preventDefault();
    if (file || question.trim()) run.mutate();
  };

  const isTemplate = selectedKey === 'template';
  const inspector = useMemo(() => (selected ? { id: selected.id, kind: String(selected.data.kind), config: selected.data.config } : null), [selected]);

  return (
    <>
      <PageHeader
        title="Agent Builder"
        description="View and lightly edit the agent workflow graph, then execute it and inspect every step."
        actions={
          <>
            {dirty && <Badge variant="warning">unsaved changes</Badge>}
            <Button onClick={() => save.mutate()} disabled={save.isPending || nodes.length === 0}>
              <Save className="h-4 w-4" aria-hidden /> {save.isPending ? 'Saving...' : isTemplate || current?.id === undefined ? 'Save as new' : 'Save changes'}
            </Button>
          </>
        }
      />
      {workflows.isError && <p className="mb-3 rounded-md border border-warning/30 bg-warning/10 p-2 text-xs text-warning">Workflows API unavailable ({errorMessage(workflows.error)}). Showing the local HR Supervisor template; saving needs the backend.</p>}
      {isTemplate && !workflows.isError && <p className="mb-3 rounded-md border border-info/30 bg-info/10 p-2 text-xs text-info">No workflows exist on the backend yet. This is a local template, not persisted until you save.</p>}
      {save.isError && <p className="mb-3 text-xs text-danger">Save failed: {errorMessage(save.error)}</p>}
      {save.isSuccess && !dirty && <p className="mb-3 text-xs text-success">Workflow saved.</p>}

      <div className="grid gap-4 xl:grid-cols-[1fr_400px]">
        <div className="min-w-0 space-y-4">
          <Card>
            <CardContent className="grid gap-3 sm:grid-cols-[220px_1fr_1fr]">
              <Field label="Workflow" htmlFor="wf-select">
                <Select id="wf-select" value={selectedKey} onChange={(e) => setSelectedKey(e.target.value)}>
                  {list.map((w) => <option key={String(w.id)} value={String(w.id)}>{w.name}</option>)}
                  {(list.length === 0 || isTemplate) && <option value="template">HR Supervisor (local template)</option>}
                </Select>
              </Field>
              <Field label="Name" htmlFor="wf-name"><Input id="wf-name" value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} /></Field>
              <Field label="Description" htmlFor="wf-desc"><Input id="wf-desc" value={description} onChange={(e) => { setDescription(e.target.value); setDirty(true); }} /></Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader
              actions={
                <>
                  <Select value={newKind} onChange={(e) => setNewKind(e.target.value)} className="h-8 w-32 text-xs" aria-label="New node kind">{KINDS.map((k) => <option key={k}>{k}</option>)}</Select>
                  <Button size="sm" variant="outline" onClick={addNode}><Plus className="h-3.5 w-3.5" aria-hidden /> Add node</Button>
                </>
              }
            >
              <CardTitle>Workflow canvas</CardTitle>
              <CardDescription>Drag nodes, connect handles to add edges, click a node to inspect it. The canvas edits the graph only; execution is performed by the backend runtime.</CardDescription>
            </CardHeader>
            <div className="h-[460px]">
              <ReactFlow
                nodes={nodes}
                edges={edges}
                onNodesChange={(c) => { onNodesChange(c); if (c.some((x) => x.type === 'position' && x.dragging === false)) setDirty(true); }}
                onEdgesChange={(c) => { onEdgesChange(c); if (c.some((x) => x.type === 'remove')) setDirty(true); }}
                onConnect={onConnect}
                onNodeClick={(_, n) => setSelectedNode(n.id)}
                onPaneClick={() => setSelectedNode(null)}
                colorMode={theme}
                fitView
                proOptions={{ hideAttribution: true }}
              >
                <Background />
                <Controls />
                <MiniMap pannable zoomable />
              </ReactFlow>
            </div>
          </Card>

          {inspector && (
            <Card>
              <CardHeader actions={<Button size="sm" variant="danger" onClick={removeSelected}><Trash2 className="h-3.5 w-3.5" aria-hidden /> Delete node</Button>}>
                <CardTitle>Node: {inspector.id}</CardTitle>
                <CardDescription>Kind: {inspector.kind}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Field label="Label" htmlFor="node-label"><Input id="node-label" value={String(selected?.data.label ?? '')} onChange={(e) => relabel(e.target.value)} /></Field>
                {inspector.config !== undefined && inspector.config !== null ? <JsonViewer label="Node config (read-only)" value={inspector.config} /> : <p className="text-xs text-muted-foreground">No extra config on this node.</p>}
              </CardContent>
            </Card>
          )}
        </div>

        <Card className="self-start">
          <CardHeader>
            <CardTitle>Execute</CardTitle>
            <CardDescription>
              Attach a PDF for general Document Agent summarize/Q&A, or run leave/attendance/policy without a file
              {current?.id !== undefined ? ` · workflow ${String(current.id)}` : ''}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <form onSubmit={onRun} className="space-y-3">
              <Textarea value={question} onChange={(e) => setQuestion(e.target.value)} rows={3} aria-label="Question" placeholder="Ask a question, or attach a file and summarize…" />
              <div className="flex flex-wrap items-center gap-2">
                <Button type="button" size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
                  <Paperclip className="h-3.5 w-3.5" aria-hidden /> Attach PDF
                </Button>
                <input ref={fileRef} type="file" className="hidden" accept=".pdf,.txt,.md,.docx,.csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
                {file && (
                  <span className="inline-flex items-center gap-1 text-xs">
                    <Badge variant="neutral">{file.name}</Badge>
                    <button type="button" aria-label="Remove file" onClick={() => setFile(null)}><X className="h-3.5 w-3.5" /></button>
                  </span>
                )}
              </div>
              {!file && (
                <Select value={agentName} onChange={(e) => setAgentName(e.target.value)} aria-label="Agent">
                  <option value="">Auto-route (supervisor)</option>
                  {agentList.data?.map((a) => <option key={String(a.id)} value={a.name}>{a.name}</option>)}
                </Select>
              )}
              {file && <p className="text-xs text-muted-foreground">Attachment present → Document Agent (general summarize / Q&A, not employee-specific).</p>}
              <Button type="submit" disabled={run.isPending || (!file && !question.trim())} className="w-full"><Play className="h-4 w-4" aria-hidden /> {run.isPending ? 'Running...' : 'Execute'}</Button>
            </form>
            {run.isError && <p className="text-sm text-danger">{errorMessage(run.error)}</p>}
            {run.data && (
              <ExecutionView answer={run.data.answer} agent={run.data.agent} mode={run.data.mode} provider={run.data.provider} model={run.data.model} notice={run.data.notice} sources={run.data.sources} usage={run.data.usage} steps={run.data.steps} executionId={run.data.execution_id} linkToDetail />
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
