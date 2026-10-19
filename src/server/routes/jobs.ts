import { ApiError, jsonBody, methodNotAllowed, ok } from '../http';
import { parseJob } from '../services/ai';
import { createApplicationEvent, listApplicationEvents } from '../services/job-events';
import { cleanString, invalid } from '../services/job-normalizers';
import { createJob, deleteJob, listJobs, requireJob, updateJob } from '../services/jobs';

export async function handleJobs(request: Request, segments: string[]): Promise<Response> {
  const method = request.method;
  if (!segments.length) {
    if (method === 'GET') return ok({ items: await listJobs(new URL(request.url).searchParams) });
    if (method === 'POST') return ok(await createJob(await jsonBody(request)), 201);
    return methodNotAllowed();
  }
  if (segments.length === 1 && segments[0] === 'parse') {
    if (method !== 'POST') return methodNotAllowed();
    const payload = await jsonBody(request);
    const text = cleanString(payload.text, 20001);
    if (!text) invalid('请粘贴需要解析的职位描述。');
    if (text.length > 20000) invalid('职位描述不能超过 20000 个字符。');
    return ok(await parseJob(text));
  }
  const id = /^\d+$/.test(segments[0] || '') ? Number(segments[0]) : NaN;
  if (Number.isSafeInteger(id) && id > 0) {
    if (segments.length === 1) {
      if (method === 'GET') return ok(await requireJob(id));
      if (method === 'PATCH') return ok(await updateJob(id, await jsonBody(request)));
      if (method === 'DELETE') return ok(await deleteJob(id));
      return methodNotAllowed();
    }
    if (segments.length === 2 && segments[1] === 'events') {
      await requireJob(id);
      if (method === 'GET') return ok({ items: await listApplicationEvents(id) });
      if (method === 'POST') return ok(await createApplicationEvent(id, await jsonBody(request)), 201);
      return methodNotAllowed();
    }
  }
  throw new ApiError('NOT_FOUND', '接口不存在。', 404);
}
