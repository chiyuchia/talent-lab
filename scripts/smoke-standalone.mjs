import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdtemp, readdir, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { once } from 'node:events';
import { createTestDatabase } from '../tests/helpers/d1.ts';

// Run outside the checkout so missing runtime dependencies cannot resolve from root node_modules.
const directory = await mkdtemp(join(tmpdir(), 'talent-lab-standalone-'));
const application = join(directory, 'app');
let child;
let database;
let env;
let base;
let logs = '';
let cookie = '';

async function initializeDatabase() {
  const migration = spawn(process.execPath, ['.db-tools/init-db.mjs', '--environment=development'], {
    cwd: application, env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  migration.stdout.on('data', chunk => { logs += chunk; });
  migration.stderr.on('data', chunk => { logs += chunk; });
  const [code] = await once(migration, 'exit');
  assert.equal(code, 0, `Standalone D1 migration failed: ${logs}`);
}

async function start() {
  child = spawn(process.execPath, ['server.js'], { cwd: application, env, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', chunk => { logs += chunk; });
  child.stderr.on('data', chunk => { logs += chunk; });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`Standalone exited early: ${logs}`);
    try { if ((await fetch(`${base}/api/health`)).ok) return; } catch { /* Wait for listener. */ }
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error(`Standalone startup timed out: ${logs}`);
}
async function stop() {
  const running = child;
  child = undefined;
  if (running && running.exitCode === null && running.signalCode === null) { running.kill('SIGTERM'); await once(running, 'exit'); }
}
async function api(path, method = 'GET', body) {
  const response = await fetch(`${base}/api/${path}`, { method,
    headers: { cookie, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  assert.ok(response.ok, `${method} ${path}: ${response.status} ${await response.clone().text()}`);
  return { response, data: (await response.json()).data };
}
function pdf() {
  const stream = 'BT /F1 12 Tf 50 750 Td (Ada Lovelace React TypeScript ada@example.com) Tj ET';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let value = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, index) => { offsets.push(value.length); value += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = value.length;
  value += `xref\n0 6\n0000000000 65535 f \n${offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  return `${value}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
}

try {
  assert.deepEqual((await readdir('.next/standalone')).filter(name => /^\.env(?:\.|$)/.test(name)), [],
    'Standalone output must not contain local environment files');
  database = await createTestDatabase(directory, { initialize: false });
  const portServer = createServer();
  await new Promise(resolve => portServer.listen(0, '127.0.0.1', resolve));
  const port = portServer.address().port;
  await new Promise(resolve => portServer.close(resolve));
  base = `http://127.0.0.1:${port}`;
  env = { ...process.env, NODE_ENV: 'production', APP_ENV: 'development', PORT: String(port), HOSTNAME: '127.0.0.1',
    D1_GATEWAY_URL: database.url, D1_GATEWAY_TOKEN: database.token, UPLOAD_DIR: join(directory, 'uploads'),
    APP_ACCESS_KEY: 'smoke-access-key', SESSION_SECRET: 'isolated-smoke-session-secret-at-least-32-characters',
    SESSION_COOKIE_SECURE: 'false', AI_MODE: 'mock', RESUME_STORAGE_BACKEND: 'local', NEXT_TELEMETRY_DISABLED: '1' };
  await cp(resolve('.next/standalone'), application, { recursive: true, verbatimSymlinks: true });
  await cp(resolve('.next/static'), join(application, '.next/static'), { recursive: true });
  await cp(resolve('public'), join(application, 'public'), { recursive: true });
  await cp(resolve('.db-tools'), join(application, '.db-tools'), { recursive: true });
  await initializeDatabase();
  await start();
  assert.equal((await fetch(`${base}/api/candidates`)).status, 401);
  const page = await fetch(`${base}/login`);
  assert.equal(page.status, 200);
  const html = await page.text();
  const script = html.match(/src="(\/_next\/static\/[^\"]+)"/)[1];
  assert.equal((await fetch(`${base}${script}`)).status, 200);
  const login = await api('auth/login', 'POST', { access_key: env.APP_ACCESS_KEY });
  cookie = login.response.headers.get('set-cookie').split(';')[0];
  const form = new FormData();
  form.append('files', new Blob([pdf()], { type: 'application/pdf' }), 'resume.pdf');
  const upload = await fetch(`${base}/api/uploads/resumes`, { method: 'POST', headers: { cookie }, body: form });
  assert.equal(upload.status, 202);
  const batch = (await upload.json()).data;
  const stream = await fetch(`${base}/api/uploads/${batch.upload_id}/events`, { headers: { cookie } });
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const frames = await stream.text();
  assert.doesNotMatch(frames, /event: error/, frames);
  assert.match(frames, /event: completed/);
  const id = batch.candidates[0].id;
  const candidate = (await api(`candidates/${id}`)).data;
  assert.equal(candidate.profile.email, 'ada@example.com');
  assert.equal((await fetch(`${base}/api/candidates/${id}/pdf`, { headers: { cookie } })).status, 200);
  const job = (await api('jobs', 'POST', { company_name: 'Example', title: 'Engineer', raw_jd: 'React TypeScript engineer',
    skill_requirements: [{ name: 'React', importance: 'required' }] })).data;
  const score = (await api('scores', 'POST', { candidate_id: id, job_ids: [job.id] })).data;
  assert.equal(score.items[0].skill_score, 100);
  await stop();
  await start();
  assert.equal((await api(`candidates/${id}`)).data.parse_status, 'completed');
  assert.equal((await api('scores')).data.items.length, 1);
  console.log('Standalone smoke passed: bundled D1 migration, static assets, auth, PDF upload, SSE, profile, scoring and restart persistence.');
} catch (error) {
  console.error(logs);
  throw error;
} finally {
  await stop();
  await database?.dispose();
  await rm(directory, { recursive: true, force: true });
}
