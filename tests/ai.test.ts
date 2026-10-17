import assert from "node:assert/strict";
import { afterEach, test, mock } from "node:test";
import { extractProfile, extractProfileStream, parseJob, scoreCandidate } from "../src/server/services/ai";
import { extractJson } from "../src/server/services/ai-client";
import { periodPattern } from "../src/server/services/resume-text";

const originalEnvironment = { ...process.env };
afterEach(() => { process.env = { ...originalEnvironment }; mock.restoreAll(); });

test("mock resume extraction preserves education, experience and project content", async () => {
  process.env.AI_MODE = "mock";
  mock.method(globalThis, "fetch", () => { throw new Error("Mock mode must never call the network"); });
  const profile = await extractProfile(`张三
zhangsan@example.com
教育经历
清华大学 计算机科学与技术 本科 2018.09 - 2022.06
工作经历
字节跳动 后端工程师 2022.07 - 至今
负责 Flask API 开发与 SQL 性能优化
项目经历
talent-lab 智能简历分析平台
技术栈：React, TypeScript, Flask, SQL
负责上传解析和候选人评分模块`);
  const education = profile.education[0] as Record<string, string>;
  const work = profile.work_experience[0] as Record<string, string>;
  const project = profile.projects[0] as Record<string, unknown>;
  assert.equal(education.school, "清华大学");
  assert.match(education.major, /计算机/);
  assert.equal(education.degree, "本科");
  assert.equal(work.company, "字节跳动");
  assert.match(work.title, /后端工程师/);
  assert.match(work.summary, /Flask API/);
  assert.equal(project.name, "talent-lab 智能简历分析平台");
  assert.ok((project.tech_stack as string[]).includes("React"));
  const empty = await extractProfile("张三\nzhangsan@example.com");
  assert.deepEqual([empty.education, empty.work_experience, empty.projects], [[], [], []]);
});

test("mock JD extracts structured requirements, bonuses, salary and escaped dashes", async () => {
  process.env.AI_MODE = "mock";
  const job = await parseJob(`公司名称：星河科技
职位名称：高级前端工程师
工作地点：上海
用工类型：全职，也可接受合同工
薪资：25k-35k
岗位职责：
- 负责核心 Web 产品的架构与开发
任职要求：
- 3 年以上经验，熟练掌握 React、TypeScript 和 CSS
- 熟悉 REST API，能够使用 Git 协作
- 本科及以上学历
加分项：
- 有 Node.js、Docker 或 AWS 经验者优先`);
  assert.equal(job.company_name, "星河科技");
  assert.equal(job.title, "高级前端工程师");
  assert.deepEqual(job.locations, ["上海"]);
  assert.deepEqual(job.employment_type, ["full_time", "contract"]);
  assert.equal(job.seniority, "senior");
  assert.deepEqual(job.responsibilities, ["负责核心 Web 产品的架构与开发"]);
  assert.equal(job.experience_min_years, 3);
  assert.equal(job.minimum_education, "bachelor");
  assert.equal(job.salary_min, 25000);
  assert.deepEqual(job.required_skills, ["TypeScript", "React", "CSS", "Git", "REST"]);
  assert.deepEqual(job.bonus_skills, ["Node.js", "Docker", "AWS"]);
  for (const separator of ["\u2013", "\u2014"]) {
    assert.ok(periodPattern.test(`2020${separator}Present`));
    const parsed = await parseJob(`职位名称：后端工程师\n经验要求：3${separator}5 年\n薪资：25k${separator}35k`);
    assert.equal(parsed.experience_min_years, 3);
    assert.equal(parsed.experience_max_years, 5);
    assert.equal(parsed.salary_max, 35000);
  }
});

test("mock scoring accounts for required and preferred skills, experience and education", async () => {
  process.env.AI_MODE = "mock";
  const score = await scoreCandidate({ skills: ["React"], work_experience: [{ period: "2020 - 2022" }], education: [{ degree: "本科" }] }, {
    skill_requirements: [{ name: "React", importance: "required" }, { name: "SQL", importance: "required" }, { name: "Docker", importance: "preferred" }],
    experience_min_years: 4, minimum_education: "master", work_mode: "remote", salary_min: 30000, benefits: ["Insurance"], constraints: { overtime: "occasional" },
  });
  assert.equal(score.skill_score, 40);
  assert.equal(score.experience_score, 50);
  assert.equal(score.education_score, 75);
  assert.equal(score.total_score, 50);
  assert.deepEqual(score.details.missing_required_skills, ["SQL"]);
  assert.equal((score.details.hard_requirement_risks as string[]).length, 3);
  assert.equal((score.details.opportunity_highlights as string[]).length, 3);
});

test("real AI providers use compatible configuration and normalize model output without network", async () => {
  process.env.AI_MODE = "real";
  for (const provider of ["openai", "moonshot", "deepseek"]) {
    process.env.AI_PROVIDER = provider;
    process.env[`${provider.toUpperCase()}_API_KEY`] = "test-key";
    const replacement = mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
      assert.match(String(url), new RegExp(provider === "openai" ? "api.openai.com" : provider));
      const body = JSON.parse(String(init?.body));
      assert.equal(body.stream, false);
      assert.equal(Boolean(body.response_format), provider !== "moonshot");
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-key");
      return Response.json({ choices: [{ message: { content: "```json\n{\"name\":\"Ada\",\"skills\":[\"React\"]}\n```" } }] });
    });
    assert.equal((await extractProfile("Ada resume")).name, "Ada");
    replacement.mock.restore();
  }
  assert.throws(() => extractJson("[]"), /JSON object/);
});

test("stream parser handles split UTF-8 packets and propagates provider failures", async () => {
  process.env.AI_MODE = "real";
  process.env.AI_PROVIDER = "openai";
  process.env.OPENAI_API_KEY = "test-key";
  const text = 'data: {"choices":[{"delta":{"content":"张三"}}]}\r\n\r\ndata: [DONE]\n\n';
  const bytes = new TextEncoder().encode(text);
  const replacement = mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    start(controller) { for (let index = 0; index < bytes.length; index += 7) controller.enqueue(bytes.slice(index, index + 7)); controller.close(); },
  })));
  let result = "";
  for await (const chunk of extractProfileStream("resume")) result += chunk;
  assert.equal(result, "张三");
  replacement.mock.restore();
  mock.method(globalThis, "fetch", async () => new Response("failure", { status: 429 }));
  await assert.rejects(extractProfile("resume"), /HTTP 429/);
});
