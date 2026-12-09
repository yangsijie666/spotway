<!-- AUTO-GENERATED FROM source.md, DO NOT EDIT -->

# 技术方案：SpotWay 排队与邀请码准入后端

## 概述
本方案在 SpotWay 既有 Go 领域驱动设计（DDD，Domain-Driven Design）认证上下文中引入基于单时间戳事实源的账号排队准入与邀请码核销机制，面向至少 1,000 名并发读写用户与多副本横向扩展部署形态设计，并为运营与开发人员提供独立的邀请码命令行工具（CLI，Command-Line Interface）。新用户通过第三方开放授权（OAuth，Open Authorization）首次建档时维持既有默认 1 天行程初始化逻辑，同时将 `users.activated_at` 置空以默认进入 `waitlisted` 排队态；后端中间件 `RequireActiveUser` 拦截未激活账号对全部 13 个工作区业务路由的访问，历史已有用户在在线低锁迁移阶段自动回填 `activated_at` 保持 `active` 激活态。用户输入合法邀请码后，服务端先执行已激活零锁短路与写前无锁快检，再于单事务可写公用表表达式（CTE，Common Table Expression）中递增核销计数、写入核销审计记录并回填 `users.activated_at` 完成激活。

## 需求
- R1: 账号表 `users` 仅新增可空列 `activated_at TIMESTAMPTZ` 作为准入状态单一事实源（`activated_at IS NOT NULL` 表示 `active`，`activated_at IS NULL` 表示 `waitlisted`）；新注册账号默认落为 `NULL`，历史已有账号在 `000004` 低锁迁移首次执行时自动回填为 `COALESCE(created_at, NOW())`，且迁移脚本重复执行不会误激活后续注册的排队用户。
- R2: `GET /api/v1/auth/me` 与 `POST /api/v1/auth/logout` 仅挂接 `RequireSession`，允许 `waitlisted` 账号读取自身状态与退出登录；`GET /api/v1/auth/me` 的 `UserDTO` 仅新增 `access_status`（取值 `waitlisted` 或 `active`），不对外透出 `activated_at`；同时修复 `AuthenticateSession` 与 `RequireSession` 吞错缺陷，区分会话无效（返回超文本传输协议 HTTP，Hypertext Transfer Protocol 状态码 `401` 与业务码 `20001`）与数据库或连接池故障（透传返回 HTTP `500` 与业务码 `10500`）。
- R3: 后端新增 `RequireActiveUser` 准入中间件，串联在 `RequireSession` 之后覆盖全部 13 个工作区业务接口（旅行与清单项 8 个接口、媒体 2 个接口、地点代理 2 个接口、参考汇率 1 个接口）；当会话用户 `IsActive()` 为假时，包含正常态返回 `302` 重定向的 `GET /api/v1/media/{mediaId}` 在内均返回 JSON 响应 HTTP `403` 与整型业务码 `20005`。
- R4: 后端新增 `POST /api/v1/auth/invite/redeem` 接口供已登录用户提交邀请码，在 `RequireSession` 之后挂接按用户维度的令牌桶限流（每副本每用户每分钟上限 10 次请求，超限返回 HTTP `429` 与业务码 `10002`）；服务端对输入码执行去首尾空白并转大写归一化，区分格式或编码不存在（业务码 `20006`，HTTP `400`）与已过期、已吊销或已用满（业务码 `20007`，HTTP `400`）两类错误；核销成功返回精简响应体 `{"code": 0, "msg": "", "data": {"access_status": "active"}}`。
- R5: 邀请码存储于 PostgreSQL `invite_codes` 表（配置 `fillfactor = 70`），支持单次码（`max_uses = 1`）、多次复用码（`max_uses > 1`）、可选过期时间 `expires_at`、主动吊销时间 `revoked_at` 与批次备注 `note`；核销审计落入独立表 `invite_redemptions`，直接以 `user_id` 作为主键（`ON DELETE CASCADE`）约束单名用户至多核销 1 次，并经外键 `invite_code_id`（`ON DELETE RESTRICT`）保留核销人与时间审计。
- R6: 邀请码核销优先走无锁与短锁路径：上下文中 `user.IsActive()` 为真时直接零锁幂等返回成功；进入仓储前先执行无锁只读快查拦截不存在、已吊销、已过期或已用满请求；写事务内设置 `SET LOCAL lock_timeout = '2s'`，按固定顺序先对 `users` 行加 `FOR NO KEY UPDATE` 锁复检激活态，再在单条可写 CTE 中以数据库 `NOW()` 原子递增 `invite_codes.used_count`、写入 `invite_redemptions` 并更新 `users.activated_at`。
- R7: 保留既有 OAuth 建档 `UpsertUserByOAuthIdentityWithDefaultTrip` 中的默认 1 天空行程幂等初始化逻辑，维持全库「每名 `users` 必有默认 `trips`」不变式，核销事务不再写入 `trips` 与 `trip_days`。
- R8: 在线服务与离线运营契约解耦：仓储拆分为在线 `AuthRepository` 与离线 `InviteAdminRepository`，应用层新增轻量 `InviteAdminService`；独立命令行工具 `backend/cmd/invite` 固定以 `maxConns=1` 直连 `DATABASE_URL`（忽略 `PG_POOL_MAX_CONNS`），提供 `create`（单条 `unnest` 批量写入，支持 `--count` 最高 1000、`--max-uses`、`--expires-in`、`--code`、`--note`、`--json`）、`list`（SQL 侧按状态筛选与分页，`--limit` 默认 50 上限 200，经有界 `LATERAL LIMIT 3` 展示最近核销邮箱摘要）与 `revoke`（按码即时吊销且不影响已激活老用户）。
- R9: 按生产 1,000 并发读写与多副本 N-1 容错校准连接池与超时护栏：后端默认 `PG_POOL_MAX_CONNS` 调整为 `25`、`MinConns` 设为 `min(4, maxConns)` 并配置 `MaxConnLifetimeJitter = 5m`；`docker-compose.yml` 同步挂载 `000004` 迁移文件、将 PgBouncer `DEFAULT_POOL_SIZE` 调整为 `40` 并为 PostgreSQL 配置 `statement_timeout = 5s`、`lock_timeout = 2s` 与 `idle_in_transaction_session_timeout = 10s`。

## 假设
- A1: 本期仅维护账号的已验证邮箱（由 `users.email` 持久化）并在排队界面告知用户「名额开放后将通过邮箱通知」，不引入自动化发信通道（如简单邮件传输协议 SMTP，Simple Mail Transfer Protocol 或第三方邮件服务商）；后续批次放行与通知归入独立迭代，届时可按 `users.activated_at IS NULL` 筛选排队用户并在需要时以 `CREATE INDEX CONCURRENTLY` 补建排队索引。
- A2: 本期继续复用现有 GitHub OAuth 2.0 登录流程，不在本期改动 `GitHubClient` 外部协议，也不实现 Google、Apple 或邮箱验证码登录；`users.activated_at` 与 `user_identities` 多身份表对未来新增登录渠道保持中立，领域错误与接口提示均不写死第三方平台名称。
- A3: 排队界面不展示排队位次序号（对齐已定稿产品原型），因此后端不设计排队位次计算接口，也不在 `users` 表引入全局自增排号序列。
- A4: 生产环境需支撑至少 1,000 名并发用户同时查询与编辑，全站稳态吞吐 500 至 1,000 QPS（Queries Per Second，每秒查询数），放号活动期间核销与登录峰值 100 至 300 QPS；服务采用无状态多副本部署（规划 4 副本并满足 N-1 退化至 3 副本仍可承压），经由 PgBouncer 事务级连接池（transaction pooling，`DEFAULT_POOL_SIZE` 生产建议 40 至 50，`MAX_CLIENT_CONN = 1000`）访问 PostgreSQL 16 主库；单副本 `pgxpool` 默认 `PG_POOL_MAX_CONNS = 25`、`MinConns = 4`、`MaxConnLifetimeJitter = 5m`，PostgreSQL 角色级配置 `statement_timeout = 5s`、`lock_timeout = 2s` 与 `idle_in_transaction_session_timeout = 10s`。
- A5: `invite_redemptions` 保持与 `users` 独立的审计表结构，以 `user_id` 直接作为主键并保留外键约束（`invite_code_id` 采用 `ON DELETE RESTRICT`，`user_id` 采用 `ON DELETE CASCADE`），既避免核心身份表 `users` 反向强依赖邀请制运营表，又避免在未来全面开放注册退役邀请制时改动核心表结构；每名用户终生至多写入 1 行，对 1,000 并发日常读写无额外负担。
- A6: 现有 `WithUserRateLimit` 为进程内按 `user_id` 分桶的令牌桶限流器；本期延续一期「不引入 Redis」架构边界，在 `RequireSession` 之后对 `POST /api/v1/auth/invite/redeem` 施加每副本每用户每分钟 10 次限流，配合 31 字符集 8 位随机码（密钥空间约 8.5 × 10^11）抑制在线枚举攻击，多副本场景由反向代理入口层（Nginx 或云负载均衡器）叠加边缘限流。
- A7: `backend/cmd/invite` 面向运维与开发者在受控终端或跳板机执行，通过环境变量 `DATABASE_URL` 直连数据库并硬编码 `maxConns = 1` 避免挤占在线连接池，不对外暴露任何公开 HTTP 邀请码管理接口。
- A8: 历史迁移 `000002` 与 `000003` 已在目标环境落地，本次变更落为编号 `000004` 的成对增量迁移 `000004_add_invite_codes_and_user_access.{up,down}.sql`；因现有 `Makefile` 通过 `psql` 裸跑迁移文件且无版本追踪表，`000004` 必须具备低锁在线安全与重跑幂等保护。

## 架构概览
- new migration and compose alignment: 新增 `backend/migrations/000004_add_invite_codes_and_user_access.up.sql` 与 `.down.sql`，使用低锁 `SET lock_timeout = '3s'`、纯元数据可空加列 `users.activated_at` 与防重跑幂等存量回填，并新建 `invite_codes`（`fillfactor = 70`）与以 `user_id` 为主键的 `invite_redemptions`；同步在 `docker-compose.yml` 挂载 `000004`、将 PgBouncer `DEFAULT_POOL_SIZE` 调整为 `40` 并配置数据库超时护栏。
- pool and timeout calibration: 调整 `internal/infrastructure/config/config.go` 默认 `PG_POOL_MAX_CONNS = 25` 与 `internal/infrastructure/persistence/postgres/db.go` 的 `MinConns = min(4, maxConns)`、`MaxConnLifetimeJitter = 5m`，支撑 1,000 并发多副本弹性扩缩。
- extended context `auth` domain: 在 `internal/domain/auth` 以 `User.activatedAt *time.Time` 作为单一状态源（派生 `IsActive()` 与 `AccessStatus()`），收敛邀请码领域错误为 `ErrInviteCodeInvalid`、`ErrInviteCodeUnavailable`、`ErrInviteCodeNotFound` 与 `ErrInviteCodeConflict`，新增 `InviteCode` 聚合与 `InviteCodeSummary` 读模型，并将仓储契约拆分为在线 `AuthRepository` 与离线 `InviteAdminRepository`。
- modified auth persistence: 保留 `auth_repository.go` 中 OAuth 建档初始化默认 1 天行程逻辑，仅增补 `users.activated_at` 读写；新增 `invite_repository.go` 实现带无锁快检、`SET LOCAL lock_timeout = '2s'`、`FOR NO KEY UPDATE` 与单条可写 CTE 的 `RedeemInviteCode`，以及基于 `unnest` 批写与有界 `LATERAL LIMIT 3` 的 `InviteAdminRepository` 方法。
- extended auth application services: 在 `internal/application/auth/service.go` 扩展 `UserDTO` 仅透出 `access_status`、修复 `AuthenticateSession` 不吞基础设施故障，并新增带已激活零锁短路的 `RedeemInviteCode` 返回 `RedeemInviteResult`；新建 `invite_admin_service.go` 提供不依赖 OAuth 客户端的 `InviteAdminService`。
- modified HTTP ingress and middleware: 在 `internal/interfaces/http/response.go` 注册业务码 `20005`、`20006`、`20007`；在 `auth_handler.go` 修复 `RequireSession` 经 `writeDomainError` 区分 `401/20001` 与 `500/10500`，新增 `RequireActiveUser` 中间件与 `RedeemInvite` 处理器；在 `router.go` 保持 `GET /api/v1/auth/me` 与 `POST /api/v1/auth/logout` 放行排队用户，注册 `POST /api/v1/auth/invite/redeem`（`RequireSession` 接 `WithUserRateLimit(10)`），并将 `RequireActiveUser` 挂接至包含 `GET /api/v1/trip` 与 `GET /api/v1/media/{mediaId}` 在内的全部 13 个工作区路由。
- new CLI entrypoint: 新增 `backend/cmd/invite/main.go` 固定 `maxConns=1` 装配 `InviteAdminService` 提供 `create`、`list`、`revoke` 命令，并在 `Makefile` 新增迁移与构建目标。

依赖：
- PostgreSQL 16: 主业务关系数据库，存储 `users.activated_at` 准入状态、`invite_codes` 邀请码配置与 `invite_redemptions` 核销审计记录，并施加角色级超时护栏。
- PgBouncer: 部署于多副本 Go 服务与 PostgreSQL 16 之间的事务级连接池（transaction pooling，`DEFAULT_POOL_SIZE` 生产建议 40 至 50、`MAX_CLIENT_CONN = 1000`），承载高并发会话鉴权、核销与业务读写连接复用。
- GitHub OAuth: 现有第三方身份认证提供方，负责授权回调并提供已验证主邮箱以识别或新建 `users` 记录（本期不修改其外部接口协议）。

## 模块设计

### 领域边界图
```mermaid
flowchart TD
  subgraph 接入层__sg [接入层]
    http-gateway
  end
  subgraph 认证域__sg [认证域]
    auth-service
    auth-postgres-repo
  end
  subgraph 运营工具域__sg [运营工具域]
    invite-admin-service
    invite-cli
  end
  http-gateway -->|"CompleteGitHubCallback(code, state, stateCookie) +3"| auth-service
  GitHub_OAuth["GitHub OAuth"]
  auth-service -->|"调用既有 GitHubClient.ExchangeCode 与 FetchUserProfile"| GitHub_OAuth
  GitHub_OAuth -->|"返回 OAuthIdentityProfile（providerUserID 与已验证小写邮箱）"| auth-service
  auth-service -->|"UpsertUserByOAuthIdentityWithDefaultTrip（新用户默认 activated_at=NULL，维持既有默认 1 天行程初始化）与 CreateSession +2"| auth-postgres-repo
  auth-postgres-repo -->|"经事务池写入 users、user_identities、默认行程与 user_sessions +3"| PgBouncer
  PostgreSQL_16["PostgreSQL 16"]
  PgBouncer -->|"执行参数化 SQL 并提交事务 +3"| PostgreSQL_16
  PostgreSQL_16 -->|"返回新 User（activated_at=NULL） +3"| PgBouncer
  PgBouncer -->|"返回持久化结果 +3"| auth-postgres-repo
  auth-postgres-repo -->|"返回 User 聚合与 Session 令牌 +2"| auth-service
  auth-service -->|"返回 CallbackResult（SessionToken 与 RedirectURL） +3"| http-gateway
  http-gateway -->|"302 Found 设置 spotway_session HttpOnly Cookie 并跳转前端首页 +3"| user
  invite-cli -->|"以固定 maxConns=1 连接池校验参数并调用 CreateInviteCodes（或 ListInviteCodes / RevokeInviteCode）"| invite-admin-service
  invite-admin-service -->|"生成去歧义随机码 SPOT-XXXX-XXXX 并单条 unnest 批量写入（遇冲突最多补齐重试 5 次），或按状态分页查询与吊销"| auth-postgres-repo
  auth-postgres-repo -->|"返回领域实体列表与核销摘要"| invite-admin-service
  invite-admin-service -->|"返回管理操作结果"| invite-cli
  invite-cli -->|"以对齐文本表格或 JSON 输出生成的邀请码、状态与最近核销邮箱摘要"| user
```

### 模块交互图
```mermaid
flowchart LR
  user -->|"GET /api/v1/auth/github/callback?code=...&state=... +3"| http-gateway
  http-gateway -->|"CompleteGitHubCallback(code, state, stateCookie) +3"| auth-service
  GitHub_OAuth["GitHub OAuth"]
  auth-service -->|"调用既有 GitHubClient.ExchangeCode 与 FetchUserProfile"| GitHub_OAuth
  GitHub_OAuth -->|"返回 OAuthIdentityProfile（providerUserID 与已验证小写邮箱）"| auth-service
  auth-service -->|"UpsertUserByOAuthIdentityWithDefaultTrip（新用户默认 activated_at=NULL，维持既有默认 1 天行程初始化）与 CreateSession +2"| auth-postgres-repo
  auth-postgres-repo -->|"经事务池写入 users、user_identities、默认行程与 user_sessions +3"| PgBouncer
  PostgreSQL_16["PostgreSQL 16"]
  PgBouncer -->|"执行参数化 SQL 并提交事务 +3"| PostgreSQL_16
  PostgreSQL_16 -->|"返回新 User（activated_at=NULL） +3"| PgBouncer
  PgBouncer -->|"返回持久化结果 +3"| auth-postgres-repo
  auth-postgres-repo -->|"返回 User 聚合与 Session 令牌 +2"| auth-service
  auth-service -->|"返回 CallbackResult（SessionToken 与 RedirectURL） +3"| http-gateway
  http-gateway -->|"302 Found 设置 spotway_session HttpOnly Cookie 并跳转前端首页 +3"| user
  user -->|"执行 invite create --count 200 --max-uses 1 --expires-in 30d --note 'batch-1'（或 list / revoke）"| invite-cli
  invite-cli -->|"以固定 maxConns=1 连接池校验参数并调用 CreateInviteCodes（或 ListInviteCodes / RevokeInviteCode）"| invite-admin-service
  invite-admin-service -->|"生成去歧义随机码 SPOT-XXXX-XXXX 并单条 unnest 批量写入（遇冲突最多补齐重试 5 次），或按状态分页查询与吊销"| auth-postgres-repo
  auth-postgres-repo -->|"返回领域实体列表与核销摘要"| invite-admin-service
  invite-admin-service -->|"返回管理操作结果"| invite-cli
  invite-cli -->|"以对齐文本表格或 JSON 输出生成的邀请码、状态与最近核销邮箱摘要"| user
```

### 数据流向图
```mermaid
flowchart LR
  http-gateway -->|reads| user_sessions
  http-gateway -->|reads| users
  auth-service -->|reads| users
  auth-service -->|reads| user_identities
  auth-service -->|reads| user_sessions
  auth-service -->|reads| invite_codes
  auth-service -->|reads| invite_redemptions
  auth-service -->|writes| users
  auth-service -->|writes| user_identities
  auth-service -->|writes| user_sessions
  auth-service -->|writes| invite_codes
  auth-service -->|writes| invite_redemptions
  invite-admin-service -->|reads| invite_codes
  invite-admin-service -->|reads| invite_redemptions
  invite-admin-service -->|reads| users
  invite-admin-service -->|writes| invite_codes
  auth-postgres-repo -->|reads| users
  auth-postgres-repo -->|reads| user_identities
  auth-postgres-repo -->|reads| user_sessions
  auth-postgres-repo -->|reads| invite_codes
  auth-postgres-repo -->|reads| invite_redemptions
  auth-postgres-repo -->|reads| server-db-pool-env
  auth-postgres-repo -->|writes| users
  auth-postgres-repo -->|writes| user_identities
  auth-postgres-repo -->|writes| user_sessions
  auth-postgres-repo -->|writes| invite_codes
  auth-postgres-repo -->|writes| invite_redemptions
  invite-cli -->|reads| invite-cli-env
  GitHub_OAuth["GitHub OAuth"]
  auth-service -.-> GitHub_OAuth
  GitHub_OAuth -.-> auth-service
  auth-postgres-repo -.-> PgBouncer
  PostgreSQL_16["PostgreSQL 16"]
  PgBouncer -.-> PostgreSQL_16
  PostgreSQL_16 -.-> PgBouncer
  PgBouncer -.-> auth-postgres-repo
```

### 核心链路

**new-user-oauth-login-and-waitlist-gate**
```mermaid
sequenceDiagram
  participant GitHub_OAuth as GitHub OAuth
  participant PostgreSQL_16 as PostgreSQL 16
  user->>http-gateway: GET /api/v1/auth/github/callback?code=...&state=...
  http-gateway->>auth-service: CompleteGitHubCallback(code, state, stateCookie)
  auth-service->>GitHub_OAuth: 调用既有 GitHubClient.ExchangeCode 与 FetchUserProfile
  GitHub_OAuth->>auth-service: 返回 OAuthIdentityProfile（providerUserID 与已验证小写邮箱）
  auth-service->>auth-postgres-repo: UpsertUserByOAuthIdentityWithDefaultTrip（新用户默认 activated_at=NULL，维持既有默认 1 天行程初始化）与 CreateSession
  auth-postgres-repo->>PgBouncer: 经事务池写入 users、user_identities、默认行程与 user_sessions
  PgBouncer->>PostgreSQL_16: 执行参数化 SQL 并提交事务
  PostgreSQL_16->>PgBouncer: 返回新 User（activated_at=NULL）
  PgBouncer->>auth-postgres-repo: 返回持久化结果
  auth-postgres-repo->>auth-service: 返回 User 聚合与 Session 令牌
  auth-service->>http-gateway: 返回 CallbackResult（SessionToken 与 RedirectURL）
  http-gateway->>user: 302 Found 设置 spotway_session HttpOnly Cookie 并跳转前端首页
  user->>http-gateway: GET /api/v1/auth/me（携带 spotway_session Cookie）
  http-gateway->>auth-service: RequireSession 调用 AuthenticateSession 验证会话并透传基础设施故障
  auth-service->>http-gateway: 返回 UserDTO（access_status=waitlisted，不透出 activated_at）
  http-gateway->>user: 200 OK 返回 code=0 且 data.access_status=waitlisted，前端展示排队页（若 DB/PgBouncer 异常则返回 500/10500 进入 AuthErrorView 重试）
```


**waitlisted-user-blocked-on-business-api**
```mermaid
sequenceDiagram
  participant PostgreSQL_16 as PostgreSQL 16
  user->>http-gateway: GET /api/v1/trip 或 GET /api/v1/media/{mediaId}（携带 waitlisted 用户的有效 spotway_session Cookie）
  http-gateway->>auth-service: RequireSession 调用 AuthenticateSession
  auth-service->>auth-postgres-repo: FindActiveSessionByTokenHash（JOIN users 一次查出 u.activated_at）
  auth-postgres-repo->>PgBouncer: 执行会话与用户联合只读查询
  PgBouncer->>PostgreSQL_16: 读取 user_sessions 与 users
  PostgreSQL_16->>PgBouncer: 返回会话与 activated_at=NULL 的用户记录
  PgBouncer->>auth-postgres-repo: 返回查询结果
  auth-postgres-repo->>auth-service: 返回 User（IsActive()=false）
  auth-service->>http-gateway: 将 User 写入请求上下文并交由 RequireActiveUser 校验
  http-gateway->>user: RequireActiveUser 拦截并返回 JSON HTTP 403，body code=20005（含正常态 302 的媒体路由）
```


**redeem-invite-code-and-activate**
```mermaid
sequenceDiagram
  participant PostgreSQL_16 as PostgreSQL 16
  user->>http-gateway: POST /api/v1/auth/invite/redeem {code: 'spot-2026-beta'}
  http-gateway->>auth-service: RequireSession 与每用户每分钟 10 次限流通过后调用 RedeemInviteCode(user, rawCode)
  auth-service->>auth-postgres-repo: 若 user.IsActive() 为真则零锁短路直接返回 active；否则归一化为 SPOT-2026-BETA 并调用 RedeemInviteCode
  auth-postgres-repo->>PgBouncer: 先执行无锁只读快查过滤不存在或失效码；通过后开写事务并设 SET LOCAL lock_timeout='2s'，先查 users FOR NO KEY UPDATE 复检激活态，再以单条可写 CTE 用数据库 NOW() 原子递增 used_count、写 invite_redemptions 并回填 users.activated_at 后提交
  PgBouncer->>PostgreSQL_16: 在 READ COMMITTED 隔离级别执行单语句热锁核销事务
  PostgreSQL_16->>PgBouncer: 返回 CTE 激活布尔结果并提交释放行锁
  PgBouncer->>auth-postgres-repo: 返回核销成功或 ErrInviteCodeUnavailable
  auth-postgres-repo->>auth-service: 返回核销结果（无全列用户扫描）
  auth-service->>http-gateway: 返回 RedeemInviteResult（access_status=active）
  http-gateway->>user: 200 OK 返回 code=0 且 data={access_status: active}，前端立即加载 GET /api/v1/trip 进入工作区
```


**ops-manage-invite-codes-via-cli**
```mermaid
sequenceDiagram
  participant PostgreSQL_16 as PostgreSQL 16
  user->>invite-cli: 执行 invite create --count 200 --max-uses 1 --expires-in 30d --note 'batch-1'（或 list / revoke）
  invite-cli->>invite-admin-service: 以固定 maxConns=1 连接池校验参数并调用 CreateInviteCodes（或 ListInviteCodes / RevokeInviteCode）
  invite-admin-service->>auth-postgres-repo: 生成去歧义随机码 SPOT-XXXX-XXXX 并单条 unnest 批量写入（遇冲突最多补齐重试 5 次），或按状态分页查询与吊销
  auth-postgres-repo->>PgBouncer: 执行参数化 SQL 批量写入、SQL 状态筛选加有界 LATERAL LIMIT 3 查询或更新 revoked_at
  PgBouncer->>PostgreSQL_16: 落库持久化邀请码记录或读取带最近核销邮箱摘要的分页列表
  PostgreSQL_16->>PgBouncer: 返回写入结果或状态列表
  PgBouncer->>auth-postgres-repo: 返回结果集
  auth-postgres-repo->>invite-admin-service: 返回领域实体列表与核销摘要
  invite-admin-service->>invite-cli: 返回管理操作结果
  invite-cli->>user: 以对齐文本表格或 JSON 输出生成的邀请码、状态与最近核销邮箱摘要
```

## 暴露的 API

| Method | Path | 鉴权 | 说明 |
|---|---|---|---|
| GET | /api/v1/auth/me | spotway_session HttpOnly Cookie（仅 RequireSession，允许 waitlisted 与 active 调用） | 读取当前已登录账号资料与准入状态，向后兼容仅新增 access_status 字段，并严格区分 401 未登录与 500 服务异常。 |
| POST | /api/v1/auth/logout | spotway_session HttpOnly Cookie（仅 RequireSession，不挂接 RequireActiveUser，对 waitlisted 用户放行） | 吊销当前会话并清理 Cookie，显式放行排队态用户在排队页切换或退出账号。 |
| POST | /api/v1/auth/invite/redeem | spotway_session HttpOnly Cookie（RequireSession 接每用户每分钟 10 次限流；按 user_id 永久幂等，已激活用户上下文零锁短路直接返回 200 且零扣减配额） | 提交邀请码核销并激活当前排队账号，成功仅返回最小状态确认对象。 |
| GET | /api/v1/trip | spotway_session HttpOnly Cookie（RequireSession 接 RequireActiveUser；该准入拦截覆盖全部 12 个 JSON 工作区接口及 1 个媒体重定向接口，共 13 个业务路由） | 工作区 JSON 路由准入拦截示例契约：RequireActiveUser 对未激活账号返回 HTTP 403 与业务码 20005。 |
| GET | /api/v1/media/{mediaId} | spotway_session HttpOnly Cookie（RequireSession 接 RequireActiveUser） | 非 JSON 成功路由准入拦截契约：明确正常态返回 302 的媒体下载接口在未激活态同样返回标准 JSON 403/20005。 |

### GET /api/v1/auth/me
**Request**
```json
{}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int (0 成功；20001 未登录或会话过期/401，前端进入 LoginView；10500 数据库或连接池异常/500，前端进入 AuthErrorView 重试) |
| `msg` | string (成功为空字符串) |
| `data` | object |
| `data.id` | string (UUIDv7) |
| `data.display_name` | string |
| `data.email` | string (规范化小写已验证邮箱) |
| `data.avatar_url` | string |
| `data.access_status` | enum: waitlisted \| active（由 users.activated_at IS NOT NULL 派生，不对外暴露 activated_at） |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "id": "01960a1b-4c2d-7e3f-8000-000000000001",
    "display_name": "林屿",
    "email": "linyu@spotway.app",
    "avatar_url": "https://avatars.githubusercontent.com/u/10001",
    "access_status": "waitlisted"
  }
}
```
### POST /api/v1/auth/logout
**Request**
```json
{}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int (0 成功；20001 未登录/401；10500 服务异常/500) |
| `msg` | string |
| `data` | object |
| `data.logged_out` | bool |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "logged_out": true
  }
}
```
### POST /api/v1/auth/invite/redeem
**Request Schema**
| 字段 | 类型 |
|---|---|
| `code` | string (必填，去首尾空白并转大写后长度 4 至 32 字符，仅含 A-Z、0-9 与连字符) |
**Request Example**
```json
{
  "code": "SPOT-2026-BETA"
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int (0 成功；10001 JSON 参数错/400；10002 超限流/429；20001 未登录/401；20006 邀请码无效/400；20007 邀请码已过期、已停用或已用完/400；10500 服务或锁等待超时异常/500) |
| `msg` | string (失败时为英文错误提示) |
| `data` | object |
| `data.access_status` | enum: active |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "access_status": "active"
  }
}
```
### GET /api/v1/trip
**Request**
```json
{}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int (未激活账号固定返回 20005，HTTP 403；激活账号按既有契约返回 0 与 TripAggregateDTO；DB 故障返回 10500，HTTP 500) |
| `msg` | string |
| `data` | object \| null |
**Response Example**
```json
{
  "code": 20005,
  "msg": "invite code required to access workspace",
  "data": null
}
```
### GET /api/v1/media/{mediaId}
**Request**
```json
{}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int (未激活账号在中间件层直接返回 JSON 403 与 20005，绝不签发对象存储预签名 302 重定向；已激活账号维持既有 302 Found 重定向) |
| `msg` | string |
| `data` | null |
**Response Example**
```json
{
  "code": 20005,
  "msg": "invite code required to access workspace",
  "data": null
}
```
## 数据层

### 表 `users` (修改)
```sql
-- 仅新增可空列 activated_at TIMESTAMPTZ（PG16 纯元数据瞬时加列，NULL 表示 waitlisted，非空表示 active，不新增冗余 access_status 列与跨列 CHECK 约束，也不新建一期无查询消费的排队部分索引）
-- 迁移脚本仅在首次创建 invite_codes 前执行一次低锁 UPDATE 回填历史存量用户为 COALESCE(created_at, NOW())，重跑脚本跳过回填以防误激活新排队用户
```

### 表 `invite_codes` (新增)
```sql
CREATE TABLE invite_codes (
  id uuid primary key,
  code varchar(32) not null check (code = upper(code) and btrim(code) = code and length(code) >= 4),
  max_uses integer not null check (max_uses >= 1),
  used_count integer not null default 0 check (used_count >= 0 and used_count <= max_uses),
  expires_at timestamptz,
  revoked_at timestamptz,
  note varchar(120) not null default '',
  created_at timestamptz not null default now()
);
COMMENT ON COLUMN invite_codes.id IS 'UUIDv7 主键（兼具按创建时间倒序分页能力，替代额外 created_at 索引）';
COMMENT ON COLUMN invite_codes.code IS '规范化大写邀请码，如 SPOT-7K9M-2PXQ';
COMMENT ON COLUMN invite_codes.max_uses IS '单码最大允许核销次数（1 为单次码，大于 1 为多次复用码）';
COMMENT ON COLUMN invite_codes.used_count IS '已核销次数，数据库层拦截超发；表配置 WITH (fillfactor = 70) 保护热点复用码走 HOT 更新';
COMMENT ON COLUMN invite_codes.expires_at IS '可选过期时间（UTC）；为空表示永不过期';
COMMENT ON COLUMN invite_codes.revoked_at IS '可选手动吊销时间（UTC）；非空表示立即失效且不影响已激活用户';
COMMENT ON COLUMN invite_codes.note IS '运营批次或发放对象备注';
COMMENT ON COLUMN invite_codes.created_at IS '创建时间（UTC）';
CREATE UNIQUE INDEX uq_invite_codes_code ON invite_codes (code);
```

### 表 `invite_redemptions` (新增)
```sql
CREATE TABLE invite_redemptions (
  user_id uuid primary key references users(id) on delete cascade,
  invite_code_id uuid not null references invite_codes(id) on delete restrict,
  redeemed_at timestamptz not null default now()
);
COMMENT ON COLUMN invite_redemptions.user_id IS '完成核销的用户主键，直接作主键约束单名用户至多核销 1 次并省去代理主键索引';
COMMENT ON COLUMN invite_redemptions.invite_code_id IS '被核销的邀请码主键，禁止物理删除已有核销记录的邀请码';
COMMENT ON COLUMN invite_redemptions.redeemed_at IS '核销完成时间（UTC，取数据库 NOW()）';
CREATE INDEX idx_invite_redemptions_code_redeemed ON invite_redemptions (invite_code_id, redeemed_at);
```

### 表 `user_identities` (引用)
- 既有第三方身份绑定表，维持不变；OAuth 回调先查 (provider, provider_user_id) 再回落 users.email，使已激活老用户换绑邮箱后保留原 users.activated_at

### 表 `user_sessions` (引用)
- 既有持久会话表，维持不变；FindActiveSessionByTokenHash 通过既有 JOIN users 顺带扫描 u.activated_at，鉴权不增加额外 SQL 往返

### 环境变量 `server-db-pool-env`

在线多副本 API 服务读取的数据库连接池环境变量，面向 1,000 并发读写与 N-1 容错校准

| 变量名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `DATABASE_URL` | string | yes | PgBouncer 事务级连接池或 PostgreSQL 16 连接串 |
| `PG_POOL_MAX_CONNS` | int32 | no | 单副本连接池上限，默认由 10 校准为 25，配合 MinConns=4 与 MaxConnLifetimeJitter=5m |

### 环境变量 `invite-cli-env`

backend/cmd/invite 命令行工具读取的数据库连接环境变量，强制硬编码 maxConns=1 且忽略 PG_POOL_MAX_CONNS

| 变量名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `DATABASE_URL` | string | yes | PostgreSQL 16 或 PgBouncer 连接串，默认 postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable |

### ER 关系
```mermaid
erDiagram
  invite_redemptions }o--|| invite_codes : "invite_code_id"
  invite_redemptions ||--|| users : "user_id"
  invite_codes {
    uuid id "UUIDv7 主键（兼具按创建时间倒序分页能力，替代额外 created_at 索引）"
    varchar(32) code "规范化大写邀请码，如 SPOT-7K9M-2PXQ"
    integer max_uses "单码最大允许核销次数（1 为单次码，大于 1 为多次复用码）"
    integer used_count "已核销次数，数据库层拦截超发；表配置 WITH (fillfactor = 70) 保护热点复用码走 HOT 更新"
    timestamptz expires_at "可选过期时间（UTC）；为空表示永不过期"
    timestamptz revoked_at "可选手动吊销时间（UTC）；非空表示立即失效且不影响已激活用户"
    varchar(120) note "运营批次或发放对象备注"
    timestamptz created_at "创建时间（UTC）"
  }
  invite_redemptions {
    uuid user_id "完成核销的用户主键，直接作主键约束单名用户至多核销 1 次并省去代理主键索引"
    uuid invite_code_id "被核销的邀请码主键，禁止物理删除已有核销记录的邀请码"
    timestamptz redeemed_at "核销完成时间（UTC，取数据库 NOW()）"
  }
```

## 风险与对策

| 风险 | 严重度 | 对策 |
|---|---|---|
| 放号高峰期大量排队用户同时争抢同一个热点多次复用码（100 至 300 QPS），若持锁临界区包含多余查询或使用重锁会堵塞 PgBouncer 事务池槽位并引发超发或死锁。 | High | RedeemInviteCode 先在应用层对已激活用户做零锁短路，再在开写事务前用单条无锁只读查询拦截不存在、已吊销、已过期或已用满请求；写事务内设置 SET LOCAL lock_timeout = '2s'，固定先以 FOR NO KEY UPDATE 锁定 users（不阻塞 user_sessions 外键 FOR KEY SHARE），再在单条可写 CTE 内以数据库 NOW() 原子递增 invite_codes.used_count、写 invite_redemptions 与回填 users.activated_at；表配置 WITH (fillfactor = 70) 保障 used_count 持续走 HOT 更新，并由 CHECK (used_count <= max_uses) 与 invite_redemptions 主键 user_id 双层兜底。 |
| PostgreSQL 16 或 PgBouncer 出现短暂网络抖动、连接池耗尽或锁等待超时，若 AuthenticateSession 与 RequireSession 继续将全部错误吞为 401，会在 1,000 并发在线场景误踢全体用户下线并诱发千人重登雪崩。 | High | 修复 AuthenticateSession 仅将 ErrUnauthorized、ErrSessionExpired 与 ErrSessionRevoked 归一为 ErrUnauthorized，数据库与 PgBouncer 基础设施错误原样上抛；RequireSession 改走 writeDomainError 返回 HTTP 500 与 code=10500，前端渲染 AuthErrorView 供用户原地重试而不清除会话；同时按 1,000 并发 N-1 容错将单副本 PG_POOL_MAX_CONNS 调至 25、MinConns 设为 4、加 5 分钟连接生命周期抖动，PgBouncer DEFAULT_POOL_SIZE 建议 40 至 50，并在 PostgreSQL 16 配置 statement_timeout=5s、lock_timeout=2s 与 idle_in_transaction_session_timeout=10s 快速失败护栏；CLI 固定 maxConns=1 与 10 秒上下文超时，绝不挤占在线连接池。 |
| 上线 000004 迁移时若长时间持有 users 表 ACCESS EXCLUSIVE 锁会阻塞 1,000 并发在线鉴权查询，或因 Makefile 裸跑 psql 迁移无版本追踪表而在重跑时误将新注册排队用户全部回填激活。 | High | 000004_add_invite_codes_and_user_access.up.sql 不加显式全局事务包装，顶部设 SET lock_timeout = '3s'，先单独执行纯元数据毫秒级 ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ 立即释放表级重锁；紧接着在独立 DO 块中以 to_regclass(format('%I.invite_codes', current_schema())) IS NULL 作为一次性守卫执行行级锁回填 UPDATE，随后创建 invite_codes 与 invite_redemptions，并在 migration_test.go 中覆盖首次回填与二次重跑不误激活新排队用户的双阶段验证。 |
| 恶意已登录排队账号高频枚举邀请码，消耗应用与数据库读能力或猜中弱口令。 | High | POST /api/v1/auth/invite/redeem 在 RequireSession 之后挂接 WithUserRateLimit(10)（每副本每用户每分钟上限 10 次，超限返回 HTTP 429 与 code=10002）；无锁快检阻断输错码开启写事务与行锁；默认随机码由 crypto/rand 从 31 字符去歧义字符集生成 8 位随机段（SPOT-XXXX-XXXX，密钥空间约 8.5e11），接口将码不存在与格式错误均收敛为 code=20006 减少枚举信号；多副本部署时由边缘反向代理层同步配置限流；CLI 自定义码强制至少 4 字符并由运维避免弱口令。 |
| GitHub OAuth 上游接口超时（超过 5 秒）、返回 5xx 或用户账号未配置已验证邮箱，导致登录回调失败。 | Medium | 本期复用既有 GitHubClient（5 秒 HTTP 超时与结构化错误透传），GitHubCallback 将上游故障与无已验证邮箱分别重定向至前端 /?error=oauth_upstream_failed 与 /?error=oauth_verified_email_required，前端经 BeAlert 提示原因并允许重新发起登录，不写入半残 users 记录。 |
| 客户端因网络超时在核销成功后重放 POST /api/v1/auth/invite/redeem，或同一排队用户双开页面同时提交两枚邀请码，若幂等处理不完整会导致重复扣减配额或返回主键冲突 500。 | Medium | 已激活用户重调优先被上下文 user.IsActive() 零锁短路直接返回 200；同一排队用户并发双发时，两笔写事务在 users 行 FOR NO KEY UPDATE 处严格串行，后进入者唤醒后重读 activated_at 非空直接退出返回 200，零触碰 invite_codes 且零扣减配额。 |
| 运维执行 invite revoke 吊销外泄的多次复用码，或大额活动码包含数百名核销用户时执行 invite list 拖慢查询。 | Low | invite revoke 仅更新 invite_codes.revoked_at = COALESCE(revoked_at, NOW())，绝不修改 users.activated_at 或删除 invite_redemptions，已激活老用户不受影响；invite list 强制限制 --limit 默认 50 上限 200，在 SQL 层先按状态筛选并按 UUIDv7 主键 ic.id DESC 截断，再通过有界 LEFT JOIN LATERAL (... ORDER BY ir.redeemed_at DESC LIMIT 3) 命中 idx_invite_redemptions_code_redeemed 索引，每行仅做 O(1) 索引点查。 |