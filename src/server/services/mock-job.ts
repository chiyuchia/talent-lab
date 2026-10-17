import { bonusMarkers, experienceRange, extractEnum, jobTitle, labeledValue, requiredMarkers, responsibilities, salary, skillPatterns } from "./mock-job-rules";

export function mockJob(text: string): Record<string, unknown> {
  let bonus = false;
  const skills = [];
  for (const line of text.split(/\r?\n/)) {
    if (bonusMarkers.test(line)) bonus = true;
    else if (requiredMarkers.test(line)) bonus = false;
    for (const [name, pattern] of skillPatterns) {
      if (!pattern.test(line)) continue;
      const years = line.match(/(\d+(?:\.\d+)?)\s*年/);
      skills.push({ name, importance: bonus ? "preferred" : "required", min_years: years ? Number(years[1]) : null,
        proficiency: extractEnum(line, [["expert", /精通/], ["proficient", /熟练/], ["familiar", /熟悉/], ["basic", /了解/]]) || null });
    }
  }
  const [experience_min_years, experience_max_years] = experienceRange(text);
  const [salary_min, salary_max, salary_currency, salary_period] = salary(text);
  const location = labeledValue(text, "工作地点|地点|location");
  const employmentPatterns: [string, RegExp][] = [["full_time", /全职|\bfull[\s-]?time\b/i], ["part_time", /兼职|\bpart[\s-]?time\b/i],
    ["contract", /合同工|\bcontract(?:or)?\b/i], ["internship", /实习|\bintern(?:ship)?\b/i]];
  return {
    company_name: labeledValue(text, "公司(?:名称)?|company"), title: jobTitle(text), locations: location ? [location] : [],
    work_mode: extractEnum(text, [["remote", /远程|remote/i], ["hybrid", /混合办公|hybrid/i], ["on_site", /现场办公|onsite|on-site/i]]),
    employment_type: employmentPatterns.filter(([, pattern]) => pattern.test(text)).map(([name]) => name),
    seniority: extractEnum(jobTitle(text), [["intern", /实习|intern/i], ["expert", /专家|expert|principal/i], ["manager", /经理|主管|manager|lead/i],
      ["senior", /高级|资深|senior|staff/i], ["entry", /初级|junior/i]]),
    responsibilities: responsibilities(text), experience_min_years, experience_max_years,
    minimum_education: extractEnum(text, [["doctorate", /博士|doctorate|ph\.?d/i], ["master", /硕士|研究生|master/i],
      ["bachelor", /本科|学士|bachelor/i], ["associate", /大专|专科|associate/i], ["high_school", /高中|high school/i]]),
    skill_requirements: skills, salary_min, salary_max, salary_currency, salary_period,
  };
}
