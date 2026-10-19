import assert from "node:assert/strict";
import { after, beforeEach, test, mock } from "node:test";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleUploads } from "../src/server/routes/uploads";
import { candidateDetail } from "../src/server/candidates";
import { all, get, update } from "../src/server/db";
import { createTestDatabase } from "./helpers/d1";
import { ApiError } from "../src/server/http";
import { makeResumeStorage } from "../src/server/services/storage";
import { extractPdfText } from "../src/server/services/pdf";

const directory = mkdtempSync(join(tmpdir(), "talent-lab-uploads-"));
const database = await createTestDatabase(directory);
process.env.UPLOAD_DIR = join(directory, "uploads");
process.env.AI_MODE = "mock";
process.env.RESUME_STORAGE_BACKEND = "local";
beforeEach(async () => {
  await database.reset();
  rmSync(process.env.UPLOAD_DIR!, { recursive: true, force: true });
});
after(async () => { await database.dispose(); rmSync(directory, { recursive: true, force: true }); });

function pdf(text: string): Uint8Array {
  const stream = `BT /F1 12 Tf 50 750 Td (${text.replace(/[()\\]/g, "\\$&")}) Tj ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let document = "%PDF-1.4\n";
  const offsets = [0];
  for (let index = 0; index < objects.length; index++) {
    offsets.push(Buffer.byteLength(document));
    document += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(document);
  document += `xref\n0 ${offsets.length}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) document += `${String(offset).padStart(10, "0")} 00000 n \n`;
  document += `trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new Uint8Array(Buffer.from(document));
}
function request(files: { bytes: Uint8Array; name?: string; type?: string }[]): Request {
  const form = new FormData();
  for (const file of files) form.append("files", new Blob([new Uint8Array(file.bytes)], { type: file.type || "application/pdf" }), file.name || "resume.pdf");
  return new Request("http://localhost/api/uploads/resumes", { method: "POST", body: form });
}
async function upload(bytes = pdf("Ada Lovelace React TypeScript ada@example.com")) {
  const response = await handleUploads(request([{ bytes }]), ["resumes"]);
  assert.equal(response.status, 202);
  return (await response.json()).data as { upload_id: string; candidates: { id: number }[] };
}
async function events(batch: string): Promise<string> {
  const response = await handleUploads(new Request(`http://localhost/api/uploads/${batch}/events`), [batch, "events"]);
  assert.match(response.headers.get("Content-Type")!, /text\/event-stream/);
  assert.equal(response.headers.get("X-Accel-Buffering"), "no");
  return response.text();
}

test("real PDF text extraction and upload SSE complete with persisted structured profile", async () => {
  const fixture = pdf("Ada Lovelace React TypeScript ada@example.com");
  assert.match(await extractPdfText(fixture), /Ada Lovelace/);
  const uploaded = await upload(fixture);
  const frames = await events(uploaded.upload_id);
  for (const event of ["uploaded", "parsing", "extracting", "extract_chunk", "partial_result", "completed"]) assert.match(frames, new RegExp(`event: ${event}\\n`));
  assert.doesNotMatch(frames, /event: error/);
  const payloads = frames.split("\n\n").filter(frame => frame.startsWith("event:")).map(frame => {
    const [event, data] = frame.split("\n");
    return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
  });
  for (const status of ["uploaded", "parsing", "extracting", "completed"]) {
    const payload = payloads.find(frame => frame.event === status)!.data;
    assert.equal(payload.candidate.id, uploaded.candidates[0].id);
    assert.equal(payload.candidate.parse_status, status);
  }
  assert.equal(payloads.find(frame => frame.event === "completed")!.data.candidate.profile.email, "ada@example.com");
  const candidate = await candidateDetail(uploaded.candidates[0].id);
  assert.equal(candidate.parse_status, "completed");
  assert.equal(candidate.profile.email, "ada@example.com");
  assert.deepEqual(candidate.profile.skills, ["React", "TypeScript"]);
  const row = (await get<{ pdf_path: string }>("SELECT pdf_path FROM candidate WHERE id = ?", candidate.id))!;
  assert.deepEqual(await makeResumeStorage().read(row.pdf_path), Buffer.from(fixture));
  const reconnect = await events(uploaded.upload_id);
  assert.match(reconnect, /event: completed/);
  assert.doesNotMatch(reconnect, /event: parsing/);
});

test("disconnect and concurrent reconnect share one parsing task", async () => {
  const uploaded = await upload();
  const response = await handleUploads(new Request("http://localhost/events"), [uploaded.upload_id, "events"]);
  const reader = response.body!.getReader();
  await reader.read();
  await reader.cancel();
  const [first, second] = await Promise.all([events(uploaded.upload_id), events(uploaded.upload_id)]);
  assert.match(first, /event: completed/);
  assert.match(second, /event: completed/);
  assert.equal((await all("SELECT * FROM resume_profile")).length, 1);
});

test("parse failures are persisted, emitted and retryable", async () => {
  const uploaded = await upload(Buffer.from("%PDF-1.4\nbroken"));
  assert.match(await events(uploaded.upload_id), /event: error/);
  assert.equal((await candidateDetail(uploaded.candidates[0].id)).parse_status, "failed");
  const reference = await makeResumeStorage().save(pdf("Recovered React"), "fixed.pdf");
  await update("candidate", uploaded.candidates[0].id, { pdf_path: reference });
  assert.match(await events(uploaded.upload_id), /event: completed/);
  assert.equal((await candidateDetail(uploaded.candidates[0].id)).error_message, null);
  assert.match(await events("unknown"), /上传批次不存在/);
});

test("upload validation rejects empty, too many, disguised and oversized files before persistence", async () => {
  const rejected = async (req: Request, code: string) => {
    await assert.rejects(handleUploads(req, ["resumes"]), error => error instanceof ApiError && error.code === code);
    assert.equal((await all("SELECT * FROM candidate")).length, 0);
  };
  await rejected(request([]), "NO_FILES");
  await rejected(request(Array.from({ length: 6 }, () => ({ bytes: pdf("resume") }))), "TOO_MANY_FILES");
  await rejected(request([{ bytes: pdf("resume"), name: "resume.txt" }]), "INVALID_FILE_TYPE");
  await rejected(request([{ bytes: pdf("resume"), type: "text/plain" }]), "INVALID_FILE_TYPE");
  await rejected(request([{ bytes: Buffer.from("not pdf") }]), "INVALID_FILE_TYPE");
  const oversized = request([{ bytes: pdf("resume") }]);
  oversized.headers.set("content-length", String(51 * 1024 * 1024));
  await rejected(oversized, "FILE_TOO_LARGE");
  const tooBigStream = new ReadableStream<Uint8Array>({ start(controller) {
    controller.enqueue(new Uint8Array(26 * 1024 * 1024));
    controller.enqueue(new Uint8Array(26 * 1024 * 1024)); controller.close();
  } });
  await rejected(new Request("http://localhost/api/uploads/resumes", {
    method: "POST", body: tooBigStream, duplex: "half",
  } as RequestInit), "FILE_TOO_LARGE");
});

test("database failure rolls back every uploaded row and object in the batch", async () => {
  await database.db.prepare("CREATE TRIGGER reject_candidate BEFORE INSERT ON candidate WHEN NEW.original_filename = 'rejected.pdf' BEGIN SELECT RAISE(FAIL, 'injected failure'); END").run();
  try {
    await assert.rejects(handleUploads(request([
      { bytes: pdf("First"), name: "accepted.pdf" }, { bytes: pdf("Second"), name: "rejected.pdf" },
    ]), ["resumes"]), /D1/);
    assert.equal((await all("SELECT * FROM candidate")).length, 0);
    assert.deepEqual(readdirSync(process.env.UPLOAD_DIR!), []);
  } finally { await database.db.prepare("DROP TRIGGER reject_candidate").run(); }
});

test("a lost response after a committed upload never deletes its referenced PDF", async () => {
  const originalFetch = globalThis.fetch;
  const replacement = mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const response = await originalFetch(input, init);
    const body = typeof init?.body === "string" ? init.body : "";
    const query = JSON.parse(body || "{}");
    if (query.statements?.some((entry: { sql: string }) => entry.sql.startsWith('INSERT INTO "candidate"'))) {
      throw new TypeError("injected lost D1 response");
    }
    return response;
  });
  try { await assert.rejects(upload(), /commit outcome is unknown/); }
  finally { replacement.mock.restore(); }
  const rows = await all<{ pdf_path: string }>("SELECT pdf_path FROM candidate");
  assert.equal(rows.length, 1);
  assert.deepEqual(await makeResumeStorage().read(rows[0].pdf_path), Buffer.from(pdf("Ada Lovelace React TypeScript ada@example.com")));
});

test("mock upload extraction never invokes remote AI", async () => {
  const fetch = globalThis.fetch;
  const replacement = mock.method(globalThis, "fetch", (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== process.env.D1_GATEWAY_URL) throw new Error("Unexpected remote AI request");
    return fetch(input, init);
  });
  try { assert.match(await events((await upload()).upload_id), /event: completed/); }
  finally { replacement.mock.restore(); }
});
