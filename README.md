# talent-lab

基于 Next.js App Router 的 AI 简历分析与职位申请工作区。页面和 REST API 由同一个 Node.js 服务提供，使用 TypeScript、React、SQLite，支持本地模拟 AI 和 OpenAI 兼容服务。

## 功能

- 单访问密钥登录，12 小时签名 Cookie 会话。
- 批量上传 PDF 简历，SSE 展示文本提取、结构化解析和完成进度。
- 简历搜索、技能筛选、分页、资料编辑、状态更新、原始 PDF 查看与多份简历对比。
- 职位描述解析、结构化要求、申请状态、收藏、联系人和申请事件时间线。
- 简历与职位评分、能力差距、求职建议，以及本地目录或私有 Cloudflare R2 存储。
- 中英文界面、深浅主题、TanStack Query 数据缓存和 Zustand UI 状态。

## 本地运行

需要 Node.js 24 LTS。所有命令在仓库根目录执行。

```bash
npm ci
cp .env.example .env
npm run dev
```

打开 http://localhost:3000，以 `.env` 中的 `APP_ACCESS_KEY` 登录。默认 `AI_MODE=mock`，无需外部 API 密钥。SQLite 和上传目录按需自动创建，也可执行 `npm run db:init`。无需 Python、独立 API 进程或跨域配置。

```bash
npm run typecheck
npm run lint
npm test
make check-badchars
npm run build
npm run test:smoke
npm start
```

## 环境变量

配置样例见 [.env.example](.env.example) 和 [生产环境样例](deploy/.env.production.example)。只有服务端读取密钥，浏览器始终使用同源 `/api`。

| 变量 | 说明 / 默认值 |
| --- | --- |
| `APP_ACCESS_KEY` | 登录密钥，生产必填 |
| `SESSION_SECRET` | Cookie 签名密钥，生产必填且至少 32 字符 |
| `SESSION_COOKIE_SECURE` | HTTPS 部署设为 `true`，本地 HTTP 为 `false` |
| `DATABASE_PATH` | SQLite 文件，默认 `data/talent-lab.sqlite3` |
| `UPLOAD_DIR` | 本地 PDF 目录，默认 `data/uploads` |
| `RESUME_STORAGE_BACKEND` | `local` (默认) 或 `r2` |
| `R2_ACCOUNT_ID` | R2 模式必填 |
| `R2_ACCESS_KEY_ID` | R2 模式必填 |
| `R2_SECRET_ACCESS_KEY` | R2 模式必填 |
| `R2_BUCKET_NAME` | 私有 R2 bucket，R2 模式必填 |
| `R2_OBJECT_PREFIX` | R2 对象前缀，默认 `resumes` |
| `AI_MODE` | `mock` (默认) 或 `real` |
| `AI_PROVIDER` | `openai` (默认)、`moonshot` 或 `deepseek` |
| `OPENAI_API_KEY` | OpenAI 兼容 API 密钥 |
| `OPENAI_BASE_URL` | 默认 `https://api.openai.com/v1` |
| `OPENAI_MODEL` | 默认 `gpt-4o-mini` |
| `MOONSHOT_API_KEY` | Moonshot 密钥 |
| `MOONSHOT_BASE_URL` | 默认 `https://api.moonshot.cn/v1` |
| `MOONSHOT_MODEL` | 默认 `moonshot-v1-8k` |
| `DEEPSEEK_API_KEY` | DeepSeek 密钥 |
| `DEEPSEEK_BASE_URL` | 默认 `https://api.deepseek.com` |
| `DEEPSEEK_MODEL` | 默认 `deepseek-chat` |
| `NODE_ENV` | `next dev` 使用 development，生产为 production |
| `PORT` | Node 服务端口，默认 3000 |
| `HOSTNAME` | standalone 服务监听地址，容器设为 `0.0.0.0` |

## API

JSON 响应为 `{ data: ... }` 或 `{ error: { code, message, details? } }`。登录、会话探测和健康检查无需认证，其余接口需要登录 Cookie。写请求校验浏览器 Origin。

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/health` | 服务与 SQLite 健康检查 |
| POST | `/api/auth/login`, `/api/auth/logout` | 登录、退出 |
| GET | `/api/auth/session` | 当前登录态 |
| POST | `/api/uploads/resumes` | multipart `files`，最多 5 份 PDF，总请求上限 50 MB |
| GET | `/api/uploads/:id/events` | SSE 解析与进度流 |
| GET | `/api/candidates` | 搜索、技能、状态、排序和分页 |
| GET / DELETE | `/api/candidates/:id` | 简历详情、删除 |
| GET | `/api/candidates/:id/pdf` | 原始 PDF |
| PATCH | `/api/candidates/:id/profile`, `/api/candidates/:id/status` | 编辑资料、更新状态 |
| POST | `/api/candidates/compare` | 2-3 份简历对比 |
| GET / POST | `/api/jobs` | 查询、新建职位 |
| POST | `/api/jobs/parse` | JD 结构化解析 |
| PATCH / DELETE | `/api/jobs/:id` | 修改、删除职位 |
| GET / POST | `/api/jobs/:id/events` | 申请时间线 |
| GET / POST | `/api/scores` | 查询评分、计算并更新评分 |

## 数据迁移与部署

旧数据库表名、主键和 JSON 字段继续兼容。仓库中的旧 `backend/instance/` 运行数据和 `.env` 不会自动删除或导入；迁移前备份，配置新的 `DATABASE_PATH`、`UPLOAD_DIR` 和 `SESSION_SECRET`，切换后重新登录。

当前部署方式为单个 Next.js standalone Docker 容器，页面和 API 使用同一域名。原 Cloudflare Pages 静态部署需要切换到 Node 服务，不能把本项目直接按静态导出部署。详细升级、卷权限、反向代理与回滚步骤见 [deploy/README.md](deploy/README.md)。本次代码迁移不会自动修改线上服务或云端配置。

架构与开发约定见 [docs/development.md](docs/development.md)，界面规范见 [docs/frontend-design-guidelines.md](docs/frontend-design-guidelines.md)。
