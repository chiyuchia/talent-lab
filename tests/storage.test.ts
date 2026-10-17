import assert from "node:assert/strict";
import { after, afterEach, test, mock } from "node:test";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { S3Client } from "@aws-sdk/client-s3";
import { makeResumeStorage } from "../src/server/services/storage";
import { validateR2Key } from "../src/server/services/storage-r2";

const originalEnvironment = { ...process.env };
const directory = await mkdtemp(join(tmpdir(), "talent-lab-storage-"));
afterEach(() => { process.env = { ...originalEnvironment }; mock.restoreAll(); });
after(async () => { await rm(directory, { recursive: true, force: true }); });

test("local storage saves, reads, remaps legacy container paths and deletes", async () => {
  process.env.UPLOAD_DIR = join(directory, "uploads");
  const storage = makeResumeStorage("local"), bytes = Buffer.from("%PDF-1.4\nresume");
  const reference = await storage.save(bytes, "resume.pdf");
  assert.deepEqual(await storage.read(reference), bytes);
  assert.deepEqual(await storage.read("/app/instance/uploads/resume.pdf"), bytes);
  await assert.rejects(storage.save(bytes, "../../outside.pdf"), /Invalid storage filename/);
  await storage.delete(reference);
  await storage.delete(reference);
  await assert.rejects(storage.read(reference), { code: "ENOENT" });
});

test("local storage refuses external paths and symlink escapes", async () => {
  process.env.UPLOAD_DIR = join(directory, "uploads");
  const storage = makeResumeStorage("local"), outside = join(directory, "outside.txt");
  await writeFile(outside, "private");
  await assert.rejects(storage.read(outside));
  await storage.delete(outside);
  assert.equal(await readFile(outside, "utf8"), "private");
  await symlink(outside, join(process.env.UPLOAD_DIR, "escape.pdf"));
  await assert.rejects(storage.read(join(process.env.UPLOAD_DIR, "escape.pdf")), /Invalid local storage reference/);
});

test("R2 uploads, reads and deletes private PDF objects using the configured prefix", async () => {
  Object.assign(process.env, { R2_ACCOUNT_ID: "account", R2_ACCESS_KEY_ID: "key", R2_SECRET_ACCESS_KEY: "secret",
    R2_BUCKET_NAME: "resumes", R2_OBJECT_PREFIX: "private/resumes", RESUME_STORAGE_BACKEND: "r2" });
  const objects = new Map<string, Uint8Array>();
  mock.method(S3Client.prototype, "send", async (command: { constructor: { name: string }; input: Record<string, unknown> }) => {
    assert.equal(command.input.Bucket, "resumes");
    const key = String(command.input.Key);
    if (command.constructor.name === "PutObjectCommand") {
      assert.equal(command.input.ContentType, "application/pdf");
      objects.set(key, command.input.Body as Uint8Array); return {};
    }
    if (command.constructor.name === "DeleteObjectCommand") { objects.delete(key); return {}; }
    if (!objects.has(key)) throw Object.assign(new Error("missing"), { name: "NoSuchKey" });
    return { Body: { transformToByteArray: async () => objects.get(key) } };
  });
  const storage = makeResumeStorage();
  const reference = await storage.save(Buffer.from("%PDF-data"), "resume.pdf");
  assert.equal(reference, "private/resumes/resume.pdf");
  assert.equal((await storage.read(reference)).toString(), "%PDF-data");
  await storage.delete(reference);
  await assert.rejects(storage.read(reference), { code: "ENOENT" });
  for (const key of ["", "../private", "/absolute", "a/../secret", "a\\..\\secret"]) assert.throws(() => validateR2Key(key));
});

test("R2 configuration requires every credential", () => {
  for (const name of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"]) delete process.env[name];
  assert.throws(() => makeResumeStorage("r2"), /Missing required R2 settings/);
});
