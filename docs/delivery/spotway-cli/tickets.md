# SpotWay CLI（Rust）、浏览器回调授权与配套 Agent Skill · 开发工单拆解

本清单将已敲定（并经 3 独立审查 + 3 独立全票投票修订）的后端技术方案（[source.md](../../tech-design/cli-auth-backend/source.md) / [agent.md](../../tech-design/cli-auth-backend/agent.md) 的 `S1`–`S23`）、定稿产品原型页面结构树（`.scratch/spotway-cli/prototype/spotway-cli-auth.html`）以及确认范围的 Rust CLI 与 Agent Skill 拆解为 **10 张可独立 TDD 交付的垂直切片工单（`C01`–`C10`）**，并已同步建立为 GitHub Epic [#27](https://github.com/yangsijie666/spotway/issues/27) 的原生 Sub-Issues（`#28`–`#37`）及原生 `blocked_by` 依赖。

---

## 一、工单依赖拓扑与并行路径

```mermaid
flowchart LR
  C01["C01 (#28)<br/>000005 迁移、Worker IP 透传与 CLI 领域契约"]
  C02["C02 (#29)<br/>PG16 1-RTT CTE 仓储、HOT 刷新与 CLI 应用服务"]
  C03["C03 (#30)<br/>双通道鉴权、64 分片限流、路由装配与后端 E2E"]

  C04["C04 (#31)<br/>前端 CLI 授权 API 契约与三新增视图组件"]
  C05["C05 (#32)<br/>/cli-auth 静态页状态机集成与静态导出验证"]

  C06["C06 (#33)<br/>Rust cli/ 脚手架、0600 凭据、回执页与 auth 命令组"]
  C07["C07 (#34)<br/>Rust CLI trip / day / item 命令组与坐标纠偏"]
  C08["C08 (#35)<br/>Rust CLI schedule / budget / media / fx 命令组"]
  C09["C09 (#36)<br/>Agent Skill（软链本地）与 AGENTS.md 编码规范"]

  C10["C10 (#37)<br/>全栈联调、真实浏览器视觉验收与四端门禁收口"]

  C01 --> C02 --> C03
  C04 --> C05
  C06 --> C07 --> C08 --> C09

  C03 --> C10
  C05 --> C10
  C09 --> C10
```

- **三条独立关键路径**：
  - Track B（后端与边缘代理）：`C01 (#28) → C02 (#29) → C03 (#30)`
  - Track F（前端 `/cli-auth`）：`C04 (#31) → C05 (#32)`
  - Track R（Rust CLI 与 Skill）：`C06 (#33) → C07 (#34) → C08 (#35) → C09 (#36)`
- **最大并行度**：
  - **第 1 波（零阻塞开局）**：`C01 (#28)`、`C04 (#31)` 与 `C06 (#33)` 可三轨并行启动（接口与错误码契约已在 `source.md` 锁定）；
  - **第 2 波**：各轨沿自身链推进至 `C03 (#30)`、`C05 (#32)`、`C09 (#36)`；
  - **第 3 波**：三轨全部收口后进入 **`C10 (#37)`** 全栈真环境联调、双视口视觉核验与四端验证门禁。

---

## 二、全量覆盖映射校验（零遗漏）

### 1. 后端实施步骤映射（23 / 23）

| 工单 | GitHub Issue | 对应 `agent.md` 步骤 | 覆盖模块 / 迁移 / 基础设施 |
| :--- | :---: | :--- | :--- |
| `C01` | [#28](https://github.com/yangsijie666/spotway/issues/28) | `S1`–`S10` | `000005_add_cli_auth.{up,down}.sql`、`docker-compose.yml`、`Makefile`；`deploy/cloudflare-edge/src/worker.js`（`X-Edge-Client-IP`）+ `sigv4.test.mjs`；`domain/auth/{errors.go,cli.go,repository.go,cli_test.go}` |
| `C02` | [#29](https://github.com/yangsijie666/spotway/issues/29) | `S11`–`S15` | `postgres/cli_auth_repository.go`（1-RTT CTE、无锁预检+可写 CTE 换票、`SKIP LOCKED` LRU 淘汰、HOT 双分支 `TouchCLIToken`、单索引双通道+咨询锁清理）；`application/auth/{cli_service.go,cli_service_test.go}`；`migration_test.go` & `cli_auth_repository_test.go` |
| `C03` | [#30](https://github.com/yangsijie666/spotway/issues/30) | `S16`–`S23` | `response.go`（`20009`/`20010`/`20011` + 复用 `30001`）；`rate_limiter.go`（64 分片有界 `ShardedRateLimiter` + IPv6 `/64` + 全局 120/min）；`auth_handler.go` & `cli_auth_handler.go`（合并于 `*AuthHandler`、双通道 `RequireSession`/`RequireSessionNoTouch`/`RequireBrowserSession`、Bearer `Logout`）；`router.go`（独立 `RequireSameOrigin` 拒空 `Origin`）；`cmd/server/main.go`（装配 + 有界批清理）；`cli_auth_handler_test.go` & `e2e_test.go` |

### 2. 定稿原型页面结构树映射（8 / 8，100% 对齐 `.scratch/spotway-cli/prototype/spotway-cli-auth.html`）

| 页面树路由与节点 | 本次状态 | 归属工单 | GitHub Issue | 生产落位 |
| :--- | :---: | :---: | :---: | :--- |
| **`/cli-auth`（复用 `AuthSplitShell`）** | **本次新增静态路由** | `C05` | [#32](https://github.com/yangsijie666/spotway/issues/32) | `frontend/src/app/cli-auth/page.tsx`（`<Suspense>` 包裹）+ `frontend/src/features/cli-auth/CliAuthShell.tsx` |
| `├─ EditorialTripShowcase` | 占位（无调整） | — | — | 直接复用既有 `frontend/src/features/auth/EditorialTripShowcase.tsx`，零改动 |
| `├─ CliAuthorizeView`（授权确认 + 4 项事实卡 + 核对码气泡 + 倒计时） | **本次新增** | `C04` | [#31](https://github.com/yangsijie666/spotway/issues/31) | `frontend/src/features/cli-auth/CliAuthorizeView.tsx` + `src/lib/api.ts` |
| `├─ CliInvalidView`（`expired` / `used` / `missing` 三态 + 复制命令盒） | **本次新增** | `C04` | [#31](https://github.com/yangsijie666/spotway/issues/31) | `frontend/src/features/cli-auth/CliInvalidView.tsx` |
| `├─ CliDeniedView`（已取消授权） | **本次新增** | `C04` | [#31](https://github.com/yangsijie666/spotway/issues/31) | `frontend/src/features/cli-auth/CliDeniedView.tsx` |
| `├─ LoginView`（未登录引导，带 `redirect=/cli-auth?req=...`） | 复用既有 | `C05` | [#32](https://github.com/yangsijie666/spotway/issues/32) | 直接复用既有 `frontend/src/features/auth/LoginView.tsx` |
| `├─ WaitlistView`（排队待激活，核销后原地续接授权） | 复用既有 | `C05` | [#32](https://github.com/yangsijie666/spotway/issues/32) | 直接复用既有 `frontend/src/features/auth/WaitlistView.tsx` |
| `└─ AuthErrorView`（服务异常 + 常驻 `network_bootstrap` 浮层） | 复用既有 | `C04` / `C05` | [#31](https://github.com/yangsijie666/spotway/issues/31) / [#32](https://github.com/yangsijie666/spotway/issues/32) | 复用 `AuthErrorView.tsx` + `OAuthErrorPill.tsx`（可选 `dismissible`） |
| **`127.0.0.1:<port>/callback` → `CliCallbackView`（成功/失败回执页）** | **本次新增（Rust 内嵌）** | `C06` | [#33](https://github.com/yangsijie666/spotway/issues/33) | `cli/src/callback_page.rs`（浅/深双主题，A2 Pin → 轨迹弧 → 中点验证章 → `>_` 节点 + 平坦档案条） |
| **`/`（`WorkspaceShell` 主工作区与 `AppTopBar`）** | 占位（无调整） | — | — | **零改动**（一期不做 Web 端「已授权设备管理」页面） |

> **显式排除项（不迁入生产）**：原型 `#proto-dock` 预览抽屉与模拟控件；已由用户删去的「访问范围」行；`EditorialTripShowcase` / `WaitlistView` / `WorkspaceShell` 占位虚线框（生产均复用真实组件）。

### 3. Rust CLI 命令组、Skill 与规范映射（8 组命令全覆盖）

| 命令组 / 交付物 | 包含子命令 / 内容 | 显式排除项 | 归属工单 | GitHub Issue |
| :--- | :--- | :--- | :---: | :---: |
| `auth` + 凭据 + 回执页 | `login`, `status`（`me`）, `logout`, `sessions list`, `sessions revoke`；`0600` 凭据 + `SPOTWAY_TOKEN`；内嵌 `CliCallbackView` | **移除 `auth redeem`** | `C06` | [#33](https://github.com/yangsijie666/spotway/issues/33) |
| `trip` | `show`, `update`（写前静默拉取 `version`） | **无 `trip export`、不暴露 `version`** | `C07` | [#34](https://github.com/yangsijie666/spotway/issues/34) |
| `day` | `list`, `add`, `update`, `delete` | — | `C07` | [#34](https://github.com/yangsijie666/spotway/issues/34) |
| `item` | `list`, `show`, `create`, `update`, `delete`, `backup add\|remove\|swap`, `doc show\|set\|append\|toggle-todo`；可选 `--coord-system wgs84\|gcj02` | **无 `spotway place`（Agent 自行搜 POI 直传坐标）** | `C07` | [#34](https://github.com/yangsijie666/spotway/issues/34) |
| `schedule` | `show`, `assign`, `unassign`, `check`（本地投影与异常/跨时区冲突核对） | — | `C08` | [#35](https://github.com/yangsijie666/spotway/issues/35) |
| `budget` | `summary`（多币种参考汇率折算、住宿分摊、排除待安排项） | — | `C08` | [#35](https://github.com/yangsijie666/spotway/issues/35) |
| `media` | `upload`, `list`, `url`, `download`（跨源预签名下载严格剥离 `Authorization` 头） | — | `C08` | [#35](https://github.com/yangsijie666/spotway/issues/35) |
| `fx` | `rates`, `convert` | — | `C08` | [#35](https://github.com/yangsijie666/spotway/issues/35) |
| Agent Skill & `AGENTS.md` | `skills/spotway/SKILL.md` + 软链 `~/.agents/skills/spotway`；`cli/AGENTS.md`；更新根目录 `AGENTS.md` | — | `C09` | [#36](https://github.com/yangsijie666/spotway/issues/36) |
| 全栈联调与验收 | 真库真浏览器双视口联调 + 四端门禁收口 | 严禁提交 `.scratch/` | `C10` | [#37](https://github.com/yangsijie666/spotway/issues/37) |

---

## 三、后端与边缘代理工单明细（Track B：`C01`–`C03`）

### C01（[#28](https://github.com/yangsijie666/spotway/issues/28)）｜数据库迁移 `000005`、Cloudflare Worker 真实 IP 透传与 CLI 认证领域契约
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：无（可与 `C04 (#31)`、`C06 (#33)` 并行启动）
- **关联步骤**：`S1`–`S10`
- **目标与范围**：
  1. `backend/migrations/000005_add_cli_auth.{up,down}.sql`（`S1`, `S2`）+ `docker-compose.yml`（`S3`）+ `Makefile`（`S4`）：
     - `SET lock_timeout = '3s'` 幂等建表；
     - `cli_auth_requests`：13 列（不含 `consumed_at`/`updated_at`）、默认 `fillfactor = 100`、`handled_by_user_id` 为可空 `UUID` 无硬外键、`status IN ('pending','approved','denied','consumed')` + `approved` 非空 `CHECK`，只建 `uq_cli_auth_requests_token_hash` 与 `idx_cli_auth_requests_expires_at` 两棵索引；
     - `cli_tokens`：`WITH (fillfactor = 80)`、保留 `user_id REFERENCES users(id) ON DELETE CASCADE`，建 `uq_cli_tokens_token_hash`、非部分索引 `idx_cli_tokens_user_created ON (user_id, created_at DESC)`、`idx_cli_tokens_expires_at` 与部分索引 `idx_cli_tokens_revoked_at WHERE revoked_at IS NOT NULL`。
  2. `deploy/cloudflare-edge/src/worker.js`（`S5`）+ `test/sigv4.test.mjs`（`S6`）：在 `handleApiProxy` 先删除客户端伪造的 `x-edge-client-ip`，再复制入站 `cf-connecting-ip` 注入 `X-Edge-Client-IP`，并补单测验证覆盖伪造头与透传 `Authorization`。
  3. `backend/internal/domain/auth/{errors.go,cli.go,repository.go,cli_test.go}`（`S7`–`S10`）：7 个哨兵错误、9 个常量（`CLITokenPrefix="spw_"`、`CLITokenTTL=90d`、`CLITokenTouchInterval=1h`、`CLITokenSlideThreshold=83d`、`CLIAuthRequestTTL=10m`、`CLIAuthCodeTTL=2m`、`CLIAuthRequestRetention=1h`、`CLITokenRevokeGrace=1h`、`MaxActiveCLITokensPerUser=20`）、`CLIAuthRequest`（终态优先 `StatusAt`）、`CLIToken`（`NeedsTouch`/`NeedsExpirySlide`）、环回 URL/PKCE S256/`XXXX-XXXX` 校验与生成器，及独立 `CLIAuthRepository` 端口接口（既有 `AuthRepository` 零改动）。
- **TDD 接缝（Seams）**：
  - Seam 1：`worker.fetch`（`deploy/cloudflare-edge/test/sigv4.test.mjs`）— *Catches* 伪造头剥离、`X-Edge-Client-IP` 与 `Authorization` 透传；*Misses* 真实 Cloudflare 边缘网络。
  - Seam 2：`internal/domain/auth` 公开实体与校验器（`cli_test.go`）— *Catches* 环回白名单与恶意 URL 拦截、PKCE S256 常量时间比对、终态优先 `StatusAt`、1h/83d 边界；*Misses* 真实 PG DDL 约束（`C02` 覆盖）。
- **垂直切片（Red → Green）**：1. `worker.js` `X-Edge-Client-IP` → 2. `errors.go` + 环回/`device_name`/`state` 校验 → 3. PKCE S256 + `GenerateCLIUserCode` → 4. `CLIAuthRequest` + `CLIToken` + `CLIAuthRepository` → 5. `000005` 迁移 + Compose + `Makefile`。
- **验收标准（DoD）**：`cd deploy/cloudflare-edge && npm test` 与 `cd backend && go test -race ./internal/domain/auth/... && go build ./cmd/server` 全绿。

### C02（[#29](https://github.com/yangsijie666/spotway/issues/29)）｜PostgreSQL 16 单往返 CTE 仓储、HOT 双分支刷新、双通道清理与 CLI 认证应用服务
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`C01 (#28)`
- **关联步骤**：`S11`–`S15`
- **目标与范围**：
  1. `backend/internal/infrastructure/persistence/postgres/cli_auth_repository.go`（`S11`）：1-RTT CTE 实现 `Approve`/`Deny`/`Revoke`（`Deny` 对已过期与已拒绝零写锁成功、`Revoke` 重复吊销零写锁零死元组）；`ConsumeAuthCodeAndCreateToken` 无锁 JOIN 预检 + 1-RTT 自动提交可写 CTE；`EvictExcessCLITokens`（`OFFSET 20 FOR NO KEY UPDATE SKIP LOCKED`）；双语句分离热点与 83 天顺延的 `TouchCLIToken`（均带 `FOR NO KEY UPDATE SKIP LOCKED`）；`ListActiveCLITokensByUser`（`LIMIT 20`）；`PurgeCLIAuthRequestsBatch`（单谓词）与 `PurgeExpiredCLITokensBatch`（过期 + 已吊销超 1 小时双单索引），均加 `FOR UPDATE SKIP LOCKED` 与单批事务内 `pg_try_advisory_xact_lock`。
  2. `backend/internal/application/auth/cli_service.go`（`S12`）+ `cli_service_test.go`（`S13`）：9 个用例与精简 DTO（`CLIAuthRequestView` 无 `expires_at`、`ExchangeCLITokenResult` 仅含 `access_token`/`session`/`user`）；`AuthenticateToken(ctx, rawToken, skipTouch)` 同步 `200ms` 子上下文超时刷新且失败降级放行；`ExchangeToken` 主语句提交后最佳努力淘汰不回滚登录。
  3. `migration_test.go`（`S14`）+ `cli_auth_repository_test.go`（`S15`）：真实 PostgreSQL 16 迁移往返/约束/级联与并发互斥、21 令牌淘汰、32 并发 `SKIP LOCKED` 刷新与双通道清理集成测试。
- **TDD 接缝（Seams）**：
  - Seam 1：`CLIAuthService` 公开方法（`cli_service_test.go` + 内存桩）— *Catches* 编排分支、`skipTouch`、`200ms` 刷新降级、读错透传与脱敏 DTO；*Misses* 真实 PG 锁语义。
  - Seam 2：真 PG16 迁移与 `CLIAuthRepository`（`migration_test.go`, `cli_auth_repository_test.go`）— *Catches* 并发单胜者、21 令牌 LRU 淘汰、常规刷新不改 `expires_at`、单索引清理与咨询锁；*Misses* HTTP 中间件与限流。
- **垂直切片（Red → Green）**：1. `TestMigration000005_RoundTripAndConstraints` → 2. 建单/查单/1-RTT CTE `Approve` & `Deny` → 3. 预检 + 1-RTT CTE `ConsumeAuthCodeAndCreateToken` + `EvictExcessCLITokens` → 4. `FindActiveCLITokenByHash` + 双分支 `TouchCLIToken` + `List`/`Revoke` + 双通道清理 → 5. `CLIAuthService` 全用例。
- **验收标准（DoD）**：`cd backend && go test -race ./internal/domain/auth/... ./internal/application/auth/... ./internal/infrastructure/persistence/postgres/... && go build ./cmd/server` 全绿。

### C03（[#30](https://github.com/yangsijie666/spotway/issues/30)）｜HTTP 双通道鉴权、64 分片有界限流、CLI 路由装配、有界清理与后端 E2E
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`C02 (#29)`
- **关联步骤**：`S16`–`S23`
- **覆盖接口**：7 条 `/api/v1/auth/cli/*` 路由 + 扩展 `POST /api/v1/auth/logout` + 全站 16 条既有受保护路由 Bearer 支持
- **目标与范围**：
  1. `response.go`（`S16`）：新增 `20009`（410 Expired）、`20010`（409 AlreadyHandled）、`20011`（400 GrantInvalid），两处 404 复用 `CodeNotFound (30001)`。
  2. `rate_limiter.go`（`S17`）：64 分片有界无指针 `ShardedRateLimiter`（上限 `16,384` = `256/片`，增量淘汰与低水位重建 map）、`extractClientIP`（`X-Edge-Client-IP` → `CF-Connecting-IP` → `RemoteAddr` + IPv6 `/64` 归一）、`WithIPRateLimit` 与 `WithGlobalRateLimit`。
  3. `auth_handler.go`（`S18`）+ `cli_auth_handler.go`（`S19`）：双通道 `RequireSession`/`RequireSessionNoTouch`（严禁非法 Bearer 回退 Cookie）、`RequireBrowserSession`、Bearer `Logout`、`WithCLIAuth(cliSvc)`；7 个 CLI 处理器直接挂在 `*AuthHandler`（不建 `CLIAuthHandler`）。
  4. `router.go`（`S20`）+ `cmd/server/main.go`（`S21`）：独立 `RequireSameOrigin(AllowedOrigin)`（拒空 `Origin` 与 `cross-site`）；挂载全部 7 条路由与收紧限流（`/start` IP 10/min + Global 120/min、`/token` IP 10/min、`/approve` & `/deny` User 10/min、`GET /requests` & `sessions` User 30/min，`logout`/`DELETE sessions` 走 `RequireSessionNoTouch`）；`runCleanupMode` 接入 `maxBatches=50` + `50ms` 批间让步。
  5. `cli_auth_handler_test.go`（`S22`）+ `e2e_test.go`（`S23`）：HTTP 安全边界与真 PG16 + PgBouncer + S3 全链路 E2E。
- **TDD 接缝（Seams）**：
  - Seam 1：`ShardedRateLimiter` / `extractClientIP` / `WithGlobalRateLimit` — *Catches* IPv6 `/64` 归并、>20k IP 注入桶数 `<= 16,384`、全局 120/min 熔断；*Misses* 多副本边缘聚合。
  - Seam 2：`NewRouter` + `*AuthHandler`（`cli_auth_handler_test.go`）— *Catches* 7 条路由契约、错误码、`RequireBrowserSession`、`RequireSameOrigin` 拒空 `Origin`、`RequireSessionNoTouch` 与非法 Bearer 不回退 Cookie；*Misses* 真实 PG/S3。
  - Seam 3：真 PG16 + PgBouncer + S3 E2E（`e2e_test.go`）— *Catches* 完整握手、Bearer 读写 Trip/Media、吊销即时失效、cleanup 零报错与既有 17 路由零回归。
- **垂直切片（Red → Green）**：1. `response.go` 错误码 → 2. `rate_limiter.go` 64 分片有界限流器与全局熔断 → 3. `auth_handler.go` 双通道与 Bearer `Logout` → 4. `cli_auth_handler.go` + `router.go` 独立 `RequireSameOrigin` → 5. `cmd/server/main.go` + `e2e_test.go`。
- **验收标准（DoD）**：`cd backend && go test -race ./... && go build ./cmd/server && go build ./cmd/invite` 全绿。

---

## 四、前端 `/cli-auth` 工单明细（Track F：`C04`–`C05`）

### C04（[#31](https://github.com/yangsijie666/spotway/issues/31)）｜前端 CLI 授权 API 契约与新增视图组件（`CliAuthorizeView` / `CliInvalidView` / `CliDeniedView`）
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：无（API 契约已锁定，可与 `C01 (#28)`、`C06 (#33)` 并行启动）
- **原型参考**：`.scratch/spotway-cli/prototype/spotway-cli-auth.html`（`CliAuthorizeView` L2200–2302、`CliInvalidView` L2304–2332、`CliDeniedView` L2334–2356、`NOTICES` & `INVALID_SPECS` L3042–3085）
- **目标与范围**：
  1. `frontend/src/lib/api.ts` + `api.test.ts`：新增 `API_ERROR_CODES`（`20009`/`20010`/`20011`）、`CliAuthRequestDTO`（仅 `expires_in_seconds`，无 `expires_at`）、`ApproveCliAuthResponseDTO`、`DenyCliAuthResponseDTO` 与 `spotwayApi.{getCliAuthRequest,approveCliAuthRequest,denyCliAuthRequest}`。
  2. `frontend/src/features/cli-auth/CliAuthorizeView.tsx`：复用 `TravelerAvatar` 与 BeUI `Button`；严格 4 行事实卡（`核对码` + `?` 受控气泡、`请求设备`、`本机回调`、`剩余有效` `MM:SS` 倒计时 `<=120s` warn / `<=60s` critical，归零回调 `onExpired`），不含已删去的「访问范围」行；审批提交态显示 `正在授权终端…` 并互斥禁用 `取消` 与 `切换账号`。
  3. `frontend/src/features/cli-auth/CliInvalidView.tsx`：3 态（`expired` / `used` / `missing`）逐字对齐原型文案 + `$ spotway auth login` 一键复制框（反馈 `已复制`）+ `前往标点旅行`。
  4. `frontend/src/features/cli-auth/CliDeniedView.tsx`：`已取消授权` / `未授权该设备访问，现在可以关闭此页面。` + `前往标点旅行`。
  5. `frontend/src/features/auth/OAuthErrorPill.tsx`：轻量支持 `dismissible?: boolean` 以支撑 `network_bootstrap` 常驻浮层，既有默认行为零回归。
- **TDD 接缝（Seams）**：
  - Seam 1：`frontend/src/lib/api.ts`（`api.test.ts`）— *Catches* 路径/方法、`credentials: "include"`、错误码解包。
  - Seam 2：`CliAuthorizeView` / `CliInvalidView` / `CliDeniedView`（`CliAuthViews.test.tsx`）— *Catches* 4 项事实渲染、气泡开闭与 Esc 关闭、倒计时色阶与归零、审批互斥禁用、3 态文案与复制交互。
- **垂直切片（Red → Green）**：1. `api.ts` + `api.test.ts` → 2. `CliInvalidView` → 3. `CliDeniedView` → 4. `CliAuthorizeView` → 5. `OAuthErrorPill` `dismissible` 支持。
- **验收标准（DoD）**：`cd frontend && npm run test && npm run lint && npm run build` 全绿。

### C05（[#32](https://github.com/yangsijie666/spotway/issues/32)）｜前端 `/cli-auth` 静态页面状态机集成（复用既有认证壳与视图）与静态导出验证
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`C04 (#31)`
- **目标与范围**：
  1. `frontend/src/app/cli-auth/page.tsx`：适配 `output: "export"` 静态导出，使用 `<Suspense fallback={<AuthBootLoading />}>` 包裹 `<CliAuthShell />`，避免 `useSearchParams()` 破坏 `npm run build`。
  2. `frontend/src/features/cli-auth/CliAuthShell.tsx` + `CliAuthShell.test.tsx`：复用 `AuthSplitShell`、`LoginView`（OAuth `redirect=/cli-auth?req=...`）、`WaitlistView`（原地核销后自动进入授权确认）、`AuthErrorView`（配常驻 `network_bootstrap` 浮层 + 重试），串联缺失 `req` 短路、`getMe`、加载请求 4 态、`approve`（200 跳 `redirect_url` / 410→expired / 409→used / 5xx→`cli_approve_failed` 浮层）、`deny`（200→`CliDeniedView` / 409→`used`）与 `切换账号`（`logout` 后原地保留 `req` 进 `LoginView`）。
  3. 确保 `/` 主工作区、`WorkspaceShell`、`EditorialTripShowcase` 与 `AppTopBar` 零改动。
- **TDD 接缝（Seams）**：
  - Seam 1：`CliAuthShell.test.tsx`（mock `spotwayApi` + 可注入 `onNavigate`）— *Catches* 全部 6 视图流转、核销原地续接、410/409/5xx 精确分支、切换账号保留 `req`；*Misses* 真实浏览器双主题像素与静态路由实测（`C10` 覆盖）。
- **垂直切片（Red → Green）**：1. 缺失 `req` 与未登录带 `redirect` 跳转 → 2. `waitlisted` 原地核销解锁与 `AuthErrorView` 重试 → 3. `active` 请求 4 态分发 → 4. `approve`/`deny`/倒计时归零/切换账号闭环 → 5. `app/cli-auth/page.tsx` `<Suspense>` 静态导出校验。
- **验收标准（DoD）**：`frontend/out` 成功导出 `/cli-auth` 静态页；`cd frontend && npm run test && npm run lint && npm run build` 全绿。

---

## 五、Rust CLI 与配套 Agent Skill 工单明细（Track R：`C06`–`C09`）

### C06（[#33](https://github.com/yangsijie666/spotway/issues/33)）｜Rust `cli/` 脚手架、`0600` 凭据存储、RFC 8252 本机回执页与 `auth` 命令组（移除 `redeem`）
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：无（可与 `C01 (#28)`、`C04 (#31)` 并行启动）
- **原型参考**：`.scratch/spotway-cli/prototype/spotway-cli-auth.html`（`CliCallbackView` L2563–2772）
- **目标与范围**：
  1. `cli/Cargo.toml` + `cli/src/{main.rs,cli.rs,credentials.rs,api.rs}`：搭建 Rust CLI（`clap`、`reqwest` rustls、`serde`/`serde_json`、`tokio`、`sha2`、`base64`、`rand`、`open`），提供 `--json`、`--server`/`SPOTWAY_SERVER`（默认 `https://spotway.app`）与确定性退出码（0/1/2/3）；凭据优先级 `SPOTWAY_TOKEN` > `0600` `~/.config/spotway/credentials.json`（`0700` 目录，支持 `SPOTWAY_CONFIG_DIR` 测试隔离），严禁日志回显令牌明文，5xx 不误删本地凭据。
  2. `cli/src/callback_page.rs` + `cli/src/auth/login.rs`：绑定 `127.0.0.1:0` `/callback` 环回服务 + PKCE S256 + `state` 常量时间校验 + 嵌入式 1:1 复刻原型浅/深双主题 `CliCallbackView` HTML（成功态 & 失败态，动态内容严格 HTML 转义防 XSS）。
  3. `cli/src/commands/auth.rs`：**`login`、`status`（别名 `me`）、`logout`、`sessions list`、`sessions revoke <session-id>`**（**显式不含 `auth redeem`**）。
- **TDD 接缝（Seams）**：
  - Seam 1：`credentials` 模块临时目录单测 — *Catches* `0700`/`0600` 权限、`SPOTWAY_TOKEN` 覆盖与异常文件容错。
  - Seam 2：`auth` 命令与环回握手集成测试（本地 mock HTTP server）— *Catches* PKCE S256 闭环、`state` 篡改拦截、回执 HTML 渲染与 XSS 转义、全部 5 个子命令及 `--json`、5xx 保凭据。
- **垂直切片（Red → Green）**：1. `Cargo.toml` + `credentials` → 2. `api` 客户端信封与错误处理 → 3. PKCE + 环回 `/callback` + 嵌入式 `CliCallbackView` HTML → 4. `auth login` 全流程 → 5. `auth status|me|logout|sessions list|sessions revoke`。
- **验收标准（DoD）**：不含 `auth redeem`；`cd cli && cargo test && cargo clippy --all-targets -- -D warnings && cargo build` 全绿。

### C07（[#34](https://github.com/yangsijie666/spotway/issues/34)）｜Rust CLI 行程与清单读写命令（`trip` / `day` / `item` 含 `backup` & `doc`、隐式乐观锁与坐标纠偏）
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`C06 (#33)`
- **目标与范围**：
  1. `cli/src/geo.rs`：GCJ-02 → WGS-84 逆转换（境外坐标直通），供 `--coord-system wgs84|gcj02` 静默转为 WGS-84 提交后端（后端自动离线推导 IANA 时区）。
  2. `cli/src/commands/{trip.rs,day.rs,item.rs}`：
     - `trip show|update`（**无 `trip export`、不暴露 `version`**，写前静默 `GET /api/v1/trip` 读取当前 `version` 提交）；
     - `day list|add|update|delete`（支持按 `Day 1..N` 序号或 UUID 定位）；
     - `item list|show|create|update|delete|backup add|remove|swap|doc show|set|append|toggle-todo`（覆盖 `GLOSSARY.md` 全五类与 `--json-input`；**不提供 `spotway place`**）。
- **TDD 接缝（Seams）**：
  - Seam 1：`geo::gcj02_to_wgs84` 纯单测 — *Catches* 国内地标 `< 5m` 误差与境外零偏移。
  - Seam 2：`trip`/`day`/`item` 集成测试（mock HTTP server）— *Catches* 静默拉取 `version`、五类字段组装、`backup swap` 整包互换、`doc toggle-todo` 与 `--json` 输出。
- **垂直切片（Red → Green）**：1. `models/trip.rs` + `geo.rs` → 2. `trip show|update` → 3. `day list|add|update|delete` → 4. `item list|show|create|update|delete` → 5. `item backup` & `item doc`。
- **验收标准（DoD）**：不含 `trip export`、`place`，不暴露 `version`；`cd cli && cargo test && cargo clippy --all-targets -- -D warnings && cargo build` 全绿。

### C08（[#35](https://github.com/yangsijie666/spotway/issues/35)）｜Rust CLI 排期核对、预算汇总、媒体与汇率命令（`schedule` / `budget` / `media` / `fx`）
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`C07 (#34)`
- **目标与范围**：
  1. `cli/src/domain/schedule.rs` + `commands/schedule.rs`：`schedule show|assign|unassign|check`（对齐 `frontend/src/domain/helpers.ts` 与 `GLOSSARY.md`：住宿多晚投影/角色、6 类单站异常、跨时区行程冲突、`batch-schedule` 静默带 `version`）。
  2. `cli/src/domain/budget.rs` + `commands/budget.rs`：`budget summary [--currency]`（仅计已安排项、住宿按总价/按每日分摊且退房日不分摊、多币种参考汇率折算、不混入 `per_capita`）。
  3. `cli/src/commands/media.rs`：`media upload|list|url|download`（10 MiB 前置校验；`download` 经无自动重定向获取预签名 `Location` 后，使用**无 `Authorization` 头的独立客户端**下载，杜绝令牌泄露给 S3/R2）。
  4. `cli/src/commands/fx.rs`：`fx rates|convert`。
- **TDD 接缝（Seams）**：
  - Seam 1：`domain/schedule` 与 `domain/budget` 纯算法单测 — *Catches* 住宿投影/分摊、跨午夜 `+1` 营业与休息日、跨时区冲突、多币种折算。
  - Seam 2：`schedule`/`budget`/`media`/`fx` 命令集成测试（mock HTTP server）— *Catches* `media download` 跨源严格剥离 `Authorization`、multipart 上传、`batch-schedule` 载荷与 `--json` 输出。
- **垂直切片（Red → Green）**：1. `domain/schedule.rs` → 2. `commands/schedule.rs` → 3. `domain/budget.rs` + `commands/budget.rs` → 4. `commands/media.rs` → 5. `commands/fx.rs`。
- **验收标准（DoD）**：`media download` 显式断言目标下载请求不含 `Authorization`；`cd cli && cargo test && cargo clippy --all-targets -- -D warnings && cargo build` 全绿。

### C09（[#36](https://github.com/yangsijie666/spotway/issues/36)）｜配套 Agent Skill（`skills/spotway/SKILL.md` + 本地软链）与 `AGENTS.md` / `cli/AGENTS.md` 规范
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`C08 (#35)`
- **目标与范围**：
  1. 按 `/writing-for-agents` 规范编写 `skills/spotway/SKILL.md`（覆盖全部 8 组命令与 `--json` 用法、本地 Agent 自搜 POI → 坐标直传流程、退出码 3 重登恢复与凭据保密红线；不含已移除的 `auth redeem` / `trip export` / `place` / `version`）。
  2. 创建符号链接 `~/.agents/skills/spotway` → `<repo>/skills/spotway` 并验证可读。
  3. 新增精炼的 `cli/AGENTS.md` 并更新根目录 `AGENTS.md`（新增 `cli/` 验证门禁与指向 `cli/AGENTS.md` 的一行入口）。
- **验收标准（DoD）**：`skills/spotway/SKILL.md` 与真实 `spotway --help` 逐命令核对一致；软链有效；`AGENTS.md` 与 `cli/AGENTS.md` 符合 `/writing-for-agents` 精炼原则。

---

## 六、全栈联调与验收收口工单（Track E：`C10`）

### C10（[#37](https://github.com/yangsijie666/spotway/issues/37)）｜全栈联调（Go + Worker + Next.js + Rust CLI）、真实浏览器视觉验收与四端门禁收口
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`C03 (#30)`, `C05 (#32)`, `C09 (#36)`
- **目标与范围**：
  1. 真环境全栈跑通 `docker compose up -d && make db-migrate` → `spotway auth login` → 浏览器 `/cli-auth`（覆盖未登录 OAuth 回跳、排队核销续接、授权确认）→ `127.0.0.1:<port>/callback` 回执 → `0600` 凭据落盘 → 8 组命令全链路实测 → `cmd/server -mode=cleanup` 清理验证。
  2. 真实浏览器双主题（浅/深）+ 双视口（`1440×900` / `390×844`）对照只读原型 `.scratch/spotway-cli/prototype/spotway-cli-auth.html` 核验 `/cli-auth` 与 `127.0.0.1:<port>/callback`，并确认 `/` 主工作区与 `AppTopBar` 零回归。
  3. 四端验证门禁全绿：
     - `cd backend && go test -race ./... && go build ./cmd/server && go build ./cmd/invite`
     - `cd deploy/cloudflare-edge && npm test`
     - `cd frontend && npm run test && npm run lint && npm run build`
     - `cd cli && cargo test && cargo clippy --all-targets -- -D warnings && cargo build --release`
  4. 确认 `.scratch/` 未被 `git add` 或提交到仓库，分支 `feat/spotway-cli` 干净可提 PR。
