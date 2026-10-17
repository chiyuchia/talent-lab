export type Row = Record<string, unknown> & { id: number };

export function decode<T>(value: unknown, fallback: T): T {
  if (typeof value !== "string") return (value ?? fallback) as T;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

export function iso(value: unknown) {
  if (!value) return "";
  const text = String(value).replace(" ", "T");
  return /(?:Z|[+-]\d{2}:\d{2})$/.test(text) ? text : `${text}Z`;
}
