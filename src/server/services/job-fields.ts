export const stringFields: Record<string, number> = {
  title: 160, company_name: 160, source_platform: 80, source_url: 1024, work_mode: 32,
  seniority: 32, department: 160, company_industry: 160, company_stage: 80, summary: 2000,
  other_information: 10000, minimum_education: 32, salary_currency: 8, salary_period: 16,
  bonus_compensation: 2000, equity: 2000, application_status: 32, priority: 16,
  next_action: 2000, personal_notes: 10000,
};
export const listFields = ['locations', 'responsibilities', 'preferred_majors', 'industry_experience',
  'other_requirements', 'benefits', 'attraction_points', 'concerns', 'employment_type'];
export const applicationStatuses = ['saved', 'preparing', 'applied', 'assessment', 'interview',
  'offer', 'accepted', 'rejected', 'withdrawn'];
export const employmentTypes = ['full_time', 'part_time', 'contract', 'internship'];
export const enumFields: Record<string, string[]> = {
  work_mode: ['on_site', 'hybrid', 'remote'],
  seniority: ['intern', 'entry', 'mid', 'senior', 'expert', 'manager'],
  minimum_education: ['high_school', 'associate', 'bachelor', 'master', 'doctorate', 'other'],
  salary_period: ['hour', 'month', 'year'], application_status: applicationStatuses,
  priority: ['low', 'medium', 'high'],
};
export const numberFields = ['experience_min_years', 'experience_max_years', 'salary_min', 'salary_max'];
export const dateFields = ['published_at', 'application_deadline'];
export const datetimeFields = ['applied_at', 'next_action_at'];
export const jsonArrayFields = [...listFields, 'skill_requirements', 'required_skills', 'bonus_skills',
  'language_requirements', 'certification_requirements', 'contacts'];
export const jobFields = ['description', ...Object.keys(stringFields), ...jsonArrayFields,
  ...numberFields, ...dateFields, ...datetimeFields, 'is_favorite', 'submitted_resume_id', 'constraints'];
