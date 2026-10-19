import type { ApplicationEvent } from '../../types/job';
import { all, batch, insertStatement, statement } from '../db';
import { applicationStatuses } from './job-fields';
import { cleanString, invalid, parseOptionalDatetime } from './job-normalizers';

const statusTitles: Record<string, string> = {
  saved: '收藏职位', preparing: '开始准备申请', applied: '已提交申请', assessment: '进入笔试或测评',
  interview: '进入面试', offer: '收到 Offer', accepted: '已接受 Offer', rejected: '申请未通过', withdrawn: '主动结束申请',
};
const eventTitles: Record<string, string> = {
  interview: '面试', assessment: '笔试或测评', offer: 'Offer 进展', note: '新增备注', task: '新增待办',
};

function serializeEvent(row: Record<string, unknown>): ApplicationEvent {
  const timestamp = (value: unknown) => {
    const text = String(value).replace(' ', 'T');
    return new Date(/(?:Z|[+-]\d{2}:?\d{2})$/.test(text) ? text : `${text}Z`).toISOString();
  };
  return {
    id: Number(row.id), job_id: Number(row.job_id), type: row.event_type as ApplicationEvent['type'],
    occurred_at: timestamp(row.occurred_at), status: row.status as ApplicationEvent['status'],
    title: String(row.title), notes: String(row.notes || ''), created_at: timestamp(row.created_at),
  };
}

export function initialStatusEventStatement(status: string) {
  const now = new Date().toISOString();
  return statement(`INSERT INTO application_event (job_id, event_type, occurred_at, status, title, notes, created_at)
    VALUES (last_insert_rowid(), 'status_change', ?, ?, ?, '', ?)`, now, status, statusTitles[status], now);
}

export function changedStatusEventStatement(jobId: number, status: string, updatedAt: string | null) {
  const now = new Date().toISOString();
  return statement(`INSERT INTO application_event (job_id, event_type, occurred_at, status, title, notes, created_at)
    SELECT id, 'status_change', ?, ?, ?, '', ? FROM job_description
    WHERE id = ? AND updated_at IS ? AND application_status IS NOT ?`,
  now, status, statusTitles[status], now, jobId, updatedAt, status);
}

function updateStatusStatement(jobId: number, status: string) {
  const now = new Date().toISOString();
  return statement(`UPDATE job_description SET application_status = ?, updated_at =
    CASE WHEN julianday(updated_at) >= julianday(?)
      THEN strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0.001 seconds') ELSE ? END WHERE id = ?`,
  status, now, now, jobId);
}

export async function listApplicationEvents(jobId: number): Promise<ApplicationEvent[]> {
  return (await all('SELECT * FROM application_event WHERE job_id = ? ORDER BY julianday(occurred_at) DESC, id DESC', jobId))
    .map(serializeEvent);
}

export async function createApplicationEvent(jobId: number, payload: Record<string, unknown>): Promise<ApplicationEvent> {
  const eventType = cleanString(payload.type);
  if (eventType !== 'status_change' && !Object.hasOwn(eventTitles, eventType)) invalid('申请事件类型不合法。');
  const occurredAt = parseOptionalDatetime(payload.occurred_at, '事件时间');
  const status = cleanString(payload.status) || null;
  if (eventType === 'status_change' && !status) invalid('状态事件必须提供申请状态。');
  if (status && !applicationStatuses.includes(status)) invalid('申请状态不合法。');
  const title = eventType === 'status_change' ? statusTitles[status!] : cleanString(payload.title || eventTitles[eventType], 200);
  const results = await batch([
    ...(status ? [updateStatusStatement(jobId, status)] : []),
    insertStatement('application_event', { job_id: jobId, event_type: eventType, status,
      occurred_at: occurredAt || new Date().toISOString(), title, notes: cleanString(payload.notes, 5000) }),
    statement('SELECT * FROM application_event WHERE id = last_insert_rowid()'),
  ]);
  return serializeEvent(results.at(-1)!.results[0]);
}
