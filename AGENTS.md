# AGENTS.md

面向 AI coding agent。架构、数据模型与迁移约定见 [docs/development.md](docs/development.md)，部署操作见 [deploy/README.md](deploy/README.md)。

## 项目

talent-lab 是 Next.js App Router + TypeScript 全栈应用，使用 Node.js 24、React 和 SQLite。页面位于 `src/app/`，交互组件在 `src/views/` 与 `src/components/`，API 路由入口调用 `src/server/`。

## 验证

在根目录运行 `npm run typecheck`、`npm run lint`、`npm test` 和 `make check-badchars`。改动路由、依赖或构建配置后另跑 `npm run build`。测试必须使用临时数据库和 `AI_MODE=mock`，不得发起真实 AI 请求或修改本地业务数据。

## 约定

- 提交使用 Conventional Commits。
- 单个源码文件不超过 200 行，测试与生成文件豁免；按职责拆分。
- 文本遵守 `scripts/check-bad-chars.mjs` 的禁用码点清单；输入兼容使用 Unicode 转义。
- API 参数和响应放 `src/server/routes/`，业务逻辑放 services，统一响应使用 `src/server/http.ts`。
- 除登录、会话探测与健康检查，API 经集中认证；签名密钥仅在服务端使用。
- SQLite 沿用现有表名与主键，结构变更补幂等迁移和旧数据测试。
- 客户端数据获取走 TanStack Query，UI 状态走 Zustand，使用 Next Link/navigation。
- SSR 渲染期间不能读取浏览器 globals 或改变共享用户状态；持久化偏好在客户端挂载后恢复。
- 接口字段变更同步 `src/types/`、序列化与测试。新增配置同步 README 和两个环境样例。
- 本地 `.env`、SQLite 与上传文件是用户数据，不入库，不随源码清理删除。
- SSE 修改需检查事件契约、断连与重连；部署代理关闭 buffering 并提供长超时。
