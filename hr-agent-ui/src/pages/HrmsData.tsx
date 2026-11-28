import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import { getEmployeeDetail, listEmployees, type HrmsEmployee } from '../api/hrms';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../components/ui/Card';
import { DataTable } from '../components/ui/DataTable';
import { EmptyState } from '../components/ui/EmptyState';
import { Input } from '../components/ui/Input';
import { LoadingState } from '../components/ui/LoadingState';
import { PageHeader } from '../components/ui/PageHeader';
import { ErrorState } from '../components/ui/QueryBoundary';
import { formatNumber } from '../lib/utils';

export function HrmsDataPage() {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('EMP0002');
  const [q, setQ] = useState('');

  const listQ = useQuery({
    queryKey: ['hrms', 'employees', q],
    queryFn: () => listEmployees({ q: q || undefined, limit: 50 }),
  });

  const detailQ = useQuery({
    queryKey: ['hrms', 'employee', selected],
    queryFn: () => getEmployeeDetail(selected),
    enabled: !!selected,
  });

  const employees = listQ.data?.employees ?? [];
  const detail = detailQ.data;

  const columns = useMemo(
    () => [
      { key: 'code', header: 'Code', cell: (e: HrmsEmployee) => <span className="font-mono text-xs">{e.employee_code}</span> },
      { key: 'name', header: 'Name', cell: (e: HrmsEmployee) => `${e.first_name} ${e.last_name}` },
      { key: 'dept', header: 'Department', cell: (e: HrmsEmployee) => e.department ?? '-' },
      { key: 'role', header: 'Designation', cell: (e: HrmsEmployee) => e.designation ?? '-' },
      {
        key: 'leave',
        header: 'Leave left',
        cell: (e: HrmsEmployee) =>
          e.leave_remaining_total != null ? formatNumber(Number(e.leave_remaining_total)) : '-',
      },
    ],
    [],
  );

  return (
    <>
      <PageHeader
        title="HRMS Data"
        description="Seeded synthetic master data (200 employees). Use this to verify Ask Agent leave/attendance answers."
        actions={
          <Link to="/agents/ask">
            <Button size="sm">Ask Agent</Button>
          </Link>
        }
      />

      <div className="grid gap-4 lg:grid-cols-[1.2fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Employees</CardTitle>
            <CardDescription>
              {listQ.data ? `${formatNumber(listQ.data.total)} total` : 'Loading…'} · click a row to inspect balances
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <form
              className="flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                setQ(search.trim());
              }}
            >
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search code, name, email…"
                aria-label="Search employees"
              />
              <Button type="submit" variant="outline" size="sm">
                Search
              </Button>
            </form>
            {listQ.isLoading ? (
              <LoadingState label="Loading employees…" />
            ) : listQ.isError ? (
              <ErrorState error={listQ.error} onRetry={() => void listQ.refetch()} />
            ) : employees.length === 0 ? (
              <EmptyState icon={<Users className="h-5 w-5" />} title="No employees" description="No rows matched your search." />
            ) : (
              <DataTable
                rows={employees}
                columns={columns}
                rowKey={(e) => e.employee_code}
                onRowClick={(e) => setSelected(e.employee_code)}
              />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{selected}</CardTitle>
            <CardDescription>Leave balances, recent applications, prior-month attendance</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {detailQ.isLoading ? (
              <LoadingState label="Loading detail…" />
            ) : detailQ.isError ? (
              <ErrorState error={detailQ.error} onRetry={() => void detailQ.refetch()} />
            ) : !detail ? null : (
              <>
                <div className="text-sm">
                  <p className="font-medium">
                    {detail.employee.first_name} {detail.employee.last_name}
                  </p>
                  <p className="text-xs text-muted-foreground">{detail.employee.email}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {detail.employee.designation}
                    {detail.employee.department ? ` · ${detail.employee.department}` : ''}
                  </p>
                </div>

                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Leave balances</h4>
                  <ul className="space-y-2">
                    {detail.leave_balances.map((b) => (
                      <li key={b.name} className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm">
                        <span>{b.name}</span>
                        <span className="font-mono text-xs">
                          <Badge variant="success">{b.remaining} left</Badge>
                          <span className="ml-2 text-muted-foreground">
                            {b.used}/{b.entitled} used
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Attendance ({detail.attendance.period})
                  </h4>
                  <ul className="space-y-1 text-sm">
                    {detail.attendance.breakdown.map((r) => (
                      <li key={r.status} className="flex justify-between">
                        <span className="capitalize">{r.status}</span>
                        <span className="font-mono text-xs">{r.days} days</span>
                      </li>
                    ))}
                    {detail.attendance.breakdown.length === 0 && (
                      <li className="text-xs text-muted-foreground">No attendance rows for that period.</li>
                    )}
                  </ul>
                </div>

                <div>
                  <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Recent leave applications</h4>
                  <ul className="max-h-48 space-y-2 overflow-auto text-xs">
                    {detail.leave_applications.map((a) => (
                      <li key={a.id} className="rounded-md border border-border px-2 py-1.5">
                        <div className="flex justify-between gap-2">
                          <span className="font-medium">{a.leave_type}</span>
                          <Badge variant={a.status === 'approved' ? 'success' : a.status === 'rejected' ? 'danger' : 'warning'}>
                            {a.status}
                          </Badge>
                        </div>
                        <p className="text-muted-foreground">
                          {a.start_date} → {a.end_date} · {a.days} day(s)
                        </p>
                      </li>
                    ))}
                    {detail.leave_applications.length === 0 && (
                      <li className="text-muted-foreground">No applications.</li>
                    )}
                  </ul>
                </div>

                <Link to={`/agents/ask?employee=${encodeURIComponent(selected)}`}>
                  <Button size="sm" variant="outline" className="w-full">
                    Ask about {selected}
                  </Button>
                </Link>
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
