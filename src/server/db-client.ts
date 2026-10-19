import type { SqlStatement } from './db-statements';

export type QueryResult = {
  results: Record<string, unknown>[];
  meta: { last_row_id: number; changes: number };
};

export class D1RejectedError extends Error {
  constructor(public status: number) { super(`D1 gateway rejected the query (${status})`); }
}

export function databaseConfig() {
  const environment = process.env.APP_ENV || (process.env.NODE_ENV === 'production' ? '' : 'development');
  if (environment !== 'development' && environment !== 'production') {
    throw new Error('APP_ENV must explicitly select development or production');
  }
  const endpoint = process.env.D1_GATEWAY_URL;
  const token = process.env.D1_GATEWAY_TOKEN;
  if (!endpoint || !token || token.length < 32) throw new Error('D1_GATEWAY_URL and a 32-character D1_GATEWAY_TOKEN are required');
  const url = new URL(endpoint);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/query'
    || (url.protocol !== 'https:' && !(environment === 'development' && local && url.protocol === 'http:'))) {
    throw new Error('D1_GATEWAY_URL must be an HTTPS /query endpoint (local HTTP is allowed for development)');
  }
  return { endpoint, token, environment };
}

function isResult(value: unknown): value is QueryResult {
  if (!value || typeof value !== 'object') return false;
  const result = value as Partial<QueryResult> & { success?: boolean };
  return result.success !== false && Array.isArray(result.results)
    && result.results.every(row => row !== null && typeof row === 'object' && !Array.isArray(row))
    && typeof result.meta?.changes === 'number' && typeof result.meta?.last_row_id === 'number';
}

export async function executeBatch(statements: SqlStatement[]): Promise<QueryResult[]> {
  if (statements.length > 50) throw new Error('A D1 batch cannot exceed 50 statements');
  const { endpoint, token, environment } = databaseConfig();
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(30_000),
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ environment, statements }),
  }).catch(() => { throw new Error('D1 gateway request failed; commit outcome is unknown'); });
  if (!response.ok) {
    const failure: unknown = await response.json().catch(() => null);
    if (failure && typeof failure === 'object' && 'committed' in failure && failure.committed === false) {
      throw new D1RejectedError(response.status);
    }
    throw new Error(`D1 gateway request failed (${response.status})`);
  }
  const payload: unknown = await response.json().catch(() => { throw new Error('Invalid D1 gateway response'); });
  const results = payload && typeof payload === 'object' && 'results' in payload ? payload.results : undefined;
  if (!Array.isArray(results) || results.length !== statements.length || !results.every(isResult)) {
    throw new Error('Invalid D1 gateway response');
  }
  return results;
}
