export class ApiError extends Error {
  constructor(public code: string, message: string, public status = 400, public details?: unknown) {
    super(message);
  }
}

export function ok(data: unknown, status = 200) {
  return Response.json({ data }, { status, headers: { "Cache-Control": "no-store" } });
}

export function failure(error: unknown) {
  if (error instanceof ApiError) {
    return Response.json({ error: { code: error.code, message: error.message, details: error.details } },
      { status: error.status, headers: { "Cache-Control": "no-store" } });
  }
  console.error("API request failed", error instanceof Error ? error.message : "Unknown error");
  return Response.json({ error: { code: "INTERNAL_ERROR", message: "服务暂时不可用，请稍后重试。" } },
    { status: 500, headers: { "Cache-Control": "no-store" } });
}

export async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  const max = 1024 * 1024;
  const reader = request.body?.getReader();
  if (!reader) return {};
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new ApiError("PAYLOAD_TOO_LARGE", "请求内容过大。", 413);
    }
    chunks.push(value);
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error();
    return value as Record<string, unknown>;
  } catch {
    throw new ApiError("INVALID_JSON", "请求必须是 JSON 对象。", 400);
  }
}

export function positiveId(value: unknown) {
  if ((typeof value !== "number" && typeof value !== "string") || !/^\d+$/.test(String(value).trim())) {
    throw new ApiError("VALIDATION_ERROR", "ID 不合法。");
  }
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id < 1) throw new ApiError("VALIDATION_ERROR", "ID 不合法。");
  return id;
}

export function methodNotAllowed(): never {
  throw new ApiError("METHOD_NOT_ALLOWED", "不支持该请求方法。", 405);
}
