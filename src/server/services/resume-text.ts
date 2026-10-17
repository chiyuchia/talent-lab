const dateToken = "(?:19|20)\\d{2}(?:[./\\-年](?:0?[1-9]|1[0-2])月?)?|至今|现在|Present|Current|Now";
export const periodPattern = new RegExp(`(${dateToken})\\s*(?:[-~\\u2014\\u2013至到]|to)\\s*(${dateToken})`, "i");
const singleDate = new RegExp(dateToken, "gi");
const sections = {
  education: ["教育", "教育背景", "教育经历", "education", "academic background", "educational background"],
  work: ["工作", "工作经历", "工作经验", "实习经历", "experience", "work experience", "professional experience", "employment history", "internship experience"],
  projects: ["项目", "项目经历", "项目经验", "projects", "project experience"],
  skills: ["技能", "专业技能", "技能清单", "skills", "technical skills"],
};
const headings = [...Object.values(sections).flat(), "个人信息", "基本信息", "联系方式", "证书", "获奖", "荣誉",
  "自我评价", "求职意向", "profile", "contact", "certifications", "awards", "summary"];

export function cleanLines(text: string): string[] { return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean); }
export function trimSeparators(text: string): string { return text.replace(/^[\s\-\u2014\u2013,，;；|]+|[\s\-\u2014\u2013,，;；|]+$/g, ""); }
export function stripBullet(text: string): string { return text.replace(/^[\s\-*\u2022\u00b7\u25cf\u25cb\u25aa\u25ab\u25e6\d.、)）]+/, "").trim(); }
function isHeading(line: string, aliases: string[]): boolean {
  const normalized = line.trim().toLowerCase().replace(/[\s:：/｜|_-]+/g, " ").trim();
  return normalized.length <= 40 && aliases.some(alias => normalized === alias || normalized.startsWith(`${alias} `) || normalized.endsWith(` ${alias}`));
}
export function sectionLines(text: string, section: keyof typeof sections): string[] {
  const lines = cleanLines(text), start = lines.findIndex(line => isHeading(line, sections[section]));
  if (start < 0) return [];
  const result: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (isHeading(line, headings)) break;
    if (stripBullet(line)) result.push(stripBullet(line));
  }
  return result;
}
export function groupLines(lines: string[], starts: (line: string) => boolean): string[][] {
  const result: string[][] = [];
  let group: string[] = [];
  for (const raw of lines) {
    const line = stripBullet(raw);
    if (!line) continue;
    if (group.length && starts(line)) { result.push(group); group = []; }
    group.push(line);
  }
  if (group.length) result.push(group);
  return result;
}
export function extractPeriod(text: string): string {
  const match = text.match(periodPattern);
  return match ? `${match[1]} - ${match[2]}` : (text.match(singleDate)?.at(-1) || "");
}
export function removePeriod(text: string, period: string): string {
  return period.split(" - ").filter(Boolean).reduce((result, part) => result.replace(part, ""), text);
}
export function resumeSkills(text: string): string[] {
  return ["Python", "Flask", "React", "TypeScript", "SQL", "Docker", "AWS", "Java", "Node.js", "Machine Learning"]
    .filter(skill => text.toLowerCase().includes(skill.toLowerCase()));
}
