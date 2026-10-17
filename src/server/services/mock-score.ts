import { asObject } from "./profile";

export type AiScore = {
  total_score: number; skill_score: number; experience_score: number; education_score: number;
  ai_comment: string; details: Record<string, unknown>;
};
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
function jobSkills(job: Record<string, unknown>) {
  const structured = list(job.skill_requirements).map(asObject);
  const items = structured.length ? structured : [
    ...list(job.required_skills).map(name => ({ name, importance: "required" })),
    ...list(job.bonus_skills).map(name => ({ name, importance: "preferred" })),
  ];
  const names = new Map(items.filter(item => item.name).map(item => [String(item.name).toLowerCase(), String(item.name)]));
  const select = (preferred: boolean) => new Set(items.filter(item => item.name && (item.importance === "preferred") === preferred)
    .map(item => String(item.name).toLowerCase()));
  return { required: select(false), preferred: select(true), names };
}
export function periodYears(period: unknown): number {
  const years = String(period || "").match(/(?:19|20)\d{2}/g)?.map(Number) || [];
  return years.length ? Math.max(0, (years[1] || new Date().getUTCFullYear()) - years[0]) : 0;
}
function educationScore(profile: Record<string, unknown>, job: Record<string, unknown>): [number, string] {
  const required = String(job.minimum_education || ""), education = list(profile.education);
  if (!required) return [education.length ? 75 : 50, ""];
  const ranks: Record<string, number> = { high_school: 1, associate: 2, bachelor: 3, master: 4, doctorate: 5,
    高中: 1, 大专: 2, 专科: 2, 本科: 3, 学士: 3, 硕士: 4, 博士: 5 };
  const actual = Math.max(0, ...education.map(item => ranks[String(asObject(item).degree || "").toLowerCase()] || 0));
  const expected = ranks[required] || 0;
  return actual >= expected ? [100, ""] : [Math.round(actual / expected * 100), "学历低于职位最低要求"];
}
export function mockScore(profileValue: unknown, jobValue: unknown): AiScore {
  const profile = asObject(profileValue), job = asObject(jobValue);
  const candidateSkills = new Set(list(profile.skills).map(skill => String(skill).toLowerCase()));
  const { required, preferred, names } = jobSkills(job);
  const matched = [...required].filter(skill => candidateSkills.has(skill)).sort();
  const bonus = [...preferred].filter(skill => candidateSkills.has(skill)).sort();
  const missing = [...required].filter(skill => !candidateSkills.has(skill)).sort();
  const skill_score = Math.round((required.size ? matched.length / required.size : 1) * 80 + (preferred.size ? bonus.length / preferred.size : 1) * 20);
  const work = list(profile.work_experience), years = work.reduce<number>((sum, item) => sum + periodYears(asObject(item).period), 0);
  const minimum = job.experience_min_years;
  const experience_score = minimum == null ? (work.length ? 75 : 50) : Number(minimum) === 0 ? 100 : Math.min(100, Math.round(years / Number(minimum) * 100));
  const [education_score, educationRisk] = educationScore(profile, job);
  const display = (skill: string) => names.get(skill) || skill;
  const risks = missing.map(skill => `缺少必备技能: ${display(skill)}`);
  if (minimum != null && years < Number(minimum)) risks.push(`相关经验约 ${years} 年, 低于要求的 ${Number(minimum)} 年`);
  if (educationRisk) risks.push(educationRisk);
  const keywords = list(job.skill_requirements).map(item => asObject(item).name).filter(Boolean).map(String);
  const highlights: string[] = [];
  if (job.work_mode === "remote") highlights.push("支持远程办公");
  if (job.salary_min != null || job.salary_max != null) highlights.push("薪资范围明确");
  if (list(job.benefits).length) highlights.push("职位描述提供了明确的福利信息");
  return {
    total_score: Math.round(skill_score * 0.5 + experience_score * 0.3 + education_score * 0.2),
    skill_score, experience_score, education_score, ai_comment: "本地模拟评分: 已按职位的技能、经验和教育要求进行匹配。",
    details: {
      matched_required_skills: matched.map(display), matched_bonus_skills: bonus.map(display), missing_required_skills: missing.map(display),
      hard_requirement_risks: risks, keywords,
      resume_suggestions: missing.slice(0, 3).map(skill => `在简历中补充与 ${display(skill)} 相关的真实项目证据`),
      cover_letter_points: matched.slice(0, 3).map(skill => `用量化成果说明 ${display(skill)} 能力`),
      interview_questions: keywords.slice(0, 3).map(skill => `准备一个使用 ${skill} 解决实际问题的案例`),
      opportunity_highlights: highlights,
      opportunity_risks: Object.entries(asObject(job.constraints)).filter(([, value]) => value).map(([key, value]) => `${key}: ${value}`),
    },
  };
}
export function normalizeScore(value: unknown): AiScore {
  const payload = asObject(value);
  const score = (key: string) => Number.isFinite(Number(payload[key])) ? Math.max(0, Math.min(100, Math.trunc(Number(payload[key])))) : 0;
  return { total_score: score("total_score"), skill_score: score("skill_score"), experience_score: score("experience_score"),
    education_score: score("education_score"), ai_comment: String(payload.ai_comment || ""), details: asObject(payload.details) };
}
