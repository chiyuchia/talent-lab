import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { ApiError, jsonBody, methodNotAllowed, ok } from "./http";

const COOKIE = "talent_lab_session";
const MAX_AGE = 12 * 60 * 60;
const developmentSecret = randomBytes(32).toString("hex");
const secret = () => process.env.SESSION_SECRET || developmentSecret;
const sign = (value: string) => createHmac("sha256", secret()).update(value).digest("base64url");

function equal(a: string, b: string) {
  const left = Buffer.from(a), right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

export function authenticated(request: Request) {
  const token = request.headers.get("cookie")?.split(";").map(item => item.trim())
    .find(item => item.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  if (!token) return false;
  const parts = token.split(".");
  const [expires, nonce, signature] = parts;
  return parts.length === 3 && !!nonce && !!signature && Number.isSafeInteger(Number(expires)) && Number(expires) > Date.now()
    && equal(signature, sign(`${expires}.${nonce}`));
}

export function requireAuth(request: Request) {
  if (!authenticated(request)) throw new ApiError("UNAUTHORIZED", "请先登录。", 401);
}

export function checkOrigin(request: Request) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  const origin = request.headers.get("origin");
  if (!origin) return;
  const expectedHost = request.headers.get("host") || new URL(request.url).host;
  let valid = false;
  try { valid = new URL(origin).host === expectedHost; } catch { /* Reject invalid origins. */ }
  if (!valid) throw new ApiError("FORBIDDEN", "请求来源不合法。", 403);
}

function sessionCookie(token: string, age: number) {
  const secure = process.env.SESSION_COOKIE_SECURE === "true";
  return `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? "; Secure" : ""}`;
}

export async function handleAuth(request: Request, segments: string[]) {
  if (segments.length !== 1 || !["session", "login", "logout"].includes(segments[0])) {
    throw new ApiError("NOT_FOUND", "接口不存在。", 404);
  }
  if (segments[0] === "session") {
    if (request.method !== "GET") return methodNotAllowed();
    return ok({ authenticated: authenticated(request) });
  }
  if (request.method !== "POST") return methodNotAllowed();
  if (segments[0] === "login") {
    const payload = await jsonBody(request);
    const expected = process.env.APP_ACCESS_KEY || "";
    if (typeof payload.access_key !== "string" || !expected || !equal(payload.access_key, expected)) {
      throw new ApiError("INVALID_ACCESS_KEY", "访问密钥不正确。", 401);
    }
    const value = `${Date.now() + MAX_AGE * 1000}.${randomBytes(16).toString("hex")}`;
    const response = ok({ authenticated: true });
    response.headers.set("Set-Cookie", sessionCookie(`${value}.${sign(value)}`, MAX_AGE));
    return response;
  }
  if (segments[0] === "logout") {
    const response = ok({ authenticated: false });
    response.headers.set("Set-Cookie", sessionCookie("", 0));
    return response;
  }
  throw new ApiError("NOT_FOUND", "接口不存在。", 404);
}
