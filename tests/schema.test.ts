import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { closeDb, get, getDb, insert, transaction, update } from '../src/server/db';
import { initializeSchema } from '../src/server/schema';

const temporaryDirectories: string[] = [];
afterEach(() => {
  closeDb();
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function databasePath() {
  const directory = mkdtempSync(join(tmpdir(), 'talent-lab-schema-'));
  temporaryDirectories.push(directory);
  const path = join(directory, 'legacy.sqlite3');
  process.env.DATABASE_PATH = path;
  return path;
}

test('migrates legacy Flask job data without changing IDs, scores, or resume files', () => {
  const database = new DatabaseSync(databasePath());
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

  const migrated = get<Record<string, unknown>>('SELECT * FROM job_description WHERE id = 9')!;
  assert.equal(migrated.id, 9);
  assert.equal(migrated.title, 'Legacy Engineer');
  assert.equal(migrated.application_status, 'saved');
  assert.equal(migrated.priority, 'medium');
  assert.equal(migrated.is_favorite, 0);
  assert.deepEqual(JSON.parse(String(migrated.employment_type)), ['full_time']);
  assert.deepEqual(JSON.parse(String(migrated.skill_requirements)), [
    { name: 'React', importance: 'required' }, { name: 'Docker', importance: 'preferred' },
  ]);
  assert.equal(get('SELECT * FROM candidate WHERE id = 4')?.storage_backend, 'local');
  assert.equal(get('SELECT * FROM candidate WHERE id = 4')?.pdf_path, '/uploads/resume.pdf');
  const scoreId = insert('score_result', { candidate_id: 4, job_id: 9, total_score: 80, skill_score: 80,
    experience_score: 80, education_score: 80, ai_comment: 'legacy', details: {} });
  initializeSchema(getDb());
  assert.deepEqual(get('SELECT * FROM job_description WHERE id = 9'), migrated);
  assert.equal(get('SELECT * FROM score_result WHERE id = ?', scoreId)?.job_id, 9);
});

test('database writes serialize structured values and roll back an entire failed transaction', () => {
  databasePath();
  const candidateId = insert('candidate', { upload_batch_id: 'batch', original_filename: 'resume.pdf', pdf_path: 'resume.pdf' });
  const profileId = insert('resume_profile', { candidate_id: candidateId, skills: ['TypeScript'] });
  assert.equal(get('SELECT * FROM candidate WHERE id = ?', candidateId)?.parse_status, 'uploaded');
  assert.deepEqual(JSON.parse(String(get('SELECT * FROM resume_profile WHERE id = ?', profileId)?.skills)), ['TypeScript']);
  assert.throws(() => transaction(() => {
    update('candidate', candidateId, { status: 'hired' });
    insert('job_description', { title: 'Rolled back', description: '', is_favorite: true });
    throw new Error('Abort');
  }), /Abort/);
  assert.equal(get('SELECT * FROM candidate WHERE id = ?', candidateId)?.status, 'pending');
  assert.equal(get('SELECT COUNT(*) AS count FROM job_description')?.count, 0);
});

test('fresh schema enforces submitted resume references and unique candidate/job scores', () => {
  databasePath();
  assert.throws(() => insert('job_description', { title: 'Invalid', submitted_resume_id: 404 }), /FOREIGN KEY/);
  const candidateId = insert('candidate', { upload_batch_id: 'batch', original_filename: 'a.pdf', pdf_path: 'a.pdf' });
  const jobId = insert('job_description', { title: 'Role', submitted_resume_id: candidateId });
  const score = { candidate_id: candidateId, job_id: jobId, total_score: 80, skill_score: 80,
    experience_score: 80, education_score: 80, ai_comment: 'ok' };
  insert('score_result', score);
  assert.throws(() => insert('score_result', score), /UNIQUE/);
  assert.throws(() => getDb().prepare('DELETE FROM candidate WHERE id = ?').run(candidateId), /FOREIGN KEY/);
});
