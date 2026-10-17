import type { JobOpportunity } from '../../types/job';
import { dateFields, datetimeFields, employmentTypes, enumFields, jobFields, listFields,
  numberFields, stringFields } from './job-fields';
import { cleanString, invalid, normalizeContacts, normalizeNamedRequirements, normalizeSkillRequirements,
  normalizeStringDict, normalizeStringList, parseOptionalDate, parseOptionalDatetime, parseOptionalNumber } from './job-normalizers';

type Values = Record<string, unknown>;

export function buildJobValues(payload: Values, current?: JobOpportunity): Values {
  const existing = current as Values | undefined;
  const values: Values = existing ? Object.fromEntries(jobFields.map((field) => [field, existing[field]])) : {
    ...Object.fromEntries(listFields.map((field) => [field, []])), description: '',
    application_status: 'saved', priority: 'medium', is_favorite: false, constraints: {},
    language_requirements: [], certification_requirements: [], contacts: [], skill_requirements: [],
    required_skills: [], bonus_skills: [],
  };
  if ('raw_jd' in payload || 'description' in payload) {
    values.description = cleanString('raw_jd' in payload ? payload.raw_jd : payload.description, 20000);
  }
  for (const [field, limit] of Object.entries(stringFields)) {
    if (field in payload) values[field] = cleanString(payload[field], limit) || null;
  }
  for (const field of listFields) if (field in payload) values[field] = normalizeStringList(payload[field]);
  for (const field of numberFields) if (field in payload) values[field] = parseOptionalNumber(payload[field], field);
  for (const field of dateFields) if (field in payload) values[field] = parseOptionalDate(payload[field], field);
  for (const field of datetimeFields) if (field in payload) values[field] = parseOptionalDatetime(payload[field], field);
  applySpecialFields(values, payload);
  applySkills(values, payload);
  validateJobValues(values, Boolean(payload.company_name || 'raw_jd' in payload || current?.company_name));
  values.application_status ||= 'saved';
  values.priority ||= 'medium';
  return values;
}

function applySpecialFields(values: Values, payload: Values) {
  if ('is_favorite' in payload) values.is_favorite = Boolean(payload.is_favorite);
  if ('submitted_resume_id' in payload) {
    const raw = payload.submitted_resume_id;
    if (raw == null || raw === '') values.submitted_resume_id = null;
    else {
      const id = Number(raw);
      if (!['number', 'string'].includes(typeof raw) || !Number.isSafeInteger(id) || id < 1) {
        invalid('关联的简历版本不合法。');
      }
      values.submitted_resume_id = id;
    }
  }
  if ('constraints' in payload) values.constraints = normalizeStringDict(payload.constraints);
  if ('language_requirements' in payload) {
    values.language_requirements = normalizeNamedRequirements(payload.language_requirements, 'language');
  }
  if ('certification_requirements' in payload) {
    values.certification_requirements = normalizeNamedRequirements(payload.certification_requirements, 'name');
  }
  if ('contacts' in payload) values.contacts = normalizeContacts(payload.contacts);
}

function applySkills(values: Values, payload: Values) {
  let input = payload.skill_requirements;
  if (!('skill_requirements' in payload)) {
    if (!('required_skills' in payload) && !('bonus_skills' in payload)) return;
    const required = normalizeStringList('required_skills' in payload ? payload.required_skills : values.required_skills);
    const bonus = normalizeStringList('bonus_skills' in payload ? payload.bonus_skills : values.bonus_skills);
    input = [...required.map((name) => ({ name, importance: 'required' })),
      ...bonus.map((name) => ({ name, importance: 'preferred' }))];
  }
  const skills = normalizeSkillRequirements(input);
  values.skill_requirements = skills;
  values.required_skills = skills.filter((skill) => skill.importance === 'required').map((skill) => skill.name);
  values.bonus_skills = skills.filter((skill) => skill.importance === 'preferred').map((skill) => skill.name);
}

function validateJobValues(values: Values, requireCompany: boolean) {
  if (!values.title) invalid('职位名称不能为空。');
  if (requireCompany && !values.company_name) invalid('公司名称不能为空。');
  for (const [field, allowed] of Object.entries(enumFields)) {
    if (values[field] && !allowed.includes(String(values[field]))) invalid(`字段 ${field} 的值不合法。`);
  }
  if ((values.employment_type as string[]).some((value) => !employmentTypes.includes(value))) {
    invalid('字段 employment_type 的值不合法。');
  }
  if (values.source_url) {
    try {
      const url = new URL(String(values.source_url));
      if (!['http:', 'https:'].includes(url.protocol) || !url.hostname) throw new Error('Invalid URL');
    } catch { invalid('职位描述链接格式不正确。'); }
  }
  for (const [low, high, label] of [['experience_min_years', 'experience_max_years', '经验年限'],
    ['salary_min', 'salary_max', '薪资']]) {
    if (values[low] != null && values[high] != null && Number(values[low]) > Number(values[high])) {
      invalid(`${label}下限不能高于上限。`);
    }
  }
}
