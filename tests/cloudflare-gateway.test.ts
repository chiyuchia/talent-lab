import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTestDatabase } from './helpers/d1';

let directory: string;
let fixture: Awaited<ReturnType<typeof createTestDatabase>>;
const select = { sql: 'SELECT 1 AS value', params: [] };

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'talent-lab-gateway-'));
  fixture = await createTestDatabase(directory, { initialize: false });
});
after(async () => {
  await fixture?.dispose();
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function request(body: unknown, headers: Record<string, string> = {}) {
  const response = await fetch(fixture.url, { method: 'POST', headers: {
    'Content-Type': 'application/json', Authorization: `Bearer ${fixture.token}`, ...headers,
  }, body: JSON.stringify(body) });
  await response.clone().arrayBuffer();
  return response;
}

test('gateway executes parameterized queries and returns the D1 result contract', async () => {
  const response = await request({ environment: 'development', statements: [{ sql: 'SELECT ? AS value', params: ['safe value'] }] });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const result = await response.json() as { results: { results: unknown[]; meta: { changes: number; last_row_id: number } }[] };
  assert.deepEqual(result.results[0].results, [{ value: 'safe value' }]);
  assert.equal(typeof result.results[0].meta.changes, 'number');
  assert.equal(typeof result.results[0].meta.last_row_id, 'number');
});

test('gateway rejects unauthenticated requests and cross-environment writes', async () => {
  const payload = { environment: 'development', statements: [select] };
  assert.equal((await request(payload, { Authorization: '' })).status, 401);
  assert.equal((await request(payload, { Authorization: 'Bearer incorrect-secret' })).status, 401);
  assert.equal((await request({ environment: 'production', statements: [
    { sql: 'CREATE TABLE forbidden (id INTEGER)', params: [] },
  ] })).status, 409);
  assert.equal(await fixture.db.prepare("SELECT name FROM sqlite_schema WHERE name = 'forbidden'").first(), null);
});

test('gateway rejects invalid payloads and bounds request and query size', async () => {
  for (const statements of [[], new Array(51).fill(select), [{ sql: '', params: [] }],
    [{ sql: 'SELECT ?', params: [{}] }], [{ sql: 'SELECT ?', params: new Array(101).fill(null) }],
    [{ sql: ' '.repeat(100_001) + 'SELECT 1', params: [] }]]) {
    assert.equal((await request({ environment: 'development', statements })).status, 400);
  }
  assert.equal((await request({ environment: 'development', statements: [select] }, { 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await request({ environment: 'development', statements: [
    { sql: 'SELECT ?', params: ['x'.repeat(1_048_576)] },
  ] }, { Connection: 'close' })).status, 413);
  const malformed = await fetch(fixture.url, { method: 'POST', headers: {
    Authorization: `Bearer ${fixture.token}`, 'Content-Type': 'application/json',
  }, body: '{' });
  assert.equal(malformed.status, 400);
  await malformed.json();
});

test('a failing D1 batch rolls back preceding writes and hides query details', async () => {
  await fixture.db.prepare('CREATE TABLE atomic_check (id INTEGER PRIMARY KEY, value TEXT)').run();
  const response = await request({ environment: 'development', statements: [
    { sql: 'INSERT INTO atomic_check VALUES (1, ?)', params: ['private candidate details'] },
    { sql: 'INSERT INTO atomic_check VALUES (1, ?)', params: ['duplicate'] },
  ] });
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: 'Database query failed', committed: false });
  assert.equal(await fixture.db.prepare('SELECT COUNT(*) AS count FROM atomic_check').first('count'), 0);
});

test('gateway exposes only its authenticated query route', async () => {
  const method = await fetch(fixture.url);
  assert.equal(method.status, 405);
  await method.json();
  const path = await fetch(new URL('/unknown', fixture.url));
  assert.equal(path.status, 404);
  await path.json();
});
