import { candidateDetail, candidateSummary, upsertProfile } from "../candidates";
import { all, update } from "../db";
import { extractProfile, extractProfileStream } from "./ai";
import { extractJson } from "./ai-client";
import { extractPdfText } from "./pdf";
import { makeResumeStorage } from "./storage";

type CandidateRow = { id: number; pdf_path: string; storage_backend: string; parse_status: string };
type Batch = { frames: string[]; subscribers: Set<(frame: string | null) => void> };
const runtime = globalThis as typeof globalThis & { talentLabUploadBatches?: Map<string, Batch> };
const batches = runtime.talentLabUploadBatches ??= new Map<string, Batch>();
const encoder = new TextEncoder();
function emit(batch: Batch, event: string, data: unknown) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  batch.frames.push(frame);
  for (const subscriber of batch.subscribers) subscriber(frame);
}
async function processCandidate(batch: Batch, uploadId: string, candidate: CandidateRow) {
  const summary = async (event: string) => emit(batch, event, { upload_id: uploadId, candidate: await candidateSummary(candidate.id) });
  const detail = async (event: string) => emit(batch, event, { upload_id: uploadId, candidate: await candidateDetail(candidate.id) });
  await summary("uploaded");
  if (candidate.parse_status === "completed") { await detail("completed"); return; }
  try {
    await update("candidate", candidate.id, { parse_status: "parsing", error_message: null });
    await summary("parsing");
    const text = await extractPdfText(await makeResumeStorage(candidate.storage_backend).read(candidate.pdf_path));
    if (!text) throw new Error("未能从 PDF 中提取文本, 扫描版 PDF 暂不支持 OCR。");
    await update("candidate", candidate.id, { raw_text: text, parse_status: "extracting" });
    await summary("extracting");
    let json = "";
    for await (const chunk of extractProfileStream(text)) {
      json += chunk;
      emit(batch, "extract_chunk", { upload_id: uploadId, candidate_id: candidate.id, chunk });
    }
    let payload;
    try { payload = extractJson(json); } catch { payload = await extractProfile(text); }
    await upsertProfile(candidate.id, payload);
    await update("candidate", candidate.id, { parse_status: "completed", error_message: null });
    await detail("partial_result"); await detail("completed");
  } catch (error) {
    const message = error instanceof Error ? error.message : "简历解析失败。";
    await update("candidate", candidate.id, { parse_status: "failed", error_message: message });
    emit(batch, "error", { upload_id: uploadId, candidate: await candidateSummary(candidate.id), message });
  }
}
async function processBatch(uploadId: string, batch: Batch) {
  try {
    const candidates = await all<CandidateRow>("SELECT id, pdf_path, storage_backend, parse_status FROM candidate WHERE upload_batch_id = ? ORDER BY id", uploadId);
    if (!candidates.length) emit(batch, "error", { upload_id: uploadId, message: "上传批次不存在。" });
    for (const candidate of candidates) await processCandidate(batch, uploadId, candidate);
  } catch (error) {
    emit(batch, "error", { upload_id: uploadId, message: error instanceof Error ? error.message : "简历解析失败。" });
  } finally {
    for (const subscriber of batch.subscribers) subscriber(null);
    batches.delete(uploadId);
  }
}
export function resumeEvents(uploadId: string): Response {
  let batch = batches.get(uploadId);
  const isNew = !batch;
  if (!batch) { batch = { frames: [], subscribers: new Set() }; batches.set(uploadId, batch); }
  const current = batch;
  let cleanup = () => {};
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      let active = true;
      const subscriber = (frame: string | null) => {
        if (!active) return;
        if (frame === null) { cleanup(); controller.close(); }
        else controller.enqueue(encoder.encode(frame));
      };
      const heartbeat = setInterval(() => { if (active) controller.enqueue(encoder.encode(": keepalive\n\n")); }, 15_000);
      cleanup = () => { active = false; clearInterval(heartbeat); current.subscribers.delete(subscriber); };
      current.subscribers.add(subscriber);
      for (const frame of current.frames) subscriber(frame);
      // Parsing outlives a disconnected reader; a reconnect attaches to this same batch.
      if (isNew) void processBatch(uploadId, current);
    },
    cancel() { cleanup(); },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no", Connection: "keep-alive" } });
}
