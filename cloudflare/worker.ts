export type Parameter = string | number | null;
export type Statement = { sql: string; params: Parameter[] };
export type Query = { environment: 'development' | 'production'; statements: Statement[] };

const MAX_BODY_BYTES = 1_048_576;
const MAX_SQL_BYTES = 100_000;
const encoder = new TextEncoder();

export class InvalidRequest extends Error {
  constructor(public status: number, message: string) { super(message); }
}

function parameter(value: unknown): value is Parameter {
  return value === null || typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value));
}

function statement(value: unknown): value is Statement {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<Statement>;
  return typeof item.sql === 'string' && item.sql.trim().length > 0
    && encoder.encode(item.sql).byteLength <= MAX_SQL_BYTES
    && Array.isArray(item.params) && item.params.length <= 100 && item.params.every(parameter);
}

export async function readQuery(request: Request): Promise<Query> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new InvalidRequest(415, 'Expected application/json');
  }
  if (Number(request.headers.get('content-length')) > MAX_BODY_BYTES) {
    throw new InvalidRequest(413, 'Request too large');
  }
  if (!request.body) throw new InvalidRequest(400, 'Invalid query');
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  let body = '';
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new InvalidRequest(413, 'Request too large');
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    body += decoder.decode();
  } finally { reader.releaseLock(); }
  let value: unknown;
  try { value = JSON.parse(body); } catch { throw new InvalidRequest(400, 'Invalid JSON'); }
  if (!value || typeof value !== 'object') throw new InvalidRequest(400, 'Invalid query');
  const query = value as Partial<Query>;
  if (!['development', 'production'].includes(query.environment || '')
    || !Array.isArray(query.statements) || query.statements.length < 1 || query.statements.length > 50
    || !query.statements.every(statement)) throw new InvalidRequest(400, 'Invalid query');
  return query as Query;
}


type Prepared = { bind(...params: Parameter[]): Prepared };
export interface GatewayEnvironment {
  APP_ENV: string;
  D1_GATEWAY_TOKEN: string;
  DB: { prepare(sql: string): Prepared; batch(statements: Prepared[]): Promise<unknown[]> };
}

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'no-store' } });
}

function rejected(error: string, status: number) {
  return json({ error, committed: false }, status);
}

async function authorized(request: Request, secret: string) {
  const supplied = request.headers.get('authorization');
  if (!supplied?.startsWith('Bearer ') || supplied.length > 1024) return false;
  const encoder = new TextEncoder();
  const digest = (value: string) => crypto.subtle.digest('SHA-256', encoder.encode(value));
  const [actual, expected] = await Promise.all([digest(supplied.slice(7)), digest(secret)]);
  const left = new Uint8Array(actual);
  const right = new Uint8Array(expected);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  return difference === 0;
}

export default {
  async fetch(request: Request, env: GatewayEnvironment): Promise<Response> {
    if (new URL(request.url).pathname !== '/query') return rejected('Not found', 404);
    if (request.method !== 'POST') return rejected('Method not allowed', 405);
    if (!['development', 'production'].includes(env.APP_ENV)
      || !env.DB || !env.D1_GATEWAY_TOKEN || env.D1_GATEWAY_TOKEN.length < 32) {
      return rejected('Gateway unavailable', 503);
    }
    if (!await authorized(request, env.D1_GATEWAY_TOKEN)) return rejected('Unauthorized', 401);
    let results: unknown[];
    try {
      const query = await readQuery(request);
      if (query.environment !== env.APP_ENV) return rejected('Environment mismatch', 409);
      const statements = query.statements.map(({ sql, params }) => env.DB.prepare(sql).bind(...params));
      // D1 batches execute sequentially and roll back the full batch if any statement fails.
      results = await env.DB.batch(statements);
    } catch (error) {
      if (error instanceof InvalidRequest) return rejected(error.message, error.status);
      return rejected('Database query failed', 500);
    }
    // Response serialization errors after commit must not claim the batch was rolled back.
    return json({ results });
  },
};
