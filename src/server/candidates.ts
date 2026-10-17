import type { CandidateDetail, CandidateSummary, ResumeProfile, ScoreResult } from "../types/api";
import { all, get, insert, update } from "./db";
import { ApiError } from "./http";
import { decode, iso, type Row } from "./records";
import { normalizeProfile } from "./services/profile";

export function candidateRow(id: number) {
  const candidate = get<Row>("SELECT * FROM candidate WHERE id = ?", id);
  if (!candidate) throw new ApiError("NOT_FOUND", "候选人不存在。", 404);
  return candidate;
}

export function profileFor(id: number): ResumeProfile {
  const profile: Record<string, unknown> = get<Row>("SELECT * FROM resume_profile WHERE candidate_id = ?", id) || {};
  return normalizeProfile({ ...profile,
    education: decode(profile.education, []), work_experience: decode(profile.work_experience, []),
    skills: decode(profile.skills, []), projects: decode(profile.projects, []),
  });
}

export function serializeScore(row: Row): ScoreResult {
  return { id: row.id, candidate_id: Number(row.candidate_id), job_id: Number(row.job_id),
    job_title: String(row.job_title || ""), total_score: Number(row.total_score),
    skill_score: Number(row.skill_score), experience_score: Number(row.experience_score),
    education_score: Number(row.education_score), ai_comment: String(row.ai_comment || ""),
    details: decode(row.details, {}), created_at: iso(row.created_at), updated_at: iso(row.updated_at),
  };
}

export function scoresFor(id: number) {
  return all<Row>(`SELECT s.*, j.title AS job_title FROM score_result s
    JOIN job_description j ON j.id = s.job_id WHERE s.candidate_id = ?
    ORDER BY julianday(s.updated_at) DESC, s.id DESC`, id).map(serializeScore);
}

export function candidateSummary(id: number): CandidateSummary {
  const row = candidateRow(id), profile = profileFor(id), scores = scoresFor(id);
  return { id: row.id, upload_batch_id: String(row.upload_batch_id),
    original_filename: String(row.original_filename), name: profile.name, email: profile.email,
    city: profile.city, status: row.status as CandidateSummary["status"],
    parse_status: row.parse_status as CandidateSummary["parse_status"],
    error_message: row.error_message as string | null, skills: profile.skills,
    total_score: scores.length ? Math.max(...scores.map(item => item.total_score)) : null,
    uploaded_at: iso(row.created_at), updated_at: iso(row.updated_at),
  };
}

export function candidateDetail(id: number): CandidateDetail {
  return { ...candidateSummary(id), raw_text: String(candidateRow(id).raw_text || ""),
    profile: profileFor(id), scores: scoresFor(id), pdf_url: `/candidates/${id}/pdf` };
}

export function upsertProfile(id: number, payload: unknown) {
  const profile = normalizeProfile(payload);
  const existing = get<Row>("SELECT id FROM resume_profile WHERE candidate_id = ?", id);
  if (existing) update("resume_profile", existing.id, profile);
  else insert("resume_profile", { candidate_id: id, ...profile });
  update("candidate", id, { updated_at: new Date().toISOString() });
  return profile;
}
