export const jobColumns: Record<string, string> = {
  title: "TEXT NOT NULL DEFAULT ''", description: "TEXT NOT NULL DEFAULT ''",
  company_name: 'TEXT', source_platform: 'TEXT', source_url: 'TEXT',
  published_at: 'TEXT', application_deadline: 'TEXT', locations: 'JSON',
  work_mode: 'TEXT', employment_type: 'JSON', seniority: 'TEXT', department: 'TEXT',
  company_industry: 'TEXT', company_stage: 'TEXT', summary: 'TEXT',
  responsibilities: 'JSON', other_information: 'TEXT', experience_min_years: 'REAL',
  experience_max_years: 'REAL', minimum_education: 'TEXT', preferred_majors: 'JSON',
  skill_requirements: 'JSON', required_skills: "JSON NOT NULL DEFAULT '[]'",
  bonus_skills: "JSON NOT NULL DEFAULT '[]'", language_requirements: 'JSON',
  certification_requirements: 'JSON', industry_experience: 'JSON', constraints: 'JSON',
  other_requirements: 'JSON', salary_min: 'REAL', salary_max: 'REAL', salary_currency: 'TEXT',
  salary_period: 'TEXT', bonus_compensation: 'TEXT', equity: 'TEXT', benefits: 'JSON',
  application_status: "TEXT DEFAULT 'saved'", is_favorite: 'INTEGER DEFAULT 0',
  priority: "TEXT DEFAULT 'medium'", applied_at: 'TEXT', next_action: 'TEXT',
  next_action_at: 'TEXT', contacts: 'JSON', personal_notes: 'TEXT',
  attraction_points: 'JSON', concerns: 'JSON',
  submitted_resume_id: 'INTEGER REFERENCES candidate(id)', created_at: 'TEXT', updated_at: 'TEXT',
};

export function parseJson<T>(value: unknown, fallback: T): T {
  if (value == null || value === '') return fallback;
  if (typeof value !== 'string') return value as T;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}
