import { jobColumns } from './schema-columns';

export const schemaStatements = `
CREATE TABLE IF NOT EXISTS candidate (
  id INTEGER PRIMARY KEY, upload_batch_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', original_filename TEXT NOT NULL,
  pdf_path TEXT NOT NULL, storage_backend TEXT NOT NULL DEFAULT 'local', raw_text TEXT,
  parse_status TEXT NOT NULL DEFAULT 'uploaded', error_message TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS resume_profile (
  id INTEGER PRIMARY KEY, candidate_id INTEGER NOT NULL UNIQUE REFERENCES candidate(id),
  name TEXT, phone TEXT, email TEXT, city TEXT,
  education JSON NOT NULL DEFAULT '[]', work_experience JSON NOT NULL DEFAULT '[]',
  skills JSON NOT NULL DEFAULT '[]', projects JSON NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS job_description (
  id INTEGER PRIMARY KEY,
  ${Object.entries(jobColumns).map(([name, ddl]) => `"${name}" ${ddl}`).join(',\n  ')}
);
CREATE TABLE IF NOT EXISTS application_event (
  id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES job_description(id),
  event_type TEXT NOT NULL, occurred_at TEXT NOT NULL, status TEXT,
  title TEXT NOT NULL, notes TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS score_result (
  id INTEGER PRIMARY KEY, candidate_id INTEGER NOT NULL REFERENCES candidate(id),
  job_id INTEGER NOT NULL REFERENCES job_description(id), total_score INTEGER NOT NULL,
  skill_score INTEGER NOT NULL, experience_score INTEGER NOT NULL, education_score INTEGER NOT NULL,
  ai_comment TEXT NOT NULL, details JSON NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  CONSTRAINT uq_score_candidate_job UNIQUE(candidate_id, job_id)
);
CREATE INDEX IF NOT EXISTS ix_candidate_upload_batch_id ON candidate(upload_batch_id);
CREATE INDEX IF NOT EXISTS ix_application_event_job_id ON application_event(job_id);
`.split(';').map(sql => sql.trim()).filter(Boolean);
