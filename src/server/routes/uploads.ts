import { ApiError, methodNotAllowed, ok } from "../http";
import { resumeEvents } from "../services/resume-events";
import { uploadResumes } from "../services/resume-upload";

export async function handleUploads(request: Request, segments: string[]): Promise<Response> {
  if (segments.length === 1 && segments[0] === "resumes") {
    if (request.method !== "POST") return methodNotAllowed();
    return ok(await uploadResumes(request), 202);
  }
  if (segments.length === 2 && segments[1] === "events") {
    if (request.method !== "GET") return methodNotAllowed();
    return resumeEvents(segments[0]);
  }
  throw new ApiError("NOT_FOUND", "接口不存在。", 404);
}
