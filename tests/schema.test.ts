import assert from 'node:assert/strict';
import { after, beforeEach, test } from 'node:test';
import { existsSync, mkdtempSync, readdirSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { batch, get, insert, run, statement, updateStatement, insertStatement } from '../src/server/db';
import { createTestDatabase } from './helpers/d1';
import { exportSqlite } from '../scripts/lib/export-sqlite';
import { initializeSchema } from '../src/server/schema';

const directory = mkdtempSync(join(tmpdir(), 'talent-lab-schema-'));
const fixture = await createTestDatabase(directory);
beforeEach(async () => { await fixture.reset(); });
after(async () => { await fixture.dispose(); rmSync(directory, { recursive: true, force: true }); });

test('migrates legacy Flask job data without changing IDs, scores, or resume files', async () => {
  for (const table of ['score_result', 'application_event', 'job_description', 'resume_profile', 'candidate', 'talent_lab_migrations']) {
    await fixture.db.prepare(`DROP TABLE ${table}`).run();
  }
  const source = join(directory, 'legacy.sqlite3');
  const output = join(directory, 'export.sql');
  const database = new DatabaseSync(source);
  database.exec(`CREATE TABLE job_description (
    id INTEGER PRIMARY KEY, title TEXT NOT NULL, description TEXT NOT NULL,
    required_skills JSON NOT NULL, bonus_skills JSON NOT NULL, employment_type VARCHAR(32),
    created_at DATETIME NOT NULL, updated_at DATETIME NOT NULL
  );
  INSERT INTO job_description VALUES
    (9, 'Legacy Engineer', 'Legacy JD', '["React"]', '["Docker"]', 'full_time', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
  CREATE TABLE candidate (
    id INTEGER PRIMARY KEY, upload_batch_id TEXT NOT NULL, status TEXT NOT NULL,
    original_filename TEXT NOT NULL, pdf_path TEXT NOT NULL, raw_text TEXT,
    parse_status TEXT NOT NULL, error_message TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  INSERT INTO candidate VALUES (4, 'batch', 'pending', 'resume.pdf', '/uploads/resume.pdf', NULL,
    'uploaded', NULL, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);`);
  database.close();
  exportSqlite(source, output);
  for (const sql of readFileSync(output, 'utf8').split(';').filter(sql => sql.trim())) {
    await fixture.db.prepare(sql).run();
  }
  await initializeSchema();

  const migrated = (await get<Record<string, unknown>>('SELECT * FROM job_description WHERE id = 9'))!;
  assert.equal(migrated.id, 9);
  assert.equal(migrated.title, 'Legacy Engineer');
  assert.equal(migrated.application_status, 'saved');
  assert.equal(migrated.priority, 'medium');
  assert.equal(migrated.is_favorite, 0);
  assert.deepEqual(JSON.parse(String(migrated.employment_type)), ['full_time']);
  assert.deepEqual(JSON.parse(String(migrated.skill_requirements)), [
    { name: 'React', importance: 'required' }, { name: 'Docker', importance: 'preferred' },
  ]);
  assert.equal((await get('SELECT * FROM candidate WHERE id = 4'))?.storage_backend, 'local');
  assert.equal((await get('SELECT * FROM candidate WHERE id = 4'))?.pdf_path, '/uploads/resume.pdf');
  const scoreId = await insert('score_result', { candidate_id: 4, job_id: 9, total_score: 80, skill_score: 80,
    experience_score: 80, education_score: 80, ai_comment: 'legacy', details: {} });
  await initializeSchema();
  assert.deepEqual(await get('SELECT * FROM job_description WHERE id = 9'), migrated);
  assert.equal((await get('SELECT * FROM score_result WHERE id = ?', scoreId))?.job_id, 9);
});

test('database writes serialize structured values and roll back a failed D1 batch', async () => {
  const candidateId = await insert('candidate', { upload_batch_id: 'batch', original_filename: 'resume.pdf', pdf_path: 'resume.pdf' });
  const profileId = await insert('resume_profile', { candidate_id: candidateId, skills: ['TypeScript'] });
  assert.equal((await get('SELECT * FROM candidate WHERE id = ?', candidateId))?.parse_status, 'uploaded');
  assert.deepEqual(JSON.parse(String((await get('SELECT * FROM resume_profile WHERE id = ?', profileId))?.skills)), ['TypeScript']);
  await assert.rejects(batch([
    updateStatement('candidate', candidateId, { status: 'hired' }),
    insertStatement('job_description', { title: 'Rolled back', description: '', is_favorite: true }),
    statement('INSERT INTO resume_profile (candidate_id) VALUES (?)', candidateId),
  ]));
  assert.equal((await get('SELECT * FROM candidate WHERE id = ?', candidateId))?.status, 'pending');
  assert.equal((await get('SELECT COUNT(*) AS count FROM job_description'))?.count, 0);
});

test('fresh schema enforces submitted resume references and unique candidate/job scores', async () => {
  await assert.rejects(insert('job_description', { title: 'Invalid', submitted_resume_id: 404 }));
  const candidateId = await insert('candidate', { upload_batch_id: 'batch', original_filename: 'a.pdf', pdf_path: 'a.pdf' });
  const jobId = await insert('job_description', { title: 'Role', submitted_resume_id: candidateId });
  const score = { candidate_id: candidateId, job_id: jobId, total_score: 80, skill_score: 80,
    experience_score: 80, education_score: 80, ai_comment: 'ok' };
  await insert('score_result', score);
  await assert.rejects(insert('score_result', score));
  await assert.rejects(run('DELETE FROM candidate WHERE id = ?', candidateId));
});

test('rerunning migrations preserves edits and skips already applied normalization', async () => {
  const id = await insert('job_description', { title: 'New role', employment_type: ['contract'], skill_requirements: [{ name: 'SQL', importance: 'required' }] });
  const before = await get('SELECT * FROM job_description WHERE id = ?', id);
  await initializeSchema();
  assert.deepEqual(await get('SELECT * FROM job_description WHERE id = ?', id), before);
});

test('SQLite export chunks large Unicode text while inserting complete checked values into D1', async () => {
  for (const table of ['score_result', 'application_event', 'job_description', 'resume_profile', 'candidate', 'talent_lab_migrations']) {
    await fixture.db.prepare(`DROP TABLE ${table}`).run();
  }
  const source = join(directory, 'large-source.sqlite3');
  const output = join(directory, 'large-export.sql');
  const database = new DatabaseSync(source);
  database.exec(`CREATE TABLE candidate (id INTEGER PRIMARY KEY, raw_text TEXT NOT NULL,
    original_filename TEXT NOT NULL, metadata TEXT NOT NULL CHECK(json_valid(metadata)));`);
  const text = `Resume 'quote';\n${'中文🙂é'.repeat(16000)}\u0000end`;
  const metadata = JSON.stringify({ summary: '项目🌏'.repeat(15000) });
  database.prepare('INSERT INTO candidate VALUES (?, ?, ?, ?)').run(42, text, 'résumé.pdf', metadata);
  database.prepare('INSERT INTO candidate VALUES (?, ?, ?, ?)').run(43, 'Second row', 'second.pdf', '{}');
  database.close();
  const sourceBefore = readFileSync(source);
  exportSqlite(source, output);
  const sql = readFileSync(output, 'utf8');
  for (const statement of sql.split(';').filter(value => value.trim())) {
    assert.ok(Buffer.byteLength(statement) + 1 <= 100_000);
    await fixture.db.prepare(statement).run();
  }
  const imported = await get('SELECT * FROM candidate WHERE id = 42');
  assert.ok(imported?.raw_text === text, JSON.stringify({ expectedLength: text.length, actualLength: String(imported?.raw_text).length, expectedTail: text.slice(-20), actualTail: String(imported?.raw_text).slice(-20) }));
  assert.equal(imported?.metadata, metadata);
  assert.equal(imported?.original_filename, 'résumé.pdf');
  assert.equal((await get('SELECT raw_text FROM candidate WHERE id = 43'))?.raw_text, 'Second row');
  assert.equal(await get("SELECT name FROM sqlite_master WHERE name = 'talent_lab_import_chunks'"), undefined);
  assert.deepEqual(readFileSync(source), sourceBefore);
  assert.throws(() => exportSqlite(source, output), /EEXIST/);
  assert.equal(readFileSync(output, 'utf8'), sql);
});

test('SQLite export rejects oversized D1 rows without publishing a partial output', () => {
  const source = join(directory, 'oversized-source.sqlite3');
  const output = join(directory, 'oversized-export.sql');
  const database = new DatabaseSync(source);
  database.exec('CREATE TABLE candidate (id INTEGER PRIMARY KEY, raw_text TEXT)');
  database.prepare('INSERT INTO candidate VALUES (?, ?)').run(1, 'A valid first row');
  database.prepare('INSERT INTO candidate VALUES (?, ?)').run(2, 'x'.repeat(2_000_001));
  database.close();
  const sourceBefore = readFileSync(source);
  assert.throws(() => exportSqlite(source, output), /candidate id 2: row exceeds D1's 2 MB limit/);
  assert.equal(existsSync(output), false);
  assert.equal(readdirSync(directory).some(name => name.startsWith('.oversized-export.sql.')), false);
  assert.deepEqual(readFileSync(source), sourceBefore);
});
