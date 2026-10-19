export type SqlValue = string | number | null;
export type SqlStatement = { sql: string; params: SqlValue[] };
const timestampTables = new Set(['candidate', 'job_description', 'score_result', 'application_event']);

function identifier(value: string): string {
  if (!/^[a-z_][a-z0-9_]*$/i.test(value)) throw new Error('Invalid SQL identifier');
  return `"${value}"`;
}

function sqlValue(value: unknown): SqlValue {
  if (value == null) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'boolean') return Number(value);
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  throw new Error('Unsupported database value');
}

export function statement(sql: string, ...params: SqlValue[]): SqlStatement {
  return { sql, params };
}

export function insertStatement(table: string, values: Record<string, unknown>): SqlStatement {
  const data = { ...values };
  if (timestampTables.has(table)) {
    data.created_at ??= new Date().toISOString();
    if (table !== 'application_event') data.updated_at ??= data.created_at;
  }
  const fields = Object.keys(data);
  if (!fields.length) throw new Error('Insert requires values');
  return statement(`INSERT INTO ${identifier(table)} (${fields.map(identifier).join(',')})
    VALUES (${fields.map(() => '?').join(',')})`, ...Object.values(data).map(sqlValue));
}

export function updateStatement(table: string, id: number, values: Record<string, unknown>): SqlStatement {
  const data = { ...values };
  if (timestampTables.has(table) && table !== 'application_event') data.updated_at ??= new Date().toISOString();
  const fields = Object.keys(data);
  if (!fields.length) throw new Error('Update requires values');
  return statement(`UPDATE ${identifier(table)} SET ${fields.map(field => `${identifier(field)} = ?`).join(',')}
    WHERE id = ?`, ...Object.values(data).map(sqlValue), id);
}
