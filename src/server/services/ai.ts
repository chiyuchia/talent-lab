import { callJsonModel, streamModel } from "./ai-client";
import { normalizeParsedJob } from "./ai-job";
import { mockJob } from "./mock-job";
import { mockProfile } from "./mock-resume";
import { mockScore, normalizeScore } from "./mock-score";
import { normalizeProfile } from "./profile";
import { jobPrompt, resumePrompt, scorePrompt } from "./prompts";

const realMode = () => process.env.AI_MODE === "real";
export async function parseJob(text: string) {
  const raw = text.trim();
  return normalizeParsedJob(realMode() ? await callJsonModel(jobPrompt, raw.slice(0, 20_000)) : mockJob(raw), raw);
}
export async function extractProfile(text: string) {
  return normalizeProfile(realMode() ? await callJsonModel(resumePrompt, text.slice(0, 18_000)) : mockProfile(text));
}
export async function* extractProfileStream(text: string): AsyncGenerator<string> {
  if (realMode()) { yield* streamModel(resumePrompt, text.slice(0, 18_000)); return; }
  const json = JSON.stringify(mockProfile(text), null, 2);
  for (let index = 0; index < json.length; index += 30) yield json.slice(index, index + 30);
}
export async function scoreCandidate(profile: unknown, job: unknown) {
  return realMode() ? normalizeScore(await callJsonModel(scorePrompt, JSON.stringify({ profile, job }))) : mockScore(profile, job);
}
