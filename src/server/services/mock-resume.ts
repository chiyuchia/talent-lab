import type { ResumeProfile } from "../../types/api";
import { mockEducation } from "./mock-education";
import { cleanLines, extractPeriod, groupLines, removePeriod, resumeSkills, sectionLines, trimSeparators } from "./resume-text";

const workPattern = /公司|科技|集团|inc|ltd|llc|corp|company|co\.|工程师|开发|经理|产品|设计|实习|engineer|developer|manager|designer|analyst|intern/i;
function summary(lines: string[], ignored: string[]): string {
  return lines.map(line => {
    const cleaned = ignored.filter(Boolean).reduce((value, part) => value.replace(part, ""), line);
    return trimSeparators(removePeriod(cleaned, extractPeriod(cleaned)));
  }).filter(Boolean).slice(0, 4).join("; ").slice(0, 300);
}
function workExperience(text: string): Record<string, string>[] {
  const section = sectionLines(text, "work");
  const lines = section.length ? section : cleanLines(text).filter(line => extractPeriod(line) && workPattern.test(line));
  return groupLines(lines, line => Boolean(extractPeriod(line)) && workPattern.test(line)).map(group => {
    const period = extractPeriod(group.join(" "));
    const companyLine = group.slice(0, 3).find(line => workPattern.test(line)) || "";
    let company = trimSeparators(removePeriod(companyLine, period).split(/\s{2,}|[|｜]/)[0]);
    if (/[\u4e00-\u9fff]/.test(company) && /\s/.test(company)) company = company.split(/\s+/)[0];
    company = company.slice(0, 80);
    const titlePattern = /([\u4e00-\u9fffA-Za-z0-9+/&.\-\s]*(?:工程师|开发|经理|产品|设计|顾问|实习生|实习|Engineer|Developer|Manager|Designer|Analyst|Consultant|Architect|Intern)[\u4e00-\u9fffA-Za-z0-9+/&.\-\s]*)/i;
    const title = group.slice(0, 3).map(line => trimSeparators(removePeriod(line, period).replace(company, "").match(titlePattern)?.[1] || ""))
      .find(Boolean)?.slice(0, 80) || "";
    return { company, title, period, summary: summary(group, [company, title, period]) };
  });
}
function projects(text: string): Record<string, unknown>[] {
  const section = sectionLines(text, "projects");
  const lines = section.length ? section : cleanLines(text).filter(line => /项目|project/i.test(line));
  return groupLines(lines, line => /项目|project/i.test(line) || Boolean(extractPeriod(line) && line.length <= 80)).map(group => {
    const name = trimSeparators(removePeriod(group[0].replace(/^(?:项目名称|项目|project name|project)[:：\s]*/i, ""), extractPeriod(group[0]))).slice(0, 80);
    const detail = (pattern: RegExp): string => (group.find(line => pattern.test(line)) || "").replace(/^[^:：]{0,12}[:：]\s*/, "").trim().slice(0, 300);
    return { name, tech_stack: resumeSkills(group.join(" ")),
      responsibilities: detail(/职责|负责|responsibil/i) || summary(group.slice(1), [name]),
      highlights: detail(/亮点|成果|成效|优化|提升|highlight/i) };
  });
}
export function mockProfile(text: string): ResumeProfile {
  return {
    name: cleanLines(text)[0]?.slice(0, 80) || "模拟候选人",
    phone: text.match(/(?:\+?\d[\d\s().-]{7,}\d)/)?.[0]?.trim() || "",
    email: text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0] || "", city: "",
    education: mockEducation(text), work_experience: workExperience(text), skills: resumeSkills(text), projects: projects(text),
  };
}
