import type { JobOpportunity, SkillRequirement } from '../../types/job';
import { all, batch, get, insertStatement, statement, updateStatement } from '../db';
import { ApiError } from '../http';
import { parseJson } from '../schema-columns';
import { dateFields, datetimeFields, jsonArrayFields, numberFields, stringFields } from './job-fields';
import { changedStatusEventStatement, initialStatusEventStatement } from './job-events';
import { invalid } from './job-normalizers';
import { buildJobValues } from './job-payload';

export type JobRecord = JobOpportunity;

export function serializeJob(row: Record<string, unknown> | JobOpportunity): JobOpportunity {
  const input = row as Record<string, unknown>;
  const result: Record<string, unknown> = { id: input.id };
  for (const field of Object.keys(stringFields)) result[field] = input[field] || '';
  for (const field of numberFields) result[field] = input[field] ?? null;
  for (const field of dateFields) result[field] = input[field] ? String(input[field]).slice(0, 10) : null;
  for (const field of [...datetimeFields, 'created_at', 'updated_at']) result[field] = isoTimestamp(input[field]);
  for (const field of jsonArrayFields) {
    const value = parseJson<unknown>(input[field], []);
    result[field] = Array.isArray(value) ? value : field === 'employment_type' && value ? [value] : [];
  }
  const constraints = parseJson<unknown>(input.constraints, {});
  result.constraints = constraints && typeof constraints === 'object' && !Array.isArray(constraints) ? constraints : {};
  result.description = input.description || '';
  result.raw_jd = result.description;
  result.application_status = input.application_status || 'saved';
  result.priority = input.priority || 'medium';
  result.is_favorite = Boolean(input.is_favorite);
  result.submitted_resume_id = input.submitted_resume_id ?? null;
  if (!(result.skill_requirements as unknown[]).length) {
    result.skill_requirements = [
      ...(result.required_skills as string[]).map((name) => ({ name, importance: 'required', min_years: null, proficiency: null })),
      ...(result.bonus_skills as string[]).map((name) => ({ name, importance: 'preferred', min_years: null, proficiency: null })),
    ];
  }
  result.skill_requirements = (result.skill_requirements as SkillRequirement[])
    .map((item) => ({ ...item, min_years: item.min_years ?? null, proficiency: item.proficiency ?? null }));
  return result as JobOpportunity;
}

export function isoTimestamp(value: unknown): string | null {
  if (!value) return null;
  const text = String(value).replace(' ', 'T');
  const qualified = /(?:Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text}Z`;
  const timestamp = Date.parse(qualified);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : String(value);
}

export async function getJob(id: number): Promise<JobRecord | undefined> {
  const row = await get('SELECT * FROM job_description WHERE id = ?', id);
  return row ? serializeJob(row) : undefined;
}

export async function requireJob(id: number): Promise<JobRecord> {
  const job = await getJob(id);
  if (!job) throw new ApiError('NOT_FOUND', '职位机会不存在。', 404);
  return job;
}

export async function listJobs(params: URLSearchParams): Promise<JobRecord[]> {
  const clauses: string[] = [];
  const values: string[] = [];
  const status = (params.get('status') || '').trim();
  const search = (params.get('q') || '').trim();
  if (status) { clauses.push('application_status = ?'); values.push(status); }
  if (['true', '1'].includes((params.get('favorite') || '').toLowerCase())) clauses.push('is_favorite = 1');
  if (search) {
    clauses.push(`(instr(lower(COALESCE(title, '')), lower(?)) > 0
      OR instr(lower(COALESCE(company_name, '')), lower(?)) > 0
      OR instr(lower(COALESCE(summary, '')), lower(?)) > 0)`);
    values.push(...Array<string>(3).fill(search));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return (await all(`SELECT * FROM job_description ${where} ORDER BY julianday(updated_at) DESC, id DESC`, ...values)).map(serializeJob);
}

async function validateSubmittedResume(value: unknown) {
  if (value != null && !await get('SELECT id FROM candidate WHERE id = ?', Number(value))) invalid('关联的简历版本不存在。');
}

export async function createJob(payload: Record<string, unknown>): Promise<JobRecord> {
  const values = buildJobValues(payload);
  await validateSubmittedResume(values.submitted_resume_id);
  const results = await batch([
    insertStatement('job_description', values),
    initialStatusEventStatement(String(values.application_status || 'saved')),
    statement(`SELECT j.* FROM job_description j JOIN application_event e ON e.job_id = j.id
      WHERE e.id = last_insert_rowid()`),
  ]);
  return serializeJob(results[2].results[0]);
}

export async function updateJob(id: number, payload: Record<string, unknown>): Promise<JobRecord> {
  let row = await get('SELECT * FROM job_description WHERE id = ?', id);
  for (let attempt = 0; attempt < 5; attempt++) {
    if (!row) throw new ApiError('NOT_FOUND', '职位机会不存在。', 404);
    const values = buildJobValues(payload, serializeJob(row));
    await validateSubmittedResume(values.submitted_resume_id);
    const version = typeof row.updated_at === 'string' ? row.updated_at : null;
    const previousTime = Date.parse(isoTimestamp(version) || '');
    values.updated_at = new Date(Math.max(Date.now(), (Number.isFinite(previousTime) ? previousTime : 0) + 1)).toISOString();
    // Batch both mutations against the same version; retry against a fresh row on contention.
    const change = updateStatement('job_description', id, values);
    change.sql += ' AND updated_at IS ?';
    change.params.push(version);
    const results = await batch([
      changedStatusEventStatement(id, String(values.application_status), version),
      change,
      statement('SELECT * FROM job_description WHERE id = ?', id),
    ]);
    row = results[2].results[0];
    if (results[1].meta.changes) return serializeJob(row);
  }
  throw new ApiError('CONFLICT', '职位已被其他请求更新，请重试。', 409);
}

export async function deleteJob(id: number) {
  const results = await batch([
    statement('DELETE FROM application_event WHERE job_id = ?', id),
    statement('DELETE FROM score_result WHERE job_id = ?', id),
    statement('DELETE FROM job_description WHERE id = ?', id),
  ]);
  if (!results[2].meta.changes) throw new ApiError('NOT_FOUND', '职位机会不存在。', 404);
  return { id, deleted: true };
}
