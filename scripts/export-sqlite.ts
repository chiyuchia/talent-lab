import { exportSqlite } from './lib/export-sqlite';

const args = process.argv.slice(2);
const source = args.find(arg => arg.startsWith('--source='))?.slice('--source='.length);
const output = args.find(arg => arg.startsWith('--output='))?.slice('--output='.length);
if (!source || !output) throw new Error('Usage: npm run db:export:sqlite -- --source=/path/legacy.sqlite3 --output=/path/export.sql');
exportSqlite(source, output);
console.log('SQLite snapshot exported. Import into an empty D1 database, then run the D1 migrations.');
