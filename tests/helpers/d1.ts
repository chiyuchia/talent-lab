import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import ts from 'typescript';
import { initializeSchema } from '../../src/server/schema';

export async function createTestDatabase(directory: string, options: { initialize?: boolean } = {}) {
  const source = await readFile(new URL('../../cloudflare/worker.ts', import.meta.url), 'utf8');
  const script = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022,
  } }).outputText;
  const token = randomBytes(32).toString('hex');
  const runtime = new Miniflare(convertV4MiniflareOptions({ modules: true, script, host: '127.0.0.1', port: 0,
    compatibilityDate: '2026-10-17', d1Databases: { DB: 'test-database' },
    resourcePersistencePath: join(directory, 'd1'), cf: false, telemetry: { enabled: false },
    bindings: { APP_ENV: 'development', D1_GATEWAY_TOKEN: token } }));
  const url = new URL('/query', await runtime.ready).href;
  process.env.APP_ENV = 'development';
  process.env.D1_GATEWAY_URL = url;
  process.env.D1_GATEWAY_TOKEN = token;
  process.env.AI_MODE = 'mock';
  const db = await runtime.getD1Database('DB');
  async function reset() {
    // Each fixture owns an isolated directory and local Worker. Never touches a remote database.
    for (const table of ['score_result', 'application_event', 'job_description', 'resume_profile', 'candidate', 'talent_lab_migrations']) {
      await db.prepare(`DROP TABLE IF EXISTS "${table}"`).run();
    }
    await initializeSchema();
  }
  try { if (options.initialize !== false) await initializeSchema(); }
  catch (error) { await runtime.dispose(); throw error; }
  return { db, reset, dispose: () => runtime.dispose(), url, token };
}
