# SpotWay 亚太穷鬼版上线手册（`spotway.app`）

整套架构唯一固定硬支出为域名（`spotway.app` 约 \$14.2–14.9/年），计算、数据库、对象存储、CDN、HTTPS 与每日自动备份全部运行在亚太免费层（月费 **\$0**）。

## 架构总览

```text
用户（台湾 / 新加坡 / 中国境内外）
  │  HTTPS https://spotway.app
  ▼
Cloudflare Workers（deploy/cloudflare-edge，免费层）
  ├─ /*              ──► frontend/out/ 静态资源（不限流量，不消耗 Worker 调用次数）
  ├─ /api/*          ──► 同源反代至 Fly.io 新加坡 (https://spotway-api.fly.dev)
  ├─ /_AMapService/* ──► 边缘层注入高德安全密钥 jscode 后转发至高德官方接口
  └─ /media/*        ──► Worker 校验 AWS SigV4 签名 ──► 直读 R2 Binding（绕过 r2.cloudflarestorage.com 境内阻断）
                           │
                           ▼
        Fly.io Free 新加坡 sin（512MB RAM，auto_stop = suspend，0.2–0.4s 唤醒）
                           │ 2–5 ms（同城新加坡）
                           ▼
        Neon Free 新加坡 aws-ap-southeast-1（PG16，1GB / 100 CU-h/月，自动唤醒永不冻结）
                           │
  GitHub Actions（每天 04:00 UTC+8，免费）
  ├─ 跑 spotway-server -mode=cleanup（清理孤儿图片 / 过期 Session / 过期地点缓存）
  └─ 跑 pg_dump | gzip 备份到 Cloudflare R2 私有备份桶（配 30 天生命周期自动滚动）
```

---

## 第一步：买域名并接入 Cloudflare DNS（一次性）

1. 在 **Porkbun**、**Spaceship** 或 **Cloudflare Registrar** 注册 `spotway.app`。
   - 如果在 Porkbun / Spaceship 购买，注册后在 Cloudflare Dashboard 添加站点 `spotway.app`（选 **Free** 计划），把注册商的 Nameserver 改为 Cloudflare 给出的两条 NS 记录。
   - 不需要手动建 `A` / `CNAME` 记录，稍后 `wrangler deploy` 会通过 `custom_domain: true` 自动绑定 `spotway.app` 与自动签发 HTTPS 证书。

---

## 第二步：创建 Neon 新加坡 PostgreSQL 16 并执行迁移

1. 登录 [Neon](https://console.neon.tech/) → **New Project**：
   - Region 选择 **Asia Pacific (Singapore) `aws-ap-southeast-1`**
   - Postgres version 选择 **16**
   - Project name：`spotway`
2. 记下两串连接字符串（都在 **Connection Details** 面板里）：
   - **Pooled connection**（主机名带 `-pooler`）：给 Go 后端 `DATABASE_URL` 用。
   - **Direct connection**（主机名不带 `-pooler`）：给迁移和 `pg_dump` 备份 `DATABASE_DIRECT_URL` 用。
3. 在本机按顺序执行生产迁移（**注意跳过已废弃的 `000001`**）：

```bash
export DATABASE_DIRECT_URL="postgres://neondb_owner:...@ep-xxx.ap-southeast-1.aws.neon.tech/neondb?sslmode=require"

psql -v ON_ERROR_STOP=1 "$DATABASE_DIRECT_URL" -f backend/migrations/000002_init_trip_planner.up.sql
psql -v ON_ERROR_STOP=1 "$DATABASE_DIRECT_URL" -f backend/migrations/000003_allow_transport_end_day.up.sql
psql -v ON_ERROR_STOP=1 "$DATABASE_DIRECT_URL" -f backend/migrations/000004_add_invite_codes_and_user_access.up.sql
```

> **防踩坑**：切勿在外部监控（如 UptimeRobot）上高频定时请求 `/api/v1/health`，否则 Neon 无法自动休眠，约 16 天就会耗光每月 100 CU-hours 免费额度。

---

## 第三步：创建 Cloudflare R2 存储桶与 API Token

1. 登录 Cloudflare Dashboard → **R2 Object Storage**（首次开通需绑定 VISA 卡，免费额度内 \$0）：
   - 创建媒体桶：**`spotway-media`**，Location Hint 选 **Asia-Pacific (APAC)**，保持 **Private（私有，不要开公开域名）**。
   - 创建备份桶：**`spotway-backups`**，Location Hint 选 **Asia-Pacific (APAC)**，并在桶设置 → **Object lifecycle rules** 加一条规则：**30 天后自动删除 `pg-backups/` 前缀下的旧备份**（永远把存储压在 10 GB 免费额度内）。
2. 进入 **R2 → Manage R2 API Tokens → Create API Token**：
   - 权限：**Object Read & Write**
   - 适用范围：勾选 `spotway-media` 和 `spotway-backups`（或分别为两者建独立 Token 更安全）
   - 记下：
     - `S3_ACCESS_KEY_ID`
     - `S3_SECRET_ACCESS_KEY`
     - `S3_ENDPOINT`：`https://<你的_CLOUDFLARE_ACCOUNT_ID>.r2.cloudflarestorage.com`

---

## 第四步：创建 GitHub OAuth App & 准备地图 Key

1. 登录 GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**：
   - Application name：`SpotWay`
   - Homepage URL：`https://spotway.app`
   - Authorization callback URL：`https://spotway.app/api/v1/auth/github/callback`
   - 记下 `GITHUB_CLIENT_ID` 和生成的 `GITHUB_CLIENT_SECRET`。
2. 生成两个 32 字节以上的随机密钥（`OAUTH_STATE_SECRET` 和防绕过 Cloudflare 直打源站的 `EDGE_SHARED_SECRET`）：
   ```bash
   openssl rand -hex 32   # 用于 OAUTH_STATE_SECRET
   openssl rand -hex 32   # 用于 EDGE_SHARED_SECRET（Fly 与 CF Worker 共用）
   ```
3. 准备地图 Key（服务端搜索 + 浏览器端底图分离）：
   - 服务端（Go 后端）：
     - `AMAP_API_KEY`：高德开放平台 Web 服务 Key（中国大陆搜点）
     - `GOOGLE_PLACES_API_KEY`：Google Cloud 启用 Places API (New) + Geocoding API 的 Key（台湾 / 新加坡 / 海外搜点）
   - 浏览器端（前端静态构建 + CF Worker 代理）：
     - `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`：建议单独新建一把**仅限 `Maps JavaScript API` + 限制 HTTP Referrer 为 `https://spotway.app/*`** 的浏览器专用 Key（与后端 Places Key 隔离）
     - `NEXT_PUBLIC_AMAP_WEB_JS_KEY`：高德开放平台 Web 端（JS API）Key（配置域名白名单 `spotway.app`）
     - `AMAP_WEB_JS_SECURITY_CODE`：配套安全密钥 `jscode`，仅写入 Cloudflare Worker Secret，通过 `/_AMapService/*` 边缘注入，不打包进前端静态文件

---

## 第五步：部署 Go 后端到 Fly.io 新加坡（`sin`）

1. 安装并登录 Fly CLI（绑 VISA 卡启用每月 \$5 Free Plan 额度）：
   ```bash
   brew install flyctl
   fly auth login
   ```
2. 在 `backend/` 目录从模板复制出本地 `fly.toml`（已加入 `.gitignore`，不会把你的源站域名暴露进公开仓库），把里面的 `app` 改成带随机后缀的唯一名称（如 `spotway-api-x8k2`）：
   ```bash
   cd backend
   cp fly.toml.example fly.toml
   # 手动编辑 backend/fly.toml 中的 app = "spotway-api-x8k2"
   fly apps create spotway-api-x8k2
   ```
3. 注入生产密钥（**不要写进 `fly.toml`**）：
   ```bash
   fly secrets set \
     DATABASE_URL="postgres://neondb_owner:...@ep-xxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require" \
     GITHUB_CLIENT_ID="你的_github_client_id" \
     GITHUB_CLIENT_SECRET="你的_github_client_secret" \
     OAUTH_STATE_SECRET="刚才生成的第1个64位十六进制串" \
     EDGE_SHARED_SECRET="刚才生成的第2个64位十六进制串" \
     S3_ENDPOINT="https://<ACCOUNT_ID>.r2.cloudflarestorage.com" \
     S3_ACCESS_KEY_ID="你的_r2_access_key_id" \
     S3_SECRET_ACCESS_KEY="你的_r2_secret_access_key" \
     AMAP_API_KEY="你的高德Web服务Key" \
     GOOGLE_PLACES_API_KEY="你的GooglePlacesKey"
   ```
4. **单机部署（务必带 `--ha=false`！）**：
   ```bash
   fly deploy --ha=false
   ```
   > **防超 \$5 悬崖检查**：部署完运行 `fly scale count 1 --region sin` 和 `fly status`，确认只有 **1 台 `shared-cpu-1x@512mb`** 且状态会闲置进入 `suspended`，不要开独立 IPv4（共享 IPv4 免费）。

---

## 第六步：构建静态前端并部署 Cloudflare 统一边缘 Worker

1. 构建指向同源域名 `https://spotway.app` 的静态前端产物（`frontend/out/`）：
   ```bash
   cd frontend
   NEXT_PUBLIC_API_BASE_URL="https://spotway.app" \
   NEXT_PUBLIC_GOOGLE_MAPS_API_KEY="你的Google前端MapsJS专用Key" \
   NEXT_PUBLIC_AMAP_WEB_JS_KEY="你的高德Web端JSKey" \
   npm run build
   ```
   > 注意：生产构建**不要**设置 `NEXT_PUBLIC_AMAP_SECURITY_JS_CODE`，前端会自动走同源 `https://spotway.app/_AMapService` 代理，由 Cloudflare Worker 在边缘层安全注入 `jscode`。
2. 首次部署 Cloudflare Edge Worker（上传 `frontend/out/` + `/api/*` 反代 + `/_AMapService/*` 安全密钥代理 + `/media/*` R2 验签直出）：
   ```bash
   cd ../deploy/cloudflare-edge
   npm install
   npx wrangler login
   npx wrangler secret put API_ORIGIN                # 填 https://spotway-api-x8k2.fly.dev
   npx wrangler secret put EDGE_SHARED_SECRET        # 填与第五步完全一致的 EDGE_SHARED_SECRET
   npx wrangler secret put S3_ACCESS_KEY_ID          # 填与第五步完全一致的 R2 S3_ACCESS_KEY_ID
   npx wrangler secret put S3_SECRET_ACCESS_KEY      # 填与第五步完全一致的 R2 S3_SECRET_ACCESS_KEY
   npx wrangler secret put AMAP_WEB_JS_SECURITY_CODE # 填高德 Web 端 JS API 配套安全密钥 jscode
   npm run deploy
   ```
   > 五个 secret 全部通过 Wrangler 加密存储在 Cloudflare，不会出现在公开仓库；若有人绕过 Cloudflare 直接请求 `https://spotway-api-x8k2.fly.dev`，后端会在进入路由与数据库之前直接返回 `403`。
3. 验证上线：
   - 打开 `https://spotway.app/api/v1/health` → 应返回 `{"code":0,"msg":"","data":{"database":"ok","service":"spotway-backend","status":"ok"}}`
   - 打开 `https://spotway.app` → 点击 GitHub 登录 → 登录后上传一张图片，确认图片 URL 为 `https://spotway.app/media/spotway-media/...` 且能正常加载。

---

## 第七步：签发首批邀请码 & 开启自动清理和备份

1. **在本机签发邀请码**（无需登录服务器，直接连 Neon）：
   ```bash
   cd backend
   DATABASE_URL="$DATABASE_DIRECT_URL" go run ./cmd/invite create --count 10 --max-uses 1 --note "首批内测"
   ```
   *(也可以随时在 Fly 机器内执行：`fly ssh console -C "/app/spotway-invite list"`)*
2. **开启 GitHub Actions 每日清理与数据库备份**（`.github/workflows/ops-maintenance.yml`）：
   - 打开你的 GitHub 仓库 → **Settings → Secrets and variables → Actions → New repository secret**，添加：
     - `DATABASE_URL`（Neon Pooled 连接串）
     - `DATABASE_DIRECT_URL`（Neon Direct 连接串，供 `pg_dump` 使用）
     - `S3_ENDPOINT`（`https://<ACCOUNT_ID>.r2.cloudflarestorage.com`）
     - `S3_ACCESS_KEY_ID`
     - `S3_SECRET_ACCESS_KEY`
     - `R2_BACKUP_BUCKET`（填 `spotway-backups`）
   - 在 GitHub 仓库 **Actions → Daily Maintenance → Run workflow** 手动试跑一次，确认 cleanup 与 `spotway-YYYY-MM-DD.sql.gz` 备份均成功落入 R2。

---

## 可选的 \$0 运营外挂（按需追加）

- **Sentry（免费报错监控）**：上线稳定后按需接入前端和 Go 报错上报。
- **Umami / Microsoft Clarity（免费分析）**：监控实际访问情况（避开大陆打不开的 GA）。
- **Cloudflare Email Routing + Resend（\$0 品牌邮箱 & 未来免 GitHub 登录）**：在 Cloudflare 免费转发 `hi@spotway.app` 到个人邮箱；若后续想让中国大陆无代理用户跳过 GitHub 登录，可零成本接入 Resend（3,000 封/月免费）实现邮箱验证码登录。
