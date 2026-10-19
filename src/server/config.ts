import { databaseConfig } from './db-client';

export function validateConfig() {
  databaseConfig();
  if (process.env.NODE_ENV === "production") {
    for (const key of ["APP_ACCESS_KEY", "SESSION_SECRET"]) {
      const value = process.env[key];
      if (!value || ["dev-secret-change-me", "change-me"].includes(value)) {
        throw new Error(`Missing secure production setting: ${key}`);
      }
    }
    if (process.env.SESSION_SECRET!.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters");
  }
  const mode = process.env.AI_MODE || "mock";
  if (!["mock", "real"].includes(mode)) throw new Error("AI_MODE must be mock or real");
  const storage = process.env.RESUME_STORAGE_BACKEND || "local";
  if (!["local", "r2"].includes(storage)) throw new Error("RESUME_STORAGE_BACKEND must be local or r2");
  if (storage === "r2") {
    for (const key of ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET_NAME"]) {
      if (!process.env[key]) throw new Error(`Missing required R2 setting: ${key}`);
    }
  }
}
