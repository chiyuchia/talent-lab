import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { initializeSchema } from './schema';

const globalDatabase = globalThis as typeof globalThis & { talentLabDbs?: Map<string, DatabaseSync> };
const databases = globalDatabase.talentLabDbs ??= new Map();
const timestampTables = new Set(['candidate', 'job_description', 'score_result', 'application_event']);
let transactionId = 0;

export function getDb(): DatabaseSync {
  const configured = process.env.DATABASE_PATH || 'data/talent-lab.sqlite3';
  const path = configured === ':memory:' ? configured : resolve(/* turbopackIgnore: true */ configured);
  const existing = databases.get(path);
  if (existing) return existing;
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const database = new DatabaseSync(path);
  try {
    database.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    initializeSchema(database);
    databases.set(path, database);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

export function closeDb() {
  for (const database of databases.values()) database.close();
  databases.clear();
}

export function all<T = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): T[] {
  return getDb().prepare(sql).all(...params) as T[];
}

export function get<T = Record<string, unknown>>(sql: string, ...params: SQLInputValue[]): T | undefined {
  return getDb().prepare(sql).get(...params) as T | undefined;
}

export function run(sql: string, ...params: SQLInputValue[]) {
  return getDb().prepare(sql).run(...params);
}

function identifier(value: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) throw new Error('Invalid SQL identifier');
  return `"${value}"`;
}

function sqlValue(value: unknown): SQLInputValue {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'boolean') return Number(value);
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') return value;
  throw new Error('Unsupported database value');
}

export function insert(table: string, values: Record<string, unknown>): number {
  const data = { ...values };
  if (timestampTables.has(table)) {
    data.created_at ??= new Date().toISOString();
    if (table !== 'application_event') data.updated_at ??= data.created_at;
  }
  const fields = Object.keys(data);
  const result = run(`INSERT INTO ${identifier(table)} (${fields.map(identifier).join(',')})
    VALUES (${fields.map(() => '?').join(',')})`, ...Object.values(data).map(sqlValue));
  return Number(result.lastInsertRowid);
}

export function update(table: string, id: number, values: Record<string, unknown>): void {
  const data = { ...values };
  if (timestampTables.has(table) && table !== 'application_event') data.updated_at ??= new Date().toISOString();
  const fields = Object.keys(data);
  if (!fields.length) return;
  run(`UPDATE ${identifier(table)} SET ${fields.map((field) => `${identifier(field)} = ?`).join(',')}
    WHERE id = ?`, ...Object.values(data).map(sqlValue), id);
}

export function transaction<T>(fn: () => T): T {
  const db = getDb();
  const savepoint = `transaction_${++transactionId}`;
  db.exec(`SAVEPOINT ${savepoint}`);
  try {
    const result = fn();
    if (result instanceof Promise) throw new Error('Database transactions must be synchronous');
    db.exec(`RELEASE SAVEPOINT ${savepoint}`);
    return result;
  } catch (error) {
    db.exec(`ROLLBACK TO SAVEPOINT ${savepoint}; RELEASE SAVEPOINT ${savepoint}`);
    throw error;
  }
}
