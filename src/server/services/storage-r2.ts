import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { ResumeStorage } from "./storage";

export function validateR2Key(value: string): string {
  if (!value || value.startsWith("/") || value.includes("\\") || value.split("/").includes("..")) {
    throw new Error("Invalid R2 object key");
  }
  return value;
}

export class R2ResumeStorage implements ResumeStorage {
  readonly backend = "r2";
  private readonly bucket: string;
  private readonly client: S3Client;
  constructor() {
    const required = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"];
    const missing = required.filter(name => !process.env[name]);
    if (missing.length) throw new Error(`Missing required R2 settings: ${missing.join(", ")}`);
    this.bucket = process.env.R2_BUCKET_NAME!;
    this.client = new S3Client({
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`, region: "auto",
      credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! },
    });
  }
  async save(data: Uint8Array, name: string): Promise<string> {
    const prefix = (process.env.R2_OBJECT_PREFIX ?? "resumes").replace(/^\/+|\/+$/g, "");
    const key = validateR2Key([prefix, validateR2Key(name)].filter(Boolean).join("/"));
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: data, ContentType: "application/pdf" }));
    return key;
  }
  async read(reference: string): Promise<Buffer> {
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: validateR2Key(reference) }));
      if (!result.Body) throw new Error("Missing R2 response body");
      return Buffer.from(await result.Body.transformToByteArray());
    } catch (error) {
      const exception = error as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (exception.$metadata?.httpStatusCode === 404 || ["NoSuchKey", "NotFound"].includes(exception.name || "")) {
        throw Object.assign(new Error("Resume PDF not found"), { code: "ENOENT" });
      }
      throw error;
    }
  }
  async delete(reference: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: validateR2Key(reference) }));
  }
}
