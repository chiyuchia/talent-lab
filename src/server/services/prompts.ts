export const resumePrompt = `You are a resume parser. Return ONLY valid JSON without markdown or code blocks.
Extract real information using this exact structure:
{"name":"","phone":"","email":"","city":"",
"education":[{"school":"","major":"","degree":"bachelor/master/phd","graduation_time":"YYYY-MM or YYYY"}],
"work_experience":[{"company":"","title":"","period":"start - end","summary":"responsibilities and achievements"}],
"skills":["skill"],"projects":[{"name":"","tech_stack":["tech"],"responsibilities":"","highlights":""}]}
Use empty strings for missing fields and empty arrays for sections without data. Never invent information.`;

export const jobPrompt = `You parse job descriptions for a personal job search tool. Return ONLY valid JSON.
Extract company_name, title, summary, locations[], work_mode (on_site/hybrid/remote),
employment_type[] (full_time/part_time/contract/internship), seniority (intern/entry/mid/senior/expert/manager),
department, responsibilities[], experience_min_years, experience_max_years, minimum_education
(high_school/associate/bachelor/master/doctorate/other), preferred_majors[], skill_requirements[],
language_requirements[], certification_requirements[], industry_experience[], constraints{}, other_requirements[],
salary_min, salary_max, salary_currency, salary_period (hour/month/year), and benefits[]. Each skill item uses
{"name":"","importance":"required|preferred","min_years":null,"proficiency":"basic|familiar|proficient|expert|null"}.
Each language or certification requirement includes importance required or preferred.
Use empty strings, null, or empty arrays when information is absent. Never infer or invent.`;

export const scorePrompt = `You are a candidate evaluator. Score the candidate against the job requirements.
Return ONLY valid JSON without markdown using this exact structure:
{"total_score":0,"skill_score":0,"experience_score":0,"education_score":0,"ai_comment":"evaluation summary in Chinese",
"details":{"matched_required_skills":[],"matched_bonus_skills":[],"missing_required_skills":[],
"hard_requirement_risks":[],"keywords":[],"resume_suggestions":[],"cover_letter_points":[],
"interview_questions":[],"opportunity_highlights":[],"opportunity_risks":[]}}
All score values must be integers from 0 to 100.`;
