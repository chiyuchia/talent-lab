# Next.js 与 D1 部署

## 运行方式

根 Dockerfile 构建 Next.js standalone，Node.js 24 容器提供页面与 API。业务数据通过独立 Worker gateway 存入 Cloudflare D1。开发使用 `talent-lab-dev`，生产使用 `talent-lab-prod`；先完成 [D1 资源与 secret 配置](../cloudflare/README.md)。

Compose 将 3000 映射到宿主机 `127.0.0.1:8000`，保留 `talent-lab-data` / `talent-lab-uploads` 卷。`/data` 留存历史 SQLite 和备份，应用不再读取它作为业务库。卷名包含 Compose project 前缀，升级时保持原 project 名和部署目录。上传和 SSE 仍按单实例运行；本地 PDF 需要持久化 uploads 卷。

## 初次部署

1. 在服务器准备 root 控制且普通用户不可写的 `/opt/talent-lab/deploy/`，放入 `docker-compose.yml`、`deploy.sh`。
2. 复制 `.env.production.example` 为 `.env.production`，权限设为 600。填写 `APP_ENV=production`、生产 `D1_GATEWAY_URL` / `D1_GATEWAY_TOKEN`、`APP_ACCESS_KEY` 和至少 32 字符随机 `SESSION_SECRET`。HTTPS 开启 `SESSION_COOKIE_SECURE=true`。
3. 部署生产 Worker，确认其绑定 `talent-lab-prod`，使用与开发不同的 gateway secret。如果需要导入旧数据，先按下一节完成导入。
4. 使用 GHCR 登录拉取不可变镜像 `ghcr.io/chiyuchia/talent-lab@sha256:<digest>`。数据卷目录由容器内 node 用户 (UID/GID 1000) 写入；既有 root 文件需备份后调整权限。
5. 运行 `sudo /opt/talent-lab/deploy/deploy.sh 'ghcr.io/chiyuchia/talent-lab@sha256:<digest>'`。脚本使用新镜像执行 `node scripts/init-db.mjs --environment=production`，迁移成功后启动容器、等待健康检查并保存 `.env.release`。

GitHub Actions 验证应用和两种环境的 Worker 构建，发布 GHCR 镜像；master 经 production environment 部署 Node 服务。Worker 在首次部署或 gateway 代码变化时单独运行 `npm run d1:deploy:prod`。CI 不持有数据库凭据，不自动创建资源或发布 Worker。

SSH secrets 沿用 `TALENT_LAB_VPS_SSH_KEY`、`VPS_SSH_KNOWN_HOSTS`、`VPS_HOST`、`VPS_PORT`、`VPS_USER`。服务器脚本与环境文件应在首次发布 D1 版本前更新。使用独立部署目录运行开发服务器时，开发 `.env` 必须设置 `APP_ENV=development`；现有 `deploy.sh` 专用于生产，不能拿它对开发库执行迁移。

## 从 SQLite 迁移

先使用非业务数据演练。实际切换时停止旧服务写入，保留旧镜像 digest、Compose、环境文件、SQLite 一致性备份和 uploads 完整备份。业务数据不会自动上传到 Cloudflare。

1. 停止旧容器，或使用 SQLite 在线备份工具取得一致性快照；直接复制正在写入的 SQLite 文件可能遗漏 WAL。原文件、WAL/SHM 与所有上传文件都保留，不清理卷。
2. 使用只读导出脚本指定源文件和新输出文件:

   ```bash
   npm run db:export:sqlite -- --source=/path/talent-lab.sqlite3 --output=/path/talent-lab-export.sql
   ```

3. 确认目标是新建的空生产 D1 数据库，核对 `cloudflare/wrangler.jsonc` 的 production ID，再显式导入:

   ```bash
   npx wrangler d1 execute talent-lab-prod --config cloudflare/wrangler.jsonc --env production --remote --file=/path/talent-lab-export.sql
   ```

4. 从仓库根目录显式加载生产配置运行 `node --env-file=deploy/.env.production --import tsx scripts/init-db.ts --environment=production`，或由部署脚本运行同一幂等迁移。根目录 `.env` 用于云端开发，不能用它初始化生产。迁移沿用旧表名、主键、JSON、评分和事件；新增字段和旧字段规范化仍由应用迁移处理。不要向有数据的目标库重复执行完整导入，也不要同时运行多个初始化任务。
5. 保持原 Compose project 名与 uploads 卷。配置 `UPLOAD_DIR=/uploads`，保留 AI / R2 设置。替换旧 `DATABASE_PATH` / `DATABASE_URL` 为生产 D1 gateway 配置；旧 `.env` 不会被自动修改。
6. 部署新应用，验证记录数量、登录、原 PDF、职位/评分和新上传，确认后恢复流量。旧 Cookie 不兼容时需重新登录。

旧 `instance/uploads/...` 和 `/app/instance/uploads/...` 引用优先按当前上传目录定位文件，R2 对象引用不变。换机器后的旧绝对路径可能需修正，切换前抽查 PDF。数据库迁移不会搬动 PDF，开发和生产应使用独立上传目录或 R2 bucket。

## 数据备份和回滚

生产发布前记录 D1 Time Travel bookmark，并导出快照到独立存储:

```bash
npx wrangler d1 time-travel info talent-lab-prod --config cloudflare/wrangler.jsonc --env production
npx wrangler d1 export talent-lab-prod --config cloudflare/wrangler.jsonc --env production --remote --output=/secure-backups/talent-lab-prod.sql
```

Time Travel 自动启用；免费计划可恢复最近 7 天，付费计划为 30 天。长期保留依赖单独导出和上传文件备份。[官方恢复说明](https://developers.cloudflare.com/d1/reference/time-travel/)

新部署健康失败时脚本尝试恢复上个 Next.js 镜像。镜像回滚不会回退 D1 schema。需要恢复数据库时，先停止写入并核对保存的 bookmark，然后使用 `wrangler d1 time-travel restore` 显式指定 production 环境；该操作会覆盖目标库，恢复后验证数据再恢复服务。首次从 SQLite 切换需要回滚时，恢复旧镜像及旧配置，继续使用保留的 SQLite 快照，避免把新 D1 写入的数据遗漏。

`/data` 的历史快照不再是新 D1 数据的备份。定期备份 uploads 或 R2 对象，并将 D1 导出保存在独立存储。不要使用 `docker compose down -v` 清理生产服务。

## 反向代理和检查

Next 页面和 `/api` 使用同一域名，所有路径代理到 Node 服务；旧 Cloudflare Pages 静态托管不适用。

```nginx
client_max_body_size 50m;
location / {
    proxy_pass http://127.0.0.1:8000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_buffering off;
    proxy_read_timeout 300s;
    proxy_send_timeout 300s;
}
```

浏览器写请求校验 Origin 与 Host，代理须保留外部 Host。SSE 关闭 buffering，长简历或慢 AI 可增加超时。

```bash
curl --fail http://127.0.0.1:8000/api/health
docker compose --env-file .env.release logs --tail=100 app
```
