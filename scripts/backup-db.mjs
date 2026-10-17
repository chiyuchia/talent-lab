import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const path = resolve(process.env.DATABASE_PATH || 'data/talent-lab.sqlite3');
if (existsSync(path)) {
  const directory = join(dirname(path), 'backups');
  mkdirSync(directory, { recursive: true });
  const destination = join(directory, `talent-lab-${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite3`);
  const database = new DatabaseSync(path, { readOnly: true });
  try { await backup(database, destination); } finally { database.close(); }
  console.log(`Database backup created: ${destination}`);
} else console.log('No database to back up.');
