# talent-lab 开发文档

## 1. 架构

项目使用 Next.js App Router，页面与 API 由同一 Node.js 24 进程提供。业务数据存储在 Cloudflare D1，由私有密钥保护的 Worker gateway 执行 SQL；Node 端使用异步数据库适配层。生产打包为 standalone Docker 镜像。

```text
Browser -> Next.js :3000
             |-- App Router + React + TanStack Query + Zustand
             `-- /api/[...path] -> auth -> routes -> services
                                           |-- Worker gateway -> D1 (development / production)
                                           |-- PDF extraction -> AI -> profile / scores
                                           `-- local uploads / private R2
```

开发、生产分别绑定独立 D1 数据库和 Worker。数据库请求附带 `APP_ENV`，gateway 在执行前验证环境；密钥仅保留于 Node 服务和 Worker secret。文件上传和 SSE 批次仍依赖 Node 进程，本地 PDF 模式仍需持久化磁盘，当前继续按单实例部署。

## 2. 模块职责

| 位置 | 职责 |
| --- | --- |
| `src/app/` | Next 原生页面、layout、provider、错误和加载边界 |
| `src/app/api/[...path]/route.ts` | Node Route Handler，保持原 REST API 契约 |
| `src/server/handler.ts` | 统一配置校验、Origin 检查、认证分发和异常响应 |
| `src/server/auth.ts` | 访问密钥恒定时间比较、12 小时 HMAC Cookie |
| `src/server/db.ts`, `schema*.ts` | D1 异步访问、原子批处理、字段兼容与幂等迁移 |
| `src/server/routes/` | 参数解析和业务响应 |
| `src/server/services/` | 职位校验、事件、AI、PDF、存储和搜索 |
| `src/server/candidates.ts` | 候选人、资料和评分序列化 |
| `src/views/`, `src/components/` | 既有界面与交互组件 |
| `src/lib/api.ts` | 同源 API 客户端与错误归一化 |
| `src/types/` | 前后端共用的 API 类型 |
| `cloudflare/` | D1 gateway、请求边界、开发与生产绑定配置 |
| `scripts/` | D1 初始化、旧 SQLite 导出和字符检查 |
| `tests/` | Node test runner + tsx，临时 D1 模拟数据库和 mock AI |

## 3. 本地开发

已有云端开发配置保存在根目录 `.env`。以下通过 `.env.local` 切换到本地 D1 模拟器，保留云端配置:

```bash
npm ci
[ -f .env.local ] || cp .env.example .env.local
[ -f cloudflare/.dev.vars.development ] || cp cloudflare/.dev.vars.example cloudflare/.dev.vars.development
npm run d1:dev
# 第二个终端:
node --env-file=.env.local --import tsx scripts/init-db.ts --environment=development
npm run dev
```

访问 http://localhost:3000。所有命令从项目根目录执行。本地 D1 状态位于 `cloudflare/.wrangler/`，PDF 位于 `data/uploads`，配置项见 README 环境变量表。确认 `.env.local` 使用本机 gateway URL、`AI_MODE=mock`，token 与 `.dev.vars.development` 一致。Next 优先读取 `.env.local`；数据库脚本通过 `--env-file` 显式选择同一配置。

`npm run build && npm start` 验证正式构建；所选配置必须包含 `APP_ENV=development`，即使 `NODE_ENV=production` 也可连接开发环境。恢复云端开发时移走 `.env.local` 并重启应用，使用根目录 `.env`；云端初始化执行 `node --env-file=.env --import tsx scripts/init-db.ts --environment=development`，无需本地 gateway。生产使用 `deploy/.env.production`，具体命令和资源绑定见 [D1 配置](../cloudflare/README.md)。

## 4. 数据与兼容

继续使用旧数据库的 `candidate`、`resume_profile`、`job_description`、`application_event`、`score_result` 表，保留主键、关联和 JSON 文本字段。D1 保持外键约束；应用不再管理本地 WAL 或数据库文件。跨语句原子修改使用 D1 `batch()`，异步函数不能用旧 SQLite 回调事务方式实现。

- `candidate.pdf_path` 与 `storage_backend` 标记每份简历所在后端，切换默认存储不改变既有文件归属。
- `resume_profile` 存储基本信息、教育、经历、技能、项目。
- `job_description.description` 保存原始 JD，API 同时返回 `raw_jd` 和 `description`。
- `required_skills` / `bonus_skills` 保留兼容，业务优先采用 `skill_requirements`。
- 状态变化自动追加 `application_event`，手工事件可记录面试、笔试、Offer、备注、待办。
- 评分对 `(candidate_id, job_id)` 唯一，多次评分更新同一记录。
- 已关联投递的简历不能删除；删除职位会清除其事件和评分。
- 增量迁移补列并规范旧技能和 employment_type，重复执行不改变业务 ID。
- 新会话使用独立 Cookie，旧登录态在迁移后需要重新建立。

切换已有数据前先停止写入并备份。使用 `npm run db:export:sqlite -- --source=/path/old.sqlite3 --output=/path/export.sql` 导出旧库，再显式选择 D1 目标库导入并运行幂等迁移。`UPLOAD_DIR` 继续指向旧 uploads 目录；生产迁移步骤和路径兼容说明见部署文档。程序不会自动读取旧 Flask 的 `backend/.env`；Next 仍读取根目录的环境配置，`DATABASE_PATH` 已不再用于应用连接。

## 5. API 与处理流程

API 清单见 README。JSON 统一为 `{ data }` 或 `{ error: { code, message, details? } }`。除登录、会话探测与健康检查，其余 API 通过集中认证。登录使用 `APP_ACCESS_KEY`，Cookie 为 HttpOnly、SameSite=Lax、12 小时有效；HTTPS 部署开启 Secure。

上传限制为最多 5 份 PDF、总请求 50 MB，验证扩展名和 PDF 文件头。SSE 流覆盖候选人上传/解析状态、AI chunk、结构化结果与单文件完成/失败，所有文件处理完毕后关闭流。客户端处理流中断，并可重新订阅批次。

AI 默认为 mock；real 模式通过 OpenAI 兼容 chat completions 端点工作，支持 OpenAI、Moonshot、DeepSeek。PDF 使用 pdf-parse 提取文本；纯扫描图片且没有可提取文字的 PDF 会报错，需要用户提供文本型 PDF。

## 6. 前端

路由使用 Next Link 和 navigation，受保护页面共用 workspace layout。页面包括 `/login`、`/`、`/resumes`、`/resumes/new`、`/resumes/:candidateId`、`/jobs`；`/upload`、`/candidates` 与 `/candidates/:candidateId` 保留兼容跳转。

TanStack Query 管理服务端数据；mutation 后更新或失效相关查询。Zustand 管理 UI 状态。中英文和主题偏好在浏览器挂载后恢复，避免 SSR hydration 差异。模块初始化阶段不得访问 window、document 或 localStorage。

## 7. 验证与约定

```bash
npm run typecheck
npm run lint
npm test
make check-badchars
npm run build
npm run test:smoke
```

测试覆盖会话与请求来源、候选人搜索/编辑/对比、职位与时间线、评分 upsert、旧库迁移、PDF 上传/SSE 和存储。测试只使用临时目录和 mock AI，不使用真实密钥或业务库。`test:smoke` 将 standalone 复制到仓库外的临时目录，验证真实 HTTP 登录、PDF 上传/SSE、评分和重启后的数据持久化。

- Conventional Commits: `feat(auth): add access key login`、`refactor(server): migrate resume parsing`。
- 所有 `src/**/*.{ts,tsx}` 源码文件限制 200 行，测试和生成文件豁免。按职责拆分。
- 禁用字符以 `scripts/check-bad-chars.mjs` 中的快照为准，解析器兼容外部字符时使用 Unicode 转义。
- 服务端业务下沉 services，路由保持薄层。SQL 字段与 API 类型变化须补迁移和契约测试。
- 新 API 应依次补路由分发、业务逻辑、统一序列化、测试、客户端类型与调用，以及 README API 文档。
- 新环境配置同步根 `.env.example`、部署样例和 README。

## 8. 部署

GitHub Actions 执行 Node 校验、构建并发布 GHCR 镜像；master 可继续通过受保护 production environment 触发 SSH 部署。`deploy/deploy.sh` 校验镜像 digest、显式迁移生产 D1、等待健康检查并保留上个镜像用于回滚。发布前保存 D1 Time Travel bookmark 和导出文件；数据库恢复与镜像回滚分别操作。

Next 页面和 `/api` 必须一起代理至容器，使用同一来源。SSE 关闭 proxy buffering；反向代理设置 50 MB 请求上限和长读取超时。详细配置见 [deploy/README.md](../deploy/README.md)。
