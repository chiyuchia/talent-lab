import type { SkillRequirement } from '../../types/job';
import { ApiError } from '../http';

export function invalid(message: string): never { throw new ApiError('VALIDATION_ERROR', message); }
export function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
export function cleanString(value: unknown, limit = 500): string {
  return String(value ?? '').trim().slice(0, limit);
}
export function normalizeStringList(value: unknown): string[] {
  const items = typeof value === 'string' ? value.replaceAll('，', ',').split(',') : value;
  if (!Array.isArray(items)) return [];
  const seen = new Set<string>();
  return items.map((item) => cleanString(item)).filter((item) => {
    const key = item.toLocaleLowerCase();
    if (!item || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 100);
}
export function normalizeStringDict(value: unknown): Record<string, string> {
  return Object.fromEntries(Object.entries(asRecord(value)).map(([key, item]) => [key, cleanString(item, 1000)]));
}
export function parseOptionalNumber(value: unknown, field: string): number | null {
  if (value == null || value === '') return null;
  if (!['number', 'string'].includes(typeof value) || !String(value).trim()) invalid(`${field} 必须是数字。`);
  const number = Number(value);
  if (!Number.isFinite(number)) invalid(`${field} 必须是数字。`);
  if (number < 0) invalid(`${field} 不能小于 0。`);
  return number;
}
export function parseOptionalDate(value: unknown, field: string): string | null {
  if (value == null || value === '') return null;
  const date = String(value).slice(0, 10);
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString().slice(0, 10) !== date) invalid(`${field} 日期格式不正确。`);
  return date;
}
export function parseOptionalDatetime(value: unknown, field: string): string | null {
  if (value == null || value === '') return null;
  const text = String(value);
  if (!/^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/.test(text)) {
    invalid(`${field} 时间格式不正确。`);
  }
  parseOptionalDate(text, field);
  const time = text.match(/[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (time && (Number(time[1]) > 23 || Number(time[2]) > 59 || Number(time[3] || 0) > 59)) {
    invalid(`${field} 时间格式不正确。`);
  }
  const withTimezone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text.replace(' ', 'T')}Z`;
  const timestamp = Date.parse(withTimezone);
  if (!Number.isFinite(timestamp)) invalid(`${field} 时间格式不正确。`);
  return new Date(timestamp).toISOString();
}
export function normalizeSkillRequirements(value: unknown): SkillRequirement[] {
  if (!Array.isArray(value)) return [];
  const result: SkillRequirement[] = [];
  const seen = new Set<string>();
  for (const raw of value) {
    const item: Record<string, unknown> = typeof raw === 'object' && raw !== null ? asRecord(raw) : { name: raw };
    const name = cleanString(item.name, 80);
    const key = name.toLocaleLowerCase();
    if (!name || seen.has(key)) continue;
    const importance = String(item.importance || 'required');
    const proficiency = item.proficiency ? String(item.proficiency) : null;
    if (importance !== 'required' && importance !== 'preferred') invalid('技能必备性不合法。');
    if (proficiency && !['basic', 'familiar', 'proficient', 'expert'].includes(proficiency)) invalid('技能熟练度不合法。');
    result.push({ name, importance, min_years: parseOptionalNumber(item.min_years, '技能最低年限'),
      proficiency: proficiency as SkillRequirement['proficiency'] });
    seen.add(key);
  }
  return result.slice(0, 50);
}
export function normalizeNamedRequirements(value: unknown, nameKey: string): Record<string, string>[] {
  if (!Array.isArray(value)) return [];
  return value.map(asRecord).filter((item) => cleanString(item[nameKey])).map((item) => ({
    [nameKey]: cleanString(item[nameKey], 120), level: cleanString(item.level, 80),
    importance: item.importance === 'preferred' ? 'preferred' : 'required',
  })).slice(0, 20);
}
export function normalizeContacts(value: unknown): Record<string, string>[] {
  if (!Array.isArray(value)) return [];
  const fields = ['name', 'role', 'contact', 'notes'];
  return value.slice(0, 20).map(asRecord).filter((item) => fields.some((field) => cleanString(item[field])))
    .map((item) => Object.fromEntries(fields.map((field) => [field, cleanString(item[field])])));
}
