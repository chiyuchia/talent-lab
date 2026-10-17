import { cleanLines, extractPeriod, groupLines, removePeriod, sectionLines, trimSeparators } from "./resume-text";

const schoolPattern = /大学|学院|学校|university|college|institute|school/i;
const degreePatterns: [string, RegExp][] = [
  ["博士", /博士|ph\.?d|doctor/i], ["硕士", /硕士|研究生|master|\bm\.?s\.?\b|\bm\.?a\.?\b/i],
  ["本科", /本科|学士|bachelor|\bb\.?s\.?\b|\bb\.?a\.?\b/i], ["大专", /大专|专科|associate/i],
];
function degree(text: string): string { return degreePatterns.find(([, pattern]) => pattern.test(text))?.[0] || ""; }
function school(lines: string[]): string {
  for (const line of lines) {
    if (!schoolPattern.test(line)) continue;
    const candidate = trimSeparators(removePeriod(line, extractPeriod(line)).split(/\s{2,}|[|｜]/)[0]);
    if (/[\u4e00-\u9fff]/.test(candidate) && /\s/.test(candidate)) {
      const part = candidate.split(/\s+|[,，;；]/).find(part => schoolPattern.test(part));
      if (part) return trimSeparators(part);
    }
    return candidate.slice(0, 80);
  }
  return "";
}
export function mockEducation(text: string): Record<string, string>[] {
  const section = sectionLines(text, "education");
  const lines = section.length ? section : cleanLines(text).filter(line => schoolPattern.test(line) || degree(line));
  return groupLines(lines, line => schoolPattern.test(line) || Boolean(extractPeriod(line) && degree(line))).map(group => {
    const joined = group.join(" "), schoolName = school(group), degreeName = degree(joined), period = extractPeriod(joined);
    const explicit = joined.match(/(?:专业|major)[:：\s]*([^\n,，;；|｜]+)/i);
    const cleaned = removePeriod(joined, period).replace(schoolName, "").replace(degreeName, "").replace(/毕业|学历|专业|major|degree/gi, "");
    const major = explicit?.[1]?.trim() || cleaned.split(/\s{2,}|[|｜/]/).map(trimSeparators).filter(Boolean)[0] || "";
    return { school: schoolName, major: major.slice(0, 80), degree: degreeName, graduation_time: period };
  });
}
