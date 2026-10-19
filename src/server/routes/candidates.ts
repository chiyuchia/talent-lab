import { candidateDetail, candidateRow, upsertProfile } from "../candidates";
import { batch, get, statement, update } from "../db";
import { ApiError, jsonBody, methodNotAllowed, ok, positiveId } from "../http";
import { listCandidates } from "../services/candidate-query";
import { makeResumeStorage } from "../services/storage";

export async function handleCandidates(request: Request, segments: string[]) {
  const method = request.method;
  if (!segments.length) {
    if (method !== "GET") return methodNotAllowed();
    return ok(await listCandidates(new URL(request.url).searchParams));
  }
  if (segments[0] === "compare" && segments.length === 1) {
    if (method !== "POST") return methodNotAllowed();
    const { candidate_ids: ids } = await jsonBody(request);
    if (!Array.isArray(ids) || ids.length < 2 || ids.length > 3) {
      throw new ApiError("INVALID_COMPARE_SIZE", "请选择 2-3 名候选人进行对比。");
    }
    const normalized = ids.map(positiveId);
    if (new Set(normalized).size !== normalized.length) {
      throw new ApiError("INVALID_COMPARE_SIZE", "请选择 2-3 名候选人进行对比。");
    }
    return ok({ candidates: await Promise.all(normalized.map(candidateDetail)) });
  }
  if (!/^\d+$/.test(segments[0]) || segments.length > 2 ||
      (segments.length === 2 && !["profile", "status", "pdf"].includes(segments[1]))) {
    throw new ApiError("NOT_FOUND", "接口不存在。", 404);
  }
  const id = positiveId(segments[0]), row = await candidateRow(id);
  if (segments.length === 1 && method === "GET") return ok(await candidateDetail(id));
  if (segments.length === 1 && method === "DELETE") {
    if (await get("SELECT id FROM job_description WHERE submitted_resume_id = ? LIMIT 1", id)) {
      throw new ApiError("RESUME_IN_USE", "该简历版本已用于职位投递，请先解除关联。", 409);
    }
    if (["parsing", "extracting"].includes(String(row.parse_status))) {
      throw new ApiError("RESUME_BUSY", "简历正在解析，请稍后删除。", 409);
    }
    await batch([
      statement("DELETE FROM score_result WHERE candidate_id = ?", id),
      statement("DELETE FROM resume_profile WHERE candidate_id = ?", id),
      statement("DELETE FROM candidate WHERE id = ?", id),
    ]);
    try { await makeResumeStorage(String(row.storage_backend)).delete(String(row.pdf_path)); }
    catch (error) {
      console.error("Resume file cleanup failed after candidate deletion", { id, reference: row.pdf_path, error });
      throw new ApiError("PDF_DELETE_FAILED", "候选人记录已删除，但原始 PDF 清理失败，请联系管理员。", 500);
    }
    return ok({ id, deleted: true });
  }
  if (segments.length !== 2) return methodNotAllowed();
  if (segments[1] === "profile" && method === "PATCH") {
    await upsertProfile(id, await jsonBody(request));
    return ok(await candidateDetail(id));
  }
  if (segments[1] === "status" && method === "PATCH") {
    const { status } = await jsonBody(request);
    if (typeof status !== "string" || !["pending", "screen_passed", "interviewing", "hired", "rejected"].includes(status)) {
      throw new ApiError("INVALID_STATUS", "候选人状态不合法。");
    }
    await update("candidate", id, { status });
    return ok(await candidateDetail(id));
  }
  if (segments[1] === "pdf" && method === "GET") {
    try {
      const data = await makeResumeStorage(String(row.storage_backend)).read(String(row.pdf_path));
      return new Response(new Uint8Array(data), { headers: { "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(String(row.original_filename))}`,
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" } });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as Error).name === "NoSuchKey") {
        throw new ApiError("PDF_NOT_FOUND", "原始 PDF 文件不存在。", 404);
      }
      throw error;
    }
  }
  return methodNotAllowed();
}
