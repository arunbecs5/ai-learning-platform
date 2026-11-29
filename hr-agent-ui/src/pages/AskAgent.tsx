import { useEffect, useMemo, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from '@tanstack/react-query';
import { FileText, GitBranch, Paperclip, Send, Ticket, Users, X } from 'lucide-react';
import { errorMessage } from '../api/client';
import { askAgent, getEmployeeDetail, getWorkforceSummary, listEmployees } from '../api/hrms';
import type { ChatResponse } from '../api/types';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { FallbackWarning } from '../components/ui/FallbackWarning';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { formatMs, isFallbackMode } from '../lib/format';

type Mode = 'document' | 'hrms' | 'redmine' | 'gitlab';

interface Turn {
  role: 'user' | 'assistant';
  content: string;
  meta?: ChatResponse;
}

const DOC_QUICK = [
  'Summarize this document',
  'What are the key points?',
  'List any deadlines or required actions',
  'Explain this in simple language',
];

const HRMS_QUICK = [
  'How many employees are in our company?',
  'How many leave days does EMP0002 have?',
  'Show attendance for EMP0003',
  'What is the late arrival grace period?',
  'Break down employees by department',
];

const REDMINE_QUICK = [
  'List Redmine projects',
  'Show open issues in HR Agent Demo',
  'Summarize Redmine issue #1',
  'What tickets are open?',
];

const GITLAB_QUICK = [
  'List GitLab projects',
  'Show open merge requests',
  'List open GitLab issues',
  'Search GitLab for hr-agent',
  'Describe project root/hr-agent-demo',
];

function quickFor(mode: Mode) {
  if (mode === 'document') return DOC_QUICK;
  if (mode === 'redmine') return REDMINE_QUICK;
  if (mode === 'gitlab') return GITLAB_QUICK;
  return HRMS_QUICK;
}

export function AskAgentPage() {
  const [params] = useSearchParams();
  const modeParam = params.get('mode');
  const initialMode: Mode =
    params.get('employee') ? 'hrms' : modeParam === 'redmine' || modeParam === 'gitlab' ? modeParam : 'document';
  const [mode, setMode] = useState<Mode>(initialMode);
  const [question, setQuestion] = useState(quickFor(initialMode)[0]);
  const [employeeCode, setEmployeeCode] = useState(params.get('employee') || '');
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const emp = params.get('employee');
    const m = params.get('mode');
    if (emp) {
      setEmployeeCode(emp);
      setMode('hrms');
    } else if (m === 'redmine' || m === 'gitlab') {
      setMode(m);
    }
  }, [params]);

  useEffect(() => {
    setTurns([]);
    const next = quickFor(mode);
    const allOther = [...DOC_QUICK, ...HRMS_QUICK, ...REDMINE_QUICK, ...GITLAB_QUICK].filter((p) => !next.includes(p));
    if (mode !== 'document') setFile(null);
    setQuestion((q) => (allOther.includes(q) ? next[0] : q));
  }, [mode]);

  useEffect(() => {
    threadRef.current?.scrollTo({ top: threadRef.current.scrollHeight, behavior: 'smooth' });
  }, [turns, mode]);

  const employeesQ = useQuery({
    queryKey: ['hrms', 'employees', 'ask-picker'],
    queryFn: () => listEmployees({ limit: 50 }),
    enabled: mode === 'hrms',
  });

  const mutation = useMutation({
    mutationFn: async () => {
      const q = question.trim() || (file ? 'Summarize this document' : '');
      const history = turns.map(({ role, content }) => ({ role, content }));
      const res = await askAgent({
        question: q,
        mode,
        employee_code: mode === 'hrms' ? employeeCode.trim() || undefined : undefined,
        file: mode === 'document' ? file : null,
        history: mode === 'document' ? undefined : history,
      });
      return { q, res };
    },
    onSuccess: ({ q, res }) => {
      setTurns((prev) => [...prev, { role: 'user', content: q }, { role: 'assistant', content: res.answer, meta: res }]);
      setQuestion('');
    },
  });

  const lastMeta = [...turns].reverse().find((t) => t.role === 'assistant')?.meta ?? mutation.data?.res;
  const resolvedCode = lastMeta?.employee_code || (mode === 'hrms' ? employeeCode.trim() : undefined) || undefined;
  const isWorkforce = lastMeta?.intent === 'workforce' || lastMeta?.agent === 'HR Analytics Agent';

  const verifyQ = useQuery({
    queryKey: ['hrms', 'employee', 'verify', resolvedCode],
    queryFn: () => getEmployeeDetail(resolvedCode!),
    enabled: mode === 'hrms' && !!resolvedCode && !isWorkforce && !!lastMeta,
  });

  const workforceQ = useQuery({
    queryKey: ['hrms', 'workforce'],
    queryFn: getWorkforceSummary,
    enabled: mode === 'hrms' && isWorkforce,
  });

  const canSubmit =
    !mutation.isPending && (mode === 'document' ? !!file || !!question.trim() : !!question.trim());

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    if (mode === 'document' && !file) return;
    mutation.mutate();
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const f = e.dataTransfer.files?.[0];
    if (f) {
      setFile(f);
      setMode('document');
    }
  };

  const employeeOptions = useMemo(() => {
    const rows = employeesQ.data?.employees ?? [];
    return [
      { value: '', label: 'From prompt / default' },
      ...rows.map((e) => ({
        value: e.employee_code,
        label: `${e.employee_code} — ${e.first_name} ${e.last_name}`,
      })),
    ];
  }, [employeesQ.data]);

  const quick = quickFor(mode);
  const chatMode = mode === 'hrms' || mode === 'redmine' || mode === 'gitlab';

  return (
    <>
      <PageHeader
        title="Ask Agent"
        description="HRMS/policy chat, Redmine/GitLab via MCP tools, or general PDF summarize/Q&A."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link to="/integrations/mcp">
              <Button size="sm" variant="outline">
                MCP Servers
              </Button>
            </Link>
            <Link to="/hrms/data">
              <Button size="sm" variant="outline">
                Browse HRMS data
              </Button>
            </Link>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap gap-2">
        <Button size="sm" variant={mode === 'document' ? 'primary' : 'outline'} onClick={() => setMode('document')}>
          <FileText className="h-4 w-4" aria-hidden />
          Document (any PDF)
        </Button>
        <Button size="sm" variant={mode === 'hrms' ? 'primary' : 'outline'} onClick={() => setMode('hrms')}>
          <Users className="h-4 w-4" aria-hidden />
          HRMS / Policy agents
        </Button>
        <Button size="sm" variant={mode === 'redmine' ? 'primary' : 'outline'} onClick={() => setMode('redmine')}>
          <Ticket className="h-4 w-4" aria-hidden />
          Redmine
        </Button>
        <Button size="sm" variant={mode === 'gitlab' ? 'primary' : 'outline'} onClick={() => setMode('gitlab')}>
          <GitBranch className="h-4 w-4" aria-hidden />
          GitLab
        </Button>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader
            actions={
              chatMode && turns.length > 0 ? (
                <Button size="sm" variant="outline" onClick={() => setTurns([])}>
                  Clear chat
                </Button>
              ) : undefined
            }
          >
            <CardTitle>{mode === 'document' ? 'Attach & ask' : 'Conversation'}</CardTitle>
            <CardDescription>
              {mode === 'document'
                ? 'Works for any PDF/TXT/DOCX — not tied to an employee.'
                : mode === 'redmine'
                  ? 'Asks Redmine via the same tools as Redmine MCP (projects, issues, issue detail).'
                  : mode === 'gitlab'
                    ? 'Asks GitLab via MCP tools (repos/projects, MRs, issues, search).'
                    : 'Ask company headcount, leave, attendance, or policy. Short follow-ups like “by department?” use prior turns.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {chatMode && turns.length > 0 && (
              <div ref={threadRef} className="mb-4 max-h-80 space-y-3 overflow-y-auto rounded-md border border-border bg-surface/50 p-3">
                {turns.map((t, i) => (
                  <div key={`${t.role}-${i}`} className={`text-sm ${t.role === 'user' ? 'text-foreground' : 'text-muted-foreground'}`}>
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <Badge variant={t.role === 'user' ? 'primary' : 'neutral'}>{t.role === 'user' ? 'You' : t.meta?.agent ?? 'Agent'}</Badge>
                      {t.meta?.mode && <Badge variant={isFallbackMode(t.meta.mode) ? 'warning' : 'success'}>{t.meta.mode}</Badge>}
                      {t.meta?.intent && <span className="font-mono text-[10px] uppercase tracking-wide opacity-70">{t.meta.intent}</span>}
                    </div>
                    <p className="whitespace-pre-wrap leading-relaxed text-foreground">{t.content}</p>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={submit} className="space-y-3">
              {mode === 'document' && (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                  className={`rounded-md border border-dashed px-3 py-6 text-sm transition-colors ${
                    dragging ? 'border-primary bg-primary/5' : 'border-border bg-surface'
                  }`}
                >
                  <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center">
                    <Button type="button" size="sm" variant="outline" onClick={() => inputRef.current?.click()}>
                      <Paperclip className="h-4 w-4" aria-hidden />
                      Choose PDF / TXT / DOCX
                    </Button>
                    <input
                      ref={inputRef}
                      type="file"
                      className="hidden"
                      accept=".pdf,.txt,.md,.docx,.csv"
                      onChange={(e) => setFile(e.target.files?.[0] ?? null)}
                    />
                    {file ? (
                      <span className="inline-flex items-center gap-2 text-xs">
                        <Badge variant="neutral">{file.name}</Badge>
                        <button type="button" aria-label="Remove attachment" onClick={() => setFile(null)}>
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">Drop a file here</span>
                    )}
                  </div>
                </div>
              )}

              <textarea
                aria-label="Question"
                value={question}
                onChange={(e) => setQuestion(e.target.value)}
                rows={3}
                className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm outline-none ring-primary focus:ring-2"
                placeholder={
                  mode === 'document'
                    ? 'Summarize this document… or ask a specific question'
                    : mode === 'redmine'
                      ? turns.length
                        ? 'Follow up, e.g. “show issue #1”…'
                        : 'Ask about Redmine projects or issues…'
                      : mode === 'gitlab'
                        ? turns.length
                          ? 'Follow up, e.g. “show open MRs”…'
                          : 'Ask about GitLab repos, MRs, or issues…'
                        : turns.length
                          ? 'Follow up, e.g. “active only” or “by department”…'
                          : 'Ask about headcount, leave, attendance, or policy…'
                }
              />

              {mode === 'hrms' && (
                <div>
                  <label className="mb-1 block text-xs text-muted-foreground">
                    Employee (optional — not needed for company headcount)
                  </label>
                  <Select value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} aria-label="Employee">
                    {employeeOptions.map((o) => (
                      <option key={o.value || 'default'} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </Select>
                </div>
              )}

              <Button type="submit" disabled={!canSubmit || (mode === 'document' && !file)}>
                <Send className="h-4 w-4" aria-hidden />
                {mutation.isPending ? 'Thinking…' : mode === 'document' ? 'Summarize / ask' : 'Ask'}
              </Button>

              <div className="flex flex-wrap gap-2">
                {quick.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setQuestion(p)}
                    className="rounded-full border border-border bg-surface px-3 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    {p}
                  </button>
                ))}
              </div>
            </form>

            <div className="mt-4" aria-live="polite">
              {mutation.isPending && <LoadingState label="Agent is thinking…" className="py-4" />}
              {mutation.isError && (
                <div role="alert" className="rounded-md border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
                  {errorMessage(mutation.error)}
                </div>
              )}
              {mode === 'document' && lastMeta && (
                <div className="mt-3 space-y-2 rounded-md border border-border p-3 text-sm">
                  <div className="flex flex-wrap gap-2">
                    <Badge variant="neutral">{lastMeta.agent}</Badge>
                    <Badge variant={isFallbackMode(lastMeta.mode) ? 'warning' : 'success'}>{lastMeta.mode}</Badge>
                    {lastMeta.usage?.latency_ms != null && (
                      <span className="text-xs text-muted-foreground">{formatMs(lastMeta.usage.latency_ms)}</span>
                    )}
                  </div>
                  {isFallbackMode(lastMeta.mode) && <FallbackWarning what="responses" />}
                  <p className="whitespace-pre-wrap leading-relaxed">{lastMeta.answer}</p>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>
              {mode === 'document'
                ? 'How document ask works'
                : mode === 'redmine'
                  ? 'Redmine MCP tools'
                  : mode === 'gitlab'
                    ? 'GitLab MCP tools'
                    : isWorkforce
                      ? 'Verify company headcount'
                      : 'Verify against master data'}
            </CardTitle>
            <CardDescription>
              {mode === 'document'
                ? 'Document Agent extracts text and answers via Ollama when available.'
                : mode === 'redmine'
                  ? 'Live calls to self-hosted Redmine (same REST as list_redmine_projects / issues).'
                  : mode === 'gitlab'
                    ? 'Live calls to GitLab (repos, MRs, issues — same as GitLab MCP).'
                    : isWorkforce
                      ? 'Live totals from GET /api/hrms/workforce — compare with the agent answer.'
                      : 'Leave balances for the employee used in the last personal HRMS answer.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {mode === 'document' ? (
              <ol className="list-decimal space-y-2 pl-4 text-sm text-muted-foreground">
                <li>Attach any text-based PDF, DOCX, TXT, MD, or CSV.</li>
                <li>Ask “Summarize…” or a specific question.</li>
                <li>Also available from Agent Builder → Execute with an attachment.</li>
              </ol>
            ) : mode === 'redmine' || mode === 'gitlab' ? (
              <div className="space-y-3 text-sm text-muted-foreground">
                <ol className="list-decimal space-y-2 pl-4">
                  <li>
                    Open Ask Agent → {mode === 'gitlab' ? 'GitLab' : 'Redmine'} (or{' '}
                    <code className="text-xs">/agents/ask?mode={mode}</code>).
                  </li>
                  <li>Try a quick prompt from the chips below the Ask button.</li>
                  <li>
                    {mode === 'gitlab'
                      ? 'Follow up with MRs, issues, or “Describe project …”.'
                      : 'Follow up with “Summarize issue #1” or “Show open issues”.'}
                  </li>
                </ol>
                <p>
                  UI:{' '}
                  <a
                    className="text-primary underline"
                    href={mode === 'gitlab' ? 'http://localhost:8929' : 'http://localhost:3000'}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {mode === 'gitlab' ? 'localhost:8929' : 'localhost:3000'}
                  </a>
                  {' · '}
                  MCP: <Link className="text-primary underline" to="/integrations/mcp">Integrations → MCP Servers</Link>
                </p>
                {lastMeta?.notice && <p className="rounded-md border border-border bg-surface px-3 py-2 text-xs text-foreground">{lastMeta.notice}</p>}
                {lastMeta?.sources?.length ? (
                  <ul className="space-y-1 text-xs">
                    {lastMeta.sources.map((s) => (
                      <li key={`${s.title}-${s.source}`} className="font-mono">
                        {s.title} <span className="text-muted-foreground">({s.source})</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : isWorkforce ? (
              workforceQ.isLoading ? (
                <LoadingState label="Loading workforce…" />
              ) : workforceQ.data ? (
                <div className="space-y-3 text-sm">
                  <p>
                    <strong>{workforceQ.data.total_employees}</strong> total ·{' '}
                    <strong>{workforceQ.data.active_employees}</strong> active ·{' '}
                    {workforceQ.data.inactive_employees} inactive
                  </p>
                  <ul className="space-y-1">
                    {workforceQ.data.by_department.map((d) => (
                      <li key={d.department} className="flex justify-between border-b border-border/60 py-1 text-xs">
                        <span>{d.department}</span>
                        <span className="font-mono">{d.employees}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Ask “How many employees…?” to load headcount.</p>
              )
            ) : !resolvedCode ? (
              <p className="text-sm text-muted-foreground">Ask a leave/attendance question, or company headcount above.</p>
            ) : verifyQ.isLoading ? (
              <LoadingState label="Loading master data…" />
            ) : verifyQ.isError ? (
              <p className="text-sm text-danger">{errorMessage(verifyQ.error)}</p>
            ) : verifyQ.data ? (
              <div className="space-y-4 text-sm">
                <div>
                  <p className="font-medium">
                    {verifyQ.data.employee.first_name} {verifyQ.data.employee.last_name}{' '}
                    <span className="font-mono text-xs text-muted-foreground">({verifyQ.data.employee.employee_code})</span>
                  </p>
                </div>
                <ul className="space-y-2">
                  {verifyQ.data.leave_balances.map((b) => (
                    <li key={b.name} className="flex items-center justify-between rounded-md border border-border px-3 py-2">
                      <span>{b.name}</span>
                      <span className="font-mono text-xs">
                        <strong>{b.remaining}</strong> left · {b.used}/{b.entitled} used
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
