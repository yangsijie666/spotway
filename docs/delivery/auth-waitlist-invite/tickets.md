# SpotWay 登录页视觉改造与排队 / 邀请码准入 · 开发工单拆解

本清单将已敲定的后端技术方案（[source.md](../../tech-design/waitlist-invite-backend/source.md) / [agent.md](../../tech-design/waitlist-invite-backend/agent.md) 的 `S1`–`S25`）与已定稿的产品原型页面结构树（`.scratch/auth-waitlist/prototype/app/src/trees/auth/*`）拆解为 **8 张可独立 TDD 交付的垂直切片工单（`W01`–`W08`）**，并已同步建立为 GitHub Epic [#2](https://github.com/yangsijie666/spotway/issues/2) 的原生 Sub-Issues（`#8`–`#15`）及原生 `blocked_by` 依赖。

---

## 一、工单依赖拓扑与并行路径

```mermaid
flowchart LR
  W01["W01 (#8)<br/>000004 低锁迁移、连接池与认证域模型"]
  W02["W02 (#9)<br/>PG 高并发核销仓储、CLI 仓储与应用服务"]
  W03["W03 (#10)<br/>HTTP 准入中间件、核销接口与 13 路由拦截"]
  W04["W04 (#11)<br/>邀请码运维 CLI 与 Makefile 构建"]

  W05["W05 (#12)<br/>前端 api.ts 协议层与品牌视觉基础元件"]
  W06["W06 (#13)<br/>左右分栏认证壳与三态视图"]
  W07["W07 (#14)<br/>WorkspaceShell 排队状态机集成"]

  W08["W08 (#15)<br/>全栈联调、真实环境验收与双端门禁"]

  W01 --> W02
  W02 --> W03
  W02 --> W04

  W05 --> W06
  W06 --> W07

  W03 --> W08
  W04 --> W08
  W07 --> W08
```

- **关键路径**：`W01 (#8) → W02 (#9) → W03 (#10) → W08 (#15)`（后端主链路）与 `W05 (#12) → W06 (#13) → W07 (#14) → W08 (#15)`（前端主链路）。
- **最大并行度**：
  - 第 1 波（开局无阻塞）：**后端 `W01 (#8)`** 与 **前端 `W05 (#12)`** 可立即并行启动；
  - 第 2 波：`W02 (#9)` 完成后，**`W03 (#10)`** 与 **`W04 (#11)`** 可并行推进；前端沿 `W05 → W06 → W07` 独立闭环。

---

## 二、全量覆盖映射校验（零遗漏）

### 后端实施步骤映射（25 / 25）

| 工单 | GitHub Issue | 对应 `agent.md` 步骤 | 覆盖表 / 接口 / 基础设施 |
| :--- | :---: | :--- | :--- |
| `W01` | [#8](https://github.com/yangsijie666/spotway/issues/8) | `S1`, `S2`, `S3`, `S4`, `S5`, `S6`, `S7`, `S8`, `S9`, `S20`, `S22` | `users.activated_at`、`invite_codes`（`fillfactor=70`）、`invite_redemptions`（`user_id` 主键）；`config.go` / `db.go` / `docker-compose.yml` 1,000 并发校准；`domain/auth` 单时间戳模型与双仓储接口拆分 |
| `W02` | [#9](https://github.com/yangsijie666/spotway/issues/9) | `S10`, `S11`, `S12`, `S13`, `S21`, `S23` | `auth_repository.go`（保留建档默认行程）、`invite_repository.go`（无锁快检 + 单条可写 CTE + `unnest` + `LATERAL LIMIT 3`）、`service.go`（修复 `AuthenticateSession` 透传故障 + 零锁短路）、`invite_admin_service.go` |
| `W03` | [#10](https://github.com/yangsijie666/spotway/issues/10) | `S14`, `S15`, `S16`, `S24`, `S25` | `GET /api/v1/auth/me`、`POST /api/v1/auth/logout`（放行排队）、`POST /api/v1/auth/invite/redeem`（`{"access_status":"active"}` + 每用户 10 次/分限流）、全部 13 个工作区路由（含 `GET /api/v1/media/{mediaId}`）未激活返 JSON `403/20005` |
| `W04` | [#11](https://github.com/yangsijie666/spotway/issues/11) | `S17`, `S18`, `S19` | `backend/cmd/invite`（`create`/`list`/`revoke`，固定 `maxConns=1`、`--count 1000`、`--limit 200`）与 `Makefile` 迁移/构建目标 |

### 原型页面结构树映射（100% 对齐 `.scratch/auth-waitlist/prototype/app/src/`）

| 工单 | GitHub Issue | 原型源路径（`.scratch/auth-waitlist/prototype/app/src/`） | 生产落位（`frontend/src/`） |
| :--- | :---: | :--- | :--- |
| `W05` | [#12](https://github.com/yangsijie666/spotway/issues/12) | `trees/auth/BrandWordmark.tsx`, `trees/auth/TravelerAvatar.tsx`, `styles.css`（动效 keyframes 与 reduced-motion） | `src/lib/api.ts`, `src/components/BrandLogo.tsx`, `src/features/auth/TravelerAvatar.tsx`, `src/app/globals.css` |
| `W06` | [#13](https://github.com/yangsijie666/spotway/issues/13) | `trees/auth/AuthSplitShell.tsx`, `trees/auth/EditorialTripShowcase.tsx`, `trees/auth/LoginView.tsx`, `trees/auth/WaitlistView.tsx`, `trees/auth/AuthErrorView.tsx`, `mock/authPrototypeData.ts`（仅 `SHOWCASE_TRIP` 与 `OAUTH_ERROR_COPY`） | `src/features/auth/AuthSplitShell.tsx`, `src/features/auth/EditorialTripShowcase.tsx`, `src/features/auth/LoginView.tsx`, `src/features/auth/WaitlistView.tsx`, `src/features/auth/AuthErrorView.tsx`, `src/features/auth/showcaseData.ts` |
| `W07` | [#14](https://github.com/yangsijie666/spotway/issues/14) | `App.tsx`（认证门禁状态机与错误提示流转，**不含**原型预览抽屉） | `src/features/shell/WorkspaceShell.tsx`, `src/features/shell/WorkspaceShell.test.tsx` |
| `W08` | [#15](https://github.com/yangsijie666/spotway/issues/15) | 整体双主题/双视口全链路验收（`WorkspacePlaceholder.tsx` 对应既有未改动工作区） | 端到端联调、真实浏览器视觉核验与双端构建/测试门禁 |

> **显式排除项（不迁入生产）**：原型中的 `trees/workspace/WorkspacePlaceholder.tsx`（仅占位，生产直接沿用既有 `WorkspaceShell` 工作区界面）、`App.tsx` 右上角「原型预览」控制抽屉、`mock/authPrototypeData.ts` 中的 `DEMO_ACCOUNTS` 与 `DEMO_INVITE_CODES`。

---

## 三、后端工单明细（Track B：`W01`–`W04`）

### W01（[#8](https://github.com/yangsijie666/spotway/issues/8)）｜数据库低锁迁移 `000004`、1,000 并发连接池校准与认证域核心模型
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：无
- **关联步骤**：`S1`, `S2`, `S3`, `S4`, `S5`, `S6`, `S7`, `S8`, `S9`, `S20`, `S22`
- **目标与范围**：
  1. `backend/migrations/000004_add_invite_codes_and_user_access.{up,down}.sql`：
     - 不加外层 `BEGIN/COMMIT`，顶部 `SET lock_timeout = '3s'`、末尾 `RESET lock_timeout`；
     - 独立语句纯元数据瞬时加列 `ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ`（单一事实源，无 `access_status` 列，无跨列 `CHECK`，无 `idx_users_waitlisted_created`）；
     - 独立 `DO` 块以 `to_regclass(format('%I.invite_codes', current_schema())) IS NULL` 作为一次性守卫回填历史存量用户 `UPDATE users SET activated_at = COALESCE(created_at, NOW()) WHERE activated_at IS NULL`（重跑安全，绝不误激活后续新注册排队用户）；
     - 新建 `invite_codes`（`WITH (fillfactor = 70)`、`uq_invite_codes_code`、`max_uses >= 1`、`0 <= used_count <= max_uses`，不含 `updated_at` 与 `idx_invite_codes_created_at`）；
     - 新建独立表 `invite_redemptions`（直接以 `user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE`、`invite_code_id UUID NOT NULL REFERENCES invite_codes(id) ON DELETE RESTRICT`、`redeemed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()` 及 `idx_invite_redemptions_code_redeemed (invite_code_id, redeemed_at DESC)`）。
  2. 连接池与容器基线：`config.go`（`PG_POOL_MAX_CONNS` 默认 `25`）、`db.go`（回落 `25`、`MinConns = min(int32(4), maxConns)`、`MaxConnLifetimeJitter = 5 * time.Minute`）、`docker-compose.yml`（挂载 `000004`、PG 启动参数 `-c statement_timeout=5s -c lock_timeout=2s -c idle_in_transaction_session_timeout=10s`、PgBouncer `DEFAULT_POOL_SIZE: 40`）。
  3. 认证域纯 Go 模型（`internal/domain/auth/`）：
     - `errors.go`：仅增 4 个哨兵错误 `ErrInviteCodeInvalid`、`ErrInviteCodeUnavailable`、`ErrInviteCodeNotFound`、`ErrInviteCodeConflict`（不增死错误 `ErrInviteRequired`，不拆 3 类不可用错误）；
     - `entity.go`：字符串常量 `AccessStatusWaitlisted = "waitlisted"`、`AccessStatusActive = "active"`；`User` 仅新增 `activatedAt *time.Time`，提供 `ActivatedAt()`、`IsActive()`、`AccessStatus()`、`Activate(at)`；`NewUser` 默认 `nil`，`RehydrateUser` 新增 `activatedAt *time.Time` 参数；
     - `invite.go`：`InviteCodeStatus`（`active`/`exhausted`/`expired`/`revoked`）、`InviteCode`（无 `updatedAt`）、`InviteCodeListFilter`、`InviteCodeSummary`（含 `RecentRedeemers []string`）、`NormalizeInviteCode`、`GenerateRandomInviteCode`（`crypto/rand` + 31 字符去歧义字符集 `SPOT-XXXX-XXXX`）、`NewInviteCode`、`RehydrateInviteCode`、`ValidateRedeemableAt`（返 `ErrInviteCodeUnavailable`）与 `StatusAt`；
     - `repository.go`：在线 `AuthRepository` 保持既有 6 个方法不变（保留 `UpsertUserByOAuthIdentityWithDefaultTrip`），仅增 `RedeemInviteCode(ctx, userID, normalizedCode) error`；拆分独立离线接口 `InviteAdminRepository`。
- **TDD 接缝（Seams）**：
  - Seam 1：`internal/domain/auth` 导出构造与行为方法（`entity_test.go`）
    - *Catches*：单时间戳状态派生、UTC 拷贝、去歧义随机码不含 `0/O/1/I/L`、归一化字符边界、`ValidateRedeemableAt` 统一返 `ErrInviteCodeUnavailable` 与 `StatusAt` 四态精确判定。
    - *Misses*：PostgreSQL 行锁与 SQL 约束。
  - Seam 2：真 PG16 隔离 schema 双向迁移与二次重跑测试（`migration_test.go`）
    - *Catches*：存量回填 `activated_at` 非空、二次重跑不误激活新插入的 `waitlisted` 用户、`fillfactor=70`、各类 `CHECK`/外键/主键约束与 `.down.sql` 完整回滚。
    - *Misses*：生产高并发下的锁排队行为。
- **垂直切片（Red → Green）**：
  1. `000004.{up,down}.sql` 升级、重跑幂等与回滚测试 → 2. `config.go` / `db.go`（含 `MinConns` 夹紧）/ `docker-compose.yml` → 3. `User.activatedAt` 状态派生与 `RehydrateUser` 适配 → 4. `invite.go` 归一化、高熵随机码与状态方法 → 5. `repository.go` 双仓储接口拆分。
- **验收标准（DoD）**：`TestMigration000004_RoundTripAndConstraints` 与 `internal/domain/auth` 单测全绿，且仓库可编译通过。

---

### W02（[#9](https://github.com/yangsijie666/spotway/issues/9)）｜PostgreSQL 高并发邀请码核销仓储、离线运营仓储与应用服务
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`W01 (#8)`
- **关联步骤**：`S10`, `S11`, `S12`, `S13`, `S21`, `S23`
- **目标与范围**：
  1. `auth_repository.go`：保留 `UpsertUserByOAuthIdentityWithDefaultTrip` 默认 1 天行程幂等初始化不变，仅在 3 个用户读写 SQL 中增补 `u.activated_at` 扫描并传入 `RehydrateUser`（新用户默认 `NULL`，已激活老用户命中身份或邮箱冲突时保留原 `activated_at`）。
  2. `invite_repository.go`：
     - `RedeemInviteCode(ctx, userID, normalizedCode) error`：写前无锁只读快查过滤不存在/失效码（0 写事务 0 锁）→ `BEGIN` + `SET LOCAL lock_timeout = '2s'` → `SELECT activated_at FROM users WHERE id = $1 FOR NO KEY UPDATE`（非空直接提交幂等返回 `nil`）→ 单条可写 CTE 以数据库 `NOW()` 原子递增 `invite_codes.used_count`、插入 `invite_redemptions (user_id, invite_code_id, redeemed_at)` 并回填 `users.activated_at` / `updated_at`（未命中返 `ErrInviteCodeUnavailable`）；不触碰 `trips`/`trip_days`。
     - `InviteAdminRepository`：`CreateInviteCodes`（单条 `unnest` 批量 `INSERT`，`23505` 映射 `ErrInviteCodeConflict`）、`ListInviteCodes`（SQL 按 DB `NOW()` 筛状态 + `ORDER BY ic.id DESC LIMIT` 默认 50 上限 200 + 有界 `LEFT JOIN LATERAL (... ORDER BY ir.redeemed_at DESC LIMIT 3)` 读取最近核销邮箱）、`RevokeInviteCode`（`SET revoked_at = COALESCE(revoked_at, NOW())`）。
  3. `application/auth/service.go`：`UserDTO` 仅增 `AccessStatus string \`json:"access_status"\``（不透出 `activated_at`）；修复 `AuthenticateSession` 仅将明确认证错误归一 `ErrUnauthorized` 而把 DB/PgBouncer 故障原样上抛；新增 `RedeemInviteResult{AccessStatus string}` 与带 `user.IsActive()` 零锁短路的 `RedeemInviteCode(ctx, user, rawCode)`（将 `ErrInviteCodeNotFound` 归一 `ErrInviteCodeInvalid`）。
  4. `application/auth/invite_admin_service.go`：新建轻量 `InviteAdminService`（仅依赖 `InviteAdminRepository`，无 OAuth 客户端），实现 `CreateInviteCodes`（`--count 1..1000`、自定义码与 `count > 1` 互斥、随机码冲突最多补齐重试 5 次）、`ListInviteCodes`（默认 50 上限 200）、`RevokeInviteCode`。
- **TDD 接缝（Seams）**：
  - Seam 1：`application/auth` 公开用例（`service_test.go`，内存 `AuthRepository` 与 `InviteAdminRepository` 桩）
    - *Catches*：`AuthenticateSession` 不吞基础设施错误、`UserDTO` 不含 `activated_at`、`RedeemInviteCode` 已激活零锁短路（仓储 0 调用）与 `NotFound → Invalid` 归一、`InviteAdminService` 批建边界与冲突补齐重试。
    - *Misses*：真 PG16 事务并发竞争。
  - Seam 2：真 PG16 仓储集成测试（`invite_repository_test.go`）
    - *Catches*：5 并发 goroutine 争抢 `max_uses=1` 码严格 1 成功 4 失败零死锁、同用户并发双发仅扣 1 次配额、已激活重调零扣减、`unnest` 批建、`LATERAL LIMIT 3` 邮箱摘要、吊销码不影响已激活老用户。
    - *Misses*：HTTP 中间件与限流。
- **垂直切片（Red → Green）**：
  1. `auth_repository.go` 读写 `u.activated_at` 且既有测试全绿 → 2. `AuthenticateSession` 故障透传与精简 `UserDTO` → 3. `invite_repository.go` 无锁快检 + 单条可写 CTE + 并发竞争集成测试 → 4. `Service.RedeemInviteCode` 零锁短路与防枚举映射 → 5. `InviteAdminRepository` 与 `InviteAdminService`。
- **验收标准（DoD）**：`cd backend && go test -race ./internal/domain/auth/... ./internal/application/auth/... ./internal/infrastructure/persistence/postgres/...` 全绿。

---

### W03（[#10](https://github.com/yangsijie666/spotway/issues/10)）｜HTTP 准入中间件、核销接口与全 13 业务路由拦截
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`W02 (#9)`
- **关联步骤**：`S14`, `S15`, `S16`, `S24`, `S25`
- **覆盖接口**：`GET /api/v1/auth/me`、`POST /api/v1/auth/logout`、`POST /api/v1/auth/invite/redeem`、`GET /api/v1/trip`、`GET /api/v1/media/{mediaId}` 及全部 13 个工作区业务路由
- **目标与范围**：
  1. `response.go`：注册 `CodeInviteRequired=20005 (403)`、`CodeInviteCodeInvalid=20006 (400)`、`CodeInviteCodeUnavailable=20007 (400)` 及 `writeDomainError` 映射（保留 `401/20001` 与 `500/10500` 边界）。
  2. `auth_handler.go`：修复 `RequireSession` 改走 `writeDomainError(w, err)`（DB 故障返 `500/10500`）；新增 `RequireActiveUser` 中间件；`Me` 返回精简 `UserDTO`；`Logout` 对排队用户放行；新增 `RedeemInvite`（`MaxBytesReader(4096)`，成功返 `{"access_status":"active"}`）。
  3. `router.go`：注册 `POST /api/v1/auth/invite/redeem`（`RequireSession` → `WithUserRateLimit(10)`，保持认证后每用户限流，不改 `rate_limiter.go`）；保留 `me`/`logout` 仅走 `RequireSession`；升级 `requireAuth` 串联 `RequireSession` 与 `RequireActiveUser` 覆盖全部 13 个业务路由（含正常态 `302` 的 `GET /api/v1/media/{mediaId}` 在未激活态返回 JSON `403/20005`）。
  4. `auth_handler_test.go` 与 `e2e_test.go`：更新内存 `AuthRepository` 并补齐处理器与全链路测试。
- **TDD 接缝（Seams）**：
  - Seam 1：`auth_handler_test.go`（HTTP 处理器与响应映射单测）
    - *Catches*：`RequireSession` 区分 `401/20001` 与 `500/10500`、`me` 不含 `activated_at`、`logout` 放行排队、`redeem` 返回 `{"access_status":"active"}` 与 `20006/20007/10002`、`media/{mediaId}` 拦截返 JSON `403/20005`。
    - *Misses*：真实数据库事务。
  - Seam 2：`e2e_test.go`（`NewRouter` 全路由集成）
    - *Catches*：OAuth 建档进入 `waitlisted`（已含默认 Day 1 行程）→ 13 业务路由拦截 `403/20005` → 排队态可退出 → 核销有效码后同会话直通 `GET /api/v1/trip`。
    - *Misses*：真实浏览器交互。
- **垂直切片（Red → Green）**：
  1. `response.go` 新增 3 个业务码与错误映射 → 2. `RequireSession` 透传 `500/10500` 与 `GET /auth/me` 精简字段 → 3. `RequireActiveUser` + `router.go` 13 路由拦截与 `logout` 放行 → 4. `RedeemInvite` + `WithUserRateLimit(10)` → 5. `TestWaitlistRedeemAndTripAccessE2E`。
- **验收标准（DoD）**：`cd backend && go test -race ./... && go build ./cmd/server` 全绿。

---

### W04（[#11](https://github.com/yangsijie666/spotway/issues/11)）｜邀请码运维命令行工具 `backend/cmd/invite` 与构建脚本
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`W02 (#9)`（可与 `W03 (#10)` 并行）
- **关联步骤**：`S17`, `S18`, `S19`
- **目标与范围**：
  1. `backend/cmd/invite/main.go`：读取 `config.Load().DatabaseURL`、忽略 `PG_POOL_MAX_CONNS`，硬编码 `postgres.NewPool(ctx, cfg.DatabaseURL, 1)` + 10 秒上下文超时装配 `InviteAdminService`；实现 `create`（`--count 1..1000`、`--max-uses`、`--expires-in` 解析 `72h`/`30d`、`--code`、`--note`、`--json`）、`list`（`--status`、`--limit` 默认 50 上限 200、`--json`，`text/tabwriter` 对齐展示核销计数与最近核销邮箱摘要）与 `revoke`（`--code`、`--json`）。
  2. `backend/cmd/invite/main_test.go`：基于内存 `InviteAdminRepository` 隔离测试全部子命令参数边界、非零退出码与表格/JSON 输出。
  3. `Makefile`：`db-migrate` 按序追加 `000004_add_invite_codes_and_user_access.up.sql`；新增 `build-invite` 编译 `backend/bin/spotway-invite` 并挂入 `build`。
- **TDD 接缝（Seams）**：
  - Seam 1：`parseExpiresIn` / `runCreate` / `runList` / `runRevoke`（内存 `InviteAdminRepository` + `bytes.Buffer`）
    - *Catches*：`30d` 解析、`--count 1000` / `--limit 200` 边界、自定义码与 `count > 1` 互斥、非零退出码、表格与 `--json` 双格式输出。
    - *Misses*：真实数据库与 `Makefile` Shell 调用。
- **垂直切片（Red → Green）**：
  1. `parseExpiresIn` → 2. `runCreate` → 3. `runList` → 4. `runRevoke` → 5. `main` 单连接装配与 `Makefile`。
- **验收标准（DoD）**：`cd backend && go test -race ./cmd/invite/... && go build ./cmd/invite` 全绿，`make build` 产出 `backend/bin/spotway-invite`。

---

## 四、前端工单明细（Track F：`W05`–`W07`）

### W05（[#12](https://github.com/yangsijie666/spotway/issues/12)）｜前端协议层扩展（`api.ts` 准入与核销）与品牌视觉基础元件
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：无（API 契约已在 `source.md` 锁定，可与后端 `W01` 并行启动）
- **原型参考**：`trees/auth/BrandWordmark.tsx`, `trees/auth/TravelerAvatar.tsx`, `styles.css`（动效 keyframes）
- **目标与范围**：
  1. `frontend/src/lib/api.ts`：新增 `API_ERROR_CODES`（`INVITE_REQUIRED: 20005`、`INVITE_CODE_INVALID: 20006`、`INVITE_CODE_UNAVAILABLE: 20007`）；在 `ApiError` 新增 `isInviteRequired()`、`isInviteCodeInvalid()`、`isInviteCodeUnavailable()`、`isRateLimited()`；新增 `AccessStatus = "waitlisted" | "active"` 与 `AuthUserDTO.access_status`（不含 `activated_at`）；新增 `spotwayApi.redeemInviteCode(code)`（`POST /api/v1/auth/invite/redeem`，返回 `{ access_status: "active" }`）。
  2. `frontend/src/components/BrandLogo.tsx`：遵守 `frontend/AGENTS.md` 统一收口原则，在不破坏既有 `<BrandLogo />` 调用的前提下，提供清晰无裁切的 M1-C 双语横标（`viewBox="0 0 248 96"`，不裁切 A2 定位针顶弧，中文字「标点旅行」清晰可读）并支持 `tone?: "auto" | "on-dark"`。
  3. `frontend/src/features/auth/TravelerAvatar.tsx`：暖珊瑚细环（`#E85D3F`）+ 真实头像 URL（加载失败自动降级）+ 暖纸首字兜底。
  4. `frontend/src/app/globals.css`：追加 `@keyframes sw-compass-rotate`、`@keyframes sw-dash-crawl`、`.sw-compass-spin`、`.sw-dash-flow`、`.sw-dash-flow-slow` 及 `prefers-reduced-motion` 降级规则（不改写工作区 `.dark` 全局底色）。
- **TDD 接缝（Seams）**：
  - Seam 1：`frontend/src/lib/api.ts`（`api.test.ts`，mock `fetch`）
    - *Catches*：`getMe()` 解析 `access_status`、`redeemInviteCode` 请求负载与返回、`ApiError` 全部新增错误码辅助判定。
    - *Misses*：浏览器真实 Cookie 与跨域。
  - Seam 2：`BrandLogo` / `TravelerAvatar` 组件渲染测试
    - *Catches*：`tone="on-dark"` 与 `"auto"` 双模式渲染、`TravelerAvatar` 真实头像/图片失败降级/首字三分支。
    - *Misses*：像素级 SVG 视觉。
- **垂直切片（Red → Green）**：
  1. `api.ts` 错误码与 `ApiError` 判定 → 2. `AuthUserDTO.access_status` 与 `redeemInviteCode` → 3. `BrandLogo.tsx` 清晰无裁切 M1-C 与 `on-dark` → 4. `TravelerAvatar.tsx` 与 `globals.css` 制图动效。
- **验收标准（DoD）**：`cd frontend && npm run test && npm run lint && npm run build` 全部通过。

---

### W06（[#13](https://github.com/yangsijie666/spotway/issues/13)）｜左右分栏编辑风认证壳与右侧三态视图（登录 / 排队 / 异常）
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`W05 (#12)`
- **原型参考**：`trees/auth/{AuthSplitShell,EditorialTripShowcase,LoginView,WaitlistView,AuthErrorView}.tsx` 与 `mock/authPrototypeData.ts`（仅 `SHOWCASE_TRIP`、`OAUTH_ERROR_COPY`）
- **目标与范围**：
  1. `AuthSplitShell.tsx`：统一外画布（深色模式局部作用域 `#0B0C0F` 底 + `#14161C` 卡片，不污染工作区 `#151515`）+ 左侧 `rounded-[28px]` 圆角画框式画板；移动端单列顶栏展示清晰 `BrandLogo`；右下角不重复放置「SpotWay · 标点旅行」页脚。
  2. `EditorialTripShowcase.tsx`：旋转罗盘、微光大地航线、滑行纸飞机光标、视差与 5 枚原生模切旅行贴纸（复用 `MagneticStickerAddButton.tsx` 的 `CategoryStickerGlyph`），点击贴纸或站点行可切换「京都秋日行 · Day 1」4 站高亮；底部固定标语 **`标出每一处向往，点亮每一程风景。`**；全动效遵守 `useReducedMotion()`。
  3. `LoginView.tsx`：鸟居 + 拉面贴纸；主标题 **`登录账号`**；副标题 **`从这里，继续你的下一程。`**；垂直可扩展登录按钮栈（当前「使用 GitHub 登录」）；零登录前劝退/内测文案；渠道中立 OAuth 异常 `BeAlert`。
  4. `WaitlistView.tsx`：登机牌贴纸；主标题 **`你已在排队名单中`**；副标题 **`名额开放后，我们会第一时间通过邮箱通知你。`**；账号条（`TravelerAvatar` + 昵称 + 邮箱 + 内联 `退出登录`）；分隔线 **`已有邀请码？`**；BeUI `Input`（自动转大写、去首尾空白、空输入提示 `请输入邀请码`）+ **`立即解锁进入`**；零「内测」措辞、零圆点徽章、零排队位次。
  5. `AuthErrorView.tsx`：`暂时无法连接服务` + `BeAlert` + `重新加载` 按钮。
- **TDD 接缝（Seams）**：
  - Seam 1：`frontend/src/features/auth/__tests__/AuthViews.test.tsx`（Vitest + Testing Library + `userEvent`）
    - *Catches*：贴纸点击联动站点 `aria-selected`、登录页文案与无内测字样、`BeAlert` 异常提示、排队页空输入拦截/自动大写提交/错误展示/退出回调、异常页重试回调。
    - *Misses*：真实浏览器深浅主题像素对比与动画流畅度。
- **垂直切片（Red → Green）**：
  1. `AuthSplitShell` + `EditorialTripShowcase`（含贴纸联动与定稿标语）→ 2. `LoginView` → 3. `WaitlistView` → 4. `AuthErrorView`。
- **验收标准（DoD）**：`cd frontend && npm run test && npm run lint && npm run build` 全绿，所有组件标注 `'use client'`，零原型预览抽屉与假账号残留。

---

### W07（[#14](https://github.com/yangsijie666/spotway/issues/14)）｜`WorkspaceShell` 排队准入状态机集成与错误分支闭环
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`W06 (#13)`
- **原型参考**：`App.tsx` 认证门禁路由逻辑
- **目标与范围**：
  1. `WorkspaceShell.tsx`：
     - `AuthState` 扩为 `"loading" | "authenticated" | "waitlisted" | "unauthenticated" | "error"`；
     - `bootstrap()`：调用 `spotwayApi.getMe()`；`access_status !== "active"` 时直接进 `waitlisted` 且**跳过 `hydrateWorkspace()`**；`401/20001` 进 `LoginView`；`403/20005` 进 `WaitlistView`；`500/10500` 或网络故障进 `AuthErrorView`（保留重试，绝不误踢回登录页）；
     - `handleApiError()` 增加 `isInviteRequired()` 兜底切 `waitlisted`；
     - 新增 `handleRedeemInviteCode(normalizedCode)`：调用 `spotwayApi.redeemInviteCode`，成功即刻 `hydrateWorkspace()` 切 `authenticated` + Toast `邀请码验证通过，欢迎使用标点旅行`；失败按 `20006`/`20007`/`10002`/`20001`/`10500` 精确分流；
     - `WaitlistView` 内联 `退出登录` 调 `spotwayApi.logout()` 回 `LoginView` + Toast `已退出登录`；
     - 替换旧内联 `.sw-auth-screen` / `.sw-auth-card` 为 `AuthSplitShell` 三态组合，并将 `OAUTH_ERROR_COPY` 替换为渠道中立文案。
  2. `WorkspaceShell.test.tsx`：既有测试补齐 `access_status: "active"`，新增 `waitlisted` 零调 `getTrip`、核销成功与各错误码、排队退出、`500/10500` 进 `AuthErrorView` 重试、`403/20005` 兜底等全量状态机用例。
  3. 清理 `globals.css` 中不再引用的旧 `.sw-auth-screen` / `.sw-auth-card` 占位样式。
- **TDD 接缝（Seams）**：
  - Seam 1：`WorkspaceShell.test.tsx`（mock `spotwayApi` 模块）
    - *Catches*：全部 5 种 `AuthState` 迁移、`waitlisted` 零调工作区接口、核销全错误码中文映射与成功直通、`logout` 回登录页、`500` 不清会话并可重试、既有工作区零回归。
    - *Misses*：真实前后端 Cookie 跨域联调。
- **垂直切片（Red → Green）**：
  1. 适配既有测试 `access_status: "active"` 并替换登录/异常态外壳 → 2. `waitlisted` 分支跳过 `hydrateWorkspace()` → 3. `handleRedeemInviteCode` 全错误码与成功直通 → 4. 排队退出、`403/20005` 兜底与清理旧登录样式。
- **验收标准（DoD）**：`cd frontend && npm run test && npm run lint && npm run build` 全部通过。

---

## 五、联调与收口工单（Track E：`W08`）

### W08（[#15](https://github.com/yangsijie666/spotway/issues/15)）｜全栈联调、真实环境验收与双端验证门禁收口
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`W03 (#10)`, `W04 (#11)`, `W07 (#14)`
- **目标与范围**：
  1. `docker compose up -d` 冷启动 PG16（含 `000004` 与超时参数）+ PgBouncer（`DEFAULT_POOL_SIZE=40`），连续执行两次 `make db-migrate` 验证重跑幂等不误激活排队用户。
  2. 实库验证 `backend/bin/spotway-invite` 的 `create`、`list`（含核销邮箱摘要）、`revoke`（已激活老用户不受影响）。
  3. 真实浏览器双主题（浅/深）+ 双视口（`1440×900` / `390×844`）走查：新版登录页 → OAuth 登录进排队页（直调 `/api/v1/trip` 与 `/api/v1/media/{id}` 确认返回 JSON `403/20005`）→ 排队态退出 → 重新登录测试错误码/失效码/有效码核销 → 无重登直通工作区显示默认 Day 1 行程 → 故障态 `AuthErrorView` 重试。
  4. 强制双端验证门禁全绿：
     - `cd backend && go test -race ./... && go build ./cmd/server && go build ./cmd/invite`
     - `cd frontend && npm run test && npm run lint && npm run build`
  5. 确认 `.scratch/` 原型草稿目录未被误提交到 `main`。
