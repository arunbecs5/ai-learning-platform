/**
 * Tolerant parsing helpers. The backend contract for several new endpoints is still settling, so
 * normalizers accept common aliases (snake_case variants) and never invent values: anything
 * missing stays undefined and the UI renders it as "not reported".
 */
export type Raw = Record<string, unknown>;

export const rec = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});

export function pick(r: Raw, ...keys: string[]): unknown {
  for (const k of keys) {
    const v = r[k];
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}

export function str(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return undefined;
}

export function num(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
  return undefined;
}

export function bool(v: unknown): boolean | undefined {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return undefined;
}

export function id(v: unknown, fallback: string): string | number {
  return typeof v === 'string' || typeof v === 'number' ? v : fallback;
}

/** Accepts `[...]` or `{ <key>: [...] }` / `{ items|data|results: [...] }`. */
export function asList(data: unknown, ...keys: string[]): Raw[] {
  if (Array.isArray(data)) return data.map(rec);
  const r = rec(data);
  for (const k of [...keys, 'items', 'data', 'results']) {
    const v = r[k];
    if (Array.isArray(v)) return v.map(rec);
  }
  return [];
}

export function numArray(v: unknown): number[] {
  return Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
}

export function strArray(v: unknown): string[] {
  if (typeof v === 'string') return [v];
  return Array.isArray(v) ? v.map((x) => str(x)).filter((x): x is string => !!x) : [];
}
