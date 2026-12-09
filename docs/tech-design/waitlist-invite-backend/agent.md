<!-- AUTO-GENERATED FROM source.md, DO NOT EDIT -->

# Implementation Plan: SpotWay 排队与邀请码准入后端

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

## Architecture Changes
- new migration and compose alignment: 新增 `backend/migrations/000004_add_invite_codes_and_user_access.up.sql` 与 `.down.sql`，使用低锁 `SET lock_timeout = '3s'`、纯元数据可空加列 `users.activated_at` 与防重跑幂等存量回填，并新建 `invite_codes`（`fillfactor = 70`）与以 `user_id` 为主键的 `invite_redemptions`；同步在 `docker-compose.yml` 挂载 `000004`、将 PgBouncer `DEFAULT_POOL_SIZE` 调整为 `40` 并配置数据库超时护栏。
- pool and timeout calibration: 调整 `internal/infrastructure/config/config.go` 默认 `PG_POOL_MAX_CONNS = 25` 与 `internal/infrastructure/persistence/postgres/db.go` 的 `MinConns = min(4, maxConns)`、`MaxConnLifetimeJitter = 5m`，支撑 1,000 并发多副本弹性扩缩。
- extended context `auth` domain: 在 `internal/domain/auth` 以 `User.activatedAt *time.Time` 作为单一状态源（派生 `IsActive()` 与 `AccessStatus()`），收敛邀请码领域错误为 `ErrInviteCodeInvalid`、`ErrInviteCodeUnavailable`、`ErrInviteCodeNotFound` 与 `ErrInviteCodeConflict`，新增 `InviteCode` 聚合与 `InviteCodeSummary` 读模型，并将仓储契约拆分为在线 `AuthRepository` 与离线 `InviteAdminRepository`。
- modified auth persistence: 保留 `auth_repository.go` 中 OAuth 建档初始化默认 1 天行程逻辑，仅增补 `users.activated_at` 读写；新增 `invite_repository.go` 实现带无锁快检、`SET LOCAL lock_timeout = '2s'`、`FOR NO KEY UPDATE` 与单条可写 CTE 的 `RedeemInviteCode`，以及基于 `unnest` 批写与有界 `LATERAL LIMIT 3` 的 `InviteAdminRepository` 方法。
- extended auth application services: 在 `internal/application/auth/service.go` 扩展 `UserDTO` 仅透出 `access_status`、修复 `AuthenticateSession` 不吞基础设施故障，并新增带已激活零锁短路的 `RedeemInviteCode` 返回 `RedeemInviteResult`；新建 `invite_admin_service.go` 提供不依赖 OAuth 客户端的 `InviteAdminService`。
- modified HTTP ingress and middleware: 在 `internal/interfaces/http/response.go` 注册业务码 `20005`、`20006`、`20007`；在 `auth_handler.go` 修复 `RequireSession` 经 `writeDomainError` 区分 `401/20001` 与 `500/10500`，新增 `RequireActiveUser` 中间件与 `RedeemInvite` 处理器；在 `router.go` 保持 `GET /api/v1/auth/me` 与 `POST /api/v1/auth/logout` 放行排队用户，注册 `POST /api/v1/auth/invite/redeem`（`RequireSession` 接 `WithUserRateLimit(10)`），并将 `RequireActiveUser` 挂接至包含 `GET /api/v1/trip` 与 `GET /api/v1/media/{mediaId}` 在内的全部 13 个工作区路由。
- new CLI entrypoint: 新增 `backend/cmd/invite/main.go` 固定 `maxConns=1` 装配 `InviteAdminService` 提供 `create`、`list`、`revoke` 命令，并在 `Makefile` 新增迁移与构建目标。

## Implementation Steps

### Phase 1: 低锁数据库迁移、连接池校准与认证域模型

1. **S1** (File: backend/migrations/000004_add_invite_codes_and_user_access.up.sql)
   - Action: 编写在线低锁且可安全重跑的增量 DDL（无外层显式 BEGIN/COMMIT 包装）：顶部设 SET lock_timeout = '3s'，先独立执行 ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ 完成毫秒级元数据加列并立即释放表锁；再在 DO 块中以 to_regclass(format('%I.invite_codes', current_schema())) IS NULL 守卫执行一次 UPDATE users SET activated_at = COALESCE(created_at, NOW()) WHERE activated_at IS NULL 回填历史老用户；随后新建 invite_codes（含 uq_invite_codes_code、max_uses 与 used_count 检查约束、不含 updated_at 与 created_at 索引、配置 WITH (fillfactor = 70)）与 invite_redemptions（直接以 user_id 作为 PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE、invite_code_id REFERENCES invite_codes(id) ON DELETE RESTRICT 与 idx_invite_redemptions_code_redeemed (invite_code_id, redeemed_at DESC)）；末尾执行 RESET lock_timeout
   - Why: 避免 1,000 并发下 ACCESS EXCLUSIVE 长锁阻塞全站鉴权、杜绝无版本表迁移重跑误激活排队用户，并通过 fillfactor=70 与去冗余索引保护热点复用码 HOT 更新
   - Dependencies: None
   - Risk: High

2. **S2** (File: backend/migrations/000004_add_invite_codes_and_user_access.down.sql)
   - Action: 编写对称回滚 DDL：设 SET lock_timeout = '3s'，按外键依赖顺序执行 DROP TABLE IF EXISTS invite_redemptions, invite_codes 与 ALTER TABLE users DROP COLUMN IF EXISTS activated_at，末尾执行 RESET lock_timeout
   - Why: 在迁移验证或紧急回退时支持无残留还原数据库结构
   - Dependencies: S1
   - Risk: Low

3. **S3** (File: backend/internal/infrastructure/config/config.go)
   - Action: 将 Load() 中 PG_POOL_MAX_CONNS 默认值由 10 上调至 25，保持环境变量覆盖与 Validate() 正整数校验不变
   - Why: 按 1,000 并发读写与 4 副本 N-1 退化至 3 副本时的活跃连接需求留足余量，避免单副本连接池逼近饱和拖高尾延迟
   - Dependencies: None
   - Risk: Low

4. **S4** (File: backend/internal/infrastructure/persistence/postgres/db.go)
   - Action: 更新 NewPool：maxConns 缺省回落调整为 25，设置 cfg.MinConns = min(int32(4), maxConns) 兼容 CLI 传入 maxConns=1，并配置 cfg.MaxConnLifetimeJitter = 5 * time.Minute
   - Why: 预热常驻连接降低放号突发建连抖动、防止多副本同频重连风暴，同时保障 CLI 单连接不触发 pgxpool MinConns 校验失败
   - Dependencies: S3
   - Risk: Low

5. **S5** (File: docker-compose.yml)
   - Action: 在 postgres 服务挂载 ./backend/migrations/000004_add_invite_codes_and_user_access.up.sql 至 /docker-entrypoint-initdb.d/，并附加启动超时护栏参数 -c statement_timeout=5s -c lock_timeout=2s -c idle_in_transaction_session_timeout=10s；将 pgbouncer 服务的 DEFAULT_POOL_SIZE 从 25 调整为 40（保持 MAX_CLIENT_CONN=1000）
   - Why: 防止新环境冷启动缺少 000004 表结构，并使本地与容器默认连接池和超时防线与 1,000 并发生产基线一致
   - Dependencies: S1
   - Risk: Low

6. **S6** (File: backend/internal/domain/auth/errors.go)
   - Action: 在 domain/auth 包仅新增 4 个邀请码哨兵错误：ErrInviteCodeInvalid、ErrInviteCodeUnavailable、ErrInviteCodeNotFound 与 ErrInviteCodeConflict（不新增死错误 ErrInviteRequired，也不拆出仅映射到同一 HTTP 码的三类不可用细分错误）
   - Why: 精简领域错误契约并与条件更新失败分流和防枚举响应码精确对齐
   - Dependencies: None
   - Risk: Low

7. **S7** (File: backend/internal/domain/auth/entity.go)
   - Action: 定义字符串常量 AccessStatusWaitlisted = "waitlisted" 与 AccessStatusActive = "active"；在 User 结构体仅新增 activatedAt *time.Time 单一事实源字段（不引入冗余 AccessStatus 值对象与双字段校验），提供 ActivatedAt()、IsActive()、AccessStatus() 与 Activate(at time.Time) 方法；NewUser 默认 activatedAt 为 nil；RehydrateUser 新增 activatedAt *time.Time 参数并规范化为 UTC 拷贝
   - Why: 以单一可空时间戳根除领域半状态，对齐既有 Session.revokedAt 惯例，同时为应用层提供派生的 access_status 枚举值
   - Dependencies: S6
   - Risk: Medium

8. **S8** (File: backend/internal/domain/auth/invite.go)
   - Action: 定义 InviteCodeStatus 枚举（active、exhausted、expired、revoked）、InviteCode 聚合根（不含 updatedAt）、InviteCodeListFilter（含 Status 与 Limit）与 InviteCodeSummary 读模型（含 RecentRedeemers []string）；实现 NormalizeInviteCode（去首尾空白转大写并校验 4 至 32 位 [A-Z0-9-]）、GenerateRandomInviteCode（crypto/rand 加 31 字符去歧义字符集生成 SPOT-XXXX-XXXX）、NewInviteCode、RehydrateInviteCode、ValidateRedeemableAt(now)（不可用返回 ErrInviteCodeUnavailable）与 StatusAt(now)
   - Why: 将邀请码格式规范、高熵生成与状态判定收敛在纯标准库领域层，兼顾防枚举核销错误收敛与 CLI 细分状态展示
   - Dependencies: S6
   - Risk: Low

9. **S9** (File: backend/internal/domain/auth/repository.go)
   - Action: 保持在线 AuthRepository 既有的 6 个方法签名不变（保留 UpsertUserByOAuthIdentityWithDefaultTrip），仅新增 RedeemInviteCode(ctx context.Context, userID uuid.UUID, normalizedCode string) error；新增独立的离线接口 InviteAdminRepository，声明 CreateInviteCodes(ctx, codes)、ListInviteCodes(ctx, filter) 与 RevokeInviteCode(ctx, normalizedCode)
   - Why: 遵守接口隔离原则，使在线服务与既有单测替身无需感知运营 CLI 方法，且不破坏既有默认行程建档契约
   - Dependencies: S7, S8
   - Risk: Medium

### Phase 2: PostgreSQL 高并发核销仓储与应用服务

1. **S10** (File: backend/internal/infrastructure/persistence/postgres/auth_repository.go)
   - Action: 更新 AuthRepository：保留 UpsertUserByOAuthIdentityWithDefaultTrip 中既有默认 1 天行程幂等写入逻辑，在 UpsertUserByOAuthIdentityWithDefaultTrip、FindUserByID 与 FindActiveSessionByTokenHash 的 SELECT/RETURNING 中增加扫描 u.activated_at 并传入 domain.RehydrateUser；新插入 users 时不写 activated_at（默认 NULL 进入排队），已有用户命中身份或邮箱冲突时保持原 activated_at 不被覆盖
   - Why: 守住全库每名用户必有默认行程不变式并避免破坏既有仓储与接口测试，同时在会话鉴权既有 JOIN 查询中零额外往返载入激活态
   - Dependencies: S1, S9
   - Risk: Medium

2. **S11** (File: backend/internal/infrastructure/persistence/postgres/invite_repository.go)
   - Action: 在 AuthRepository 上实现 RedeemInviteCode：先执行无锁只读快查 SELECT (revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) AND used_count < max_uses) FROM invite_codes WHERE code=$1，pgx.ErrNoRows 返回 ErrInviteCodeNotFound、不可用返回 ErrInviteCodeUnavailable；通过后 BEGIN 并执行 SET LOCAL lock_timeout = '2s'，先 SELECT activated_at FROM users WHERE id=$1 FOR NO KEY UPDATE（已非空则直接提交幂等返回 nil），再以单条可写 CTE（UPDATE invite_codes SET used_count = used_count + 1 WHERE code=$1 AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) AND used_count < max_uses RETURNING id，串联 INSERT INTO invite_redemptions (user_id, invite_code_id, redeemed_at) 与 UPDATE users SET activated_at = redeemed_at, updated_at = redeemed_at）用数据库 NOW() 原子完成核销，未命中返回 ErrInviteCodeUnavailable；同文件实现 InviteAdminRepository：CreateInviteCodes 使用单条 unnest 批量 INSERT（23505 映射 ErrInviteCodeConflict），ListInviteCodes 在 SQL 层按 DB NOW() 过滤状态并按 ic.id DESC 截断 LIMIT（默认 50 上限 200）且通过有界 LEFT JOIN LATERAL (... ORDER BY ir.redeemed_at DESC LIMIT 3) 读取最近核销邮箱，RevokeInviteCode 执行 UPDATE invite_codes SET revoked_at = COALESCE(revoked_at, NOW()) WHERE code=$1 RETURNING ...
   - Why: 以写前无锁快查、短锁单条可写 CTE 与数据库单点时钟支撑千人抢热点复用码且兼容 PgBouncer 事务池，并以 unnest 与有界 LATERAL 支撑千级批建与低开销核销追踪
   - Dependencies: S1, S9, S10
   - Risk: High

3. **S12** (File: backend/internal/application/auth/service.go)
   - Action: 扩展 UserDTO 仅新增 AccessStatus string (`json:"access_status"`，不添加 ActivatedAt 字段) 并在 toUserDTO 经 u.AccessStatus() 填充；修复 AuthenticateSession 仅对空令牌、ErrUnauthorized、ErrSessionExpired 与 ErrSessionRevoked 返回 domain.ErrUnauthorized，数据库与 PgBouncer 故障原样上抛；新增 RedeemInviteResult{AccessStatus string `json:"access_status"`} 与 RedeemInviteCode(ctx, user *domain.User, rawCode string)：若 user.IsActive() 为真立即零锁短路返回 active，否则经 NormalizeInviteCode 校验并调用 repo.RedeemInviteCode（将 ErrInviteCodeNotFound 归一为 ErrInviteCodeInvalid 防枚举）
   - Why: 最小化对外 DTO 暴露、阻断连接池瞬断诱发全站误踢重登雪崩，并为已激活用户重调核销提供零锁幂等短路
   - Dependencies: S9, S10, S11
   - Risk: Medium

4. **S13** (File: backend/internal/application/auth/invite_admin_service.go)
   - Action: 新建轻量 InviteAdminService（仅依赖 domain.InviteAdminRepository，不依赖 OAuthProviderClient），实现 CreateInviteCodes（校验 --count 范围 1 至 1000、自定义码与 count 大于 1 互斥、随机码批量 unnest 写入遇 ErrInviteCodeConflict 时最多补齐重试 5 次以产出精确数量）、ListInviteCodes（默认 limit 50、上限 200）与 RevokeInviteCode
   - Why: 解耦离线运维与在线认证装配，消除 CLI 传 nil OAuth 客户端隐患并保证批量随机码生成数量精确
   - Dependencies: S9, S11
   - Risk: Low

### Phase 3: HTTP 接口、准入中间件与路由拦截

1. **S14** (File: backend/internal/interfaces/http/response.go)
   - Action: 新增整型错误码常量 CodeInviteRequired = 20005（HTTP 403）、CodeInviteCodeInvalid = 20006（HTTP 400）与 CodeInviteCodeUnavailable = 20007（HTTP 400）及对应 errorSpecs 英文提示；在 writeDomainError 补充 ErrInviteCodeInvalid 映射 20006、ErrInviteCodeUnavailable 映射 20007，并核验 ErrUnauthorized、ErrSessionExpired、ErrSessionRevoked 映射 20001（HTTP 401）而未处理基础设施错误落入 CodeInternalError（HTTP 500 / 10500）
   - Why: 维持全站标准 JSON 响应信封与错误码映射收口，使前端准确区分 401 未登录、403 排队拦截、400 核销失败与 500 服务异常
   - Dependencies: S6
   - Risk: Low

2. **S15** (File: backend/internal/interfaces/http/auth_handler.go)
   - Action: 更新 RequireSession 将 AuthenticateSession 返回的错误改由 writeDomainError(w, err) 输出，使 DB/PgBouncer 故障返回 500/10500 而非误返 401；新增 RequireActiveUser(next http.Handler) 中间件校验 CurrentUserFromContext(r.Context()).IsActive()，未激活返回 writeBusinessError(w, CodeInviteRequired, "")；Me 经 toUserDTO 响应 GET /api/v1/auth/me（仅含 access_status，无 activated_at）；Logout 保持对排队用户放行响应 POST /api/v1/auth/logout；新增 RedeemInvite 处理器以 http.MaxBytesReader 限制 4096 字节解析 redeemInviteRequest 并调用 svc.RedeemInviteCode，响应 POST /api/v1/auth/invite/redeem 返回 HTTP 200 与 {"access_status": "active"}
   - Why: 落地登录态与激活态两层准入边界、修复故障降级误踢缺陷，并精简对外接口响应体对齐产品原型
   - Dependencies: S12, S14
   - Risk: Medium

3. **S16** (File: backend/internal/interfaces/http/router.go)
   - Action: 在 NewRouter 中新增 inviteLimiter := WithUserRateLimit(10) 并注册 POST /api/v1/auth/invite/redeem（依次挂接 RequireSession 与 inviteLimiter）；保持 GET /api/v1/auth/me 与 POST /api/v1/auth/logout 仅挂接 RequireSession；将业务路由辅助函数 requireAuth 升级为串联 RequireSession 与 RequireActiveUser，覆盖 GET /api/v1/trip、GET /api/v1/media/{mediaId}（未激活态返回 JSON 403/20005 而非 302）及全部 13 个 Trip、Media、Place 与 FX 端点
   - Why: 从路由装配根彻底切断排队用户绕过前端直调全部 13 个业务接口的路径，同时维持安全分层的认证后按用户限流
   - Dependencies: S15
   - Risk: High

### Phase 4: 邀请码管理 CLI、构建配置与全层回归测试

1. **S17** (File: backend/cmd/invite/main.go)
   - Action: 创建独立命令行工具入口 main 与子命令 runCreate、runList、runRevoke：通过 config.Load().DatabaseURL 获取连接串并忽略 PG_POOL_MAX_CONNS，固定以 postgres.NewPool(ctx, cfg.DatabaseURL, 1) 与 10 秒上下文超时装配 InviteAdminService；支持 create（--count 1 至 1000、--max-uses、--expires-in 解析 72h 与 30d、--code、--note、--json）、list（--status all|active|exhausted|expired|revoked、--limit 默认 50 上限 200、--json，展示核销计数与最近核销邮箱摘要）与 revoke（--code、--json）及 text/tabwriter 对齐输出
   - Why: 让运营与开发在受控终端高效执行千人级批建、核销追踪与即时吊销，且单次 CLI 仅占 1 条连接不干扰线上业务
   - Dependencies: S4, S11, S13
   - Risk: Low

2. **S18** (File: backend/cmd/invite/main_test.go)
   - Action: 基于内存 InviteAdminRepository 编写 parseExpiresIn、runCreate、runList 与 runRevoke 单元测试：覆盖 30d 天数解析、--count 1000 与 --limit 200 边界、自定义码与 count 大于 1 互斥拦截、非法参数非零退出码以及表格与 JSON 输出（含最近核销邮箱摘要）
   - Why: 隔离数据库验证 CLI 参数边界、退出码与双格式输出，防止运营脚本回归
   - Dependencies: S17
   - Risk: Low

3. **S19** (File: Makefile)
   - Action: 更新 db-migrate 按序执行 000004_add_invite_codes_and_user_access.up.sql，新增 build-invite 目标编译 backend/bin/spotway-invite 并加入 build 汇总目标
   - Why: 使本地迁移与构建流水线覆盖新增迁移脚本与邀请码 CLI 二进制产物
   - Dependencies: S1, S17
   - Risk: Low

4. **S20** (File: backend/internal/domain/auth/entity_test.go)
   - Action: 适配 RehydrateUser 新增的 activatedAt 参数，并补充 User.IsActive()、AccessStatus()、Activate() 以及 invite.go 中 NormalizeInviteCode、GenerateRandomInviteCode、ValidateRedeemableAt 与 StatusAt 的领域单元测试
   - Why: 覆盖单一事实源状态派生与邀请码纯领域逻辑边界
   - Dependencies: S7, S8
   - Risk: Low

5. **S21** (File: backend/internal/application/auth/service_test.go)
   - Action: 为内存 AuthRepository 补齐 RedeemInviteCode 桩方法，新增测试覆盖 AuthenticateSession 透传基础设施错误而不误转 ErrUnauthorized、RedeemInviteCode 已激活零锁短路与 NotFound 归一 ErrInviteCodeInvalid，以及 InviteAdminService 批量冲突补齐重试与上限校验
   - Why: 在应用服务层独立验证故障边界、零锁短路与 CLI 批写补齐逻辑
   - Dependencies: S12, S13
   - Risk: Low

6. **S22** (File: backend/internal/infrastructure/persistence/postgres/migration_test.go)
   - Action: 新增 TestMigration000004_RoundTripAndConstraints：在隔离事务 schema 中先插入存量用户再执行 000004 升级验证回填 activated_at 非空；接着插入新排队用户（activated_at 为 NULL）后二次重跑 000004.up.sql 验证幂等守卫不会误激活该排队用户；核验 invite_codes 的 fillfactor=70、CHECK 约束、invite_redemptions 主键 user_id 与 ON DELETE RESTRICT 以及 .down.sql 完整回滚
   - Why: 在真实 PostgreSQL 16 实例验证低锁 DDL、存量回填、重跑幂等保护与回滚完整性
   - Dependencies: S1, S2
   - Risk: Medium

7. **S23** (File: backend/internal/infrastructure/persistence/postgres/invite_repository_test.go)
   - Action: 编写真实 PostgreSQL 16 集成测试：5 并发 goroutine 使用 5 名 waitlisted 用户争抢 1 个 max_uses=1 邀请码断言严格 1 成功 4 失败且无死锁；同一 waitlisted 用户并发双发断言幂等成功且仅扣减 1 次配额；已激活用户重调零扣减配额；验证 unnest 批量建码、ListInviteCodes SQL 状态筛选加 LATERAL LIMIT 3 核销邮箱摘要及 RevokeInviteCode 不影响已激活老用户
   - Why: 在真实数据库事务与并发竞争下验证短锁可写 CTE、防超发约束与运营查询行为
   - Dependencies: S1, S10, S11
   - Risk: Medium

8. **S24** (File: backend/internal/interfaces/http/auth_handler_test.go)
   - Action: 在内存 AuthRepository 仅新增 RedeemInviteCode 方法，补充测试覆盖 GET /api/v1/auth/me 仅输出 access_status 不含 activated_at、RequireSession 在 DB 异常时返回 500/10500 而会话无效返回 401/20001、POST /api/v1/auth/logout 放行排队用户、RequireActiveUser 拦截 GET /api/v1/media/{mediaId} 等业务路由返回 JSON 403/20005、POST /api/v1/auth/invite/redeem 返回 {"access_status":"active"} 以及 20006、20007 与 10002 限流响应
   - Why: 在 HTTP 层全面验证精简契约、故障边界分流与多路由准入拦截行为
   - Dependencies: S14, S15, S16
   - Risk: Low

9. **S25** (File: backend/internal/interfaces/http/e2e_test.go)
   - Action: 适配内存仓储并新增 TestWaitlistRedeemAndTripAccessE2E：串联 GitHub OAuth 建档进入 waitlisted（同时已含默认 Day 1 行程）、GET /api/v1/auth/me 校验无 activated_at、全部工作区路由含 GET /api/v1/media/{mediaId} 拦截返回 JSON 403/20005、POST /api/v1/auth/logout 放行、POST /api/v1/auth/invite/redeem 核销返回 {"access_status":"active"} 以及同会话直调 GET /api/v1/trip 获取默认 Day 1 行程
   - Why: 串联全链路路由与中间件组合，验证激活前后状态流转与既有工作区接口的直通行为
   - Dependencies: S16, S24
   - Risk: Medium

## Testing Strategy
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

## Risks & Mitigations
- **Risk:** 放号高峰期大量排队用户同时争抢同一个热点多次复用码（100 至 300 QPS），若持锁临界区包含多余查询或使用重锁会堵塞 PgBouncer 事务池槽位并引发超发或死锁。
  - Severity: High
  - Mitigation: RedeemInviteCode 先在应用层对已激活用户做零锁短路，再在开写事务前用单条无锁只读查询拦截不存在、已吊销、已过期或已用满请求；写事务内设置 SET LOCAL lock_timeout = '2s'，固定先以 FOR NO KEY UPDATE 锁定 users（不阻塞 user_sessions 外键 FOR KEY SHARE），再在单条可写 CTE 内以数据库 NOW() 原子递增 invite_codes.used_count、写 invite_redemptions 与回填 users.activated_at；表配置 WITH (fillfactor = 70) 保障 used_count 持续走 HOT 更新，并由 CHECK (used_count <= max_uses) 与 invite_redemptions 主键 user_id 双层兜底。
- **Risk:** PostgreSQL 16 或 PgBouncer 出现短暂网络抖动、连接池耗尽或锁等待超时，若 AuthenticateSession 与 RequireSession 继续将全部错误吞为 401，会在 1,000 并发在线场景误踢全体用户下线并诱发千人重登雪崩。
  - Severity: High
  - Mitigation: 修复 AuthenticateSession 仅将 ErrUnauthorized、ErrSessionExpired 与 ErrSessionRevoked 归一为 ErrUnauthorized，数据库与 PgBouncer 基础设施错误原样上抛；RequireSession 改走 writeDomainError 返回 HTTP 500 与 code=10500，前端渲染 AuthErrorView 供用户原地重试而不清除会话；同时按 1,000 并发 N-1 容错将单副本 PG_POOL_MAX_CONNS 调至 25、MinConns 设为 4、加 5 分钟连接生命周期抖动，PgBouncer DEFAULT_POOL_SIZE 建议 40 至 50，并在 PostgreSQL 16 配置 statement_timeout=5s、lock_timeout=2s 与 idle_in_transaction_session_timeout=10s 快速失败护栏；CLI 固定 maxConns=1 与 10 秒上下文超时，绝不挤占在线连接池。
- **Risk:** 上线 000004 迁移时若长时间持有 users 表 ACCESS EXCLUSIVE 锁会阻塞 1,000 并发在线鉴权查询，或因 Makefile 裸跑 psql 迁移无版本追踪表而在重跑时误将新注册排队用户全部回填激活。
  - Severity: High
  - Mitigation: 000004_add_invite_codes_and_user_access.up.sql 不加显式全局事务包装，顶部设 SET lock_timeout = '3s'，先单独执行纯元数据毫秒级 ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ 立即释放表级重锁；紧接着在独立 DO 块中以 to_regclass(format('%I.invite_codes', current_schema())) IS NULL 作为一次性守卫执行行级锁回填 UPDATE，随后创建 invite_codes 与 invite_redemptions，并在 migration_test.go 中覆盖首次回填与二次重跑不误激活新排队用户的双阶段验证。
- **Risk:** 恶意已登录排队账号高频枚举邀请码，消耗应用与数据库读能力或猜中弱口令。
  - Severity: High
  - Mitigation: POST /api/v1/auth/invite/redeem 在 RequireSession 之后挂接 WithUserRateLimit(10)（每副本每用户每分钟上限 10 次，超限返回 HTTP 429 与 code=10002）；无锁快检阻断输错码开启写事务与行锁；默认随机码由 crypto/rand 从 31 字符去歧义字符集生成 8 位随机段（SPOT-XXXX-XXXX，密钥空间约 8.5e11），接口将码不存在与格式错误均收敛为 code=20006 减少枚举信号；多副本部署时由边缘反向代理层同步配置限流；CLI 自定义码强制至少 4 字符并由运维避免弱口令。
- **Risk:** GitHub OAuth 上游接口超时（超过 5 秒）、返回 5xx 或用户账号未配置已验证邮箱，导致登录回调失败。
  - Severity: Medium
  - Mitigation: 本期复用既有 GitHubClient（5 秒 HTTP 超时与结构化错误透传），GitHubCallback 将上游故障与无已验证邮箱分别重定向至前端 /?error=oauth_upstream_failed 与 /?error=oauth_verified_email_required，前端经 BeAlert 提示原因并允许重新发起登录，不写入半残 users 记录。
- **Risk:** 客户端因网络超时在核销成功后重放 POST /api/v1/auth/invite/redeem，或同一排队用户双开页面同时提交两枚邀请码，若幂等处理不完整会导致重复扣减配额或返回主键冲突 500。
  - Severity: Medium
  - Mitigation: 已激活用户重调优先被上下文 user.IsActive() 零锁短路直接返回 200；同一排队用户并发双发时，两笔写事务在 users 行 FOR NO KEY UPDATE 处严格串行，后进入者唤醒后重读 activated_at 非空直接退出返回 200，零触碰 invite_codes 且零扣减配额。
- **Risk:** 运维执行 invite revoke 吊销外泄的多次复用码，或大额活动码包含数百名核销用户时执行 invite list 拖慢查询。
  - Severity: Low
  - Mitigation: invite revoke 仅更新 invite_codes.revoked_at = COALESCE(revoked_at, NOW())，绝不修改 users.activated_at 或删除 invite_redemptions，已激活老用户不受影响；invite list 强制限制 --limit 默认 50 上限 200，在 SQL 层先按状态筛选并按 UUIDv7 主键 ic.id DESC 截断，再通过有界 LEFT JOIN LATERAL (... ORDER BY ir.redeemed_at DESC LIMIT 3) 命中 idx_invite_redemptions_code_redeemed 索引，每行仅做 O(1) 索引点查。

## Success Criteria
- [ ] `cd backend && go test -race ./... && go build ./cmd/server && go build ./cmd/invite` 全部通过且零编译告警
- [ ] PostgreSQL 16 执行 `000004_add_invite_codes_and_user_access.up.sql` 首次升级、二次幂等重跑与 `.down.sql` 回滚全部通过，存量用户回填为 `active` 且重跑不误激活新排队用户
- [ ] 并发 5 用户争抢 `max_uses=1` 邀请码与同用户并发双发集成测试严格通过（零超发、零重复扣减、零死锁）
- [ ] `waitlisted` 用户访问全部 13 个工作区业务路由（含 `GET /api/v1/media/{mediaId}`）均返回 JSON HTTP `403` 与 `code=20005`；访问 `GET /api/v1/auth/me`（不含 `activated_at`）、`POST /api/v1/auth/logout` 与 `POST /api/v1/auth/invite/redeem`（返回 `{"access_status":"active"}`）正常响应；DB/PgBouncer 故障在 `RequireSession` 返回 `500/10500` 而非 `401`
- [ ] `POST /api/v1/auth/invite/redeem` 通过每用户 10 次/分钟限流测试（返回 `429/10002`）与已激活用户零锁短路幂等测试（零 DB 写与零扣减配额）
- [ ] 连接池默认校准（`PG_POOL_MAX_CONNS=25`、`MinConns=min(4, maxConns)`、`MaxConnLifetimeJitter=5m`）、`docker-compose.yml`（挂载 `000004`、PgBouncer `DEFAULT_POOL_SIZE=40` 与 DB 超时参数）及 `backend/cmd/invite`（固定 `maxConns=1`、`--count 1000`、`list` 有界核销邮箱摘要）全部通过测试验证

## External Dependencies
- PostgreSQL 16: 主业务关系数据库，存储 `users.activated_at` 准入状态、`invite_codes` 邀请码配置与 `invite_redemptions` 核销审计记录，并施加角色级超时护栏。
- PgBouncer: 部署于多副本 Go 服务与 PostgreSQL 16 之间的事务级连接池（transaction pooling，`DEFAULT_POOL_SIZE` 生产建议 40 至 50、`MAX_CLIENT_CONN = 1000`），承载高并发会话鉴权、核销与业务读写连接复用。
- GitHub OAuth: 现有第三方身份认证提供方，负责授权回调并提供已验证主邮箱以识别或新建 `users` 记录（本期不修改其外部接口协议）。

## Estimated Complexity
Medium
- Backend: 8-12h
- Testing: 4-6h
- Total: 12-18h

---
This plan was generated from source.md on 2026-12-09.
The source has been reviewed by the human team. Proceed with implementation.