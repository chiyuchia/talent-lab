import { randomUUID } from "node:crypto";
import { candidateSummary } from "../candidates";
import { batch, insertStatement } from "../db";
import { D1RejectedError } from "../db-client";
import { ApiError } from "../http";
import { makeResumeStorage } from "./storage";

export const maxUploadBytes = 50 * 1024 * 1024;
async function limitedFormData(request: Request): Promise<FormData> {
  if (Number(request.headers.get("content-length")) > maxUploadBytes) {
    throw new ApiError("FILE_TOO_LARGE", "上传总大小不能超过 50 MB。", 413);
  }
  if (!request.body) throw new ApiError("NO_FILES", "请至少上传一个 PDF 文件。");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxUploadBytes) throw new ApiError("FILE_TOO_LARGE", "上传总大小不能超过 50 MB。", 413);
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
  try {
    return await new Response(new Uint8Array(Buffer.concat(chunks)), {
      headers: { "Content-Type": request.headers.get("content-type") || "" },
    }).formData();
  } catch { throw new ApiError("INVALID_UPLOAD", "请使用 multipart/form-data 上传 PDF 文件。"); }
}
export async function uploadResumes(request: Request) {
  const form = await limitedFormData(request);
  const files = form.getAll("files");
  if (!files.length) throw new ApiError("NO_FILES", "请至少上传一个 PDF 文件。");
  if (files.length > 5) throw new ApiError("TOO_MANY_FILES", "单次最多上传 5 个 PDF 文件。");
  const validated: { name: string; bytes: Uint8Array }[] = [];
  for (const file of files) {
    if (typeof file === "string" || !file.name.toLowerCase().endsWith(".pdf")
      || (file.type && !["application/pdf", "application/octet-stream"].includes(file.type))) {
      throw new ApiError("INVALID_FILE_TYPE", "仅支持 PDF 文件。");
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (Buffer.from(bytes.subarray(0, 5)).toString("ascii") !== "%PDF-") {
      throw new ApiError("INVALID_FILE_TYPE", "文件内容不是有效的 PDF。");
    }
    validated.push({ name: file.name, bytes });
  }
  const uploadId = randomUUID().replaceAll("-", ""), storage = makeResumeStorage();
  const saved: { name: string; reference: string }[] = [];
  let attempted = false, persisted = false;
  try {
    for (const file of validated) {
      const filename = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-180) || "resume.pdf";
      saved.push({ name: file.name, reference: await storage.save(file.bytes, `${randomUUID()}-${filename}`) });
    }
    attempted = true;
    const results = await batch(saved.map(file => insertStatement("candidate", {
      upload_batch_id: uploadId, original_filename: file.name, pdf_path: file.reference,
      storage_backend: storage.backend, parse_status: "uploaded", status: "pending",
    })));
    persisted = true;
    const candidates = await Promise.all(results.map(result => candidateSummary(result.meta.last_row_id)));
    return { upload_id: uploadId, candidates };
  } catch (error) {
    if (!persisted && (!attempted || error instanceof D1RejectedError)) {
      await Promise.allSettled(saved.map(file => storage.delete(file.reference)));
    } else if (!persisted) {
      console.warn("Upload commit outcome is unknown; retained resume files", { uploadId });
    }
    throw error;
  }
}
