import { asObject } from "./profile";

type Message = { role: "system" | "user"; content: string };
export function aiConfiguration() {
  const provider = (process.env.AI_PROVIDER || "openai").toLowerCase();
  const prefix = provider === "moonshot" ? "MOONSHOT" : provider === "deepseek" ? "DEEPSEEK" : "OPENAI";
  const defaults = prefix === "MOONSHOT" ? ["https://api.moonshot.cn/v1", "moonshot-v1-8k"]
    : prefix === "DEEPSEEK" ? ["https://api.deepseek.com", "deepseek-chat"] : ["https://api.openai.com/v1", "gpt-4o-mini"];
  const base = process.env[`${prefix}_BASE_URL`] || defaults[0];
  const kimi = /moonshot|kimi\.com/.test(base);
  return { key: process.env[`${prefix}_API_KEY`] || "", base: base.replace(/\/+$/, ""), kimi,
    model: process.env[`${prefix}_MODEL`] || (prefix === "OPENAI" && kimi ? "kimi-for-coding" : defaults[1]) };
}
export function extractJson(text: string): Record<string, unknown> {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  const result: unknown = JSON.parse(cleaned);
  if (!result || typeof result !== "object" || Array.isArray(result)) throw new Error("AI response must be a JSON object");
  return result as Record<string, unknown>;
}
async function modelResponse(messages: Message[], stream: boolean): Promise<Response> {
  const config = aiConfiguration();
  if (!config.key) throw new Error("AI_MODE=real 时必须配置所选服务商的 API Key。");
  const response = await fetch(`${config.base}/chat/completions`, {
    method: "POST", headers: { Authorization: `Bearer ${config.key}`, "Content-Type": "application/json",
      ...(config.kimi ? { "User-Agent": "claude-code/1.0.0" } : {}) },
    body: JSON.stringify({ model: config.model, messages, temperature: 0.2, stream,
      ...(!config.kimi ? { response_format: { type: "json_object" } } : {}) }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!response.ok) throw new Error(`AI 服务返回错误 (HTTP ${response.status})`);
  return response;
}
export async function callJsonModel(system: string, text: string): Promise<Record<string, unknown>> {
  const response = await modelResponse([{ role: "system", content: system }, { role: "user", content: text }], false);
  const body = asObject(await response.json());
  const choice = asObject(Array.isArray(body.choices) ? body.choices[0] : undefined);
  return extractJson(String(asObject(choice.message).content || "{}"));
}
export async function* streamModel(system: string, text: string): AsyncGenerator<string> {
  const response = await modelResponse([{ role: "system", content: system }, { role: "user", content: text }], true);
  if (!response.body) throw new Error("AI 服务未返回事件流。");
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split(/\r?\n/);
      buffer = done ? "" : lines.pop() || "";
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") return;
        if (!data) continue;
        const parsed = asObject(JSON.parse(data));
        if (parsed.error) throw new Error("AI 服务在提取过程中返回错误。");
        const choice = asObject(Array.isArray(parsed.choices) ? parsed.choices[0] : undefined);
        const delta = asObject(choice.delta).content;
        if (typeof delta === "string" && delta) yield delta;
      }
      if (done) break;
    }
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}
