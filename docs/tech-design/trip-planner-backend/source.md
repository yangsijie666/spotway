---
feature: SpotWay 旅行规划后端
complexity:
  level: High
  breakdown:
    backend: "26-34h"
    testing: "8-12h"
    total: "34-46h"
audience: [human, agent]
---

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

## Assumptions
- A1: 生产环境按无状态多副本水平部署，支撑超过 500 名并发读写在线用户（媒体流量经预签名直出对象存储卸载后，核心鉴权与读写接口聚合稳态约 100 至 300 QPS，Queries Per Second，每秒查询数）。多副本通过 PgBouncer（transaction pooling 事务级连接池模式）访问 PostgreSQL 16，单副本 `pgxpool` 连接上限由环境变量 `PG_POOL_MAX_CONNS` 控制（默认 10），HTTP 服务配置 `ReadTimeout=15s`、`WriteTimeout=15s`、`IdleTimeout=60s`。
- A2: 现有 `backend/migrations/000001_init_guides` 与 `internal/*/guide` 仅为早期脚手架且未进入线上生产，允许在迁移 `000002` 中删除旧表并移除旧 `guide` 包。
- A3: 前端与后端在生产环境部署于同主域下（或配置了携带凭证的跨源白名单），浏览器可在 `SameSite=Lax` 与 `HttpOnly` 策略下自动携带会话 Cookie。
- A4: 新用户在 `CompleteGitHubCallback` 建档同一数据库事务内幂等初始化 1 份默认 3 天的空行程（使用 `ON CONFLICT (owner_user_id) DO NOTHING`），`GET /api/v1/trip` 保持纯只读，无隐式写副作用。
- A5: 后端进程内嵌 `github.com/ringsaturn/tzf` 离线时区边界数据（常驻内存约 30 MB），单次坐标查时区耗时低于 1 ms，不依赖外部时区 HTTP 接口。
- A6: 每日汇率同步容忍最多 24 小时数据延迟，前端用于折算展示参考金额，不参与任何支付或真实结算；界面不展示汇率来源与更新时间。
- A7: 一期默认采用 S3 兼容对象存储（生产环境可按环境变量在阿里云 OSS、腾讯云 COS、七牛云 Kodo、Cloudflare R2 与 AWS S3 间无代码切换，本地 `docker-compose.yml` 编排 MinIO 容器），通过 `S3_USE_PATH_STYLE` 区分虚拟主机风格（阿里云 OSS、腾讯云 COS 设为 `false`）与路径风格（本地 MinIO 设为 `true`），API 副本无本地持久化磁盘状态。
- A8: 一期撤销边界为客户端条目级逆操作（删除清单项依托客户端 UUIDv7 经 `POST /api/v1/trip/items` 重建，清空当天依托 `POST /api/v1/trip/items/batch-schedule` 恢复）；已带确认弹窗的删天或缩天操作不在服务端维护 Undo 快照表。
- A9: 一期预埋列 `check_in_record` 与 `archived_at` 延后至二期通过 PostgreSQL 16 零锁 `ADD COLUMN` 迁移补充；一期不引入 Redis，跨副本共享地理缓存落在 PostgreSQL `UNLOGGED` 表 `place_cache`，配合单副本 `singleflight` 合并回源。
- A10: 后端部署于中国大陆云服务器时，国内地点查询直连高德开放平台（Amap Place API），海外地点查询通过可选环境变量 `GOOGLE_PLACES_BASE_URL` 与 `GOOGLE_GEOCODE_BASE_URL` 指向轻量海外反代（如 Cloudflare Worker 或海外节点），无需修改业务代码即可绕过直连阻断。

## ArchitectureChanges
- delete legacy scaffold: 移除 `internal/domain/guide`、`internal/application/guide`、`internal/infrastructure/persistence/postgres/guide_repository.go` 与 `internal/interfaces/http/guide_handler.go`
- new migration: `backend/migrations/000002_init_trip_planner.up.sql` 与 `.down.sql`，删除 `guide_spots`、`guides`，新建 `users`、`user_identities`、`user_sessions`、`trips`、`trip_days`、`trip_items`、`media_assets`、`fx_rates` 共 8 张持久化业务表与 1 张 `UNLOGGED` 地理缓存表 `place_cache`
- new context `auth`: 新增 `internal/domain/auth`、`internal/application/auth`、`internal/infrastructure/oauth/github_client.go` 与 PostgreSQL 仓储，以规范化已验证邮箱作为 `users` 唯一标识并拆出 `user_identities` 支撑多登录方式扩展，采用 HMAC-SHA256 签名短期 Cookie 替代 `oauth_states` 表，并在新用户建档事务内初始化默认 3 天空行程
- new context `trip`: 新增 `internal/domain/trip`、`internal/application/trip` 与 PostgreSQL 仓储，将备用地点内嵌至 `trip_items.backup_locations`，移除 `SwitchCategory` 与 `SplitAmountEvenly`，实现局部字段三态更新、事务内跨日住宿收窄、客户端 UUIDv7 自然幂等与批量排期清空当天
- new context `media`: 新增 `internal/domain/media`、`internal/application/media`、`internal/infrastructure/storage/s3_store.go`，实现 S3 兼容对象存储流式上传、内容哈希自然去重、本地离线 SigV4（Signature Version 4，第四版签名算法）预签名签发与 `pending`/`attached` 媒体挂载状态追踪
- new context `place`: 新增 `internal/application/place`、`internal/infrastructure/place`（高德适配器、Google Places API New 适配器、本地开发无 Key 时 Nominatim 兜底、WGS-84 与 GCJ-02 纠偏及 `tzf` 离线时区派生）与 `place_cache` 共享缓存仓储
- new context `fx`: 新增 `internal/application/fx`、`internal/infrastructure/fx/frankfurter_client.go`、7 行最新快照仓储、进程内 1 小时缓存与兼容 PgBouncer 事务池的单点互斥同步
- modified ingress: 重构 `internal/interfaces/http/router.go`、`response.go` 与 `cmd/server/main.go`，按 `{"code": int, "msg": string, "data": ...}` 封装全部 JSON 响应体并建立整型业务错误码表，补齐 `http.Server` 超时配置、可配置连接池与单点分批后台清理任务

## ExternalDependencies
- PostgreSQL 16: 主业务关系数据库，存储用户、会话、旅行、日程日、清单项、媒体元信息、参考汇率快照与 `UNLOGGED` 地理缓存
- PgBouncer: 部署于多副本应用与 PostgreSQL 16 之间的事务级连接池（transaction pooling），将多副本连接复用为受控物理连接
- GitHub OAuth: 第三方身份认证服务，负责授权码换取访问令牌与拉取用户公开资料
- Amap Place API: 高德开放平台地点检索与逆地理编码接口，服务中国大陆坐标与中文地点查询
- Google Places API: 商用高并发海外地点检索（Places API New）与逆地理编码（Geocoding API）接口，服务海外地点查询并作为高德超时时的降级来源，支持通过 `GOOGLE_PLACES_BASE_URL` 与 `GOOGLE_GEOCODE_BASE_URL` 接入国内云部署反代（本地开发未配 Key 时可退回 OSM Nominatim）
- Frankfurter API: 欧洲央行公开外汇中间价接口，提供每日最新参考汇率
- S3 Object Storage: S3 兼容对象存储服务（生产支持阿里云 OSS、腾讯云 COS、七牛云 Kodo、Cloudflare R2 与 AWS S3，本地开发用 MinIO），承载图片二进制文件与预签名直出

## ExternalSystems
```yaml
- name: GitHub OAuth
  kind: external-api
  direction: bidirectional
- name: Amap Place API
  kind: external-api
  direction: outbound
- name: Google Places API
  kind: external-api
  direction: outbound
- name: Frankfurter API
  kind: external-api
  direction: outbound
- name: S3 Object Storage
  kind: object-store
  direction: bidirectional
```

## Modules
```yaml
- name: http-gateway
  domain: 接入层
  role: "Ingress（internal/interfaces/http）：注册 17 个 /api/v1 路由、按 {\"code\": int, \"msg\": string, \"data\": ...} 封装全部带响应体的 JSON 输出、执行 CORS（Cross-Origin Resource Sharing）与会话中间件及地点接口限流"
  reads: [user_sessions]
  writes: []
  changes:
    - "移除 /api/v1/guides 路由，注册认证、旅行、清单项、媒体、地点代理与参考汇率共 17 个业务路由"
    - "重构 response.go：所有成功响应输出 {\"code\": 0, \"msg\": \"\", \"data\": ...}，错误响应映射整型业务错误码（10xxx 至 50xxx）与英文提示"
    - "新增 RequireSession 中间件、每用户 30 次/分钟令牌桶限流器与支持凭证的 CORS 策略"

- name: auth-service
  domain: 认证域
  role: "Service（internal/application/auth 与 internal/domain/auth）：签发并验签 HMAC-SHA256 OAuth state Cookie、按已验证邮箱唯一归并账号与维护多提供商身份绑定、建档同事务初始化 3 天空行程并管理 PostgreSQL 会话"
  reads: [users, user_identities, user_sessions, app-env-config]
  writes: [users, user_identities, user_sessions, trips, trip_days]
  changes:
    - "实现 StartGitHubLogin、CompleteGitHubCallback、GetCurrentUser、Logout 与 PurgeExpiredSessions（按 LIMIT 1000 分批清理）"
    - "用 HMAC-SHA256 签名短期 HttpOnly Cookie 校验 CSRF state，优先按 user_identities (provider, provider_user_id) 定位用户，未命中时按规范化小写已验证 email 归并或新建 users 并绑定身份，同事务幂等初始化默认 3 天空行程"

- name: github-oauth-adapter
  domain: 认证域
  role: "Infrastructure（internal/infrastructure/oauth）：调用 GitHub OAuth 令牌接口、用户信息接口与已验证邮箱列表接口，配置 5 秒超时与结构化错误映射"
  reads: [app-env-config]
  writes: []
  changes:
    - "实现 ExchangeCode、FetchUserProfile 与 FetchVerifiedPrimaryEmail（调用 GET /user/emails 提取 primary 且 verified 的邮箱并规范化为小写；无已验证邮箱时拒绝登录防止未验证邮箱抢注账号）"

- name: trip-service
  domain: 行程规划域
  role: "Service（internal/application/trip 与 internal/domain/trip）：维护 Trip、Day、TripItem（含内嵌 BackupLocation）聚合不变式，执行纯只读行程查询、离线批量图片预签名、严格局部列更新、事务内住宿区间收窄与客户端 UUIDv7 自然幂等"
  reads: [trips, trip_days, trip_items, media_assets]
  writes: [trips, trip_days, trip_items, media_assets]
  changes:
    - "移除跨类目切换 SwitchCategory、正文摘要派生与 SplitAmountEvenly，锁定 TripItem.category 创建后不可变"
    - "GetTripAggregate 纯只读并批量调用 ObjectStore 离线 SigV4 签发 6 小时有效 media_urls；CreateItem/UpdateItem 同事务将引用媒体标为 attached"
    - "PATCH /trip 承接局部 days_count 增减并校验 budget_amount > 0；删日与缩天先收窄跨日住宿区间并重算房费再删 trip_days，回传 affected_items"
    - "PATCH /trip/items/{itemId} 承接主备地点互换，按显式传入键执行三态局部列 UPDATE 避免重写未变 content_blocks TOAST 列，返回规范化完整条目视图"
    - "batch-schedule 支持 target_day_id 为 null 原子清空当天行程"

- name: media-service
  domain: 媒体存储域
  role: "Service（internal/application/media）：以零整包缓冲流式读取校验前 512 字节图片魔数与 10 MB 上限、按 (trip_id, sha256_hex) 自然去重、签发预签名跳转 URL 并按 pending 状态部分索引清理孤儿媒体"
  reads: [media_assets, trips]
  writes: [media_assets]
  changes:
    - "实现 UploadImageStream、PresignMediaRedirect 与 PurgePendingOrphans（仅扫描 status='pending' 超过 24 小时的记录，按 LIMIT 1000 分批）"

- name: object-store-adapter
  domain: 媒体存储域
  role: "Infrastructure（internal/infrastructure/storage）：实现 S3ObjectStore（兼容阿里云 OSS、腾讯云 COS、七牛云 Kodo、Cloudflare R2、AWS S3 与本地 MinIO），按 S3_USE_PATH_STYLE 切换寻址风格，提供流式上传、本地离线 SigV4 预签名 GET URL 签发与对象删除"
  reads: [app-env-config, s3-media-bucket]
  writes: [s3-media-bucket]
  changes:
    - "废弃 LocalDiskStore，实现 S3ObjectStore 的 PutStream、PresignGetURL（本地微秒级离线签名，无网络往返）与 Delete，并按 S3_USE_PATH_STYLE 兼容阿里云 OSS/腾讯云 COS 虚拟主机模式与 MinIO 路径模式"

- name: place-service
  domain: 地理与汇率域
  role: "Service（internal/application/place）：按区域编排高德与 Google Places API New 检索及逆地理编码，经单副本 singleflight 与 PostgreSQL UNLOGGED 表 place_cache 共享热点结果，并用 tzf 离线派生 IANA 时区"
  reads: [place_cache]
  writes: [place_cache]
  changes:
    - "实现 SearchPlaces、ReverseGeocode 与 ResolveTimezoneFromCoords，搜索缓存 6 小时、4 位小数网格逆地理缓存 24 小时"
    - "对齐前后端 provider 枚举为 auto、amap、google，降级信息写入结构化日志而不暴露至业务响应体"

- name: place-provider-adapter
  domain: 地理与汇率域
  role: "Infrastructure（internal/infrastructure/place）：封装高德 Amap Place API 与 Google Places API HTTP 客户端（本地开发无 Key 时可退回 OSM Nominatim），配置 2.4 秒上游超时与 WGS-84/GCJ-02 坐标转换"
  reads: [app-env-config]
  writes: []
  changes:
    - "实现高德文本搜索与逆地理编码客户端，将返回 GCJ-02 坐标转换为 WGS-84"
    - "实现 Google Places API New 文本搜索与 Geocoding API 逆地理客户端，支持 GOOGLE_PLACES_BASE_URL 与 GOOGLE_GEOCODE_BASE_URL 覆盖反代根地址，超时收紧至 2.4 秒以匹配前端 2.6 秒预算"

- name: fx-service
  domain: 地理与汇率域
  role: "Service（internal/application/fx）：提供 7 币种相对 CNY 的参考汇率查询（进程内 1 小时内存缓存）与单点防惊群每日同步，缺库或同步异常时回落内置静态参考汇率"
  reads: [fx_rates]
  writes: [fx_rates]
  changes:
    - "GetLatestRates 优先命中进程内 1 小时快照缓存，仅返回 rates_to_cny 映射"
    - "SyncDailyRates 使用兼容 PgBouncer 事务池的 pg_try_advisory_xact_lock 租约（或独立单实例 CronJob）限定全集群单副本同步并覆盖 7 行快照表"

- name: fx-provider-adapter
  domain: 地理与汇率域
  role: "Infrastructure（internal/infrastructure/fx）：调用 Frankfurter API 拉取基于 CNY 的最新中间价汇率，执行 5 秒超时与最多 2 次指数退避重试"
  reads: [app-env-config]
  writes: []
  changes:
    - "实现 FetchLatestCNYRates，将上游返回汇率倒算为各币种折合 CNY 的正数 rate_to_cny"
```

## Flows
```yaml
- name: GitHub OAuth 登录、建档与初始化默认行程
  steps:
    - from: user
      to: http-gateway
      message: "GET /api/v1/auth/github/login"
    - from: http-gateway
      to: auth-service
      message: "StartGitHubLogin(redirectPath)"
    - from: auth-service
      to: user
      message: "写入 HMAC 签名短期 state Cookie 并 302 跳转 GitHub 授权页"
    - from: user
      to: GitHub OAuth
      message: "用户确认授权"
    - from: GitHub OAuth
      to: http-gateway
      message: "GET /api/v1/auth/github/callback?code&state"
    - from: http-gateway
      to: auth-service
      message: "CompleteGitHubCallback(code, queryState, stateCookie)"
    - from: auth-service
      to: github-oauth-adapter
      message: "ExchangeCode(code)、FetchUserProfile 与 FetchVerifiedPrimaryEmail(accessToken)"
    - from: github-oauth-adapter
      to: GitHub OAuth
      message: "POST /login/oauth/access_token、GET /user 与 GET /user/emails"
    - from: GitHub OAuth
      to: github-oauth-adapter
      message: "返回 access_token、GitHub 用户资料与已验证邮箱列表"
    - from: github-oauth-adapter
      to: auth-service
      message: "返回含已验证主邮箱的标准化 OAuthIdentityProfile"
    - from: auth-service
      to: http-gateway
      message: "单事务按身份绑定或已验证 email 归并建档、幂等初始化 3 天空行程并签发 Session Cookie"
    - from: http-gateway
      to: user
      message: "清除 state Cookie 并 302 重定向至前端工作台"

- name: 退出登录
  steps:
    - from: user
      to: http-gateway
      message: "POST /api/v1/auth/logout"
    - from: http-gateway
      to: auth-service
      message: "Logout(sessionTokenHash)"
    - from: auth-service
      to: http-gateway
      message: "标记会话已吊销并返回清除 Cookie 指令"
    - from: http-gateway
      to: user
      message: "200 OK 返回 code=0 响应体并清空 spotway_session Cookie"

- name: 地点选点代理、共享缓存与离线时区派生
  steps:
    - from: user
      to: http-gateway
      message: "GET /api/v1/places/search?q&lat&lng&provider"
    - from: http-gateway
      to: place-service
      message: "SearchPlaces(query, biasLat, biasLng, provider)"
    - from: place-service
      to: place-provider-adapter
      message: "place_cache 未命中时经 singleflight 调用高德或 Google Places 适配器"
    - from: place-provider-adapter
      to: Amap Place API
      message: "GET /v3/place/text（中国大陆优先，超时 2.4 秒）"
    - from: Amap Place API
      to: place-provider-adapter
      message: "返回 GCJ-02 候选地点列表并纠偏至 WGS-84"
    - from: place-provider-adapter
      to: Google Places API
      message: "POST /v1/places:searchText（海外请求或高德超时降级，超时 2.4 秒）"
    - from: Google Places API
      to: place-provider-adapter
      message: "返回 WGS-84 候选地点列表"
    - from: place-provider-adapter
      to: place-service
      message: "返回 WGS-84 标准化候选列表"
    - from: place-service
      to: http-gateway
      message: "离线 tzf 填充 timezone 并回填 place_cache 后返回"
    - from: http-gateway
      to: user
      message: "200 OK 返回 code=0 候选地点与时区列表"

- name: 清单项创建、局部更新与首屏预签名读取
  steps:
    - from: user
      to: http-gateway
      message: "POST /api/v1/trip/items（可选客户端 UUIDv7 id）"
    - from: http-gateway
      to: trip-service
      message: "CreateTripItem(userID, cmd)"
    - from: trip-service
      to: place-service
      message: "ResolveTimezoneFromCoords(lat, lng)（仅坐标存在时）"
    - from: place-service
      to: trip-service
      message: "返回 IANA 时区字符串"
    - from: trip-service
      to: http-gateway
      message: "单事务 ON CONFLICT (id) 写入 trip_items（含 backup_locations）并将引用媒体标为 attached"
    - from: http-gateway
      to: user
      message: "201 Created 返回 code=0 完整 TripItemDTO"
    - from: user
      to: http-gateway
      message: "GET /api/v1/trip"
    - from: http-gateway
      to: trip-service
      message: "GetTripAggregate(userID)"
    - from: trip-service
      to: object-store-adapter
      message: "离线 SigV4 批量签发行程全部 media_assets 预签名地址"
    - from: object-store-adapter
      to: trip-service
      message: "返回 media_urls 映射"
    - from: trip-service
      to: http-gateway
      message: "返回纯只读 trip、days、items 与 media_urls"
    - from: http-gateway
      to: user
      message: "200 OK 返回 code=0 行程全量聚合数据"

- name: 图片流式上传与 302 预签名兜底访问
  steps:
    - from: user
      to: http-gateway
      message: "POST /api/v1/media（multipart/form-data）"
    - from: http-gateway
      to: media-service
      message: "UploadImageStream(userID, tripID, limitedReader)"
    - from: media-service
      to: object-store-adapter
      message: "预读前 512 字节校验魔数后经 TeeReader 边算 SHA-256 边 PutStream"
    - from: object-store-adapter
      to: S3 Object Storage
      message: "流式 PutObject 写入对象存储桶"
    - from: S3 Object Storage
      to: object-store-adapter
      message: "返回写入成功"
    - from: object-store-adapter
      to: media-service
      message: "返回 storageKey 与本地离线签发的预签名 URL"
    - from: media-service
      to: http-gateway
      message: "按 UNIQUE(trip_id, sha256_hex) 落库 pending 记录并返回媒体元数据与预签名 URL"
    - from: http-gateway
      to: user
      message: "201 Created 返回 code=0 媒体元数据"
    - from: user
      to: http-gateway
      message: "GET /api/v1/media/{mediaId}（超长会话 URL 过期兜底）"
    - from: http-gateway
      to: media-service
      message: "PresignMediaRedirect(userID, mediaID)"
    - from: media-service
      to: object-store-adapter
      message: "PresignGetURL(storageKey, 15m)"
    - from: object-store-adapter
      to: media-service
      message: "返回 15 分钟有效预签名 GET URL"
    - from: media-service
      to: http-gateway
      message: "返回 302 重定向目标与 private 缓存头"
    - from: http-gateway
      to: user
      message: "302 Found 跳转 S3 Object Storage 直出图片"

- name: 每日参考汇率单点同步与内存缓存查询
  steps:
    - from: fx-service
      to: fx-provider-adapter
      message: "集群单点选主后触发 FetchLatestCNYRates()"
    - from: fx-provider-adapter
      to: Frankfurter API
      message: "GET /v1/latest?base=CNY&symbols=JPY,USD,EUR,HKD,THB,KRW"
    - from: Frankfurter API
      to: fx-provider-adapter
      message: "返回当日基准汇率映射"
    - from: fx-provider-adapter
      to: fx-service
      message: "返回标准化 rate_to_cny 列表并覆盖 upsert 7 行 fx_rates 快照表"
    - from: user
      to: http-gateway
      message: "GET /api/v1/fx-rates"
    - from: http-gateway
      to: fx-service
      message: "GetLatestRates()"
    - from: fx-service
      to: http-gateway
      message: "返回进程内 1 小时缓存或数据库 7 行快照与静态兜底汇率"
    - from: http-gateway
      to: user
      message: "200 OK 返回 code=0 含 rates_to_cny 的参考汇率"
```

## ProvidedAPIs
```yaml
- method: GET
  path: "/api/v1/auth/github/login"
  request:
    query:
      redirect: "/"
  response:
    status: 302
    set_cookie: "spotway_oauth_state=<hmac_signed_payload>; HttpOnly; SameSite=Lax; Path=/api/v1/auth/github/callback; Max-Age=600"
    location: "https://github.com/login/oauth/authorize?client_id=Ov23liExample&state=random_nonce"
  auth: 公开
  summary: 签发 HMAC 签名防重放 Cookie 并发起 GitHub OAuth 2.0 授权重定向（无 JSON 响应体）

- method: GET
  path: "/api/v1/auth/github/callback"
  request:
    query:
      code: "gho_example_code_123"
      state: "random_nonce"
  response:
    status: 302
    set_cookie: "spotway_session=<opaque>; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000"
    location: "http://localhost:3000/"
  auth: 公开（校验 HMAC Cookie 与 query.state 常量时间一致后清除 Cookie）
  summary: 完成 GitHub OAuth 回调、建档同事务幂等初始化 3 天空行程并签发 HttpOnly 会话 Cookie（无 JSON 响应体）

- method: GET
  path: "/api/v1/auth/me"
  request: {}
  response:
    code: 0
    msg: ""
    data:
      id: "0194e1a0-0000-7000-8000-000000000001"
      display_name: "林屿"
      email: "linyu@spotway.app"
      avatar_url: "https://avatars.githubusercontent.com/u/123456?v=4"
  response_schema:
    code: "int（0 表示成功；非 0 为业务错误码，如 20001 未登录）"
    msg: "string（成功为空字符串；失败为英文人类可读提示）"
    data.id: "uuid"
    data.display_name: "string"
    data.email: "string"
    data.avatar_url: "string（为空时前端降级展示首字头像）"
  auth: Session Cookie
  summary: 获取当前已登录用户基础信息

- method: POST
  path: "/api/v1/auth/logout"
  request: {}
  response:
    code: 0
    msg: ""
    data:
      logged_out: true
  response_schema:
    code: "int（0 表示成功）"
    msg: "string（成功为空字符串）"
    data.logged_out: "bool"
  auth: Session Cookie
  summary: 吊销当前用户会话并清除 Cookie

- method: GET
  path: "/api/v1/trip"
  request: {}
  response:
    code: 0
    msg: ""
    data:
      trip:
        id: "0194e1a0-0000-7000-8000-000000000010"
        title: "京都秋日采买志"
        budget_currency: "JPY"
        budget_amount: 200000
        start_date: "2026-11-18"
        version: 3
      days:
        - id: "0194e1a0-0000-7000-8000-000000000101"
          day_number: 1
          theme_title: "乌丸御池手帐与户外线"
      items:
        - id: "0194e1a0-0000-7000-8000-000000000201"
          category: "food"
          name: "麺屋 猪一"
          day_id: "0194e1a0-0000-7000-8000-000000000101"
          rating: 4.8
          per_capita:
            amount: 1800
            currency: "JPY"
          estimated_spend:
            amount: 14000
            currency: "JPY"
          cover_media_id: "0194e1a0-0000-7000-8000-000000000901"
          backup_locations: []
          version: 2
      media_urls:
        "0194e1a0-0000-7000-8000-000000000901": "https://cdn.spotway.app/trip/media.webp?X-Amz-Signature=example"
  response_schema:
    code: "int（0 表示成功）"
    msg: "string（成功为空字符串）"
    data.trip.budget_currency: "enum: JPY | CNY | USD | EUR | HKD | THB | KRW"
    data.trip.budget_amount: "number(>0) | null"
    data.trip.start_date: "string(YYYY-MM-DD) | null"
    data.days: "list[TripDayDTO]"
    data.items: "list[TripItemDTO]（不含 cover_hidden 与 check_in_record）"
    data.media_urls: "map[uuid]string（进程内离线 SigV4 签发的 6 小时有效预签名 GET URL）"
  auth: Session Cookie
  summary: 纯只读获取当前用户唯一旅行全量聚合数据与批量媒体预签名映射

- method: PATCH
  path: "/api/v1/trip"
  request:
    title: "京都深秋五日行"
    budget_currency: "JPY"
    budget_amount: 250000
    start_date: "2026-11-18"
    days_count: 5
    version: 3
  request_schema:
    title: "string(1..120)（可选；支持局部更新）"
    budget_currency: "enum: JPY | CNY | USD | EUR | HKD | THB | KRW（可选）"
    budget_amount: "number(>0) | null（可选；与原型校验对齐，严禁 0 或负数）"
    start_date: "string(YYYY-MM-DD) | null（可选）"
    days_count: "int(1..30)（可选；传 N+1 即追加日程日替代独立新增日接口；缩减时先事务内收窄跨日住宿并退回被移出条目）"
    version: "int（必填乐观锁版本号，冲突返回 code=30002 / HTTP 409）"
  response:
    code: 0
    msg: ""
    data:
      trip:
        id: "0194e1a0-0000-7000-8000-000000000010"
        title: "京都深秋五日行"
        budget_currency: "JPY"
        budget_amount: 250000
        start_date: "2026-11-18"
        version: 4
      days:
        - id: "0194e1a0-0000-7000-8000-000000000101"
          day_number: 1
          theme_title: "乌丸御池手帐与户外线"
      affected_items:
        - id: "0194e1a0-0000-7000-8000-000000000208"
          day_id: "0194e1a0-0000-7000-8000-000000000101"
          checkout_day_id: "0194e1a0-0000-7000-8000-000000000103"
          estimated_spend:
            amount: 42000
            currency: "JPY"
            stay_mode: "nightly"
            nightly_amounts: [21000, 21000]
          version: 5
  response_schema:
    code: "int（0 表示成功）"
    msg: "string（成功为空字符串）"
    data.affected_items: "list[AffectedItemDTO]（缩天时被退回待安排或区间收窄重算房费的清单项最新状态与版本号）"
  auth: Session Cookie
  summary: 局部或全量更新旅行设置与行程天数（承接新增与缩减日程日）

- method: PATCH
  path: "/api/v1/trip/days/{dayId}"
  request:
    theme_title: "四条河原町与锦市场"
  response:
    code: 0
    msg: ""
    data:
      id: "0194e1a0-0000-7000-8000-000000000102"
      day_number: 2
      theme_title: "四条河原町与锦市场"
  auth: Session Cookie
  summary: 更新指定日程日的当日主题

- method: DELETE
  path: "/api/v1/trip/days/{dayId}"
  request: {}
  response:
    code: 0
    msg: ""
    data:
      deleted_day_id: "0194e1a0-0000-7000-8000-000000000104"
      affected_items:
        - id: "0194e1a0-0000-7000-8000-000000000209"
          day_id: null
          checkout_day_id: null
          estimated_spend:
            amount: 8000
            currency: "JPY"
          version: 4
      days:
        - id: "0194e1a0-0000-7000-8000-000000000101"
          day_number: 1
          theme_title: "乌丸御池手帐与户外线"
  response_schema:
    code: "int（0 表示成功）"
    msg: "string（成功为空字符串）"
    data.affected_items: "list[AffectedItemDTO]（当日退回待安排的非住宿项以及区间收窄并重算房费的跨日住宿项最新权威状态）"
    data.days: "list[TripDayDTO]（依托 DEFERRABLE 唯一约束单语句重排后的连续日程日列表）"
  auth: Session Cookie
  summary: 删除指定日程日（至少保留 1 天），事务内先收窄跨日住宿并退回条目再重排天数编号

- method: POST
  path: "/api/v1/trip/items"
  request:
    id: "0194e1a0-0000-7000-8000-000000000201"
    category: "food"
    name: "麺屋 猪一"
    day_id: "0194e1a0-0000-7000-8000-000000000102"
    main_location:
      name: "麺屋 猪一（寺町通本店）"
      address: "京都市下京区惠美须之町 542"
      lat: 35.00192
      lng: 135.76695
      provider: "google"
      place_id: "ChIJ_example"
    open_slots:
      - { start: "11:00", end: "14:30" }
      - { start: "17:30", end: "21:00" }
    closed_days: [1]
    planned_start_time: "12:00"
    planned_end_time: "13:00"
    suggested_duration_min: 60
    rating: 4.8
    per_capita:
      amount: 1800
      currency: "JPY"
    estimated_spend:
      amount: 14000
      currency: "JPY"
    cover_media_id: "0194e1a0-0000-7000-8000-000000000901"
    backup_locations: []
    content_blocks:
      - id: "blk_1"
        type: "paragraph"
        text: "米其林必比登白酱油拉面与烧卖。"
  request_schema:
    id: "uuid(UUIDv7)（可选；传既有同行程 ID 经 ON CONFLICT 自然幂等返回现存记录，亦支撑删除条目后的客户端 Undo 重建；跨用户冲突返回 code=30005 / HTTP 409）"
    category: "enum: shopping | food | attraction | stay | transport（创建后不可变）"
    day_id: "uuid | null（软校验允许 main_location 为 null 时直接排期）"
    checkout_day_id: "uuid | null（仅 stay 允许）"
    main_location: "LocationInput | null（provider 枚举为 amap | google）"
    destination_location: "LocationInput | null（仅 transport 允许）"
    open_slots: "list[{start: HH:MM, end: HH:MM}]（最多 6 段）"
    closed_days: "list[int(0..6)]（仅 shopping/food/attraction）"
    rating: "number(0.5..5.0) | null（仅 food/stay）"
    per_capita: "{amount: number(>=0), currency: CurrencyCode} | null（仅 food/attraction）"
    estimated_spend: "{amount: number(>=0), currency: CurrencyCode, stay_mode?: total|nightly, nightly_amounts?: list[number|null]} | null"
    cover_media_id: "uuid | null（null 即表示不展示封面图）"
    backup_locations: "list[BackupLocationInput]（仅 shopping/food，最多 10 处）"
  response:
    code: 0
    msg: ""
    data:
      id: "0194e1a0-0000-7000-8000-000000000201"
      category: "food"
      name: "麺屋 猪一"
      day_id: "0194e1a0-0000-7000-8000-000000000102"
      main_location:
        name: "麺屋 猪一（寺町通本店）"
        address: "京都市下京区惠美须之町 542"
        lat: 35.00192
        lng: 135.76695
        provider: "google"
        place_id: "ChIJ_example"
        timezone: "Asia/Tokyo"
      backup_locations: []
      version: 1
      updated_at: "2026-12-08T06:45:00Z"
  auth: Session Cookie（客户端可选 UUIDv7 主键自然幂等）
  summary: 创建清单项并按软校验规则入库，同事务标记引用媒体为 attached

- method: PATCH
  path: "/api/v1/trip/items/{itemId}"
  request:
    version: 1
    name: "麺屋 猪一"
    day_id: "0194e1a0-0000-7000-8000-000000000102"
    per_capita:
      amount: 2000
      currency: "JPY"
    estimated_spend:
      amount: 14000
      currency: "JPY"
  request_schema:
    version: "int（必填乐观锁版本号，冲突返回 code=30002 / HTTP 409）"
    day_id: "uuid | null（三态局部更新：缺省不改、传 null 表示移出计划退回待安排）"
    checkout_day_id: "uuid | null（仅 stay；三态局部更新）"
    main_location: "LocationInput | null（变更坐标时服务端离线重算 timezone；主备互换由此字段与 backup_locations 同包原子提交）"
    backup_locations: "list[BackupLocationInput]（仅 shopping/food；缺省不改）"
    estimated_spend: "EstimatedSpendInput | null（三态局部更新）"
    per_capita: "PerCapitaInput | null（仅 food/attraction；三态局部更新）"
    cover_media_id: "uuid | null（三态局部更新）"
    content_blocks: "list[DocBlock]（可选；请求体省略时 SQL 不更新该列，避免 PG TOAST 写放大）"
  response:
    code: 0
    msg: ""
    data:
      id: "0194e1a0-0000-7000-8000-000000000201"
      category: "food"
      name: "麺屋 猪一"
      day_id: "0194e1a0-0000-7000-8000-000000000102"
      main_location:
        name: "麺屋 猪一（寺町通本店）"
        address: "京都市下京区惠美须之町 542"
        lat: 35.00192
        lng: 135.76695
        provider: "google"
        place_id: "ChIJ_example"
        timezone: "Asia/Tokyo"
      per_capita:
        amount: 2000
        currency: "JPY"
      estimated_spend:
        amount: 14000
        currency: "JPY"
      backup_locations: []
      version: 2
      updated_at: "2026-12-08T06:50:00Z"
  response_schema:
    code: "int（0 表示成功；尝试传不同 category 返回 code=30003 / HTTP 400）"
    msg: "string（成功为空字符串）"
    data: "TripItemDTO（返回服务端规范化后的权威视图，含新派生 timezone 与重算花费，避免前端二次拉全量行程）"
  auth: Session Cookie
  summary: 三态局部列更新清单项并承接主备地点互换，带乐观锁校验（禁止修改 category）

- method: DELETE
  path: "/api/v1/trip/items/{itemId}"
  request: {}
  response:
    code: 0
    msg: ""
    data:
      deleted_item_id: "0194e1a0-0000-7000-8000-000000000201"
  auth: Session Cookie
  summary: 删除清单项及其内嵌备用地点

- method: POST
  path: "/api/v1/trip/items/batch-schedule"
  request:
    target_day_id: "0194e1a0-0000-7000-8000-000000000102"
    item_ids:
      - "0194e1a0-0000-7000-8000-000000000201"
      - "0194e1a0-0000-7000-8000-000000000205"
  request_schema:
    target_day_id: "uuid | null（传日程日 UUID 表示批量排入该日；传 null 表示原子清空所选条目排期退回待安排，承接清空当天行程）"
    item_ids: "list[uuid]（1..100 项，操作天然幂等）"
  response:
    code: 0
    msg: ""
    data:
      affected_items:
        - id: "0194e1a0-0000-7000-8000-000000000201"
          day_id: "0194e1a0-0000-7000-8000-000000000102"
          checkout_day_id: null
          estimated_spend:
            amount: 14000
            currency: "JPY"
          version: 3
  auth: Session Cookie（天然幂等）
  summary: 批量将清单项排入指定日程日或传 null 原子清空当天行程

- method: POST
  path: "/api/v1/media"
  request:
    headers:
      Content-Type: "multipart/form-data"
    form:
      file: "<binary image <= 10 MB>"
  response:
    code: 0
    msg: ""
    data:
      id: "0194e1a0-0000-7000-8000-000000000901"
      url: "https://cdn.spotway.app/trip/media.webp?X-Amz-Signature=example"
      mime_type: "image/webp"
      size_bytes: 184320
  response_schema:
    code: "int（0 表示成功；超 10 MB 返回 code=40002 / HTTP 413；非允许图片魔数返回 code=40003 / HTTP 400）"
    msg: "string（成功为空字符串）"
    data.id: "uuid（同行程重复上传同内容按 sha256_hex 自然去重返回既有记录）"
    data.url: "string（本地离线 SigV4 签发的 6 小时有效预签名 GET URL）"
    data.mime_type: "string"
    data.size_bytes: "int"
  auth: Session Cookie（按 (trip_id, sha256_hex) 唯一索引自然去重）
  summary: 零整包缓冲流式上传图片至 S3 兼容对象存储并落库 pending 状态元数据

- method: GET
  path: "/api/v1/media/{mediaId}"
  request: {}
  response:
    status: 302
    headers:
      Location: "https://cdn.spotway.app/trip/media.webp?X-Amz-Signature=short_lived_15m"
      Cache-Control: "private, max-age=300"
  auth: Session Cookie（校验 media_assets.owner_user_id；无权返回 code=20003 / HTTP 403 JSON 错误体）
  summary: 超长会话预签名过期兜底接口：鉴权后 302 重定向至 15 分钟有效对象存储预签名地址（成功无 JSON 响应体）

- method: GET
  path: "/api/v1/places/search"
  request:
    query:
      q: "麺屋 猪一"
      lat: 35.008
      lng: 135.762
      provider: "auto"
  request_schema:
    q: "string(1..120)"
    lat: "float(-90..90) | null（检索偏置纬度）"
    lng: "float(-180..180) | null（检索偏置经度）"
    provider: "enum: auto | amap | google（默认 auto；与原型枚举完全对齐）"
  response:
    code: 0
    msg: ""
    data:
      provider_used: "google"
      candidates:
        - name: "麺屋 猪一"
          address: "京都市下京区惠美须之町 542"
          lat: 35.00192
          lng: 135.76695
          place_id: "ChIJ_example_123"
          timezone: "Asia/Tokyo"
  response_schema:
    code: "int（0 表示成功；全上游不可用返回 code=50001 / HTTP 503）"
    msg: "string（成功为空字符串）"
    data.provider_used: "enum: amap | google（顶层声明本次归属引擎，单条候选不再重复 provider）"
    data.candidates: "list[PlaceCandidateDTO]（已去除运维字段 degraded）"
  auth: Session Cookie（每用户限流 30 次/分钟）
  summary: 代理地点关键词搜索（含跨副本 6 小时共享缓存）并返回 WGS-84 坐标与离线派生时区

- method: GET
  path: "/api/v1/places/reverse"
  request:
    query:
      lat: 35.00192
      lng: 135.76695
      provider: "auto"
  request_schema:
    lat: "float(-90..90)"
    lng: "float(-180..180)"
    provider: "enum: auto | amap | google（默认 auto）"
  response:
    code: 0
    msg: ""
    data:
      name: "麺屋 猪一（寺町通本店）"
      address: "京都市下京区惠美须之町 542"
      lat: 35.00192
      lng: 135.76695
      provider: "google"
      place_id: "ChIJ_example_123"
      timezone: "Asia/Tokyo"
  auth: Session Cookie（每用户限流 30 次/分钟）
  summary: 代理经纬度逆地理编码（4 位小数网格共享缓存 24 小时）并返回地点名称、地址与离线派生时区

- method: GET
  path: "/api/v1/fx-rates"
  request: {}
  response:
    code: 0
    msg: ""
    data:
      rates_to_cny:
        CNY: 1
        JPY: 0.0475
        USD: 7.22
        EUR: 7.82
        HKD: 0.928
        THB: 0.212
        KRW: 0.0052
  response_schema:
    code: "int（0 表示成功）"
    msg: "string（成功为空字符串）"
    data.rates_to_cny: "map[CurrencyCode]number（1 单位原币种折合 CNY 的参考中间价，省略 base_currency 与 source）"
  auth: Session Cookie
  summary: 从进程内 1 小时缓存获取 7 种支持币种的参考中间汇率
```

## ConsumedAPIs
```yaml
- method: POST
  path: "https://github.com/login/oauth/access_token"
  request:
    client_id: "Ov23liExample"
    client_secret: "<GITHUB_CLIENT_SECRET>"
    code: "gho_example_code_123"
  response:
    access_token: "gho_token_example"
    token_type: "bearer"
    scope: "read:user,user:email"
  auth: Client Secret（Accept application/json）
  summary: 用 GitHub OAuth 授权码交换用户访问令牌

- method: GET
  path: "https://api.github.com/user"
  request: {}
  response:
    id: 123456
    login: "linyu-dev"
    name: "林屿"
    email: "linyu@spotway.app"
    avatar_url: "https://avatars.githubusercontent.com/u/123456?v=4"
  auth: Bearer GitHub access_token
  summary: 拉取已授权 GitHub 用户的外部 ID、登录名、昵称与头像地址

- method: GET
  path: "https://api.github.com/user/emails"
  request: {}
  response:
    emails:
      - email: "linyu@spotway.app"
        primary: true
        verified: true
        visibility: "private"
  auth: Bearer GitHub access_token（需 user:email 权限）
  summary: 拉取已授权 GitHub 用户的邮箱列表并筛选 primary 且 verified 的主邮箱（覆盖隐私邮箱隐藏场景）

- method: GET
  path: "https://restapi.amap.com/v3/place/text"
  request:
    query:
      key: "<AMAP_API_KEY>"
      keywords: "西湖"
      offset: 8
      extensions: "base"
  response:
    status: "1"
    pois:
      - id: "B023B08T1N"
        name: "西湖风景名胜区"
        address: "浙江省杭州市西湖区龙井路1号"
        location: "120.148732,30.242785"
  auth: Query 参数 key（AMAP_API_KEY）
  summary: 高德开放平台中国大陆关键词地点检索

- method: GET
  path: "https://restapi.amap.com/v3/geocode/regeo"
  request:
    query:
      key: "<AMAP_API_KEY>"
      location: "120.148732,30.242785"
  response:
    status: "1"
    regeocode:
      formatted_address: "浙江省杭州市西湖区西湖街道"
  auth: Query 参数 key（AMAP_API_KEY）
  summary: 高德开放平台中国大陆坐标逆地理编码

- method: POST
  path: "https://places.googleapis.com/v1/places:searchText"
  request:
    headers:
      X-Goog-Api-Key: "<GOOGLE_PLACES_API_KEY>"
      X-Goog-FieldMask: "places.id,places.displayName,places.formattedAddress,places.location"
    body:
      textQuery: "麺屋 猪一"
      maxResultCount: 8
      locationBias:
        circle:
          center: { latitude: 35.008, longitude: 135.762 }
          radius: 15000.0
  response:
    places:
      - id: "ChIJ_example_123"
        displayName: { text: "麺屋 猪一" }
        formattedAddress: "京都市下京区惠美须之町 542"
        location: { latitude: 35.00192, longitude: 135.76695 }
  auth: 请求头 X-Goog-Api-Key（GOOGLE_PLACES_API_KEY）
  summary: Google Places API New 海外关键词地点检索（高并发生产主引擎）

- method: GET
  path: "https://maps.googleapis.com/maps/api/geocode/json"
  request:
    query:
      latlng: "35.00192,135.76695"
      key: "<GOOGLE_PLACES_API_KEY>"
      language: "zh-CN"
  response:
    status: "OK"
    results:
      - place_id: "ChIJ_example_123"
        formatted_address: "京都市下京区惠美须之町 542"
  auth: Query 参数 key（GOOGLE_PLACES_API_KEY）
  summary: Google Maps Geocoding API 海外坐标逆地理编码

- method: GET
  path: "https://api.frankfurter.dev/v1/latest"
  request:
    query:
      base: "CNY"
      symbols: "JPY,USD,EUR,HKD,THB,KRW"
  response:
    amount: 1
    base: "CNY"
    date: "2026-12-08"
    rates:
      JPY: 21.05
      USD: 0.1385
      EUR: 0.1279
      HKD: 1.0776
      THB: 4.717
      KRW: 192.31
  auth: 公开免鉴权接口
  summary: 拉取以 CNY 为基准的每日公开中间汇率
```

## Data
```yaml
- table: users
  new: true
  columns:
    - { id: "uuid primary key", comment: "用户 UUID 主键" }
    - { email: "varchar(255) not null", comment: "用户全局唯一已验证邮箱（强制小写去空格，CHECK (email = lower(email) AND email <> '')）" }
    - { display_name: "varchar(80) not null", comment: "界面展示昵称" }
    - { avatar_url: "text not null default ''", comment: "用户头像地址，为空时前端展示首字" }
    - { created_at: "timestamptz not null default now()" }
    - { updated_at: "timestamptz not null default now()" }
  indexes:
    - columns: email
      unique: true
      name: uq_users_email

- table: user_identities
  new: true
  columns:
    - { id: "uuid primary key", comment: "第三方身份绑定 UUID 主键" }
    - { user_id: "uuid not null references users(id) on delete cascade", comment: "归属用户 ID" }
    - { provider: "varchar(32) not null", comment: "登录提供商标识（一期为 github，预留 google、apple、email 等扩展）" }
    - { provider_user_id: "varchar(128) not null", comment: "提供商侧全局唯一账号标识（如 GitHub 数字 ID 字符串）" }
    - { provider_login: "varchar(80) not null default ''", comment: "提供商侧登录用户名快照" }
    - { provider_email: "varchar(255) not null default ''", comment: "提供商侧返回的已验证邮箱快照" }
    - { created_at: "timestamptz not null default now()" }
    - { updated_at: "timestamptz not null default now()" }
  indexes:
    - columns: [provider, provider_user_id]
      unique: true
      name: uq_user_identities_provider_uid
    - user_id
  relationships:
    - { column: user_id, references: "users.id", cardinality: many-to-one, note: "一个邮箱唯一用户可绑定多个不同提供商的登录身份" }

- table: user_sessions
  new: true
  columns:
    - { id: "uuid primary key", comment: "会话 UUID 主键" }
    - { user_id: "uuid not null references users(id) on delete cascade", comment: "归属用户 ID" }
    - { token_hash: "char(64) not null", comment: "Cookie 随机令牌的 SHA-256 十六进制哈希" }
    - { expires_at: "timestamptz not null", comment: "会话过期时间（签发后 30 天）" }
    - { revoked_at: "timestamptz", comment: "主动登出吊销时间，为空表示有效" }
    - { created_at: "timestamptz not null default now()" }
  indexes:
    - columns: token_hash
      unique: true
      name: uq_user_sessions_token_hash
    - columns: [user_id, expires_at]
      where: "revoked_at IS NULL"
      name: idx_user_sessions_user_active
    - expires_at
  relationships:
    - { column: user_id, references: "users.id", cardinality: many-to-one, note: "一个用户可同时持有多个设备会话" }

- table: trips
  new: true
  columns:
    - { id: "uuid primary key", comment: "旅行 UUID 主键" }
    - { owner_user_id: "uuid not null references users(id) on delete cascade", comment: "所属用户 ID" }
    - { title: "varchar(120) not null", comment: "旅行名称" }
    - { budget_currency: "varchar(3) not null default 'JPY'", comment: "预算币种兼新建清单项默认币种" }
    - { budget_amount: "numeric(14,2)", comment: "可选旅行目标预算金额，CHECK (budget_amount IS NULL OR budget_amount > 0)" }
    - { start_date: "date", comment: "可选出发日期，用于派生日程公历日期与星期" }
    - { version: "integer not null default 1", comment: "乐观锁版本号" }
    - { created_at: "timestamptz not null default now()" }
    - { updated_at: "timestamptz not null default now()" }
  indexes:
    - columns: owner_user_id
      unique: true
      name: uq_trips_owner_user_id
  relationships:
    - { column: owner_user_id, references: "users.id", cardinality: one-to-one, note: "一期每名用户拥有唯一旅行" }

- table: trip_days
  new: true
  columns:
    - { id: "uuid primary key", comment: "日程日 UUID 主键" }
    - { trip_id: "uuid not null references trips(id) on delete cascade", comment: "所属旅行 ID" }
    - { day_number: "smallint not null", comment: "日程日序号（1 至 30 连续编号；表级约束 uq_trip_days_trip_day_number 设为 DEFERRABLE INITIALLY DEFERRED 以支持单语句重排）" }
    - { theme_title: "varchar(80) not null default ''", comment: "可选当日主题" }
    - { created_at: "timestamptz not null default now()" }
    - { updated_at: "timestamptz not null default now()" }
  indexes:
    - columns: [trip_id, day_number]
      unique: true
      name: uq_trip_days_trip_day_number
  relationships:
    - { column: trip_id, references: "trips.id", cardinality: many-to-one, note: "旅行包含 1 至 30 个日程日" }

- table: trip_items
  new: true
  columns:
    - { id: "uuid primary key", comment: "清单项 UUID 主键（支持客户端可选传入 UUIDv7 实现自然幂等）" }
    - { trip_id: "uuid not null references trips(id) on delete cascade", comment: "所属旅行 ID" }
    - { category: "varchar(16) not null", comment: "不可变类目：shopping、food、attraction、stay、transport" }
    - { name: "varchar(120) not null", comment: "清单项名称" }
    - { day_id: "uuid references trip_days(id) on delete restrict", comment: "归属日程日或住宿入住日，NULL 表示待安排；删日前须在事务内先清理或收窄引用" }
    - { checkout_day_id: "uuid references trip_days(id) on delete restrict", comment: "仅住宿项使用的退房日程日；CHECK (checkout_day_id IS NULL OR day_id IS NOT NULL)" }
    - { main_location: "jsonb", comment: "主地点、酒店位置或出发地（WGS-84 坐标与 IANA 时区），软校验允许为 NULL" }
    - { destination_location: "jsonb", comment: "仅交通项使用的目的地位置" }
    - { open_slots: "jsonb not null default '[]'", comment: "多段固定营业/开放/接待时段数组" }
    - { closed_days: "smallint[] not null default '{}'", comment: "每周固定休息或闭馆星期数组（0 至 6）" }
    - { policy_check_in_time: "varchar(5) not null default ''", comment: "住宿项酒店政策最早入住时刻 HH:MM" }
    - { policy_check_out_time: "varchar(5) not null default ''", comment: "住宿项酒店政策最晚退房时刻 HH:MM" }
    - { planned_start_time: "varchar(5) not null default ''", comment: "计划到达、办理入住或出发时刻 HH:MM" }
    - { planned_end_time: "varchar(5) not null default ''", comment: "计划离开、办理退房或抵达时刻 HH:MM" }
    - { suggested_duration_min: "integer", comment: "计划停留或交通耗时分钟数，住宿项为 NULL" }
    - { rating: "numeric(2,1)", comment: "仅美食项与住宿项支持的参考评分（0.5 至 5.0）" }
    - { per_capita_amount: "numeric(12,2)", comment: "仅美食项与景点项支持的人均调研参考金额（不参与花费汇总）" }
    - { per_capita_currency: "varchar(3)", comment: "人均参考金额原币种" }
    - { estimated_spend_amount: "numeric(14,2)", comment: "清单项预计花费总金额，已安排条目计入旅行与日程日汇总" }
    - { estimated_spend_currency: "varchar(3)", comment: "预计花费原币种" }
    - { stay_spend_mode: "varchar(12)", comment: "仅住宿项使用的计价模式：total 或 nightly" }
    - { stay_nightly_amounts: "jsonb not null default '[]'", comment: "仅住宿项 nightly 模式使用的逐晚房费数组" }
    - { backup_locations: "jsonb not null default '[]'", comment: "仅购物项与美食项支持的内嵌备用地点数组（CHECK 约束非两类目必须为 []）" }
    - { cover_media_id: "uuid", comment: "封面图媒体 ID，逻辑引用 media_assets.id，NULL 即表示无封面图" }
    - { content_blocks: "jsonb not null default '[]'", comment: "块级富文本图文正文数组（局部更新未传时跳过写入避免 TOAST 放大）" }
    - { version: "integer not null default 1", comment: "乐观锁版本号" }
    - { created_at: "timestamptz not null default now()" }
    - { updated_at: "timestamptz not null default now()" }
  indexes:
    - columns: [trip_id, created_at]
      name: idx_trip_items_trip_created
    - columns: [trip_id, day_id]
      where: "day_id IS NOT NULL"
      name: idx_trip_items_trip_scheduled
  relationships:
    - { column: trip_id, references: "trips.id", cardinality: many-to-one, note: "清单项归属唯一旅行" }
    - { column: day_id, references: "trip_days.id", cardinality: many-to-zero-or-one, note: "可空日程日归属（ON DELETE RESTRICT 防止隐式脏置空）" }
    - { column: checkout_day_id, references: "trip_days.id", cardinality: many-to-zero-or-one, note: "住宿退房日（须与 day_id 协同收窄）" }
    - { column: cover_media_id, references: "media_assets.id", cardinality: many-to-zero-or-one, note: "逻辑引用封面图片" }

- table: media_assets
  new: true
  columns:
    - { id: "uuid primary key", comment: "媒体资源 UUID 主键" }
    - { trip_id: "uuid not null references trips(id) on delete cascade", comment: "所属旅行 ID" }
    - { owner_user_id: "uuid not null references users(id) on delete cascade", comment: "上传用户 ID，用于读取鉴权" }
    - { storage_key: "varchar(255) not null", comment: "对象存储内容寻址键（{trip_id}/{sha256_hex}.{ext}）" }
    - { mime_type: "varchar(64) not null", comment: "经前 512 字节魔数校验后的真实 MIME 类型" }
    - { size_bytes: "integer not null", comment: "文件字节数（上限 10,485,760 字节）" }
    - { sha256_hex: "char(64) not null", comment: "文件内容 SHA-256 哈希，配合 trip_id 做自然去重" }
    - { status: "varchar(16) not null default 'pending'", comment: "挂载状态：pending（刚上传未绑定）或 attached（已被条目封面或正文引用）" }
    - { created_at: "timestamptz not null default now()" }
  indexes:
    - columns: storage_key
      unique: true
      name: uq_media_assets_storage_key
    - columns: [trip_id, sha256_hex]
      unique: true
      name: uq_media_assets_trip_sha256
    - columns: created_at
      where: "status = 'pending'"
      name: idx_media_assets_pending_created
    - trip_id
  relationships:
    - { column: trip_id, references: "trips.id", cardinality: many-to-one, note: "媒体归属旅行" }
    - { column: owner_user_id, references: "users.id", cardinality: many-to-one, note: "媒体归属用户" }

- table: fx_rates
  new: true
  columns:
    - { quote_currency: "varchar(3) primary key", comment: "目标原币种代码主键（固定 7 行最新快照）" }
    - { rate_to_cny: "numeric(18,8) not null", comment: "1 单位 quote_currency 折合 CNY 的最新参考汇率" }
    - { source: "varchar(32) not null", comment: "内部审计来源：frankfurter 或 static_fallback（不对外暴露）" }
    - { updated_at: "timestamptz not null default now()", comment: "最近同步更新时间" }

- table: place_cache
  new: true
  columns:
    - { cache_key: "varchar(200) primary key", comment: "UNLOGGED 跨副本共享地理缓存键（search:provider:q:lat2:lng2 或 rev:provider:lat4:lng4）" }
    - { payload: "jsonb not null", comment: "标准化地点检索或逆地理 JSON 结果（含已派生 timezone）" }
    - { expires_at: "timestamptz not null", comment: "缓存过期时间（search 为 6 小时，reverse 为 24 小时）" }
  indexes:
    - expires_at

- name: app-env-config
  kind: env-var
  description: "后端启动、多副本连接池、对象存储与外部适配器所需的环境变量配置"
  variables:
    - { name: HTTP_ADDR, type: string, required: false, description: "HTTP 监听地址，默认 :8080" }
    - { name: DATABASE_URL, type: string, required: true, description: "经 PgBouncer 或直连 PostgreSQL 16 的连接字符串" }
    - { name: PG_POOL_MAX_CONNS, type: int, required: false, description: "单副本 pgxpool 最大连接数，默认 10" }
    - { name: CORS_ALLOWED_ORIGIN, type: string, required: true, description: "允许携带 Cookie 访问的前端源地址" }
    - { name: APP_BASE_URL, type: string, required: true, description: "后端公网回调根地址，用于拼接 GitHub OAuth callback" }
    - { name: FRONTEND_BASE_URL, type: string, required: true, description: "登录成功后重定向的前端根地址" }
    - { name: GITHUB_CLIENT_ID, type: string, required: true, description: "GitHub OAuth App Client ID" }
    - { name: GITHUB_CLIENT_SECRET, type: string, required: true, description: "GitHub OAuth App Client Secret" }
    - { name: OAUTH_STATE_SECRET, type: string, required: true, description: "用于 HMAC-SHA256 签名短期 OAuth state Cookie 的 32 字节密钥" }
    - { name: COOKIE_SECURE, type: bool, required: false, description: "是否设置 Cookie Secure 属性，生产环境设为 true" }
    - { name: S3_ENDPOINT, type: string, required: false, description: "S3 兼容存储端点（阿里云 OSS、腾讯云 COS、七牛云 Kodo、Cloudflare R2 或本地 MinIO）" }
    - { name: S3_PUBLIC_ENDPOINT, type: string, required: false, description: "签发预签名 GET URL 使用的公网或 CDN 域名（国内云服务器上传可走内网 S3_ENDPOINT，对外签发走公网 S3_PUBLIC_ENDPOINT）" }
    - { name: S3_USE_PATH_STYLE, type: bool, required: false, description: "是否启用路径风格访问对象存储；阿里云 OSS 与腾讯云 COS 设为 false（默认，虚拟主机模式），本地 MinIO 设为 true" }
    - { name: S3_REGION, type: string, required: true, description: "对象存储区域代码（如 oss-cn-hangzhou、ap-shanghai 或 auto）" }
    - { name: S3_BUCKET, type: string, required: true, description: "图片对象存储桶名称" }
    - { name: S3_ACCESS_KEY_ID, type: string, required: true, description: "S3 访问密钥 ID" }
    - { name: S3_SECRET_ACCESS_KEY, type: string, required: true, description: "S3 访问密钥 Secret" }
    - { name: AMAP_API_KEY, type: string, required: false, description: "高德 Web 服务 Key，为空时回退海外主引擎" }
    - { name: GOOGLE_PLACES_API_KEY, type: string, required: false, description: "Google Places API New 与 Geocoding API Key，本地无 Key 时开发态降级 Nominatim" }
    - { name: GOOGLE_PLACES_BASE_URL, type: string, required: false, description: "Google Places API New 根地址，默认 https://places.googleapis.com；部署于中国大陆云服务器时配置海外反代地址" }
    - { name: GOOGLE_GEOCODE_BASE_URL, type: string, required: false, description: "Google Geocoding API 根地址，默认 https://maps.googleapis.com；部署于中国大陆云服务器时配置海外反代地址" }

- name: s3-media-bucket
  kind: object-file
  path: "s3://${S3_BUCKET}/{trip_id}/{sha256_hex}.{ext}（阿里云 OSS、腾讯云 COS、七牛云 Kodo、Cloudflare R2、AWS S3 或本地 MinIO）"
  format: binary
  record:
    - { field: storage_key, type: string, description: "由 trip_id、文件 SHA-256 哈希与魔数白名单扩展名组成的内容寻址键" }
    - { field: payload, type: bytes, description: "经前 512 字节 MIME 魔数校验的图片二进制流，单文件不超过 10 MB" }
```

## Risks
```yaml
- risk: "GitHub OAuth 在授权码换取令牌或拉取用户信息时返回 5xx、超时（超过 5 秒）、网络中断，或账号未公开且未验证任何邮箱导致邮箱主键归并失败或面临未验证邮箱劫持风险。"
  severity: High
  mitigation: "github-oauth-adapter 设置 5 秒请求超时与最多 1 次短暂重试，并调用 GET /user/emails 强制筛选 verified=true 的主邮箱（拒绝未验证邮箱自动关联防账号接管）；登录查库优先命中 user_identities (provider, provider_user_id) 再回落 users.email 防止用户后续在 GitHub 改绑邮箱产生重复账号；HMAC 签名 state Cookie 仅 10 分钟有效并在回调立即清除，无已验证邮箱时重定向前端并附带 error=oauth_verified_email_required（业务码 20004），上游异常附带 error=oauth_upstream_failed。"

- risk: "多副本横向扩缩容时 500 名以上并发用户打穿 PostgreSQL 16 默认连接上限，或慢客户端占满 HTTP 工作协程。"
  severity: High
  mitigation: "多副本与 PostgreSQL 16 之间部署 PgBouncer（transaction pooling 模式），单副本连接池通过 PG_POOL_MAX_CONNS 默认收紧至 10；http.Server 配置 ReadTimeout=15s、WriteTimeout=15s 与 IdleTimeout=60s；/api/v1/health 检测数据库异常时返回 503 触发摘流与告警。"

- risk: "Amap Place API 配额耗尽、超时（超过 2.4 秒）或返回非法坐标，导致中国大陆用户无法通过地图选点。"
  severity: Medium
  mitigation: "place-provider-adapter 对 Amap Place API 设置 2.4 秒超时以短于前端 2.6 秒预算，超时或返回非 status=1 时自动降级至 Google Places API 并记录结构化降级日志；坐标转换模块在返回前校验纬度在 -90 至 90 且经度在 -180 至 180 范围内。"

- risk: "Google Places API 在 500 名并发用户 350 毫秒联想输入与拖图逆地理编码下触发配额成本暴涨、中国大陆云服务器直连受阻或短暂 5xx 超时。"
  severity: Medium
  mitigation: "place-provider-adapter 支持通过 GOOGLE_PLACES_BASE_URL 与 GOOGLE_GEOCODE_BASE_URL 指向海外反代或 Cloudflare Worker 解决中国大陆机房连通性；place-service 结合进程内 singleflight 合并同热点回源，并将搜索结果缓存 6 小时、4 位小数网格逆地理结果缓存 24 小时至 UNLOGGED 表 place_cache；http-gateway 对每用户施加 30 次/分钟限流；全上游不可用时返回 code=50001（HTTP 503），前端保留手动地图落点兜底。"

- risk: "Frankfurter API 定时同步超时或网络不可达，或多副本同时触发同步造成上游惊群与数据库锁竞争。"
  severity: Low
  mitigation: "fx-provider-adapter 设置 5 秒超时与 2 次指数退避重试（2 秒、6 秒），校验 6 个外币汇率均为正数后覆盖 7 行 fx_rates 快照表；同步任务通过兼容 PgBouncer 事务池的 pg_try_advisory_xact_lock 租约（或独立单实例 CronJob）实现全集群单副本执行，失败时继续服务进程内 1 小时缓存、数据库最近快照或静态兜底汇率。"

- risk: "S3 Object Storage 上传超时、网络抖动或写库事务回滚导致孤儿对象残留，或大文件上传与 500 并发画廊读图耗尽 API 内存与带宽。"
  severity: High
  mitigation: "media-service 通过 http.MaxBytesReader(10MB)、前 512 字节魔数校验与 io.TeeReader 流式上传 S3 Object Storage，将单次上传常驻堆内存压至 64 KB 量级；写库失败立即触发 ObjectStore.Delete 补偿，首屏经离线 SigV4 签发 media_urls 卸载全部读图流量；后台单点任务按 media_assets.status='pending' 部分索引以 LIMIT 1000 分批清理超 24 小时未挂载对象。"

- risk: "多副本后台清理任务（孤儿媒体、过期 user_sessions、过期 place_cache）并发执行引发锁竞争，或会话级咨询锁在 PgBouncer transaction pooling 下泄漏。"
  severity: Medium
  mitigation: "禁止在 PgBouncer transaction pooling 连接上使用会话级 pg_try_advisory_lock；生产环境将分批清理（每批 LIMIT 1000）抽离为独立单实例 CronJob，或通过直连池与事务级 pg_try_advisory_xact_lock 租约限定全集群同一时刻仅 1 个副本跑批。"

- risk: "删日或缩天直接触发外键置空会留下 day_id 为 NULL 且 checkout_day_id 非空的损坏住宿项，且重排 day_number 可能撞非延迟唯一约束 23505。"
  severity: High
  mitigation: "trip_items.day_id 与 checkout_day_id 采用 ON DELETE RESTRICT 阻止隐式置空，trip_days 的 uq_trip_days_trip_day_number 设为 DEFERRABLE INITIALLY DEFERRED；trip-service 在同一事务内先按原型规则收窄跨日住宿区间并重算 nightly 房费、退回受影响条目，再删除日程日并单语句重排 day_number，响应回传 affected_items 最新版本号。"

- risk: "高频 150 毫秒失焦自动保存整行重写未变动的 content_blocks 引发 PostgreSQL TOAST 写放大，或两台设备同时编辑同一清单项造成静默覆盖。"
  severity: Medium
  mitigation: "PATCH /api/v1/trip/items/{itemId} 严格按显式传入 JSON 键生成局部列 SQL UPDATE（省略 content_blocks 时不触碰 TOAST 列），并通过 trips.version 与 trip_items.version 乐观锁校验（WHERE id=$1 AND version=$2），冲突返回 code=30002（HTTP 409）提示刷新。"
```

## Implementation
```yaml
change_type: structural
structural_signals:
  - "用 Trip 与 TripItem 聚合根整体替换旧 Guide 与 Spot 脚手架，原有 guides 与 guide_spots 表结构与领域职责已失效"
  - "引入认证域（GitHub OAuth 2.0 无状态防重放）、媒体存储域（S3 兼容对象存储流式上传与离线预签名）与地理汇率域三个独立限界上下文，并按 500 并发多副本架构重构数据契约与响应信封"
phases:
  - name: "数据迁移、配置与旧脚手架替换"
    steps:
      - id: S1
        file: "backend/migrations/000002_init_trip_planner.up.sql"
        action: "编写建表迁移：DROP TABLE IF EXISTS guide_spots, guides；新建持久化表 users（UNIQUE(email) 且 CHECK email 小写非空，不含提供商专属列）、user_identities（UNIQUE(provider, provider_user_id) 关联 users）、user_sessions、trips（UNIQUE(owner_user_id) 且 CHECK budget_amount > 0）、trip_days（表级 CONSTRAINT uq_trip_days_trip_day_number UNIQUE(trip_id, day_number) DEFERRABLE INITIALLY DEFERRED）、trip_items（含 backup_locations jsonb 与类目 CHECK、day_id/checkout_day_id ON DELETE RESTRICT 与非孤立 checkout CHECK，去掉 note_summary/cover_hidden/check_in_record）、media_assets（含 UNIQUE(trip_id, sha256_hex) 与 status='pending' 部分索引）、fx_rates（quote_currency 主键 7 行快照），以及 UNLOGGED 表 place_cache"
        why: "以已验证邮箱作为用户主唯一标识并解耦第三方身份绑定以便未来扩展登录方式，同时在数据库层镜像核心聚合不变式并支撑 500 并发多副本运行"
        dependencies: None
        risk: Medium

      - id: S2
        file: "backend/migrations/000002_init_trip_planner.down.sql"
        action: "编写配对回滚迁移：按外键依赖逆序 DROP TABLE IF EXISTS place_cache, fx_rates, media_assets, trip_items, trip_days, trips, user_sessions, user_identities, users"
        why: "遵循 backend/AGENTS.md 成对迁移约定，支持本地开发与 CI 环境安全回滚"
        dependencies: [S1]
        risk: Low

      - id: S3
        file: "backend/internal/infrastructure/config/config.go"
        action: "扩展 Config 结构体与 Load()，读取 PG_POOL_MAX_CONNS（默认 10）、APP_BASE_URL、FRONTEND_BASE_URL、GITHUB_CLIENT_ID、GITHUB_CLIENT_SECRET、OAUTH_STATE_SECRET、COOKIE_SECURE、S3_ENDPOINT、S3_PUBLIC_ENDPOINT、S3_USE_PATH_STYLE（默认 false）、S3_REGION、S3_BUCKET、S3_ACCESS_KEY_ID、S3_SECRET_ACCESS_KEY、AMAP_API_KEY、GOOGLE_PLACES_API_KEY、GOOGLE_PLACES_BASE_URL 与 GOOGLE_GEOCODE_BASE_URL"
        why: "将连接池上限、OAuth 签名密钥、国内云与海外 S3 兼容存储寻址配置及地图反代根地址收口到环境变量，支持无状态多副本与本地 MinIO 切换"
        dependencies: None
        risk: Low

      - id: S4
        file: "backend/go.mod"
        action: "引入 github.com/ringsaturn/tzf、github.com/aws/aws-sdk-go-v2/service/s3（含 config 与 credentials）与 golang.org/x/sync/singleflight，并清理删除 internal/domain/guide、internal/application/guide、internal/infrastructure/persistence/postgres/guide_repository.go、internal/interfaces/http/guide_handler.go 后的无用依赖"
        why: "提供离线时区派生、S3 兼容流式上传与离线 SigV4 签名及缓存回源合并能力，同时移除旧脚手架依赖"
        dependencies: None
        risk: Low

  - name: "GitHub OAuth 2.0 认证与会话中间件"
    steps:
      - id: S5
        file: "backend/internal/domain/auth/entity.go"
        action: "定义 User（含规范化小写非空 Email 值对象）、UserIdentity（Provider、ProviderUserID、ProviderLogin、ProviderEmail）、Session 实体与 RehydrateUser/NewSession 工厂函数，并在 errors.go 声明 ErrInvalidOAuthState、ErrVerifiedEmailRequired、ErrSessionExpired、ErrSessionRevoked、ErrUnauthorized 与 ErrForbidden"
        why: "隔离认证领域不变式（邮箱唯一且小写规范化、多登录提供商绑定解耦、会话 30 天过期、空头像合法），使领域层不依赖数据库与 HTTP 包"
        dependencies: [S4]
        risk: Low

      - id: S6
        file: "backend/internal/domain/auth/repository.go"
        action: "定义 AuthRepository 接口（UpsertUserByOAuthIdentityWithDefaultTrip、FindUserByID、CreateSession、FindActiveSessionByTokenHash、RevokeSessionByTokenHash、PurgeExpiredSessionsBatch）与 OAuthProviderClient 接口"
        why: "通过提供商无关的仓储与 OAuth 抽象约束建档同事务初始化默认行程、邮箱归并绑定与分批过期清理边界，便于未来接入其他登录方式与单测"
        dependencies: [S5]
        risk: Low

      - id: S7
        file: "backend/internal/infrastructure/oauth/github_client.go"
        action: "实现 GitHubClient：ExchangeCode 调用 POST https://github.com/login/oauth/access_token 换取 access_token，FetchUserProfile 调用 GET https://api.github.com/user 拉取 id、login、name、avatar_url，并调用 GET https://api.github.com/user/emails 筛选 primary 且 verified 为 true 的主邮箱（无 primary 则回退首个 verified 邮箱并规范化为小写）；配置 5 秒超时与最多 1 次重试"
        why: "解决 GitHub 隐私邮箱在 /user 接口返回为空的问题，并仅采信已验证邮箱防止跨提供商账号劫持"
        dependencies: [S3, S6]
        risk: Medium

      - id: S8
        file: "backend/internal/infrastructure/persistence/postgres/auth_repository.go"
        action: "基于 pgxpool.Pool 实现 AuthRepository：UpsertUserByOAuthIdentityWithDefaultTrip 在单事务内先查 user_identities (provider, provider_user_id)，未命中时按规范化小写 email 查询或插入 users（ON CONFLICT (email) DO UPDATE）并绑定 user_identities（ON CONFLICT (provider, provider_user_id) DO UPDATE），随后幂等插入默认 3 天 trips（ON CONFLICT (owner_user_id) DO NOTHING）与 trip_days；PurgeExpiredSessionsBatch 按 LIMIT 1000 删除已过期或已吊销会话"
        why: "以邮箱作为用户唯一标识支持未来多登录方式平滑归并，同时优先命中身份绑定防止后续改绑 GitHub 邮箱分裂出重复账号，并维持 GET /api/v1/trip 纯只读"
        dependencies: [S1, S6]
        risk: Medium

      - id: S9
        file: "backend/internal/application/auth/service.go"
        action: "实现 AuthService（StartGitHubLogin、CompleteGitHubCallback、AuthenticateSession、GetCurrentUser、Logout）：用 OAUTH_STATE_SECRET 对 {nonce, redirect_path, exp} 计算 HMAC-SHA256 签名并常量时间验签，校验提供商返回邮箱非空且已验证（否则返回 ErrVerifiedEmailRequired），校验 redirectPath 仅允许站内相对路径"
        why: "彻底移除 oauth_states 表与未鉴权写库面，在多副本无状态下拦截 CSRF 与开放重定向漏洞"
        dependencies: [S6, S7, S8]
        risk: Medium

      - id: S10
        file: "backend/internal/interfaces/http/auth_handler.go"
        action: "实现 AuthHandler 与 RequireSession 中间件：注册 GET /api/v1/auth/github/login、GET /api/v1/auth/github/callback、GET /api/v1/auth/me 与 POST /api/v1/auth/logout，读写 spotway_oauth_state（Max-Age=600、Path=/api/v1/auth/github/callback）与 spotway_session HttpOnly SameSite=Lax Cookie"
        why: "将认证上下文通过 context.Context 注入业务处理器，使除登录与健康检查外全部接口强制鉴权"
        dependencies: [S9, S32]
        risk: Medium

  - name: "旅行与五类清单项核心领域"
    steps:
      - id: S11
        file: "backend/internal/domain/trip/value_object.go"
        action: "定义 CurrencyCode（7 币种校验）、Category（5 类目不可变枚举）、ConfirmedLocation（provider 枚举 amap/google）、BackupLocation（含独立营业时段、休息日与美食评分）、TimeSlot（最多 6 段）、EstimatedSpend（含 StaySpendMode total/nightly 与 nightly_amounts 总和校验，不含无消费方 SplitAmountEvenly）与 PerCapitaCost 值对象"
        why: "将多币种精度、备选地点约束与人均参考价隔离规则收敛在纯领域值对象中，避免无效死代码"
        dependencies: [S4]
        risk: Medium

      - id: S12
        file: "backend/internal/domain/trip/item.go"
        action: "定义 TripItem 实体、NewTripItem（支持可选客户端 UUIDv7 id）、ApplyPatch（三态显式局部字段更新并锁定 category 不可变，跨类目返回 ErrCategoryImmutable）与软校验排期及 TruncateStayForRemovedDays 区间收窄逻辑"
        why: "强制执行薄公共底座加三种时空原型不变式，防止跨类目状态破坏与删日留下孤立住宿退房日"
        dependencies: [S11]
        risk: High

      - id: S13
        file: "backend/internal/domain/trip/trip.go"
        action: "定义 Trip 与 TripDay 聚合根、NewDefaultTrip（3 天空行程）、ApplyPartialUpdate（支持局部更新名称、正数 budget_amount > 0、出发日期与 1 至 30 天 days_count 扩缩容）与 RemoveDay（至少保留 1 天并计算受影响日程日集合）"
        why: "由聚合根集中管控行程天数扩缩容与预算正数约束，合并新增日程日入口并杜绝 0 天或超 30 天状态"
        dependencies: [S11]
        risk: Medium

      - id: S14
        file: "backend/internal/domain/trip/repository.go"
        action: "定义 TripRepository（LoadTripAggregateReadOnly、UpdateTripWithDayChanges、UpdateDayTheme、DeleteDayAndAdjustItems、CreateItemIdempotent、PatchItemPartialWithOptimisticLock、DeleteItem、BatchScheduleItems）接口"
        why: "明确定义纯只读聚合加载、三态局部列更新、自然幂等插入与删日收窄事务边界，隔离 pgx 细节"
        dependencies: [S12, S13]
        risk: Low

      - id: S15
        file: "backend/internal/infrastructure/persistence/postgres/trip_repository.go"
        action: "基于 pgx/v5 实现 TripRepository：CreateItemIdempotent 执行 INSERT ... ON CONFLICT (id) DO NOTHING 并校验归属同 trip_id（跨行程返回 ErrItemIDConflict），同事务将引用媒体标为 attached；PatchItemPartialWithOptimisticLock 按显式更新字段掩码动态构建 SET 子句（未传 content_blocks 绝不重写 TOAST 列）并校验 WHERE id=$1 AND version=$2；DeleteDayAndAdjustItems 与缩天在单事务内先更新跨日住宿与退回条目再删 trip_days 并重排 day_number"
        why: "以数据库自然主键幂等消除幂等表写放大，消除高频自动保存 TOAST 写放大，并依托 ON DELETE RESTRICT 与 DEFERRABLE 约束杜绝删日脏数据与瞬态 23505"
        dependencies: [S1, S14]
        risk: High

      - id: S16
        file: "backend/internal/application/trip/service.go"
        action: "实现 TripService（GetTripAggregate、UpdateTrip、UpdateDayTheme、DeleteDay、CreateItem、PatchItem、DeleteItem、BatchScheduleItems）：GetTripAggregate 纯只读并批量调用 ObjectStore.PresignGetURL 构造 media_urls；写坐标前调用 TimezoneResolver 派生时区；PatchItem 与缩天/删日/批量排期返回完整规范化 TripItemDTO 或 affected_items"
        why: "向前端返回服务端派生后的权威数据避免二次全量拉取，并将画廊首屏图片读流量全部卸载至对象存储"
        dependencies: [S14, S15, S18, S26]
        risk: Medium

      - id: S17
        file: "backend/internal/interfaces/http/trip_handler.go"
        action: "实现 TripHandler：处理 GET /api/v1/trip、PATCH /api/v1/trip、PATCH /api/v1/trip/days/{dayId}、DELETE /api/v1/trip/days/{dayId}、POST /api/v1/trip/items、PATCH /api/v1/trip/items/{itemId}、DELETE /api/v1/trip/items/{itemId} 与 POST /api/v1/trip/items/batch-schedule（支持 target_day_id 为 null 清空当天），校验请求体大小并输出标准 JSON 信封"
        why: "完整承接前端清单与计划视图的精简 CRUD、主备互换与清空当天交互，消除冗余专用路由"
        dependencies: [S10, S16, S32]
        risk: Medium

  - name: "媒体 S3 兼容流式存储与预签名访问"
    steps:
      - id: S18
        file: "backend/internal/domain/media/asset.go"
        action: "定义 MediaAsset 实体（含 status pending/attached）、ObjectStore 接口（PutStream、PresignGetURL、Delete）、AllowedImageMIME 白名单（image/jpeg、image/png、image/webp、image/gif）与 MaxImageSizeBytes=10485760 常量"
        why: "以流式上传与离线预签名契约抽象对象存储，彻底摆脱多副本不兼容的本地文件接口"
        dependencies: [S4]
        risk: Low

      - id: S19
        file: "backend/internal/infrastructure/storage/s3_store.go"
        action: "实现 S3ObjectStore 满足 ObjectStore 接口：使用 AWS SDK v2 S3 客户端流式 PutObject，支持自定义 S3_ENDPOINT、S3_PUBLIC_ENDPOINT 与 S3_USE_PATH_STYLE（false 适配阿里云 OSS/腾讯云 COS 虚拟主机模式，true 适配本地 MinIO 路径模式）；PresignGetURL 使用本地离线 SigV4 签名（微秒级、零外部网络请求）；Delete 静默忽略 NoSuchKey"
        why: "实现任意多副本横向扩展下的图片强一致共享访问，并将 500 并发画廊读图流量完全卸载出 Go 进程"
        dependencies: [S3, S18]
        risk: Medium

      - id: S20
        file: "backend/internal/infrastructure/persistence/postgres/media_repository.go"
        action: "实现 MediaRepository（CreateOrReuseBySHA256、FindAssetByID、ListTripAssets、MarkAttachedByIDs、ListPendingOrphansBefore、DeleteByIDsBatch）：通过 uq_media_assets_trip_sha256 自然去重，清理仅扫 idx_media_assets_pending_created 部分索引（LIMIT 1000）"
        why: "消除上传重复落库与孤儿清理全表扫 content_blocks JSONB 的 I/O 悬崖"
        dependencies: [S1, S18]
        risk: Low

      - id: S21
        file: "backend/internal/application/media/service.go"
        action: "实现 MediaService（UploadImageStream、PresignMediaRedirect、PurgePendingOrphans）：仅预读前 512 字节调用 http.DetectContentType 校验魔数，再用 io.MultiReader 与 io.TeeReader 边算 SHA-256 边流式上传 S3，写库命中同 sha256 复用既有记录，写库异常立即执行 ObjectStore.Delete 补偿"
        why: "将单次 10 MB 图片上传堆内存占用压至 64 KB 量级，同时防伪造后缀与写库回滚遗留孤儿对象"
        dependencies: [S18, S19, S20]
        risk: Medium

      - id: S22
        file: "backend/internal/interfaces/http/media_handler.go"
        action: "实现 MediaHandler：处理 POST /api/v1/media（http.MaxBytesReader 限制 10 MB，返回含预签名 url、mime_type、size_bytes 的标准 JSON 信封）与 GET /api/v1/media/{mediaId}（校验 owner_user_id 后返回 302 Found 至 15 分钟有效预签名 URL 与 Cache-Control private max-age=300）"
        why: "避免 Go 进程代理图片下行流量并守住跨用户媒体访问权限边界"
        dependencies: [S10, S21, S32]
        risk: Medium

  - name: "地点搜索代理、共享缓存、坐标时区与参考汇率"
    steps:
      - id: S23
        file: "backend/internal/infrastructure/place/coord_transform.go"
        action: "实现 WGS84ToGCJ02、GCJ02ToWGS84 与 IsInMainlandChina(lat, lng) 纯函数，并校验坐标边界（lat 在 -90 至 90、lng 在 -180 至 180）"
        why: "高德返回 GCJ-02 坐标而数据库与海外地图采用 WGS-84，必须在适配器边界完成纠偏避免定位偏移"
        dependencies: [S4]
        risk: Medium

      - id: S24
        file: "backend/internal/infrastructure/place/amap_client.go"
        action: "实现 AmapClient：Search 调用 GET https://restapi.amap.com/v3/place/text，Reverse 调用 GET https://restapi.amap.com/v3/geocode/regeo，设置 2.4 秒超时并将返回坐标经 GCJ02ToWGS84 转为 WGS-84"
        why: "在后端隔离高德 API Key 与坐标系，并用 2.4 秒超时短于前端 2.6 秒预算消除无效等待"
        dependencies: [S3, S23]
        risk: Medium

      - id: S25
        file: "backend/internal/infrastructure/place/google_places_client.go"
        action: "实现 GooglePlacesClient：默认调用 POST https://places.googleapis.com/v1/places:searchText 与 GET https://maps.googleapis.com/maps/api/geocode/json，允许通过 GOOGLE_PLACES_BASE_URL 与 GOOGLE_GEOCODE_BASE_URL 覆盖为海外反代根地址，设置 2.4 秒超时；当 GOOGLE_PLACES_API_KEY 为空时仅在本地开发态降级公开 OSM Nominatim"
        why: "替代 1 QPS 限制且禁自动补全的公网 Nominatim，满足 500 并发海外实时选点吞吐并对齐原型 google 枚举"
        dependencies: [S3, S23]
        risk: Medium

      - id: S26
        file: "backend/internal/application/place/service.go"
        action: "实现 PlaceService（SearchPlaces、ReverseGeocode、ResolveTimezoneFromCoords）与 place_cache 仓储读写：初始化 tzf.NewDefaultFinder() 离线查询 IANA 时区；通过 singleflight 与 PostgreSQL UNLOGGED 表 place_cache 缓存搜索（6 小时）与 4 位小数网格逆地理（24 小时）；provider=auto 按偏置坐标选高德或 Google Places，降级仅写结构化日志"
        why: "拦截热门城市与周边拖图重复外部调用，降低商用地图配额消耗并提升 500 并发选点响应速度"
        dependencies: [S1, S23, S24, S25]
        risk: Medium

      - id: S27
        file: "backend/internal/interfaces/http/place_handler.go"
        action: "实现 PlaceHandler：处理 GET /api/v1/places/search 与 GET /api/v1/places/reverse，校验 provider 枚举（auto/amap/google）与经纬度合法范围，search 响应仅在顶层返回 provider_used 且去掉 candidates[].provider 与 degraded，上游均不可用返回 code=50001（HTTP 503）"
        why: "对齐原型字段契约并区分参数错误与上游故障，便于前端保留地图手动落点兜底"
        dependencies: [S10, S26, S32]
        risk: Low

      - id: S28
        file: "backend/internal/infrastructure/fx/frankfurter_client.go"
        action: "实现 FrankfurterClient.FetchLatestCNYRates：调用 GET https://api.frankfurter.dev/v1/latest?base=CNY&symbols=JPY,USD,EUR,HKD,THB,KRW，配置 5 秒超时与 2 次指数退避重试，倒算 1 单位外币折合 CNY 的正数汇率"
        why: "封装外部汇率数据源的超时重试与币种倒算精度校验，防止零值或异常汇率污染快照表"
        dependencies: [S3]
        risk: Low

      - id: S29
        file: "backend/internal/infrastructure/persistence/postgres/fx_repository.go"
        action: "实现 FxRepository（UpsertSnapshotWithXactLock 与 LoadSnapshot）：在事务内通过 pg_try_advisory_xact_lock 争抢同步锁，以 ON CONFLICT (quote_currency) DO UPDATE 覆盖固定 7 行快照表"
        why: "消除历史汇率行无限增长与多副本同步惊群，且事务级咨询锁天然兼容 PgBouncer transaction pooling"
        dependencies: [S1]
        risk: Low

      - id: S30
        file: "backend/internal/application/fx/service.go"
        action: "实现 FxService（GetLatestRates、SyncDailyRates）：内置 7 币种静态兜底汇率与进程内 1 小时内存快照缓存（sync.RWMutex），超 24 小时或启动时通过单飞租约异步触发单副本同步"
        why: "将 500 并发汇率查询对数据库的压力降至接近零，同时在网络隔离或上游停服时保持折算可用"
        dependencies: [S28, S29]
        risk: Low

      - id: S31
        file: "backend/internal/interfaces/http/fx_handler.go"
        action: "实现 FxHandler：处理 GET /api/v1/fx-rates，按标准 JSON 信封返回 data.rates_to_cny（去掉 base_currency 与 source）"
        why: "对外暴露精简的参考汇率契约并遵循领域词表不透出汇率来源与更新时间的约定"
        dependencies: [S10, S30, S32]
        risk: Low

  - name: "标准响应信封、路由装配与多副本运行时硬化"
    steps:
      - id: S32
        file: "backend/internal/interfaces/http/response.go"
        action: "重构响应封装与 writeDomainError：定义 apiResponse{Code int, Msg string, Data any}，成功恒写 code=0 且 msg=''；错误写 data=nil、英文人类可读 msg 与整型业务码（10001 参数错误/400、10002 限流/429、10500 内部错误/500、20001 未登录/401、20002 OAuth state 无效/400、20003 无权限/403、20004 缺少已验证邮箱/400、30001 行程或条目不存在/404、30002 乐观锁冲突/409、30003 类目不可变更/400、30004 领域校验失败/400、30005 条目 ID 跨用户冲突/409、40001 媒体不存在/404、40002 文件超 10 MB/413、40003 非法图片魔数/400、50001 地点上游不可用/503、50002 坐标越界/400）"
        why: "严格落地项目级 {\"code\": int, \"msg\": string, \"data\": ...} 协议，让前端按整型错误码精确定位业务与系统异常"
        dependencies: [S5, S12, S18]
        risk: Low

      - id: S33
        file: "backend/internal/interfaces/http/rate_limiter.go"
        action: "实现按 userID 分桶的令牌桶中间件 WithUserRateLimit(limitPerMin int)，对 /api/v1/places/* 施加 30 次/分钟限制并定期清理空闲桶，超限时通过 writeError 返回 code=10002（HTTP 429）"
        why: "避免单个登录账号的高频输入联想耗尽高德与 Google Places API 上游配额"
        dependencies: [S10, S32]
        risk: Low

      - id: S34
        file: "backend/internal/interfaces/http/router.go"
        action: "重构 NewRouter 装配 HealthHandler、AuthHandler、TripHandler、MediaHandler、PlaceHandler 与 FxHandler 共 17 个业务路由与健康探针；配置 Access-Control-Allow-Credentials: true（不再要求 Idempotency-Key 头）"
        why: "集中管理跨源凭证策略与路由鉴权边界，清理废弃路由与幂等头配置"
        dependencies: [S10, S17, S22, S27, S31, S32, S33]
        risk: Medium

      - id: S35
        file: "backend/cmd/server/main.go"
        action: "重构组合根与可独立执行的清理子命令：配置 pgxpool MaxConns=cfg.PGPoolMaxConns（适配 PgBouncer transaction pooling，开启 QueryExecModeSimpleProtocol 兼容）与 http.Server ReadTimeout=15s、WriteTimeout=15s、IdleTimeout=60s；提供单实例 CronJob 模式（-mode=cleanup）或事务级租约触发的每日分批 LIMIT 1000 清理（pending 孤儿媒体、过期 user_sessions、过期 place_cache）并在 ctx.Done() 优雅退出"
        why: "消除多副本连接池打爆、慢连接耗尽协程与并发跑批竞争，满足 500 并发多副本生产运行标准"
        dependencies: [S34]
        risk: Medium

      - id: S36
        file: "docker-compose.yml"
        action: "更新 postgres 初始化挂载脚本为 ./backend/migrations/000002_init_trip_planner.up.sql，并补充 PgBouncer 与 MinIO 本地开发服务（含默认存储桶初始化）"
        why: "让本地开发环境与生产多副本拓扑（PostgreSQL 16、PgBouncer、S3 兼容存储）保持一致，开箱即用验证预签名上传与读取"
        dependencies: [S1]
        risk: Low
```

## TestingStrategy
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

## SuccessCriteria
- [ ] `cd backend && go test ./... && go build ./cmd/server` 全部通过且零编译警告
- [ ] PostgreSQL 16 执行 `000002_init_trip_planner.up.sql` 与 `.down.sql` 双向迁移均成功
- [ ] 核心领域包 `internal/domain/trip` 与 `internal/domain/auth` 单元测试覆盖率不低于 85%
- [ ] 全部 17 个对外 HTTP 接口与 `{"code": int, "msg": string, "data": ...}` 响应信封及全部整型错误码（`10001` 至 `50002`）通过集成测试验证
- [ ] 500 并发多副本核心能力（S3/MinIO 流式上传与离线预签名 `media_urls`、PgBouncer 事务池兼容、乐观锁 409、客户端 UUIDv7 自然幂等、删日跨日住宿收窄与延迟唯一约束重排、高德 2.4 秒超时降级 Google Places 与 `place_cache` 共享缓存、跨用户媒体隔离 403）均有自动化测试覆盖
- [ ] 旧 `guide` 脚手架目录与路由彻底清理，仓库中不再存在指向 `guides` 或 `guide_spots` 的活跃代码引用
