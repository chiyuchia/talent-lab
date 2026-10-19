import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { databaseConfig, D1RejectedError, executeBatch } from '../src/server/db-client';

const keys = ['APP_ENV', 'NODE_ENV', 'D1_GATEWAY_URL', 'D1_GATEWAY_TOKEN'] as const;
const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
const query = [{ sql: 'INSERT INTO private_record(value) VALUES (?)', params: ['private record'] }];
beforeEach(() => Object.assign(process.env, {
  APP_ENV: 'development', NODE_ENV: 'test', D1_GATEWAY_URL: 'http://127.0.0.1:8787/query',
  D1_GATEWAY_TOKEN: 'isolated-development-gateway-secret',
}));
afterEach(() => {
  for (const key of keys) {
    if (saved[key] === undefined) delete process.env[key];
    else Object.assign(process.env, { [key]: saved[key] });
  }
});

test('database config keeps development and production targets explicit', () => {
  assert.equal(databaseConfig().environment, 'development');
  Object.assign(process.env, { NODE_ENV: 'production', APP_ENV: '' });
  assert.throws(databaseConfig, /APP_ENV/);
  process.env.APP_ENV = 'production';
  assert.throws(databaseConfig, /HTTPS/);
  process.env.D1_GATEWAY_URL = 'https://production.example/query';
  assert.equal(databaseConfig().environment, 'production');
  process.env.APP_ENV = 'development';
  assert.equal(databaseConfig().environment, 'development');
});

test('database config rejects unsafe or ambiguous gateway URLs', () => {
  for (const url of ['http://remote.example/query', 'https://name:secret@example.com/query',
    'https://example.com/query?secret=hidden', 'https://example.com/query#fragment', 'https://example.com/']) {
    process.env.D1_GATEWAY_URL = url;
    assert.throws(databaseConfig);
  }
  process.env.D1_GATEWAY_URL = 'https://example.com/query';
  process.env.D1_GATEWAY_TOKEN = 'short';
  assert.throws(databaseConfig, /32-character/);
});

test('database transport sends environment and parameters and forbids redirects', async context => {
  const result = { results: [], meta: { changes: 1, last_row_id: 42 } };
  const mocked = context.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    assert.equal(input, process.env.D1_GATEWAY_URL);
    assert.equal(init?.redirect, 'error');
    assert.equal(init?.cache, 'no-store');
    assert.ok(init?.signal);
    assert.equal(new Headers(init?.headers).get('authorization'), `Bearer ${process.env.D1_GATEWAY_TOKEN}`);
    assert.deepEqual(JSON.parse(String(init?.body)), { environment: 'development', statements: query });
    return Response.json({ results: [result] });
  });
  assert.deepEqual(await executeBatch(query), [result]);
  assert.equal(mocked.mock.callCount(), 1);
});

test('only an explicit uncommitted response is a known rejection and never exposes details', async context => {
  const mocked = context.mock.method(globalThis, 'fetch', async () =>
    Response.json({ committed: false, error: 'SQL and secret details' }, { status: 500 }));
  await assert.rejects(executeBatch(query), error => {
    assert.ok(error instanceof D1RejectedError);
    assert.equal(error.status, 500);
    assert.doesNotMatch(error.message, /SQL|secret|private/);
    return true;
  });
  assert.equal(mocked.mock.callCount(), 1);
});

test('transport failure and unmarked HTTP errors remain ambiguous and are never retried', async context => {
  for (const reply of [() => { throw new Error('Connection lost with private upstream details'); },
    () => new Response('private upstream details', { status: 502 }),
    () => Response.json({ error: 'private details' }, { status: 500 })]) {
    const mocked = context.mock.method(globalThis, 'fetch', async () => reply());
    await assert.rejects(executeBatch(query), error => {
      assert.ok(error instanceof Error);
      assert.equal(error instanceof D1RejectedError, false);
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
    assert.equal(mocked.mock.callCount(), 1);
    mocked.mock.restore();
  }
});

test('malformed successful responses cannot be mistaken for a successful write', async context => {
  for (const payload of [{}, { results: [] }, { results: [{ results: [], meta: {} }] },
    { results: [{ success: false, results: [], meta: { changes: 0, last_row_id: 0 } }] }]) {
    const mocked = context.mock.method(globalThis, 'fetch', async () => Response.json(payload));
    await assert.rejects(executeBatch(query), /Invalid D1 gateway response/);
    assert.equal(mocked.mock.callCount(), 1);
    mocked.mock.restore();
  }
  const malformed = context.mock.method(globalThis, 'fetch', async () => new Response('private non-JSON response'));
  await assert.rejects(executeBatch(query), error => {
    assert.ok(error instanceof Error);
    assert.equal(error instanceof D1RejectedError, false);
    assert.equal(error.message, 'Invalid D1 gateway response');
    return true;
  });
  assert.equal(malformed.mock.callCount(), 1);
});
