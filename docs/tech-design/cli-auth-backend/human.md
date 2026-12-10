<!-- AUTO-GENERATED FROM source.md, DO NOT EDIT -->

# 技术方案：SpotWay CLI 授权与令牌后端

## 概述
本方案在 SpotWay 既有 Go 领域驱动设计（DDD，Domain-Driven Design）认证上下文中新增命令行工具（CLI，Command-Line Interface）浏览器回调授权与长期令牌体系，支持本地 Rust CLI 通过标准环回回调与代码交换证明密钥（PKCE，Proof Key for Code Exchange）协议获取长期访问凭证并调用全部受保护业务接口。服务端在新增的 `cli_auth_requests` 与 `cli_tokens` 两张 PostgreSQL 16 数据表中管理 10 分钟短期授权请求、2 分钟一次性授权码及 90 天滑动有效期的 `spw_` 前缀令牌，并将认证中间件 `RequireSession` 扩展为同时支持浏览器会话 Cookie 与 `Authorization: Bearer` 令牌的双通道鉴权。方案复用既有 Cloudflare Edge Worker 反向代理（增补真实客户端互联网协议地址透传头 `X-Edge-Client-IP`）、PgBouncer 事务级连接池与分批清理任务，在多副本横向扩展与可挂起微虚拟机部署形态下不引入额外缓存、消息队列或请求外后台写协程。

## 需求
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

## 假设
- A1: 本期不在 Web 前端新增「已授权设备管理」页面，也不修改 `AppTopBar` 头像下拉菜单；已授权设备的列表查看与按标识吊销通过 CLI 调用 `GET /api/v1/auth/cli/sessions` 与 `DELETE /api/v1/auth/cli/sessions/{sessionId}` 完成，接口同时兼容浏览器 Cookie 以便后续 Web 端直接接入。
- A2: 排队中（`waitlisted`）账号必须在 `/cli-auth` 页面通过既有 `WaitlistView` 与 `POST /api/v1/auth/invite/redeem` 激活为 `active` 状态后，方可读取或确认 CLI 授权请求；服务端不在 `cli_tokens` 中为未激活账号签发长期令牌。基于该边界，任意持有 CLI Bearer 令牌的账号均已处于 `active` 态，既有 `POST /api/v1/auth/invite/redeem` 挂接 `RequireSession` 后对 Bearer 令牌只作为零锁幂等兼容路径（后端零改动），一期 CLI 侧不面向未激活用户暴露无可达入口的 `spotway auth redeem` 流程。
- A3: 本期采用标准 RFC 8252 浏览器环回回调模式，不提供终端轮询授权状态的接口；用户点击浏览器「取消」按钮后页面停留在 `CliDeniedView`，服务端立即将 `cli_auth_requests.status` 更新为 `denied` 防止链接被重放，本地终端在用户按下 `Ctrl+C` 或 10 分钟等待超时后退出。
- A4: 沿用 SpotWay 1,000 名并发读写用户、稳态 500 至 1,000 每秒查询数（QPS，Queries Per Second）与 4 副本无状态部署基线，CLI 令牌鉴权复用既有 PgBouncer 事务级连接池（`DEFAULT_POOL_SIZE = 40`、`MAX_CLIENT_CONN = 1000`）与 PostgreSQL 16 主库；同时兼容 `backend/fly.toml` 当前 `512mb` 内存、`PG_POOL_MAX_CONNS = 5` 与 `auto_stop_machines = "suspend"` 的低成本部署形态，因此不引入在 HTTP 返回后仍持留连接的后台异步写协程。
- A5: `cli_tokens.user_id` 保留数据库级外键约束 `REFERENCES users(id) ON DELETE CASCADE`，并配套非部分索引 `idx_cli_tokens_user_created ON cli_tokens (user_id, created_at DESC)`，在保留删账号即时级联吊销能力的同时消除 `DELETE FROM users` 对 `cli_tokens` 的全表顺序扫描；短期 10 分钟握手表 `cli_auth_requests.handled_by_user_id` 改为纯可空 `UUID` 逻辑关联而不设硬外键，由 `ConsumeAuthCodeAndCreateToken` 的 `JOIN users` 强校验账号存在与激活态，同步消除删账号对 `cli_auth_requests` 的全表扫描与批准路径的 `users` 行锁。
- A6: Cloudflare Edge Worker 向外部源站发起回源请求时 `CF-Connecting-IP` 存在被边缘剥离或改写的风险，因此 `deploy/cloudflare-edge/src/worker.js` 在 `handleApiProxy` 中先删除外部可能伪造的 `x-edge-client-ip`，再将 `request.headers.get("cf-connecting-ip")` 写入 `X-Edge-Client-IP` 并随 `X-Edge-Secret` 一并转发；后端在配置 `EDGE_SHARED_SECRET` 非空时优先读取 `X-Edge-Client-IP`，回退读取 `CF-Connecting-IP` 与 `r.RemoteAddr` 主机部分，本地未配置 `EDGE_SHARED_SECRET` 时直接解析 `r.RemoteAddr` 主机部分。
- A7: 公开接口限流由进程内 64 分片有界无指针限流器承担（`/start` 单 IP 每副本每分钟 10 次且单副本全局熔断每分钟 120 次，`/token` 单 IP 每副本每分钟 10 次，IPv6 按 `/64` 归并，单限流器硬上限 16,384 个桶以控制 `512mb` 实例内存）；在 4 副本部署下配合 192 位随机 `request_id`、256 位随机一次性 `code` 与 2 分钟换票窗口阻断在线暴力枚举与匿名写洪泛。
- A8: 历史迁移 `000002`、`000003` 与 `000004` 已在目标环境落地，本次变更落为编号 `000005` 的成对增量迁移文件，延续 `SET lock_timeout = '3s'` 与 `CREATE TABLE IF NOT EXISTS` 幂等写法以兼容现有 `Makefile` 中 `psql` 直接执行方式；生产 1,000 并发专用数据库推荐每 15 分钟单 runner 调度一次 `cmd/server -mode=cleanup`（低成本 Neon 免费版维持每日调度以节约唤醒额度）。

## 架构概览
- new database migration and compose wiring: 新增 `backend/migrations/000005_add_cli_auth.up.sql` 与 `.down.sql`，新建 `cli_auth_requests`（13 列，默认 `fillfactor = 100`，`handled_by_user_id` 无硬外键，只建 `uq_cli_auth_requests_token_hash` 与 `idx_cli_auth_requests_expires_at` 两棵索引）与 `cli_tokens`（`fillfactor = 80`，保留 `user_id` 级联外键，建 `uq_cli_tokens_token_hash`、非部分索引 `idx_cli_tokens_user_created`、`idx_cli_tokens_expires_at` 与部分索引 `idx_cli_tokens_revoked_at`）；同步在 `docker-compose.yml` 与 `Makefile` 注册 `000005` 迁移文件。
- edge worker client IP forwarding: 在 `deploy/cloudflare-edge/src/worker.js` 的 `handleApiProxy` 中剥离客户端伪造的 `x-edge-client-ip` 并复制 `cf-connecting-ip` 注入 `X-Edge-Client-IP`，同步在 `deploy/cloudflare-edge/test/sigv4.test.mjs` 补充透传与防伪造单测。
- extended `auth` domain boundary: 新增 `backend/internal/domain/auth/cli.go` 定义 `CLIAuthRequest`（含终态优先 `StatusAt`）与 `CLIToken`（含 `NeedsTouch` 与 `NeedsExpirySlide`）实体、环回回调地址校验器、PKCE `S256` 校验器与 `XXXX-XXXX` 核对码生成器；在 `backend/internal/domain/auth/errors.go` 新增 7 个 CLI 授权领域哨兵错误；在 `backend/internal/domain/auth/repository.go` 新增独立 `CLIAuthRepository` 端口接口，保持既有 `AuthRepository` 契约零改动。
- new `cli-auth-service` application service: 新增 `backend/internal/application/auth/cli_service.go` 编排发起授权、查询请求详情、浏览器批准、浏览器拒绝、PKCE 换取长期令牌、Bearer 令牌鉴权（含 `200ms` 超时同步 `SKIP LOCKED` 节流刷新与 7 天 `expires_at` 顺延）、列举会话、吊销会话与分批清理用例。
- new PostgreSQL CLI auth repository: 新增 `backend/internal/infrastructure/persistence/postgres/cli_auth_repository.go` 实现 `domain.CLIAuthRepository`，落地单往返 CTE 版 `ApproveCLIAuthRequest`、`DenyCLIAuthRequest` 与 `RevokeCLIToken`，无锁预检加单往返可写 CTE 版 `ConsumeAuthCodeAndCreateToken` 及提交后最佳努力 `FOR NO KEY UPDATE SKIP LOCKED` 20 令牌 LRU 淘汰，双语句分离热点与顺延的 `TouchCLIToken`（带 `FOR NO KEY UPDATE SKIP LOCKED`），以及双单索引拆分、带 `FOR UPDATE SKIP LOCKED` 与单批 `pg_try_advisory_xact_lock` 的清理方法。
- dual-channel auth middleware, sharded rate limiter, and unified `*AuthHandler`: 在 `backend/internal/interfaces/http/response.go` 复用 `CodeNotFound (30001)` 处理两处 404 并只新增 `20009`、`20010`、`20011` 三个专属业务码；在 `backend/internal/interfaces/http/rate_limiter.go` 新增 64 分片有界无指针 `ShardedRateLimiter`、`extractClientIP`（优先 `X-Edge-Client-IP` 与 IPv6 `/64` 归一）、`WithIPRateLimit` 与 `WithGlobalRateLimit`；在 `backend/internal/interfaces/http/auth_handler.go` 扩展 `RequireSession` 与 `RequireSessionNoTouch`、新增 `RequireBrowserSession`、扩展 Bearer `Logout` 并经 `WithCLIAuth(cliSvc)` 挂载 CLI 服务；新增 `backend/internal/interfaces/http/cli_auth_handler.go` 将 7 个 CLI 处理器直接定义在 `*AuthHandler` 上（不拆分 `CLIAuthHandler`）；在 `backend/internal/interfaces/http/router.go` 新增独立 `RequireSameOrigin(allowedOrigin)` 并注册全部 7 条路由与限流链。
- server wiring and bounded cleanup integration: 在 `backend/cmd/server/main.go` 装配 `CLIAuthRepository` 与 `CLIAuthService` 并挂载至 `AuthHandler`，在 `runCleanupMode` 中追加 `cli_auth_requests` 与 `cli_tokens` 的清理循环（单表每轮上限 50 批、批间休眠 50 毫秒，单批事务内咨询锁提交即释放）。

依赖：
- Cloudflare Edge Worker: 生产环境前端静态资源与 `/api/*` 反向代理层，负责透传 `Authorization` 与 `Cookie` 请求头、向后端注入 `X-Edge-Secret` 共享密钥并将 `CF-Connecting-IP` 显式写入防伪造的 `X-Edge-Client-IP` 请求头。
- PgBouncer: 部署于多副本 Go 服务与 PostgreSQL 16 之间的事务级连接池（`POOL_MODE = transaction`、`DEFAULT_POOL_SIZE = 40`、`MAX_CLIENT_CONN = 1000`），承载 CLI 令牌高频鉴权、单往返可写 CTE 换票与会话查询的连接复用。
- PostgreSQL 16: 主业务关系数据库，持久化 `cli_auth_requests`、`cli_tokens` 及既有 `users` 与 `user_sessions` 表，并施加角色级 `statement_timeout = 5s`、`lock_timeout = 2s` 与 `idle_in_transaction_session_timeout = 10s` 超时护栏。

## 模块设计

### 领域边界图
```mermaid
flowchart TD
  subgraph 接入层__sg [接入层]
    http-gateway
  end
  subgraph 认证域__sg [认证域]
    cli-auth-service
    auth-postgres-repo
  end
  subgraph 运维清理域__sg [运维清理域]
    cleanup-runner
  end
  Cloudflare_Edge_Worker["Cloudflare Edge Worker"]
  Cloudflare_Edge_Worker -->|"剥离伪造头后写入 X-Edge-Client-IP 与 X-Edge-Secret 并转发 POST /api/v1/auth/cli/start +5"| http-gateway
  http-gateway -->|"经 64 分片 IP 限流（10/min，IPv6 按 /64）与副本全局熔断（120/min）后调用 CLIAuthService.Start +6"| cli-auth-service
  cli-auth-service -->|"校验环回地址与 PKCE 参数，生成 192 位 request_id 与 XXXX-XXXX 核对码并调用 CreateCLIAuthRequest +7"| auth-postgres-repo
  auth-postgres-repo -->|"经事务级连接池执行 INSERT INTO cli_auth_requests +7"| PgBouncer
  PostgreSQL_16["PostgreSQL 16"]
  PgBouncer -->|"写入 10 分钟有效期的 pending 授权请求行 +7"| PostgreSQL_16
  PostgreSQL_16 -->|"返回插入确认 +7"| PgBouncer
  PgBouncer -->|"返回持久化结果 +5"| auth-postgres-repo
  auth-postgres-repo -->|"返回创建成功 +6"| cli-auth-service
  cli-auth-service -->|"返回 request_id、user_code、authorize_url 与 expires_at +6"| http-gateway
  http-gateway -->|"HTTP 201 Created 返回授权参数，CLI 打开浏览器访问 /cli-auth?req={request_id} +5"| user
  cleanup-runner -->|"定时任务每 15 分钟运行 cmd/server -mode=cleanup，循环调用 PurgeCLIAuthRequestsBatch 与 PurgeExpiredCLITokensBatch（单批 1,000 行、单表上限 50 批、批间休眠 50 毫秒）"| cli-auth-service
```

### 模块交互图
```mermaid
flowchart LR
  Cloudflare_Edge_Worker["Cloudflare Edge Worker"]
  user -->|"CLI: POST /api/v1/auth/cli/start（携带 device_name、loopback callback_url、state、code_challenge 与可选 code_challenge_method） +5"| Cloudflare_Edge_Worker
  Cloudflare_Edge_Worker -->|"剥离伪造头后写入 X-Edge-Client-IP 与 X-Edge-Secret 并转发 POST /api/v1/auth/cli/start +5"| http-gateway
  http-gateway -->|"经 64 分片 IP 限流（10/min，IPv6 按 /64）与副本全局熔断（120/min）后调用 CLIAuthService.Start +6"| cli-auth-service
  cli-auth-service -->|"校验环回地址与 PKCE 参数，生成 192 位 request_id 与 XXXX-XXXX 核对码并调用 CreateCLIAuthRequest +7"| auth-postgres-repo
  auth-postgres-repo -->|"经事务级连接池执行 INSERT INTO cli_auth_requests +7"| PgBouncer
  PostgreSQL_16["PostgreSQL 16"]
  PgBouncer -->|"写入 10 分钟有效期的 pending 授权请求行 +7"| PostgreSQL_16
  PostgreSQL_16 -->|"返回插入确认 +7"| PgBouncer
  PgBouncer -->|"返回持久化结果 +5"| auth-postgres-repo
  auth-postgres-repo -->|"返回创建成功 +6"| cli-auth-service
  cli-auth-service -->|"返回 request_id、user_code、authorize_url 与 expires_at +6"| http-gateway
  http-gateway -->|"HTTP 201 Created 返回授权参数，CLI 打开浏览器访问 /cli-auth?req={request_id} +5"| user
  cleanup-runner -->|"定时任务每 15 分钟运行 cmd/server -mode=cleanup，循环调用 PurgeCLIAuthRequestsBatch 与 PurgeExpiredCLITokensBatch（单批 1,000 行、单表上限 50 批、批间休眠 50 毫秒）"| cli-auth-service
```

### 数据流向图
```mermaid
flowchart LR
  http-gateway -->|reads| cli-auth-env
  http-gateway -->|reads| users
  http-gateway -->|reads| user_sessions
  http-gateway -->|reads| cli_tokens
  http-gateway -->|reads| cli_auth_requests
  cli-auth-service -->|reads| cli-auth-env
  cli-auth-service -->|reads| users
  cli-auth-service -->|reads| cli_auth_requests
  cli-auth-service -->|reads| cli_tokens
  cli-auth-service -->|writes| cli_auth_requests
  cli-auth-service -->|writes| cli_tokens
  auth-postgres-repo -->|reads| users
  auth-postgres-repo -->|reads| user_sessions
  auth-postgres-repo -->|reads| cli_auth_requests
  auth-postgres-repo -->|reads| cli_tokens
  auth-postgres-repo -->|writes| user_sessions
  auth-postgres-repo -->|writes| cli_auth_requests
  auth-postgres-repo -->|writes| cli_tokens
  cleanup-runner -->|reads| cli_auth_requests
  cleanup-runner -->|reads| cli_tokens
  cleanup-runner -->|reads| user_sessions
  cleanup-runner -->|writes| cli_auth_requests
  cleanup-runner -->|writes| cli_tokens
  cleanup-runner -->|writes| user_sessions
  Cloudflare_Edge_Worker["Cloudflare Edge Worker"]
  user -.-> Cloudflare_Edge_Worker
  Cloudflare_Edge_Worker -.-> http-gateway
  auth-postgres-repo -.-> PgBouncer
  PostgreSQL_16["PostgreSQL 16"]
  PgBouncer -.-> PostgreSQL_16
  PostgreSQL_16 -.-> PgBouncer
  PgBouncer -.-> auth-postgres-repo
```

### 核心链路

**cli-browser-callback-login-and-token-exchange**
```mermaid
sequenceDiagram
  participant Cloudflare_Edge_Worker as Cloudflare Edge Worker
  participant PostgreSQL_16 as PostgreSQL 16
  user->>Cloudflare_Edge_Worker: CLI: POST /api/v1/auth/cli/start（携带 device_name、loopback callback_url、state、code_challenge 与可选 code_challenge_method）
  Cloudflare_Edge_Worker->>http-gateway: 剥离伪造头后写入 X-Edge-Client-IP 与 X-Edge-Secret 并转发 POST /api/v1/auth/cli/start
  http-gateway->>cli-auth-service: 经 64 分片 IP 限流（10/min，IPv6 按 /64）与副本全局熔断（120/min）后调用 CLIAuthService.Start
  cli-auth-service->>auth-postgres-repo: 校验环回地址与 PKCE 参数，生成 192 位 request_id 与 XXXX-XXXX 核对码并调用 CreateCLIAuthRequest
  auth-postgres-repo->>PgBouncer: 经事务级连接池执行 INSERT INTO cli_auth_requests
  PgBouncer->>PostgreSQL_16: 写入 10 分钟有效期的 pending 授权请求行
  PostgreSQL_16->>PgBouncer: 返回插入确认
  PgBouncer->>auth-postgres-repo: 返回持久化结果
  auth-postgres-repo->>cli-auth-service: 返回创建成功
  cli-auth-service->>http-gateway: 返回 request_id、user_code、authorize_url 与 expires_at
  http-gateway->>user: HTTP 201 Created 返回授权参数，CLI 打开浏览器访问 /cli-auth?req={request_id}
  user->>Cloudflare_Edge_Worker: 浏览器: 携带 spotway_session Cookie 请求 GET /api/v1/auth/cli/requests/{requestId}
  Cloudflare_Edge_Worker->>http-gateway: 转发 GET /api/v1/auth/cli/requests/{requestId}
  http-gateway->>cli-auth-service: 校验浏览器 Cookie 与 active 状态后调用 CLIAuthService.GetRequestStatus
  cli-auth-service->>auth-postgres-repo: 按 request_token_hash 查询 cli_auth_requests 记录
  auth-postgres-repo->>PgBouncer: 执行只读点查 SELECT FROM cli_auth_requests
  PgBouncer->>PostgreSQL_16: 按 uq_cli_auth_requests_token_hash 索引返回请求状态
  PostgreSQL_16->>PgBouncer: 返回请求行
  PgBouncer->>auth-postgres-repo: 返回查询结果
  auth-postgres-repo->>cli-auth-service: 返回 CLIAuthRequest 聚合
  cli-auth-service->>http-gateway: 按终态优先 StatusAt 派生状态，pending 时返回核对码、设备名、callback_host 与 expires_in_seconds
  http-gateway->>user: HTTP 200 OK 渲染 CliAuthorizeView 供用户核对信息
  user->>Cloudflare_Edge_Worker: 浏览器: 用户点击确认授权，发送 POST /api/v1/auth/cli/requests/{requestId}/approve
  Cloudflare_Edge_Worker->>http-gateway: 转发 POST /api/v1/auth/cli/requests/{requestId}/approve
  http-gateway->>cli-auth-service: 通过 RequireBrowserSession、RequireActiveUser、RequireSameOrigin（拒空 Origin）与 10/min 限流后调用 CLIAuthService.Approve
  cli-auth-service->>auth-postgres-repo: 生成 256 位一次性授权码哈希并调用单往返 CTE ApproveCLIAuthRequest
  auth-postgres-repo->>PgBouncer: 执行单条可写 CTE 更新 pending 行为 approved 并直接判别冲突或过期
  PgBouncer->>PostgreSQL_16: 只在 status='pending' 且未过期时流转为 approved 并写入 2 分钟 auth_code_hash（零索引列改动命中 HOT）
  PostgreSQL_16->>PgBouncer: 返回 callback_url 与 state
  PgBouncer->>auth-postgres-repo: 返回单往返更新结果
  auth-postgres-repo->>cli-auth-service: 返回 callback_url 与 state
  cli-auth-service->>http-gateway: 拼接本机环回 redirect_url（含 code 与 state）
  http-gateway->>user: HTTP 200 OK 返回 redirect_url，浏览器跳转 127.0.0.1 环回服务
  user->>Cloudflare_Edge_Worker: CLI: 收到本机回调后调用 POST /api/v1/auth/cli/token（携带 request_id、code 与 code_verifier）
  Cloudflare_Edge_Worker->>http-gateway: 写入 X-Edge-Client-IP 后转发 POST /api/v1/auth/cli/token
  http-gateway->>cli-auth-service: 经 64 分片 IP 限流（10/min）后调用 CLIAuthService.ExchangeToken
  cli-auth-service->>auth-postgres-repo: 在 Go 预计算 code_hash 与 expected_code_challenge，先无锁预检再调用 1-RTT 可写 CTE ConsumeAuthCodeAndCreateToken
  auth-postgres-repo->>PgBouncer: 先无锁只读 JOIN 预检拦截非法请求（0 写锁），通过后执行单条自动提交可写 CTE 消费授权码并写入 cli_tokens，提交后最佳努力执行 SKIP LOCKED 20 令牌 LRU 淘汰
  PgBouncer->>PostgreSQL_16: 单往返原子流转 cli_auth_requests 为 consumed 并插入 90 天 cli_tokens 记录，随后以 SKIP LOCKED 淘汰超配额旧令牌
  PostgreSQL_16->>PgBouncer: 返回新令牌与用户实体
  PgBouncer->>auth-postgres-repo: 返回持久化结果
  auth-postgres-repo->>cli-auth-service: 返回签发结果
  cli-auth-service->>http-gateway: 返回 access_token、session 与 user
  http-gateway->>user: HTTP 200 OK 返回长期 CLI 令牌，CLI 写入 0600 凭据文件并渲染回执页
```


**cli-bearer-auth-session-management-and-logout**
```mermaid
sequenceDiagram
  participant Cloudflare_Edge_Worker as Cloudflare Edge Worker
  participant PostgreSQL_16 as PostgreSQL 16
  user->>Cloudflare_Edge_Worker: CLI: 携带 Authorization: Bearer spw_... 请求业务接口、GET /api/v1/auth/cli/sessions、DELETE /api/v1/auth/cli/sessions/{sessionId} 或 POST /api/v1/auth/logout
  Cloudflare_Edge_Worker->>http-gateway: 透传 Authorization 请求头并转发至后端
  http-gateway->>cli-auth-service: RequireSession 调用 AuthenticateToken（logout 与 DELETE sessions 走 RequireSessionNoTouch 跳过刷新）
  cli-auth-service->>auth-postgres-repo: 按 token_hash 只读查验活跃令牌；若距上次活跃达 1 小时则以 200 毫秒超时执行 FOR NO KEY UPDATE SKIP LOCKED 刷新（剩余满 83 天只改 last_used_at，不足 83 天同步顺延 expires_at）
  auth-postgres-repo->>PgBouncer: 执行只读 JOIN 点查 cli_tokens 与 users，按需执行单条 SKIP LOCKED HOT 更新
  PgBouncer->>PostgreSQL_16: 经 uq_cli_tokens_token_hash 索引返回令牌与用户记录
  PostgreSQL_16->>PgBouncer: 返回行记录
  PgBouncer->>auth-postgres-repo: 返回校验结果
  auth-postgres-repo->>cli-auth-service: 返回活跃 User 与 CLIToken
  cli-auth-service->>http-gateway: 注入 User 与 AuthPrincipal(Method=cli_token, CLITokenID) 后进入下游处理器
  http-gateway->>cli-auth-service: 会话管理或登出接口调用 ListSessions（LIMIT 20）或单往返 CTE RevokeSession
  cli-auth-service->>auth-postgres-repo: 按 idx_cli_tokens_user_created 倒序查询活跃设备，或经单往返 CTE 只在 revoked_at IS NULL 时写入吊销时间（重复调用零写锁）
  auth-postgres-repo->>PgBouncer: 执行 cli_tokens 列表查询或单往返 CTE 吊销
  PgBouncer->>PostgreSQL_16: 完成会话读取或即时吊销
  PostgreSQL_16->>PgBouncer: 返回受影响记录
  PgBouncer->>auth-postgres-repo: 返回持久化结果
  auth-postgres-repo->>cli-auth-service: 返回会话列表或吊销确认
  cli-auth-service->>http-gateway: 返回 JSON 响应载荷
  http-gateway->>user: HTTP 200 OK 返回业务数据、设备列表或吊销结果
```


**cli-auth-deny-and-batched-cleanup**
```mermaid
sequenceDiagram
  participant Cloudflare_Edge_Worker as Cloudflare Edge Worker
  participant PostgreSQL_16 as PostgreSQL 16
  user->>Cloudflare_Edge_Worker: 浏览器: 用户点击取消，发送 POST /api/v1/auth/cli/requests/{requestId}/deny
  Cloudflare_Edge_Worker->>http-gateway: 转发 POST /api/v1/auth/cli/requests/{requestId}/deny
  http-gateway->>cli-auth-service: 校验浏览器 Cookie、active 状态、RequireSameOrigin 与 10/min 限流后调用 CLIAuthService.Deny
  cli-auth-service->>auth-postgres-repo: 调用单往返 CTE DenyCLIAuthRequest（pending 置为 denied，已 denied 与已过期 pending 零写锁幂等返回成功）
  auth-postgres-repo->>PgBouncer: 执行单条可写 CTE 更新或判别当前状态
  PgBouncer->>PostgreSQL_16: 持久化拒绝态并阻断后续批准或换票
  PostgreSQL_16->>PgBouncer: 返回状态确认
  PgBouncer->>auth-postgres-repo: 返回结果
  auth-postgres-repo->>cli-auth-service: 返回 denied 状态
  cli-auth-service->>http-gateway: 返回 status=denied
  http-gateway->>user: HTTP 200 OK，前端渲染 CliDeniedView
  cleanup-runner->>cli-auth-service: 定时任务每 15 分钟运行 cmd/server -mode=cleanup，循环调用 PurgeCLIAuthRequestsBatch 与 PurgeExpiredCLITokensBatch（单批 1,000 行、单表上限 50 批、批间休眠 50 毫秒）
  cli-auth-service->>auth-postgres-repo: 下发超过 1 小时留存期的请求清理，以及过期令牌与已吊销超 1 小时令牌两条独立单索引清理
  auth-postgres-repo->>PgBouncer: 每批短事务内先获取 pg_try_advisory_xact_lock，再执行单索引 FOR UPDATE SKIP LOCKED LIMIT 1000 删除并立即提交释放锁
  PgBouncer->>PostgreSQL_16: 分别经 idx_cli_auth_requests_expires_at、idx_cli_tokens_expires_at 与 idx_cli_tokens_revoked_at 删除超期行（空闲态零堆扫）
  PostgreSQL_16->>PgBouncer: 返回本批删除行数
  PgBouncer->>auth-postgres-repo: 返回删除计数直至单批行数小于 1,000 或达到 50 批上限
```

## 暴露的 API

| Method | Path | 鉴权 | 说明 |
|---|---|---|---|
| POST | /api/v1/auth/cli/start | public（64 分片有界限流器每副本每来源 IP 每分钟上限 10 次且 IPv6 按 /64 归一，叠加单副本全局熔断每分钟上限 120 次；超限返回 HTTP 429 与业务码 10002） | 由本地 CLI 发起浏览器回调授权请求，创建 10 分钟有效的 pending 记录并返回核对码与授权链接。 |
| GET | /api/v1/auth/cli/requests/{requestId} | browser-session 与 active-user（强制 spotway_session Cookie 且拒绝 Bearer 令牌，每用户每分钟上限 30 次限流；不存在返回 HTTP 404 与业务码 30001） | 供 /cli-auth 页面读取待授权请求的展示信息，并在请求已过期或已使用时隐藏敏感上下文。 |
| POST | /api/v1/auth/cli/requests/{requestId}/approve | browser-session、active-user 与 same-origin（强制 spotway_session Cookie、非空 Origin 匹配 AllowedOrigin 且拒绝 Sec-Fetch-Site=cross-site，每用户每分钟上限 10 次限流；过期返回 HTTP 410 与业务码 20009，已处理返回 HTTP 409 与业务码 20010，不存在返回 HTTP 404 与业务码 30001） | 由用户在浏览器确认授权，通过单往返 CTE 将 pending 请求原子流转为 approved 并签发 2 分钟一次性授权码。 |
| POST | /api/v1/auth/cli/requests/{requestId}/deny | browser-session、active-user 与 same-origin（强制 spotway_session Cookie 与非空同源校验，每用户每分钟上限 10 次限流） | 由用户在浏览器取消本次 CLI 授权请求，阻断该链接被后续批准或重放。 |
| POST | /api/v1/auth/cli/token | public（受 2 分钟一次性授权码与 PKCE S256 强校验约束，64 分片有界限流器每副本每来源 IP 每分钟上限 10 次且 IPv6 按 /64 归一；校验失败或授权码过期返回 HTTP 400 与业务码 20011） | 由本地 CLI 凭一次性授权码与 PKCE 验证器经无锁预检加单往返可写 CTE 原子换取 90 天滑动有效期的长期访问令牌。 |
| GET | /api/v1/auth/cli/sessions | session（支持 CLI Bearer 令牌或浏览器 Cookie）与 active-user（每用户每分钟上限 30 次限流） | 列出当前用户全部活跃 CLI 授权设备与最近活跃时间，不返回任何令牌明文或哈希。 |
| DELETE | /api/v1/auth/cli/sessions/{sessionId} | session（支持 CLI Bearer 令牌或浏览器 Cookie，Bearer 路径走 RequireSessionNoTouch 跳过刷新）与 active-user（每用户每分钟上限 30 次限流） | 按会话标识即时吊销当前用户所属的指定 CLI 令牌。 |
| POST | /api/v1/auth/logout | session（支持 CLI Bearer 令牌或浏览器 Cookie，沿用既有放行排队用户策略） | 扩展既有登出接口以支持 CLI Bearer 令牌自吊销，并保留浏览器会话登出行为不变。 |

### POST /api/v1/auth/cli/start
**Request Schema**
| 字段 | 类型 |
|---|---|
| `device_name` | string (必填，去空白后 1 至 64 个 Unicode 字符，禁止控制字符) |
| `callback_url` | string (必填，严格限定 http://127.0.0.1:<port>/callback 或 http://[::1]:<port>/callback，端口 1,024 至 65,535，不含查询参数与片段) |
| `state` | string (必填，16 至 128 字符，只允许字母、数字、连字符与下划线) |
| `code_challenge` | string (必填，严格 43 字符的 Base64URL 无填充 SHA-256 挑战值) |
| `code_challenge_method` | string (可选，省略默认 S256，传入其他非空值一律返回 HTTP 400 与业务码 10001；非幂等发起接口，重试生成新请求与新核对码，旧请求 10 分钟自动失效) |
**Request Example**
```json
{
  "device_name": "MacBook-Pro.local",
  "callback_url": "http://127.0.0.1:54321/callback",
  "state": "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM",
  "code_challenge": "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  "code_challenge_method": "S256"
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `data.request_id` | string (192 位随机 Base64URL 不透明请求标识，库内只存 SHA-256 摘要) |
| `data.user_code` | string (8 位防混淆人工核对码，格式 XXXX-XXXX) |
| `data.authorize_url` | string (FrontendBaseURL 拼接 /cli-auth?req={request_id}) |
| `data.expires_at` | string (RFC3339 UTC 时间戳，创建时间加 10 分钟) |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "request_id": "r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm",
    "user_code": "K7M2-P9QX",
    "authorize_url": "https://spotway.app/cli-auth?req=r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm",
    "expires_at": "2026-12-10T10:10:00Z"
  }
}
```
### GET /api/v1/auth/cli/requests/{requestId}
**Request Schema**
| 字段 | 类型 |
|---|---|
| `path.requestId` | string (必填，来自 /cli-auth?req= 参数的 192 位随机请求标识) |
**Request Example**
```json
{
  "path": {
    "requestId": "r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `data.status` | enum: pending \| expired \| used (终态优先：approved、consumed、denied 均归一化为 used，未处理的超期 pending 归一化为 expired) |
| `data.user_code` | string (可选，只在 status 为 pending 时返回) |
| `data.device_name` | string (可选，只在 status 为 pending 时返回) |
| `data.callback_host` | string (可选，只在 status 为 pending 时返回，不含路径的 host:port) |
| `data.expires_in_seconds` | int (可选，服务端计算的剩余有效秒数，只在 status 为 pending 时返回，直接驱动原型倒计时并规避客户端时钟偏移) |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "status": "pending",
    "user_code": "K7M2-P9QX",
    "device_name": "MacBook-Pro.local",
    "callback_host": "127.0.0.1:54321",
    "expires_in_seconds": 582
  }
}
```
### POST /api/v1/auth/cli/requests/{requestId}/approve
**Request Schema**
| 字段 | 类型 |
|---|---|
| `path.requestId` | string (必填；单次状态流转契约，只允许首个处于 10 分钟有效期内的请求成功，并发或重复调用返回 HTTP 409 与业务码 20010) |
**Request Example**
```json
{
  "path": {
    "requestId": "r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `data.redirect_url` | string (带 2 分钟一次性授权码 code 与原样 state 的本机环回跳转地址) |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "redirect_url": "http://127.0.0.1:54321/callback?code=8aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcdef&state=q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM"
  }
}
```
### POST /api/v1/auth/cli/requests/{requestId}/deny
**Request Schema**
| 字段 | 类型 |
|---|---|
| `path.requestId` | string (必填；1 小时留存窗口内对 pending、已 denied 及已过期 pending 请求均幂等返回 200 且后两者零写锁；已 approved 或已 consumed 返回 HTTP 409 与业务码 20010，清理后或不存在返回 HTTP 404 与业务码 30001) |
**Request Example**
```json
{
  "path": {
    "requestId": "r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `data.status` | string (固定返回 denied) |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "status": "denied"
  }
}
```
### POST /api/v1/auth/cli/token
**Request Schema**
| 字段 | 类型 |
|---|---|
| `request_id` | string (必填，start 接口返回的请求标识) |
| `code` | string (必填，本机回调收到的 2 分钟一次性授权码；严格单次消费，重放返回 HTTP 400 与业务码 20011) |
| `code_verifier` | string (必填，RFC 7636 规范 43 至 128 字符 PKCE 验证器，其 SHA-256 Base64URL 摘要必须等于 code_challenge) |
**Request Example**
```json
{
  "request_id": "r9fK3pL8mN2xQ7vW4zB6cD1eF5gH0jKm",
  "code": "8aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789abcdef",
  "code_verifier": "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `data.access_token` | string (带 spw_ 前缀的 256 位随机长期令牌，只在本次响应明文返回一次) |
| `data.session` | CLISessionDTO (新建 CLI 设备会话摘要，含初始 90 天 expires_at 与 is_current=true) |
| `data.user` | UserDTO (与 GET /api/v1/auth/me 一致的用户信息结构) |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "access_token": "spw_7kLmNoPqRsTuVwXyZ0123456789abcdefghijklmnop",
    "session": {
      "id": "0195a2b4-7c8d-7e9f-a012-3456789abcde",
      "device_name": "MacBook-Pro.local",
      "created_at": "2026-12-10T10:01:00Z",
      "last_used_at": "2026-12-10T10:01:00Z",
      "expires_at": "2027-03-10T10:01:00Z",
      "is_current": true
    },
    "user": {
      "id": "0195a100-0000-7000-8000-000000000001",
      "display_name": "林屿",
      "email": "linyu@spotway.app",
      "avatar_url": "https://avatars.githubusercontent.com/u/42",
      "access_status": "active"
    }
  }
}
```
### GET /api/v1/auth/cli/sessions
**Request**
```json
{}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `data.sessions` | list[CLISessionDTO] (按 created_at 倒序返回当前用户全部未吊销且未过期的 CLI 会话，单次上限 LIMIT 20 对齐 MaxActiveCLITokensPerUser；浏览器 Cookie 调用时 is_current 恒为 false) |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "sessions": [
      {
        "id": "0195a2b4-7c8d-7e9f-a012-3456789abcde",
        "device_name": "MacBook-Pro.local",
        "created_at": "2026-12-10T10:01:00Z",
        "last_used_at": "2026-12-10T12:15:00Z",
        "expires_at": "2027-03-10T10:01:00Z",
        "is_current": true
      }
    ]
  }
}
```
### DELETE /api/v1/auth/cli/sessions/{sessionId}
**Request Schema**
| 字段 | 类型 |
|---|---|
| `path.sessionId` | string (必填，UUID 格式的 CLI 会话标识；吊销后 1 小时清理宽限期内重复调用保持零写锁幂等返回 200，行不存在或属于他人时返回 HTTP 404 与业务码 30001) |
**Request Example**
```json
{
  "path": {
    "sessionId": "0195a2b4-7c8d-7e9f-a012-3456789abcde"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `data.revoked` | bool (固定为 true) |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "revoked": true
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
| `data.logged_out` | bool (固定为 true；使用 CLI Bearer 令牌调用时走 RequireSessionNoTouch 跳过刷新并吊销当前 cli_tokens 行且不下发 Set-Cookie，使用浏览器 Cookie 调用时保持既有行为；已吊销令牌再次调用返回 HTTP 401 与业务码 20001) |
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
## 数据层

### 表 `cli_auth_requests` (新增)
```sql
CREATE TABLE cli_auth_requests (
  id uuid primary key,
  request_token_hash char(64) not null,
  user_code varchar(9) not null,
  device_name varchar(64) not null,
  callback_url varchar(128) not null,
  state varchar(128) not null,
  code_challenge char(43) not null,
  status varchar(16) not null default 'pending',
  handled_by_user_id uuid,
  auth_code_hash char(64),
  auth_code_expires_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
COMMENT ON COLUMN cli_auth_requests.id IS '内部主键，使用通用唯一识别码版本 7（UUIDv7，Universally Unique Identifier Version 7）保持索引写入局部性';
COMMENT ON COLUMN cli_auth_requests.request_token_hash IS '192 位随机 request_id 的 SHA-256 十六进制摘要';
COMMENT ON COLUMN cli_auth_requests.user_code IS 'XXXX-XXXX 人工核对码，字符集排除 0、O、1、I、L';
COMMENT ON COLUMN cli_auth_requests.device_name IS '请求设备名称，展示于浏览器确认卡并继承至 cli_tokens';
COMMENT ON COLUMN cli_auth_requests.callback_url IS '已校验的本机环回回调地址，限定 127.0.0.1 或 ::1 的 /callback';
COMMENT ON COLUMN cli_auth_requests.state IS 'CLI 生成的防 CSRF 随机状态串，原样回传给本机回调';
COMMENT ON COLUMN cli_auth_requests.code_challenge IS 'PKCE S256 Base64URL 挑战摘要，固定 43 字符';
COMMENT ON COLUMN cli_auth_requests.status IS '持久化状态：pending、approved、denied 或 consumed；expired 由终态优先 StatusAt 派生';
COMMENT ON COLUMN cli_auth_requests.handled_by_user_id IS '可空，执行批准或拒绝操作的浏览器用户标识（逻辑关联 users.id，无 DDL 外键）';
COMMENT ON COLUMN cli_auth_requests.auth_code_hash IS '可空，批准后签发的 256 位一次性授权码 SHA-256 十六进制摘要';
COMMENT ON COLUMN cli_auth_requests.auth_code_expires_at IS '可空，一次性授权码过期时间，为批准时间加 2 分钟';
COMMENT ON COLUMN cli_auth_requests.expires_at IS '授权请求过期时间，为创建时间加 10 分钟';
COMMENT ON COLUMN cli_auth_requests.created_at IS '记录创建时间';
CREATE UNIQUE INDEX uq_cli_auth_requests_token_hash ON cli_auth_requests (request_token_hash);
CREATE INDEX idx_cli_auth_requests_expires_at ON cli_auth_requests (expires_at);
```

### 表 `cli_tokens` (新增)
```sql
CREATE TABLE cli_tokens (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  token_hash char(64) not null,
  device_name varchar(64) not null,
  last_used_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
COMMENT ON COLUMN cli_tokens.id IS 'CLI 会话标识，使用 UUIDv7 并对外暴露为 session.id';
COMMENT ON COLUMN cli_tokens.user_id IS '令牌所属账号标识';
COMMENT ON COLUMN cli_tokens.token_hash IS 'spw_ 长期令牌的 SHA-256 十六进制摘要';
COMMENT ON COLUMN cli_tokens.device_name IS '已授权设备名称，复制自 cli_auth_requests.device_name';
COMMENT ON COLUMN cli_tokens.last_used_at IS '最近活跃时间，未建索引，初始等于 created_at 并按 1 小时间隔节流刷新以命中 HOT';
COMMENT ON COLUMN cli_tokens.expires_at IS '滑动过期时间，初始为签发时间加 90 天，只在剩余不足 83 天时按 7 天粒度顺延';
COMMENT ON COLUMN cli_tokens.revoked_at IS '可空，主动登出、设备吊销或超 20 配额 LRU 淘汰时写入';
COMMENT ON COLUMN cli_tokens.created_at IS '令牌签发时间';
CREATE UNIQUE INDEX uq_cli_tokens_token_hash ON cli_tokens (token_hash);
CREATE INDEX idx_cli_tokens_user_created ON cli_tokens (user_id, created_at);
CREATE INDEX idx_cli_tokens_expires_at ON cli_tokens (expires_at);
CREATE INDEX idx_cli_tokens_revoked_at ON cli_tokens (revoked_at) WHERE revoked_at IS NOT NULL;
```

### 表 `users` (引用)
- 既有核心账号表，表结构零改动；CLI 换票预检与可写 CTE 以及 Bearer 令牌鉴权分别关联查询 users.activated_at 以校验账号处于 active 激活态；删除 users 行时依托 cli_tokens.idx_cli_tokens_user_created 与 cli_auth_requests 无硬外键设计实现零全表顺序扫描。

### 表 `user_sessions` (引用)
- 既有 30 天浏览器持久会话表，表结构零改动；RequireBrowserSession 强制授权确认与拒绝流程校验浏览器会话，与 cli_tokens 保持物理表隔离。

### 环境变量 `cli-auth-env`

复用既有后端环境变量，本期不新增必填配置项

| 变量名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `FRONTEND_BASE_URL` | string | yes | 既有前端站点根地址，用于拼接 authorize_url（{FRONTEND_BASE_URL}/cli-auth?req=...） |
| `CORS_ALLOWED_ORIGIN` | string | yes | 既有允许源站地址，复用为 RouterDeps.AllowedOrigin 供独立中间件 RequireSameOrigin 校验非空 Origin 请求头 |
| `EDGE_SHARED_SECRET` | string | no | 既有边缘代理共享密钥；非空时 WithIPRateLimit 优先采信 Cloudflare Edge Worker 写入的 X-Edge-Client-IP 请求头 |

### ER 关系
```mermaid
erDiagram
  cli_auth_requests }o--o| users : "handled_by_user_id"
  cli_tokens }o--|| users : "user_id"
  cli_auth_requests {
    uuid id "内部主键，使用通用唯一识别码版本 7（UUIDv7，Universally Unique Identifier Version 7）保持索引写入局部性"
    char(64) request_token_hash "192 位随机 request_id 的 SHA-256 十六进制摘要"
    varchar(9) user_code "XXXX-XXXX 人工核对码，字符集排除 0、O、1、I、L"
    varchar(64) device_name "请求设备名称，展示于浏览器确认卡并继承至 cli_tokens"
    varchar(128) callback_url "已校验的本机环回回调地址，限定 127.0.0.1 或 ::1 的 /callback"
    varchar(128) state "CLI 生成的防 CSRF 随机状态串，原样回传给本机回调"
    char(43) code_challenge "PKCE S256 Base64URL 挑战摘要，固定 43 字符"
    varchar(16) status "持久化状态：pending、approved、denied 或 consumed；expired 由终态优先 StatusAt 派生"
    uuid handled_by_user_id "可空，执行批准或拒绝操作的浏览器用户标识（逻辑关联 users.id，无 DDL 外键）"
    char(64) auth_code_hash "可空，批准后签发的 256 位一次性授权码 SHA-256 十六进制摘要"
    timestamptz auth_code_expires_at "可空，一次性授权码过期时间，为批准时间加 2 分钟"
    timestamptz expires_at "授权请求过期时间，为创建时间加 10 分钟"
    timestamptz created_at "记录创建时间"
  }
  cli_tokens {
    uuid id "CLI 会话标识，使用 UUIDv7 并对外暴露为 session.id"
    uuid user_id "令牌所属账号标识"
    char(64) token_hash "spw_ 长期令牌的 SHA-256 十六进制摘要"
    varchar(64) device_name "已授权设备名称，复制自 cli_auth_requests.device_name"
    timestamptz last_used_at "最近活跃时间，未建索引，初始等于 created_at 并按 1 小时间隔节流刷新以命中 HOT"
    timestamptz expires_at "滑动过期时间，初始为签发时间加 90 天，只在剩余不足 83 天时按 7 天粒度顺延"
    timestamptz revoked_at "可空，主动登出、设备吊销或超 20 配额 LRU 淘汰时写入"
    timestamptz created_at "令牌签发时间"
  }
```

## 风险与对策

| 风险 | 严重度 | 对策 |
|---|---|---|
| 攻击者构造恶意公网或内网非环回 callback_url（例如 https://evil.example/steal 或 http://127.0.0.1:80/admin），诱骗用户点击授权后劫持一次性授权码或发起开放重定向。 | High | domain/auth/cli.go 的 ValidateLoopbackCallbackURL 在创建阶段严格解析 URL，强制协议为 http、主机名严格等于 127.0.0.1 或 ::1、端口位于 1,024 至 65,535 之间、路径严格等于 /callback 且不含用户信息、查询串或片段，非法地址直接返回 HTTP 400 与业务码 10001。 |
| 恶意第三方网站诱导已登录 SpotWay 的用户在浏览器中触发对 /api/v1/auth/cli/requests/{requestId}/approve 的跨站请求伪造（包括构造缺失 Origin 头的简单表单），或在攻击者窃取单个 CLI Bearer 令牌后调用 approve 接口横向签发新设备令牌。 | High | approve 与 deny 路由强制挂接 RequireBrowserSession（拒绝任何 AuthMethodCLIToken 请求并返回 HTTP 403 与业务码 20003）及独立 RequireSameOrigin(AllowedOrigin)（显式拒绝空 Origin、不匹配 Origin 及 Sec-Fetch-Site=cross-site 请求），配合 spotway_session 的 SameSite=Lax 与页面 XXXX-XXXX 核对码人工比对，阻断跨站提交与令牌横向扩权。 |
| 同一本机或网络中的攻击者截获浏览器跳向 http://127.0.0.1:<port>/callback 的一次性授权码，或并发重放 POST /api/v1/auth/cli/token 企图换取多个长期令牌或利用无效请求锁行制造拥堵。 | High | CLIAuthService.ExchangeToken 在 Go 层预计算 auth_code_hash 与 PKCE S256 挑战摘要，先通过无锁只读 JOIN 预检拦截全部非法或重放请求（零写锁并返回 HTTP 400 与业务码 20011）；通过预检后经单往返原子可写 CTE 消费 status='approved' 且处于 2 分钟窗口内的请求并写入 cli_tokens，依靠 PostgreSQL 16 行级原子流转使并发竞争恰好 1 个请求成功。 |
| 恶意客户端利用 IPv6 /64 子网轮换或分布式代理池对公开接口 POST /api/v1/auth/cli/start 或 POST /api/v1/auth/cli/token 发起高频洪泛，导致 512mb 实例内存 OOM、限流全局锁停顿或 cli_auth_requests 表膨胀。 | High | rate_limiter.go 采用 64 分片有界无指针 ShardedRateLimiter（每分片上限 256 个桶、总硬上限 16,384 个桶、增量淘汰与排空重建 map）消除全局锁 O(N) 扫描与内存泄漏，extractClientIP 将 IPv6 归并至 /64 前缀；/start 与 /token 收紧至每副本每 IP 每分钟 10 次，/start 额外叠加单副本全局熔断每分钟 120 次；CLIAuthRequestRetention 缩短至 1 小时并由清理任务按 1,000 行分批删除。 |
| 本地 AI Agent 静默 1 小时后同时发起数十路并发请求触发 TouchCLIToken，导致同令牌行锁排队占满 PgBouncer 40 槽，或因每次小时刷新都改写已建索引列 expires_at 导致 PostgreSQL 16 HOT 更新完全失效并产生巨量索引死元组。 | High | TouchCLIToken 拆分双语句：剩余有效期满 83 天时（约 99.4% 刷新）只更新未建索引列 last_used_at，剩余不足 83 天时才同步顺延 expires_at 至 90 天，配合 cli_tokens fillfactor = 80 实现真实 HOT 更新；两条更新语句均使用 FOR NO KEY UPDATE SKIP LOCKED 消除并发同令牌锁排队，并在同步调用处包裹 200 毫秒子上下文超时与告警降级（兼容 Fly.io auto_stop_machines=suspend 无后台孤儿协程）；logout 与 DELETE sessions 走 RequireSessionNoTouch 跳过刷新。 |
| PostgreSQL 16 主库短暂不可达、PgBouncer 连接池耗尽（DEFAULT_POOL_SIZE = 40 或单机 PG_POOL_MAX_CONNS = 5 占满），或定时清理任务使用 OR 谓词触发全索引扫描、与在线吊销/淘汰互锁死锁或无界循环打满 WAL。 | High | 全部新增 SQL 采用单索引点查或单往返 CTE 并遵守角色级 statement_timeout = 5s 与 lock_timeout = 2s；AuthenticateToken 与 RequireSession 透传数据库或连接池故障返回 HTTP 500 与业务码 10500 而不误报 401；PurgeExpiredCLITokensBatch 拆分为过期与已吊销超 1 小时两条独立单索引 FOR UPDATE SKIP LOCKED 删除，PurgeCLIAuthRequestsBatch 使用单谓词 expires_at <= $cutoff 加 FOR UPDATE SKIP LOCKED；每批事务内先取 pg_try_advisory_xact_lock 并在提交后立即释放，runCleanupMode 单表每轮限 50 批且批间休眠 50 毫秒。 |
| Cloudflare Edge Worker 向外部源站发起回源请求时剥离或改写 CF-Connecting-IP 请求头，或客户端直连伪造转发头，导致生产环境全部用户折叠至同一 IP 限流桶引发大面积误限流 HTTP 429。 | High | deploy/cloudflare-edge/src/worker.js 在 handleApiProxy 中先删除外部传入的 x-edge-client-ip，再将 request.headers.get("cf-connecting-ip") 写入 X-Edge-Client-IP 并随 X-Edge-Secret 一并回源；后端 withEdgeSecret 拦截未携带共享密钥的直连请求，extractClientIP 在 EdgeSharedSecret 非空时优先读取 X-Edge-Client-IP，缺失时依次回退 CF-Connecting-IP 与 RemoteAddr 主机部分并记录结构化告警日志。 |
| 自动化脚本循环执行 spotway auth login 导致单名用户累积大量长期活跃 CLI 令牌，或 20 令牌 LRU 淘汰在主事务内因旧令牌行锁阻塞导致新设备登录失败。 | Medium | ConsumeAuthCodeAndCreateToken 在主可写 CTE 提交后再以最佳努力单条语句执行带 FOR NO KEY UPDATE SKIP LOCKED 的 20 令牌 LRU 淘汰（按 last_used_at 降序 OFFSET 20 吊销旧令牌），既阻断旧令牌锁竞争拖垮新登录，又在无 Web 设备管理页的一期使换机或重装系统的用户始终可重新完成登录。 |