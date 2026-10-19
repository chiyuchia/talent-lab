import { candidateDetail, candidateRow, profileFor, serializeScore } from "../candidates";
import { all, batch, insertStatement } from "../db";
import { ApiError, jsonBody, methodNotAllowed, ok, positiveId } from "../http";
import type { Row } from "../records";
import { scoreCandidate } from "../services/ai";
import { serializeJob } from "../services/jobs";

const scoreQuery = "SELECT s.*, j.title AS job_title FROM score_result s JOIN job_description j ON j.id = s.job_id";

export async function handleScores(request: Request, segments: string[]) {
  if (segments.length) throw new ApiError("NOT_FOUND", "接口不存在。", 404);
  if (request.method === "GET") {
    const params = new URL(request.url).searchParams, where: string[] = [], values: number[] = [];
    for (const field of ["candidate_id", "job_id"]) {
      if (params.has(field)) { where.push(`s.${field} = ?`); values.push(positiveId(params.get(field))); }
    }
    const sql = `${scoreQuery}${where.length ? ` WHERE ${where.join(" AND ")}` : ""}
      ORDER BY julianday(s.updated_at) DESC, s.id DESC`;
    return ok({ items: (await all<Row>(sql, ...values)).map(serializeScore) });
  }
  if (request.method !== "POST") return methodNotAllowed();
  const payload = await jsonBody(request), candidateId = positiveId(payload.candidate_id);
  const value = Array.isArray(payload.job_ids) && !payload.job_ids.length ? payload.job_id : payload.job_ids || payload.job_id;
  const jobIds = Array.isArray(value) ? value : typeof value === "number" ? [value] : [];
  if (!jobIds.length) throw new ApiError("VALIDATION_ERROR", "请提供至少一个岗位 ID。");
  const uniqueJobIds = [...new Set(jobIds.map(positiveId))];
  if (uniqueJobIds.length > 50) throw new ApiError("TOO_MANY_JOBS", "单次最多匹配 50 个岗位。");
  await candidateRow(candidateId);
  const jobRows = await all<Row>(`SELECT * FROM job_description WHERE id IN (${uniqueJobIds.map(() => "?").join(",")})`, ...uniqueJobIds);
  const jobsById = new Map(jobRows.map(row => [row.id, serializeJob(row)]));
  const jobs = uniqueJobIds.map(id => {
    const job = jobsById.get(id);
    if (!job) throw new ApiError("NOT_FOUND", "岗位不存在。", 404);
    return job;
  });
  const incomplete = jobs.filter(job => !(job.raw_jd.trim() || job.skill_requirements.length || job.required_skills.length
    || job.responsibilities.length || job.experience_min_years !== null || job.minimum_education
    || job.language_requirements.length || job.certification_requirements.length));
  if (incomplete.length) throw new ApiError("JOB_NOT_READY", "职位机会缺少职位描述或结构化要求，暂时无法进行匹配。", 400,
    { job_ids: incomplete.map(job => job.id) });
  const profile = await profileFor(candidateId);
  const results: { job: (typeof jobs)[number]; result: Awaited<ReturnType<typeof scoreCandidate>> }[] = [];
  for (const job of jobs) results.push({ job, result: await scoreCandidate(profile, job) });
  const saved = await batch(results.map(({ job, result }) => {
    const clamp = (value: unknown) => Number.isFinite(Number(value)) ? Math.max(0, Math.min(100, Math.trunc(Number(value)))) : 0;
    const values = { candidate_id: candidateId, job_id: job.id,
      total_score: clamp(result.total_score), skill_score: clamp(result.skill_score),
      experience_score: clamp(result.experience_score), education_score: clamp(result.education_score),
      ai_comment: String(result.ai_comment || ""), details: result.details || {} };
    const query = insertStatement("score_result", values);
    return { ...query, sql: `${query.sql} ON CONFLICT(candidate_id, job_id) DO UPDATE SET
      total_score = excluded.total_score, skill_score = excluded.skill_score,
      experience_score = excluded.experience_score, education_score = excluded.education_score,
      ai_comment = excluded.ai_comment, details = excluded.details, updated_at = excluded.updated_at RETURNING *` };
  }));
  const items = saved.map((result, index) => serializeScore({ ...result.results[0],
    id: Number(result.results[0].id), job_title: results[index].job.title }));
  return ok({ candidate: await candidateDetail(candidateId), items }, 201);
}
