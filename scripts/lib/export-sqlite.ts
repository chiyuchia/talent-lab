import { closeSync, linkSync, openSync, rmSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { basename, dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tables = ['candidate', 'resume_profile', 'job_description', 'application_event', 'score_result'];
const chunksTable = 'talent_lab_import_chunks';
const maxStatementBytes = 100_000;
const maxRowBytes = 2_000_000;
const chunkBytes = 32_000;
type WriteSql = (sql: string) => void;

function literal(value: unknown): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'bigint') return String(value);
  if (typeof value === 'string') return `CAST(X'${Buffer.from(value, 'utf8').toString('hex')}' AS TEXT)`;
  if (value instanceof Uint8Array) return `X'${Buffer.from(value).toString('hex')}'`;
  throw new Error('Unsupported SQLite value in export');
}
function identifier(value: string) { return `"${value.replaceAll('"', '""')}"`; }
function valueBytes(value: unknown): number {
  if (typeof value === 'string') return Buffer.byteLength(value, 'utf8');
  if (value instanceof Uint8Array) return value.byteLength;
  return value === null ? 0 : 8;
}

function writeTextChunks(field: number, value: string, write: WriteSql) {
  const bytes = Buffer.from(value, 'utf8');
  let sequence = 0;
  for (let start = 0; start < bytes.length;) {
    let end = Math.min(start + chunkBytes, bytes.length);
    // A UTF-8 continuation byte belongs to the preceding codepoint.
    while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
    write(`INSERT INTO "${chunksTable}" VALUES (${field}, ${sequence++}, CAST(X'${bytes.subarray(start, end).toString('hex')}' AS TEXT));`);
    start = end;
  }
}

function writeRow(table: string, row: Record<string, unknown>, write: WriteSql) {
  const values = Object.values(row);
  if (values.reduce<number>((size, value) => size + valueBytes(value), 0) > maxRowBytes) {
    throw new Error(`Cannot export ${table} id ${String(row.id)}: row exceeds D1's 2 MB limit`);
  }
  const literals = values.map(literal);
  const insert = () => `INSERT INTO ${identifier(table)} (${Object.keys(row).map(identifier).join(',')}) VALUES (${literals.join(',')});`;
  if (Buffer.byteLength(insert()) + 1 <= maxStatementBytes) { write(insert()); return; }
  // Assemble complete TEXT values before INSERT so JSON checks, NOT NULL and foreign keys still apply.
  const textFields = values.map((value, index) => ({ value, index }))
    .filter((entry): entry is { value: string; index: number } => typeof entry.value === 'string')
    .sort((left, right) => valueBytes(right.value) - valueBytes(left.value));
  const staged: { value: string; index: number }[] = [];
  for (const entry of textFields) {
    literals[entry.index] = `(SELECT group_concat(value, '') FROM (SELECT value FROM "${chunksTable}" WHERE field = ${entry.index} ORDER BY seq))`;
    staged.push(entry);
    if (Buffer.byteLength(insert()) + 1 <= maxStatementBytes) break;
  }
  if (Buffer.byteLength(insert()) + 1 > maxStatementBytes) {
    throw new Error(`Cannot export ${table} id ${String(row.id)}: non-text data exceeds D1's SQL statement limit`);
  }
  for (const entry of staged) writeTextChunks(entry.index, entry.value, write);
  write(insert());
  write(`DELETE FROM "${chunksTable}";`);
}

function* readRows(database: DatabaseSync, table: string) {
  const fields = database.prepare(`PRAGMA table_info(${identifier(table)})`).all().map(row => String(row.name));
  const typePrefix = `__export_${randomUUID().replaceAll('-', '')}_`;
  // node:sqlite's TEXT reader truncates embedded NUL; reading bytes preserves the full value.
  const projections = fields.flatMap((field, index) => [
    `CASE WHEN typeof(${identifier(field)}) = 'text' THEN CAST(${identifier(field)} AS BLOB) ELSE ${identifier(field)} END AS ${identifier(field)}`,
    `typeof(${identifier(field)}) AS ${identifier(`${typePrefix}${index}`)}`,
  ]);
  const rows = database.prepare(`SELECT ${projections.join(',')} FROM ${identifier(table)} ORDER BY id`);
  rows.setReadBigInts(true);
  for (const row of rows.iterate()) {
    yield Object.fromEntries(fields.map((field, index) => [field, row[`${typePrefix}${index}`] === 'text'
      ? Buffer.from(row[field] as Uint8Array).toString('utf8') : row[field]]));
  }
}

// Read a consistent snapshot and publish the completed export without overwriting any existing file.
export function exportSqlite(source: string, output: string) {
  const destination = resolve(output);
  if (resolve(source) === destination) throw new Error('Source and output must be different paths');
  const database = new DatabaseSync(resolve(source), { readOnly: true });
  const temporary = join(dirname(destination), `.${basename(destination)}.${randomUUID()}.tmp`);
  let descriptor: number | undefined;
  try {
    database.exec('BEGIN');
    if (database.prepare('PRAGMA foreign_key_check').all().length) throw new Error('Source database has broken foreign keys');
    descriptor = openSync(temporary, 'wx', 0o600);
    const write: WriteSql = sql => {
      if (Buffer.byteLength(sql) + 1 > maxStatementBytes) throw new Error('Export contains SQL exceeding D1\'s 100 KB statement limit');
      writeSync(descriptor!, `${sql}\n`);
    };
    write('-- Import only into a new, empty D1 database. Contains private application data.');
    write('PRAGMA defer_foreign_keys = ON;');
    write(`CREATE TABLE "${chunksTable}" (field INTEGER NOT NULL, seq INTEGER NOT NULL, value TEXT NOT NULL, PRIMARY KEY (field, seq));`);
    for (const table of tables) {
      const definition = database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
      if (!definition) continue;
      // CREATE without IF NOT EXISTS refuses tables already present at the destination.
      write(`${String(definition.sql).replace(/CREATE TABLE IF NOT EXISTS/i, 'CREATE TABLE')};`);
      for (const row of readRows(database, table)) writeRow(table, row, write);
      for (const index of database.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = ? AND sql IS NOT NULL").all(table)) {
        write(`${String(index.sql)};`);
      }
    }
    write(`DROP TABLE "${chunksTable}";`);
    write('PRAGMA defer_foreign_keys = OFF;');
    closeSync(descriptor);
    descriptor = undefined;
    linkSync(temporary, destination);
  } finally {
    try { if (descriptor !== undefined) closeSync(descriptor); }
    finally { database.close(); rmSync(temporary, { force: true }); }
  }
}
