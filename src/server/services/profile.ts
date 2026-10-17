import type { ResumeProfile } from "../../types/api";

export function asObject(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}

export function normalizeProfile(value: unknown): ResumeProfile {
  const payload = asObject(value);
  const list = (key: string): unknown[] => Array.isArray(payload[key]) ? payload[key] : [];
  return {
    name: String(payload.name || ""), phone: String(payload.phone || ""),
    email: String(payload.email || ""), city: String(payload.city || ""),
    education: list("education"), work_experience: list("work_experience"),
    skills: list("skills").map(String), projects: list("projects"),
  };
}
