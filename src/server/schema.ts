import type { DatabaseSync } from 'node:sqlite';
import { jobColumns, parseJson } from './schema-columns';

const tables = `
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
`;

function addMissingColumns(db: DatabaseSync, table: string, columns: Record<string, string>) {
  const existing = new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map((row) => row.name));
  for (const [name, ddl] of Object.entries(columns)) {
    if (!existing.has(name)) db.exec(`ALTER TABLE "${table}" ADD COLUMN "${name}" ${ddl}`);
  }
}

function migrateJobs(db: DatabaseSync) {
  const rows = db.prepare('SELECT * FROM job_description').all();
  const allowedEmployment = new Set(['full_time', 'part_time', 'contract', 'internship']);
  const statement = db.prepare(`UPDATE job_description SET employment_type = ?, skill_requirements = ?,
    application_status = COALESCE(NULLIF(application_status, ''), 'saved'),
    priority = COALESCE(NULLIF(priority, ''), 'medium'), is_favorite = COALESCE(is_favorite, 0)
    WHERE id = ?`);
  for (const row of rows) {
    const employment = parseJson<unknown>(row.employment_type, row.employment_type || []);
    const values = Array.isArray(employment) ? employment : [employment];
    let skills = parseJson<unknown[]>(row.skill_requirements, []);
    if (!Array.isArray(skills) || !skills.length) {
      skills = [
        ...parseJson<string[]>(row.required_skills, []).map((name) => ({ name, importance: 'required' })),
        ...parseJson<string[]>(row.bonus_skills, []).map((name) => ({ name, importance: 'preferred' })),
      ];
    }
    statement.run(JSON.stringify(values.filter((value) => allowedEmployment.has(String(value)))),
      JSON.stringify(skills), row.id);
  }
}

export function initializeSchema(db: DatabaseSync) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec(tables);
    addMissingColumns(db, 'candidate', { storage_backend: "TEXT NOT NULL DEFAULT 'local'" });
    addMissingColumns(db, 'job_description', jobColumns);
    migrateJobs(db);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
