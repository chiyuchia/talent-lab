import type { JobOpportunity, SkillRequirement } from '../../types/job';
import { all, get, insert, run, transaction, update } from '../db';
import { ApiError } from '../http';
import { parseJson } from '../schema-columns';
import { dateFields, datetimeFields, jsonArrayFields, numberFields, stringFields } from './job-fields';
import { addStatusEvent } from './job-events';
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

export function getJob(id: number): JobRecord | undefined {
  const row = get('SELECT * FROM job_description WHERE id = ?', id);
  return row ? serializeJob(row) : undefined;
}

export function requireJob(id: number): JobRecord {
  const job = getJob(id);
  if (!job) throw new ApiError('NOT_FOUND', '职位机会不存在。', 404);
  return job;
}

export function listJobs(params: URLSearchParams): JobRecord[] {
  const clauses: string[] = [];
  const values: string[] = [];
  const status = (params.get('status') || '').trim();
  const search = (params.get('q') || '').trim();
  if (status) { clauses.push('application_status = ?'); values.push(status); }
  if (['true', '1'].includes((params.get('favorite') || '').toLowerCase())) clauses.push('is_favorite = 1');
  if (search) {
    clauses.push('(title LIKE ? OR company_name LIKE ? OR summary LIKE ?)');
    values.push(...Array<string>(3).fill(`%${search}%`));
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  return all(`SELECT * FROM job_description ${where} ORDER BY julianday(updated_at) DESC, id DESC`, ...values).map(serializeJob);
}

function validateSubmittedResume(value: unknown) {
  if (value != null && !get('SELECT id FROM candidate WHERE id = ?', Number(value))) invalid('关联的简历版本不存在。');
}

export function createJob(payload: Record<string, unknown>): JobRecord {
  const values = buildJobValues(payload);
  validateSubmittedResume(values.submitted_resume_id);
  return transaction(() => {
    const id = insert('job_description', values);
    addStatusEvent(id, String(values.application_status || 'saved'));
    return requireJob(id);
  });
}

export function updateJob(id: number, payload: Record<string, unknown>): JobRecord {
  const job = requireJob(id);
  const values = buildJobValues(payload, job);
  validateSubmittedResume(values.submitted_resume_id);
  return transaction(() => {
    update('job_description', id, values);
    if (values.application_status !== job.application_status) addStatusEvent(id, String(values.application_status));
    return requireJob(id);
  });
}

export function deleteJob(id: number) {
  requireJob(id);
  transaction(() => {
    run('DELETE FROM application_event WHERE job_id = ?', id);
    run('DELETE FROM score_result WHERE job_id = ?', id);
    run('DELETE FROM job_description WHERE id = ?', id);
  });
  return { id, deleted: true };
}
