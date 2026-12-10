---
feature: SpotWay CLI 授权与令牌后端
complexity:
  level: Medium
  breakdown:
    backend: "10-14h"
    testing: "4-6h"
    total: "14-20h"
audience: [human, agent]
---

## Overview
本方案在 SpotWay 既有 Go 领域驱动设计（DDD，Domain-Driven Design）认证上下文中新增命令行工具（CLI，Command-Line Interface）浏览器回调授权与长期令牌体系，支持本地 Rust CLI 通过标准环回回调与代码交换证明密钥（PKCE，Proof Key for Code Exchange）协议获取长期访问凭证并调用全部受保护业务接口。服务端在新增的 `cli_auth_requests` 与 `cli_tokens` 两张 PostgreSQL 16 数据表中管理 10 分钟短期授权请求、2 分钟一次性授权码及 90 天滑动有效期的 `spw_` 前缀令牌，并将认证中间件 `RequireSession` 扩展为同时支持浏览器会话 Cookie 与 `Authorization: Bearer` 令牌的双通道鉴权。方案复用既有 Cloudflare Edge Worker 反向代理（增补真实客户端互联网协议地址透传头 `X-Edge-Client-IP`）、PgBouncer 事务级连接池与分批清理任务，在多副本横向扩展与可挂起微虚拟机部署形态下不引入额外缓存、消息队列或请求外后台写协程。

## Requirements
- R1: 认证领域层在 `internal/domain/auth/cli.go` 定义 `CLIAuthRequest` 与 `CLIToken` 两个聚合实体及对应常量，限定令牌前缀为 `spw_`、授权请求有效期为 10 分钟、一次性授权码有效期为 2 分钟、长期 CLI 令牌滑动有效期为 90 天、活跃时间刷新节流间隔为 1 小时、`expires_at` 顺延阈值为剩余不足 83 天（7 天滑动粒度）、已结束授权请求留存时长为 1 小时、已吊销令牌清理宽限期为 1 小时，以及单名用户活跃 CLI 令牌数量上限为 20 个。
- R2: 领域层对环回回调地址执行严格校验，限定协议为超文本传输协议（HTTP，Hypertext Transfer Protocol）、主机名为 `127.0.0.1` 或 `::1`、端口处于非特权范围 1,024 至 65,535、路径严格等于 `/callback` 且不含查询参数与片段；强制校验 PKCE 挑战值长度等于 43 字符（请求中的 `code_challenge_method` 设为可选，省略默认 `S256`，传入其他非空值一律拒绝）及防跨站请求伪造（CSRF，Cross-Site Request Forgery）参数 `state` 长度处于 16 至 128 字符之间。
- R3: 超文本传输协议接入层新增 `POST /api/v1/auth/cli/start` 公开接口，挂接 64 分片有界无指针限流器（全局硬上限 16,384 个桶，每分片上限 256 个桶，互联网协议版本 6 IPv6，Internet Protocol Version 6 按 `/64` 前缀归一化）施加每副本每来源互联网协议地址（IP，Internet Protocol）每分钟上限 10 次请求限流，并叠加单副本全局熔断上限每分钟 120 次请求；服务端生成 192 位随机不透明 `request_id`（库内只存其安全哈希算法 256 位 SHA-256，Secure Hash Algorithm 256-bit 十六进制摘要）与 8 位防混淆人工核对码 `XXXX-XXXX`（沿用去除 `0`、`O`、`1`、`I`、`L` 的 31 字符集），返回 `request_id`、`user_code`、`authorize_url` 与 `expires_at`。
- R4: 接入层新增 `RequireBrowserSession` 中间件（拒绝携带 CLI Bearer 令牌访问浏览器授权接口并固定返回 HTTP `403` 与业务码 `20003`）与独立中间件 `RequireSameOrigin`（复用 `RouterDeps.AllowedOrigin`，显式拒绝缺失 `Origin`、不匹配 `Origin` 或 `Sec-Fetch-Site` 为 `cross-site` 的请求并返回 HTTP `403` 与业务码 `20003`）；在既有 `*AuthHandler` 上新增 `GET /api/v1/auth/cli/requests/{requestId}`（每用户每分钟上限 30 次）、`POST /api/v1/auth/cli/requests/{requestId}/approve` 与 `POST /api/v1/auth/cli/requests/{requestId}/deny`（每用户每分钟上限 10 次）三个路由，全部串联 `RequireSession`、`RequireBrowserSession` 与 `RequireActiveUser`，两个写接口追加 `RequireSameOrigin`。
- R5: `CLIAuthRequest.StatusAt(now)` 按终态优先顺序派生状态：先判定 `status` 不等于 `pending` 时返回 `used`，再在 `status` 等于 `pending` 且超过 `expires_at` 时返回 `expired`；`GET /api/v1/auth/cli/requests/{requestId}` 对 `pending` 请求返回 `status`、`user_code`、`device_name`、`callback_host` 与相对秒数 `expires_in_seconds`（不返回绝对时间 `expires_at`），对 `expired` 或 `used` 请求省略敏感字段，不存在时复用既有业务码 `30001`（HTTP `404`）。
- R6: `POST /api/v1/auth/cli/requests/{requestId}/approve` 与 `POST /api/v1/auth/cli/requests/{requestId}/deny` 均采用单次数据库往返可写公用表表达式（CTE，Common Table Expression）实现：`approve` 将未过期 `pending` 请求原子流转为 `approved` 并签发 256 位随机一次性授权码（有效期 2 分钟），返回携带 `code` 与 `state` 的本机环回 `redirect_url`（已过期返回 HTTP `410` 与业务码 `20009`，已处理返回 HTTP `409` 与业务码 `20010`）；`deny` 对 `pending`、已 `denied` 及已过期的 `pending` 请求均幂等返回 HTTP `200` 与 `{"status": "denied"}`（已 `denied` 与已过期时零写锁、零死元组），对已 `approved` 或已 `consumed` 请求返回 HTTP `409` 与业务码 `20010`。
- R7: 接入层新增 `POST /api/v1/auth/cli/token` 公开接口并施加每副本每来源 IP 每分钟上限 10 次请求的限流；服务端在 Go 层预计算 `auth_code_hash` 与 `Base64URL(SHA-256(code_verifier))`，先执行无锁只读预检拦截无效或重放请求（零写锁并返回 HTTP `400` 与业务码 `20011`），再通过单次数据库往返原子可写 CTE 完成 `approved` 到 `consumed` 流转、校验批准用户仍为 `active` 并写入 90 天 `cli_tokens` 记录，随后在主语句提交后以最佳努力方式执行带 `FOR NO KEY UPDATE SKIP LOCKED` 的单条语句按最近最少使用（LRU，Least Recently Used）顺序吊销超出单用户 20 配额的旧令牌，响应返回 `access_token`、`session` 与 `user`。
- R8: 接入层扩展既有 `RequireSession` 中间件，当请求包含 `Authorization` 请求头时按严格 `Bearer spw_<token>` 路径查验 `cli_tokens` 并在校验失败时直接返回 HTTP `401` 与业务码 `20001`（不回退 Cookie），无 `Authorization` 请求头时沿用既有 `spotway_session` Cookie 鉴权；鉴权上下文注入 `*domain.User` 与 `AuthPrincipal`，使既有 16 个受保护路由零业务处理器改动即可支持 CLI 访问；在 `POST /api/v1/auth/logout` 与 `DELETE /api/v1/auth/cli/sessions/{sessionId}` 路径显式跳过活跃时间刷新，且 `POST /api/v1/auth/logout` 在 Bearer 鉴权下直接吊销当前 CLI 令牌而不修改浏览器 Cookie。
- R9: 接入层在 `*AuthHandler` 上新增 `GET /api/v1/auth/cli/sessions` 与 `DELETE /api/v1/auth/cli/sessions/{sessionId}` 两个接口（挂接 `RequireSession`、`RequireActiveUser` 与每用户每分钟上限 30 次限流），支持浏览器与 CLI 双通道查询当前用户的活跃 CLI 设备列表（上限对齐为 `LIMIT 20` 并标注 `is_current`）及按会话标识单往返 CTE 幂等吊销指定设备（已吊销重试零写锁零死元组，返回 `{"revoked": true}`；跨用户或不存在返回 HTTP `404` 与业务码 `30001`）。
- R10: 持久化层新增成对迁移脚本 `000005_add_cli_auth.up.sql` 与 `000005_add_cli_auth.down.sql` 创建 `cli_auth_requests`（默认 `fillfactor = 100`，`handled_by_user_id` 不设硬外键，只建 2 棵查询索引）与 `cli_tokens`（`fillfactor = 80`，保留 `user_id` 级联外键并建非部分索引 `idx_cli_tokens_user_created` 消除删账号全表扫描）；活跃时间刷新在同步请求路径以 200 毫秒子上下文超时与 `FOR NO KEY UPDATE SKIP LOCKED` 执行，且常规小时刷新只改未建索引列 `last_used_at`（剩余不足 83 天时才顺延 `expires_at`）以命中真实堆内仅元组更新（HOT，Heap-Only Tuple）；`cmd/server -mode=cleanup` 接入单索引双通道清理、`FOR UPDATE SKIP LOCKED`、单批事务级咨询锁 `pg_try_advisory_xact_lock`、单轮 50 批上限与 50 毫秒批间让步。

## Assumptions
- A1: 本期不在 Web 前端新增「已授权设备管理」页面，也不修改 `AppTopBar` 头像下拉菜单；已授权设备的列表查看与按标识吊销通过 CLI 调用 `GET /api/v1/auth/cli/sessions` 与 `DELETE /api/v1/auth/cli/sessions/{sessionId}` 完成，接口同时兼容浏览器 Cookie 以便后续 Web 端直接接入。
- A2: 排队中（`waitlisted`）账号必须在 `/cli-auth` 页面通过既有 `WaitlistView` 与 `POST /api/v1/auth/invite/redeem` 激活为 `active` 状态后，方可读取或确认 CLI 授权请求；服务端不在 `cli_tokens` 中为未激活账号签发长期令牌。基于该边界，任意持有 CLI Bearer 令牌的账号均已处于 `active` 态，既有 `POST /api/v1/auth/invite/redeem` 挂接 `RequireSession` 后对 Bearer 令牌只作为零锁幂等兼容路径（后端零改动），一期 CLI 侧不面向未激活用户暴露无可达入口的 `spotway auth redeem` 流程。
- A3: 本期采用标准 RFC 8252 浏览器环回回调模式，不提供终端轮询授权状态的接口；用户点击浏览器「取消」按钮后页面停留在 `CliDeniedView`，服务端立即将 `cli_auth_requests.status` 更新为 `denied` 防止链接被重放，本地终端在用户按下 `Ctrl+C` 或 10 分钟等待超时后退出。
- A4: 沿用 SpotWay 1,000 名并发读写用户、稳态 500 至 1,000 每秒查询数（QPS，Queries Per Second）与 4 副本无状态部署基线，CLI 令牌鉴权复用既有 PgBouncer 事务级连接池（`DEFAULT_POOL_SIZE = 40`、`MAX_CLIENT_CONN = 1000`）与 PostgreSQL 16 主库；同时兼容 `backend/fly.toml` 当前 `512mb` 内存、`PG_POOL_MAX_CONNS = 5` 与 `auto_stop_machines = "suspend"` 的低成本部署形态，因此不引入在 HTTP 返回后仍持留连接的后台异步写协程。
- A5: `cli_tokens.user_id` 保留数据库级外键约束 `REFERENCES users(id) ON DELETE CASCADE`，并配套非部分索引 `idx_cli_tokens_user_created ON cli_tokens (user_id, created_at DESC)`，在保留删账号即时级联吊销能力的同时消除 `DELETE FROM users` 对 `cli_tokens` 的全表顺序扫描；短期 10 分钟握手表 `cli_auth_requests.handled_by_user_id` 改为纯可空 `UUID` 逻辑关联而不设硬外键，由 `ConsumeAuthCodeAndCreateToken` 的 `JOIN users` 强校验账号存在与激活态，同步消除删账号对 `cli_auth_requests` 的全表扫描与批准路径的 `users` 行锁。
- A6: Cloudflare Edge Worker 向外部源站发起回源请求时 `CF-Connecting-IP` 存在被边缘剥离或改写的风险，因此 `deploy/cloudflare-edge/src/worker.js` 在 `handleApiProxy` 中先删除外部可能伪造的 `x-edge-client-ip`，再将 `request.headers.get("cf-connecting-ip")` 写入 `X-Edge-Client-IP` 并随 `X-Edge-Secret` 一并转发；后端在配置 `EDGE_SHARED_SECRET` 非空时优先读取 `X-Edge-Client-IP`，回退读取 `CF-Connecting-IP` 与 `r.RemoteAddr` 主机部分，本地未配置 `EDGE_SHARED_SECRET` 时直接解析 `r.RemoteAddr` 主机部分。
- A7: 公开接口限流由进程内 64 分片有界无指针限流器承担（`/start` 单 IP 每副本每分钟 10 次且单副本全局熔断每分钟 120 次，`/token` 单 IP 每副本每分钟 10 次，IPv6 按 `/64` 归并，单限流器硬上限 16,384 个桶以控制 `512mb` 实例内存）；在 4 副本部署下配合 192 位随机 `request_id`、256 位随机一次性 `code` 与 2 分钟换票窗口阻断在线暴力枚举与匿名写洪泛。
- A8: 历史迁移 `000002`、`000003` 与 `000004` 已在目标环境落地，本次变更落为编号 `000005` 的成对增量迁移文件，延续 `SET lock_timeout = '3s'` 与 `CREATE TABLE IF NOT EXISTS` 幂等写法以兼容现有 `Makefile` 中 `psql` 直接执行方式；生产 1,000 并发专用数据库推荐每 15 分钟单 runner 调度一次 `cmd/server -mode=cleanup`（低成本 Neon 免费版维持每日调度以节约唤醒额度）。

## ArchitectureChanges
- new database migration and compose wiring: 新增 `backend/migrations/000005_add_cli_auth.up.sql` 与 `.down.sql`，新建 `cli_auth_requests`（13 列，默认 `fillfactor = 100`，`handled_by_user_id` 无硬外键，只建 `uq_cli_auth_requests_token_hash` 与 `idx_cli_auth_requests_expires_at` 两棵索引）与 `cli_tokens`（`fillfactor = 80`，保留 `user_id` 级联外键，建 `uq_cli_tokens_token_hash`、非部分索引 `idx_cli_tokens_user_created`、`idx_cli_tokens_expires_at` 与部分索引 `idx_cli_tokens_revoked_at`）；同步在 `docker-compose.yml` 与 `Makefile` 注册 `000005` 迁移文件。
- edge worker client IP forwarding: 在 `deploy/cloudflare-edge/src/worker.js` 的 `handleApiProxy` 中剥离客户端伪造的 `x-edge-client-ip` 并复制 `cf-connecting-ip` 注入 `X-Edge-Client-IP`，同步在 `deploy/cloudflare-edge/test/sigv4.test.mjs` 补充透传与防伪造单测。
- extended `auth` domain boundary: 新增 `backend/internal/domain/auth/cli.go` 定义 `CLIAuthRequest`（含终态优先 `StatusAt`）与 `CLIToken`（含 `NeedsTouch` 与 `NeedsExpirySlide`）实体、环回回调地址校验器、PKCE `S256` 校验器与 `XXXX-XXXX` 核对码生成器；在 `backend/internal/domain/auth/errors.go` 新增 7 个 CLI 授权领域哨兵错误；在 `backend/internal/domain/auth/repository.go` 新增独立 `CLIAuthRepository` 端口接口，保持既有 `AuthRepository` 契约零改动。
- new `cli-auth-service` application service: 新增 `backend/internal/application/auth/cli_service.go` 编排发起授权、查询请求详情、浏览器批准、浏览器拒绝、PKCE 换取长期令牌、Bearer 令牌鉴权（含 `200ms` 超时同步 `SKIP LOCKED` 节流刷新与 7 天 `expires_at` 顺延）、列举会话、吊销会话与分批清理用例。
- new PostgreSQL CLI auth repository: 新增 `backend/internal/infrastructure/persistence/postgres/cli_auth_repository.go` 实现 `domain.CLIAuthRepository`，落地单往返 CTE 版 `ApproveCLIAuthRequest`、`DenyCLIAuthRequest` 与 `RevokeCLIToken`，无锁预检加单往返可写 CTE 版 `ConsumeAuthCodeAndCreateToken` 及提交后最佳努力 `FOR NO KEY UPDATE SKIP LOCKED` 20 令牌 LRU 淘汰，双语句分离热点与顺延的 `TouchCLIToken`（带 `FOR NO KEY UPDATE SKIP LOCKED`），以及双单索引拆分、带 `FOR UPDATE SKIP LOCKED` 与单批 `pg_try_advisory_xact_lock` 的清理方法。
- dual-channel auth middleware, sharded rate limiter, and unified `*AuthHandler`: 在 `backend/internal/interfaces/http/response.go` 复用 `CodeNotFound (30001)` 处理两处 404 并只新增 `20009`、`20010`、`20011` 三个专属业务码；在 `backend/internal/interfaces/http/rate_limiter.go` 新增 64 分片有界无指针 `ShardedRateLimiter`、`extractClientIP`（优先 `X-Edge-Client-IP` 与 IPv6 `/64` 归一）、`WithIPRateLimit` 与 `WithGlobalRateLimit`；在 `backend/internal/interfaces/http/auth_handler.go` 扩展 `RequireSession` 与 `RequireSessionNoTouch`、新增 `RequireBrowserSession`、扩展 Bearer `Logout` 并经 `WithCLIAuth(cliSvc)` 挂载 CLI 服务；新增 `backend/internal/interfaces/http/cli_auth_handler.go` 将 7 个 CLI 处理器直接定义在 `*AuthHandler` 上（不拆分 `CLIAuthHandler`）；在 `backend/internal/interfaces/http/router.go` 新增独立 `RequireSameOrigin(allowedOrigin)` 并注册全部 7 条路由与限流链。
- server wiring and bounded cleanup integration: 在 `backend/cmd/server/main.go` 装配 `CLIAuthRepository` 与 `CLIAuthService` 并挂载至 `AuthHandler`，在 `runCleanupMode` 中追加 `cli_auth_requests` 与 `cli_tokens` 的清理循环（单表每轮上限 50 批、批间休眠 50 毫秒，单批事务内咨询锁提交即释放）。

## ExternalDependencies
- Cloudflare Edge Worker: 生产环境前端静态资源与 `/api/*` 反向代理层，负责透传 `Authorization` 与 `Cookie` 请求头、向后端注入 `X-Edge-Secret` 共享密钥并将 `CF-Connecting-IP` 显式写入防伪造的 `X-Edge-Client-IP` 请求头。
- PgBouncer: 部署于多副本 Go 服务与 PostgreSQL 16 之间的事务级连接池（`POOL_MODE = transaction`、`DEFAULT_POOL_SIZE = 40`、`MAX_CLIENT_CONN = 1000`），承载 CLI 令牌高频鉴权、单往返可写 CTE 换票与会话查询的连接复用。
- PostgreSQL 16: 主业务关系数据库，持久化 `cli_auth_requests`、`cli_tokens` 及既有 `users` 与 `user_sessions` 表，并施加角色级 `statement_timeout = 5s`、`lock_timeout = 2s` 与 `idle_in_transaction_session_timeout = 10s` 超时护栏。

## ExternalSystems
```yaml
- name: Cloudflare Edge Worker
  kind: edge-proxy
  direction: inbound
- name: PgBouncer
  kind: connection-pooler
  direction: bidirectional
- name: PostgreSQL 16
  kind: relational-database
  direction: bidirectional
```

## Modules
```yaml
- name: http-gateway
  domain: 接入层
  role: "Ingress（internal/interfaces/http）：提供 64 分片有界限流器（IPv6 /64 归一与单副本全局熔断）、双通道 RequireSession / RequireSessionNoTouch、RequireBrowserSession 与独立 RequireSameOrigin 中间件，在既有 *AuthHandler 上挂载 7 个 CLI 路由并复用 30001 收敛错误码"
  reads: [cli-auth-env, users, user_sessions, cli_tokens, cli_auth_requests]
  writes: []
  changes:
    - "在 response.go 新增 CodeCLIAuthRequestExpired (20009/410)、CodeCLIAuthRequestAlreadyHandled (20010/409) 与 CodeCLIAuthGrantInvalid (20011/400)，并将 ErrCLIAuthRequestNotFound 与 ErrCLISessionNotFound 映射至既有 CodeNotFound (30001/404)"
    - "在 rate_limiter.go 新增 64 分片有界无指针 ShardedRateLimiter（上限 16,384 桶）、extractClientIP（优先 X-Edge-Client-IP 且 IPv6 按 /64 归一）、WithIPRateLimit 与 WithGlobalRateLimit"
    - "在 auth_handler.go 扩展 RequireSession 与 RequireSessionNoTouch（登出与吊销路由跳过刷新）、新增 RequireBrowserSession、扩展 Logout 的 Bearer 分支并新增 WithCLIAuth(cliSvc)"
    - "新增 cli_auth_handler.go 在 *AuthHandler 上实现 7 个 CLI 处理器，并在 router.go 新增独立 RequireSameOrigin(allowedOrigin)（拒绝空 Origin）与路由限流注册"

- name: cli-auth-service
  domain: 认证域
  role: "Service（internal/application/auth/cli_service.go 与 internal/domain/auth/cli.go）：校验环回回调地址与 PKCE S256 不变式，签发核对码、一次性授权码与 spw_ 长期令牌，编排无锁预检换票、200 毫秒同步 SKIP LOCKED 节流刷新（7 天顺延 expires_at）、会话列举与吊销用例"
  reads: [cli-auth-env, users, cli_auth_requests, cli_tokens]
  writes: [cli_auth_requests, cli_tokens]
  changes:
    - "新增 domain/auth/cli.go 实现 CLIAuthRequest（含终态优先 StatusAt）、CLIToken（含 NeedsTouch 与 NeedsExpirySlide）、ValidateLoopbackCallbackURL、NormalizeDeviceName、ValidateCLIState、ValidatePKCEChallenge、ValidatePKCEVerifier、VerifyPKCE 与 GenerateCLIUserCode"
    - "在 domain/auth/errors.go 新增 7 个 CLI 授权哨兵错误，在 domain/auth/repository.go 新增 CLIAuthRepository 端口接口"
    - "新增 application/auth/cli_service.go 实现 CLIAuthService 的 Start、GetRequestStatus、Approve、Deny、ExchangeToken、AuthenticateToken（含 skipTouch 开关与 200ms 同步刷新降级）、ListSessions、RevokeSession、PurgeCLIAuthRequestsBatch 与 PurgeExpiredCLITokensBatch"

- name: auth-postgres-repo
  domain: 认证域
  role: "Infrastructure（internal/infrastructure/persistence/postgres）：执行单往返 CTE 状态流转与幂等吊销、无锁预检加单往返可写 CTE 换票、提交后 SKIP LOCKED 20 令牌 LRU 淘汰、HOT 友好的双分支 TouchCLIToken，以及单索引双通道加事务级咨询锁的清理查询"
  reads: [users, user_sessions, cli_auth_requests, cli_tokens]
  writes: [user_sessions, cli_auth_requests, cli_tokens]
  changes:
    - "新增 backend/migrations/000005_add_cli_auth.{up,down}.sql 创建 cli_auth_requests（13 列、默认 fillfactor=100、无硬外键、2 棵索引）与 cli_tokens（fillfactor=80、非部分 idx_cli_tokens_user_created 索引）"
    - "新增 infrastructure/persistence/postgres/cli_auth_repository.go 实现 CLIAuthRepository 全部持久化、CTE 与咨询锁分批清理方法"

- name: cleanup-runner
  domain: 运维清理域
  role: "Ingress（backend/cmd/server/main.go -mode=cleanup）：按单批 1,000 行、单表每轮上限 50 批、批间休眠 50 毫秒的方式，清理超过 1 小时留存期的 cli_auth_requests、已过期或已吊销超过 1 小时的 cli_tokens 及过期 user_sessions"
  reads: [cli_auth_requests, cli_tokens, user_sessions]
  writes: [cli_auth_requests, cli_tokens, user_sessions]
  changes:
    - "在 cmd/server/main.go 装配 CLIAuthRepository 与 CLIAuthService 并注入 AuthHandler，在 runCleanupMode 中新增带 50 批上限与 50 毫秒批间让步的 PurgeCLIAuthRequestsBatch 与 PurgeExpiredCLITokensBatch 循环"
```

## Flows
```yaml
- name: cli-browser-callback-login-and-token-exchange
  steps:
    - from: user
      to: Cloudflare Edge Worker
      message: "CLI: POST /api/v1/auth/cli/start（携带 device_name、loopback callback_url、state、code_challenge 与可选 code_challenge_method）"
    - from: Cloudflare Edge Worker
      to: http-gateway
      message: "剥离伪造头后写入 X-Edge-Client-IP 与 X-Edge-Secret 并转发 POST /api/v1/auth/cli/start"
    - from: http-gateway
      to: cli-auth-service
      message: "经 64 分片 IP 限流（10/min，IPv6 按 /64）与副本全局熔断（120/min）后调用 CLIAuthService.Start"
    - from: cli-auth-service
      to: auth-postgres-repo
      message: "校验环回地址与 PKCE 参数，生成 192 位 request_id 与 XXXX-XXXX 核对码并调用 CreateCLIAuthRequest"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "经事务级连接池执行 INSERT INTO cli_auth_requests"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "写入 10 分钟有效期的 pending 授权请求行"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回插入确认"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回持久化结果"
    - from: auth-postgres-repo
      to: cli-auth-service
      message: "返回创建成功"
    - from: cli-auth-service
      to: http-gateway
      message: "返回 request_id、user_code、authorize_url 与 expires_at"
    - from: http-gateway
      to: user
      message: "HTTP 201 Created 返回授权参数，CLI 打开浏览器访问 /cli-auth?req={request_id}"
    - from: user
      to: Cloudflare Edge Worker
      message: "浏览器: 携带 spotway_session Cookie 请求 GET /api/v1/auth/cli/requests/{requestId}"
    - from: Cloudflare Edge Worker
      to: http-gateway
      message: "转发 GET /api/v1/auth/cli/requests/{requestId}"
    - from: http-gateway
      to: cli-auth-service
      message: "校验浏览器 Cookie 与 active 状态后调用 CLIAuthService.GetRequestStatus"
    - from: cli-auth-service
      to: auth-postgres-repo
      message: "按 request_token_hash 查询 cli_auth_requests 记录"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "执行只读点查 SELECT FROM cli_auth_requests"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "按 uq_cli_auth_requests_token_hash 索引返回请求状态"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回请求行"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回查询结果"
    - from: auth-postgres-repo
      to: cli-auth-service
      message: "返回 CLIAuthRequest 聚合"
    - from: cli-auth-service
      to: http-gateway
      message: "按终态优先 StatusAt 派生状态，pending 时返回核对码、设备名、callback_host 与 expires_in_seconds"
    - from: http-gateway
      to: user
      message: "HTTP 200 OK 渲染 CliAuthorizeView 供用户核对信息"
    - from: user
      to: Cloudflare Edge Worker
      message: "浏览器: 用户点击确认授权，发送 POST /api/v1/auth/cli/requests/{requestId}/approve"
    - from: Cloudflare Edge Worker
      to: http-gateway
      message: "转发 POST /api/v1/auth/cli/requests/{requestId}/approve"
    - from: http-gateway
      to: cli-auth-service
      message: "通过 RequireBrowserSession、RequireActiveUser、RequireSameOrigin（拒空 Origin）与 10/min 限流后调用 CLIAuthService.Approve"
    - from: cli-auth-service
      to: auth-postgres-repo
      message: "生成 256 位一次性授权码哈希并调用单往返 CTE ApproveCLIAuthRequest"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "执行单条可写 CTE 更新 pending 行为 approved 并直接判别冲突或过期"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "只在 status='pending' 且未过期时流转为 approved 并写入 2 分钟 auth_code_hash（零索引列改动命中 HOT）"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回 callback_url 与 state"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回单往返更新结果"
    - from: auth-postgres-repo
      to: cli-auth-service
      message: "返回 callback_url 与 state"
    - from: cli-auth-service
      to: http-gateway
      message: "拼接本机环回 redirect_url（含 code 与 state）"
    - from: http-gateway
      to: user
      message: "HTTP 200 OK 返回 redirect_url，浏览器跳转 127.0.0.1 环回服务"
    - from: user
      to: Cloudflare Edge Worker
      message: "CLI: 收到本机回调后调用 POST /api/v1/auth/cli/token（携带 request_id、code 与 code_verifier）"
    - from: Cloudflare Edge Worker
      to: http-gateway
      message: "写入 X-Edge-Client-IP 后转发 POST /api/v1/auth/cli/token"
    - from: http-gateway
      to: cli-auth-service
      message: "经 64 分片 IP 限流（10/min）后调用 CLIAuthService.ExchangeToken"
    - from: cli-auth-service
      to: auth-postgres-repo
      message: "在 Go 预计算 code_hash 与 expected_code_challenge，先无锁预检再调用 1-RTT 可写 CTE ConsumeAuthCodeAndCreateToken"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "先无锁只读 JOIN 预检拦截非法请求（0 写锁），通过后执行单条自动提交可写 CTE 消费授权码并写入 cli_tokens，提交后最佳努力执行 SKIP LOCKED 20 令牌 LRU 淘汰"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "单往返原子流转 cli_auth_requests 为 consumed 并插入 90 天 cli_tokens 记录，随后以 SKIP LOCKED 淘汰超配额旧令牌"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回新令牌与用户实体"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回持久化结果"
    - from: auth-postgres-repo
      to: cli-auth-service
      message: "返回签发结果"
    - from: cli-auth-service
      to: http-gateway
      message: "返回 access_token、session 与 user"
    - from: http-gateway
      to: user
      message: "HTTP 200 OK 返回长期 CLI 令牌，CLI 写入 0600 凭据文件并渲染回执页"

- name: cli-bearer-auth-session-management-and-logout
  steps:
    - from: user
      to: Cloudflare Edge Worker
      message: "CLI: 携带 Authorization: Bearer spw_... 请求业务接口、GET /api/v1/auth/cli/sessions、DELETE /api/v1/auth/cli/sessions/{sessionId} 或 POST /api/v1/auth/logout"
    - from: Cloudflare Edge Worker
      to: http-gateway
      message: "透传 Authorization 请求头并转发至后端"
    - from: http-gateway
      to: cli-auth-service
      message: "RequireSession 调用 AuthenticateToken（logout 与 DELETE sessions 走 RequireSessionNoTouch 跳过刷新）"
    - from: cli-auth-service
      to: auth-postgres-repo
      message: "按 token_hash 只读查验活跃令牌；若距上次活跃达 1 小时则以 200 毫秒超时执行 FOR NO KEY UPDATE SKIP LOCKED 刷新（剩余满 83 天只改 last_used_at，不足 83 天同步顺延 expires_at）"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "执行只读 JOIN 点查 cli_tokens 与 users，按需执行单条 SKIP LOCKED HOT 更新"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "经 uq_cli_tokens_token_hash 索引返回令牌与用户记录"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回行记录"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回校验结果"
    - from: auth-postgres-repo
      to: cli-auth-service
      message: "返回活跃 User 与 CLIToken"
    - from: cli-auth-service
      to: http-gateway
      message: "注入 User 与 AuthPrincipal(Method=cli_token, CLITokenID) 后进入下游处理器"
    - from: http-gateway
      to: cli-auth-service
      message: "会话管理或登出接口调用 ListSessions（LIMIT 20）或单往返 CTE RevokeSession"
    - from: cli-auth-service
      to: auth-postgres-repo
      message: "按 idx_cli_tokens_user_created 倒序查询活跃设备，或经单往返 CTE 只在 revoked_at IS NULL 时写入吊销时间（重复调用零写锁）"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "执行 cli_tokens 列表查询或单往返 CTE 吊销"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "完成会话读取或即时吊销"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回受影响记录"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回持久化结果"
    - from: auth-postgres-repo
      to: cli-auth-service
      message: "返回会话列表或吊销确认"
    - from: cli-auth-service
      to: http-gateway
      message: "返回 JSON 响应载荷"
    - from: http-gateway
      to: user
      message: "HTTP 200 OK 返回业务数据、设备列表或吊销结果"

- name: cli-auth-deny-and-batched-cleanup
  steps:
    - from: user
      to: Cloudflare Edge Worker
      message: "浏览器: 用户点击取消，发送 POST /api/v1/auth/cli/requests/{requestId}/deny"
    - from: Cloudflare Edge Worker
      to: http-gateway
      message: "转发 POST /api/v1/auth/cli/requests/{requestId}/deny"
    - from: http-gateway
      to: cli-auth-service
      message: "校验浏览器 Cookie、active 状态、RequireSameOrigin 与 10/min 限流后调用 CLIAuthService.Deny"
    - from: cli-auth-service
      to: auth-postgres-repo
      message: "调用单往返 CTE DenyCLIAuthRequest（pending 置为 denied，已 denied 与已过期 pending 零写锁幂等返回成功）"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "执行单条可写 CTE 更新或判别当前状态"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "持久化拒绝态并阻断后续批准或换票"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回状态确认"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回结果"
    - from: auth-postgres-repo
      to: cli-auth-service
      message: "返回 denied 状态"
    - from: cli-auth-service
      to: http-gateway
      message: "返回 status=denied"
    - from: http-gateway
      to: user
      message: "HTTP 200 OK，前端渲染 CliDeniedView"
    - from: cleanup-runner
      to: cli-auth-service
      message: "定时任务每 15 分钟运行 cmd/server -mode=cleanup，循环调用 PurgeCLIAuthRequestsBatch 与 PurgeExpiredCLITokensBatch（单批 1,000 行、单表上限 50 批、批间休眠 50 毫秒）"
    - from: cli-auth-service
      to: auth-postgres-repo
      message: "下发超过 1 小时留存期的请求清理，以及过期令牌与已吊销超 1 小时令牌两条独立单索引清理"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "每批短事务内先获取 pg_try_advisory_xact_lock，再执行单索引 FOR UPDATE SKIP LOCKED LIMIT 1000 删除并立即提交释放锁"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "分别经 idx_cli_auth_requests_expires_at、idx_cli_tokens_expires_at 与 idx_cli_tokens_revoked_at 删除超期行（空闲态零堆扫）"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "返回本批删除行数"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回删除计数直至单批行数小于 1,000 或达到 50 批上限"
```

## ProvidedAPIs
```yaml
- method: POST
  path: /api/v1/auth/cli/start
  request:
    device_name: "MacBook-Pro.local"
    callback_url: "http://127.0.0.1:54321/callback"
    state: "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM"
    code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
    code_challenge_method: "S256"
  request_schema:
    device_name: "string (必填，去空白后 1 至 64 个 Unicode 字符，禁止控制字符)"
    callback_url: "string (必填，严格限定 http://127.0.0.1:<port>/callback 或 http://[::1]:<port>/callback，端口 1,024 至 65,535，不含查询参数与片段)"
    state: "string (必填，16 至 128 字符，只允许字母、数字、连字符与下划线)"
    code_challenge: "string (必填，严格 43 字符的 Base64URL 无填充 SHA-256 挑战值)"
    code_challenge_method: "string (可选，省略默认 S256，传入其他非空值一律返回 HTTP 400 与业务码 10001；非幂等发起接口，重试生成新请求与新核对码，旧请求 10 分钟自动失效)"
  response:
    code: 0
    msg: ""
    data:
      request_id: "r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm"
      user_code: "K7M2-P9QX"
      authorize_url: "https://spotway.app/cli-auth?req=r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm"
      expires_at: "2026-12-10T10:10:00Z"
  response_schema:
    data.request_id: "string (192 位随机 Base64URL 不透明请求标识，库内只存 SHA-256 摘要)"
    data.user_code: "string (8 位防混淆人工核对码，格式 XXXX-XXXX)"
    data.authorize_url: "string (FrontendBaseURL 拼接 /cli-auth?req={request_id})"
    data.expires_at: "string (RFC3339 UTC 时间戳，创建时间加 10 分钟)"
  auth: public（64 分片有界限流器每副本每来源 IP 每分钟上限 10 次且 IPv6 按 /64 归一，叠加单副本全局熔断每分钟上限 120 次；超限返回 HTTP 429 与业务码 10002）
  summary: "由本地 CLI 发起浏览器回调授权请求，创建 10 分钟有效的 pending 记录并返回核对码与授权链接。"

- method: GET
  path: /api/v1/auth/cli/requests/{requestId}
  request:
    path:
      requestId: "r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm"
  request_schema:
    path.requestId: "string (必填，来自 /cli-auth?req= 参数的 192 位随机请求标识)"
  response:
    code: 0
    msg: ""
    data:
      status: "pending"
      user_code: "K7M2-P9QX"
      device_name: "MacBook-Pro.local"
      callback_host: "127.0.0.1:54321"
      expires_in_seconds: 582
  response_schema:
    data.status: "enum: pending | expired | used (终态优先：approved、consumed、denied 均归一化为 used，未处理的超期 pending 归一化为 expired)"
    data.user_code: "string (可选，只在 status 为 pending 时返回)"
    data.device_name: "string (可选，只在 status 为 pending 时返回)"
    data.callback_host: "string (可选，只在 status 为 pending 时返回，不含路径的 host:port)"
    data.expires_in_seconds: "int (可选，服务端计算的剩余有效秒数，只在 status 为 pending 时返回，直接驱动原型倒计时并规避客户端时钟偏移)"
  auth: browser-session 与 active-user（强制 spotway_session Cookie 且拒绝 Bearer 令牌，每用户每分钟上限 30 次限流；不存在返回 HTTP 404 与业务码 30001）
  summary: "供 /cli-auth 页面读取待授权请求的展示信息，并在请求已过期或已使用时隐藏敏感上下文。"

- method: POST
  path: /api/v1/auth/cli/requests/{requestId}/approve
  request:
    path:
      requestId: "r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm"
  request_schema:
    path.requestId: "string (必填；单次状态流转契约，只允许首个处于 10 分钟有效期内的请求成功，并发或重复调用返回 HTTP 409 与业务码 20010)"
  response:
    code: 0
    msg: ""
    data:
      redirect_url: "http://127.0.0.1:54321/callback?code=8aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcdef&state=q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM"
  response_schema:
    data.redirect_url: "string (带 2 分钟一次性授权码 code 与原样 state 的本机环回跳转地址)"
  auth: browser-session、active-user 与 same-origin（强制 spotway_session Cookie、非空 Origin 匹配 AllowedOrigin 且拒绝 Sec-Fetch-Site=cross-site，每用户每分钟上限 10 次限流；过期返回 HTTP 410 与业务码 20009，已处理返回 HTTP 409 与业务码 20010，不存在返回 HTTP 404 与业务码 30001）
  summary: "由用户在浏览器确认授权，通过单往返 CTE 将 pending 请求原子流转为 approved 并签发 2 分钟一次性授权码。"

- method: POST
  path: /api/v1/auth/cli/requests/{requestId}/deny
  request:
    path:
      requestId: "r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm"
  request_schema:
    path.requestId: "string (必填；1 小时留存窗口内对 pending、已 denied 及已过期 pending 请求均幂等返回 200 且后两者零写锁；已 approved 或已 consumed 返回 HTTP 409 与业务码 20010，清理后或不存在返回 HTTP 404 与业务码 30001)"
  response:
    code: 0
    msg: ""
    data:
      status: "denied"
  response_schema:
    data.status: "string (固定返回 denied)"
  auth: browser-session、active-user 与 same-origin（强制 spotway_session Cookie 与非空同源校验，每用户每分钟上限 10 次限流）
  summary: "由用户在浏览器取消本次 CLI 授权请求，阻断该链接被后续批准或重放。"

- method: POST
  path: /api/v1/auth/cli/token
  request:
    request_id: "r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm"
    code: "8aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcdef"
    code_verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
  request_schema:
    request_id: "string (必填，start 接口返回的请求标识)"
    code: "string (必填，本机回调收到的 2 分钟一次性授权码；严格单次消费，重放返回 HTTP 400 与业务码 20011)"
    code_verifier: "string (必填，RFC 7636 规范 43 至 128 字符 PKCE 验证器，其 SHA-256 Base64URL 摘要必须等于 code_challenge)"
  response:
    code: 0
    msg: ""
    data:
      access_token: "spw_7kLmNoPqRsTuVwXyZ0123456789abcdefghijklmnop"
      session:
        id: "0195a2b4-7c8d-7e9f-a012-3456789abcde"
        device_name: "MacBook-Pro.local"
        created_at: "2026-12-10T10:01:00Z"
        last_used_at: "2026-12-10T10:01:00Z"
        expires_at: "2027-03-10T10:01:00Z"
        is_current: true
      user:
        id: "0195a100-0000-7000-8000-000000000001"
        display_name: "林屿"
        email: "linyu@spotway.app"
        avatar_url: "https://avatars.githubusercontent.com/u/42"
        access_status: "active"
  response_schema:
    data.access_token: "string (带 spw_ 前缀的 256 位随机长期令牌，只在本次响应明文返回一次)"
    data.session: "CLISessionDTO (新建 CLI 设备会话摘要，含初始 90 天 expires_at 与 is_current=true)"
    data.user: "UserDTO (与 GET /api/v1/auth/me 一致的用户信息结构)"
  auth: public（受 2 分钟一次性授权码与 PKCE S256 强校验约束，64 分片有界限流器每副本每来源 IP 每分钟上限 10 次且 IPv6 按 /64 归一；校验失败或授权码过期返回 HTTP 400 与业务码 20011）
  summary: "由本地 CLI 凭一次性授权码与 PKCE 验证器经无锁预检加单往返可写 CTE 原子换取 90 天滑动有效期的长期访问令牌。"

- method: GET
  path: /api/v1/auth/cli/sessions
  request: {}
  response:
    code: 0
    msg: ""
    data:
      sessions:
        - id: "0195a2b4-7c8d-7e9f-a012-3456789abcde"
          device_name: "MacBook-Pro.local"
          created_at: "2026-12-10T10:01:00Z"
          last_used_at: "2026-12-10T12:15:00Z"
          expires_at: "2027-03-10T10:01:00Z"
          is_current: true
  response_schema:
    data.sessions: "list[CLISessionDTO] (按 created_at 倒序返回当前用户全部未吊销且未过期的 CLI 会话，单次上限 LIMIT 20 对齐 MaxActiveCLITokensPerUser；浏览器 Cookie 调用时 is_current 恒为 false)"
  auth: session（支持 CLI Bearer 令牌或浏览器 Cookie）与 active-user（每用户每分钟上限 30 次限流）
  summary: "列出当前用户全部活跃 CLI 授权设备与最近活跃时间，不返回任何令牌明文或哈希。"

- method: DELETE
  path: /api/v1/auth/cli/sessions/{sessionId}
  request:
    path:
      sessionId: "0195a2b4-7c8d-7e9f-a012-3456789abcde"
  request_schema:
    path.sessionId: "string (必填，UUID 格式的 CLI 会话标识；吊销后 1 小时清理宽限期内重复调用保持零写锁幂等返回 200，行不存在或属于他人时返回 HTTP 404 与业务码 30001)"
  response:
    code: 0
    msg: ""
    data:
      revoked: true
  response_schema:
    data.revoked: "bool (固定为 true)"
  auth: session（支持 CLI Bearer 令牌或浏览器 Cookie，Bearer 路径走 RequireSessionNoTouch 跳过刷新）与 active-user（每用户每分钟上限 30 次限流）
  summary: "按会话标识即时吊销当前用户所属的指定 CLI 令牌。"

- method: POST
  path: /api/v1/auth/logout
  request: {}
  response:
    code: 0
    msg: ""
    data:
      logged_out: true
  response_schema:
    data.logged_out: "bool (固定为 true；使用 CLI Bearer 令牌调用时走 RequireSessionNoTouch 跳过刷新并吊销当前 cli_tokens 行且不下发 Set-Cookie，使用浏览器 Cookie 调用时保持既有行为；已吊销令牌再次调用返回 HTTP 401 与业务码 20001)"
  auth: session（支持 CLI Bearer 令牌或浏览器 Cookie，沿用既有放行排队用户策略）
  summary: "扩展既有登出接口以支持 CLI Bearer 令牌自吊销，并保留浏览器会话登出行为不变。"
```

## ConsumedAPIs
```yaml
[]
```

## Data
```yaml
- table: cli_auth_requests
  new: true
  columns:
    - { id: "uuid primary key", comment: "内部主键，使用通用唯一识别码版本 7（UUIDv7，Universally Unique Identifier Version 7）保持索引写入局部性" }
    - { request_token_hash: "char(64) not null", comment: "192 位随机 request_id 的 SHA-256 十六进制摘要" }
    - { user_code: "varchar(9) not null", comment: "XXXX-XXXX 人工核对码，字符集排除 0、O、1、I、L" }
    - { device_name: "varchar(64) not null", comment: "请求设备名称，展示于浏览器确认卡并继承至 cli_tokens" }
    - { callback_url: "varchar(128) not null", comment: "已校验的本机环回回调地址，限定 127.0.0.1 或 ::1 的 /callback" }
    - { state: "varchar(128) not null", comment: "CLI 生成的防 CSRF 随机状态串，原样回传给本机回调" }
    - { code_challenge: "char(43) not null", comment: "PKCE S256 Base64URL 挑战摘要，固定 43 字符" }
    - { status: "varchar(16) not null default 'pending'", comment: "持久化状态：pending、approved、denied 或 consumed；expired 由终态优先 StatusAt 派生" }
    - { handled_by_user_id: "uuid", comment: "可空，执行批准或拒绝操作的浏览器用户标识（逻辑关联 users.id，无 DDL 外键）" }
    - { auth_code_hash: "char(64)", comment: "可空，批准后签发的 256 位一次性授权码 SHA-256 十六进制摘要" }
    - { auth_code_expires_at: "timestamptz", comment: "可空，一次性授权码过期时间，为批准时间加 2 分钟" }
    - { expires_at: "timestamptz not null", comment: "授权请求过期时间，为创建时间加 10 分钟" }
    - { created_at: "timestamptz not null default now()", comment: "记录创建时间" }
  indexes:
    - columns: request_token_hash
      unique: true
      name: uq_cli_auth_requests_token_hash
    - columns: expires_at
      name: idx_cli_auth_requests_expires_at
  relationships:
    - { column: handled_by_user_id, references: "users.id", cardinality: many-to-zero-or-one, note: "逻辑关联，无 DDL 外键" }

- table: cli_tokens
  new: true
  columns:
    - { id: "uuid primary key", comment: "CLI 会话标识，使用 UUIDv7 并对外暴露为 session.id" }
    - { user_id: "uuid not null references users(id) on delete cascade", comment: "令牌所属账号标识" }
    - { token_hash: "char(64) not null", comment: "spw_ 长期令牌的 SHA-256 十六进制摘要" }
    - { device_name: "varchar(64) not null", comment: "已授权设备名称，复制自 cli_auth_requests.device_name" }
    - { last_used_at: "timestamptz not null", comment: "最近活跃时间，未建索引，初始等于 created_at 并按 1 小时间隔节流刷新以命中 HOT" }
    - { expires_at: "timestamptz not null", comment: "滑动过期时间，初始为签发时间加 90 天，只在剩余不足 83 天时按 7 天粒度顺延" }
    - { revoked_at: "timestamptz", comment: "可空，主动登出、设备吊销或超 20 配额 LRU 淘汰时写入" }
    - { created_at: "timestamptz not null default now()", comment: "令牌签发时间" }
  indexes:
    - columns: token_hash
      unique: true
      name: uq_cli_tokens_token_hash
    - columns: [user_id, created_at]
      name: idx_cli_tokens_user_created
    - columns: expires_at
      name: idx_cli_tokens_expires_at
    - columns: revoked_at
      where: "revoked_at IS NOT NULL"
      name: idx_cli_tokens_revoked_at
  relationships:
    - { column: user_id, references: "users.id", cardinality: many-to-one, note: "ON DELETE CASCADE" }

- table: users
  referenced_only: true
  changes:
    - "既有核心账号表，表结构零改动；CLI 换票预检与可写 CTE 以及 Bearer 令牌鉴权分别关联查询 users.activated_at 以校验账号处于 active 激活态；删除 users 行时依托 cli_tokens.idx_cli_tokens_user_created 与 cli_auth_requests 无硬外键设计实现零全表顺序扫描。"

- table: user_sessions
  referenced_only: true
  changes:
    - "既有 30 天浏览器持久会话表，表结构零改动；RequireBrowserSession 强制授权确认与拒绝流程校验浏览器会话，与 cli_tokens 保持物理表隔离。"

- name: cli-auth-env
  kind: env-var
  description: "复用既有后端环境变量，本期不新增必填配置项"
  variables:
    - name: FRONTEND_BASE_URL
      type: string
      required: true
      description: "既有前端站点根地址，用于拼接 authorize_url（{FRONTEND_BASE_URL}/cli-auth?req=...）"
    - name: CORS_ALLOWED_ORIGIN
      type: string
      required: true
      description: "既有允许源站地址，复用为 RouterDeps.AllowedOrigin 供独立中间件 RequireSameOrigin 校验非空 Origin 请求头"
    - name: EDGE_SHARED_SECRET
      type: string
      required: false
      description: "既有边缘代理共享密钥；非空时 WithIPRateLimit 优先采信 Cloudflare Edge Worker 写入的 X-Edge-Client-IP 请求头"
```

## Risks
```yaml
- risk: "攻击者构造恶意公网或内网非环回 callback_url（例如 https://evil.example/steal 或 http://127.0.0.1:80/admin），诱骗用户点击授权后劫持一次性授权码或发起开放重定向。"
  severity: High
  mitigation: "domain/auth/cli.go 的 ValidateLoopbackCallbackURL 在创建阶段严格解析 URL，强制协议为 http、主机名严格等于 127.0.0.1 或 ::1、端口位于 1,024 至 65,535 之间、路径严格等于 /callback 且不含用户信息、查询串或片段，非法地址直接返回 HTTP 400 与业务码 10001。"

- risk: "恶意第三方网站诱导已登录 SpotWay 的用户在浏览器中触发对 /api/v1/auth/cli/requests/{requestId}/approve 的跨站请求伪造（包括构造缺失 Origin 头的简单表单），或在攻击者窃取单个 CLI Bearer 令牌后调用 approve 接口横向签发新设备令牌。"
  severity: High
  mitigation: "approve 与 deny 路由强制挂接 RequireBrowserSession（拒绝任何 AuthMethodCLIToken 请求并返回 HTTP 403 与业务码 20003）及独立 RequireSameOrigin(AllowedOrigin)（显式拒绝空 Origin、不匹配 Origin 及 Sec-Fetch-Site=cross-site 请求），配合 spotway_session 的 SameSite=Lax 与页面 XXXX-XXXX 核对码人工比对，阻断跨站提交与令牌横向扩权。"

- risk: "同一本机或网络中的攻击者截获浏览器跳向 http://127.0.0.1:<port>/callback 的一次性授权码，或并发重放 POST /api/v1/auth/cli/token 企图换取多个长期令牌或利用无效请求锁行制造拥堵。"
  severity: High
  mitigation: "CLIAuthService.ExchangeToken 在 Go 层预计算 auth_code_hash 与 PKCE S256 挑战摘要，先通过无锁只读 JOIN 预检拦截全部非法或重放请求（零写锁并返回 HTTP 400 与业务码 20011）；通过预检后经单往返原子可写 CTE 消费 status='approved' 且处于 2 分钟窗口内的请求并写入 cli_tokens，依靠 PostgreSQL 16 行级原子流转使并发竞争恰好 1 个请求成功。"

- risk: "恶意客户端利用 IPv6 /64 子网轮换或分布式代理池对公开接口 POST /api/v1/auth/cli/start 或 POST /api/v1/auth/cli/token 发起高频洪泛，导致 512mb 实例内存 OOM、限流全局锁停顿或 cli_auth_requests 表膨胀。"
  severity: High
  mitigation: "rate_limiter.go 采用 64 分片有界无指针 ShardedRateLimiter（每分片上限 256 个桶、总硬上限 16,384 个桶、增量淘汰与排空重建 map）消除全局锁 O(N) 扫描与内存泄漏，extractClientIP 将 IPv6 归并至 /64 前缀；/start 与 /token 收紧至每副本每 IP 每分钟 10 次，/start 额外叠加单副本全局熔断每分钟 120 次；CLIAuthRequestRetention 缩短至 1 小时并由清理任务按 1,000 行分批删除。"

- risk: "本地 AI Agent 静默 1 小时后同时发起数十路并发请求触发 TouchCLIToken，导致同令牌行锁排队占满 PgBouncer 40 槽，或因每次小时刷新都改写已建索引列 expires_at 导致 PostgreSQL 16 HOT 更新完全失效并产生巨量索引死元组。"
  severity: High
  mitigation: "TouchCLIToken 拆分双语句：剩余有效期满 83 天时（约 99.4% 刷新）只更新未建索引列 last_used_at，剩余不足 83 天时才同步顺延 expires_at 至 90 天，配合 cli_tokens fillfactor = 80 实现真实 HOT 更新；两条更新语句均使用 FOR NO KEY UPDATE SKIP LOCKED 消除并发同令牌锁排队，并在同步调用处包裹 200 毫秒子上下文超时与告警降级（兼容 Fly.io auto_stop_machines=suspend 无后台孤儿协程）；logout 与 DELETE sessions 走 RequireSessionNoTouch 跳过刷新。"

- risk: "PostgreSQL 16 主库短暂不可达、PgBouncer 连接池耗尽（DEFAULT_POOL_SIZE = 40 或单机 PG_POOL_MAX_CONNS = 5 占满），或定时清理任务使用 OR 谓词触发全索引扫描、与在线吊销/淘汰互锁死锁或无界循环打满 WAL。"
  severity: High
  mitigation: "全部新增 SQL 采用单索引点查或单往返 CTE 并遵守角色级 statement_timeout = 5s 与 lock_timeout = 2s；AuthenticateToken 与 RequireSession 透传数据库或连接池故障返回 HTTP 500 与业务码 10500 而不误报 401；PurgeExpiredCLITokensBatch 拆分为过期与已吊销超 1 小时两条独立单索引 FOR UPDATE SKIP LOCKED 删除，PurgeCLIAuthRequestsBatch 使用单谓词 expires_at <= $cutoff 加 FOR UPDATE SKIP LOCKED；每批事务内先取 pg_try_advisory_xact_lock 并在提交后立即释放，runCleanupMode 单表每轮限 50 批且批间休眠 50 毫秒。"

- risk: "Cloudflare Edge Worker 向外部源站发起回源请求时剥离或改写 CF-Connecting-IP 请求头，或客户端直连伪造转发头，导致生产环境全部用户折叠至同一 IP 限流桶引发大面积误限流 HTTP 429。"
  severity: High
  mitigation: "deploy/cloudflare-edge/src/worker.js 在 handleApiProxy 中先删除外部传入的 x-edge-client-ip，再将 request.headers.get(\"cf-connecting-ip\") 写入 X-Edge-Client-IP 并随 X-Edge-Secret 一并回源；后端 withEdgeSecret 拦截未携带共享密钥的直连请求，extractClientIP 在 EdgeSharedSecret 非空时优先读取 X-Edge-Client-IP，缺失时依次回退 CF-Connecting-IP 与 RemoteAddr 主机部分并记录结构化告警日志。"

- risk: "自动化脚本循环执行 spotway auth login 导致单名用户累积大量长期活跃 CLI 令牌，或 20 令牌 LRU 淘汰在主事务内因旧令牌行锁阻塞导致新设备登录失败。"
  severity: Medium
  mitigation: "ConsumeAuthCodeAndCreateToken 在主可写 CTE 提交后再以最佳努力单条语句执行带 FOR NO KEY UPDATE SKIP LOCKED 的 20 令牌 LRU 淘汰（按 last_used_at 降序 OFFSET 20 吊销旧令牌），既阻断旧令牌锁竞争拖垮新登录，又在无 Web 设备管理页的一期使换机或重装系统的用户始终可重新完成登录。"
```

## Implementation
```yaml
change_type: structural
structural_signals:
  - "HTTP 认证中间件 internal/interfaces/http/auth_handler.go 的 RequireSession 从单通道 Cookie 鉴权演进为支持 Authorization: Bearer spw_ 与 spotway_session Cookie 的双通道鉴权，引入 AuthPrincipal 上下文隔离、RequireSessionNoTouch 与 RequireBrowserSession 权限边界。"
  - "认证限界上下文新增 cli_auth_requests 与 cli_tokens 两张独立数据表，并拆分独立的 CLIAuthRepository 端口与 CLIAuthService 应用服务，将 CLI 授权生命周期与既有 OAuth 渠道登录解耦。"
  - "公开 CLI 授权入口引入 64 分片有界无指针 ShardedRateLimiter、副本全局熔断及 Cloudflare Edge Worker X-Edge-Client-IP 显式透传链，取代单一全局互斥锁限流与隐式 CF-Connecting-IP 假设。"
phases:
  - name: "数据库迁移、边缘 IP 透传与领域契约"
    steps:
      - id: S1
        file: backend/migrations/000005_add_cli_auth.up.sql
        action: "编写向上迁移脚本，在 SET lock_timeout = '3s' 保护下通过 CREATE TABLE IF NOT EXISTS 创建 cli_auth_requests（13 列不含 consumed_at 与 updated_at，默认 fillfactor = 100，handled_by_user_id 为可空 UUID 不设硬外键，只设 status IN ('pending','approved','denied','consumed')、approved 态非空 CHECK 与基础非空/长度 CHECK，只建 uq_cli_auth_requests_token_hash 与 idx_cli_auth_requests_expires_at 两棵索引）和 cli_tokens（WITH fillfactor = 80，保留 user_id REFERENCES users(id) ON DELETE CASCADE，建 uq_cli_tokens_token_hash、非部分索引 idx_cli_tokens_user_created ON (user_id, created_at DESC)、idx_cli_tokens_expires_at 与部分索引 idx_cli_tokens_revoked_at WHERE revoked_at IS NOT NULL），末尾执行 RESET lock_timeout。"
        why: "消除 DELETE FROM users 在两张新表的全表扫描，去除破坏 approve HOT 更新的死索引与无效 fillfactor，并保留 cli_tokens 删账号级联吊销与 HOT 写优化。"
        dependencies: []
        risk: Medium

      - id: S2
        file: backend/migrations/000005_add_cli_auth.down.sql
        action: "编写成对回滚脚本，在 SET lock_timeout = '3s' 与 RESET lock_timeout 之间执行 DROP TABLE IF EXISTS cli_tokens, cli_auth_requests;。"
        why: "遵守仓库成对迁移规范并支持开发与回归测试中的可逆迁移往返验证。"
        dependencies: [S1]
        risk: Low

      - id: S3
        file: docker-compose.yml
        action: "在 postgres 服务的 volumes 挂载列表中追加 ./backend/migrations/000005_add_cli_auth.up.sql:/docker-entrypoint-initdb.d/000005_add_cli_auth.up.sql:ro。"
        why: "使本地全新启动的 PostgreSQL 16 容器自动初始化 CLI 授权表结构。"
        dependencies: [S1]
        risk: Low

      - id: S4
        file: Makefile
        action: "在 db-migrate 目标末尾追加执行 backend/migrations/000005_add_cli_auth.up.sql 的 docker compose exec psql 命令。"
        why: "让已有本地数据库实例可通过 make db-migrate 增量落地 000005 迁移而无需清空数据卷。"
        dependencies: [S1]
        risk: Low

      - id: S5
        file: deploy/cloudflare-edge/src/worker.js
        action: "在 handleApiProxy 中新增 3 行：headers.delete(\"x-edge-client-ip\"); const clientIp = request.headers.get(\"cf-connecting-ip\"); if (clientIp) headers.set(\"x-edge-client-ip\", clientIp);，随 X-Edge-Secret 一并回源。"
        why: "Cloudflare Workers 向外部源站发起回源请求时不保证原样保留 CF-Connecting-IP，显式写入受共享密钥保护的 X-Edge-Client-IP 可防止公网用户全部折叠进同一 IP 限流桶。"
        dependencies: []
        risk: Low

      - id: S6
        file: deploy/cloudflare-edge/test/sigv4.test.mjs
        action: "在 handleApiProxy 单元测试中新增用例，验证 Worker 会覆盖客户端伪造的 X-Edge-Client-IP 并将入站 CF-Connecting-IP 透传为出站 X-Edge-Client-IP，同时保留 Authorization 请求头。"
        why: "用自动化单测锁死边缘层真实客户端 IP 与 Bearer 请求头透传契约。"
        dependencies: [S5]
        risk: Low

      - id: S7
        file: backend/internal/domain/auth/errors.go
        action: "新增 7 个领域哨兵错误：ErrCLIAuthRequestInvalid、ErrCLIAuthRequestNotFound、ErrCLIAuthRequestExpired、ErrCLIAuthRequestAlreadyHandled、ErrCLIAuthGrantInvalid、ErrCLISessionNotFound 与 ErrBrowserSessionRequired。"
        why: "在领域层清晰区分七类业务异常，保持 DDD 语义独立于 HTTP 错误码合并映射。"
        dependencies: []
        risk: Low

      - id: S8
        file: backend/internal/domain/auth/cli.go
        action: "新建 CLI 授权领域模型与纯校验函数（每个函数不超过 50 行）：定义常量 CLITokenPrefix = \"spw_\"、CLITokenTTL = 90*24*time.Hour、CLITokenTouchInterval = time.Hour、CLITokenSlideThreshold = 83*24*time.Hour、CLIAuthRequestTTL = 10*time.Minute、CLIAuthCodeTTL = 2*time.Minute、CLIAuthRequestRetention = time.Hour、CLITokenRevokeGrace = time.Hour、MaxActiveCLITokensPerUser = 20；定义 CLIAuthRequestStatus 与实体 CLIAuthRequest（NewCLIAuthRequest、RehydrateCLIAuthRequest、StatusAt 先判 status!=pending 返 used 再判 expires_at 返 expired、CallbackHost）及 CLIToken（NewCLIToken、RehydrateCLIToken、ValidateAt、NeedsTouch、NeedsExpirySlide）；实现 ValidateLoopbackCallbackURL、NormalizeDeviceName、ValidateCLIState、ValidatePKCEChallenge、ValidatePKCEVerifier、VerifyPKCE 与 GenerateCLIUserCode（复用 31 字符防混淆字母表生成 XXXX-XXXX）。"
        why: "将环回地址白名单、PKCE S256、终态优先状态派生与 7 天滑动顺延不变式收口在零外部依赖的领域层。"
        dependencies: [S7]
        risk: High

      - id: S9
        file: backend/internal/domain/auth/repository.go
        action: "新增 CLIAuthRepository 端口接口，声明 CreateCLIAuthRequest、FindCLIAuthRequestByTokenHash、ApproveCLIAuthRequest、DenyCLIAuthRequest、ConsumeAuthCodeAndCreateToken、EvictExcessCLITokens、FindActiveCLITokenByHash、TouchCLIToken、ListActiveCLITokensByUser、RevokeCLIToken、PurgeCLIAuthRequestsBatch 与 PurgeExpiredCLITokensBatch；保持既有 AuthRepository 与 InviteAdminRepository 签名不变。"
        why: "独立拆分 CLI 授权仓储接口可隔离既有 OAuth 单元测试桩并沿用 invite 子域的依赖倒置模式。"
        dependencies: [S8]
        risk: Low

      - id: S10
        file: backend/internal/domain/auth/cli_test.go
        action: "编写领域层单元测试，覆盖 ValidateLoopbackCallbackURL（拒绝公网域名、https、用户信息、查询串、片段、非 /callback 路径及小于 1,024 的特权端口；放行 127.0.0.1 与 [::1] 合法环回地址）、NormalizeDeviceName、ValidateCLIState、VerifyPKCE、GenerateCLIUserCode、CLIAuthRequest.StatusAt（覆盖 approved 且超过 expires_at 仍返回 used 的终态优先规则）及 CLIToken.NeedsTouch 与 NeedsExpirySlide（1 小时与 83 天边界）。"
        why: "在无数据库依赖的单元测试中锁定全部安全校验、终态优先级与滑动刷新边界条件。"
        dependencies: [S8]
        risk: Low

  - name: "PostgreSQL 仓储实现与 CLI 认证应用服务"
    steps:
      - id: S11
        file: backend/internal/infrastructure/persistence/postgres/cli_auth_repository.go
        action: "新建 CLIAuthRepository 结构体（NewCLIAuthRepository(pool *pgxpool.Pool)）实现 domain.CLIAuthRepository（拆分为单个不超过 50 行的私有查询辅助函数）：ApproveCLIAuthRequest、DenyCLIAuthRequest 与 RevokeCLIToken 全部采用单往返 WITH cur AS (...), upd AS (...) SELECT ... CTE（Deny 对已 denied 与已过期 pending 零写锁返回 nil，Revoke 对已吊销行加 AND revoked_at IS NULL 零写锁返回 nil）；ConsumeAuthCodeAndCreateToken 先执行无锁只读 JOIN 预检拦截非法/重放请求（常量时间比对 auth_code_hash 与 code_challenge 并校验 users.activated_at 非空），通过后执行单条自动提交可写 CTE 原子流转 consumed 并插入 cli_tokens；EvictExcessCLITokens 以单条 OFFSET 20 FOR NO KEY UPDATE SKIP LOCKED 淘汰最久未使用旧令牌；FindActiveCLITokenByHash 执行只读 JOIN；TouchCLIToken 拆分为双语句（常规只改 last_used_at、需要顺延时才改 last_used_at 与 expires_at，均带 FOR NO KEY UPDATE SKIP LOCKED）；ListActiveCLITokensByUser 按 idx_cli_tokens_user_created 倒序并设 LIMIT 20；PurgeCLIAuthRequestsBatch（单谓词 expires_at <= $1）与 PurgeExpiredCLITokensBatch（拆分为过期与已吊销超 1 小时两条独立单索引语句）均加 FOR UPDATE SKIP LOCKED 并在每批短事务内先取 pg_try_advisory_xact_lock。"
        why: "消除所有多余 RTT、幂等重试写放大、HOT 失效、OR 清理全索引扫描及多协程清理/淘汰死锁风险，适配 PgBouncer 事务级连接池。"
        dependencies: [S1, S9]
        risk: High

      - id: S12
        file: backend/internal/application/auth/cli_service.go
        action: "新建 CLIAuthService（NewCLIAuthService(repo domain.CLIAuthRepository, cfg CLIConfig)）及输入输出 DTO（StartCLIAuthInput、StartCLIAuthResult、CLIAuthRequestView 不含 expires_at、ApproveCLIAuthResult、ExchangeCLITokenInput、ExchangeCLITokenResult 精简为 access_token/session/user、CLISessionDTO）；实现 Start（code_challenge_method 省略默认 S256 并拒绝其他非空值，生成 24 字节随机 request_id 与核对码拼接 FrontendBaseURL/cli-auth?req=...）、GetRequestStatus（按终态优先 StatusAt 归一化并只在 pending 返回 expires_in_seconds 与展示字段）、Approve、Deny、ExchangeToken（Go 预计算 code_hash 与 expected_code_challenge，消费建票成功后最佳努力调用 EvictExcessCLITokens 失败记 slog.Warn 不回滚登录）、AuthenticateToken(ctx, rawToken, skipTouch bool)（skipTouch 为假且满足 NeedsTouch 时以 200ms 子上下文超时同步调用 TouchCLIToken，按 NeedsExpirySlide 决定是否顺延 expires_at，超时或失败记 slog.Warn 后放行请求）、ListSessions、RevokeSession、PurgeCLIAuthRequestsBatch（1 小时留存截断点）与 PurgeExpiredCLITokensBatch（1 小时吊销宽限截断点）。"
        why: "在应用层收口随机令牌生成、PKCE 预计算、200ms 同步刷新的 Fly suspend 兼容策略与脱敏 DTO 转换。"
        dependencies: [S8, S9]
        risk: Medium

      - id: S13
        file: backend/internal/application/auth/cli_service_test.go
        action: "基于内存 CLIAuthRepository 桩编写 CLIAuthService 单元测试，覆盖 Start 默认 S256 与拒绝 plain、GetRequestStatus 五态归一化与字段可见性、Approve 与 Deny（含过期幂等 200）、ExchangeToken 成功与淘汰报错不回滚登录、AuthenticateToken 的 skipTouch 跳过、1 小时/83 天双分支刷新、200ms 刷新失败降级放行与 DB 读错透传、ListSessions 的 is_current 标注与 RevokeSession 越权隔离。"
        why: "离线快速验证应用层全部编排分支、脱敏契约与降级语义。"
        dependencies: [S12]
        risk: Low

      - id: S14
        file: backend/internal/infrastructure/persistence/postgres/migration_test.go
        action: "新增 TestMigration000005_RoundTripAndConstraints 集成测试，在隔离 schema 事务中按序执行 000002、000004、000005 向上迁移与 000005 向下回滚，验证 cli_auth_requests 精简列与 approved 非空 CHECK、uq_cli_auth_requests_token_hash、cli_tokens.idx_cli_tokens_user_created 非部分索引存在性、token_hash 唯一约束及删除 users 行时的 ON DELETE CASCADE 级联清理。"
        why: "在真实 PostgreSQL 16 上验证 DDL 约束、索引形态与可逆回滚。"
        dependencies: [S1, S2]
        risk: Low

      - id: S15
        file: backend/internal/infrastructure/persistence/postgres/cli_auth_repository_test.go
        action: "编写针对真实 PostgreSQL 16 的仓储集成测试，验证并发 ApproveCLIAuthRequest 恰好 1 胜者其余返回 ErrCLIAuthRequestAlreadyHandled、DenyCLIAuthRequest 对已过期与已拒绝行幂等成功、并发 ConsumeAuthCodeAndCreateToken 恰好 1 胜者其余返回 ErrCLIAuthGrantInvalid、连续签发 21 个令牌经 EvictExcessCLITokens 淘汰最久未使用第 1 个令牌、并发 TouchCLIToken 在 SKIP LOCKED 下零锁超时且不修改未达 83 天阈值的 expires_at、RevokeCLIToken 跨用户返回 ErrCLISessionNotFound 且重复吊销幂等成功、以及 PurgeCLIAuthRequestsBatch（1 小时留存）与 PurgeExpiredCLITokensBatch（过期与已吊销超 1 小时双通道、咨询锁与 1,000 行上限）。"
        why: "在真实 PostgreSQL 16 MVCC 语义下验证并发互斥、SKIP LOCKED、双分支刷新与单索引双通道清理的确定性正确性。"
        dependencies: [S11, S14]
        risk: Medium

  - name: "HTTP 双通道鉴权、分片限流、路由接入与有界清理装配"
    steps:
      - id: S16
        file: backend/internal/interfaces/http/response.go
        action: "新增 3 个专属业务码常量 CodeCLIAuthRequestExpired = 20009（HTTP 410）、CodeCLIAuthRequestAlreadyHandled = 20010（HTTP 409）与 CodeCLIAuthGrantInvalid = 20011（HTTP 400）及对应英文 errorSpecs；在 writeDomainError 中将 ErrCLIAuthRequestNotFound 与 ErrCLISessionNotFound 映射至既有 CodeNotFound（30001/404），并映射其余 5 个 CLI 哨兵错误（ErrCLIAuthRequestInvalid 映射 CodeInvalidArgument，ErrBrowserSessionRequired 映射 CodeForbidden）。"
        why: "沿用既有 Trip/Day/Item 共享 CodeNotFound 的仓库约定，避免错误码表膨胀。"
        dependencies: [S7]
        risk: Low

      - id: S17
        file: backend/internal/interfaces/http/rate_limiter.go
        action: "新增 64 分片有界无指针 ShardedRateLimiter（FNV-1a 分片，每分片上限 256 个值类型桶、总硬上限 16,384 个桶，采用增量过期淘汰与低水位重建 map 防内存常驻不缩容）、extractClientIP(r *http.Request, trustEdgeHeaders bool) string（开启 trustEdgeHeaders 时优先读 X-Edge-Client-IP，回退 CF-Connecting-IP 与 net.SplitHostPort 解析 RemoteAddr，并经 net/netip 将 IPv6 归并至 /64 前缀）、WithIPRateLimit(limitPerMin int, trustEdgeHeaders bool) 与 WithGlobalRateLimit(limitPerMin int)；保持既有 UserRateLimiter 与 WithUserRateLimit 行为不变。"
        why: "根除公开接口全局排他锁 O(N) 扫描、IPv6 子网绕过与 512mb 实例内存 OOM 风险，并为匿名写入口提供副本级全局熔断能力。"
        dependencies: []
        risk: Medium

      - id: S18
        file: backend/internal/interfaces/http/auth_handler.go
        action: "新增 AuthMethod 常量（AuthMethodBrowserCookie、AuthMethodCLIToken）、AuthPrincipal 结构体及 AuthPrincipalFromContext/ContextWithPrincipal 辅助函数；在 AuthHandler 新增可选 WithCLIAuth(cliSvc *appauth.CLIAuthService) 装配方法（保持 NewAuthHandler 签名向后兼容）；提取内部 authenticateRequest(next, skipTouch bool) 支撑 RequireSession（skipTouch=false）与 RequireSessionNoTouch（skipTouch=true），存在非空 Authorization 头时严格走 Bearer spw_ 路径（失败返回 401/20001 或透传 500/10500，绝不回退 Cookie），否则走既有 spotway_session Cookie；新增 RequireBrowserSession（拒绝非 AuthMethodBrowserCookie 返回 403/20003）；扩展 POST /api/v1/auth/logout 在 AuthMethodCLIToken 分支直接吊销当前令牌且不写入 Set-Cookie。"
        why: "在不改动 16 个既有业务处理器的前提下实现双通道鉴权、严格隔离浏览器与 CLI 权限，并消除吊销前多余刷新写。"
        dependencies: [S12, S16]
        risk: High

      - id: S19
        file: backend/internal/interfaces/http/cli_auth_handler.go
        action: "在 *AuthHandler 上实现 7 个 CLI HTTP 处理器（每个带请求体的处理器施加 4 KiB http.MaxBytesReader 限制，不另建 CLIAuthHandler 结构体）：CLIStart（对应 POST /api/v1/auth/cli/start，返回 HTTP 201）、CLIGetRequest（对应 GET /api/v1/auth/cli/requests/{requestId}）、CLIApprove（对应 POST /api/v1/auth/cli/requests/{requestId}/approve）、CLIDeny（对应 POST /api/v1/auth/cli/requests/{requestId}/deny）、CLIExchangeToken（对应 POST /api/v1/auth/cli/token）、CLIListSessions（对应 GET /api/v1/auth/cli/sessions，读取 AuthPrincipal.CLITokenID 标注 is_current）与 CLIRevokeSession（对应 DELETE /api/v1/auth/cli/sessions/{sessionId}，返回 {\"revoked\": true}）。"
        why: "沿用 auth_repository.go 与 invite_repository.go 拆文件不拆结构体的仓库惯例，消除 CLIAuthHandler 与 AuthHandler 重复装配和配置漂移风险。"
        dependencies: [S12, S16, S18]
        risk: Medium

      - id: S20
        file: backend/internal/interfaces/http/router.go
        action: "新增独立中间件 RequireSameOrigin(allowedOrigin string)（显式拒绝空 Origin、不匹配 Origin 或 Sec-Fetch-Site=cross-site 并返回 403/20003，允许同源及本地开发 same-site）；将 POST /api/v1/auth/logout 改为挂接 RequireSessionNoTouch；在 deps.Auth 非空且已装配 CLI 服务时注册全部 7 条 CLI 路由：POST /api/v1/auth/cli/start 挂接 WithIPRateLimit(10, trustEdge) 与 WithGlobalRateLimit(120)；POST /api/v1/auth/cli/token 挂接 WithIPRateLimit(10, trustEdge)；GET /api/v1/auth/cli/requests/{requestId} 挂接 RequireSession、RequireBrowserSession、RequireActiveUser 与 WithUserRateLimit(30)；POST /api/v1/auth/cli/requests/{requestId}/approve 与 POST /api/v1/auth/cli/requests/{requestId}/deny 挂接 RequireSession、RequireBrowserSession、RequireActiveUser、RequireSameOrigin(deps.AllowedOrigin) 与 WithUserRateLimit(10)；GET /api/v1/auth/cli/sessions 挂接 RequireSession、RequireActiveUser 与 WithUserRateLimit(30)；DELETE /api/v1/auth/cli/sessions/{sessionId} 挂接 RequireSessionNoTouch、RequireActiveUser 与 WithUserRateLimit(30)。"
        why: "在单一路由表中显式声明认证通道、非空同源守卫、跳过刷新策略与收紧后的限流熔断配额。"
        dependencies: [S17, S18, S19]
        risk: Medium

      - id: S21
        file: backend/cmd/server/main.go
        action: "装配 cliAuthRepo := postgres.NewCLIAuthRepository(pool) 与 cliAuthSvc := appauth.NewCLIAuthService(cliAuthRepo, appauth.CLIConfig{FrontendBaseURL: cfg.FrontendBaseURL})；在 runCleanupMode 中新增 PurgeCLIAuthRequestsBatch 与 PurgeExpiredCLITokensBatch 两个清理循环（每批 1,000 行、单表每轮上限 maxBatches = 50、批间 time.Sleep(50*time.Millisecond) 且遵守 ctx.Done() 取消，汇总日志输出 cli_requests_deleted 与 cli_tokens_deleted）；在 server 模式下调用 authHandler.WithCLIAuth(cliAuthSvc) 注入 RouterDeps。"
        why: "在 cmd/server/main.go 集中完成在线服务与有界批清理两套运行形态的接线，避免异常积压时清理作业长时间霸占连接池。"
        dependencies: [S11, S12, S20]
        risk: Low

      - id: S22
        file: backend/internal/interfaces/http/cli_auth_handler_test.go
        action: "编写 HTTP 路由、限流器与中间件单元测试，覆盖全部 7 个 CLI 接口正常与异常响应码（30001、20009、20010、20011）、/start 可选 code_challenge_method 与单副本 120/min 熔断、ShardedRateLimiter 在 IPv6 同 /64 归并及超 16,384 独立 IP 注入时的硬容量上限、extractClientIP 对 X-Edge-Client-IP / CF-Connecting-IP / RemoteAddr 优先级、RequireBrowserSession 拦截 CLI Bearer（403/20003）、RequireSameOrigin 拒绝空 Origin 与 cross-site（403/20003）、排队用户访问 CLI 授权接口返回 403/20005、非法 Authorization 头不回退 Cookie、以及 POST /api/v1/auth/logout 与 DELETE /api/v1/auth/cli/sessions/{sessionId} 跳过活跃时间刷新。"
        why: "在 HTTP 契约层完整覆盖安全边界、分片限流上限、精简响应结构与无多余刷新行为。"
        dependencies: [S20]
        risk: Low

      - id: S23
        file: backend/internal/interfaces/http/e2e_test.go
        action: "新增 TestCLIAuthE2E_HandshakeBearerTripMediaAndRevoke 真实数据库与对象存储全链路测试：通过浏览器 OAuth 登录并核销邀请码激活账号，模拟 CLI 调用 start、浏览器调用 GET 与 approve、CLI 携带 PKCE code_verifier 调用 token 换取 spw_ 令牌，随后以 Bearer 令牌调用 GET /api/v1/trip、POST /api/v1/media、GET /api/v1/media/{mediaId}、GET /api/v1/auth/cli/sessions 与 DELETE /api/v1/auth/cli/sessions/{sessionId}（含重复吊销幂等校验），最终验证已吊销令牌再次请求返回 HTTP 401 与业务码 20001，并验证 cleanup 清理函数可执行且零报错。"
        why: "在真实 PostgreSQL 16、PgBouncer 与 S3 环境下验证从登录握手、业务访问到设备吊销与清理的全链路兼容性。"
        dependencies: [S21, S22]
        risk: Low
```

## TestingStrategy
- **Unit tests（无外部依赖，纯内存执行）**：
  - `deploy/cloudflare-edge/test/sigv4.test.mjs`：验证 Cloudflare Edge Worker `handleApiProxy` 覆盖外部伪造的 `X-Edge-Client-IP`、正确写入入站 `CF-Connecting-IP` 并保留 `Authorization` 请求头。
  - `backend/internal/domain/auth/cli_test.go`：验证环回 `callback_url` 合法与非法样本、`device_name` 与 `state` 边界、PKCE `S256` 校验、31 字符集 `XXXX-XXXX` 核对码生成、`CLIAuthRequest.StatusAt` 终态优先规则、以及 `CLIToken.NeedsTouch`（1 小时）与 `NeedsExpirySlide`（83 天）边界。
  - `backend/internal/application/auth/cli_service_test.go`：使用内存 `CLIAuthRepository` 桩验证全部用例正常与异常流、`skipTouch` 开关、`200ms` 刷新失败降级放行与数据库读错透传、最佳努力 LRU 淘汰报错不回滚登录、以及精简响应 DTO 字段。
  - `backend/internal/interfaces/http/cli_auth_handler_test.go` 与既有 `auth_handler_test.go`、`response_test.go`：验证全部 7 个 CLI 接口、3 个新错误码与 `30001` 复用、`ShardedRateLimiter` 64 分片有界上限（`<= 16,384`）与 IPv6 `/64` 归并、`WithGlobalRateLimit(120)`、`RequireBrowserSession`、`RequireSameOrigin`（拒绝空 `Origin`）、`RequireSessionNoTouch` 及 `Logout` Bearer 自吊销。
- **Integration tests（依赖本地 PostgreSQL 16 与 PgBouncer）**：
  - `backend/internal/infrastructure/persistence/postgres/migration_test.go`：在隔离 schema 事务中验证 `000005` 迁移往返、精简表约束、非部分索引 `idx_cli_tokens_user_created` 与删除 `users` 级联清理。
  - `backend/internal/infrastructure/persistence/postgres/cli_auth_repository_test.go`：验证单往返 CTE 并发 `ApproveCLIAuthRequest` 与 `ConsumeAuthCodeAndCreateToken` 的单胜者互斥语义、`DenyCLIAuthRequest` 对过期与已拒绝行幂等成功、`EvictExcessCLITokens` 在第 21 个令牌时淘汰最久未使用令牌、并发 `TouchCLIToken` 在 `SKIP LOCKED` 下零锁超时且常规小时刷新不改动 `expires_at`、跨用户吊销返回 `ErrCLISessionNotFound` 且重复吊销幂等成功、以及单索引双通道加 `pg_try_advisory_xact_lock` 的分批清理（含 1 小时留存与 1 小时吊销宽限期）。
- **E2E tests（依赖 PostgreSQL 16、PgBouncer 与本地 S3/MinIO）**：
  - `backend/internal/interfaces/http/e2e_test.go`：运行 `TestCLIAuthE2E_HandshakeBearerTripMediaAndRevoke` 与既有 `TestFullBackendE2E_All17RoutesRealPG16AndS3`，验证 CLI 握手换票、Bearer 令牌访问旅行与媒体接口、会话列举与幂等吊销、以及浏览器 Cookie 回归路径无破坏。
- **验证门禁命令**：在 `backend/` 目录执行 `go test -race ./... && go build ./cmd/server`，并在 `deploy/cloudflare-edge/` 执行 `npm test`，要求全部用例通过且零竞态告警。

## SuccessCriteria
- [ ] `cd backend && go test -race ./... && go build ./cmd/server` 与 `cd deploy/cloudflare-edge && npm test` 全部通过且退出码为 0，既有浏览器 OAuth、排队邀请码与 13 个工作区接口零回归失败。
- [ ] `TestMigration000005_RoundTripAndConstraints` 在真实 PostgreSQL 16 隔离 schema 中通过向上建表、约束拦截、非部分 `idx_cli_tokens_user_created` 校验与向下回滚全套断言。
- [ ] `POST /api/v1/auth/cli/start` 支持省略 `code_challenge_method` 默认 `S256`、拒绝其他非空方法与一切非环回/非 `http`/特权端口（小于 1,024）/带查询串或片段的 `callback_url`（返回 HTTP `400` 与业务码 `10001`），并在单 IP 10/min（IPv6 按 `/64` 归并）与副本全局 120/min 超限时返回 HTTP `429` 与业务码 `10002`。
- [ ] `ShardedRateLimiter` 在单测连续注入超过 20,000 个独立来源地址后，内部桶总数严格不超过 16,384；Worker 单测确认外部伪造的 `X-Edge-Client-IP` 被覆盖为入站 `CF-Connecting-IP`。
- [ ] 使用 CLI Bearer 令牌请求 `GET /api/v1/auth/cli/requests/{requestId}`、`/approve` 或 `/deny` 时，均由 `RequireBrowserSession` 拦截并返回 HTTP `403` 与业务码 `20003`；缺失 `Origin`、不匹配 `Origin` 或 `Sec-Fetch-Site: cross-site` 请求均由 `RequireSameOrigin` 拦截并返回 HTTP `403` 与业务码 `20003`。
- [ ] `POST /api/v1/auth/cli/requests/{requestId}/deny` 对 `pending`、已 `denied` 与已过期 `pending` 均幂等返回 HTTP `200` 与 `{"status": "denied"}`，对已 `approved` 或已 `consumed` 返回 HTTP `409` 与业务码 `20010`；`GET /api/v1/auth/cli/requests/{requestId}` 对已批准且超过 10 分钟的请求返回 `status: "used"` 且在 `pending` 态只返回相对秒数 `expires_in_seconds`。
- [ ] 并发调用 `ApproveCLIAuthRequest` 与 `ConsumeAuthCodeAndCreateToken` 时，分别恰好 1 个请求成功，其余并发或重放调用分别返回 `409/20010` 与 `400/20011`；单名用户连续签发 21 个 CLI 令牌后，活跃行数为 20 且最久未使用的第 1 个令牌已被吊销并在后续请求中返回 `401/20001`。
- [ ] 持有合法 `Authorization: Bearer spw_...` 令牌可正常调用 `GET /api/v1/auth/me`、`GET /api/v1/trip`、`POST /api/v1/media`、`GET /api/v1/media/{mediaId}`、`GET /api/v1/auth/cli/sessions`（最多返回 20 条）、`DELETE /api/v1/auth/cli/sessions/{sessionId}`（返回 `{"revoked": true}`）与 `POST /api/v1/auth/logout`，其中后两者不触发 `TouchCLIToken` 写库，且吊销后同一令牌立即失效返回 `401/20001`。
- [ ] 常规小时级 `TouchCLIToken`（剩余有效期满 83 天）只更新 `last_used_at` 不改动 `expires_at`；并发 32 路同令牌边界刷新在 `FOR NO KEY UPDATE SKIP LOCKED` 下零锁超时，且刷新模拟返回错误时当次鉴权请求仍返回 HTTP `200` 并记录告警日志。
- [ ] `cmd/server -mode=cleanup` 按单索引双通道、单批 1,000 行、单表每轮 50 批上限与事务级咨询锁安全清理超过 1 小时留存期的 `cli_auth_requests` 与已过期或已吊销超过 1 小时的 `cli_tokens`，同时保留 1 小时留存期内的请求记录与 1 小时宽限期内的已吊销令牌。
