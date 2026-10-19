import type { CandidateDetail, CandidateSummary, ResumeProfile, ScoreResult } from "../types/api";
import { all, batch, get, statement, updateStatement } from "./db";
import { ApiError } from "./http";
import { decode, iso, type Row } from "./records";
import { normalizeProfile } from "./services/profile";

export async function candidateRow(id: number) {
  const candidate = await get<Row>("SELECT * FROM candidate WHERE id = ?", id);
  if (!candidate) throw new ApiError("NOT_FOUND", "候选人不存在。", 404);
  return candidate;
}

export function profileFromRow(profile: Record<string, unknown>): ResumeProfile {
  return normalizeProfile({ ...profile,
    education: decode(profile.education, []), work_experience: decode(profile.work_experience, []),
    skills: decode(profile.skills, []), projects: decode(profile.projects, []),
  });
}

export async function profileFor(id: number): Promise<ResumeProfile> {
  return profileFromRow(await get<Row>("SELECT * FROM resume_profile WHERE candidate_id = ?", id) || {});
}

export const candidateSummaryQuery = `SELECT c.*, p.name, p.phone, p.email, p.city,
  p.education, p.work_experience, p.skills, p.projects,
  (SELECT MAX(s.total_score) FROM score_result s WHERE s.candidate_id = c.id) AS total_score
  FROM candidate c LEFT JOIN resume_profile p ON p.candidate_id = c.id`;

export function serializeScore(row: Row): ScoreResult {
  return { id: row.id, candidate_id: Number(row.candidate_id), job_id: Number(row.job_id),
    job_title: String(row.job_title || ""), total_score: Number(row.total_score),
    skill_score: Number(row.skill_score), experience_score: Number(row.experience_score),
    education_score: Number(row.education_score), ai_comment: String(row.ai_comment || ""),
    details: decode(row.details, {}), created_at: iso(row.created_at), updated_at: iso(row.updated_at),
  };
}

export async function scoresFor(id: number) {
  return (await all<Row>(`SELECT s.*, j.title AS job_title FROM score_result s
    JOIN job_description j ON j.id = s.job_id WHERE s.candidate_id = ?
    ORDER BY julianday(s.updated_at) DESC, s.id DESC`, id)).map(serializeScore);
}

export function serializeCandidateSummary(row: Row, profile = profileFromRow(row)): CandidateSummary {
  return { id: row.id, upload_batch_id: String(row.upload_batch_id),
    original_filename: String(row.original_filename), name: profile.name, email: profile.email,
    city: profile.city, status: row.status as CandidateSummary["status"],
    parse_status: row.parse_status as CandidateSummary["parse_status"],
    error_message: row.error_message as string | null, skills: profile.skills,
    total_score: row.total_score == null ? null : Number(row.total_score),
    uploaded_at: iso(row.created_at), updated_at: iso(row.updated_at),
  };
}

export async function candidateSummary(id: number): Promise<CandidateSummary> {
  const row = await get<Row>(`${candidateSummaryQuery} WHERE c.id = ?`, id);
  if (!row) throw new ApiError("NOT_FOUND", "候选人不存在。", 404);
  return serializeCandidateSummary(row);
}

export async function candidateDetail(id: number): Promise<CandidateDetail> {
  const [row, profile, scores] = await Promise.all([candidateRow(id), profileFor(id), scoresFor(id)]);
  const total_score = scores.length ? Math.max(...scores.map(score => score.total_score)) : null;
  return { ...serializeCandidateSummary({ ...row, total_score }, profile), raw_text: String(row.raw_text || ""),
    profile, scores, pdf_url: `/candidates/${id}/pdf` };
}

export async function upsertProfile(id: number, payload: unknown) {
  const profile = normalizeProfile(payload);
  await batch([
    statement(`INSERT INTO resume_profile (candidate_id, name, phone, email, city, education, work_experience, skills, projects)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(candidate_id) DO UPDATE SET
      name = excluded.name, phone = excluded.phone, email = excluded.email, city = excluded.city,
      education = excluded.education, work_experience = excluded.work_experience,
      skills = excluded.skills, projects = excluded.projects`, id, profile.name, profile.phone,
      profile.email, profile.city, JSON.stringify(profile.education), JSON.stringify(profile.work_experience),
      JSON.stringify(profile.skills), JSON.stringify(profile.projects)),
    updateStatement("candidate", id, { updated_at: new Date().toISOString() }),
  ]);
  return profile;
}
