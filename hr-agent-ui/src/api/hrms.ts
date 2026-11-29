import { get, postForm } from './client';
import type { ChatResponse } from './types';

export interface HrmsEmployee {
  id: number;
  employee_code: string;
  first_name: string;
  last_name: string;
  email: string;
  designation?: string;
  department?: string | null;
  active?: boolean;
  leave_remaining_total?: number;
}

export interface LeaveBalanceRow {
  name: string;
  entitled: number;
  used: number;
  remaining: number;
}

export interface LeaveApplicationRow {
  id: number;
  leave_type: string;
  start_date: string;
  end_date: string;
  days: number;
  status: string;
  reason?: string | null;
}

export interface EmployeeDetail {
  employee: HrmsEmployee & {
    joined_on?: string | null;
    manager_code?: string | null;
  };
  leave_balances: LeaveBalanceRow[];
  leave_applications: LeaveApplicationRow[];
  attendance: {
    period: string;
    breakdown: { status: string; days: number; late_minutes: number }[];
  };
}

export async function listEmployees(params?: { q?: string; limit?: number; offset?: number }) {
  const sp = new URLSearchParams();
  if (params?.q) sp.set('q', params.q);
  if (params?.limit != null) sp.set('limit', String(params.limit));
  if (params?.offset != null) sp.set('offset', String(params.offset));
  const qs = sp.toString();
  return get<{ total: number; limit: number; offset: number; employees: HrmsEmployee[] }>(
    `/api/hrms/employees${qs ? `?${qs}` : ''}`,
  );
}

export const getEmployeeDetail = (code: string) => get<EmployeeDetail>(`/api/hrms/employees/${encodeURIComponent(code)}`);
export const getLeaveBalance = (code: string) => get<LeaveBalanceRow[]>(`/api/hrms/leave-balance/${encodeURIComponent(code)}`);

export interface WorkforceSummary {
  total_employees: number;
  active_employees: number;
  inactive_employees: number;
  by_department: { department: string; employees: number }[];
  by_designation: { designation: string; employees: number }[];
}

export const getWorkforceSummary = () => get<WorkforceSummary>('/api/hrms/workforce');

export async function askAgent(opts: {
  question: string;
  employee_code?: string;
  file?: File | null;
  history?: { role: string; content: string }[];
  mode?: 'document' | 'hrms' | 'redmine' | 'gitlab';
}): Promise<ChatResponse> {
  const form = new FormData();
  form.append('question', opts.question);
  if (opts.mode) form.append('mode', opts.mode);
  if (opts.employee_code) form.append('employee_code', opts.employee_code);
  if (opts.history?.length) form.append('history', JSON.stringify(opts.history));
  if (opts.file) form.append('file', opts.file, opts.file.name);
  return postForm<ChatResponse>('/api/chat/ask', form);
}
