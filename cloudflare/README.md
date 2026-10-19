# Cloudflare D1 环境

Next.js 继续运行于 Node.js 24 / Docker，使用 HTTPS 调用这个 Worker gateway。gateway 使用 D1 binding 和 `batch()` 执行参数化 SQL；一批语句按顺序执行，任一语句失败时整批回滚。此端点拥有数据库读写权限，`D1_GATEWAY_TOKEN` 只供服务端使用。

截至 2026-10-17，开发与生产 D1、独立 gateway、schema 初始化及环境隔离验证均已完成。生产库已导入旧 SQLite 数据，开发库保留空业务表。本机 `.env` 和 `deploy/.env.production` 已分别配置云端开发与生产连接，密钥只保存在私有配置中。

| 目标 | Wrangler 环境 | Worker | D1 数据库 | Gateway URL |
| --- | --- | --- | --- | --- |
| 开发 | `development` | `talent-lab-db-dev` | `talent-lab-dev` | [开发 gateway](https://talent-lab-db-dev.theinitiumsubscription-cf.workers.dev/query) |
| 生产 | `production` | `talent-lab-db-prod` | `talent-lab-prod` | [生产 gateway](https://talent-lab-db-prod.theinitiumsubscription-cf.workers.dev/query) |

`cloudflare/wrangler.jsonc` 已绑定账号 `a77b414b4c3d24f428ad84c06af2db80` 下的两个数据库。开发库 ID 为 `9913870e-dbba-4ee6-b237-775e8de57701`，生产库 ID 为 `61187bca-ad3e-4c72-a3c1-9c16af7ab6ed`。下方步骤用于后续维护或在其他账号重新配置。

现有生产 Next.js/VPS 的镜像、服务器环境文件和 uploads 卷仍需按 [部署文档](../deploy/README.md) 独立发布；D1 导入不会搬运 PDF 文件。

两个 Worker 的 secret 必须不同。请求携带 `environment`，gateway 要求它与绑定的 `APP_ENV` 一致。顶层配置不绑定任何数据库，所有发布、导入和导出命令都必须显式传 `--env`。数据库名称、ID 和 secret 不应跨环境复用。

## 云端配置与授权

本项目的云端开发配置保存于根目录 `.env`，生产配置保存于 `deploy/.env.production`。两份文件都被 Git 忽略，分别使用开发与生产 gateway URL、token 和 `APP_ENV`。从对应 example 新建配置时不要覆盖已有文件；账号 ID、数据库 ID 可以提交，账号 token 和 gateway token 不得提交。

在项目根目录安装依赖后，登录有目标账号权限的 Cloudflare 用户。本项目创建 D1、查询账号、发布 gateway 和设置 workers.dev 所需的 OAuth scopes 如下:

```bash
npx wrangler login --scopes account:read user:read workers:write workers_scripts:write d1:write
```

`workers_scripts:write` 必须显式包含，仅有 `workers:write` 不足以完成脚本和 workers.dev 子域名相关操作。已有登录缺少权限时，重新运行同一命令补齐授权。

## 在其他账号创建数据库

当前账号无需重复创建。迁往其他账号时先将 `cloudflare/wrangler.jsonc` 的 `account_id` 改为目标账号 ID，再创建两个新库:

```bash
npx wrangler d1 create talent-lab-dev --config cloudflare/wrangler.jsonc --env development
npx wrangler d1 create talent-lab-prod --config cloudflare/wrangler.jsonc --env production
```

把两次输出的 `database_id` 分别替换到对应环境，并为新账号设置独立 gateway secret。不要保留旧账号的数据库 ID。

## 发布 gateway

分别生成至少 32 字符的随机 token，例如运行两次 `openssl rand -hex 32`。通过交互式 secret 命令保存，不要写在命令参数里:

```bash
npx wrangler secret put D1_GATEWAY_TOKEN --config cloudflare/wrangler.jsonc --env development
npx wrangler secret put D1_GATEWAY_TOKEN --config cloudflare/wrangler.jsonc --env production
npm run d1:deploy:dev
npm run d1:deploy:prod
```

首次发布也可以使用 `npx wrangler deploy --config cloudflare/wrangler.jsonc --env development --secrets-file=/private/path/development-gateway.env` 同时上传 secret。该私有文件仅包含 `D1_GATEWAY_TOKEN`，权限设为 `0600`；生产使用独立文件和 `--env production`。不要将包含应用或 AI 密钥的完整应用环境文件作为 `--secrets-file`。

如果账号尚未配置 workers.dev 子域名，按 Wrangler 提示完成配置。发布输出给出两个独立的 Worker URL。开发 Node 服务配置如下，token 填开发 Worker 对应值:

```dotenv
APP_ENV=development
D1_GATEWAY_URL=https://talent-lab-db-dev.YOUR-SUBDOMAIN.workers.dev/query
D1_GATEWAY_TOKEN=<development secret>
AI_MODE=mock
```

生产配置写入 `deploy/.env.production`，使用 `APP_ENV=production`、生产 Worker 的 `/query` URL 和生产 secret；参考 `deploy/.env.production.example`。`NODE_ENV` 控制 Next 构建模式，`APP_ENV` 决定数据库环境，两者不是同一个配置。

## 初始化和迁移

gateway 发布且配置文件就绪后，显式加载对应文件执行初始化:

```bash
node --env-file=.env --import tsx scripts/init-db.ts --environment=development
node --env-file=deploy/.env.production --import tsx scripts/init-db.ts --environment=production
```

参数必须与 `APP_ENV` 一致，gateway 再次检查环境后才执行 SQL。迁移可重复运行，保留既有业务 ID；没有独立的 Wrangler SQL migration 历史。

如果已有 SQLite 业务数据，应先导入到空 D1 库，再执行初始化，完整步骤见 [部署文档](../deploy/README.md)。不要把生产真实数据导入日常开发库。开发数据、生产数据、本地模拟数据三者独立。

## 本地模拟开发

本地 D1 模拟器不需要 Cloudflare 账号，不访问云库。需要切换到模拟器时，使用独立 `.env.local` 覆盖开发配置，并保留原 `.env`:

```bash
[ -f .env.local ] || cp .env.example .env.local
[ -f cloudflare/.dev.vars.development ] || cp cloudflare/.dev.vars.example cloudflare/.dev.vars.development
npm run d1:dev
```

确认 `.env.local` 使用 `APP_ENV=development`、`D1_GATEWAY_URL=http://127.0.0.1:8787/query`、`AI_MODE=mock`，其 token 与 `.dev.vars.development` 一致。另开终端运行:

```bash
node --env-file=.env.local --import tsx scripts/init-db.ts --environment=development
npm run dev
```

Next 优先读取 `.env.local`；恢复云端开发前移走该本地覆盖文件，再重启应用。这些实际配置文件及 `cloudflare/.wrangler/` 都不入库。

## 请求边界和验证

只接受带 Bearer token 的 `POST /query`，无公开 SQL 控制台或浏览器 CORS。JSON 请求上限 1 MiB，每批最多 50 条 SQL，每条最多 100 个参数、SQL 文本最多 100 KB。参数仅允许字符串、有限数值和 null。对外错误不包含原始 SQL、参数或 D1 异常详情。

```bash
npx wrangler deploy --config cloudflare/wrangler.jsonc --env development --dry-run
npx wrangler deploy --config cloudflare/wrangler.jsonc --env production --dry-run
```

应用健康检查调用同一 gateway 检查迁移版本，未初始化的数据库不会通过健康检查。CI 通过本地 D1 模拟器验证数据库行为，不使用云端开发或生产库。

依据: [D1 多环境](https://developers.cloudflare.com/d1/configuration/environments/)、[D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/)、[本地开发](https://developers.cloudflare.com/d1/best-practices/local-development/)。
