# talent-lab 开发文档

## 1. 架构

项目使用 Next.js App Router，页面与 API 由同一 Node.js 24 进程提供。SQLite 使用 Node 内置 `node:sqlite`，不依赖 Python、ORM 服务或额外数据库进程。生产打包为 standalone Docker 镜像。

```text
Browser -> Next.js :3000
             |-- App Router + React + TanStack Query + Zustand
             `-- /api/[...path] -> auth -> routes -> services
                                           |-- SQLite
                                           |-- PDF extraction -> AI -> profile / scores
                                           `-- local uploads / private R2
```

Node 的 SQLite API 为同步接口，适合当前单实例工作区。部署要求持久化磁盘；多副本、Edge Runtime 和临时文件系统不是当前支持的部署目标。

## 2. 模块职责

| 位置 | 职责 |
| --- | --- |
| `src/app/` | Next 原生页面、layout、provider、错误和加载边界 |
| `src/app/api/[...path]/route.ts` | Node Route Handler，保持原 REST API 契约 |
| `src/server/handler.ts` | 统一配置校验、Origin 检查、认证分发和异常响应 |
| `src/server/auth.ts` | 访问密钥恒定时间比较、12 小时 HMAC Cookie |
| `src/server/db.ts`, `schema*.ts` | SQLite 连接、事务、字段兼容与幂等迁移 |
| `src/server/routes/` | 参数解析和业务响应 |
| `src/server/services/` | 职位校验、事件、AI、PDF、存储和搜索 |
| `src/server/candidates.ts` | 候选人、资料和评分序列化 |
| `src/views/`, `src/components/` | 既有界面与交互组件 |
| `src/lib/api.ts` | 同源 API 客户端与错误归一化 |
| `src/types/` | 前后端共用的 API 类型 |
| `scripts/` | Node 数据库初始化、备份和字符检查 |
| `tests/` | Node test runner + tsx，临时 SQLite 和 mock AI |

## 3. 本地开发

```bash
npm ci
cp .env.example .env
npm run dev
```

访问 http://localhost:3000。所有命令从项目根目录执行。默认数据位于 `data/`，配置项见 README 环境变量表。Next 自动读取 `.env`；数据库脚本使用 Node `--env-file-if-exists`。

`npm run build && npm start` 验证正式构建；`npm run db:init` 初始化或升级 SQLite；`npm run db:backup` 使用 SQLite 在线备份 API 创建一致性快照。第一次连接自动运行迁移。

## 4. 数据与兼容

继续使用旧数据库的 `candidate`、`resume_profile`、`job_description`、`application_event`、`score_result` 表，保留主键、关联和 JSON 文本字段。新连接启用外键、WAL 和 busy timeout。

- `candidate.pdf_path` 与 `storage_backend` 标记每份简历所在后端，切换默认存储不改变既有文件归属。
- `resume_profile` 存储基本信息、教育、经历、技能、项目。
- `job_description.description` 保存原始 JD，API 同时返回 `raw_jd` 和 `description`。
- `required_skills` / `bonus_skills` 保留兼容，业务优先采用 `skill_requirements`。
- 状态变化自动追加 `application_event`，手工事件可记录面试、笔试、Offer、备注、待办。
- 评分对 `(candidate_id, job_id)` 唯一，多次评分更新同一记录。
- 已关联投递的简历不能删除；删除职位会清除其事件和评分。
- 增量迁移补列并规范旧技能和 employment_type，重复执行不改变业务 ID。
- 新会话使用独立 Cookie，旧登录态在迁移后需要重新建立。

切换已有数据前先备份。将 `DATABASE_PATH` 指向旧 SQLite 文件，`UPLOAD_DIR` 指向旧 uploads 目录即可复用；生产迁移步骤和路径兼容说明见部署文档。程序不会主动读取旧 `.env`。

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

GitHub Actions 执行 Node 校验、构建并发布 GHCR 镜像；master 可继续通过受保护 production environment 触发 SSH 部署。`deploy/deploy.sh` 校验镜像 digest、备份 SQLite、等待健康检查并保留上个镜像用于回滚。

Next 页面和 `/api` 必须一起代理至容器，使用同一来源。SSE 关闭 proxy buffering；反向代理设置 50 MB 请求上限和长读取超时。详细配置见 [deploy/README.md](../deploy/README.md)。
