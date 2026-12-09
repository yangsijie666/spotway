---
feature: SpotWay 排队与邀请码准入后端
complexity:
  level: Medium
  breakdown:
    backend: "8-12h"
    testing: "4-6h"
    total: "12-18h"
audience: [human, agent]
---

## Overview
本方案在 SpotWay 既有 Go 领域驱动设计（DDD，Domain-Driven Design）认证上下文中引入基于单时间戳事实源的账号排队准入与邀请码核销机制，面向至少 1,000 名并发读写用户与多副本横向扩展部署形态设计，并为运营与开发人员提供独立的邀请码命令行工具（CLI，Command-Line Interface）。新用户通过第三方开放授权（OAuth，Open Authorization）首次建档时维持既有默认 1 天行程初始化逻辑，同时将 `users.activated_at` 置空以默认进入 `waitlisted` 排队态；后端中间件 `RequireActiveUser` 拦截未激活账号对全部 13 个工作区业务路由的访问，历史已有用户在在线低锁迁移阶段自动回填 `activated_at` 保持 `active` 激活态。用户输入合法邀请码后，服务端先执行已激活零锁短路与写前无锁快检，再于单事务可写公用表表达式（CTE，Common Table Expression）中递增核销计数、写入核销审计记录并回填 `users.activated_at` 完成激活。

## Requirements
- R1: 账号表 `users` 仅新增可空列 `activated_at TIMESTAMPTZ` 作为准入状态单一事实源（`activated_at IS NOT NULL` 表示 `active`，`activated_at IS NULL` 表示 `waitlisted`）；新注册账号默认落为 `NULL`，历史已有账号在 `000004` 低锁迁移首次执行时自动回填为 `COALESCE(created_at, NOW())`，且迁移脚本重复执行不会误激活后续注册的排队用户。
- R2: `GET /api/v1/auth/me` 与 `POST /api/v1/auth/logout` 仅挂接 `RequireSession`，允许 `waitlisted` 账号读取自身状态与退出登录；`GET /api/v1/auth/me` 的 `UserDTO` 仅新增 `access_status`（取值 `waitlisted` 或 `active`），不对外透出 `activated_at`；同时修复 `AuthenticateSession` 与 `RequireSession` 吞错缺陷，区分会话无效（返回超文本传输协议 HTTP，Hypertext Transfer Protocol 状态码 `401` 与业务码 `20001`）与数据库或连接池故障（透传返回 HTTP `500` 与业务码 `10500`）。
- R3: 后端新增 `RequireActiveUser` 准入中间件，串联在 `RequireSession` 之后覆盖全部 13 个工作区业务接口（旅行与清单项 8 个接口、媒体 2 个接口、地点代理 2 个接口、参考汇率 1 个接口）；当会话用户 `IsActive()` 为假时，包含正常态返回 `302` 重定向的 `GET /api/v1/media/{mediaId}` 在内均返回 JSON 响应 HTTP `403` 与整型业务码 `20005`。
- R4: 后端新增 `POST /api/v1/auth/invite/redeem` 接口供已登录用户提交邀请码，在 `RequireSession` 之后挂接按用户维度的令牌桶限流（每副本每用户每分钟上限 10 次请求，超限返回 HTTP `429` 与业务码 `10002`）；服务端对输入码执行去首尾空白并转大写归一化，区分格式或编码不存在（业务码 `20006`，HTTP `400`）与已过期、已吊销或已用满（业务码 `20007`，HTTP `400`）两类错误；核销成功返回精简响应体 `{"code": 0, "msg": "", "data": {"access_status": "active"}}`。
- R5: 邀请码存储于 PostgreSQL `invite_codes` 表（配置 `fillfactor = 70`），支持单次码（`max_uses = 1`）、多次复用码（`max_uses > 1`）、可选过期时间 `expires_at`、主动吊销时间 `revoked_at` 与批次备注 `note`；核销审计落入独立表 `invite_redemptions`，直接以 `user_id` 作为主键（`ON DELETE CASCADE`）约束单名用户至多核销 1 次，并经外键 `invite_code_id`（`ON DELETE RESTRICT`）保留核销人与时间审计。
- R6: 邀请码核销优先走无锁与短锁路径：上下文中 `user.IsActive()` 为真时直接零锁幂等返回成功；进入仓储前先执行无锁只读快查拦截不存在、已吊销、已过期或已用满请求；写事务内设置 `SET LOCAL lock_timeout = '2s'`，按固定顺序先对 `users` 行加 `FOR NO KEY UPDATE` 锁复检激活态，再在单条可写 CTE 中以数据库 `NOW()` 原子递增 `invite_codes.used_count`、写入 `invite_redemptions` 并更新 `users.activated_at`。
- R7: 保留既有 OAuth 建档 `UpsertUserByOAuthIdentityWithDefaultTrip` 中的默认 1 天空行程幂等初始化逻辑，维持全库「每名 `users` 必有默认 `trips`」不变式，核销事务不再写入 `trips` 与 `trip_days`。
- R8: 在线服务与离线运营契约解耦：仓储拆分为在线 `AuthRepository` 与离线 `InviteAdminRepository`，应用层新增轻量 `InviteAdminService`；独立命令行工具 `backend/cmd/invite` 固定以 `maxConns=1` 直连 `DATABASE_URL`（忽略 `PG_POOL_MAX_CONNS`），提供 `create`（单条 `unnest` 批量写入，支持 `--count` 最高 1000、`--max-uses`、`--expires-in`、`--code`、`--note`、`--json`）、`list`（SQL 侧按状态筛选与分页，`--limit` 默认 50 上限 200，经有界 `LATERAL LIMIT 3` 展示最近核销邮箱摘要）与 `revoke`（按码即时吊销且不影响已激活老用户）。
- R9: 按生产 1,000 并发读写与多副本 N-1 容错校准连接池与超时护栏：后端默认 `PG_POOL_MAX_CONNS` 调整为 `25`、`MinConns` 设为 `min(4, maxConns)` 并配置 `MaxConnLifetimeJitter = 5m`；`docker-compose.yml` 同步挂载 `000004` 迁移文件、将 PgBouncer `DEFAULT_POOL_SIZE` 调整为 `40` 并为 PostgreSQL 配置 `statement_timeout = 5s`、`lock_timeout = 2s` 与 `idle_in_transaction_session_timeout = 10s`。

## Assumptions
- A1: 本期仅维护账号的已验证邮箱（由 `users.email` 持久化）并在排队界面告知用户「名额开放后将通过邮箱通知」，不引入自动化发信通道（如简单邮件传输协议 SMTP，Simple Mail Transfer Protocol 或第三方邮件服务商）；后续批次放行与通知归入独立迭代，届时可按 `users.activated_at IS NULL` 筛选排队用户并在需要时以 `CREATE INDEX CONCURRENTLY` 补建排队索引。
- A2: 本期继续复用现有 GitHub OAuth 2.0 登录流程，不在本期改动 `GitHubClient` 外部协议，也不实现 Google、Apple 或邮箱验证码登录；`users.activated_at` 与 `user_identities` 多身份表对未来新增登录渠道保持中立，领域错误与接口提示均不写死第三方平台名称。
- A3: 排队界面不展示排队位次序号（对齐已定稿产品原型），因此后端不设计排队位次计算接口，也不在 `users` 表引入全局自增排号序列。
- A4: 生产环境需支撑至少 1,000 名并发用户同时查询与编辑，全站稳态吞吐 500 至 1,000 QPS（Queries Per Second，每秒查询数），放号活动期间核销与登录峰值 100 至 300 QPS；服务采用无状态多副本部署（规划 4 副本并满足 N-1 退化至 3 副本仍可承压），经由 PgBouncer 事务级连接池（transaction pooling，`DEFAULT_POOL_SIZE` 生产建议 40 至 50，`MAX_CLIENT_CONN = 1000`）访问 PostgreSQL 16 主库；单副本 `pgxpool` 默认 `PG_POOL_MAX_CONNS = 25`、`MinConns = 4`、`MaxConnLifetimeJitter = 5m`，PostgreSQL 角色级配置 `statement_timeout = 5s`、`lock_timeout = 2s` 与 `idle_in_transaction_session_timeout = 10s`。
- A5: `invite_redemptions` 保持与 `users` 独立的审计表结构，以 `user_id` 直接作为主键并保留外键约束（`invite_code_id` 采用 `ON DELETE RESTRICT`，`user_id` 采用 `ON DELETE CASCADE`），既避免核心身份表 `users` 反向强依赖邀请制运营表，又避免在未来全面开放注册退役邀请制时改动核心表结构；每名用户终生至多写入 1 行，对 1,000 并发日常读写无额外负担。
- A6: 现有 `WithUserRateLimit` 为进程内按 `user_id` 分桶的令牌桶限流器；本期延续一期「不引入 Redis」架构边界，在 `RequireSession` 之后对 `POST /api/v1/auth/invite/redeem` 施加每副本每用户每分钟 10 次限流，配合 31 字符集 8 位随机码（密钥空间约 8.5 × 10^11）抑制在线枚举攻击，多副本场景由反向代理入口层（Nginx 或云负载均衡器）叠加边缘限流。
- A7: `backend/cmd/invite` 面向运维与开发者在受控终端或跳板机执行，通过环境变量 `DATABASE_URL` 直连数据库并硬编码 `maxConns = 1` 避免挤占在线连接池，不对外暴露任何公开 HTTP 邀请码管理接口。
- A8: 历史迁移 `000002` 与 `000003` 已在目标环境落地，本次变更落为编号 `000004` 的成对增量迁移 `000004_add_invite_codes_and_user_access.{up,down}.sql`；因现有 `Makefile` 通过 `psql` 裸跑迁移文件且无版本追踪表，`000004` 必须具备低锁在线安全与重跑幂等保护。

## ArchitectureChanges
- new migration and compose alignment: 新增 `backend/migrations/000004_add_invite_codes_and_user_access.up.sql` 与 `.down.sql`，使用低锁 `SET lock_timeout = '3s'`、纯元数据可空加列 `users.activated_at` 与防重跑幂等存量回填，并新建 `invite_codes`（`fillfactor = 70`）与以 `user_id` 为主键的 `invite_redemptions`；同步在 `docker-compose.yml` 挂载 `000004`、将 PgBouncer `DEFAULT_POOL_SIZE` 调整为 `40` 并配置数据库超时护栏。
- pool and timeout calibration: 调整 `internal/infrastructure/config/config.go` 默认 `PG_POOL_MAX_CONNS = 25` 与 `internal/infrastructure/persistence/postgres/db.go` 的 `MinConns = min(4, maxConns)`、`MaxConnLifetimeJitter = 5m`，支撑 1,000 并发多副本弹性扩缩。
- extended context `auth` domain: 在 `internal/domain/auth` 以 `User.activatedAt *time.Time` 作为单一状态源（派生 `IsActive()` 与 `AccessStatus()`），收敛邀请码领域错误为 `ErrInviteCodeInvalid`、`ErrInviteCodeUnavailable`、`ErrInviteCodeNotFound` 与 `ErrInviteCodeConflict`，新增 `InviteCode` 聚合与 `InviteCodeSummary` 读模型，并将仓储契约拆分为在线 `AuthRepository` 与离线 `InviteAdminRepository`。
- modified auth persistence: 保留 `auth_repository.go` 中 OAuth 建档初始化默认 1 天行程逻辑，仅增补 `users.activated_at` 读写；新增 `invite_repository.go` 实现带无锁快检、`SET LOCAL lock_timeout = '2s'`、`FOR NO KEY UPDATE` 与单条可写 CTE 的 `RedeemInviteCode`，以及基于 `unnest` 批写与有界 `LATERAL LIMIT 3` 的 `InviteAdminRepository` 方法。
- extended auth application services: 在 `internal/application/auth/service.go` 扩展 `UserDTO` 仅透出 `access_status`、修复 `AuthenticateSession` 不吞基础设施故障，并新增带已激活零锁短路的 `RedeemInviteCode` 返回 `RedeemInviteResult`；新建 `invite_admin_service.go` 提供不依赖 OAuth 客户端的 `InviteAdminService`。
- modified HTTP ingress and middleware: 在 `internal/interfaces/http/response.go` 注册业务码 `20005`、`20006`、`20007`；在 `auth_handler.go` 修复 `RequireSession` 经 `writeDomainError` 区分 `401/20001` 与 `500/10500`，新增 `RequireActiveUser` 中间件与 `RedeemInvite` 处理器；在 `router.go` 保持 `GET /api/v1/auth/me` 与 `POST /api/v1/auth/logout` 放行排队用户，注册 `POST /api/v1/auth/invite/redeem`（`RequireSession` 接 `WithUserRateLimit(10)`），并将 `RequireActiveUser` 挂接至包含 `GET /api/v1/trip` 与 `GET /api/v1/media/{mediaId}` 在内的全部 13 个工作区路由。
- new CLI entrypoint: 新增 `backend/cmd/invite/main.go` 固定 `maxConns=1` 装配 `InviteAdminService` 提供 `create`、`list`、`revoke` 命令，并在 `Makefile` 新增迁移与构建目标。

## ExternalDependencies
- PostgreSQL 16: 主业务关系数据库，存储 `users.activated_at` 准入状态、`invite_codes` 邀请码配置与 `invite_redemptions` 核销审计记录，并施加角色级超时护栏。
- PgBouncer: 部署于多副本 Go 服务与 PostgreSQL 16 之间的事务级连接池（transaction pooling，`DEFAULT_POOL_SIZE` 生产建议 40 至 50、`MAX_CLIENT_CONN = 1000`），承载高并发会话鉴权、核销与业务读写连接复用。
- GitHub OAuth: 现有第三方身份认证提供方，负责授权回调并提供已验证主邮箱以识别或新建 `users` 记录（本期不修改其外部接口协议）。

## ExternalSystems
```yaml
- name: PostgreSQL 16
  kind: relational-database
  direction: bidirectional
- name: PgBouncer
  kind: connection-pooler
  direction: bidirectional
- name: GitHub OAuth
  kind: external-api
  direction: bidirectional
```

## Modules
```yaml
- name: http-gateway
  domain: 接入层
  role: "Ingress（internal/interfaces/http）：修复 RequireSession 透传基础设施 500 故障、注册 POST /api/v1/auth/invite/redeem 并施加每用户每分钟 10 次限流、放行 GET /api/v1/auth/me 与 POST /api/v1/auth/logout，并经 RequireActiveUser 拦截未激活用户访问全部 13 个工作区路由"
  reads: [user_sessions, users]
  writes: []
  changes:
    - "在 response.go 新增 CodeInviteRequired (20005/403)、CodeInviteCodeInvalid (20006/400) 与 CodeInviteCodeUnavailable (20007/400) 及 writeDomainError 映射"
    - "在 auth_handler.go 将 RequireSession 改走 writeDomainError 区分 401/20001 与 500/10500，新增 RequireActiveUser 中间件与 RedeemInvite 处理器（返回精简 access_status 响应）"
    - "在 router.go 注册 POST /api/v1/auth/invite/redeem（RequireSession 接 10 次/分钟每用户限流），保持 GET /api/v1/auth/me 与 POST /api/v1/auth/logout 仅走 RequireSession，将全部 13 个 Trip、Media（含 302 路由）、Place 与 FX 路由集中挂接 RequireActiveUser"

- name: auth-service
  domain: 认证域
  role: "Service（internal/application/auth/service.go 与 internal/domain/auth）：以 User.activatedAt 管理准入状态不变式、修复 AuthenticateSession 不吞 DB 故障、编排 OAuth 建档与带已激活零锁短路的邀请码核销用例"
  reads: [users, user_identities, user_sessions, invite_codes, invite_redemptions]
  writes: [users, user_identities, user_sessions, invite_codes, invite_redemptions]
  changes:
    - "在 domain/auth 以 activatedAt (*time.Time) 为单一事实源派生 IsActive() 与 AccessStatus()，收敛邀请码错误为 ErrInviteCodeInvalid、ErrInviteCodeUnavailable、ErrInviteCodeNotFound 与 ErrInviteCodeConflict，拆分 AuthRepository 与 InviteAdminRepository"
    - "在 application/auth/service.go 扩展 UserDTO 仅透出 access_status，修复 AuthenticateSession 透传 DB/PgBouncer 错误，新增带上下文已激活短路的 RedeemInviteCode 返回 RedeemInviteResult"

- name: invite-admin-service
  domain: 运营工具域
  role: "Service（internal/application/auth/invite_admin_service.go）：隔离离线运营用例，仅依赖 InviteAdminRepository 编排批量邀请码生成（含冲突补齐重试）、分页状态查询与即时吊销"
  reads: [invite_codes, invite_redemptions, users]
  writes: [invite_codes]
  changes:
    - "新增 invite_admin_service.go 实现 InviteAdminService：支持单批最高 1000 个随机码生成与最多 5 次冲突补齐重试、默认 50 上限 200 的分页查询及即时吊销"

- name: auth-postgres-repo
  domain: 认证域
  role: "Infrastructure（internal/infrastructure/persistence/postgres）：配置 1000 并发多副本连接池参数，持久化 users.activated_at，执行无锁快检加单条可写 CTE 的原子核销事务，并实现基于 unnest 与有界 LATERAL 的运营仓储"
  reads: [users, user_identities, user_sessions, invite_codes, invite_redemptions, server-db-pool-env]
  writes: [users, user_identities, user_sessions, invite_codes, invite_redemptions]
  changes:
    - "更新 config.go 与 db.go：默认 PG_POOL_MAX_CONNS=25、MinConns=min(4, maxConns)、MaxConnLifetimeJitter=5m"
    - "修改 auth_repository.go：保留既有 OAuth 建档默认 1 天行程初始化逻辑，仅在查询与建档中读写 users.activated_at（新用户默认 NULL，存量老用户保持非空）"
    - "新增 invite_repository.go：实现 RedeemInviteCode（写前无锁快查、SET LOCAL lock_timeout='2s'、users FOR NO KEY UPDATE 复检、单条可写 CTE 以 DB NOW() 原子更新 invite_codes 与 users 并写 invite_redemptions）与 InviteAdminRepository（unnest 批写、SQL 状态筛选加有界 LATERAL LIMIT 3 核销邮箱摘要、RevokeInviteCode）"

- name: invite-cli
  domain: 运营工具域
  role: "Ingress（backend/cmd/invite）：本地运维命令行入口，固定 maxConns=1 直连数据库并装配 InviteAdminService，提供 create、list、revoke 子命令"
  reads: [invite-cli-env]
  writes: []
  changes:
    - "新增 backend/cmd/invite/main.go，读取 DATABASE_URL 忽略 PG_POOL_MAX_CONNS 并以 maxConns=1 建立连接池，解析 create（--count 上限 1000）、list（--limit 默认 50 上限 200）与 revoke 参数输出表格或 JSON"
    - "在 Makefile 新增 000004 迁移与 build-invite 目标，在 docker-compose.yml 挂载 000004 并校准 PgBouncer 与数据库超时参数"
```

## Flows
```yaml
- name: new-user-oauth-login-and-waitlist-gate
  steps:
    - from: user
      to: http-gateway
      message: "GET /api/v1/auth/github/callback?code=...&state=..."
    - from: http-gateway
      to: auth-service
      message: "CompleteGitHubCallback(code, state, stateCookie)"
    - from: auth-service
      to: GitHub OAuth
      message: "调用既有 GitHubClient.ExchangeCode 与 FetchUserProfile"
    - from: GitHub OAuth
      to: auth-service
      message: "返回 OAuthIdentityProfile（providerUserID 与已验证小写邮箱）"
    - from: auth-service
      to: auth-postgres-repo
      message: "UpsertUserByOAuthIdentityWithDefaultTrip（新用户默认 activated_at=NULL，维持既有默认 1 天行程初始化）与 CreateSession"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "经事务池写入 users、user_identities、默认行程与 user_sessions"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "执行参数化 SQL 并提交事务"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回新 User（activated_at=NULL）"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回持久化结果"
    - from: auth-postgres-repo
      to: auth-service
      message: "返回 User 聚合与 Session 令牌"
    - from: auth-service
      to: http-gateway
      message: "返回 CallbackResult（SessionToken 与 RedirectURL）"
    - from: http-gateway
      to: user
      message: "302 Found 设置 spotway_session HttpOnly Cookie 并跳转前端首页"
    - from: user
      to: http-gateway
      message: "GET /api/v1/auth/me（携带 spotway_session Cookie）"
    - from: http-gateway
      to: auth-service
      message: "RequireSession 调用 AuthenticateSession 验证会话并透传基础设施故障"
    - from: auth-service
      to: http-gateway
      message: "返回 UserDTO（access_status=waitlisted，不透出 activated_at）"
    - from: http-gateway
      to: user
      message: "200 OK 返回 code=0 且 data.access_status=waitlisted，前端展示排队页（若 DB/PgBouncer 异常则返回 500/10500 进入 AuthErrorView 重试）"

- name: waitlisted-user-blocked-on-business-api
  steps:
    - from: user
      to: http-gateway
      message: "GET /api/v1/trip 或 GET /api/v1/media/{mediaId}（携带 waitlisted 用户的有效 spotway_session Cookie）"
    - from: http-gateway
      to: auth-service
      message: "RequireSession 调用 AuthenticateSession"
    - from: auth-service
      to: auth-postgres-repo
      message: "FindActiveSessionByTokenHash（JOIN users 一次查出 u.activated_at）"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "执行会话与用户联合只读查询"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "读取 user_sessions 与 users"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回会话与 activated_at=NULL 的用户记录"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回查询结果"
    - from: auth-postgres-repo
      to: auth-service
      message: "返回 User（IsActive()=false）"
    - from: auth-service
      to: http-gateway
      message: "将 User 写入请求上下文并交由 RequireActiveUser 校验"
    - from: http-gateway
      to: user
      message: "RequireActiveUser 拦截并返回 JSON HTTP 403，body code=20005（含正常态 302 的媒体路由）"

- name: redeem-invite-code-and-activate
  steps:
    - from: user
      to: http-gateway
      message: "POST /api/v1/auth/invite/redeem {code: 'spot-2026-beta'}"
    - from: http-gateway
      to: auth-service
      message: "RequireSession 与每用户每分钟 10 次限流通过后调用 RedeemInviteCode(user, rawCode)"
    - from: auth-service
      to: auth-postgres-repo
      message: "若 user.IsActive() 为真则零锁短路直接返回 active；否则归一化为 SPOT-2026-BETA 并调用 RedeemInviteCode"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "先执行无锁只读快查过滤不存在或失效码；通过后开写事务并设 SET LOCAL lock_timeout='2s'，先查 users FOR NO KEY UPDATE 复检激活态，再以单条可写 CTE 用数据库 NOW() 原子递增 used_count、写 invite_redemptions 并回填 users.activated_at 后提交"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "在 READ COMMITTED 隔离级别执行单语句热锁核销事务"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回 CTE 激活布尔结果并提交释放行锁"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回核销成功或 ErrInviteCodeUnavailable"
    - from: auth-postgres-repo
      to: auth-service
      message: "返回核销结果（无全列用户扫描）"
    - from: auth-service
      to: http-gateway
      message: "返回 RedeemInviteResult（access_status=active）"
    - from: http-gateway
      to: user
      message: "200 OK 返回 code=0 且 data={access_status: active}，前端立即加载 GET /api/v1/trip 进入工作区"

- name: ops-manage-invite-codes-via-cli
  steps:
    - from: user
      to: invite-cli
      message: "执行 invite create --count 200 --max-uses 1 --expires-in 30d --note 'batch-1'（或 list / revoke）"
    - from: invite-cli
      to: invite-admin-service
      message: "以固定 maxConns=1 连接池校验参数并调用 CreateInviteCodes（或 ListInviteCodes / RevokeInviteCode）"
    - from: invite-admin-service
      to: auth-postgres-repo
      message: "生成去歧义随机码 SPOT-XXXX-XXXX 并单条 unnest 批量写入（遇冲突最多补齐重试 5 次），或按状态分页查询与吊销"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "执行参数化 SQL 批量写入、SQL 状态筛选加有界 LATERAL LIMIT 3 查询或更新 revoked_at"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "落库持久化邀请码记录或读取带最近核销邮箱摘要的分页列表"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回写入结果或状态列表"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回结果集"
    - from: auth-postgres-repo
      to: invite-admin-service
      message: "返回领域实体列表与核销摘要"
    - from: invite-admin-service
      to: invite-cli
      message: "返回管理操作结果"
    - from: invite-cli
      to: user
      message: "以对齐文本表格或 JSON 输出生成的邀请码、状态与最近核销邮箱摘要"
```

## ProvidedAPIs
```yaml
- method: GET
  path: /api/v1/auth/me
  request: {}
  response:
    code: 0
    msg: ""
    data:
      id: "01960a1b-4c2d-7e3f-8000-000000000001"
      display_name: "林屿"
      email: "linyu@spotway.app"
      avatar_url: "https://avatars.githubusercontent.com/u/10001"
      access_status: "waitlisted"
  response_schema:
    code: "int (0 成功；20001 未登录或会话过期/401，前端进入 LoginView；10500 数据库或连接池异常/500，前端进入 AuthErrorView 重试)"
    msg: "string (成功为空字符串)"
    data:
      id: "string (UUIDv7)"
      display_name: "string"
      email: "string (规范化小写已验证邮箱)"
      avatar_url: "string"
      access_status: "enum: waitlisted | active（由 users.activated_at IS NOT NULL 派生，不对外暴露 activated_at）"
  auth: "spotway_session HttpOnly Cookie（仅 RequireSession，允许 waitlisted 与 active 调用）"
  summary: "读取当前已登录账号资料与准入状态，向后兼容仅新增 access_status 字段，并严格区分 401 未登录与 500 服务异常。"

- method: POST
  path: /api/v1/auth/logout
  request: {}
  response:
    code: 0
    msg: ""
    data:
      logged_out: true
  response_schema:
    code: "int (0 成功；20001 未登录/401；10500 服务异常/500)"
    msg: "string"
    data:
      logged_out: "bool"
  auth: "spotway_session HttpOnly Cookie（仅 RequireSession，不挂接 RequireActiveUser，对 waitlisted 用户放行）"
  summary: "吊销当前会话并清理 Cookie，显式放行排队态用户在排队页切换或退出账号。"

- method: POST
  path: /api/v1/auth/invite/redeem
  request:
    code: "SPOT-2026-BETA"
  request_schema:
    code: "string (必填，去首尾空白并转大写后长度 4 至 32 字符，仅含 A-Z、0-9 与连字符)"
  response:
    code: 0
    msg: ""
    data:
      access_status: "active"
  response_schema:
    code: "int (0 成功；10001 JSON 参数错/400；10002 超限流/429；20001 未登录/401；20006 邀请码无效/400；20007 邀请码已过期、已停用或已用完/400；10500 服务或锁等待超时异常/500)"
    msg: "string (失败时为英文错误提示)"
    data:
      access_status: "enum: active"
  auth: "spotway_session HttpOnly Cookie（RequireSession 接每用户每分钟 10 次限流；按 user_id 永久幂等，已激活用户上下文零锁短路直接返回 200 且零扣减配额）"
  summary: "提交邀请码核销并激活当前排队账号，成功仅返回最小状态确认对象。"

- method: GET
  path: /api/v1/trip
  request: {}
  response:
    code: 20005
    msg: "invite code required to access workspace"
    data: null
  response_schema:
    code: "int (未激活账号固定返回 20005，HTTP 403；激活账号按既有契约返回 0 与 TripAggregateDTO；DB 故障返回 10500，HTTP 500)"
    msg: "string"
    data: "object | null"
  auth: "spotway_session HttpOnly Cookie（RequireSession 接 RequireActiveUser；该准入拦截覆盖全部 12 个 JSON 工作区接口及 1 个媒体重定向接口，共 13 个业务路由）"
  summary: "工作区 JSON 路由准入拦截示例契约：RequireActiveUser 对未激活账号返回 HTTP 403 与业务码 20005。"

- method: GET
  path: /api/v1/media/{mediaId}
  request: {}
  response:
    code: 20005
    msg: "invite code required to access workspace"
    data: null
  response_schema:
    code: "int (未激活账号在中间件层直接返回 JSON 403 与 20005，绝不签发对象存储预签名 302 重定向；已激活账号维持既有 302 Found 重定向)"
    msg: "string"
    data: "null"
  auth: "spotway_session HttpOnly Cookie（RequireSession 接 RequireActiveUser）"
  summary: "非 JSON 成功路由准入拦截契约：明确正常态返回 302 的媒体下载接口在未激活态同样返回标准 JSON 403/20005。"
```

## ConsumedAPIs
```yaml
[]
```

## Data
```yaml
- table: users
  new: false
  changes:
    - "仅新增可空列 activated_at TIMESTAMPTZ（PG16 纯元数据瞬时加列，NULL 表示 waitlisted，非空表示 active，不新增冗余 access_status 列与跨列 CHECK 约束，也不新建一期无查询消费的排队部分索引）"
    - "迁移脚本仅在首次创建 invite_codes 前执行一次低锁 UPDATE 回填历史存量用户为 COALESCE(created_at, NOW())，重跑脚本跳过回填以防误激活新排队用户"

- table: invite_codes
  new: true
  columns:
    - { id: "uuid primary key", comment: "UUIDv7 主键（兼具按创建时间倒序分页能力，替代额外 created_at 索引）" }
    - { code: "varchar(32) not null check (code = upper(code) and btrim(code) = code and length(code) >= 4)", comment: "规范化大写邀请码，如 SPOT-7K9M-2PXQ" }
    - { max_uses: "integer not null check (max_uses >= 1)", comment: "单码最大允许核销次数（1 为单次码，大于 1 为多次复用码）" }
    - { used_count: "integer not null default 0 check (used_count >= 0 and used_count <= max_uses)", comment: "已核销次数，数据库层拦截超发；表配置 WITH (fillfactor = 70) 保护热点复用码走 HOT 更新" }
    - { expires_at: "timestamptz", comment: "可选过期时间（UTC）；为空表示永不过期" }
    - { revoked_at: "timestamptz", comment: "可选手动吊销时间（UTC）；非空表示立即失效且不影响已激活用户" }
    - { note: "varchar(120) not null default ''", comment: "运营批次或发放对象备注" }
    - { created_at: "timestamptz not null default now()", comment: "创建时间（UTC）" }
  indexes:
    - columns: code
      unique: true
      name: uq_invite_codes_code

- table: invite_redemptions
  new: true
  columns:
    - { user_id: "uuid primary key references users(id) on delete cascade", comment: "完成核销的用户主键，直接作主键约束单名用户至多核销 1 次并省去代理主键索引" }
    - { invite_code_id: "uuid not null references invite_codes(id) on delete restrict", comment: "被核销的邀请码主键，禁止物理删除已有核销记录的邀请码" }
    - { redeemed_at: "timestamptz not null default now()", comment: "核销完成时间（UTC，取数据库 NOW()）" }
  indexes:
    - columns: [invite_code_id, redeemed_at]
      name: idx_invite_redemptions_code_redeemed
  relationships:
    - { column: invite_code_id, references: "invite_codes.id", cardinality: many-to-one, note: "FK ON DELETE RESTRICT" }
    - { column: user_id, references: "users.id", cardinality: one-to-one, note: "PRIMARY KEY 与 FK ON DELETE CASCADE" }

- table: user_identities
  referenced_only: true
  changes:
    - "既有第三方身份绑定表，维持不变；OAuth 回调先查 (provider, provider_user_id) 再回落 users.email，使已激活老用户换绑邮箱后保留原 users.activated_at"

- table: user_sessions
  referenced_only: true
  changes:
    - "既有持久会话表，维持不变；FindActiveSessionByTokenHash 通过既有 JOIN users 顺带扫描 u.activated_at，鉴权不增加额外 SQL 往返"

- name: server-db-pool-env
  kind: env-var
  description: "在线多副本 API 服务读取的数据库连接池环境变量，面向 1,000 并发读写与 N-1 容错校准"
  variables:
    - { name: DATABASE_URL, type: string, required: true, description: "PgBouncer 事务级连接池或 PostgreSQL 16 连接串" }
    - { name: PG_POOL_MAX_CONNS, type: int32, required: false, description: "单副本连接池上限，默认由 10 校准为 25，配合 MinConns=4 与 MaxConnLifetimeJitter=5m" }

- name: invite-cli-env
  kind: env-var
  description: "backend/cmd/invite 命令行工具读取的数据库连接环境变量，强制硬编码 maxConns=1 且忽略 PG_POOL_MAX_CONNS"
  variables:
    - { name: DATABASE_URL, type: string, required: true, description: "PostgreSQL 16 或 PgBouncer 连接串，默认 postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable" }
```

## Risks
```yaml
- risk: "放号高峰期大量排队用户同时争抢同一个热点多次复用码（100 至 300 QPS），若持锁临界区包含多余查询或使用重锁会堵塞 PgBouncer 事务池槽位并引发超发或死锁。"
  severity: High
  mitigation: "RedeemInviteCode 先在应用层对已激活用户做零锁短路，再在开写事务前用单条无锁只读查询拦截不存在、已吊销、已过期或已用满请求；写事务内设置 SET LOCAL lock_timeout = '2s'，固定先以 FOR NO KEY UPDATE 锁定 users（不阻塞 user_sessions 外键 FOR KEY SHARE），再在单条可写 CTE 内以数据库 NOW() 原子递增 invite_codes.used_count、写 invite_redemptions 与回填 users.activated_at；表配置 WITH (fillfactor = 70) 保障 used_count 持续走 HOT 更新，并由 CHECK (used_count <= max_uses) 与 invite_redemptions 主键 user_id 双层兜底。"

- risk: "PostgreSQL 16 或 PgBouncer 出现短暂网络抖动、连接池耗尽或锁等待超时，若 AuthenticateSession 与 RequireSession 继续将全部错误吞为 401，会在 1,000 并发在线场景误踢全体用户下线并诱发千人重登雪崩。"
  severity: High
  mitigation: "修复 AuthenticateSession 仅将 ErrUnauthorized、ErrSessionExpired 与 ErrSessionRevoked 归一为 ErrUnauthorized，数据库与 PgBouncer 基础设施错误原样上抛；RequireSession 改走 writeDomainError 返回 HTTP 500 与 code=10500，前端渲染 AuthErrorView 供用户原地重试而不清除会话；同时按 1,000 并发 N-1 容错将单副本 PG_POOL_MAX_CONNS 调至 25、MinConns 设为 4、加 5 分钟连接生命周期抖动，PgBouncer DEFAULT_POOL_SIZE 建议 40 至 50，并在 PostgreSQL 16 配置 statement_timeout=5s、lock_timeout=2s 与 idle_in_transaction_session_timeout=10s 快速失败护栏；CLI 固定 maxConns=1 与 10 秒上下文超时，绝不挤占在线连接池。"

- risk: "上线 000004 迁移时若长时间持有 users 表 ACCESS EXCLUSIVE 锁会阻塞 1,000 并发在线鉴权查询，或因 Makefile 裸跑 psql 迁移无版本追踪表而在重跑时误将新注册排队用户全部回填激活。"
  severity: High
  mitigation: "000004_add_invite_codes_and_user_access.up.sql 不加显式全局事务包装，顶部设 SET lock_timeout = '3s'，先单独执行纯元数据毫秒级 ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ 立即释放表级重锁；紧接着在独立 DO 块中以 to_regclass(format('%I.invite_codes', current_schema())) IS NULL 作为一次性守卫执行行级锁回填 UPDATE，随后创建 invite_codes 与 invite_redemptions，并在 migration_test.go 中覆盖首次回填与二次重跑不误激活新排队用户的双阶段验证。"

- risk: "恶意已登录排队账号高频枚举邀请码，消耗应用与数据库读能力或猜中弱口令。"
  severity: High
  mitigation: "POST /api/v1/auth/invite/redeem 在 RequireSession 之后挂接 WithUserRateLimit(10)（每副本每用户每分钟上限 10 次，超限返回 HTTP 429 与 code=10002）；无锁快检阻断输错码开启写事务与行锁；默认随机码由 crypto/rand 从 31 字符去歧义字符集生成 8 位随机段（SPOT-XXXX-XXXX，密钥空间约 8.5e11），接口将码不存在与格式错误均收敛为 code=20006 减少枚举信号；多副本部署时由边缘反向代理层同步配置限流；CLI 自定义码强制至少 4 字符并由运维避免弱口令。"

- risk: "GitHub OAuth 上游接口超时（超过 5 秒）、返回 5xx 或用户账号未配置已验证邮箱，导致登录回调失败。"
  severity: Medium
  mitigation: "本期复用既有 GitHubClient（5 秒 HTTP 超时与结构化错误透传），GitHubCallback 将上游故障与无已验证邮箱分别重定向至前端 /?error=oauth_upstream_failed 与 /?error=oauth_verified_email_required，前端经 BeAlert 提示原因并允许重新发起登录，不写入半残 users 记录。"

- risk: "客户端因网络超时在核销成功后重放 POST /api/v1/auth/invite/redeem，或同一排队用户双开页面同时提交两枚邀请码，若幂等处理不完整会导致重复扣减配额或返回主键冲突 500。"
  severity: Medium
  mitigation: "已激活用户重调优先被上下文 user.IsActive() 零锁短路直接返回 200；同一排队用户并发双发时，两笔写事务在 users 行 FOR NO KEY UPDATE 处严格串行，后进入者唤醒后重读 activated_at 非空直接退出返回 200，零触碰 invite_codes 且零扣减配额。"

- risk: "运维执行 invite revoke 吊销外泄的多次复用码，或大额活动码包含数百名核销用户时执行 invite list 拖慢查询。"
  severity: Low
  mitigation: "invite revoke 仅更新 invite_codes.revoked_at = COALESCE(revoked_at, NOW())，绝不修改 users.activated_at 或删除 invite_redemptions，已激活老用户不受影响；invite list 强制限制 --limit 默认 50 上限 200，在 SQL 层先按状态筛选并按 UUIDv7 主键 ic.id DESC 截断，再通过有界 LEFT JOIN LATERAL (... ORDER BY ir.redeemed_at DESC LIMIT 3) 命中 idx_invite_redemptions_code_redeemed 索引，每行仅做 O(1) 索引点查。"
```

## Implementation
```yaml
change_type: structural
structural_signals:
  - "接入层新增横切全部 13 个工作区路由的 RequireActiveUser 准入拦截中间件，将登录会话鉴权与账号激活准入拆分为两层独立边界，并修正 RequireSession 透传基础设施 500 故障的错误边界"
  - "认证域仓储与应用服务按在线业务与离线运营拆分 AuthRepository / InviteAdminRepository 与 Service / InviteAdminService，隔离 CLI 管理依赖与在线高频鉴权热路径"
phases:
  - name: "低锁数据库迁移、连接池校准与认证域模型"
    steps:
      - id: S1
        file: "backend/migrations/000004_add_invite_codes_and_user_access.up.sql"
        action: "编写在线低锁且可安全重跑的增量 DDL（无外层显式 BEGIN/COMMIT 包装）：顶部设 SET lock_timeout = '3s'，先独立执行 ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ 完成毫秒级元数据加列并立即释放表锁；再在 DO 块中以 to_regclass(format('%I.invite_codes', current_schema())) IS NULL 守卫执行一次 UPDATE users SET activated_at = COALESCE(created_at, NOW()) WHERE activated_at IS NULL 回填历史老用户；随后新建 invite_codes（含 uq_invite_codes_code、max_uses 与 used_count 检查约束、不含 updated_at 与 created_at 索引、配置 WITH (fillfactor = 70)）与 invite_redemptions（直接以 user_id 作为 PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE、invite_code_id REFERENCES invite_codes(id) ON DELETE RESTRICT 与 idx_invite_redemptions_code_redeemed (invite_code_id, redeemed_at DESC)）；末尾执行 RESET lock_timeout"
        why: "避免 1,000 并发下 ACCESS EXCLUSIVE 长锁阻塞全站鉴权、杜绝无版本表迁移重跑误激活排队用户，并通过 fillfactor=70 与去冗余索引保护热点复用码 HOT 更新"
        dependencies: []
        risk: High

      - id: S2
        file: "backend/migrations/000004_add_invite_codes_and_user_access.down.sql"
        action: "编写对称回滚 DDL：设 SET lock_timeout = '3s'，按外键依赖顺序执行 DROP TABLE IF EXISTS invite_redemptions, invite_codes 与 ALTER TABLE users DROP COLUMN IF EXISTS activated_at，末尾执行 RESET lock_timeout"
        why: "在迁移验证或紧急回退时支持无残留还原数据库结构"
        dependencies: [S1]
        risk: Low

      - id: S3
        file: "backend/internal/infrastructure/config/config.go"
        action: "将 Load() 中 PG_POOL_MAX_CONNS 默认值由 10 上调至 25，保持环境变量覆盖与 Validate() 正整数校验不变"
        why: "按 1,000 并发读写与 4 副本 N-1 退化至 3 副本时的活跃连接需求留足余量，避免单副本连接池逼近饱和拖高尾延迟"
        dependencies: []
        risk: Low

      - id: S4
        file: "backend/internal/infrastructure/persistence/postgres/db.go"
        action: "更新 NewPool：maxConns 缺省回落调整为 25，设置 cfg.MinConns = min(int32(4), maxConns) 兼容 CLI 传入 maxConns=1，并配置 cfg.MaxConnLifetimeJitter = 5 * time.Minute"
        why: "预热常驻连接降低放号突发建连抖动、防止多副本同频重连风暴，同时保障 CLI 单连接不触发 pgxpool MinConns 校验失败"
        dependencies: [S3]
        risk: Low

      - id: S5
        file: "docker-compose.yml"
        action: "在 postgres 服务挂载 ./backend/migrations/000004_add_invite_codes_and_user_access.up.sql 至 /docker-entrypoint-initdb.d/，并附加启动超时护栏参数 -c statement_timeout=5s -c lock_timeout=2s -c idle_in_transaction_session_timeout=10s；将 pgbouncer 服务的 DEFAULT_POOL_SIZE 从 25 调整为 40（保持 MAX_CLIENT_CONN=1000）"
        why: "防止新环境冷启动缺少 000004 表结构，并使本地与容器默认连接池和超时防线与 1,000 并发生产基线一致"
        dependencies: [S1]
        risk: Low

      - id: S6
        file: "backend/internal/domain/auth/errors.go"
        action: "在 domain/auth 包仅新增 4 个邀请码哨兵错误：ErrInviteCodeInvalid、ErrInviteCodeUnavailable、ErrInviteCodeNotFound 与 ErrInviteCodeConflict（不新增死错误 ErrInviteRequired，也不拆出仅映射到同一 HTTP 码的三类不可用细分错误）"
        why: "精简领域错误契约并与条件更新失败分流和防枚举响应码精确对齐"
        dependencies: []
        risk: Low

      - id: S7
        file: "backend/internal/domain/auth/entity.go"
        action: "定义字符串常量 AccessStatusWaitlisted = \"waitlisted\" 与 AccessStatusActive = \"active\"；在 User 结构体仅新增 activatedAt *time.Time 单一事实源字段（不引入冗余 AccessStatus 值对象与双字段校验），提供 ActivatedAt()、IsActive()、AccessStatus() 与 Activate(at time.Time) 方法；NewUser 默认 activatedAt 为 nil；RehydrateUser 新增 activatedAt *time.Time 参数并规范化为 UTC 拷贝"
        why: "以单一可空时间戳根除领域半状态，对齐既有 Session.revokedAt 惯例，同时为应用层提供派生的 access_status 枚举值"
        dependencies: [S6]
        risk: Medium

      - id: S8
        file: "backend/internal/domain/auth/invite.go"
        action: "定义 InviteCodeStatus 枚举（active、exhausted、expired、revoked）、InviteCode 聚合根（不含 updatedAt）、InviteCodeListFilter（含 Status 与 Limit）与 InviteCodeSummary 读模型（含 RecentRedeemers []string）；实现 NormalizeInviteCode（去首尾空白转大写并校验 4 至 32 位 [A-Z0-9-]）、GenerateRandomInviteCode（crypto/rand 加 31 字符去歧义字符集生成 SPOT-XXXX-XXXX）、NewInviteCode、RehydrateInviteCode、ValidateRedeemableAt(now)（不可用返回 ErrInviteCodeUnavailable）与 StatusAt(now)"
        why: "将邀请码格式规范、高熵生成与状态判定收敛在纯标准库领域层，兼顾防枚举核销错误收敛与 CLI 细分状态展示"
        dependencies: [S6]
        risk: Low

      - id: S9
        file: "backend/internal/domain/auth/repository.go"
        action: "保持在线 AuthRepository 既有的 6 个方法签名不变（保留 UpsertUserByOAuthIdentityWithDefaultTrip），仅新增 RedeemInviteCode(ctx context.Context, userID uuid.UUID, normalizedCode string) error；新增独立的离线接口 InviteAdminRepository，声明 CreateInviteCodes(ctx, codes)、ListInviteCodes(ctx, filter) 与 RevokeInviteCode(ctx, normalizedCode)"
        why: "遵守接口隔离原则，使在线服务与既有单测替身无需感知运营 CLI 方法，且不破坏既有默认行程建档契约"
        dependencies: [S7, S8]
        risk: Medium

  - name: "PostgreSQL 高并发核销仓储与应用服务"
    steps:
      - id: S10
        file: "backend/internal/infrastructure/persistence/postgres/auth_repository.go"
        action: "更新 AuthRepository：保留 UpsertUserByOAuthIdentityWithDefaultTrip 中既有默认 1 天行程幂等写入逻辑，在 UpsertUserByOAuthIdentityWithDefaultTrip、FindUserByID 与 FindActiveSessionByTokenHash 的 SELECT/RETURNING 中增加扫描 u.activated_at 并传入 domain.RehydrateUser；新插入 users 时不写 activated_at（默认 NULL 进入排队），已有用户命中身份或邮箱冲突时保持原 activated_at 不被覆盖"
        why: "守住全库每名用户必有默认行程不变式并避免破坏既有仓储与接口测试，同时在会话鉴权既有 JOIN 查询中零额外往返载入激活态"
        dependencies: [S1, S9]
        risk: Medium

      - id: S11
        file: "backend/internal/infrastructure/persistence/postgres/invite_repository.go"
        action: "在 AuthRepository 上实现 RedeemInviteCode：先执行无锁只读快查 SELECT (revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) AND used_count < max_uses) FROM invite_codes WHERE code=$1，pgx.ErrNoRows 返回 ErrInviteCodeNotFound、不可用返回 ErrInviteCodeUnavailable；通过后 BEGIN 并执行 SET LOCAL lock_timeout = '2s'，先 SELECT activated_at FROM users WHERE id=$1 FOR NO KEY UPDATE（已非空则直接提交幂等返回 nil），再以单条可写 CTE（UPDATE invite_codes SET used_count = used_count + 1 WHERE code=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) AND used_count < max_uses RETURNING id，串联 INSERT INTO invite_redemptions (user_id, invite_code_id, redeemed_at) 与 UPDATE users SET activated_at = redeemed_at, updated_at = redeemed_at）用数据库 NOW() 原子完成核销，未命中返回 ErrInviteCodeUnavailable；同文件实现 InviteAdminRepository：CreateInviteCodes 使用单条 unnest 批量 INSERT（23505 映射 ErrInviteCodeConflict），ListInviteCodes 在 SQL 层按 DB NOW() 过滤状态并按 ic.id DESC 截断 LIMIT（默认 50 上限 200）且通过有界 LEFT JOIN LATERAL (... ORDER BY ir.redeemed_at DESC LIMIT 3) 读取最近核销邮箱，RevokeInviteCode 执行 UPDATE invite_codes SET revoked_at = COALESCE(revoked_at, NOW()) WHERE code=$1 RETURNING ..."
        why: "以写前无锁快查、短锁单条可写 CTE 与数据库单点时钟支撑千人抢热点复用码且兼容 PgBouncer 事务池，并以 unnest 与有界 LATERAL 支撑千级批建与低开销核销追踪"
        dependencies: [S1, S9, S10]
        risk: High

      - id: S12
        file: "backend/internal/application/auth/service.go"
        action: "扩展 UserDTO 仅新增 AccessStatus string (`json:\"access_status\"`，不添加 ActivatedAt 字段) 并在 toUserDTO 经 u.AccessStatus() 填充；修复 AuthenticateSession 仅对空令牌、ErrUnauthorized、ErrSessionExpired 与 ErrSessionRevoked 返回 domain.ErrUnauthorized，数据库与 PgBouncer 故障原样上抛；新增 RedeemInviteResult{AccessStatus string `json:\"access_status\"`} 与 RedeemInviteCode(ctx, user *domain.User, rawCode string)：若 user.IsActive() 为真立即零锁短路返回 active，否则经 NormalizeInviteCode 校验并调用 repo.RedeemInviteCode（将 ErrInviteCodeNotFound 归一为 ErrInviteCodeInvalid 防枚举）"
        why: "最小化对外 DTO 暴露、阻断连接池瞬断诱发全站误踢重登雪崩，并为已激活用户重调核销提供零锁幂等短路"
        dependencies: [S9, S10, S11]
        risk: Medium

      - id: S13
        file: "backend/internal/application/auth/invite_admin_service.go"
        action: "新建轻量 InviteAdminService（仅依赖 domain.InviteAdminRepository，不依赖 OAuthProviderClient），实现 CreateInviteCodes（校验 --count 范围 1 至 1000、自定义码与 count 大于 1 互斥、随机码批量 unnest 写入遇 ErrInviteCodeConflict 时最多补齐重试 5 次以产出精确数量）、ListInviteCodes（默认 limit 50、上限 200）与 RevokeInviteCode"
        why: "解耦离线运维与在线认证装配，消除 CLI 传 nil OAuth 客户端隐患并保证批量随机码生成数量精确"
        dependencies: [S9, S11]
        risk: Low

  - name: "HTTP 接口、准入中间件与路由拦截"
    steps:
      - id: S14
        file: "backend/internal/interfaces/http/response.go"
        action: "新增整型错误码常量 CodeInviteRequired = 20005（HTTP 403）、CodeInviteCodeInvalid = 20006（HTTP 400）与 CodeInviteCodeUnavailable = 20007（HTTP 400）及对应 errorSpecs 英文提示；在 writeDomainError 补充 ErrInviteCodeInvalid 映射 20006、ErrInviteCodeUnavailable 映射 20007，并核验 ErrUnauthorized、ErrSessionExpired、ErrSessionRevoked 映射 20001（HTTP 401）而未处理基础设施错误落入 CodeInternalError（HTTP 500 / 10500）"
        why: "维持全站标准 JSON 响应信封与错误码映射收口，使前端准确区分 401 未登录、403 排队拦截、400 核销失败与 500 服务异常"
        dependencies: [S6]
        risk: Low

      - id: S15
        file: "backend/internal/interfaces/http/auth_handler.go"
        action: "更新 RequireSession 将 AuthenticateSession 返回的错误改由 writeDomainError(w, err) 输出，使 DB/PgBouncer 故障返回 500/10500 而非误返 401；新增 RequireActiveUser(next http.Handler) 中间件校验 CurrentUserFromContext(r.Context()).IsActive()，未激活返回 writeBusinessError(w, CodeInviteRequired, \"\")；Me 经 toUserDTO 响应 GET /api/v1/auth/me（仅含 access_status，无 activated_at）；Logout 保持对排队用户放行响应 POST /api/v1/auth/logout；新增 RedeemInvite 处理器以 http.MaxBytesReader 限制 4096 字节解析 redeemInviteRequest 并调用 svc.RedeemInviteCode，响应 POST /api/v1/auth/invite/redeem 返回 HTTP 200 与 {\"access_status\": \"active\"}"
        why: "落地登录态与激活态两层准入边界、修复故障降级误踢缺陷，并精简对外接口响应体对齐产品原型"
        dependencies: [S12, S14]
        risk: Medium

      - id: S16
        file: "backend/internal/interfaces/http/router.go"
        action: "在 NewRouter 中新增 inviteLimiter := WithUserRateLimit(10) 并注册 POST /api/v1/auth/invite/redeem（依次挂接 RequireSession 与 inviteLimiter）；保持 GET /api/v1/auth/me 与 POST /api/v1/auth/logout 仅挂接 RequireSession；将业务路由辅助函数 requireAuth 升级为串联 RequireSession 与 RequireActiveUser，覆盖 GET /api/v1/trip、GET /api/v1/media/{mediaId}（未激活态返回 JSON 403/20005 而非 302）及全部 13 个 Trip、Media、Place 与 FX 端点"
        why: "从路由装配根彻底切断排队用户绕过前端直调全部 13 个业务接口的路径，同时维持安全分层的认证后按用户限流"
        dependencies: [S15]
        risk: High

  - name: "邀请码管理 CLI、构建配置与全层回归测试"
    steps:
      - id: S17
        file: "backend/cmd/invite/main.go"
        action: "创建独立命令行工具入口 main 与子命令 runCreate、runList、runRevoke：通过 config.Load().DatabaseURL 获取连接串并忽略 PG_POOL_MAX_CONNS，固定以 postgres.NewPool(ctx, cfg.DatabaseURL, 1) 与 10 秒上下文超时装配 InviteAdminService；支持 create（--count 1 至 1000、--max-uses、--expires-in 解析 72h 与 30d、--code、--note、--json）、list（--status all|active|exhausted|expired|revoked、--limit 默认 50 上限 200、--json，展示核销计数与最近核销邮箱摘要）与 revoke（--code、--json）及 text/tabwriter 对齐输出"
        why: "让运营与开发在受控终端高效执行千人级批建、核销追踪与即时吊销，且单次 CLI 仅占 1 条连接不干扰线上业务"
        dependencies: [S4, S11, S13]
        risk: Low

      - id: S18
        file: "backend/cmd/invite/main_test.go"
        action: "基于内存 InviteAdminRepository 编写 parseExpiresIn、runCreate、runList 与 runRevoke 单元测试：覆盖 30d 天数解析、--count 1000 与 --limit 200 边界、自定义码与 count 大于 1 互斥拦截、非法参数非零退出码以及表格与 JSON 输出（含最近核销邮箱摘要）"
        why: "隔离数据库验证 CLI 参数边界、退出码与双格式输出，防止运营脚本回归"
        dependencies: [S17]
        risk: Low

      - id: S19
        file: "Makefile"
        action: "更新 db-migrate 按序执行 000004_add_invite_codes_and_user_access.up.sql，新增 build-invite 目标编译 backend/bin/spotway-invite 并加入 build 汇总目标"
        why: "使本地迁移与构建流水线覆盖新增迁移脚本与邀请码 CLI 二进制产物"
        dependencies: [S1, S17]
        risk: Low

      - id: S20
        file: "backend/internal/domain/auth/entity_test.go"
        action: "适配 RehydrateUser 新增的 activatedAt 参数，并补充 User.IsActive()、AccessStatus()、Activate() 以及 invite.go 中 NormalizeInviteCode、GenerateRandomInviteCode、ValidateRedeemableAt 与 StatusAt 的领域单元测试"
        why: "覆盖单一事实源状态派生与邀请码纯领域逻辑边界"
        dependencies: [S7, S8]
        risk: Low

      - id: S21
        file: "backend/internal/application/auth/service_test.go"
        action: "为内存 AuthRepository 补齐 RedeemInviteCode 桩方法，新增测试覆盖 AuthenticateSession 透传基础设施错误而不误转 ErrUnauthorized、RedeemInviteCode 已激活零锁短路与 NotFound 归一 ErrInviteCodeInvalid，以及 InviteAdminService 批量冲突补齐重试与上限校验"
        why: "在应用服务层独立验证故障边界、零锁短路与 CLI 批写补齐逻辑"
        dependencies: [S12, S13]
        risk: Low

      - id: S22
        file: "backend/internal/infrastructure/persistence/postgres/migration_test.go"
        action: "新增 TestMigration000004_RoundTripAndConstraints：在隔离事务 schema 中先插入存量用户再执行 000004 升级验证回填 activated_at 非空；接着插入新排队用户（activated_at 为 NULL）后二次重跑 000004.up.sql 验证幂等守卫不会误激活该排队用户；核验 invite_codes 的 fillfactor=70、CHECK 约束、invite_redemptions 主键 user_id 与 ON DELETE RESTRICT 以及 .down.sql 完整回滚"
        why: "在真实 PostgreSQL 16 实例验证低锁 DDL、存量回填、重跑幂等保护与回滚完整性"
        dependencies: [S1, S2]
        risk: Medium

      - id: S23
        file: "backend/internal/infrastructure/persistence/postgres/invite_repository_test.go"
        action: "编写真实 PostgreSQL 16 集成测试：5 并发 goroutine 使用 5 名 waitlisted 用户争抢 1 个 max_uses=1 邀请码断言严格 1 成功 4 失败且无死锁；同一 waitlisted 用户并发双发断言幂等成功且仅扣减 1 次配额；已激活用户重调零扣减配额；验证 unnest 批量建码、ListInviteCodes SQL 状态筛选加 LATERAL LIMIT 3 核销邮箱摘要及 RevokeInviteCode 不影响已激活老用户"
        why: "在真实数据库事务与并发竞争下验证短锁可写 CTE、防超发约束与运营查询行为"
        dependencies: [S1, S10, S11]
        risk: Medium

      - id: S24
        file: "backend/internal/interfaces/http/auth_handler_test.go"
        action: "在内存 AuthRepository 仅新增 RedeemInviteCode 方法，补充测试覆盖 GET /api/v1/auth/me 仅输出 access_status 不含 activated_at、RequireSession 在 DB 异常时返回 500/10500 而会话无效返回 401/20001、POST /api/v1/auth/logout 放行排队用户、RequireActiveUser 拦截 GET /api/v1/media/{mediaId} 等业务路由返回 JSON 403/20005、POST /api/v1/auth/invite/redeem 返回 {\"access_status\":\"active\"} 以及 20006、20007 与 10002 限流响应"
        why: "在 HTTP 层全面验证精简契约、故障边界分流与多路由准入拦截行为"
        dependencies: [S14, S15, S16]
        risk: Low

      - id: S25
        file: "backend/internal/interfaces/http/e2e_test.go"
        action: "适配内存仓储并新增 TestWaitlistRedeemAndTripAccessE2E：串联 GitHub OAuth 建档进入 waitlisted（同时已含默认 Day 1 行程）、GET /api/v1/auth/me 校验无 activated_at、全部工作区路由含 GET /api/v1/media/{mediaId} 拦截返回 JSON 403/20005、POST /api/v1/auth/logout 放行、POST /api/v1/auth/invite/redeem 核销返回 {\"access_status\":\"active\"} 以及同会话直调 GET /api/v1/trip 获取默认 Day 1 行程"
        why: "串联全链路路由与中间件组合，验证激活前后状态流转与既有工作区接口的直通行为"
        dependencies: [S16, S24]
        risk: Medium
```

## TestingStrategy
- unit:
    - `internal/domain/auth`: 校验 `User` 单时间戳 `activatedAt` 状态派生（`NewUser` 默认 `waitlisted`、`RehydrateUser` 拷贝 UTC 时间、`Activate` 单调激活）、`NormalizeInviteCode` 大小写及字符边界、`GenerateRandomInviteCode` 去歧义字符集（不含 `0/O/1/I/L`）、`ValidateRedeemableAt` 对不可用状态返回 `ErrInviteCodeUnavailable` 以及 `StatusAt` 精准区分四态。
    - `internal/application/auth`: 基于内存 `AuthRepository` 校验 `AuthenticateSession` 透传基础设施错误、`UserDTO` 仅序列化 `access_status`（不含 `activated_at`）、`RedeemInviteCode` 已激活零锁短路与 `ErrInviteCodeNotFound` 归一 `ErrInviteCodeInvalid`；基于内存 `InviteAdminRepository` 校验 `InviteAdminService` 支持 `--count` 最高 1000、随机码冲突补齐重试上限及 `--limit` 上限 200。
    - `internal/interfaces/http`: 校验 `response.go` 注册的 `20005`（HTTP `403`）、`20006`（HTTP `400`）与 `20007`（HTTP `400`）；校验 `RequireSession` 遇到 DB 错误返回 `500/10500` 而非 `401`；校验 `RequireActiveUser` 拦截 `waitlisted`（含 `GET /api/v1/media/{mediaId}` 返回 JSON `403/20005`）；校验 `POST /api/v1/auth/invite/redeem` 成功返回 `{"access_status":"active"}` 且超过每用户 10 次/分钟触发 `429/10002`。
    - `cmd/invite`: 校验 `create`、`list`、`revoke` 参数边界（含 `--count 1000`、`--limit 200`、`30d` 解析、自定义码互斥）、非零退出码以及表格与 JSON 双格式输出。
- integration:
    - `migration_test.go`: 在真实 PostgreSQL 16 隔离事务 schema 中预置历史 `users` 后执行 `000004.up.sql`，验证历史用户回填 `activated_at` 非空；再插入新 `waitlisted` 用户（`activated_at IS NULL`）并二次重跑 `000004.up.sql`，断言幂等守卫不误激活新排队用户；验证 `invite_codes` 表 `fillfactor=70`、各类 `CHECK` 约束、`invite_redemptions` 主键 `user_id`、`ON DELETE RESTRICT` 与 `.down.sql` 完整回滚。
    - `invite_repository_test.go`: 在真实 PostgreSQL 16 实例上启动 5 个并发 goroutine 使用 5 名 `waitlisted` 用户同时核销 1 个 `max_uses=1` 邀请码，断言严格 1 成功、4 返回 `ErrInviteCodeUnavailable`、`used_count=1`、`invite_redemptions` 仅 1 行且零死锁；验证同一 `waitlisted` 用户并发双发仅扣减 1 次配额；验证 `unnest` 批量写码、`ListInviteCodes` SQL 状态筛选加有界 `LATERAL LIMIT 3` 核销邮箱摘要及 `RevokeInviteCode` 不影响已激活老用户。
- e2e:
    - 全链路回归：模拟新用户经 GitHub OAuth 回调建档（默认 `activated_at=NULL` 且已初始化默认 Day 1 行程）并签发 `spotway_session` Cookie；调用 `GET /api/v1/auth/me` 断言返回 `code=0`、`access_status="waitlisted"` 且不含 `activated_at`；调用 `GET /api/v1/trip`、`GET /api/v1/media/{mediaId}`、`POST /api/v1/media`、`GET /api/v1/places/search` 与 `GET /api/v1/fx-rates` 均断言返回 JSON HTTP `403` 与 `code=20005`；验证排队态调用 `POST /api/v1/auth/logout` 正常退出；向 `POST /api/v1/auth/invite/redeem` 提交错误码（`400/20006`）、过期码（`400/20007`）与合法小写混合空白码（返回 `200` 且 `data={"access_status":"active"}`）；不重登直调 `GET /api/v1/trip` 获取默认 Day 1 行程。

## SuccessCriteria
- [ ] `cd backend && go test -race ./... && go build ./cmd/server && go build ./cmd/invite` 全部通过且零编译告警
- [ ] PostgreSQL 16 执行 `000004_add_invite_codes_and_user_access.up.sql` 首次升级、二次幂等重跑与 `.down.sql` 回滚全部通过，存量用户回填为 `active` 且重跑不误激活新排队用户
- [ ] 并发 5 用户争抢 `max_uses=1` 邀请码与同用户并发双发集成测试严格通过（零超发、零重复扣减、零死锁）
- [ ] `waitlisted` 用户访问全部 13 个工作区业务路由（含 `GET /api/v1/media/{mediaId}`）均返回 JSON HTTP `403` 与 `code=20005`；访问 `GET /api/v1/auth/me`（不含 `activated_at`）、`POST /api/v1/auth/logout` 与 `POST /api/v1/auth/invite/redeem`（返回 `{"access_status":"active"}`）正常响应；DB/PgBouncer 故障在 `RequireSession` 返回 `500/10500` 而非 `401`
- [ ] `POST /api/v1/auth/invite/redeem` 通过每用户 10 次/分钟限流测试（返回 `429/10002`）与已激活用户零锁短路幂等测试（零 DB 写与零扣减配额）
- [ ] 连接池默认校准（`PG_POOL_MAX_CONNS=25`、`MinConns=min(4, maxConns)`、`MaxConnLifetimeJitter=5m`）、`docker-compose.yml`（挂载 `000004`、PgBouncer `DEFAULT_POOL_SIZE=40` 与 DB 超时参数）及 `backend/cmd/invite`（固定 `maxConns=1`、`--count 1000`、`list` 有界核销邮箱摘要）全部通过测试验证
