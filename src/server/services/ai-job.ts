import { cleanString, normalizeNamedRequirements, normalizeSkillRequirements, normalizeStringDict, normalizeStringList } from "./job-normalizers";
import { jobTitle } from "./mock-job-rules";
import { asObject } from "./profile";

export function normalizeParsedJob(value: unknown, raw: string): Record<string, unknown> {
  const parsed = asObject(value);
  const legacy = (key: string, importance: string) => normalizeStringList(parsed[key]).map(name => ({ name, importance }));
  const skills = normalizeSkillRequirements(Array.isArray(parsed.skill_requirements) ? parsed.skill_requirements
    : [...legacy("required_skills", "required"), ...legacy("bonus_skills", "preferred")]);
  const number = (value: unknown): number | null => {
    if (value == null || value === "") return null;
    const result = Number(value);
    if (Number.isFinite(result) && result >= 0) return result;
    const match = String(value).match(/\d+(?:\.\d+)?/);
    return match ? Number(match[0]) : null;
  };
  const result: Record<string, unknown> = {
    title: cleanString(parsed.title || jobTitle(raw), 160), raw_jd: raw, description: raw,
    skill_requirements: skills,
    required_skills: skills.filter(item => item.importance === "required").map(item => item.name),
    bonus_skills: skills.filter(item => item.importance === "preferred").map(item => item.name),
    language_requirements: normalizeNamedRequirements(parsed.language_requirements, "language"),
    certification_requirements: normalizeNamedRequirements(parsed.certification_requirements, "name"),
    constraints: normalizeStringDict(parsed.constraints),
    employment_type: normalizeStringList(parsed.employment_type).filter(value => ["full_time", "part_time", "contract", "internship"].includes(value)),
  };
  for (const [key, limit] of Object.entries({ company_name: 160, summary: 2000, work_mode: 32, seniority: 32, department: 160,
    minimum_education: 32, salary_currency: 8, salary_period: 16 })) result[key] = cleanString(parsed[key], limit);
  for (const key of ["locations", "responsibilities", "preferred_majors", "industry_experience", "other_requirements", "benefits"]) {
    result[key] = normalizeStringList(parsed[key]);
  }
  for (const key of ["experience_min_years", "experience_max_years", "salary_min", "salary_max"]) result[key] = number(parsed[key]);
  return result;
}
