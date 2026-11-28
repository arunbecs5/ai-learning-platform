export const API_BASE: string = (import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000').replace(/\/+$/, '');

export class ApiError extends Error {
  status: number;
  body: string;
  constructor(status: number, body: string) {
    super(`API ${status}: ${body || 'request failed'}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, init);
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new ApiError(response.status, text);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  if (!text) return undefined as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    return text as unknown as T;
  }
}

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

export function get<T>(path: string): Promise<T> {
  return request<T>(path, { headers: { Accept: 'application/json' } });
}

export function post<T, B = unknown>(path: string, body: B): Promise<T> {
  return request<T>(path, { method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(body) });
}

export function patch<T, B = unknown>(path: string, body: B): Promise<T> {
  return request<T>(path, { method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(body) });
}

export function del<T = void>(path: string): Promise<T> {
  return request<T>(path, { method: 'DELETE', headers: { Accept: 'application/json' } });
}

/** Multipart upload. Do not set Content-Type; the browser adds the boundary. */
export function postForm<T>(path: string, form: FormData): Promise<T> {
  return request<T>(path, { method: 'POST', headers: { Accept: 'application/json' }, body: form });
}

/** True when the backend route is simply not implemented yet (404 / 405 / 501). */
export function isMissingEndpoint(error: unknown): boolean {
  return error instanceof ApiError && (error.status === 404 || error.status === 405 || error.status === 501);
}

/** Human readable message for an API/network error. */
export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (isMissingEndpoint(error)) return `Endpoint not available on the backend yet (HTTP ${error.status}).`;
    try {
      const parsed = JSON.parse(error.body) as { detail?: unknown; message?: unknown };
      const d = parsed.detail ?? parsed.message;
      if (typeof d === 'string') return `${d} (HTTP ${error.status})`;
      if (d) return `${JSON.stringify(d)} (HTTP ${error.status})`;
    } catch {
      /* body was not JSON */
    }
    return error.message;
  }
  if (error instanceof TypeError) return `Could not reach the API at ${API_BASE}. Is the backend running?`;
  return error instanceof Error ? error.message : 'Unknown error';
}
