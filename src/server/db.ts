import { executeBatch } from './db-client';
import { insertStatement, statement, updateStatement, type SqlStatement, type SqlValue } from './db-statements';

export { insertStatement, statement, updateStatement } from './db-statements';
export type { SqlStatement, SqlValue } from './db-statements';
export type { QueryResult } from './db-client';
export { D1RejectedError } from './db-client';

// A batch is one D1 transaction. Never split it or retry writes automatically:
// after a network timeout the commit outcome may be unknown.
export async function batch(statements: SqlStatement[]) {
  if (!statements.length) return [];
  return executeBatch(statements);
}

export async function all<T = Record<string, unknown>>(sql: string, ...params: SqlValue[]): Promise<T[]> {
  const [result] = await batch([statement(sql, ...params)]);
  return result.results as T[];
}

export async function get<T = Record<string, unknown>>(sql: string, ...params: SqlValue[]): Promise<T | undefined> {
  return (await all<T>(sql, ...params))[0];
}

export async function run(sql: string, ...params: SqlValue[]) {
  const [result] = await batch([statement(sql, ...params)]);
  return { lastInsertRowid: result.meta.last_row_id, changes: result.meta.changes };
}

export async function insert(table: string, values: Record<string, unknown>): Promise<number> {
  const [result] = await batch([insertStatement(table, values)]);
  return result.meta.last_row_id;
}

export async function update(table: string, id: number, values: Record<string, unknown>): Promise<void> {
  if (Object.keys(values).length) await batch([updateStatement(table, id, values)]);
}
