import { mkdir, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { R2ResumeStorage } from "./storage-r2";

export interface ResumeStorage {
  backend: "local" | "r2";
  save(data: Uint8Array, name: string): Promise<string>;
  read(reference: string): Promise<Buffer>;
  delete(reference: string): Promise<void>;
}

export function uploadDirectory(): string {
  return path.resolve(/* turbopackIgnore: true */ process.env.UPLOAD_DIR || "data/uploads");
}

function isWithin(root: string, value: string): boolean {
  const relative = path.relative(root, value);
  return relative !== "" && !relative.startsWith(`..${path.sep}`) && relative !== ".."
    && !path.isAbsolute(relative);
}

function roots(): string[] {
  return [...new Set([uploadDirectory(), path.resolve("backend/instance/uploads"),
    path.resolve("instance/uploads")])];
}

async function localReference(reference: string): Promise<string> {
  const candidates = path.isAbsolute(reference) ? [reference]
    : [path.resolve(/* turbopackIgnore: true */ reference), path.resolve(/* turbopackIgnore: true */ "backend", reference)];
  // Old containers stored absolute /app/instance/uploads references in SQLite.
  if (/(?:^|\/)instance\/uploads\//.test(reference.replaceAll("\\", "/"))) {
    candidates.push(...roots().map(root => path.join(/* turbopackIgnore: true */ root, path.basename(reference))));
  }
  for (const candidate of candidates) {
    if (!roots().some(root => isWithin(root, candidate))) continue;
    try {
      const resolved = await realpath(/* turbopackIgnore: true */ candidate);
      const allowed = await Promise.all(roots().map(root => realpath(/* turbopackIgnore: true */ root).catch(() => root)));
      if (!allowed.some(root => isWithin(root, resolved))) throw new Error("Invalid local storage reference");
      return resolved;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  throw Object.assign(new Error("Resume PDF not found"), { code: "ENOENT" });
}

export class LocalResumeStorage implements ResumeStorage {
  readonly backend = "local";
  async save(data: Uint8Array, name: string): Promise<string> {
    if (!name || name !== path.basename(name) || name === "." || name === "..") {
      throw new Error("Invalid storage filename");
    }
    const directory = uploadDirectory();
    await mkdir(/* turbopackIgnore: true */ directory, { recursive: true });
    const reference = path.join(/* turbopackIgnore: true */ directory, name);
    await writeFile(/* turbopackIgnore: true */ reference, data, { flag: "wx", mode: 0o600 });
    return reference;
  }
  async read(reference: string): Promise<Buffer> {
    return readFile(/* turbopackIgnore: true */ await localReference(reference));
  }
  async delete(reference: string): Promise<void> {
    try { await unlink(/* turbopackIgnore: true */ await localReference(reference)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  }
}

export function makeResumeStorage(backend = process.env.RESUME_STORAGE_BACKEND || "local"): ResumeStorage {
  if (backend === "local") return new LocalResumeStorage();
  if (backend === "r2") return new R2ResumeStorage();
  throw new Error(`Unsupported resume storage backend: ${backend}`);
}
