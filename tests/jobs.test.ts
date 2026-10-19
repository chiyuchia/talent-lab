import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ApplicationEvent, JobOpportunity } from '../src/types/job';
import { get, insert, run } from '../src/server/db';
import { createTestDatabase } from './helpers/d1';
import { failure } from '../src/server/http';
import { handleJobs } from '../src/server/routes/jobs';

const directory = mkdtempSync(join(tmpdir(), 'talent-lab-jobs-'));
const database = await createTestDatabase(directory);
beforeEach(async () => { await database.reset(); });
after(async () => { await database.dispose(); rmSync(directory, { recursive: true, force: true }); });

async function call<T = JobOpportunity>(method: string, path = '', payload?: unknown) {
  const request = new Request(`http://localhost/api/jobs${path}`, { method,
    ...(payload === undefined ? {} : { body: JSON.stringify(payload), headers: { 'Content-Type': 'application/json' } }) });
  const segments = new URL(request.url).pathname.replace('/api/jobs', '').split('/').filter(Boolean);
  let response: Response;
  try { response = await handleJobs(request, segments); } catch (error) { response = failure(error); }
  const body = await response.json() as { data: T; error?: { code: string; message: string } };
  return { status: response.status, ...body };
}
const draft = { company_name: 'Acme', title: 'Engineer', raw_jd: 'Build a React application' };

test('supports legacy jobs, structured fields, and automatic initial timeline', async () => {
  const legacy = await call('POST', '', { title: 'Legacy Frontend', description: 'Build React', required_skills: ['React'], bonus_skills: ['Docker'] });
  assert.equal(legacy.status, 201);
  assert.equal(legacy.data.description, legacy.data.raw_jd);
  assert.deepEqual(legacy.data.required_skills, ['React']);
  const created = await call('POST', '', { ...draft, locations: ['上海', '上海'], employment_type: ['full_time', 'contract', 'full_time'],
    skill_requirements: [{ name: 'React', importance: 'required', min_years: 3 },
      { name: 'react', importance: 'preferred' }, { name: 'Docker', importance: 'preferred' }], is_favorite: true });
  assert.equal(created.status, 201);
  assert.deepEqual(created.data.locations, ['上海']);
  assert.deepEqual(created.data.employment_type, ['full_time', 'contract']);
  assert.deepEqual(created.data.required_skills, ['React']);
  assert.deepEqual(created.data.bonus_skills, ['Docker']);
  const events = await call<{ items: ApplicationEvent[] }>('GET', `/${created.data.id}/events`);
  assert.equal(events.data.items.length, 1);
  assert.equal(events.data.items[0].status, 'saved');
});

test('status patches and manual timeline events update the opportunity and remain chronologically ordered', async () => {
  const { data: job } = await call('POST', '', draft);
  const patched = await call('PATCH', `/${job.id}`, { application_status: 'applied' });
  assert.equal(patched.data.application_status, 'applied');
  const event = await call<ApplicationEvent>('POST', `/${job.id}/events`, { type: 'interview', occurred_at: '2099-08-20T10:00:00',
    status: 'interview', title: '技术一面', notes: '准备系统设计' });
  assert.equal(event.status, 201);
  assert.equal(event.data.occurred_at, '2099-08-20T10:00:00.000Z');
  const events = await call<{ items: ApplicationEvent[] }>('GET', `/${job.id}/events`);
  assert.deepEqual(events.data.items.map((item) => item.type), ['interview', 'status_change', 'status_change']);
  const current = await call('GET', `/${job.id}`);
  assert.equal(current.data.application_status, 'interview');
  assert.equal(current.data.title, draft.title);
});

test('searches title, company, summary and combines status and favorite filters', async () => {
  const { data: job } = await call('POST', '', { ...draft, summary: 'Build reliable systems' });
  await call('POST', '', { ...draft, company_name: 'Elsewhere', title: 'Designer' });
  await call('PATCH', `/${job.id}`, { is_favorite: true, application_status: 'applied' });
  for (const query of ['?q=ACME', '?q=reliable', '?favorite=true&status=applied', '?favorite=1']) {
    const result = await call<{ items: JobOpportunity[] }>('GET', query);
    assert.deepEqual(result.data.items.map((item) => item.id), [job.id]);
  }
  await call('PATCH', `/${job.id}`, { is_favorite: false });
  assert.deepEqual((await call<{ items: JobOpportunity[] }>('GET', '?favorite=true')).data.items, []);
});

test('rejects invalid fields without creating partial jobs or timeline events', async () => {
  const invalidPayloads = [
    { salary_min: 30000, salary_max: 20000 }, { experience_min_years: 5, experience_max_years: 2 },
    { source_url: 'not-a-url' }, { source_url: 'javascript:alert(1)' }, { application_deadline: 'next Friday' },
    { application_deadline: '2026-02-30' }, { next_action_at: 'not-a-date' }, { next_action_at: '2026-10-17T24:00:00' }, { salary_min: 'NaN' },
    { submitted_resume_id: 'not-an-id' }, { submitted_resume_id: 999 }, { submitted_resume_id: 0 },
    { employment_type: ['full_time', 'temporary'] }, { application_status: 'unknown' }, { company_name: '' },
    { skill_requirements: [{ name: 'React', importance: 'maybe' }] }, { title: '' },
  ];
  for (const fields of invalidPayloads) {
    const response = await call('POST', '', { ...draft, ...fields });
    assert.equal(response.status, 400, JSON.stringify(fields));
    assert.equal(response.error?.code, 'VALIDATION_ERROR');
  }
  assert.equal((await get('SELECT COUNT(*) AS count FROM job_description'))?.count, 0);
  assert.equal((await get('SELECT COUNT(*) AS count FROM application_event'))?.count, 0);
});

test('invalid manual events leave the current status and timeline unchanged', async () => {
  const { data: job } = await call('POST', '', draft);
  for (const payload of [{ type: 'bad' }, { type: 'toString' }, { type: 'status_change' },
    { type: 'note', status: 'bad' }, { type: 'interview', occurred_at: 'invalid' }]) {
    assert.equal((await call('POST', `/${job.id}/events`, payload)).status, 400);
  }
  assert.equal((await call('GET', `/${job.id}`)).data.application_status, 'saved');
  assert.equal((await call<{ items: ApplicationEvent[] }>('GET', `/${job.id}/events`)).data.items.length, 1);
});

test('deletes dependent scores and timeline while retaining the submitted resume', async () => {
  const candidateId = await insert('candidate', { upload_batch_id: 'batch', original_filename: 'resume.pdf', pdf_path: 'resume.pdf' });
  const { data: job } = await call('POST', '', { ...draft, submitted_resume_id: candidateId });
  await insert('score_result', { candidate_id: candidateId, job_id: job.id, total_score: 80, skill_score: 80,
    experience_score: 80, education_score: 80, ai_comment: 'Match', details: {} });
  assert.equal((await call('DELETE', `/${job.id}`)).status, 200);
  assert.equal((await get('SELECT COUNT(*) AS count FROM score_result'))?.count, 0);
  assert.equal((await get('SELECT COUNT(*) AS count FROM application_event'))?.count, 0);
  assert.ok(await get('SELECT id FROM candidate WHERE id = ?', candidateId));
  assert.equal((await call('GET', `/${job.id}`)).status, 404);
});

test('parses mock JD without saving jobs and rejects blank or oversized descriptions', async () => {
  const text = '岗位名称：Python 后端工程师\n任职要求：熟悉 Python、Flask、PostgreSQL\n加分项：有 Docker 和 Kubernetes 经验';
  const parsed = await call('POST', '/parse', { text });
  assert.equal(parsed.status, 200);
  assert.equal(parsed.data.title, 'Python 后端工程师');
  assert.deepEqual(parsed.data.required_skills, ['Python', 'Flask', 'PostgreSQL']);
  assert.deepEqual(parsed.data.bonus_skills, ['Docker', 'Kubernetes']);
  assert.equal((await call<{ items: JobOpportunity[] }>('GET')).data.items.length, 0);
  assert.equal((await call('POST', '/parse', { text: ' ' })).status, 400);
  assert.equal((await call('POST', '/parse', { text: 'x'.repeat(20001) })).status, 400);
});

test('normalizes timezone offsets and returns explicit unsupported-method responses', async () => {
  const { data: job } = await call('POST', '', { ...draft, next_action_at: '2026-10-17T18:30:00+08:00' });
  assert.equal(job.next_action_at, '2026-10-17T10:30:00.000Z');
  assert.equal((await call('PUT')).status, 405);
  assert.equal((await call('GET', '/parse')).status, 405);
  assert.equal((await call('PUT', `/${job.id}`)).status, 405);
  assert.equal((await call('DELETE', `/${job.id}/events`)).status, 405);
});

test('D1 batches roll back job creation and status changes when the timeline insert fails', async () => {
  const { data: job } = await call('POST', '', draft);
  await run(`CREATE TRIGGER reject_timeline BEFORE INSERT ON application_event
    BEGIN SELECT RAISE(ABORT, 'timeline unavailable'); END`);
  try {
    assert.equal((await call('POST', '', { ...draft, title: 'Uncommitted job' })).status, 500);
    assert.equal((await call('PATCH', `/${job.id}`, { application_status: 'applied' })).status, 500);
    assert.equal((await call('POST', `/${job.id}/events`, { type: 'interview', status: 'interview' })).status, 500);
    assert.equal((await get('SELECT COUNT(*) AS count FROM job_description'))?.count, 1);
    assert.equal((await call('GET', `/${job.id}`)).data.application_status, 'saved');
    assert.equal((await call<{ items: ApplicationEvent[] }>('GET', `/${job.id}/events`)).data.items.length, 1);
  } finally {
    await run('DROP TRIGGER reject_timeline');
  }
});

test('concurrent patches retain independent changes and create a single status event', async () => {
  const { data: job } = await call('POST', '', draft);
  const results = await Promise.all([
    call('PATCH', `/${job.id}`, { application_status: 'applied' }),
    call('PATCH', `/${job.id}`, { application_status: 'applied' }),
    call('PATCH', `/${job.id}`, { is_favorite: true }),
  ]);
  for (const result of results) assert.equal(result.status, 200);
  const current = await call('GET', `/${job.id}`);
  assert.equal(current.data.application_status, 'applied');
  assert.equal(current.data.is_favorite, true);
  const events = await call<{ items: ApplicationEvent[] }>('GET', `/${job.id}/events`);
  assert.deepEqual(events.data.items.map((event) => event.status), ['applied', 'saved']);
});

test('search accepts long Unicode terms and treats wildcard characters as literal text', async () => {
  const query = '面向全球的人工智能招聘与候选人分析平台工程师';
  assert.ok(Buffer.byteLength(query) > 50);
  const { data: job } = await call('POST', '', { ...draft, title: `${query} 100%_coverage` });
  await call('POST', '', { ...draft, title: 'Other engineer' });
  for (const term of [query, '100%_']) {
    const result = await call<{ items: JobOpportunity[] }>('GET', `?q=${encodeURIComponent(term)}`);
    assert.equal(result.status, 200);
    assert.deepEqual(result.data.items.map(item => item.id), [job.id]);
  }
});
