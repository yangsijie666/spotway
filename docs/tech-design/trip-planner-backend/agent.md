<!-- AUTO-GENERATED FROM source.md, DO NOT EDIT -->

# Implementation Plan: SpotWay 旅行规划后端

## Overview
用 `Trip` 与 `TripItem` 领域模型替换现有 `Guide` 脚手架，为 SpotWay 标点旅行一期构建面向 500 名以上并发读写用户、支持多副本水平扩展的后端服务。范围涵盖 GitHub OAuth 2.0（Open Authorization 2.0）无状态防重放登录与 PostgreSQL 会话管理、旅行与五类清单项管理、S3 兼容对象存储流式图片上传与离线预签名直出、商用海外与高德地点搜索代理、坐标离线时区派生以及参考汇率单点同步。所有带响应体的 HTTP 接口严格遵循 `{"code": int, "msg": string, "data": ...}` 契约。

## Requirements
- R1: 用户可通过 GitHub OAuth 2.0 登录系统；账号表 `users` 以规范化小写已验证邮箱 `email` 作为全局唯一标识，并通过独立绑定表 `user_identities` 关联 GitHub 及未来扩展的第三方登录方式；后端使用 HMAC-SHA256（Hash-based Message Authentication Code with SHA-256，基于 SHA-256 的哈希消息认证码）签名短效 `HttpOnly` Cookie 校验防跨站伪造参数 `state`，在 PostgreSQL 中持久化会话并签发 `HttpOnly` Cookie，支持查询当前账号信息与主动退出登录。
- R2: 每名用户在一期拥有唯一的 `Trip` 聚合容器，包含旅行名称、可选正数预算金额与预算币种、可选出发日期以及 1 至 30 天的 `Day` 列表；缩减天数或删除日程日时，非住宿项自动退回待安排状态，跨日住宿项在同一事务内按入离区间收窄并重算逐晚房费。
- R3: `TripItem` 承载购物项、美食项、景点项、住宿项、交通项五类条目，采用薄公共底座加三种时空原型（点位停留型、跨日驻留型、点对点位移型）执行类目专属不变式；条目的 `category` 在创建后不可修改，客户端尝试跨类目变更时返回业务错误码 `30003`。
- R4: 排期采用软校验策略，允许尚未选定主地点、酒店位置或出发地的清单项直接加入日程日或参与批量排期；批量排期接口同时支持传入空目标日程日以原子清空当日全部行程。
- R5: `TripItem` 区分预计花费与人均参考价；美食项与景点项可选填人均参考价（多币种，不计入旅行或日程日预计花费汇总），住宿项支持按总价或按每日逐晚配置房费，退房日不计入当日花费。
- R6: 购物项、美食项与景点项支持多段固定营业或开放时间及每周休息日；购物项与美食项支持在条目内嵌 `backup_locations` 维护多处含独立营业时间、休息日与评分（仅美食项）的备用地点，主备地点整包互换经 `PATCH /api/v1/trip/items/{itemId}` 原子完成。
- R7: 清单项支持块级富文本正文 `content_blocks` 与封面图管理；图片通过 `ObjectStore` 接口零整包缓冲流式上传至 S3 兼容对象存储并校验 MIME（Multipurpose Internet Mail Extensions，多用途互联网邮件扩展）魔数，首屏 `GET /api/v1/trip` 批量本地签发 `media_urls`，兜底读取接口鉴权后返回 `302 Found` 跳转短时预签名地址。
- R8: 后端代理地点关键词搜索与经纬度逆地理编码，支持高德地图与中国大陆以外商用引擎（Google Places API New）按区域切换并落跨副本共享地理缓存，将 GCJ-02（中国国家测绘局火星坐标系）坐标转换为 WGS-84（World Geodetic System 1984）后按坐标离线派生 IANA（Internet Assigned Numbers Authority，互联网号码分配机构）时区。
- R9: 后端单点定时从 Frankfurter API 拉取 7 种支持币种（JPY、CNY、USD、EUR、HKD、THB、KRW）相对 CNY 的参考汇率并覆盖 7 行最新快照表，服务进程内短缓存并在数据库为空或同步失败时返回内置静态兜底汇率。
- R10: 写操作采用数据库自然幂等与乐观锁并发控制：`POST /api/v1/trip/items` 支持客户端可选传入 UUIDv7（Universally Unique Identifier Version 7，第七版通用唯一识别码）主键实现 `ON CONFLICT` 幂等重建，`POST /api/v1/media` 按 `(trip_id, sha256_hex)` 唯一约束自然去重，`PATCH /api/v1/trip` 与 `PATCH /api/v1/trip/items/{itemId}` 通过整型 `version` 防止并发覆盖。
- R11: 后端向前端提供且返回响应体的全部 HTTP 接口严格采用 `{"code": int, "msg": string, "data": ...}` 封装格式；`code` 为 `0` 表示业务请求成功且 `msg` 为空字符串，`code` 为非 `0` 整型错误码时 `msg` 返回人类可读的英文错误提示且 `data` 为 `null`，`data` 按接口语义返回对象、数组或具体数据结构。

## Architecture Changes
- delete legacy scaffold: 移除 `internal/domain/guide`、`internal/application/guide`、`internal/infrastructure/persistence/postgres/guide_repository.go` 与 `internal/interfaces/http/guide_handler.go`
- new migration: `backend/migrations/000002_init_trip_planner.up.sql` 与 `.down.sql`，删除 `guide_spots`、`guides`，新建 `users`、`user_identities`、`user_sessions`、`trips`、`trip_days`、`trip_items`、`media_assets`、`fx_rates` 共 8 张持久化业务表与 1 张 `UNLOGGED` 地理缓存表 `place_cache`
- new context `auth`: 新增 `internal/domain/auth`、`internal/application/auth`、`internal/infrastructure/oauth/github_client.go` 与 PostgreSQL 仓储，以规范化已验证邮箱作为 `users` 唯一标识并拆出 `user_identities` 支撑多登录方式扩展，采用 HMAC-SHA256 签名短期 Cookie 替代 `oauth_states` 表，并在新用户建档事务内初始化默认 3 天空行程
- new context `trip`: 新增 `internal/domain/trip`、`internal/application/trip` 与 PostgreSQL 仓储，将备用地点内嵌至 `trip_items.backup_locations`，移除 `SwitchCategory` 与 `SplitAmountEvenly`，实现局部字段三态更新、事务内跨日住宿收窄、客户端 UUIDv7 自然幂等与批量排期清空当天
- new context `media`: 新增 `internal/domain/media`、`internal/application/media`、`internal/infrastructure/storage/s3_store.go`，实现 S3 兼容对象存储流式上传、内容哈希自然去重、本地离线 SigV4（Signature Version 4，第四版签名算法）预签名签发与 `pending`/`attached` 媒体挂载状态追踪
- new context `place`: 新增 `internal/application/place`、`internal/infrastructure/place`（高德适配器、Google Places API New 适配器、本地开发无 Key 时 Nominatim 兜底、WGS-84 与 GCJ-02 纠偏及 `tzf` 离线时区派生）与 `place_cache` 共享缓存仓储
- new context `fx`: 新增 `internal/application/fx`、`internal/infrastructure/fx/frankfurter_client.go`、7 行最新快照仓储、进程内 1 小时缓存与兼容 PgBouncer 事务池的单点互斥同步
- modified ingress: 重构 `internal/interfaces/http/router.go`、`response.go` 与 `cmd/server/main.go`，按 `{"code": int, "msg": string, "data": ...}` 封装全部 JSON 响应体并建立整型业务错误码表，补齐 `http.Server` 超时配置、可配置连接池与单点分批后台清理任务

## Implementation Steps

### Phase 1: 数据迁移、配置与旧脚手架替换

1. **S1** (File: backend/migrations/000002_init_trip_planner.up.sql)
   - Action: 编写建表迁移：DROP TABLE IF EXISTS guide_spots, guides；新建持久化表 users（UNIQUE(email) 且 CHECK email 小写非空，不含提供商专属列）、user_identities（UNIQUE(provider, provider_user_id) 关联 users）、user_sessions、trips（UNIQUE(owner_user_id) 且 CHECK budget_amount > 0）、trip_days（表级 CONSTRAINT uq_trip_days_trip_day_number UNIQUE(trip_id, day_number) DEFERRABLE INITIALLY DEFERRED）、trip_items（含 backup_locations jsonb 与类目 CHECK、day_id/checkout_day_id ON DELETE RESTRICT 与非孤立 checkout CHECK，去掉 note_summary/cover_hidden/check_in_record）、media_assets（含 UNIQUE(trip_id, sha256_hex) 与 status='pending' 部分索引）、fx_rates（quote_currency 主键 7 行快照），以及 UNLOGGED 表 place_cache
   - Why: 以已验证邮箱作为用户主唯一标识并解耦第三方身份绑定以便未来扩展登录方式，同时在数据库层镜像核心聚合不变式并支撑 500 并发多副本运行
   - Dependencies: None
   - Risk: Medium

2. **S2** (File: backend/migrations/000002_init_trip_planner.down.sql)
   - Action: 编写配对回滚迁移：按外键依赖逆序 DROP TABLE IF EXISTS place_cache, fx_rates, media_assets, trip_items, trip_days, trips, user_sessions, user_identities, users
   - Why: 遵循 backend/AGENTS.md 成对迁移约定，支持本地开发与 CI 环境安全回滚
   - Dependencies: S1
   - Risk: Low

3. **S3** (File: backend/internal/infrastructure/config/config.go)
   - Action: 扩展 Config 结构体与 Load()，读取 PG_POOL_MAX_CONNS（默认 10）、APP_BASE_URL、FRONTEND_BASE_URL、GITHUB_CLIENT_ID、GITHUB_CLIENT_SECRET、OAUTH_STATE_SECRET、COOKIE_SECURE、S3_ENDPOINT、S3_PUBLIC_ENDPOINT、S3_USE_PATH_STYLE（默认 false）、S3_REGION、S3_BUCKET、S3_ACCESS_KEY_ID、S3_SECRET_ACCESS_KEY、AMAP_API_KEY、GOOGLE_PLACES_API_KEY、GOOGLE_PLACES_BASE_URL 与 GOOGLE_GEOCODE_BASE_URL
   - Why: 将连接池上限、OAuth 签名密钥、国内云与海外 S3 兼容存储寻址配置及地图反代根地址收口到环境变量，支持无状态多副本与本地 MinIO 切换
   - Dependencies: None
   - Risk: Low

4. **S4** (File: backend/go.mod)
   - Action: 引入 github.com/ringsaturn/tzf、github.com/aws/aws-sdk-go-v2/service/s3（含 config 与 credentials）与 golang.org/x/sync/singleflight，并清理删除 internal/domain/guide、internal/application/guide、internal/infrastructure/persistence/postgres/guide_repository.go、internal/interfaces/http/guide_handler.go 后的无用依赖
   - Why: 提供离线时区派生、S3 兼容流式上传与离线 SigV4 签名及缓存回源合并能力，同时移除旧脚手架依赖
   - Dependencies: None
   - Risk: Low

### Phase 2: GitHub OAuth 2.0 认证与会话中间件

1. **S5** (File: backend/internal/domain/auth/entity.go)
   - Action: 定义 User（含规范化小写非空 Email 值对象）、UserIdentity（Provider、ProviderUserID、ProviderLogin、ProviderEmail）、Session 实体与 RehydrateUser/NewSession 工厂函数，并在 errors.go 声明 ErrInvalidOAuthState、ErrVerifiedEmailRequired、ErrSessionExpired、ErrSessionRevoked、ErrUnauthorized 与 ErrForbidden
   - Why: 隔离认证领域不变式（邮箱唯一且小写规范化、多登录提供商绑定解耦、会话 30 天过期、空头像合法），使领域层不依赖数据库与 HTTP 包
   - Dependencies: S4
   - Risk: Low

2. **S6** (File: backend/internal/domain/auth/repository.go)
   - Action: 定义 AuthRepository 接口（UpsertUserByOAuthIdentityWithDefaultTrip、FindUserByID、CreateSession、FindActiveSessionByTokenHash、RevokeSessionByTokenHash、PurgeExpiredSessionsBatch）与 OAuthProviderClient 接口
   - Why: 通过提供商无关的仓储与 OAuth 抽象约束建档同事务初始化默认行程、邮箱归并绑定与分批过期清理边界，便于未来接入其他登录方式与单测
   - Dependencies: S5
   - Risk: Low

3. **S7** (File: backend/internal/infrastructure/oauth/github_client.go)
   - Action: 实现 GitHubClient：ExchangeCode 调用 POST https://github.com/login/oauth/access_token 换取 access_token，FetchUserProfile 调用 GET https://api.github.com/user 拉取 id、login、name、avatar_url，并调用 GET https://api.github.com/user/emails 筛选 primary 且 verified 为 true 的主邮箱（无 primary 则回退首个 verified 邮箱并规范化为小写）；配置 5 秒超时与最多 1 次重试
   - Why: 解决 GitHub 隐私邮箱在 /user 接口返回为空的问题，并仅采信已验证邮箱防止跨提供商账号劫持
   - Dependencies: S3, S6
   - Risk: Medium

4. **S8** (File: backend/internal/infrastructure/persistence/postgres/auth_repository.go)
   - Action: 基于 pgxpool.Pool 实现 AuthRepository：UpsertUserByOAuthIdentityWithDefaultTrip 在单事务内先查 user_identities (provider, provider_user_id)，未命中时按规范化小写 email 查询或插入 users（ON CONFLICT (email) DO UPDATE）并绑定 user_identities（ON CONFLICT (provider, provider_user_id) DO UPDATE），随后幂等插入默认 3 天 trips（ON CONFLICT (owner_user_id) DO NOTHING）与 trip_days；PurgeExpiredSessionsBatch 按 LIMIT 1000 删除已过期或已吊销会话
   - Why: 以邮箱作为用户唯一标识支持未来多登录方式平滑归并，同时优先命中身份绑定防止后续改绑 GitHub 邮箱分裂出重复账号，并维持 GET /api/v1/trip 纯只读
   - Dependencies: S1, S6
   - Risk: Medium

5. **S9** (File: backend/internal/application/auth/service.go)
   - Action: 实现 AuthService（StartGitHubLogin、CompleteGitHubCallback、AuthenticateSession、GetCurrentUser、Logout）：用 OAUTH_STATE_SECRET 对 {nonce, redirect_path, exp} 计算 HMAC-SHA256 签名并常量时间验签，校验提供商返回邮箱非空且已验证（否则返回 ErrVerifiedEmailRequired），校验 redirectPath 仅允许站内相对路径
   - Why: 彻底移除 oauth_states 表与未鉴权写库面，在多副本无状态下拦截 CSRF 与开放重定向漏洞
   - Dependencies: S6, S7, S8
   - Risk: Medium

6. **S10** (File: backend/internal/interfaces/http/auth_handler.go)
   - Action: 实现 AuthHandler 与 RequireSession 中间件：注册 GET /api/v1/auth/github/login、GET /api/v1/auth/github/callback、GET /api/v1/auth/me 与 POST /api/v1/auth/logout，读写 spotway_oauth_state（Max-Age=600、Path=/api/v1/auth/github/callback）与 spotway_session HttpOnly SameSite=Lax Cookie
   - Why: 将认证上下文通过 context.Context 注入业务处理器，使除登录与健康检查外全部接口强制鉴权
   - Dependencies: S9, S32
   - Risk: Medium

### Phase 3: 旅行与五类清单项核心领域

1. **S11** (File: backend/internal/domain/trip/value_object.go)
   - Action: 定义 CurrencyCode（7 币种校验）、Category（5 类目不可变枚举）、ConfirmedLocation（provider 枚举 amap/google）、BackupLocation（含独立营业时段、休息日与美食评分）、TimeSlot（最多 6 段）、EstimatedSpend（含 StaySpendMode total/nightly 与 nightly_amounts 总和校验，不含无消费方 SplitAmountEvenly）与 PerCapitaCost 值对象
   - Why: 将多币种精度、备选地点约束与人均参考价隔离规则收敛在纯领域值对象中，避免无效死代码
   - Dependencies: S4
   - Risk: Medium

2. **S12** (File: backend/internal/domain/trip/item.go)
   - Action: 定义 TripItem 实体、NewTripItem（支持可选客户端 UUIDv7 id）、ApplyPatch（三态显式局部字段更新并锁定 category 不可变，跨类目返回 ErrCategoryImmutable）与软校验排期及 TruncateStayForRemovedDays 区间收窄逻辑
   - Why: 强制执行薄公共底座加三种时空原型不变式，防止跨类目状态破坏与删日留下孤立住宿退房日
   - Dependencies: S11
   - Risk: High

3. **S13** (File: backend/internal/domain/trip/trip.go)
   - Action: 定义 Trip 与 TripDay 聚合根、NewDefaultTrip（3 天空行程）、ApplyPartialUpdate（支持局部更新名称、正数 budget_amount > 0、出发日期与 1 至 30 天 days_count 扩缩容）与 RemoveDay（至少保留 1 天并计算受影响日程日集合）
   - Why: 由聚合根集中管控行程天数扩缩容与预算正数约束，合并新增日程日入口并杜绝 0 天或超 30 天状态
   - Dependencies: S11
   - Risk: Medium

4. **S14** (File: backend/internal/domain/trip/repository.go)
   - Action: 定义 TripRepository（LoadTripAggregateReadOnly、UpdateTripWithDayChanges、UpdateDayTheme、DeleteDayAndAdjustItems、CreateItemIdempotent、PatchItemPartialWithOptimisticLock、DeleteItem、BatchScheduleItems）接口
   - Why: 明确定义纯只读聚合加载、三态局部列更新、自然幂等插入与删日收窄事务边界，隔离 pgx 细节
   - Dependencies: S12, S13
   - Risk: Low

5. **S15** (File: backend/internal/infrastructure/persistence/postgres/trip_repository.go)
   - Action: 基于 pgx/v5 实现 TripRepository：CreateItemIdempotent 执行 INSERT ... ON CONFLICT (id) DO NOTHING 并校验归属同 trip_id（跨行程返回 ErrItemIDConflict），同事务将引用媒体标为 attached；PatchItemPartialWithOptimisticLock 按显式更新字段掩码动态构建 SET 子句（未传 content_blocks 绝不重写 TOAST 列）并校验 WHERE id=$1 AND version=$2；DeleteDayAndAdjustItems 与缩天在单事务内先更新跨日住宿与退回条目再删 trip_days 并重排 day_number
   - Why: 以数据库自然主键幂等消除幂等表写放大，消除高频自动保存 TOAST 写放大，并依托 ON DELETE RESTRICT 与 DEFERRABLE 约束杜绝删日脏数据与瞬态 23505
   - Dependencies: S1, S14
   - Risk: High

6. **S16** (File: backend/internal/application/trip/service.go)
   - Action: 实现 TripService（GetTripAggregate、UpdateTrip、UpdateDayTheme、DeleteDay、CreateItem、PatchItem、DeleteItem、BatchScheduleItems）：GetTripAggregate 纯只读并批量调用 ObjectStore.PresignGetURL 构造 media_urls；写坐标前调用 TimezoneResolver 派生时区；PatchItem 与缩天/删日/批量排期返回完整规范化 TripItemDTO 或 affected_items
   - Why: 向前端返回服务端派生后的权威数据避免二次全量拉取，并将画廊首屏图片读流量全部卸载至对象存储
   - Dependencies: S14, S15, S18, S26
   - Risk: Medium

7. **S17** (File: backend/internal/interfaces/http/trip_handler.go)
   - Action: 实现 TripHandler：处理 GET /api/v1/trip、PATCH /api/v1/trip、PATCH /api/v1/trip/days/{dayId}、DELETE /api/v1/trip/days/{dayId}、POST /api/v1/trip/items、PATCH /api/v1/trip/items/{itemId}、DELETE /api/v1/trip/items/{itemId} 与 POST /api/v1/trip/items/batch-schedule（支持 target_day_id 为 null 清空当天），校验请求体大小并输出标准 JSON 信封
   - Why: 完整承接前端清单与计划视图的精简 CRUD、主备互换与清空当天交互，消除冗余专用路由
   - Dependencies: S10, S16, S32
   - Risk: Medium

### Phase 4: 媒体 S3 兼容流式存储与预签名访问

1. **S18** (File: backend/internal/domain/media/asset.go)
   - Action: 定义 MediaAsset 实体（含 status pending/attached）、ObjectStore 接口（PutStream、PresignGetURL、Delete）、AllowedImageMIME 白名单（image/jpeg、image/png、image/webp、image/gif）与 MaxImageSizeBytes=10485760 常量
   - Why: 以流式上传与离线预签名契约抽象对象存储，彻底摆脱多副本不兼容的本地文件接口
   - Dependencies: S4
   - Risk: Low

2. **S19** (File: backend/internal/infrastructure/storage/s3_store.go)
   - Action: 实现 S3ObjectStore 满足 ObjectStore 接口：使用 AWS SDK v2 S3 客户端流式 PutObject，支持自定义 S3_ENDPOINT、S3_PUBLIC_ENDPOINT 与 S3_USE_PATH_STYLE（false 适配阿里云 OSS/腾讯云 COS 虚拟主机模式，true 适配本地 MinIO 路径模式）；PresignGetURL 使用本地离线 SigV4 签名（微秒级、零外部网络请求）；Delete 静默忽略 NoSuchKey
   - Why: 实现任意多副本横向扩展下的图片强一致共享访问，并将 500 并发画廊读图流量完全卸载出 Go 进程
   - Dependencies: S3, S18
   - Risk: Medium

3. **S20** (File: backend/internal/infrastructure/persistence/postgres/media_repository.go)
   - Action: 实现 MediaRepository（CreateOrReuseBySHA256、FindAssetByID、ListTripAssets、MarkAttachedByIDs、ListPendingOrphansBefore、DeleteByIDsBatch）：通过 uq_media_assets_trip_sha256 自然去重，清理仅扫 idx_media_assets_pending_created 部分索引（LIMIT 1000）
   - Why: 消除上传重复落库与孤儿清理全表扫 content_blocks JSONB 的 I/O 悬崖
   - Dependencies: S1, S18
   - Risk: Low

4. **S21** (File: backend/internal/application/media/service.go)
   - Action: 实现 MediaService（UploadImageStream、PresignMediaRedirect、PurgePendingOrphans）：仅预读前 512 字节调用 http.DetectContentType 校验魔数，再用 io.MultiReader 与 io.TeeReader 边算 SHA-256 边流式上传 S3，写库命中同 sha256 复用既有记录，写库异常立即执行 ObjectStore.Delete 补偿
   - Why: 将单次 10 MB 图片上传堆内存占用压至 64 KB 量级，同时防伪造后缀与写库回滚遗留孤儿对象
   - Dependencies: S18, S19, S20
   - Risk: Medium

5. **S22** (File: backend/internal/interfaces/http/media_handler.go)
   - Action: 实现 MediaHandler：处理 POST /api/v1/media（http.MaxBytesReader 限制 10 MB，返回含预签名 url、mime_type、size_bytes 的标准 JSON 信封）与 GET /api/v1/media/{mediaId}（校验 owner_user_id 后返回 302 Found 至 15 分钟有效预签名 URL 与 Cache-Control private max-age=300）
   - Why: 避免 Go 进程代理图片下行流量并守住跨用户媒体访问权限边界
   - Dependencies: S10, S21, S32
   - Risk: Medium

### Phase 5: 地点搜索代理、共享缓存、坐标时区与参考汇率

1. **S23** (File: backend/internal/infrastructure/place/coord_transform.go)
   - Action: 实现 WGS84ToGCJ02、GCJ02ToWGS84 与 IsInMainlandChina(lat, lng) 纯函数，并校验坐标边界（lat 在 -90 至 90、lng 在 -180 至 180）
   - Why: 高德返回 GCJ-02 坐标而数据库与海外地图采用 WGS-84，必须在适配器边界完成纠偏避免定位偏移
   - Dependencies: S4
   - Risk: Medium

2. **S24** (File: backend/internal/infrastructure/place/amap_client.go)
   - Action: 实现 AmapClient：Search 调用 GET https://restapi.amap.com/v3/place/text，Reverse 调用 GET https://restapi.amap.com/v3/geocode/regeo，设置 2.4 秒超时并将返回坐标经 GCJ02ToWGS84 转为 WGS-84
   - Why: 在后端隔离高德 API Key 与坐标系，并用 2.4 秒超时短于前端 2.6 秒预算消除无效等待
   - Dependencies: S3, S23
   - Risk: Medium

3. **S25** (File: backend/internal/infrastructure/place/google_places_client.go)
   - Action: 实现 GooglePlacesClient：默认调用 POST https://places.googleapis.com/v1/places:searchText 与 GET https://maps.googleapis.com/maps/api/geocode/json，允许通过 GOOGLE_PLACES_BASE_URL 与 GOOGLE_GEOCODE_BASE_URL 覆盖为海外反代根地址，设置 2.4 秒超时；当 GOOGLE_PLACES_API_KEY 为空时仅在本地开发态降级公开 OSM Nominatim
   - Why: 替代 1 QPS 限制且禁自动补全的公网 Nominatim，满足 500 并发海外实时选点吞吐并对齐原型 google 枚举
   - Dependencies: S3, S23
   - Risk: Medium

4. **S26** (File: backend/internal/application/place/service.go)
   - Action: 实现 PlaceService（SearchPlaces、ReverseGeocode、ResolveTimezoneFromCoords）与 place_cache 仓储读写：初始化 tzf.NewDefaultFinder() 离线查询 IANA 时区；通过 singleflight 与 PostgreSQL UNLOGGED 表 place_cache 缓存搜索（6 小时）与 4 位小数网格逆地理（24 小时）；provider=auto 按偏置坐标选高德或 Google Places，降级仅写结构化日志
   - Why: 拦截热门城市与周边拖图重复外部调用，降低商用地图配额消耗并提升 500 并发选点响应速度
   - Dependencies: S1, S23, S24, S25
   - Risk: Medium

5. **S27** (File: backend/internal/interfaces/http/place_handler.go)
   - Action: 实现 PlaceHandler：处理 GET /api/v1/places/search 与 GET /api/v1/places/reverse，校验 provider 枚举（auto/amap/google）与经纬度合法范围，search 响应仅在顶层返回 provider_used 且去掉 candidates[].provider 与 degraded，上游均不可用返回 code=50001（HTTP 503）
   - Why: 对齐原型字段契约并区分参数错误与上游故障，便于前端保留地图手动落点兜底
   - Dependencies: S10, S26, S32
   - Risk: Low

6. **S28** (File: backend/internal/infrastructure/fx/frankfurter_client.go)
   - Action: 实现 FrankfurterClient.FetchLatestCNYRates：调用 GET https://api.frankfurter.dev/v1/latest?base=CNY&symbols=JPY,USD,EUR,HKD,THB,KRW，配置 5 秒超时与 2 次指数退避重试，倒算 1 单位外币折合 CNY 的正数汇率
   - Why: 封装外部汇率数据源的超时重试与币种倒算精度校验，防止零值或异常汇率污染快照表
   - Dependencies: S3
   - Risk: Low

7. **S29** (File: backend/internal/infrastructure/persistence/postgres/fx_repository.go)
   - Action: 实现 FxRepository（UpsertSnapshotWithXactLock 与 LoadSnapshot）：在事务内通过 pg_try_advisory_xact_lock 争抢同步锁，以 ON CONFLICT (quote_currency) DO UPDATE 覆盖固定 7 行快照表
   - Why: 消除历史汇率行无限增长与多副本同步惊群，且事务级咨询锁天然兼容 PgBouncer transaction pooling
   - Dependencies: S1
   - Risk: Low

8. **S30** (File: backend/internal/application/fx/service.go)
   - Action: 实现 FxService（GetLatestRates、SyncDailyRates）：内置 7 币种静态兜底汇率与进程内 1 小时内存快照缓存（sync.RWMutex），超 24 小时或启动时通过单飞租约异步触发单副本同步
   - Why: 将 500 并发汇率查询对数据库的压力降至接近零，同时在网络隔离或上游停服时保持折算可用
   - Dependencies: S28, S29
   - Risk: Low

9. **S31** (File: backend/internal/interfaces/http/fx_handler.go)
   - Action: 实现 FxHandler：处理 GET /api/v1/fx-rates，按标准 JSON 信封返回 data.rates_to_cny（去掉 base_currency 与 source）
   - Why: 对外暴露精简的参考汇率契约并遵循领域词表不透出汇率来源与更新时间的约定
   - Dependencies: S10, S30, S32
   - Risk: Low

### Phase 6: 标准响应信封、路由装配与多副本运行时硬化

1. **S32** (File: backend/internal/interfaces/http/response.go)
   - Action: 重构响应封装与 writeDomainError：定义 apiResponse{Code int, Msg string, Data any}，成功恒写 code=0 且 msg=''；错误写 data=nil、英文人类可读 msg 与整型业务码（10001 参数错误/400、10002 限流/429、10500 内部错误/500、20001 未登录/401、20002 OAuth state 无效/400、20003 无权限/403、20004 缺少已验证邮箱/400、30001 行程或条目不存在/404、30002 乐观锁冲突/409、30003 类目不可变更/400、30004 领域校验失败/400、30005 条目 ID 跨用户冲突/409、40001 媒体不存在/404、40002 文件超 10 MB/413、40003 非法图片魔数/400、50001 地点上游不可用/503、50002 坐标越界/400）
   - Why: 严格落地项目级 {"code": int, "msg": string, "data": ...} 协议，让前端按整型错误码精确定位业务与系统异常
   - Dependencies: S5, S12, S18
   - Risk: Low

2. **S33** (File: backend/internal/interfaces/http/rate_limiter.go)
   - Action: 实现按 userID 分桶的令牌桶中间件 WithUserRateLimit(limitPerMin int)，对 /api/v1/places/* 施加 30 次/分钟限制并定期清理空闲桶，超限时通过 writeError 返回 code=10002（HTTP 429）
   - Why: 避免单个登录账号的高频输入联想耗尽高德与 Google Places API 上游配额
   - Dependencies: S10, S32
   - Risk: Low

3. **S34** (File: backend/internal/interfaces/http/router.go)
   - Action: 重构 NewRouter 装配 HealthHandler、AuthHandler、TripHandler、MediaHandler、PlaceHandler 与 FxHandler 共 17 个业务路由与健康探针；配置 Access-Control-Allow-Credentials: true（不再要求 Idempotency-Key 头）
   - Why: 集中管理跨源凭证策略与路由鉴权边界，清理废弃路由与幂等头配置
   - Dependencies: S10, S17, S22, S27, S31, S32, S33
   - Risk: Medium

4. **S35** (File: backend/cmd/server/main.go)
   - Action: 重构组合根与可独立执行的清理子命令：配置 pgxpool MaxConns=cfg.PGPoolMaxConns（适配 PgBouncer transaction pooling，开启 QueryExecModeSimpleProtocol 兼容）与 http.Server ReadTimeout=15s、WriteTimeout=15s、IdleTimeout=60s；提供单实例 CronJob 模式（-mode=cleanup）或事务级租约触发的每日分批 LIMIT 1000 清理（pending 孤儿媒体、过期 user_sessions、过期 place_cache）并在 ctx.Done() 优雅退出
   - Why: 消除多副本连接池打爆、慢连接耗尽协程与并发跑批竞争，满足 500 并发多副本生产运行标准
   - Dependencies: S34
   - Risk: Medium

5. **S36** (File: docker-compose.yml)
   - Action: 更新 postgres 初始化挂载脚本为 ./backend/migrations/000002_init_trip_planner.up.sql，并补充 PgBouncer 与 MinIO 本地开发服务（含默认存储桶初始化）
   - Why: 让本地开发环境与生产多副本拓扑（PostgreSQL 16、PgBouncer、S3 兼容存储）保持一致，开箱即用验证预签名上传与读取
   - Dependencies: S1
   - Risk: Low

## Testing Strategy
- unit:
    - `internal/domain/trip`: 校验五类目字段互斥规则、锁定创建后 `category` 不可变（返回 `ErrCategoryImmutable`）、软校验排期（`main_location` 为 `nil` 允许排期）、`budget_amount > 0` 校验、`nightly` 模式总和重算、删日/缩天跨日住宿区间收窄以及内嵌 `backup_locations` 约束。
    - `internal/interfaces/http`: 校验 `response.go` 对全部成功与 17 个非零整型业务错误码（`10001` 至 `50002`）严格输出 `{"code": int, "msg": string, "data": ...}`，成功时 `msg` 恒为空字符串、失败时 `msg` 为英文可读文本且 `data` 为 `null`。
    - `internal/infrastructure/place`: 校验 `WGS84ToGCJ02` 与 `GCJ02ToWGS84` 往返精度误差小于 0.0001 度，以及 `tzf` 对东京（`Asia/Tokyo`）、北京（`Asia/Shanghai`）、伦敦（`Europe/London`）坐标派生时区正确。
    - `internal/application/media`: 校验前 512 字节文件魔数拦截非图片载荷（`40003`）、超过 10 MB 拒绝返回 `40002`（HTTP `413`）、流式上传不整包缓存在内存以及写库失败时触发 `ObjectStore.Delete` 补偿。
    - `internal/application/fx`: 校验进程内 1 小时缓存命中、Frankfurter API 失败时回落 7 行数据库快照或静态兜底汇率，且 7 币种折合 CNY 汇率均为正数。
- integration:
    - 使用真实 PostgreSQL 16 实例执行 `000002_init_trip_planner.up.sql` 与 `.down.sql` 往返迁移，验证 `ON DELETE RESTRICT`、`DEFERRABLE INITIALLY DEFERRED` 重排 `day_number`、`UNIQUE(trip_id, sha256_hex)`、`pending` 部分索引与 `UNLOGGED` 表 `place_cache` 生效。
    - `auth_repository` 与 `AuthHandler`: 模拟 GitHub OAuth `httptest.Server`（含 `/user/emails`），验证 HMAC 签名 `state` Cookie 验签与篡改拦截（`20002`）、隐私邮箱经 `/user/emails` 提取已验证主邮箱并以 `email` 唯一建档、无已验证邮箱时拒绝登录（`20004`）、同已验证邮箱经 `user_identities` 归并至同一用户且后续改绑 GitHub 邮箱不产生重复用户、新用户建档同事务幂等初始化 3 天行程、`GET /api/v1/auth/me` 与 `POST /api/v1/auth/logout` 吊销后返回 `code=20001`（HTTP `401`）。
    - `trip_repository` 与 `TripHandler`: 验证客户端 UUIDv7 `POST /api/v1/trip/items` 重复提交自然幂等与跨用户冲突返回 `code=30005`（HTTP `409`）、`PATCH` 省略 `content_blocks` 时不修改 TOAST 列、并发旧 `version` 返回 `code=30002`（HTTP `409`）、删中间日收窄跨日住宿并返回 `affected_items`、以及 `batch-schedule` 传 `target_day_id: null` 原子清空当天。
    - `media_repository` 与本地 MinIO（`S3ObjectStore`）: 验证用户 A 流式上传后 `GET /api/v1/trip` 返回可用预签名 `media_urls`、重复上传同图去重、创建条目后 `media_assets.status` 转为 `attached`、`GET /api/v1/media/{mediaId}` 对用户 A 返回 `302 Found` 而对用户 B 返回 `code=20003`（HTTP `403`）。
    - `PlaceHandler`: 模拟高德超时（3 秒）验证 2.4 秒内降级至模拟 Google Places API 并命中 `place_cache` 共享缓存与有效 `timezone`；验证单用户超过 30 次/分钟返回 `code=10002`（HTTP `429`）。
- e2e:
    - 完整链路：模拟 GitHub OAuth 登录建档并自动初始化 3 天行程后，纯只读调用 `GET /api/v1/trip` 确认返回 3 天空行程与 `code=0`；流式上传封面图片并携带客户端 UUIDv7 创建未选点美食项（含人均参考价、多段营业时间与内嵌备用地点）软校验排入 Day 2。随后经地点代理检索补选坐标验证自动填充 `Asia/Tokyo` 与缓存复用，经 `PATCH /api/v1/trip/items/{itemId}` 完成主备地点互换并验证尝试改 `category` 返回 `code=30003`。接着经 `PATCH /api/v1/trip` 增加至 5 天，创建跨 3 晚住宿项后删除中间日验证区间收窄与 `affected_items` 返回，再用 `batch-schedule` 传 `null` 清空当日行程。最后调用 `GET /api/v1/fx-rates` 获取精简参考汇率，调用 `POST /api/v1/auth/logout` 退出并确认后续请求返回 `code=20001`。

## Risks & Mitigations
- **Risk:** GitHub OAuth 在授权码换取令牌或拉取用户信息时返回 5xx、超时（超过 5 秒）、网络中断，或账号未公开且未验证任何邮箱导致邮箱主键归并失败或面临未验证邮箱劫持风险。
  - Severity: High
  - Mitigation: github-oauth-adapter 设置 5 秒请求超时与最多 1 次短暂重试，并调用 GET /user/emails 强制筛选 verified=true 的主邮箱（拒绝未验证邮箱自动关联防账号接管）；登录查库优先命中 user_identities (provider, provider_user_id) 再回落 users.email 防止用户后续在 GitHub 改绑邮箱产生重复账号；HMAC 签名 state Cookie 仅 10 分钟有效并在回调立即清除，无已验证邮箱时重定向前端并附带 error=oauth_verified_email_required（业务码 20004），上游异常附带 error=oauth_upstream_failed。
- **Risk:** 多副本横向扩缩容时 500 名以上并发用户打穿 PostgreSQL 16 默认连接上限，或慢客户端占满 HTTP 工作协程。
  - Severity: High
  - Mitigation: 多副本与 PostgreSQL 16 之间部署 PgBouncer（transaction pooling 模式），单副本连接池通过 PG_POOL_MAX_CONNS 默认收紧至 10；http.Server 配置 ReadTimeout=15s、WriteTimeout=15s 与 IdleTimeout=60s；/api/v1/health 检测数据库异常时返回 503 触发摘流与告警。
- **Risk:** Amap Place API 配额耗尽、超时（超过 2.4 秒）或返回非法坐标，导致中国大陆用户无法通过地图选点。
  - Severity: Medium
  - Mitigation: place-provider-adapter 对 Amap Place API 设置 2.4 秒超时以短于前端 2.6 秒预算，超时或返回非 status=1 时自动降级至 Google Places API 并记录结构化降级日志；坐标转换模块在返回前校验纬度在 -90 至 90 且经度在 -180 至 180 范围内。
- **Risk:** Google Places API 在 500 名并发用户 350 毫秒联想输入与拖图逆地理编码下触发配额成本暴涨、中国大陆云服务器直连受阻或短暂 5xx 超时。
  - Severity: Medium
  - Mitigation: place-provider-adapter 支持通过 GOOGLE_PLACES_BASE_URL 与 GOOGLE_GEOCODE_BASE_URL 指向海外反代或 Cloudflare Worker 解决中国大陆机房连通性；place-service 结合进程内 singleflight 合并同热点回源，并将搜索结果缓存 6 小时、4 位小数网格逆地理结果缓存 24 小时至 UNLOGGED 表 place_cache；http-gateway 对每用户施加 30 次/分钟限流；全上游不可用时返回 code=50001（HTTP 503），前端保留手动地图落点兜底。
- **Risk:** Frankfurter API 定时同步超时或网络不可达，或多副本同时触发同步造成上游惊群与数据库锁竞争。
  - Severity: Low
  - Mitigation: fx-provider-adapter 设置 5 秒超时与 2 次指数退避重试（2 秒、6 秒），校验 6 个外币汇率均为正数后覆盖 7 行 fx_rates 快照表；同步任务通过兼容 PgBouncer 事务池的 pg_try_advisory_xact_lock 租约（或独立单实例 CronJob）实现全集群单副本执行，失败时继续服务进程内 1 小时缓存、数据库最近快照或静态兜底汇率。
- **Risk:** S3 Object Storage 上传超时、网络抖动或写库事务回滚导致孤儿对象残留，或大文件上传与 500 并发画廊读图耗尽 API 内存与带宽。
  - Severity: High
  - Mitigation: media-service 通过 http.MaxBytesReader(10MB)、前 512 字节魔数校验与 io.TeeReader 流式上传 S3 Object Storage，将单次上传常驻堆内存压至 64 KB 量级；写库失败立即触发 ObjectStore.Delete 补偿，首屏经离线 SigV4 签发 media_urls 卸载全部读图流量；后台单点任务按 media_assets.status='pending' 部分索引以 LIMIT 1000 分批清理超 24 小时未挂载对象。
- **Risk:** 多副本后台清理任务（孤儿媒体、过期 user_sessions、过期 place_cache）并发执行引发锁竞争，或会话级咨询锁在 PgBouncer transaction pooling 下泄漏。
  - Severity: Medium
  - Mitigation: 禁止在 PgBouncer transaction pooling 连接上使用会话级 pg_try_advisory_lock；生产环境将分批清理（每批 LIMIT 1000）抽离为独立单实例 CronJob，或通过直连池与事务级 pg_try_advisory_xact_lock 租约限定全集群同一时刻仅 1 个副本跑批。
- **Risk:** 删日或缩天直接触发外键置空会留下 day_id 为 NULL 且 checkout_day_id 非空的损坏住宿项，且重排 day_number 可能撞非延迟唯一约束 23505。
  - Severity: High
  - Mitigation: trip_items.day_id 与 checkout_day_id 采用 ON DELETE RESTRICT 阻止隐式置空，trip_days 的 uq_trip_days_trip_day_number 设为 DEFERRABLE INITIALLY DEFERRED；trip-service 在同一事务内先按原型规则收窄跨日住宿区间并重算 nightly 房费、退回受影响条目，再删除日程日并单语句重排 day_number，响应回传 affected_items 最新版本号。
- **Risk:** 高频 150 毫秒失焦自动保存整行重写未变动的 content_blocks 引发 PostgreSQL TOAST 写放大，或两台设备同时编辑同一清单项造成静默覆盖。
  - Severity: Medium
  - Mitigation: PATCH /api/v1/trip/items/{itemId} 严格按显式传入 JSON 键生成局部列 SQL UPDATE（省略 content_blocks 时不触碰 TOAST 列），并通过 trips.version 与 trip_items.version 乐观锁校验（WHERE id=$1 AND version=$2），冲突返回 code=30002（HTTP 409）提示刷新。

## Success Criteria
- [ ] `cd backend && go test ./... && go build ./cmd/server` 全部通过且零编译警告
- [ ] PostgreSQL 16 执行 `000002_init_trip_planner.up.sql` 与 `.down.sql` 双向迁移均成功
- [ ] 核心领域包 `internal/domain/trip` 与 `internal/domain/auth` 单元测试覆盖率不低于 85%
- [ ] 全部 17 个对外 HTTP 接口与 `{"code": int, "msg": string, "data": ...}` 响应信封及全部整型错误码（`10001` 至 `50002`）通过集成测试验证
- [ ] 500 并发多副本核心能力（S3/MinIO 流式上传与离线预签名 `media_urls`、PgBouncer 事务池兼容、乐观锁 409、客户端 UUIDv7 自然幂等、删日跨日住宿收窄与延迟唯一约束重排、高德 2.4 秒超时降级 Google Places 与 `place_cache` 共享缓存、跨用户媒体隔离 403）均有自动化测试覆盖
- [ ] 旧 `guide` 脚手架目录与路由彻底清理，仓库中不再存在指向 `guides` 或 `guide_spots` 的活跃代码引用

## External Dependencies
- PostgreSQL 16: 主业务关系数据库，存储用户、会话、旅行、日程日、清单项、媒体元信息、参考汇率快照与 `UNLOGGED` 地理缓存
- PgBouncer: 部署于多副本应用与 PostgreSQL 16 之间的事务级连接池（transaction pooling），将多副本连接复用为受控物理连接
- GitHub OAuth: 第三方身份认证服务，负责授权码换取访问令牌与拉取用户公开资料
- Amap Place API: 高德开放平台地点检索与逆地理编码接口，服务中国大陆坐标与中文地点查询
- Google Places API: 商用高并发海外地点检索（Places API New）与逆地理编码（Geocoding API）接口，服务海外地点查询并作为高德超时时的降级来源，支持通过 `GOOGLE_PLACES_BASE_URL` 与 `GOOGLE_GEOCODE_BASE_URL` 接入国内云部署反代（本地开发未配 Key 时可退回 OSM Nominatim）
- Frankfurter API: 欧洲央行公开外汇中间价接口，提供每日最新参考汇率
- S3 Object Storage: S3 兼容对象存储服务（生产支持阿里云 OSS、腾讯云 COS、七牛云 Kodo、Cloudflare R2 与 AWS S3，本地开发用 MinIO），承载图片二进制文件与预签名直出

## Estimated Complexity
High
- Backend: 26-34h
- Testing: 8-12h
- Total: 34-46h

---
This plan was generated from source.md on 2026-12-08.
The source has been reviewed by the human team. Proceed with implementation.