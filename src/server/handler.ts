import { checkOrigin, handleAuth, requireAuth } from "./auth";
import { validateConfig } from "./config";
import { get } from "./db";
import { ApiError, failure, ok } from "./http";
import { handleCandidates } from "./routes/candidates";
import { handleJobs } from "./routes/jobs";
import { handleScores } from "./routes/scores";
import { handleUploads } from "./routes/uploads";

export async function handleApi(request: Request, path: string[]) {
  try {
    validateConfig();
    checkOrigin(request);
    const [resource, ...segments] = path;
    if (resource === "health" && !segments.length && request.method === "GET") {
      if (!await get("SELECT id FROM talent_lab_migrations WHERE id = 1")) {
        throw new Error("Database migrations have not been applied");
      }
      return ok({ status: "ok" });
    }
    if (resource === "auth") return await handleAuth(request, segments);
    requireAuth(request);
    if (resource === "candidates") return await handleCandidates(request, segments);
    if (resource === "jobs") return await handleJobs(request, segments);
    if (resource === "scores") return await handleScores(request, segments);
    if (resource === "uploads") return await handleUploads(request, segments);
    throw new ApiError("NOT_FOUND", "接口不存在。", 404);
  } catch (error) { return failure(error); }
}
