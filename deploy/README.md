# Next.js 部署与旧版本迁移

## 运行方式

仓库根 Dockerfile 构建 Next.js standalone，Node.js 24 容器提供页面与 API。Compose 将容器 3000 映射为宿主机 `127.0.0.1:8000`，使用原有 `talent-lab-data` / `talent-lab-uploads` 卷名。卷的实际名称还包含 Compose project 前缀，升级时必须保持原 project 名和部署目录。

应用使用 SQLite 和本地持久化目录，按单实例部署。旧 Cloudflare Pages 的静态构建不能继续托管本项目全栈服务；域名应代理至 Node 服务。API 和页面同源，不再设置 `VITE_API_BASE_URL` 或 `FRONTEND_ORIGIN`。

## 初次部署

1. 在服务器准备 root 控制且普通用户不可写的 `/opt/talent-lab/deploy/`，放入 `docker-compose.yml`、`deploy.sh`。
2. 将 `.env.production.example` 复制为 `.env.production`，权限设为 600。填写 `APP_ACCESS_KEY` 和至少 32 字符随机 `SESSION_SECRET`，HTTPS 开启 `SESSION_COOKIE_SECURE=true`。
3. 使用 GHCR 登录拉取镜像，镜像格式为 `ghcr.io/chiyuchia/talent-lab@sha256:<digest>`。访问权限由服务器 Docker 凭据控制。
4. 数据卷目录由容器内 node 用户 (UID/GID 1000) 写入；既有 root 文件需在备份后调整权限。
5. 运行 `sudo /opt/talent-lab/deploy/deploy.sh 'ghcr.io/chiyuchia/talent-lab@sha256:<digest>'`。脚本在数据存在时创建一致性 SQLite 备份，启动新容器，健康检查触发幂等迁移，成功后保存 `.env.release`。

GitHub Actions `.github/workflows/app-image.yml` 在 main/master 的应用代码变化时校验、构建并发布不可变镜像；master 经 production environment 自动部署。SSH secrets 沿用 `TALENT_LAB_VPS_SSH_KEY`、`VPS_SSH_KNOWN_HOSTS`、`VPS_HOST`、`VPS_PORT`、`VPS_USER`。服务器脚本和环境文件必须先按本说明升级，再启用首次自动部署。

## 从旧服务迁移

先在测试目录/独立卷演练，再操作生产数据。迁移代码不会自动更改线上域名或导入本地数据。

1. 保留旧 Compose、镜像 digest、`.env.release` 和环境文件的副本，停止旧 `backend` 容器写入。保存 SQLite 文件和 uploads 卷的完整备份，包含存在的 WAL/SHM 文件；或使用 SQLite 一致性备份工具生成独立数据库文件。
2. 保持原 Compose project 名，确认旧卷实际名称。新 Compose 继续挂载数据库到 `/data`、PDF 到 `/uploads`，数据库仍为 `/data/talent-lab.sqlite3`。如果旧文件名不同，调整 `DATABASE_PATH`。
3. 在备份后让数据卷和上传卷归 UID/GID 1000 所有。例如将新镜像 digest 写入 `APP_IMAGE` 的临时 release 文件，执行 `docker compose --env-file <release文件> run --rm --no-deps --user root app chown -R 1000:1000 /data /uploads`。
4. 配置新环境文件: `DATABASE_URL` 改为 `DATABASE_PATH`，`FLASK_SECRET_KEY` 改为新生成的 `SESSION_SECRET`；保留 AI 与 R2 配置，删除 Flask/跨域配置。旧 Cookie 不兼容，用户需重新登录。
5. 停止并移除旧 backend 服务容器 (保留卷)，执行新部署脚本。新应用首次连接 SQLite 自动补列，保留所有业务 ID、评分、资料和事件。
6. 将页面域名的所有路径代理到 `127.0.0.1:8000`，停止原 Cloudflare Pages 自动发布，按现有 DNS/证书配置切换域名来源。验证登录、旧 PDF、职位/评分和新上传，再恢复流量。

本地旧数据可以直接设置 `DATABASE_PATH=backend/instance/talent-lab.sqlite3`、`UPLOAD_DIR=backend/instance/uploads` 复用。也可先备份再复制到 `data/`。存储读取兼容旧 `instance/uploads/...` 和 `/app/instance/uploads/...` 引用，优先按当前上传目录定位同名文件；R2 对象引用不变。旧本地绝对路径在换机器复制后可能需要按目标目录修正，迁移前抽查旧 PDF。

## 反向代理

以已有 HTTPS server 块为例，使用应用的原始 Host，并对所有路径代理:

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

浏览器写请求会检查 Origin 与 Host，反向代理须保留外部 Host。多份较长简历或慢 AI 服务可适当增加超时。

## 检查与回滚

```bash
curl --fail http://127.0.0.1:8000/api/health
docker compose --env-file .env.release logs --tail=100 app
```

新部署健康失败会尝试恢复上个 Next.js 镜像；脚本保留历史镜像。旧 Flask 首次切换的回滚需手工恢复旧 Compose、release、环境文件及迁移前数据库/PDF 快照。普通容器回滚不会回退数据库；若后续升级涉及不兼容 schema，也应先停服务并从备份恢复。

`/data/backups/` 保存数据库快照，不包含本地 PDF 或 R2 对象。定期备份上传目录，并将备份复制到独立存储。不要使用 `docker compose down -v` 清理生产服务。
