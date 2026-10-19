import { all, batch, get, run, statement, type SqlStatement } from './db';
import { jobColumns, parseJson } from './schema-columns';
import { schemaStatements } from './schema-tables';

async function addMissingColumns(table: string, columns: Record<string, string>) {
  const existing = new Set((await all(`PRAGMA table_info("${table}")`)).map(row => row.name));
  const additions = Object.entries(columns).filter(([name]) => !existing.has(name))
    .map(([name, ddl]) => statement(`ALTER TABLE "${table}" ADD COLUMN "${name}" ${ddl}`));
  for (let offset = 0; offset < additions.length; offset += 40) await batch(additions.slice(offset, offset + 40));
}

function normalizeJob(row: Record<string, unknown>): SqlStatement {
  const allowed = new Set(['full_time', 'part_time', 'contract', 'internship']);
  const employment = parseJson<unknown>(row.employment_type, row.employment_type || []);
  const values = Array.isArray(employment) ? employment : [employment];
  let skills = parseJson<unknown[]>(row.skill_requirements, []);
  if (!Array.isArray(skills) || !skills.length) {
    skills = [
      ...parseJson<string[]>(row.required_skills, []).map(name => ({ name, importance: 'required' })),
      ...parseJson<string[]>(row.bonus_skills, []).map(name => ({ name, importance: 'preferred' })),
    ];
  }
  return statement(`UPDATE job_description SET employment_type = ?, skill_requirements = ?,
    application_status = COALESCE(NULLIF(application_status, ''), 'saved'),
    priority = COALESCE(NULLIF(priority, ''), 'medium'), is_favorite = COALESCE(is_favorite, 0)
    WHERE id = ?`, JSON.stringify(values.filter(value => allowed.has(String(value)))), JSON.stringify(skills), Number(row.id));
}

// Explicit deployment step, never called on a request. Phases are idempotent so
// an interrupted legacy migration can be rerun without rewriting IDs or files.
export async function initializeSchema() {
  await run('CREATE TABLE IF NOT EXISTS talent_lab_migrations (id INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  if (await get('SELECT id FROM talent_lab_migrations WHERE id = 1')) return;
  await batch(schemaStatements.map(sql => statement(sql)));
  await addMissingColumns('candidate', { storage_backend: "TEXT NOT NULL DEFAULT 'local'" });
  await addMissingColumns('job_description', jobColumns);
  let cursor: number | null = null;
  while (true) {
    const rows: Record<string, unknown>[] = await all(`SELECT * FROM job_description
      ${cursor === null ? '' : 'WHERE id > ?'} ORDER BY id LIMIT 40`, ...(cursor === null ? [] : [cursor]));
    if (!rows.length) break;
    await batch(rows.map(normalizeJob));
    cursor = Number(rows.at(-1)!.id);
  }
  await batch([
    statement('CREATE INDEX IF NOT EXISTS ix_score_result_candidate ON score_result(candidate_id)'),
    statement('CREATE INDEX IF NOT EXISTS ix_job_submitted_resume ON job_description(submitted_resume_id)'),
    statement('INSERT OR IGNORE INTO talent_lab_migrations (id, applied_at) VALUES (1, ?)', new Date().toISOString()),
  ]);
}
