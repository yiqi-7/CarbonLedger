# CarbonLedger 部署说明

当前部署策略是 Linux 直接安装服务，不使用 Docker Compose。本文中的命令以 `/opt/carbon-ledger` 为应用目录、`arcnum.cn` 为示例域名；请按实际主机调整路径和域名。

部署脚本只负责拉取并构建应用、同步 Prisma 结构、重启 API、执行就绪检查。它不会自动创建数据库备份，也不会在失败时假装完成回滚。数据库备份、恢复和代码回滚都必须由运维人员按本文明确执行并验证。

## 服务器初始化（一次性）

```bash
sudo apt-get update
sudo apt-get install -y nginx postgresql certbot python3-certbot-nginx gnupg curl
sudo apt-get install -y fonts-noto-cjk
```

`fonts-noto-cjk` 是 PDF 报告显示中文所必需的；缺失时 PDF 会回退到内置字体，中文可能显示异常。生产机应使用 Node.js 22、PostgreSQL 18（或经过验证的兼容版本），并让 API 只监听本机地址。

创建一个专用、无登录权限的应用账号，并确保发布账号能读取应用目录、执行 `sudo systemctl restart carbon-ledger`。如果现有主机已经使用 `ubuntu` 运行服务，先完成迁移和权限验证再更换账号。

## 发布前准备

1. 在本地完成质量门禁与构建（`npm run check` = `lint → typecheck → test → build`）：

```bash
npm install
npm run check                 # lint / typecheck / 测试 / 构建（shared + server）
npm --prefix design-preview ci --include=dev && npm --prefix design-preview run build
```

2. 服务器创建应用目录并上传代码：

```bash
sudo mkdir -p /opt/carbon-ledger
sudo chown -R ubuntu:ubuntu /opt/carbon-ledger
cd /opt/carbon-ledger
git clone https://github.com/yiqi-7/CarbonLedger.git .
```

3. 创建生产环境变量文件 `/opt/carbon-ledger/server/.env`，不要提交到仓库：

```bash
cat > /opt/carbon-ledger/server/.env <<'EOF'
DATABASE_URL=postgresql://carbonledger:数据库密码@127.0.0.1:5432/carbonledger?schema=public
JWT_SECRET=随机长密钥
# 同源 Nginx 部署无需设置；只有独立前端域名时才填写可信来源
CORS_ORIGINS=
# 仅在反向代理确实可信时设置；可填 1、true 或 false
TRUST_PROXY=1
# 项目权限模式：shared（默认，全部已审批用户可读写全部项目）/ owner（按成员角色隔离）
PROJECT_ACCESS_MODE=shared
# 认证接口限流和请求超时，可按代理/业务流量调整
AUTH_LOGIN_RATE_LIMIT=30
AUTH_REGISTER_RATE_LIMIT=20
AUTH_RATE_WINDOW_MS=900000
AUTH_REGISTER_RATE_WINDOW_MS=3600000
REQUEST_TIMEOUT_MS=30000
ADMIN_USERNAME=admin
ADMIN_PASSWORD=独立管理员密码
PORT=3000
HOST=127.0.0.1
EOF
chmod 600 /opt/carbon-ledger/server/.env
```

4. 创建 PostgreSQL 数据库和最小权限账号，不要让应用使用 PostgreSQL 管理员账号：

```bash
sudo -u postgres createuser --pwprompt carbonledger
sudo -u postgres createdb -O carbonledger carbonledger
```

## 固定提交发布门禁

部署目标必须是经过 Git 校验的固定 commit SHA。脚本支持两种安全用法：

- 日常发布可以直接运行 `bash scripts/deploy.sh`。脚本先 `git fetch --all --prune`，再把 `origin/main` 解析为完整 40 位 SHA，并始终部署这个固定提交，而不是把一个移动中的分支直接交给 `git reset`。
- CI、审核发布和回滚应显式传入已审核的完整 SHA。脚本会拒绝短 SHA、分支名、标签名和无法由 Git 验证的对象：

```bash
cd /opt/carbon-ledger
TARGET_SHA=0123456789abcdef0123456789abcdef01234567 bash scripts/deploy.sh
# 或：bash scripts/deploy.sh 0123456789abcdef0123456789abcdef01234567
```

发布前从远端记录目标 SHA，并在变更审核中保留它：

```bash
git fetch origin main
git rev-parse origin/main
# 将输出的完整 SHA 作为 TARGET_SHA 传给部署脚本
```

脚本会拒绝工作树中的未提交改动，并在检出后再次确认 `HEAD` 与已验证 SHA 相同。脚本会从跟踪的 SQLite schema 生成临时 `server/prisma/schema.production.prisma`，仅用于 Prisma 生成与数据库同步，退出时删除；跟踪文件不会被改写。

不要在生产机用未审核的 `git pull`、`git reset --hard origin/main` 替代部署脚本。分支可能在命令执行期间移动，而显式 SHA 能让发布记录和回滚目标可复核。

## 发布前备份（手动且必须验证）

数据库备份不是部署脚本的隐含步骤。生产发布前先完成一次逻辑备份，确认文件存在且非空，再继续部署。仓库的 `scripts/backup-postgres.sh` 会创建 PostgreSQL custom dump 并保留最近 4 份；默认**不加密**，产出可直接 `pg_restore` 的 `carbonledger-<时间>.dump.gz`。脚本只保证 dump 生成成功，不验证能否恢复，因此仍需定期演练。

首次配置备份目录与配置文件：

```bash
sudo install -d -m 700 /var/backups/carbon-ledger
sudo install -m 600 /dev/null /etc/carbon-ledger-backup.env
sudoedit /etc/carbon-ledger-backup.env
# 至少填写：
# DATABASE_URL=...
# 可选：BACKUP_DIR（默认 /var/backups/carbon-ledger）、KEEP_COUNT（默认 4）、
#       BACKUP_OWNER / BACKUP_GROUP（默认 ubuntu）
```

需要静态加密时再开启（默认关闭）：

```bash
# BACKUP_ENCRYPT=1
# BACKUP_GPG_RECIPIENT=备份专用 GPG 指纹或邮箱
# GPG_PUBLIC_KEY_FILE=/etc/carbonledger-backup-pub.asc  # 可选的 ASCII armor 公钥
```

手动执行并检查结果：

```bash
sudo bash -lc 'set -a; source /etc/carbon-ledger-backup.env; set +a; BACKUP_DIR=/var/backups/carbon-ledger bash /opt/carbon-ledger/scripts/backup-postgres.sh'
sudo find /var/backups/carbon-ledger -maxdepth 1 -type f -name 'carbonledger-*.dump.gz*' -printf '%TY-%Tm-%Td %TH:%TM %p %s bytes\n' | sort
```

脚本先按「每张表行数 + 最大 id」计算内容指纹，与 `$BACKUP_DIR/.last-content-fingerprint` 比较；内容未变时输出 `skip=` 并退出，不生成重复备份。需要无条件备份时加 `FORCE=1`。

恢复演练必须在临时数据库中进行，不能覆盖线上库：

```bash
gunzip -c /var/backups/carbon-ledger/carbonledger-YYYYmmddTHHMMSSZ.dump.gz > /tmp/carbonledger.dump
createdb carbonledger_restore
pg_restore --exit-on-error --dbname=carbonledger_restore /tmp/carbonledger.dump
pg_restore --list /tmp/carbonledger.dump | head
```

加密备份（`BACKUP_ENCRYPT=1`）先解密再解压：`gpg --decrypt carbonledger-YYYYmmddTHHMMSSZ.dump.gz.gpg | gunzip -c > /tmp/carbonledger.dump`；私钥不在服务器上时，只能在持有私钥的机器上恢复。

备份命令失败、文件为空或最近一次恢复演练未通过时，停止发布并先修复备份链路；输出 `skip=` 表示库内容与上次备份一致，属正常情况。部署脚本不会替你判断这些条件。

## 执行发布

确认备份已经完成后：

```bash
cd /opt/carbon-ledger
bash scripts/deploy.sh
```

显式 SHA 发布：

```bash
cd /opt/carbon-ledger
TARGET_SHA=<已审核的完整 40 位 SHA> bash scripts/deploy.sh
```

脚本会执行 `npm ci`、生成生产 Prisma Client、执行 `prisma db push`、构建前端和 API，然后重启 `carbon-ledger`。`prisma db push` 可能改变数据库结构，因此发布前备份和兼容性检查不可省略。

## 破坏性 schema 变更（删列 / 删表）

`prisma db push` 默认在会丢数据时中止部署。删除字段或整张表时，必须先完成数据库备份，再显式授权：

```bash
cd /opt/carbon-ledger
TARGET_SHA=<完整 40 位 SHA> ALLOW_DATA_LOSS=1 bash scripts/deploy.sh
```

脚本会在第 5 步打印「已设置 ALLOW_DATA_LOSS=1」并追加 `--accept-data-loss`。没有该变量时行为不变，仍会安全中止。

本次下线核算版本与提交核算时执行过一次：
- 删除 `CalcVersion` 表（2 行历史快照）
- 删除四张记录表的 `reviewStatus` 列
- 新增 `ReportSnapshot` 表（导出留痕）

项目状态同步从接口下线：`PATCH /projects/:id/workflow-status` 返回 404、项目响应不再返回 `workflowStatus`，但 `Project.workflowStatus` 列**保留在库中未删除**，因此本次不涉及删列。

备份位置：`/tmp/db-backup.dump.gz`、`/tmp/local-changes.patch`、`/tmp/dirty-files.tar.gz`。
Nginx 站点根目录同时由 `web/dist` 切换到 `design-preview/dist`，配置备份在 `/root/arcnum.cn.bak-*`。

## 待办：迁移基线与死列清理（需单独确认）

- `server/prisma/migrations` 目前不存在，发布靠 `prisma db push`。要做迁移基线，需在**停写窗口**内对生产库执行：
  1. `pg_dump` 备份并校验可恢复；
  2. 用生产 schema 生成基线：`npx prisma migrate diff --from-empty --to-schema-datamodel <prod-schema> --script > migrations/0001_init/migration.sql`；
  3. `npx prisma migrate resolve --applied 0001_init` 标记为已应用；
  4. 之后新增 `0002_drop_workflow_status` 删除 `Project.workflowStatus` 死列（接口与界面早就不再使用）。
- 该操作不可回退，且 SQLite 开发库与 PostgreSQL 生产库的迁移目录需要分开维护，动手前先确认方案。

## 探活与定时备份（systemd timer）

仓库根目录 `deploy/` 提供了六个 unit 文件，首次部署时安装一次：

```bash
sudo install -m 644 deploy/carbon-ledger-healthcheck.service /etc/systemd/system/
sudo install -m 644 deploy/carbon-ledger-healthcheck.timer   /etc/systemd/system/
sudo install -m 644 deploy/carbon-ledger-backup.service      /etc/systemd/system/
sudo install -m 644 deploy/carbon-ledger-backup.timer        /etc/systemd/system/
sudo install -m 644 deploy/carbon-ledger-prune-audit.service /etc/systemd/system/
sudo install -m 644 deploy/carbon-ledger-prune-audit.timer   /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now carbon-ledger-healthcheck.timer carbon-ledger-backup.timer carbon-ledger-prune-audit.timer
```

- **探活**：开机 2 分钟后首次执行，之后每 5 分钟调用 `scripts/healthcheck.sh`（`AccuracySec=30s`），检查 `/api/health/ready`、站点首页与 `carbon-ledger` 服务状态；异常写入 `/var/log/carbon-ledger-alert.log`，连续失败次数记录在 `/var/lib/carbon-ledger-healthcheck/consecutive-failures`，恢复时补一条恢复记录。日志没有外部告警通道，需要人工巡检或接入 webhook。
- **备份**：每天 02:00（±10 分钟随机延迟）执行 `scripts/backup-postgres.sh`，读取 `/etc/carbon-ledger-backup.env` 中的 `DATABASE_URL`、`BACKUP_DIR`，产出可直接 `pg_restore` 的 `carbonledger-<时间>.dump.gz`，保留最近 4 份（加密与非加密一起计数）。
- **加密可选**：默认**不加密**，方便随时恢复。需要静态加密时在服务里加 `Environment=BACKUP_ENCRYPT=1`，并提供 `BACKUP_GPG_RECIPIENT`（必要时加 `GPG_PUBLIC_KEY_FILE`）。私钥不在服务器上时，加密备份只能在持有私钥的机器上恢复。
- **数据清理**：每天 03:30（±10 分钟）执行 `scripts/prune-data.sh`，删除超过 `AUDIT_RETENTION_DAYS`（默认 90）天的 `AuditLog`，以及每个项目超出 `REPORT_SNAPSHOT_KEEP`（默认 50）份的历史 `ReportSnapshot`，保留天数可在 `/etc/carbon-ledger-prune.env` 覆盖。`DRY_RUN=1` 只统计不删除，适合先看看会删多少。`createdAt` 是 `timestamp without time zone`，脚本用 `now() AT TIME ZONE 'UTC'` 计算截止时间，避免时区错位。
- **告警外推（可选）**：在 `/etc/systemd/system/carbon-ledger-healthcheck.service` 中设置 `Environment=ALERT_WEBHOOK_URL=https://…`（或写入单独 env 文件并 `EnvironmentFile=`），探活失败与恢复时都会 POST 一条 JSON：`{"source":"carbon-ledger","level":"failure|recovery","host":"…","message":"…","time":"…"}`。未配置时只写本地日志。
- **恢复**：`gunzip -c /var/backups/carbon-ledger/carbonledger-<时间>.dump.gz > /tmp/restore.dump && createdb carbonledger_restore && pg_restore --exit-on-error --dbname=carbonledger_restore /tmp/restore.dump`；加密备份则先 `gpg --decrypt` 再解压。
- **属主**：备份文件生成后由 root 交给 `ubuntu:ubuntu` 并设为 `640`，`ubuntu` 无需 sudo 即可读取与下载；目录本身只允许 root 写入。需要改归属用户时设置 `BACKUP_OWNER` / `BACKUP_GROUP`。
- **内容去重**：脚本先用「每张表的行数 + 最大 id」算出内容指纹，与上次备份的指纹（`$BACKUP_DIR/.last-content-fingerprint`）比较；库内容没变化时跳过，不生成重复备份，输出 `skip=...`。需要无条件备份时用 `FORCE=1`。注意：`pg_dump` 自带时间戳，因此不能用 dump 字节做比较。
- 手动验证：`sudo systemctl start carbon-ledger-healthcheck.service`、`sudo systemctl start carbon-ledger-backup.service`，然后看 `systemctl status` 与 `/var/backups/carbon-ledger`。

## 就绪检查

API 提供两个健康接口：`GET /api/health` 是 liveness，只表示进程已启动；`GET /api/health/ready` 是 readiness，会以有界数据库探针确认应用依赖可用。readiness 成功时返回 HTTP 200 和 `{"status":"ok",...}`，失败时返回 HTTP 503。部署脚本检查 systemd 服务处于 active，并检查 readiness 返回的 JSON `status` 为 `ok`；只检查 `systemctl is-active` 不足以证明 API 已经可以接收请求。

应用默认对登录和注册接口按客户端 IP 做进程内固定窗口限流，并对未完成请求设置 30 秒超时。多实例部署应在 Nginx 或网关层配置共享限流；如果启用 `TRUST_PROXY`，只能填写实际可信代理拓扑，否则客户端 IP 可能被伪造。API 还返回 `X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy` 和 API-safe CSP；HTTPS 请求会返回 HSTS。

默认检查地址是 `http://127.0.0.1:3000/api/health/ready`，如果 Nginx 或其他环境提供等价 HTTPS 地址，可以覆盖：

```bash
READINESS_URL=https://127.0.0.1/api/health/ready TARGET_SHA=<完整 SHA> bash scripts/deploy.sh
```

不要把仅表示进程存活的 `/api/health` 当作生产发布的 readiness 检查。

## Nginx：HTTPS、代理和安全响应头

API 应只监听 `127.0.0.1:3000`，公网流量经 Nginx 进入。先使用 HTTP 完成证书申请，再把站点配置为 HTTP 重定向到 HTTPS。证书路径由 Certbot 创建，示例配置如下：

```nginx
# /etc/nginx/sites-available/arcnum.cn
server {
    listen 80;
    listen [::]:80;
    server_name arcnum.cn www.arcnum.cn;

    location /.well-known/acme-challenge/ {
        root /var/www/certbot;
    }

    location / {
        return 301 https://$host$request_uri;
    }
}

server {
    listen 443 ssl http2;
    listen [::]:443 ssl http2;
    server_name arcnum.cn www.arcnum.cn;

    root /opt/carbon-ledger/design-preview/dist;
    index index.html;
    server_tokens off;

    ssl_certificate /etc/letsencrypt/live/arcnum.cn/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/arcnum.cn/privkey.pem;
    ssl_protocols TLSv1.2 TLSv1.3;
    ssl_session_timeout 1d;
    ssl_session_cache shared:SSL:10m;
    ssl_session_tickets off;

    # 这些头在成功响应和错误响应上都发送。
    add_header Strict-Transport-Security "max-age=31536000" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        client_max_body_size 20m;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
```

`Strict-Transport-Security` 会让浏览器在有效期内强制使用 HTTPS。确认所有子域名都支持 HTTPS 后，才考虑加入 `includeSubDomains`；启用 HSTS 后撤回需要等待浏览器缓存过期。若应用后续使用摄像头、麦克风或跨域嵌入，再按实际功能收紧或调整 `Permissions-Policy`、`X-Frame-Options`，不要为了消除检查而放宽为 `*`。

启用配置并申请证书：

```bash
sudo mkdir -p /var/www/certbot
sudo ln -s /etc/nginx/sites-available/arcnum.cn /etc/nginx/sites-enabled/arcnum.cn
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d arcnum.cn -d www.arcnum.cn
sudo certbot renew --dry-run
```

证书申请前，域名必须已经解析到服务器，且 80 端口能从公网访问。修改 Nginx 后始终先执行 `nginx -t`，通过后再 reload。公网验收至少检查：

```bash
curl -fsSIL https://arcnum.cn/
curl -fsS https://arcnum.cn/api/health
```

## systemd 服务和硬化建议

创建 `/etc/systemd/system/carbon-ledger.service`：

```ini
[Unit]
Description=CarbonLedger API
After=network-online.target postgresql.service
Wants=network-online.target

[Service]
Type=simple
User=ubuntu
WorkingDirectory=/opt/carbon-ledger/server
EnvironmentFile=/opt/carbon-ledger/server/.env
ExecStart=/usr/bin/node /opt/carbon-ledger/server/dist/main.js
Restart=on-failure
RestartSec=5
TimeoutStopSec=30
UMask=027

[Install]
WantedBy=multi-user.target
```

启用并检查：

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now carbon-ledger
sudo systemctl status carbon-ledger
curl -fsS http://127.0.0.1:3000/api/health
```

在确认应用不需要写入应用目录、设备或其他系统路径后，可以通过 `sudo systemctl edit carbon-ledger` 增加以下硬化项。`ReadWritePaths` 只列出应用确实需要写入的目录；先在预生产机验证，避免阻断 Node、字体或临时文件访问：

```ini
[Service]
NoNewPrivileges=true
PrivateTmp=true
ProtectHome=true
ProtectSystem=strict
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
PrivateDevices=true
RestrictSUIDSGID=true
RestrictNamespaces=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
LockPersonality=true
SystemCallArchitectures=native
ReadWritePaths=/opt/carbon-ledger/server
```

长期运行建议使用专用无登录服务账号，并将 `.env` 设为 `0600`、归该账号读取；使用 `CapabilityBoundingSet=` 和 `AmbientCapabilities=` 清空不需要的 Linux capability。每次硬化后执行 `systemctl daemon-reload`、重启服务，并通过本机就绪接口、登录和 PDF 生成等实际功能验收。硬化配置不是部署脚本自动写入的内容。

## 失败处理和回滚

就绪检查失败时，脚本会保留日志和当前检出的目标提交，打印上一版本 SHA，并明确停止；它不会自动回滚。先查看原因：

```bash
sudo journalctl -u carbon-ledger -n 200 --no-pager
sudo systemctl status carbon-ledger --no-pager --full
curl -v http://127.0.0.1:3000/api/health
```

如果数据库结构与旧版本兼容，且已确认一个已审核的旧提交，可以按同样的固定 SHA 方式回滚代码：

```bash
cd /opt/carbon-ledger
git fetch --all --prune
TARGET_SHA=<已验证的旧版本完整 SHA> bash scripts/deploy.sh
```

代码回滚不会自动撤销 `prisma db push` 已做的数据库变更。若新版本已经改变或删除数据结构，必须先停机进入维护窗口，在临时数据库验证备份恢复，再依据经过演练的数据库恢复方案处理线上库；不要直接执行未经验证的 `DROP`、手工逆向 SQL 或覆盖线上数据库。回滚完成后重新检查 `/api/health`、HTTPS 响应头和关键业务流程。

## 每次发布检查清单

- [ ] 发布目标是已审核的完整 40 位 SHA，或脚本已把 `origin/main` 解析并校验为固定 SHA
- [ ] 工作树没有未提交改动，生产 `.env` 权限为 `0600`
- [ ] 发布前 PostgreSQL 备份已成功生成、非空且位置已记录（默认不加密；输出 `skip=` 表示内容未变化）
- [ ] 最近一次恢复演练仍然有效，或本次发布已在临时数据库验证
- [ ] PostgreSQL 使用最小权限账号，JWT 密钥和管理员密码不是示例值
- [ ] `prisma db push` 的结构变化已审核
- [ ] API systemd 服务正常，且本机就绪接口返回 `status: ok`
- [ ] Nginx 配置通过 `nginx -t`
- [ ] HTTP 自动跳转 HTTPS，证书续期 dry-run 通过
- [ ] HTTPS 响应包含 HSTS、`X-Content-Type-Options`、`X-Frame-Options` 等安全头
- [ ] `https://arcnum.cn/api/health` 返回 HTTP 200 和 `status: ok`
- [ ] 登录、注册审批、项目创建、记录录入、导出报告完成线上冒烟测试
- [ ] 已记录当前版本 SHA、备份文件名和部署时间
