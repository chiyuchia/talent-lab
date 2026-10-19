import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { handleApi } from '../src/server/handler';
import { get, insert, update } from '../src/server/db';
import { createTestDatabase } from './helpers/d1';

const directory = mkdtempSync(join(tmpdir(), 'talent-lab-api-'));
const database = await createTestDatabase(directory);
process.env.UPLOAD_DIR = join(directory, 'uploads');
process.env.APP_ACCESS_KEY = 'test-access-key';
process.env.SESSION_SECRET = 'test-session-secret-at-least-32-characters';
process.env.AI_MODE = 'mock';
process.env.RESUME_STORAGE_BACKEND = 'local';
let cookie = '';

async function request(path: string, method = 'GET', body?: unknown, authorized = true) {
  const response = await handleApi(new Request(`http://localhost/api/${path}`, {
    method, headers: { ...(authorized ? { cookie } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  }), path.split('?')[0].split('/'));
  return { status: response.status, body: await response.json(), response };
}

beforeEach(async () => {
  await database.reset();
  const login = await request('auth/login', 'POST', { access_key: 'test-access-key' }, false);
  cookie = login.response.headers.get('set-cookie')!.split(';')[0];
});
after(async () => { await database.dispose(); rmSync(directory, { recursive: true, force: true }); });

function candidate() {
  return insert('candidate', { upload_batch_id: 'batch', original_filename: 'resume.pdf', pdf_path: 'not-created.pdf',
    storage_backend: 'local', status: 'pending', parse_status: 'completed' });
}

test('health, authentication, signed cookie, logout and origin rejection', async () => {
  assert.equal((await request('health', 'GET', undefined, false)).status, 200);
  assert.equal((await request('candidates', 'GET', undefined, false)).status, 401);
  assert.equal((await request('auth/session', 'GET', undefined, false)).body.data.authenticated, false);
  assert.equal((await request('auth/login', 'POST', { access_key: 'wrong' }, false)).status, 401);
  assert.equal((await request('auth/session')).body.data.authenticated, true);
  const original = cookie;
  cookie = `${cookie.slice(0, -5)}xxxxx`;
  assert.equal((await request('candidates')).status, 401);
  cookie = original;
  const forbidden = await handleApi(new Request('http://localhost/api/jobs', {
    method: 'POST', headers: { origin: 'https://evil.example', cookie }, body: '{}',
  }), ['jobs']);
  assert.equal(forbidden.status, 403);
  const logout = await request('auth/logout', 'POST');
  assert.match(logout.response.headers.get('set-cookie')!, /Max-Age=0/);
});

test('candidate profile, rich search, skill filters, paging, status and comparison', async () => {
  const first = await candidate(), second = await candidate();
  const profile = await request(`candidates/${first}/profile`, 'PATCH', {
    name: 'Ada', phone: '12345', email: 'ada@example.test', city: 'London', skills: ['TypeScript', 'React'],
    education: [{ school: 'Cambridge' }], work_experience: [{ company: 'Acme', period: '2020-2025' }],
  });
  assert.equal(profile.body.data.profile.name, 'Ada');
  const search = await request('candidates?q=Ada%20Acme&skills=script,react&page_size=1');
  assert.equal(search.status, 200);
  const filtered = await handleApi(new Request('http://localhost/api/candidates?q=Ada%20Acme&skills=script,react&page_size=1',
    { headers: { cookie } }), ['candidates']);
  const data = (await filtered.json()).data;
  assert.equal(data.total, 1);
  assert.equal(data.items[0].id, first);
  assert.equal((await request(`candidates/${first}/status`, 'PATCH', { status: 'hired' })).body.data.status, 'hired');
  assert.equal((await request(`candidates/${first}/status`, 'PATCH', { status: 'bad' })).status, 400);
  const compare = await request('candidates/compare', 'POST', { candidate_ids: [second, first] });
  assert.deepEqual(compare.body.data.candidates.map((item: {id: number}) => item.id), [second, first]);
  assert.equal((await request('candidates/compare', 'POST', { candidate_ids: [first, first] })).status, 400);
});

test('scoring upserts, job requirements, linked resume protection and cascade deletion', async () => {
  const id = await candidate();
  await request(`candidates/${id}/profile`, 'PATCH', { name: 'Ada', skills: ['TypeScript'],
    education: [{ degree: 'bachelor' }], work_experience: [{ period: '2020-2025' }] });
  const job = (await request('jobs', 'POST', { company_name: 'Acme', title: 'Engineer', raw_jd: 'TypeScript engineer',
    required_skills: ['TypeScript'], submitted_resume_id: id })).body.data;
  assert.ok(job.id);
  assert.equal((await request(`candidates/${id}`, 'DELETE')).status, 409);
  const scored = await request('scores', 'POST', { candidate_id: id, job_ids: [job.id] });
  assert.equal(scored.status, 201);
  assert.equal(scored.body.data.items[0].skill_score, 100);
  const repeat = await request('scores', 'POST', { candidate_id: id, job_id: job.id });
  assert.equal(repeat.body.data.items[0].id, scored.body.data.items[0].id);
  assert.equal((await request('scores')).body.data.items.length, 1);
  const empty = (await request('jobs', 'POST', { title: 'Empty' })).body.data;
  assert.equal((await request('scores', 'POST', { candidate_id: id, job_ids: [empty.id] })).body.error.code, 'JOB_NOT_READY');
  assert.equal((await request(`jobs/${job.id}`, 'DELETE')).status, 200);
  assert.equal((await request('scores')).body.data.items.length, 0);
  assert.equal((await request(`candidates/${id}`, 'DELETE')).status, 200);
  assert.equal((await request(`candidates/${id}`)).status, 404);
});

test('expired or malformed signed sessions are rejected and logout is idempotent', async () => {
  const session = (expires: number) => {
    const payload = `${expires}.nonce`;
    const signature = createHmac('sha256', process.env.SESSION_SECRET!).update(payload).digest('base64url');
    return `talent_lab_session=${payload}.${signature}`;
  };
  const original = cookie;
  cookie = session(Date.now() - 1000);
  assert.equal((await request('auth/session')).body.data.authenticated, false);
  assert.equal((await request('jobs')).status, 401);
  cookie = `${original}.`;
  assert.equal((await request('jobs')).status, 401);
  cookie = original;
  const loggedOut = await request('auth/logout', 'POST', undefined, false);
  assert.equal(loggedOut.status, 200);
  assert.equal(loggedOut.body.data.authenticated, false);
  assert.match(loggedOut.response.headers.get('set-cookie')!, /HttpOnly; SameSite=Lax; Max-Age=0/);
  assert.equal((await request('auth/unknown')).status, 404);
  assert.equal((await request('auth/session', 'POST')).status, 405);
  assert.equal((await request('auth/login')).status, 405);
  for (const resource of ['candidates', 'jobs', 'scores', 'uploads/resumes']) {
    assert.equal((await request(resource, 'POST', {}, false)).status, 401);
  }
});

test('rejects malformed JSON, oversized JSON, invalid IDs and normalized duplicate comparisons', async () => {
  const id = await candidate();
  for (const value of [true, [id], { value: id }, '0x1', '1e0']) {
    assert.equal((await request('scores', 'POST', { candidate_id: value, job_id: id })).status, 400);
    assert.equal((await request('candidates/compare', 'POST', { candidate_ids: [id, value] })).status, 400);
  }
  assert.equal((await request('candidates/compare', 'POST', { candidate_ids: [id, String(id)] })).status, 400);
  for (const body of ['{', '[]', 'null']) {
    const response = await handleApi(new Request('http://localhost/api/jobs', {
      method: 'POST', headers: { cookie, 'Content-Type': 'application/json' }, body,
    }), ['jobs']);
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error.code, 'INVALID_JSON');
  }
  const oversized = await handleApi(new Request('http://localhost/api/jobs', {
    method: 'POST', headers: { cookie }, body: JSON.stringify({ text: 'x'.repeat(1024 * 1024) }),
  }), ['jobs']);
  assert.equal(oversized.status, 413);
  assert.equal((await request('candidates/compare')).status, 405);
  assert.equal((await request(`candidates/${id}`, 'PUT')).status, 405);
  assert.equal((await request(`candidates/${id}/unknown`)).status, 404);
  assert.equal((await request('candidates/not-an-id')).status, 404);
});

test('candidate search and sorting preserve legacy timestamps, best-score ranking and pagination', async () => {
  const first = await candidate(), second = await candidate(), third = await candidate();
  await request(`candidates/${first}/profile`, 'PATCH', { name: 'Ada', phone: '12345', skills: ['React', 'TypeScript'],
    education: [{ school: '清华大学', major: 'Computer Science' }], projects: [{ title: 'Compiler' }] });
  await request(`candidates/${second}/profile`, 'PATCH', { name: 'Grace', skills: ['React', 'Python'], city: 'New York',
    education: [{ school: 'Yale', major: 'Mathematics' }] });
  await update('candidate', first, { created_at: '2026-10-17 10:00:00', raw_text: 'distributed systems' });
  await update('candidate', second, { created_at: '2026-10-17T10:00:00.500Z' });
  await update('candidate', third, { created_at: '2026-10-16 00:00:00', status: 'hired' });
  const list = (path: string) => request(`candidates?${path}`);
  assert.deepEqual((await list('sort=-uploaded_at')).body.data.items.map((item: {id: number}) => item.id), [second, first, third]);
  assert.deepEqual((await list('q=React%20清华')).body.data.items.map((item: {id: number}) => item.id), [first]);
  assert.equal((await list('q=TypeScript%20Yale')).body.data.total, 0);
  assert.equal((await list('q=distributed%2012345%20Compiler')).body.data.total, 1);
  assert.deepEqual((await list('skill=React&skill=script')).body.data.items.map((item: {id: number}) => item.id), [first]);
  assert.deepEqual((await list('skills=React，Python')).body.data.items.map((item: {id: number}) => item.id), [second]);
  assert.equal((await list('status=%20hired%20')).body.data.items[0].id, third);
  const page = (await list('sort=-uploaded_at&page=2&page_size=1')).body.data;
  assert.equal(page.total, 3);
  assert.equal(page.items[0].id, first);
  assert.equal((await list('page_size=')).body.data.page_size, 20);
  assert.equal((await list('page_size=1.5')).body.data.page_size, 20);
  assert.equal((await list('page_size=999')).body.data.page_size, 100);
  const job = (await request('jobs', 'POST', { title: 'Engineer', description: 'React', required_skills: ['React'] })).body.data;
  const values = { job_id: job.id, skill_score: 80, experience_score: 80, education_score: 80, ai_comment: 'test' };
  await insert('score_result', { ...values, candidate_id: first, total_score: 60 });
  await insert('score_result', { ...values, candidate_id: second, total_score: 90 });
  assert.deepEqual((await list('sort=-score')).body.data.items.map((item: {id: number}) => item.id), [second, first, third]);
});

test('score batches filter both IDs, deduplicate jobs and reject missing references atomically', async () => {
  const first = await candidate(), second = await candidate();
  await request(`candidates/${first}/profile`, 'PATCH', { skills: ['React', 'TypeScript'] });
  await request(`candidates/${second}/profile`, 'PATCH', { skills: ['Python'] });
  const job = (await request('jobs', 'POST', { company_name: 'Acme', title: 'Frontend', raw_jd: 'React',
    required_skills: ['React', 'TypeScript', 'Docker'] })).body.data;
  const scored = await request('scores', 'POST', { candidate_id: first, job_ids: [job.id, String(job.id)] });
  assert.equal(scored.status, 201);
  assert.equal(scored.body.data.items.length, 1);
  const details = scored.body.data.items[0].details;
  assert.deepEqual(details.matched_required_skills, ['React', 'TypeScript']);
  assert.deepEqual(details.missing_required_skills, ['Docker']);
  assert.ok(details.cover_letter_points.length);
  assert.ok(details.interview_questions.length);
  assert.equal((await request('scores', 'POST', { candidate_id: second, job_ids: [], job_id: job.id })).status, 201);
  assert.equal((await request(`scores?job_id=${job.id}`)).body.data.items.length, 2);
  assert.deepEqual((await request(`scores?job_id=${job.id}&candidate_id=${first}`)).body.data.items.map((item: {candidate_id: number}) => item.candidate_id), [first]);
  assert.equal((await request('scores', 'POST', { candidate_id: first, job_ids: [job.id, 999] })).status, 404);
  assert.equal((await request('scores')).body.data.items.length, 2);
  assert.equal((await request('scores', 'POST', { candidate_id: 999, job_id: job.id })).status, 404);
  assert.equal((await request('scores', 'POST', { candidate_id: first, job_ids: [true] })).status, 400);
  const tooMany = await request('scores', 'POST', { candidate_id: first, job_ids: Array.from({ length: 51 }, (_, index) => index + 1) });
  assert.equal(tooMany.status, 400);
  assert.equal(tooMany.body.error.code, 'TOO_MANY_JOBS');
});

test('score ordering treats old SQLite datetimes and ISO datetimes as the same time format', async () => {
  const id = await candidate();
  const olderJob = (await request('jobs', 'POST', { title: 'Older', description: 'Role' })).body.data;
  const newerJob = (await request('jobs', 'POST', { title: 'Newer', description: 'Role' })).body.data;
  const values = { candidate_id: id, skill_score: 70, experience_score: 70, education_score: 70, ai_comment: 'test' };
  const older = await insert('score_result', { ...values, job_id: olderJob.id, total_score: 95, updated_at: '2099-08-20T10:00:00.000Z' });
  const newer = await insert('score_result', { ...values, job_id: newerJob.id, total_score: 70, updated_at: '2099-08-20 15:00:00' });
  assert.deepEqual((await request('scores')).body.data.items.map((item: {id: number}) => item.id), [newer, older]);
  const detail = (await request(`candidates/${id}`)).body.data;
  assert.deepEqual(detail.scores.map((item: {id: number}) => item.id), [newer, older]);
  assert.equal(detail.total_score, 95);
});

test('PDF download stays authenticated and candidate deletion removes its file, profile and scores', async () => {
  mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });
  const pdfPath = join(process.env.UPLOAD_DIR!, 'stored-resume.pdf');
  const pdf = Buffer.from('%PDF-1.4\n% test\n');
  writeFileSync(pdfPath, pdf);
  const id = await candidate();
  await update('candidate', id, { pdf_path: pdfPath, original_filename: '中文简历.pdf' });
  await request(`candidates/${id}/profile`, 'PATCH', { name: 'Ada', skills: ['React'] });
  const job = (await request('jobs', 'POST', { title: 'Role', description: 'React' })).body.data;
  await request('scores', 'POST', { candidate_id: id, job_id: job.id });
  assert.equal((await request(`candidates/${id}/pdf`, 'GET', undefined, false)).status, 401);
  const response = await handleApi(new Request(`http://localhost/api/candidates/${id}/pdf`, { headers: { cookie } }), ['candidates', String(id), 'pdf']);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Content-Type'), 'application/pdf');
  assert.match(response.headers.get('Content-Disposition')!, /filename\*=UTF-8''/);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf);
  await update('candidate', id, { parse_status: 'parsing' });
  assert.equal((await request(`candidates/${id}`, 'DELETE')).body.error.code, 'RESUME_BUSY');
  assert.ok(existsSync(pdfPath));
  await update('candidate', id, { parse_status: 'completed' });
  assert.equal((await request(`candidates/${id}`, 'DELETE')).status, 200);
  assert.equal(existsSync(pdfPath), false);
  assert.equal((await get('SELECT COUNT(*) AS count FROM resume_profile'))?.count, 0);
  assert.equal((await get('SELECT COUNT(*) AS count FROM score_result'))?.count, 0);
  const missingId = await candidate();
  assert.equal((await request(`candidates/${missingId}/pdf`)).body.error.code, 'PDF_NOT_FOUND');
});

test('concurrent profile and score writes keep one row for each candidate relationship', async () => {
  const id = await candidate();
  const profiles = await Promise.all(['Ada', 'Grace'].map(name => request(`candidates/${id}/profile`, 'PATCH', {
    name, skills: ['TypeScript'],
  })));
  assert.ok(profiles.every(response => response.status === 200));
  assert.equal((await get('SELECT COUNT(*) AS count FROM resume_profile WHERE candidate_id = ?', id))?.count, 1);
  const job = (await request('jobs', 'POST', { company_name: 'Acme', title: 'Engineer', raw_jd: 'TypeScript', required_skills: ['TypeScript'] })).body.data;
  const scores = await Promise.all(Array.from({ length: 2 }, () => request('scores', 'POST', { candidate_id: id, job_id: job.id })));
  assert.ok(scores.every(response => response.status === 201));
  assert.equal(scores[0].body.data.items[0].id, scores[1].body.data.items[0].id);
  assert.equal((await get('SELECT COUNT(*) AS count FROM score_result WHERE candidate_id = ? AND job_id = ?', id, job.id))?.count, 1);
});

test('failed candidate deletion rolls back related records and retains the original PDF', async () => {
  mkdirSync(process.env.UPLOAD_DIR!, { recursive: true });
  const pdfPath = join(process.env.UPLOAD_DIR!, 'protected.pdf');
  writeFileSync(pdfPath, '%PDF-1.4\n');
  const id = await candidate();
  await update('candidate', id, { pdf_path: pdfPath });
  await request(`candidates/${id}/profile`, 'PATCH', { name: 'Ada' });
  const job = (await request('jobs', 'POST', { company_name: 'Acme', title: 'Engineer', raw_jd: 'TypeScript' })).body.data;
  await request('scores', 'POST', { candidate_id: id, job_id: job.id });
  await database.db.prepare("CREATE TRIGGER reject_candidate_delete BEFORE DELETE ON candidate BEGIN SELECT RAISE(FAIL, 'injected delete failure'); END").run();
  try {
    assert.equal((await request(`candidates/${id}`, 'DELETE')).status, 500);
    assert.ok(existsSync(pdfPath));
    assert.equal((await get('SELECT COUNT(*) AS count FROM candidate WHERE id = ?', id))?.count, 1);
    assert.equal((await get('SELECT COUNT(*) AS count FROM resume_profile WHERE candidate_id = ?', id))?.count, 1);
    assert.equal((await get('SELECT COUNT(*) AS count FROM score_result WHERE candidate_id = ?', id))?.count, 1);
  } finally { await database.db.prepare('DROP TRIGGER reject_candidate_delete').run(); }
});
