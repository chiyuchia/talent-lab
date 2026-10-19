import { all } from "../db";
import { candidateSummaryQuery, profileFromRow, serializeCandidateSummary } from "../candidates";
import type { Row } from "../records";

function flatten(value: unknown): string[] {
  if (value == null) return [];
  if (typeof value === "object") return Object.values(value).flatMap(flatten);
  return [String(value)];
}

export async function listCandidates(params: URLSearchParams) {
  const terms = (params.get("q") || "").toLowerCase().split(/[\s,，]+/).filter(Boolean);
  const skills = [...params.getAll("skill"), ...params.getAll("skills")]
    .flatMap(value => value.toLowerCase().split(/[,，]/)).map(value => value.trim()).filter(Boolean);
  const status = (params.get("status") || "").trim();
  const rows = await all<Row>(`${candidateSummaryQuery}${status ? " WHERE c.status = ?" : ""}`, ...(status ? [status] : []));
  const candidates = rows.map(row => {
    const profile = profileFromRow(row);
    if (terms.length) {
      const haystack = flatten([row.original_filename, row.raw_text, profile]).join("\n").toLowerCase();
      if (!terms.every(term => haystack.includes(term))) return null;
    }
    return serializeCandidateSummary(row, profile);
  });
  let items = candidates.filter(item => item !== null);
  if (skills.length) items = items.filter(item => skills.every(skill => item.skills.some(value => value.toLowerCase().includes(skill))));
  const sort = params.get("sort") || "-uploaded_at", reverse = sort.startsWith("-") ? -1 : 1;
  const field = sort.replace(/^-/, "");
  items.sort((a, b) => reverse * (field === "score" ? (a.total_score ?? -1) - (b.total_score ?? -1)
    : field === "name" ? (a.name || "").localeCompare(b.name || "") : Date.parse(a.uploaded_at) - Date.parse(b.uploaded_at)));
  const number = (key: string, fallback: number) => {
    const raw = params.get(key)?.trim();
    if (!raw || !/^[+-]?\d+$/.test(raw)) return fallback;
    const value = Number(raw);
    return Number.isSafeInteger(value) ? Math.max(1, value) : fallback;
  };
  const page = number("page", 1), page_size = Math.min(100, number("page_size", 20));
  return { items: items.slice((page - 1) * page_size, page * page_size), total: items.length, page, page_size };
}
