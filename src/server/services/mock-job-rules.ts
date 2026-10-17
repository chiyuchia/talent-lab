export const skillPatterns: [string, RegExp][] = [
  ["TypeScript", /\btypescript\b/i], ["JavaScript", /\bjavascript\b/i], ["Node.js", /\bnode(?:\.js|js)?\b/i],
  ["React", /\breact(?:\.js)?\b/i], ["Vue", /\bvue(?:\.js)?\b/i], ["Angular", /\bangular\b/i],
  ["Python", /\bpython\b/i], ["Flask", /\bflask\b/i], ["Django", /\bdjango\b/i], ["FastAPI", /\bfastapi\b/i],
  ["Java", /\bjava\b/i], ["Go", /\bgolang\b|\bgo\b/i], ["C++", /(?<!\w)c\+\+(?!\+)/i], ["C#", /(?<!\w)c#(?!\w)/i],
  ["SQL", /\bsql\b/i], ["PostgreSQL", /\bpostgres(?:ql)?\b/i], ["MySQL", /\bmysql\b/i], ["Redis", /\bredis\b/i],
  ["Docker", /\bdocker\b/i], ["Kubernetes", /\bkubernetes\b|\bk8s\b/i], ["AWS", /\baws\b/i],
  ["Azure", /\bazure\b/i], ["GCP", /\bgcp\b|google cloud/i], ["Git", /\bgit\b/i], ["Linux", /\blinux\b/i],
  ["HTML", /\bhtml5?\b/i], ["CSS", /\bcss3?\b/i], ["Tailwind CSS", /\btailwind(?:\s*css)?\b/i],
  ["REST", /\brest(?:ful)?\b/i], ["GraphQL", /\bgraphql\b/i],
];
export const bonusMarkers = /加分|优先|preferred|nice to have|bonus/i;
export const requiredMarkers = /任职要求|岗位要求|职位要求|必备|requirements|qualifications/i;
const responsibilityMarkers = /岗位职责|工作职责|responsibilities|what you'll do/i;
export function cleanJobLine(line: string): string { return line.replace(/^[#>*\-\d.、\s]+/, "").trim(); }
export function labeledValue(text: string, labels: string): string {
  const pattern = new RegExp(`^(?:${labels})\\s*[:：]\\s*(.+)$`, "i");
  return text.split(/\r?\n/).map(line => cleanJobLine(line).match(pattern)?.[1]?.trim()).find(Boolean) || "";
}
export function jobTitle(text: string): string {
  return labeledValue(text, "(?:职位|岗位)(?:名称)?|job\\s*title|position") || text.split(/\r?\n/).map(cleanJobLine)
    .find(line => line && !["jd", "job description", "职位描述", "岗位描述", "招聘信息"].includes(line.toLowerCase().replace(/[:：]$/, ""))) || "未命名岗位";
}
export function extractEnum(text: string, choices: [string, RegExp][]): string {
  return choices.find(([, pattern]) => pattern.test(text))?.[0] || "";
}
export function responsibilities(text: string): string[] {
  const result: string[] = []; let collecting = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = cleanJobLine(raw);
    if (responsibilityMarkers.test(line)) {
      collecting = true;
      const remainder = line.includes(":") || line.includes("：") ? line.replace(/^[^:：]+[:：]/, "").trim() : "";
      if (remainder) result.push(remainder);
    } else if (collecting && (requiredMarkers.test(line) || bonusMarkers.test(line))) break;
    else if (collecting && line) result.push(line);
  }
  return result.slice(0, 20);
}
export function experienceRange(text: string): [number | null, number | null] {
  const range = text.match(/(\d+(?:\.\d+)?)\s*[-\u2013\u2014~至]\s*(\d+(?:\.\d+)?)\s*年/);
  if (range) return [Number(range[1]), Number(range[2])];
  const minimum = text.match(/(\d+(?:\.\d+)?)\s*年(?:以上|及以上|\+)/);
  return [minimum ? Number(minimum[1]) : null, null];
}
export function salary(text: string): [number | null, number | null, string, string] {
  const match = text.match(/(\d+(?:\.\d+)?)\s*[kK千]\s*[-\u2013\u2014~至]\s*(\d+(?:\.\d+)?)\s*[kK千]/);
  return match ? [Number(match[1]) * 1000, Number(match[2]) * 1000, "CNY", "month"] : [null, null, "", ""];
}
