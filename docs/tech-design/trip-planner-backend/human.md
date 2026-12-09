<!-- AUTO-GENERATED FROM source.md, DO NOT EDIT -->

# 技术方案：SpotWay 旅行规划后端

## 概述
用 `Trip` 与 `TripItem` 领域模型替换现有 `Guide` 脚手架，为 SpotWay 标点旅行一期构建面向 500 名以上并发读写用户、支持多副本水平扩展的后端服务。范围涵盖 GitHub OAuth 2.0（Open Authorization 2.0）无状态防重放登录与 PostgreSQL 会话管理、旅行与五类清单项管理、S3 兼容对象存储流式图片上传与离线预签名直出、商用海外与高德地点搜索代理、坐标离线时区派生以及参考汇率单点同步。所有带响应体的 HTTP 接口严格遵循 `{"code": int, "msg": string, "data": ...}` 契约。

## 需求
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

## 假设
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

## 架构概览
- delete legacy scaffold: 移除 `internal/domain/guide`、`internal/application/guide`、`internal/infrastructure/persistence/postgres/guide_repository.go` 与 `internal/interfaces/http/guide_handler.go`
- new migration: `backend/migrations/000002_init_trip_planner.up.sql` 与 `.down.sql`，删除 `guide_spots`、`guides`，新建 `users`、`user_identities`、`user_sessions`、`trips`、`trip_days`、`trip_items`、`media_assets`、`fx_rates` 共 8 张持久化业务表与 1 张 `UNLOGGED` 地理缓存表 `place_cache`
- new context `auth`: 新增 `internal/domain/auth`、`internal/application/auth`、`internal/infrastructure/oauth/github_client.go` 与 PostgreSQL 仓储，以规范化已验证邮箱作为 `users` 唯一标识并拆出 `user_identities` 支撑多登录方式扩展，采用 HMAC-SHA256 签名短期 Cookie 替代 `oauth_states` 表，并在新用户建档事务内初始化默认 3 天空行程
- new context `trip`: 新增 `internal/domain/trip`、`internal/application/trip` 与 PostgreSQL 仓储，将备用地点内嵌至 `trip_items.backup_locations`，移除 `SwitchCategory` 与 `SplitAmountEvenly`，实现局部字段三态更新、事务内跨日住宿收窄、客户端 UUIDv7 自然幂等与批量排期清空当天
- new context `media`: 新增 `internal/domain/media`、`internal/application/media`、`internal/infrastructure/storage/s3_store.go`，实现 S3 兼容对象存储流式上传、内容哈希自然去重、本地离线 SigV4（Signature Version 4，第四版签名算法）预签名签发与 `pending`/`attached` 媒体挂载状态追踪
- new context `place`: 新增 `internal/application/place`、`internal/infrastructure/place`（高德适配器、Google Places API New 适配器、本地开发无 Key 时 Nominatim 兜底、WGS-84 与 GCJ-02 纠偏及 `tzf` 离线时区派生）与 `place_cache` 共享缓存仓储
- new context `fx`: 新增 `internal/application/fx`、`internal/infrastructure/fx/frankfurter_client.go`、7 行最新快照仓储、进程内 1 小时缓存与兼容 PgBouncer 事务池的单点互斥同步
- modified ingress: 重构 `internal/interfaces/http/router.go`、`response.go` 与 `cmd/server/main.go`，按 `{"code": int, "msg": string, "data": ...}` 封装全部 JSON 响应体并建立整型业务错误码表，补齐 `http.Server` 超时配置、可配置连接池与单点分批后台清理任务

依赖：
- PostgreSQL 16: 主业务关系数据库，存储用户、会话、旅行、日程日、清单项、媒体元信息、参考汇率快照与 `UNLOGGED` 地理缓存
- PgBouncer: 部署于多副本应用与 PostgreSQL 16 之间的事务级连接池（transaction pooling），将多副本连接复用为受控物理连接
- GitHub OAuth: 第三方身份认证服务，负责授权码换取访问令牌与拉取用户公开资料
- Amap Place API: 高德开放平台地点检索与逆地理编码接口，服务中国大陆坐标与中文地点查询
- Google Places API: 商用高并发海外地点检索（Places API New）与逆地理编码（Geocoding API）接口，服务海外地点查询并作为高德超时时的降级来源，支持通过 `GOOGLE_PLACES_BASE_URL` 与 `GOOGLE_GEOCODE_BASE_URL` 接入国内云部署反代（本地开发未配 Key 时可退回 OSM Nominatim）
- Frankfurter API: 欧洲央行公开外汇中间价接口，提供每日最新参考汇率
- S3 Object Storage: S3 兼容对象存储服务（生产支持阿里云 OSS、腾讯云 COS、七牛云 Kodo、Cloudflare R2 与 AWS S3，本地开发用 MinIO），承载图片二进制文件与预签名直出

## 模块设计

### 领域边界图
```mermaid
flowchart TD
  subgraph 接入层__sg [接入层]
    http-gateway
  end
  subgraph 认证域__sg [认证域]
    auth-service
    github-oauth-adapter
  end
  subgraph 行程规划域__sg [行程规划域]
    trip-service
  end
  subgraph 媒体存储域__sg [媒体存储域]
    media-service
    object-store-adapter
  end
  subgraph 地理与汇率域__sg [地理与汇率域]
    place-service
    place-provider-adapter
    fx-service
    fx-provider-adapter
  end
  http-gateway -->|"StartGitHubLogin(redirectPath) +2"| auth-service
  auth-service -->|"写入 HMAC 签名短期 state Cookie 并 302 跳转 GitHub 授权页"| user
  GitHub_OAuth["GitHub OAuth"]
  GitHub_OAuth -->|"GET /api/v1/auth/github/callback?code&state"| http-gateway
  auth-service -->|"ExchangeCode(code)、FetchUserProfile 与 FetchVerifiedPrimaryEmail(accessToken)"| github-oauth-adapter
  github-oauth-adapter -->|"POST /login/oauth/access_token、GET /user 与 GET /user/emails"| GitHub_OAuth
  GitHub_OAuth -->|"返回 access_token、GitHub 用户资料与已验证邮箱列表"| github-oauth-adapter
  github-oauth-adapter -->|"返回含已验证主邮箱的标准化 OAuthIdentityProfile"| auth-service
  auth-service -->|"单事务按身份绑定或已验证 email 归并建档、幂等初始化 3 天空行程并签发 Session Cookie +1"| http-gateway
  http-gateway -->|"清除 state Cookie 并 302 重定向至前端工作台 +7"| user
  http-gateway -->|"SearchPlaces(query, biasLat, biasLng, provider)"| place-service
  place-service -->|"place_cache 未命中时经 singleflight 调用高德或 Google Places 适配器"| place-provider-adapter
  Amap_Place_API["Amap Place API"]
  place-provider-adapter -->|"GET /v3/place/text（中国大陆优先，超时 2.4 秒）"| Amap_Place_API
  Amap_Place_API -->|"返回 GCJ-02 候选地点列表并纠偏至 WGS-84"| place-provider-adapter
  Google_Places_API["Google Places API"]
  place-provider-adapter -->|"POST /v1/places:searchText（海外请求或高德超时降级，超时 2.4 秒）"| Google_Places_API
  Google_Places_API -->|"返回 WGS-84 候选地点列表"| place-provider-adapter
  place-provider-adapter -->|"返回 WGS-84 标准化候选列表"| place-service
  place-service -->|"离线 tzf 填充 timezone 并回填 place_cache 后返回"| http-gateway
  http-gateway -->|"CreateTripItem(userID, cmd) +1"| trip-service
  trip-service -->|"ResolveTimezoneFromCoords(lat, lng)（仅坐标存在时）"| place-service
  place-service -->|"返回 IANA 时区字符串"| trip-service
  trip-service -->|"单事务 ON CONFLICT (id) 写入 trip_items（含 backup_locations）并将引用媒体标为 attached +1"| http-gateway
  trip-service -->|"离线 SigV4 批量签发行程全部 media_assets 预签名地址"| object-store-adapter
  object-store-adapter -->|"返回 media_urls 映射"| trip-service
  http-gateway -->|"UploadImageStream(userID, tripID, limitedReader) +1"| media-service
  media-service -->|"预读前 512 字节校验魔数后经 TeeReader 边算 SHA-256 边 PutStream +1"| object-store-adapter
  S3_Object_Storage["S3 Object Storage"]
  object-store-adapter -->|"流式 PutObject 写入对象存储桶"| S3_Object_Storage
  S3_Object_Storage -->|"返回写入成功"| object-store-adapter
  object-store-adapter -->|"返回 storageKey 与本地离线签发的预签名 URL +1"| media-service
  media-service -->|"按 UNIQUE(trip_id, sha256_hex) 落库 pending 记录并返回媒体元数据与预签名 URL +1"| http-gateway
  fx-service -->|"集群单点选主后触发 FetchLatestCNYRates()"| fx-provider-adapter
  Frankfurter_API["Frankfurter API"]
  fx-provider-adapter -->|"GET /v1/latest?base=CNY&symbols=JPY,USD,EUR,HKD,THB,KRW"| Frankfurter_API
  Frankfurter_API -->|"返回当日基准汇率映射"| fx-provider-adapter
  fx-provider-adapter -->|"返回标准化 rate_to_cny 列表并覆盖 upsert 7 行 fx_rates 快照表"| fx-service
  http-gateway -->|"GetLatestRates()"| fx-service
  fx-service -->|"返回进程内 1 小时缓存或数据库 7 行快照与静态兜底汇率"| http-gateway
```

### 模块交互图
```mermaid
flowchart LR
  user -->|"GET /api/v1/auth/github/login +7"| http-gateway
  http-gateway -->|"StartGitHubLogin(redirectPath) +2"| auth-service
  auth-service -->|"写入 HMAC 签名短期 state Cookie 并 302 跳转 GitHub 授权页"| user
  GitHub_OAuth["GitHub OAuth"]
  user -->|"用户确认授权"| GitHub_OAuth
  GitHub_OAuth -->|"GET /api/v1/auth/github/callback?code&state"| http-gateway
  auth-service -->|"ExchangeCode(code)、FetchUserProfile 与 FetchVerifiedPrimaryEmail(accessToken)"| github-oauth-adapter
  github-oauth-adapter -->|"POST /login/oauth/access_token、GET /user 与 GET /user/emails"| GitHub_OAuth
  GitHub_OAuth -->|"返回 access_token、GitHub 用户资料与已验证邮箱列表"| github-oauth-adapter
  github-oauth-adapter -->|"返回含已验证主邮箱的标准化 OAuthIdentityProfile"| auth-service
  auth-service -->|"单事务按身份绑定或已验证 email 归并建档、幂等初始化 3 天空行程并签发 Session Cookie +1"| http-gateway
  http-gateway -->|"清除 state Cookie 并 302 重定向至前端工作台 +7"| user
  http-gateway -->|"SearchPlaces(query, biasLat, biasLng, provider)"| place-service
  place-service -->|"place_cache 未命中时经 singleflight 调用高德或 Google Places 适配器"| place-provider-adapter
  Amap_Place_API["Amap Place API"]
  place-provider-adapter -->|"GET /v3/place/text（中国大陆优先，超时 2.4 秒）"| Amap_Place_API
  Amap_Place_API -->|"返回 GCJ-02 候选地点列表并纠偏至 WGS-84"| place-provider-adapter
  Google_Places_API["Google Places API"]
  place-provider-adapter -->|"POST /v1/places:searchText（海外请求或高德超时降级，超时 2.4 秒）"| Google_Places_API
  Google_Places_API -->|"返回 WGS-84 候选地点列表"| place-provider-adapter
  place-provider-adapter -->|"返回 WGS-84 标准化候选列表"| place-service
  place-service -->|"离线 tzf 填充 timezone 并回填 place_cache 后返回"| http-gateway
  http-gateway -->|"CreateTripItem(userID, cmd) +1"| trip-service
  trip-service -->|"ResolveTimezoneFromCoords(lat, lng)（仅坐标存在时）"| place-service
  place-service -->|"返回 IANA 时区字符串"| trip-service
  trip-service -->|"单事务 ON CONFLICT (id) 写入 trip_items（含 backup_locations）并将引用媒体标为 attached +1"| http-gateway
  trip-service -->|"离线 SigV4 批量签发行程全部 media_assets 预签名地址"| object-store-adapter
  object-store-adapter -->|"返回 media_urls 映射"| trip-service
  http-gateway -->|"UploadImageStream(userID, tripID, limitedReader) +1"| media-service
  media-service -->|"预读前 512 字节校验魔数后经 TeeReader 边算 SHA-256 边 PutStream +1"| object-store-adapter
  S3_Object_Storage["S3 Object Storage"]
  object-store-adapter -->|"流式 PutObject 写入对象存储桶"| S3_Object_Storage
  S3_Object_Storage -->|"返回写入成功"| object-store-adapter
  object-store-adapter -->|"返回 storageKey 与本地离线签发的预签名 URL +1"| media-service
  media-service -->|"按 UNIQUE(trip_id, sha256_hex) 落库 pending 记录并返回媒体元数据与预签名 URL +1"| http-gateway
  fx-service -->|"集群单点选主后触发 FetchLatestCNYRates()"| fx-provider-adapter
  Frankfurter_API["Frankfurter API"]
  fx-provider-adapter -->|"GET /v1/latest?base=CNY&symbols=JPY,USD,EUR,HKD,THB,KRW"| Frankfurter_API
  Frankfurter_API -->|"返回当日基准汇率映射"| fx-provider-adapter
  fx-provider-adapter -->|"返回标准化 rate_to_cny 列表并覆盖 upsert 7 行 fx_rates 快照表"| fx-service
  http-gateway -->|"GetLatestRates()"| fx-service
  fx-service -->|"返回进程内 1 小时缓存或数据库 7 行快照与静态兜底汇率"| http-gateway
```

### 数据流向图
```mermaid
flowchart LR
  http-gateway -->|reads| user_sessions
  auth-service -->|reads| users
  auth-service -->|reads| user_identities
  auth-service -->|reads| user_sessions
  auth-service -->|reads| app-env-config
  auth-service -->|writes| users
  auth-service -->|writes| user_identities
  auth-service -->|writes| user_sessions
  auth-service -->|writes| trips
  auth-service -->|writes| trip_days
  github-oauth-adapter -->|reads| app-env-config
  trip-service -->|reads| trips
  trip-service -->|reads| trip_days
  trip-service -->|reads| trip_items
  trip-service -->|reads| media_assets
  trip-service -->|writes| trips
  trip-service -->|writes| trip_days
  trip-service -->|writes| trip_items
  trip-service -->|writes| media_assets
  media-service -->|reads| media_assets
  media-service -->|reads| trips
  media-service -->|writes| media_assets
  object-store-adapter -->|reads| app-env-config
  object-store-adapter -->|reads| s3-media-bucket
  object-store-adapter -->|writes| s3-media-bucket
  place-service -->|reads| place_cache
  place-service -->|writes| place_cache
  place-provider-adapter -->|reads| app-env-config
  fx-service -->|reads| fx_rates
  fx-service -->|writes| fx_rates
  fx-provider-adapter -->|reads| app-env-config
  GitHub_OAuth["GitHub OAuth"]
  user -.-> GitHub_OAuth
  GitHub_OAuth -.-> http-gateway
  github-oauth-adapter -.-> GitHub_OAuth
  GitHub_OAuth -.-> github-oauth-adapter
  Amap_Place_API["Amap Place API"]
  place-provider-adapter -.-> Amap_Place_API
  Amap_Place_API -.-> place-provider-adapter
  Google_Places_API["Google Places API"]
  place-provider-adapter -.-> Google_Places_API
  Google_Places_API -.-> place-provider-adapter
  S3_Object_Storage["S3 Object Storage"]
  object-store-adapter -.-> S3_Object_Storage
  S3_Object_Storage -.-> object-store-adapter
  Frankfurter_API["Frankfurter API"]
  fx-provider-adapter -.-> Frankfurter_API
  Frankfurter_API -.-> fx-provider-adapter
```

### 核心链路

**GitHub OAuth 登录、建档与初始化默认行程**
```mermaid
sequenceDiagram
  participant GitHub_OAuth as GitHub OAuth
  user->>http-gateway: GET /api/v1/auth/github/login
  http-gateway->>auth-service: StartGitHubLogin(redirectPath)
  auth-service->>user: 写入 HMAC 签名短期 state Cookie 并 302 跳转 GitHub 授权页
  user->>GitHub_OAuth: 用户确认授权
  GitHub_OAuth->>http-gateway: GET /api/v1/auth/github/callback?code&state
  http-gateway->>auth-service: CompleteGitHubCallback(code, queryState, stateCookie)
  auth-service->>github-oauth-adapter: ExchangeCode(code)、FetchUserProfile 与 FetchVerifiedPrimaryEmail(accessToken)
  github-oauth-adapter->>GitHub_OAuth: POST /login/oauth/access_token、GET /user 与 GET /user/emails
  GitHub_OAuth->>github-oauth-adapter: 返回 access_token、GitHub 用户资料与已验证邮箱列表
  github-oauth-adapter->>auth-service: 返回含已验证主邮箱的标准化 OAuthIdentityProfile
  auth-service->>http-gateway: 单事务按身份绑定或已验证 email 归并建档、幂等初始化 3 天空行程并签发 Session Cookie
  http-gateway->>user: 清除 state Cookie 并 302 重定向至前端工作台
```


**退出登录**
```mermaid
sequenceDiagram
  user->>http-gateway: POST /api/v1/auth/logout
  http-gateway->>auth-service: Logout(sessionTokenHash)
  auth-service->>http-gateway: 标记会话已吊销并返回清除 Cookie 指令
  http-gateway->>user: 200 OK 返回 code=0 响应体并清空 spotway_session Cookie
```


**地点选点代理、共享缓存与离线时区派生**
```mermaid
sequenceDiagram
  participant Amap_Place_API as Amap Place API
  participant Google_Places_API as Google Places API
  user->>http-gateway: GET /api/v1/places/search?q&lat&lng&provider
  http-gateway->>place-service: SearchPlaces(query, biasLat, biasLng, provider)
  place-service->>place-provider-adapter: place_cache 未命中时经 singleflight 调用高德或 Google Places 适配器
  place-provider-adapter->>Amap_Place_API: GET /v3/place/text（中国大陆优先，超时 2.4 秒）
  Amap_Place_API->>place-provider-adapter: 返回 GCJ-02 候选地点列表并纠偏至 WGS-84
  place-provider-adapter->>Google_Places_API: POST /v1/places:searchText（海外请求或高德超时降级，超时 2.4 秒）
  Google_Places_API->>place-provider-adapter: 返回 WGS-84 候选地点列表
  place-provider-adapter->>place-service: 返回 WGS-84 标准化候选列表
  place-service->>http-gateway: 离线 tzf 填充 timezone 并回填 place_cache 后返回
  http-gateway->>user: 200 OK 返回 code=0 候选地点与时区列表
```


**清单项创建、局部更新与首屏预签名读取**
```mermaid
sequenceDiagram
  user->>http-gateway: POST /api/v1/trip/items（可选客户端 UUIDv7 id）
  http-gateway->>trip-service: CreateTripItem(userID, cmd)
  trip-service->>place-service: ResolveTimezoneFromCoords(lat, lng)（仅坐标存在时）
  place-service->>trip-service: 返回 IANA 时区字符串
  trip-service->>http-gateway: 单事务 ON CONFLICT (id) 写入 trip_items（含 backup_locations）并将引用媒体标为 attached
  http-gateway->>user: 201 Created 返回 code=0 完整 TripItemDTO
  user->>http-gateway: GET /api/v1/trip
  http-gateway->>trip-service: GetTripAggregate(userID)
  trip-service->>object-store-adapter: 离线 SigV4 批量签发行程全部 media_assets 预签名地址
  object-store-adapter->>trip-service: 返回 media_urls 映射
  trip-service->>http-gateway: 返回纯只读 trip、days、items 与 media_urls
  http-gateway->>user: 200 OK 返回 code=0 行程全量聚合数据
```


**图片流式上传与 302 预签名兜底访问**
```mermaid
sequenceDiagram
  participant S3_Object_Storage as S3 Object Storage
  user->>http-gateway: POST /api/v1/media（multipart/form-data）
  http-gateway->>media-service: UploadImageStream(userID, tripID, limitedReader)
  media-service->>object-store-adapter: 预读前 512 字节校验魔数后经 TeeReader 边算 SHA-256 边 PutStream
  object-store-adapter->>S3_Object_Storage: 流式 PutObject 写入对象存储桶
  S3_Object_Storage->>object-store-adapter: 返回写入成功
  object-store-adapter->>media-service: 返回 storageKey 与本地离线签发的预签名 URL
  media-service->>http-gateway: 按 UNIQUE(trip_id, sha256_hex) 落库 pending 记录并返回媒体元数据与预签名 URL
  http-gateway->>user: 201 Created 返回 code=0 媒体元数据
  user->>http-gateway: GET /api/v1/media/{mediaId}（超长会话 URL 过期兜底）
  http-gateway->>media-service: PresignMediaRedirect(userID, mediaID)
  media-service->>object-store-adapter: PresignGetURL(storageKey, 15m)
  object-store-adapter->>media-service: 返回 15 分钟有效预签名 GET URL
  media-service->>http-gateway: 返回 302 重定向目标与 private 缓存头
  http-gateway->>user: 302 Found 跳转 S3 Object Storage 直出图片
```


**每日参考汇率单点同步与内存缓存查询**
```mermaid
sequenceDiagram
  participant Frankfurter_API as Frankfurter API
  fx-service->>fx-provider-adapter: 集群单点选主后触发 FetchLatestCNYRates()
  fx-provider-adapter->>Frankfurter_API: GET /v1/latest?base=CNY&symbols=JPY,USD,EUR,HKD,THB,KRW
  Frankfurter_API->>fx-provider-adapter: 返回当日基准汇率映射
  fx-provider-adapter->>fx-service: 返回标准化 rate_to_cny 列表并覆盖 upsert 7 行 fx_rates 快照表
  user->>http-gateway: GET /api/v1/fx-rates
  http-gateway->>fx-service: GetLatestRates()
  fx-service->>http-gateway: 返回进程内 1 小时缓存或数据库 7 行快照与静态兜底汇率
  http-gateway->>user: 200 OK 返回 code=0 含 rates_to_cny 的参考汇率
```

## 暴露的 API

| Method | Path | 鉴权 | 说明 |
|---|---|---|---|
| GET | /api/v1/auth/github/login | 公开 | 签发 HMAC 签名防重放 Cookie 并发起 GitHub OAuth 2.0 授权重定向（无 JSON 响应体） |
| GET | /api/v1/auth/github/callback | 公开（校验 HMAC Cookie 与 query.state 常量时间一致后清除 Cookie） | 完成 GitHub OAuth 回调、建档同事务幂等初始化 3 天空行程并签发 HttpOnly 会话 Cookie（无 JSON 响应体） |
| GET | /api/v1/auth/me | Session Cookie | 获取当前已登录用户基础信息 |
| POST | /api/v1/auth/logout | Session Cookie | 吊销当前用户会话并清除 Cookie |
| GET | /api/v1/trip | Session Cookie | 纯只读获取当前用户唯一旅行全量聚合数据与批量媒体预签名映射 |
| PATCH | /api/v1/trip | Session Cookie | 局部或全量更新旅行设置与行程天数（承接新增与缩减日程日） |
| PATCH | /api/v1/trip/days/{dayId} | Session Cookie | 更新指定日程日的当日主题 |
| DELETE | /api/v1/trip/days/{dayId} | Session Cookie | 删除指定日程日（至少保留 1 天），事务内先收窄跨日住宿并退回条目再重排天数编号 |
| POST | /api/v1/trip/items | Session Cookie（客户端可选 UUIDv7 主键自然幂等） | 创建清单项并按软校验规则入库，同事务标记引用媒体为 attached |
| PATCH | /api/v1/trip/items/{itemId} | Session Cookie | 三态局部列更新清单项并承接主备地点互换，带乐观锁校验（禁止修改 category） |
| DELETE | /api/v1/trip/items/{itemId} | Session Cookie | 删除清单项及其内嵌备用地点 |
| POST | /api/v1/trip/items/batch-schedule | Session Cookie（天然幂等） | 批量将清单项排入指定日程日或传 null 原子清空当天行程 |
| POST | /api/v1/media | Session Cookie（按 (trip_id, sha256_hex) 唯一索引自然去重） | 零整包缓冲流式上传图片至 S3 兼容对象存储并落库 pending 状态元数据 |
| GET | /api/v1/media/{mediaId} | Session Cookie（校验 media_assets.owner_user_id；无权返回 code=20003 / HTTP 403 JSON 错误体） | 超长会话预签名过期兜底接口：鉴权后 302 重定向至 15 分钟有效对象存储预签名地址（成功无 JSON 响应体） |
| GET | /api/v1/places/search | Session Cookie（每用户限流 30 次/分钟） | 代理地点关键词搜索（含跨副本 6 小时共享缓存）并返回 WGS-84 坐标与离线派生时区 |
| GET | /api/v1/places/reverse | Session Cookie（每用户限流 30 次/分钟） | 代理经纬度逆地理编码（4 位小数网格共享缓存 24 小时）并返回地点名称、地址与离线派生时区 |
| GET | /api/v1/fx-rates | Session Cookie | 从进程内 1 小时缓存获取 7 种支持币种的参考中间汇率 |

### GET /api/v1/auth/github/login
**Request**
```json
{
  "query": {
    "redirect": "/"
  }
}
```
**Response**
```json
{
  "status": 302,
  "set_cookie": "spotway_oauth_state=<hmac_signed_payload>; HttpOnly; SameSite=Lax; Path=/api/v1/auth/github/callback; Max-Age=600",
  "location": "https://github.com/login/oauth/authorize?client_id=Ov23liExample&state=random_nonce"
}
```
### GET /api/v1/auth/github/callback
**Request**
```json
{
  "query": {
    "code": "gho_example_code_123",
    "state": "random_nonce"
  }
}
```
**Response**
```json
{
  "status": 302,
  "set_cookie": "spotway_session=<opaque>; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000",
  "location": "http://localhost:3000/"
}
```
### GET /api/v1/auth/me
**Request**
```json
{}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int（0 表示成功；非 0 为业务错误码，如 20001 未登录） |
| `msg` | string（成功为空字符串；失败为英文人类可读提示） |
| `data.id` | uuid |
| `data.display_name` | string |
| `data.email` | string |
| `data.avatar_url` | string（为空时前端降级展示首字头像） |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "id": "0194e1a0-0000-7000-8000-000000000001",
    "display_name": "林屿",
    "email": "linyu@spotway.app",
    "avatar_url": "https://avatars.githubusercontent.com/u/123456?v=4"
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
| `code` | int（0 表示成功） |
| `msg` | string（成功为空字符串） |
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
### GET /api/v1/trip
**Request**
```json
{}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int（0 表示成功） |
| `msg` | string（成功为空字符串） |
| `data.trip.budget_currency` | enum: JPY \| CNY \| USD \| EUR \| HKD \| THB \| KRW |
| `data.trip.budget_amount` | number(>0) \| null |
| `data.trip.start_date` | string(YYYY-MM-DD) \| null |
| `data.days` | list[TripDayDTO] |
| `data.items` | list[TripItemDTO]（不含 cover_hidden 与 check_in_record） |
| `data.media_urls` | map[uuid]string（进程内离线 SigV4 签发的 6 小时有效预签名 GET URL） |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "trip": {
      "id": "0194e1a0-0000-7000-8000-000000000010",
      "title": "京都秋日采买志",
      "budget_currency": "JPY",
      "budget_amount": 200000,
      "start_date": "2026-11-18",
      "version": 3
    },
    "days": [
      {
        "id": "0194e1a0-0000-7000-8000-000000000101",
        "day_number": 1,
        "theme_title": "乌丸御池手帐与户外线"
      }
    ],
    "items": [
      {
        "id": "0194e1a0-0000-7000-8000-000000000201",
        "category": "food",
        "name": "麺屋 猪一",
        "day_id": "0194e1a0-0000-7000-8000-000000000101",
        "rating": 4.8,
        "per_capita": {
          "amount": 1800,
          "currency": "JPY"
        },
        "estimated_spend": {
          "amount": 14000,
          "currency": "JPY"
        },
        "cover_media_id": "0194e1a0-0000-7000-8000-000000000901",
        "backup_locations": [],
        "version": 2
      }
    ],
    "media_urls": {
      "0194e1a0-0000-7000-8000-000000000901": "https://cdn.spotway.app/trip/media.webp?X-Amz-Signature=example"
    }
  }
}
```
### PATCH /api/v1/trip
**Request Schema**
| 字段 | 类型 |
|---|---|
| `title` | string(1..120)（可选；支持局部更新） |
| `budget_currency` | enum: JPY \| CNY \| USD \| EUR \| HKD \| THB \| KRW（可选） |
| `budget_amount` | number(>0) \| null（可选；与原型校验对齐，严禁 0 或负数） |
| `start_date` | string(YYYY-MM-DD) \| null（可选） |
| `days_count` | int(1..30)（可选；传 N+1 即追加日程日替代独立新增日接口；缩减时先事务内收窄跨日住宿并退回被移出条目） |
| `version` | int（必填乐观锁版本号，冲突返回 code=30002 / HTTP 409） |
**Request Example**
```json
{
  "title": "京都深秋五日行",
  "budget_currency": "JPY",
  "budget_amount": 250000,
  "start_date": "2026-11-18",
  "days_count": 5,
  "version": 3
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int（0 表示成功） |
| `msg` | string（成功为空字符串） |
| `data.affected_items` | list[AffectedItemDTO]（缩天时被退回待安排或区间收窄重算房费的清单项最新状态与版本号） |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "trip": {
      "id": "0194e1a0-0000-7000-8000-000000000010",
      "title": "京都深秋五日行",
      "budget_currency": "JPY",
      "budget_amount": 250000,
      "start_date": "2026-11-18",
      "version": 4
    },
    "days": [
      {
        "id": "0194e1a0-0000-7000-8000-000000000101",
        "day_number": 1,
        "theme_title": "乌丸御池手帐与户外线"
      }
    ],
    "affected_items": [
      {
        "id": "0194e1a0-0000-7000-8000-000000000208",
        "day_id": "0194e1a0-0000-7000-8000-000000000101",
        "checkout_day_id": "0194e1a0-0000-7000-8000-000000000103",
        "estimated_spend": {
          "amount": 42000,
          "currency": "JPY",
          "stay_mode": "nightly",
          "nightly_amounts": [
            21000,
            21000
          ]
        },
        "version": 5
      }
    ]
  }
}
```
### PATCH /api/v1/trip/days/{dayId}
**Request**
```json
{
  "theme_title": "四条河原町与锦市场"
}
```
**Response**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "id": "0194e1a0-0000-7000-8000-000000000102",
    "day_number": 2,
    "theme_title": "四条河原町与锦市场"
  }
}
```
### DELETE /api/v1/trip/days/{dayId}
**Request**
```json
{}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int（0 表示成功） |
| `msg` | string（成功为空字符串） |
| `data.affected_items` | list[AffectedItemDTO]（当日退回待安排的非住宿项以及区间收窄并重算房费的跨日住宿项最新权威状态） |
| `data.days` | list[TripDayDTO]（依托 DEFERRABLE 唯一约束单语句重排后的连续日程日列表） |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "deleted_day_id": "0194e1a0-0000-7000-8000-000000000104",
    "affected_items": [
      {
        "id": "0194e1a0-0000-7000-8000-000000000209",
        "day_id": null,
        "checkout_day_id": null,
        "estimated_spend": {
          "amount": 8000,
          "currency": "JPY"
        },
        "version": 4
      }
    ],
    "days": [
      {
        "id": "0194e1a0-0000-7000-8000-000000000101",
        "day_number": 1,
        "theme_title": "乌丸御池手帐与户外线"
      }
    ]
  }
}
```
### POST /api/v1/trip/items
**Request Schema**
| 字段 | 类型 |
|---|---|
| `id` | uuid(UUIDv7)（可选；传既有同行程 ID 经 ON CONFLICT 自然幂等返回现存记录，亦支撑删除条目后的客户端 Undo 重建；跨用户冲突返回 code=30005 / HTTP 409） |
| `category` | enum: shopping \| food \| attraction \| stay \| transport（创建后不可变） |
| `day_id` | uuid \| null（软校验允许 main_location 为 null 时直接排期） |
| `checkout_day_id` | uuid \| null（仅 stay 允许） |
| `main_location` | LocationInput \| null（provider 枚举为 amap \| google） |
| `destination_location` | LocationInput \| null（仅 transport 允许） |
| `open_slots` | list[{start: HH:MM, end: HH:MM}]（最多 6 段） |
| `closed_days` | list[int(0..6)]（仅 shopping/food/attraction） |
| `rating` | number(0.5..5.0) \| null（仅 food/stay） |
| `per_capita` | {amount: number(>=0), currency: CurrencyCode} \| null（仅 food/attraction） |
| `estimated_spend` | {amount: number(>=0), currency: CurrencyCode, stay_mode?: total\|nightly, nightly_amounts?: list[number\|null]} \| null |
| `cover_media_id` | uuid \| null（null 即表示不展示封面图） |
| `backup_locations` | list[BackupLocationInput]（仅 shopping/food，最多 10 处） |
**Request Example**
```json
{
  "id": "0194e1a0-0000-7000-8000-000000000201",
  "category": "food",
  "name": "麺屋 猪一",
  "day_id": "0194e1a0-0000-7000-8000-000000000102",
  "main_location": {
    "name": "麺屋 猪一（寺町通本店）",
    "address": "京都市下京区惠美须之町 542",
    "lat": 35.00192,
    "lng": 135.76695,
    "provider": "google",
    "place_id": "ChIJ_example"
  },
  "open_slots": [
    {
      "start": "11:00",
      "end": "14:30"
    },
    {
      "start": "17:30",
      "end": "21:00"
    }
  ],
  "closed_days": [
    1
  ],
  "planned_start_time": "12:00",
  "planned_end_time": "13:00",
  "suggested_duration_min": 60,
  "rating": 4.8,
  "per_capita": {
    "amount": 1800,
    "currency": "JPY"
  },
  "estimated_spend": {
    "amount": 14000,
    "currency": "JPY"
  },
  "cover_media_id": "0194e1a0-0000-7000-8000-000000000901",
  "backup_locations": [],
  "content_blocks": [
    {
      "id": "blk_1",
      "type": "paragraph",
      "text": "米其林必比登白酱油拉面与烧卖。"
    }
  ]
}
```
**Response**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "id": "0194e1a0-0000-7000-8000-000000000201",
    "category": "food",
    "name": "麺屋 猪一",
    "day_id": "0194e1a0-0000-7000-8000-000000000102",
    "main_location": {
      "name": "麺屋 猪一（寺町通本店）",
      "address": "京都市下京区惠美须之町 542",
      "lat": 35.00192,
      "lng": 135.76695,
      "provider": "google",
      "place_id": "ChIJ_example",
      "timezone": "Asia/Tokyo"
    },
    "backup_locations": [],
    "version": 1,
    "updated_at": "2026-12-08T06:45:00Z"
  }
}
```
### PATCH /api/v1/trip/items/{itemId}
**Request Schema**
| 字段 | 类型 |
|---|---|
| `version` | int（必填乐观锁版本号，冲突返回 code=30002 / HTTP 409） |
| `day_id` | uuid \| null（三态局部更新：缺省不改、传 null 表示移出计划退回待安排） |
| `checkout_day_id` | uuid \| null（仅 stay；三态局部更新） |
| `main_location` | LocationInput \| null（变更坐标时服务端离线重算 timezone；主备互换由此字段与 backup_locations 同包原子提交） |
| `backup_locations` | list[BackupLocationInput]（仅 shopping/food；缺省不改） |
| `estimated_spend` | EstimatedSpendInput \| null（三态局部更新） |
| `per_capita` | PerCapitaInput \| null（仅 food/attraction；三态局部更新） |
| `cover_media_id` | uuid \| null（三态局部更新） |
| `content_blocks` | list[DocBlock]（可选；请求体省略时 SQL 不更新该列，避免 PG TOAST 写放大） |
**Request Example**
```json
{
  "version": 1,
  "name": "麺屋 猪一",
  "day_id": "0194e1a0-0000-7000-8000-000000000102",
  "per_capita": {
    "amount": 2000,
    "currency": "JPY"
  },
  "estimated_spend": {
    "amount": 14000,
    "currency": "JPY"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int（0 表示成功；尝试传不同 category 返回 code=30003 / HTTP 400） |
| `msg` | string（成功为空字符串） |
| `data` | TripItemDTO（返回服务端规范化后的权威视图，含新派生 timezone 与重算花费，避免前端二次拉全量行程） |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "id": "0194e1a0-0000-7000-8000-000000000201",
    "category": "food",
    "name": "麺屋 猪一",
    "day_id": "0194e1a0-0000-7000-8000-000000000102",
    "main_location": {
      "name": "麺屋 猪一（寺町通本店）",
      "address": "京都市下京区惠美须之町 542",
      "lat": 35.00192,
      "lng": 135.76695,
      "provider": "google",
      "place_id": "ChIJ_example",
      "timezone": "Asia/Tokyo"
    },
    "per_capita": {
      "amount": 2000,
      "currency": "JPY"
    },
    "estimated_spend": {
      "amount": 14000,
      "currency": "JPY"
    },
    "backup_locations": [],
    "version": 2,
    "updated_at": "2026-12-08T06:50:00Z"
  }
}
```
### DELETE /api/v1/trip/items/{itemId}
**Request**
```json
{}
```
**Response**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "deleted_item_id": "0194e1a0-0000-7000-8000-000000000201"
  }
}
```
### POST /api/v1/trip/items/batch-schedule
**Request Schema**
| 字段 | 类型 |
|---|---|
| `target_day_id` | uuid \| null（传日程日 UUID 表示批量排入该日；传 null 表示原子清空所选条目排期退回待安排，承接清空当天行程） |
| `item_ids` | list[uuid]（1..100 项，操作天然幂等） |
**Request Example**
```json
{
  "target_day_id": "0194e1a0-0000-7000-8000-000000000102",
  "item_ids": [
    "0194e1a0-0000-7000-8000-000000000201",
    "0194e1a0-0000-7000-8000-000000000205"
  ]
}
```
**Response**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "affected_items": [
      {
        "id": "0194e1a0-0000-7000-8000-000000000201",
        "day_id": "0194e1a0-0000-7000-8000-000000000102",
        "checkout_day_id": null,
        "estimated_spend": {
          "amount": 14000,
          "currency": "JPY"
        },
        "version": 3
      }
    ]
  }
}
```
### POST /api/v1/media
**Request**
```json
{
  "headers": {
    "Content-Type": "multipart/form-data"
  },
  "form": {
    "file": "<binary image <= 10 MB>"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int（0 表示成功；超 10 MB 返回 code=40002 / HTTP 413；非允许图片魔数返回 code=40003 / HTTP 400） |
| `msg` | string（成功为空字符串） |
| `data.id` | uuid（同行程重复上传同内容按 sha256_hex 自然去重返回既有记录） |
| `data.url` | string（本地离线 SigV4 签发的 6 小时有效预签名 GET URL） |
| `data.mime_type` | string |
| `data.size_bytes` | int |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "id": "0194e1a0-0000-7000-8000-000000000901",
    "url": "https://cdn.spotway.app/trip/media.webp?X-Amz-Signature=example",
    "mime_type": "image/webp",
    "size_bytes": 184320
  }
}
```
### GET /api/v1/media/{mediaId}
**Request**
```json
{}
```
**Response**
```json
{
  "status": 302,
  "headers": {
    "Location": "https://cdn.spotway.app/trip/media.webp?X-Amz-Signature=short_lived_15m",
    "Cache-Control": "private, max-age=300"
  }
}
```
### GET /api/v1/places/search
**Request Schema**
| 字段 | 类型 |
|---|---|
| `q` | string(1..120) |
| `lat` | float(-90..90) \| null（检索偏置纬度） |
| `lng` | float(-180..180) \| null（检索偏置经度） |
| `provider` | enum: auto \| amap \| google（默认 auto；与原型枚举完全对齐） |
**Request Example**
```json
{
  "query": {
    "q": "麺屋 猪一",
    "lat": 35.008,
    "lng": 135.762,
    "provider": "auto"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int（0 表示成功；全上游不可用返回 code=50001 / HTTP 503） |
| `msg` | string（成功为空字符串） |
| `data.provider_used` | enum: amap \| google（顶层声明本次归属引擎，单条候选不再重复 provider） |
| `data.candidates` | list[PlaceCandidateDTO]（已去除运维字段 degraded） |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "provider_used": "google",
    "candidates": [
      {
        "name": "麺屋 猪一",
        "address": "京都市下京区惠美须之町 542",
        "lat": 35.00192,
        "lng": 135.76695,
        "place_id": "ChIJ_example_123",
        "timezone": "Asia/Tokyo"
      }
    ]
  }
}
```
### GET /api/v1/places/reverse
**Request Schema**
| 字段 | 类型 |
|---|---|
| `lat` | float(-90..90) |
| `lng` | float(-180..180) |
| `provider` | enum: auto \| amap \| google（默认 auto） |
**Request Example**
```json
{
  "query": {
    "lat": 35.00192,
    "lng": 135.76695,
    "provider": "auto"
  }
}
```
**Response**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "name": "麺屋 猪一（寺町通本店）",
    "address": "京都市下京区惠美须之町 542",
    "lat": 35.00192,
    "lng": 135.76695,
    "provider": "google",
    "place_id": "ChIJ_example_123",
    "timezone": "Asia/Tokyo"
  }
}
```
### GET /api/v1/fx-rates
**Request**
```json
{}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `code` | int（0 表示成功） |
| `msg` | string（成功为空字符串） |
| `data.rates_to_cny` | map[CurrencyCode]number（1 单位原币种折合 CNY 的参考中间价，省略 base_currency 与 source） |
**Response Example**
```json
{
  "code": 0,
  "msg": "",
  "data": {
    "rates_to_cny": {
      "CNY": 1,
      "JPY": 0.0475,
      "USD": 7.22,
      "EUR": 7.82,
      "HKD": 0.928,
      "THB": 0.212,
      "KRW": 0.0052
    }
  }
}
```
## 调用的三方 API

| Method | Path | 鉴权 | 说明 |
|---|---|---|---|
| POST | https://github.com/login/oauth/access_token | Client Secret（Accept application/json） | 用 GitHub OAuth 授权码交换用户访问令牌 |
| GET | https://api.github.com/user | Bearer GitHub access_token | 拉取已授权 GitHub 用户的外部 ID、登录名、昵称与头像地址 |
| GET | https://api.github.com/user/emails | Bearer GitHub access_token（需 user:email 权限） | 拉取已授权 GitHub 用户的邮箱列表并筛选 primary 且 verified 的主邮箱（覆盖隐私邮箱隐藏场景） |
| GET | https://restapi.amap.com/v3/place/text | Query 参数 key（AMAP_API_KEY） | 高德开放平台中国大陆关键词地点检索 |
| GET | https://restapi.amap.com/v3/geocode/regeo | Query 参数 key（AMAP_API_KEY） | 高德开放平台中国大陆坐标逆地理编码 |
| POST | https://places.googleapis.com/v1/places:searchText | 请求头 X-Goog-Api-Key（GOOGLE_PLACES_API_KEY） | Google Places API New 海外关键词地点检索（高并发生产主引擎） |
| GET | https://maps.googleapis.com/maps/api/geocode/json | Query 参数 key（GOOGLE_PLACES_API_KEY） | Google Maps Geocoding API 海外坐标逆地理编码 |
| GET | https://api.frankfurter.dev/v1/latest | 公开免鉴权接口 | 拉取以 CNY 为基准的每日公开中间汇率 |

### POST https://github.com/login/oauth/access_token
**Request**
```json
{
  "client_id": "Ov23liExample",
  "client_secret": "<GITHUB_CLIENT_SECRET>",
  "code": "gho_example_code_123"
}
```
**Response**
```json
{
  "access_token": "gho_token_example",
  "token_type": "bearer",
  "scope": "read:user,user:email"
}
```
### GET https://api.github.com/user
**Request**
```json
{}
```
**Response**
```json
{
  "id": 123456,
  "login": "linyu-dev",
  "name": "林屿",
  "email": "linyu@spotway.app",
  "avatar_url": "https://avatars.githubusercontent.com/u/123456?v=4"
}
```
### GET https://api.github.com/user/emails
**Request**
```json
{}
```
**Response**
```json
{
  "emails": [
    {
      "email": "linyu@spotway.app",
      "primary": true,
      "verified": true,
      "visibility": "private"
    }
  ]
}
```
### GET https://restapi.amap.com/v3/place/text
**Request**
```json
{
  "query": {
    "key": "<AMAP_API_KEY>",
    "keywords": "西湖",
    "offset": 8,
    "extensions": "base"
  }
}
```
**Response**
```json
{
  "status": "1",
  "pois": [
    {
      "id": "B023B08T1N",
      "name": "西湖风景名胜区",
      "address": "浙江省杭州市西湖区龙井路1号",
      "location": "120.148732,30.242785"
    }
  ]
}
```
### GET https://restapi.amap.com/v3/geocode/regeo
**Request**
```json
{
  "query": {
    "key": "<AMAP_API_KEY>",
    "location": "120.148732,30.242785"
  }
}
```
**Response**
```json
{
  "status": "1",
  "regeocode": {
    "formatted_address": "浙江省杭州市西湖区西湖街道"
  }
}
```
### POST https://places.googleapis.com/v1/places:searchText
**Request**
```json
{
  "headers": {
    "X-Goog-Api-Key": "<GOOGLE_PLACES_API_KEY>",
    "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.location"
  },
  "body": {
    "textQuery": "麺屋 猪一",
    "maxResultCount": 8,
    "locationBias": {
      "circle": {
        "center": {
          "latitude": 35.008,
          "longitude": 135.762
        },
        "radius": 15000.0
      }
    }
  }
}
```
**Response**
```json
{
  "places": [
    {
      "id": "ChIJ_example_123",
      "displayName": {
        "text": "麺屋 猪一"
      },
      "formattedAddress": "京都市下京区惠美须之町 542",
      "location": {
        "latitude": 35.00192,
        "longitude": 135.76695
      }
    }
  ]
}
```
### GET https://maps.googleapis.com/maps/api/geocode/json
**Request**
```json
{
  "query": {
    "latlng": "35.00192,135.76695",
    "key": "<GOOGLE_PLACES_API_KEY>",
    "language": "zh-CN"
  }
}
```
**Response**
```json
{
  "status": "OK",
  "results": [
    {
      "place_id": "ChIJ_example_123",
      "formatted_address": "京都市下京区惠美须之町 542"
    }
  ]
}
```
### GET https://api.frankfurter.dev/v1/latest
**Request**
```json
{
  "query": {
    "base": "CNY",
    "symbols": "JPY,USD,EUR,HKD,THB,KRW"
  }
}
```
**Response**
```json
{
  "amount": 1,
  "base": "CNY",
  "date": "2026-12-08",
  "rates": {
    "JPY": 21.05,
    "USD": 0.1385,
    "EUR": 0.1279,
    "HKD": 1.0776,
    "THB": 4.717,
    "KRW": 192.31
  }
}
```
## 数据层

### 表 `users` (新增)
```sql
CREATE TABLE users (
  id uuid primary key,
  email varchar(255) not null,
  display_name varchar(80) not null,
  avatar_url text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
COMMENT ON COLUMN users.id IS '用户 UUID 主键';
COMMENT ON COLUMN users.email IS '用户全局唯一已验证邮箱（强制小写去空格，CHECK (email = lower(email) AND email <> '''')）';
COMMENT ON COLUMN users.display_name IS '界面展示昵称';
COMMENT ON COLUMN users.avatar_url IS '用户头像地址，为空时前端展示首字';
CREATE UNIQUE INDEX uq_users_email ON users (email);
```

### 表 `user_identities` (新增)
```sql
CREATE TABLE user_identities (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  provider varchar(32) not null,
  provider_user_id varchar(128) not null,
  provider_login varchar(80) not null default '',
  provider_email varchar(255) not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
COMMENT ON COLUMN user_identities.id IS '第三方身份绑定 UUID 主键';
COMMENT ON COLUMN user_identities.user_id IS '归属用户 ID';
COMMENT ON COLUMN user_identities.provider IS '登录提供商标识（一期为 github，预留 google、apple、email 等扩展）';
COMMENT ON COLUMN user_identities.provider_user_id IS '提供商侧全局唯一账号标识（如 GitHub 数字 ID 字符串）';
COMMENT ON COLUMN user_identities.provider_login IS '提供商侧登录用户名快照';
COMMENT ON COLUMN user_identities.provider_email IS '提供商侧返回的已验证邮箱快照';
CREATE UNIQUE INDEX uq_user_identities_provider_uid ON user_identities (provider, provider_user_id);
```
索引：`user_id`

### 表 `user_sessions` (新增)
```sql
CREATE TABLE user_sessions (
  id uuid primary key,
  user_id uuid not null references users(id) on delete cascade,
  token_hash char(64) not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
COMMENT ON COLUMN user_sessions.id IS '会话 UUID 主键';
COMMENT ON COLUMN user_sessions.user_id IS '归属用户 ID';
COMMENT ON COLUMN user_sessions.token_hash IS 'Cookie 随机令牌的 SHA-256 十六进制哈希';
COMMENT ON COLUMN user_sessions.expires_at IS '会话过期时间（签发后 30 天）';
COMMENT ON COLUMN user_sessions.revoked_at IS '主动登出吊销时间，为空表示有效';
CREATE UNIQUE INDEX uq_user_sessions_token_hash ON user_sessions (token_hash);
CREATE INDEX idx_user_sessions_user_active ON user_sessions (user_id, expires_at) WHERE revoked_at IS NULL;
```
索引：`expires_at`

### 表 `trips` (新增)
```sql
CREATE TABLE trips (
  id uuid primary key,
  owner_user_id uuid not null references users(id) on delete cascade,
  title varchar(120) not null,
  budget_currency varchar(3) not null default 'JPY',
  budget_amount numeric(14,2),
  start_date date,
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
COMMENT ON COLUMN trips.id IS '旅行 UUID 主键';
COMMENT ON COLUMN trips.owner_user_id IS '所属用户 ID';
COMMENT ON COLUMN trips.title IS '旅行名称';
COMMENT ON COLUMN trips.budget_currency IS '预算币种兼新建清单项默认币种';
COMMENT ON COLUMN trips.budget_amount IS '可选旅行目标预算金额，CHECK (budget_amount IS NULL OR budget_amount > 0)';
COMMENT ON COLUMN trips.start_date IS '可选出发日期，用于派生日程公历日期与星期';
COMMENT ON COLUMN trips.version IS '乐观锁版本号';
CREATE UNIQUE INDEX uq_trips_owner_user_id ON trips (owner_user_id);
```

### 表 `trip_days` (新增)
```sql
CREATE TABLE trip_days (
  id uuid primary key,
  trip_id uuid not null references trips(id) on delete cascade,
  day_number smallint not null,
  theme_title varchar(80) not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
COMMENT ON COLUMN trip_days.id IS '日程日 UUID 主键';
COMMENT ON COLUMN trip_days.trip_id IS '所属旅行 ID';
COMMENT ON COLUMN trip_days.day_number IS '日程日序号（1 至 30 连续编号；表级约束 uq_trip_days_trip_day_number 设为 DEFERRABLE INITIALLY DEFERRED 以支持单语句重排）';
COMMENT ON COLUMN trip_days.theme_title IS '可选当日主题';
CREATE UNIQUE INDEX uq_trip_days_trip_day_number ON trip_days (trip_id, day_number);
```

### 表 `trip_items` (新增)
```sql
CREATE TABLE trip_items (
  id uuid primary key,
  trip_id uuid not null references trips(id) on delete cascade,
  category varchar(16) not null,
  name varchar(120) not null,
  day_id uuid references trip_days(id) on delete restrict,
  checkout_day_id uuid references trip_days(id) on delete restrict,
  main_location jsonb,
  destination_location jsonb,
  open_slots jsonb not null default '[]',
  closed_days smallint[] not null default '{}',
  policy_check_in_time varchar(5) not null default '',
  policy_check_out_time varchar(5) not null default '',
  planned_start_time varchar(5) not null default '',
  planned_end_time varchar(5) not null default '',
  suggested_duration_min integer,
  rating numeric(2,1),
  per_capita_amount numeric(12,2),
  per_capita_currency varchar(3),
  estimated_spend_amount numeric(14,2),
  estimated_spend_currency varchar(3),
  stay_spend_mode varchar(12),
  stay_nightly_amounts jsonb not null default '[]',
  backup_locations jsonb not null default '[]',
  cover_media_id uuid,
  content_blocks jsonb not null default '[]',
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
COMMENT ON COLUMN trip_items.id IS '清单项 UUID 主键（支持客户端可选传入 UUIDv7 实现自然幂等）';
COMMENT ON COLUMN trip_items.trip_id IS '所属旅行 ID';
COMMENT ON COLUMN trip_items.category IS '不可变类目：shopping、food、attraction、stay、transport';
COMMENT ON COLUMN trip_items.name IS '清单项名称';
COMMENT ON COLUMN trip_items.day_id IS '归属日程日或住宿入住日，NULL 表示待安排；删日前须在事务内先清理或收窄引用';
COMMENT ON COLUMN trip_items.checkout_day_id IS '仅住宿项使用的退房日程日；CHECK (checkout_day_id IS NULL OR day_id IS NOT NULL)';
COMMENT ON COLUMN trip_items.main_location IS '主地点、酒店位置或出发地（WGS-84 坐标与 IANA 时区），软校验允许为 NULL';
COMMENT ON COLUMN trip_items.destination_location IS '仅交通项使用的目的地位置';
COMMENT ON COLUMN trip_items.open_slots IS '多段固定营业/开放/接待时段数组';
COMMENT ON COLUMN trip_items.closed_days IS '每周固定休息或闭馆星期数组（0 至 6）';
COMMENT ON COLUMN trip_items.policy_check_in_time IS '住宿项酒店政策最早入住时刻 HH:MM';
COMMENT ON COLUMN trip_items.policy_check_out_time IS '住宿项酒店政策最晚退房时刻 HH:MM';
COMMENT ON COLUMN trip_items.planned_start_time IS '计划到达、办理入住或出发时刻 HH:MM';
COMMENT ON COLUMN trip_items.planned_end_time IS '计划离开、办理退房或抵达时刻 HH:MM';
COMMENT ON COLUMN trip_items.suggested_duration_min IS '计划停留或交通耗时分钟数，住宿项为 NULL';
COMMENT ON COLUMN trip_items.rating IS '仅美食项与住宿项支持的参考评分（0.5 至 5.0）';
COMMENT ON COLUMN trip_items.per_capita_amount IS '仅美食项与景点项支持的人均调研参考金额（不参与花费汇总）';
COMMENT ON COLUMN trip_items.per_capita_currency IS '人均参考金额原币种';
COMMENT ON COLUMN trip_items.estimated_spend_amount IS '清单项预计花费总金额，已安排条目计入旅行与日程日汇总';
COMMENT ON COLUMN trip_items.estimated_spend_currency IS '预计花费原币种';
COMMENT ON COLUMN trip_items.stay_spend_mode IS '仅住宿项使用的计价模式：total 或 nightly';
COMMENT ON COLUMN trip_items.stay_nightly_amounts IS '仅住宿项 nightly 模式使用的逐晚房费数组';
COMMENT ON COLUMN trip_items.backup_locations IS '仅购物项与美食项支持的内嵌备用地点数组（CHECK 约束非两类目必须为 []）';
COMMENT ON COLUMN trip_items.cover_media_id IS '封面图媒体 ID，逻辑引用 media_assets.id，NULL 即表示无封面图';
COMMENT ON COLUMN trip_items.content_blocks IS '块级富文本图文正文数组（局部更新未传时跳过写入避免 TOAST 放大）';
COMMENT ON COLUMN trip_items.version IS '乐观锁版本号';
CREATE INDEX idx_trip_items_trip_created ON trip_items (trip_id, created_at);
CREATE INDEX idx_trip_items_trip_scheduled ON trip_items (trip_id, day_id) WHERE day_id IS NOT NULL;
```

### 表 `media_assets` (新增)
```sql
CREATE TABLE media_assets (
  id uuid primary key,
  trip_id uuid not null references trips(id) on delete cascade,
  owner_user_id uuid not null references users(id) on delete cascade,
  storage_key varchar(255) not null,
  mime_type varchar(64) not null,
  size_bytes integer not null,
  sha256_hex char(64) not null,
  status varchar(16) not null default 'pending',
  created_at timestamptz not null default now()
);
COMMENT ON COLUMN media_assets.id IS '媒体资源 UUID 主键';
COMMENT ON COLUMN media_assets.trip_id IS '所属旅行 ID';
COMMENT ON COLUMN media_assets.owner_user_id IS '上传用户 ID，用于读取鉴权';
COMMENT ON COLUMN media_assets.storage_key IS '对象存储内容寻址键（{trip_id}/{sha256_hex}.{ext}）';
COMMENT ON COLUMN media_assets.mime_type IS '经前 512 字节魔数校验后的真实 MIME 类型';
COMMENT ON COLUMN media_assets.size_bytes IS '文件字节数（上限 10,485,760 字节）';
COMMENT ON COLUMN media_assets.sha256_hex IS '文件内容 SHA-256 哈希，配合 trip_id 做自然去重';
COMMENT ON COLUMN media_assets.status IS '挂载状态：pending（刚上传未绑定）或 attached（已被条目封面或正文引用）';
CREATE UNIQUE INDEX uq_media_assets_storage_key ON media_assets (storage_key);
CREATE UNIQUE INDEX uq_media_assets_trip_sha256 ON media_assets (trip_id, sha256_hex);
CREATE INDEX idx_media_assets_pending_created ON media_assets (created_at) WHERE status = 'pending';
```
索引：`trip_id`

### 表 `fx_rates` (新增)
```sql
CREATE TABLE fx_rates (
  quote_currency varchar(3) primary key,
  rate_to_cny numeric(18,8) not null,
  source varchar(32) not null,
  updated_at timestamptz not null default now()
);
COMMENT ON COLUMN fx_rates.quote_currency IS '目标原币种代码主键（固定 7 行最新快照）';
COMMENT ON COLUMN fx_rates.rate_to_cny IS '1 单位 quote_currency 折合 CNY 的最新参考汇率';
COMMENT ON COLUMN fx_rates.source IS '内部审计来源：frankfurter 或 static_fallback（不对外暴露）';
COMMENT ON COLUMN fx_rates.updated_at IS '最近同步更新时间';
```

### 表 `place_cache` (新增)
```sql
CREATE TABLE place_cache (
  cache_key varchar(200) primary key,
  payload jsonb not null,
  expires_at timestamptz not null
);
COMMENT ON COLUMN place_cache.cache_key IS 'UNLOGGED 跨副本共享地理缓存键（search:provider:q:lat2:lng2 或 rev:provider:lat4:lng4）';
COMMENT ON COLUMN place_cache.payload IS '标准化地点检索或逆地理 JSON 结果（含已派生 timezone）';
COMMENT ON COLUMN place_cache.expires_at IS '缓存过期时间（search 为 6 小时，reverse 为 24 小时）';
```
索引：`expires_at`

### 环境变量 `app-env-config`

后端启动、多副本连接池、对象存储与外部适配器所需的环境变量配置

| 变量名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `HTTP_ADDR` | string | no | HTTP 监听地址，默认 :8080 |
| `DATABASE_URL` | string | yes | 经 PgBouncer 或直连 PostgreSQL 16 的连接字符串 |
| `PG_POOL_MAX_CONNS` | int | no | 单副本 pgxpool 最大连接数，默认 10 |
| `CORS_ALLOWED_ORIGIN` | string | yes | 允许携带 Cookie 访问的前端源地址 |
| `APP_BASE_URL` | string | yes | 后端公网回调根地址，用于拼接 GitHub OAuth callback |
| `FRONTEND_BASE_URL` | string | yes | 登录成功后重定向的前端根地址 |
| `GITHUB_CLIENT_ID` | string | yes | GitHub OAuth App Client ID |
| `GITHUB_CLIENT_SECRET` | string | yes | GitHub OAuth App Client Secret |
| `OAUTH_STATE_SECRET` | string | yes | 用于 HMAC-SHA256 签名短期 OAuth state Cookie 的 32 字节密钥 |
| `COOKIE_SECURE` | bool | no | 是否设置 Cookie Secure 属性，生产环境设为 true |
| `S3_ENDPOINT` | string | no | S3 兼容存储端点（阿里云 OSS、腾讯云 COS、七牛云 Kodo、Cloudflare R2 或本地 MinIO） |
| `S3_PUBLIC_ENDPOINT` | string | no | 签发预签名 GET URL 使用的公网或 CDN 域名（国内云服务器上传可走内网 S3_ENDPOINT，对外签发走公网 S3_PUBLIC_ENDPOINT） |
| `S3_USE_PATH_STYLE` | bool | no | 是否启用路径风格访问对象存储；阿里云 OSS 与腾讯云 COS 设为 false（默认，虚拟主机模式），本地 MinIO 设为 true |
| `S3_REGION` | string | yes | 对象存储区域代码（如 oss-cn-hangzhou、ap-shanghai 或 auto） |
| `S3_BUCKET` | string | yes | 图片对象存储桶名称 |
| `S3_ACCESS_KEY_ID` | string | yes | S3 访问密钥 ID |
| `S3_SECRET_ACCESS_KEY` | string | yes | S3 访问密钥 Secret |
| `AMAP_API_KEY` | string | no | 高德 Web 服务 Key，为空时回退海外主引擎 |
| `GOOGLE_PLACES_API_KEY` | string | no | Google Places API New 与 Geocoding API Key，本地无 Key 时开发态降级 Nominatim |
| `GOOGLE_PLACES_BASE_URL` | string | no | Google Places API New 根地址，默认 https://places.googleapis.com；部署于中国大陆云服务器时配置海外反代地址 |
| `GOOGLE_GEOCODE_BASE_URL` | string | no | Google Geocoding API 根地址，默认 https://maps.googleapis.com；部署于中国大陆云服务器时配置海外反代地址 |

### 文件 `s3-media-bucket`

路径：`s3://${S3_BUCKET}/{trip_id}/{sha256_hex}.{ext}（阿里云 OSS、腾讯云 COS、七牛云 Kodo、Cloudflare R2、AWS S3 或本地 MinIO）`
格式：binary

| 字段 | 类型 | 说明 |
|---|---|---|
| `storage_key` | string | 由 trip_id、文件 SHA-256 哈希与魔数白名单扩展名组成的内容寻址键 |
| `payload` | bytes | 经前 512 字节 MIME 魔数校验的图片二进制流，单文件不超过 10 MB |

### ER 关系
```mermaid
erDiagram
  user_identities }o--|| users : "user_id"
  user_sessions }o--|| users : "user_id"
  trips ||--|| users : "owner_user_id"
  trip_days }o--|| trips : "trip_id"
  trip_items }o--|| trips : "trip_id"
  trip_items }o--o| trip_days : "day_id"
  trip_items }o--o| trip_days : "checkout_day_id"
  trip_items }o--o| media_assets : "cover_media_id"
  media_assets }o--|| trips : "trip_id"
  media_assets }o--|| users : "owner_user_id"
  users {
    uuid id "用户 UUID 主键"
    varchar(255) email "用户全局唯一已验证邮箱（强制小写去空格，CHECK (email = lower(email) AND email <> '')）"
    varchar(80) display_name "界面展示昵称"
    text avatar_url "用户头像地址，为空时前端展示首字"
    timestamptz created_at
    timestamptz updated_at
  }
  user_identities {
    uuid id "第三方身份绑定 UUID 主键"
    uuid user_id "归属用户 ID"
    varchar(32) provider "登录提供商标识（一期为 github，预留 google、apple、email 等扩展）"
    varchar(128) provider_user_id "提供商侧全局唯一账号标识（如 GitHub 数字 ID 字符串）"
    varchar(80) provider_login "提供商侧登录用户名快照"
    varchar(255) provider_email "提供商侧返回的已验证邮箱快照"
    timestamptz created_at
    timestamptz updated_at
  }
  user_sessions {
    uuid id "会话 UUID 主键"
    uuid user_id "归属用户 ID"
    char(64) token_hash "Cookie 随机令牌的 SHA-256 十六进制哈希"
    timestamptz expires_at "会话过期时间（签发后 30 天）"
    timestamptz revoked_at "主动登出吊销时间，为空表示有效"
    timestamptz created_at
  }
  trips {
    uuid id "旅行 UUID 主键"
    uuid owner_user_id "所属用户 ID"
    varchar(120) title "旅行名称"
    varchar(3) budget_currency "预算币种兼新建清单项默认币种"
    numeric budget_amount "可选旅行目标预算金额，CHECK (budget_amount IS NULL OR budget_amount > 0)"
    date start_date "可选出发日期，用于派生日程公历日期与星期"
    integer version "乐观锁版本号"
    timestamptz created_at
    timestamptz updated_at
  }
  trip_days {
    uuid id "日程日 UUID 主键"
    uuid trip_id "所属旅行 ID"
    smallint day_number "日程日序号（1 至 30 连续编号；表级约束 uq_trip_days_trip_day_number 设为 DEFERRABLE INITIALLY DEFERRED 以支持单语句重排）"
    varchar(80) theme_title "可选当日主题"
    timestamptz created_at
    timestamptz updated_at
  }
  trip_items {
    uuid id "清单项 UUID 主键（支持客户端可选传入 UUIDv7 实现自然幂等）"
    uuid trip_id "所属旅行 ID"
    varchar(16) category "不可变类目：shopping、food、attraction、stay、transport"
    varchar(120) name "清单项名称"
    uuid day_id "归属日程日或住宿入住日，NULL 表示待安排；删日前须在事务内先清理或收窄引用"
    uuid checkout_day_id "仅住宿项使用的退房日程日；CHECK (checkout_day_id IS NULL OR day_id IS NOT NULL)"
    jsonb main_location "主地点、酒店位置或出发地（WGS-84 坐标与 IANA 时区），软校验允许为 NULL"
    jsonb destination_location "仅交通项使用的目的地位置"
    jsonb open_slots "多段固定营业/开放/接待时段数组"
    smallint[] closed_days "每周固定休息或闭馆星期数组（0 至 6）"
    varchar(5) policy_check_in_time "住宿项酒店政策最早入住时刻 HH:MM"
    varchar(5) policy_check_out_time "住宿项酒店政策最晚退房时刻 HH:MM"
    varchar(5) planned_start_time "计划到达、办理入住或出发时刻 HH:MM"
    varchar(5) planned_end_time "计划离开、办理退房或抵达时刻 HH:MM"
    integer suggested_duration_min "计划停留或交通耗时分钟数，住宿项为 NULL"
    numeric rating "仅美食项与住宿项支持的参考评分（0.5 至 5.0）"
    numeric per_capita_amount "仅美食项与景点项支持的人均调研参考金额（不参与花费汇总）"
    varchar(3) per_capita_currency "人均参考金额原币种"
    numeric estimated_spend_amount "清单项预计花费总金额，已安排条目计入旅行与日程日汇总"
    varchar(3) estimated_spend_currency "预计花费原币种"
    varchar(12) stay_spend_mode "仅住宿项使用的计价模式：total 或 nightly"
    jsonb stay_nightly_amounts "仅住宿项 nightly 模式使用的逐晚房费数组"
    jsonb backup_locations "仅购物项与美食项支持的内嵌备用地点数组（CHECK 约束非两类目必须为 []）"
    uuid cover_media_id "封面图媒体 ID，逻辑引用 media_assets.id，NULL 即表示无封面图"
    jsonb content_blocks "块级富文本图文正文数组（局部更新未传时跳过写入避免 TOAST 放大）"
    integer version "乐观锁版本号"
    timestamptz created_at
    timestamptz updated_at
  }
  media_assets {
    uuid id "媒体资源 UUID 主键"
    uuid trip_id "所属旅行 ID"
    uuid owner_user_id "上传用户 ID，用于读取鉴权"
    varchar(255) storage_key "对象存储内容寻址键（{trip_id}/{sha256_hex}.{ext}）"
    varchar(64) mime_type "经前 512 字节魔数校验后的真实 MIME 类型"
    integer size_bytes "文件字节数（上限 10,485,760 字节）"
    char(64) sha256_hex "文件内容 SHA-256 哈希，配合 trip_id 做自然去重"
    varchar(16) status "挂载状态：pending（刚上传未绑定）或 attached（已被条目封面或正文引用）"
    timestamptz created_at
  }
  fx_rates {
    varchar(3) quote_currency "目标原币种代码主键（固定 7 行最新快照）"
    numeric rate_to_cny "1 单位 quote_currency 折合 CNY 的最新参考汇率"
    varchar(32) source "内部审计来源：frankfurter 或 static_fallback（不对外暴露）"
    timestamptz updated_at "最近同步更新时间"
  }
  place_cache {
    varchar(200) cache_key "UNLOGGED 跨副本共享地理缓存键（search:provider:q:lat2:lng2 或 rev:provider:lat4:lng4）"
    jsonb payload "标准化地点检索或逆地理 JSON 结果（含已派生 timezone）"
    timestamptz expires_at "缓存过期时间（search 为 6 小时，reverse 为 24 小时）"
  }
```

## 风险与对策

| 风险 | 严重度 | 对策 |
|---|---|---|
| GitHub OAuth 在授权码换取令牌或拉取用户信息时返回 5xx、超时（超过 5 秒）、网络中断，或账号未公开且未验证任何邮箱导致邮箱主键归并失败或面临未验证邮箱劫持风险。 | High | github-oauth-adapter 设置 5 秒请求超时与最多 1 次短暂重试，并调用 GET /user/emails 强制筛选 verified=true 的主邮箱（拒绝未验证邮箱自动关联防账号接管）；登录查库优先命中 user_identities (provider, provider_user_id) 再回落 users.email 防止用户后续在 GitHub 改绑邮箱产生重复账号；HMAC 签名 state Cookie 仅 10 分钟有效并在回调立即清除，无已验证邮箱时重定向前端并附带 error=oauth_verified_email_required（业务码 20004），上游异常附带 error=oauth_upstream_failed。 |
| 多副本横向扩缩容时 500 名以上并发用户打穿 PostgreSQL 16 默认连接上限，或慢客户端占满 HTTP 工作协程。 | High | 多副本与 PostgreSQL 16 之间部署 PgBouncer（transaction pooling 模式），单副本连接池通过 PG_POOL_MAX_CONNS 默认收紧至 10；http.Server 配置 ReadTimeout=15s、WriteTimeout=15s 与 IdleTimeout=60s；/api/v1/health 检测数据库异常时返回 503 触发摘流与告警。 |
| Amap Place API 配额耗尽、超时（超过 2.4 秒）或返回非法坐标，导致中国大陆用户无法通过地图选点。 | Medium | place-provider-adapter 对 Amap Place API 设置 2.4 秒超时以短于前端 2.6 秒预算，超时或返回非 status=1 时自动降级至 Google Places API 并记录结构化降级日志；坐标转换模块在返回前校验纬度在 -90 至 90 且经度在 -180 至 180 范围内。 |
| Google Places API 在 500 名并发用户 350 毫秒联想输入与拖图逆地理编码下触发配额成本暴涨、中国大陆云服务器直连受阻或短暂 5xx 超时。 | Medium | place-provider-adapter 支持通过 GOOGLE_PLACES_BASE_URL 与 GOOGLE_GEOCODE_BASE_URL 指向海外反代或 Cloudflare Worker 解决中国大陆机房连通性；place-service 结合进程内 singleflight 合并同热点回源，并将搜索结果缓存 6 小时、4 位小数网格逆地理结果缓存 24 小时至 UNLOGGED 表 place_cache；http-gateway 对每用户施加 30 次/分钟限流；全上游不可用时返回 code=50001（HTTP 503），前端保留手动地图落点兜底。 |
| Frankfurter API 定时同步超时或网络不可达，或多副本同时触发同步造成上游惊群与数据库锁竞争。 | Low | fx-provider-adapter 设置 5 秒超时与 2 次指数退避重试（2 秒、6 秒），校验 6 个外币汇率均为正数后覆盖 7 行 fx_rates 快照表；同步任务通过兼容 PgBouncer 事务池的 pg_try_advisory_xact_lock 租约（或独立单实例 CronJob）实现全集群单副本执行，失败时继续服务进程内 1 小时缓存、数据库最近快照或静态兜底汇率。 |
| S3 Object Storage 上传超时、网络抖动或写库事务回滚导致孤儿对象残留，或大文件上传与 500 并发画廊读图耗尽 API 内存与带宽。 | High | media-service 通过 http.MaxBytesReader(10MB)、前 512 字节魔数校验与 io.TeeReader 流式上传 S3 Object Storage，将单次上传常驻堆内存压至 64 KB 量级；写库失败立即触发 ObjectStore.Delete 补偿，首屏经离线 SigV4 签发 media_urls 卸载全部读图流量；后台单点任务按 media_assets.status='pending' 部分索引以 LIMIT 1000 分批清理超 24 小时未挂载对象。 |
| 多副本后台清理任务（孤儿媒体、过期 user_sessions、过期 place_cache）并发执行引发锁竞争，或会话级咨询锁在 PgBouncer transaction pooling 下泄漏。 | Medium | 禁止在 PgBouncer transaction pooling 连接上使用会话级 pg_try_advisory_lock；生产环境将分批清理（每批 LIMIT 1000）抽离为独立单实例 CronJob，或通过直连池与事务级 pg_try_advisory_xact_lock 租约限定全集群同一时刻仅 1 个副本跑批。 |
| 删日或缩天直接触发外键置空会留下 day_id 为 NULL 且 checkout_day_id 非空的损坏住宿项，且重排 day_number 可能撞非延迟唯一约束 23505。 | High | trip_items.day_id 与 checkout_day_id 采用 ON DELETE RESTRICT 阻止隐式置空，trip_days 的 uq_trip_days_trip_day_number 设为 DEFERRABLE INITIALLY DEFERRED；trip-service 在同一事务内先按原型规则收窄跨日住宿区间并重算 nightly 房费、退回受影响条目，再删除日程日并单语句重排 day_number，响应回传 affected_items 最新版本号。 |
| 高频 150 毫秒失焦自动保存整行重写未变动的 content_blocks 引发 PostgreSQL TOAST 写放大，或两台设备同时编辑同一清单项造成静默覆盖。 | Medium | PATCH /api/v1/trip/items/{itemId} 严格按显式传入 JSON 键生成局部列 SQL UPDATE（省略 content_blocks 时不触碰 TOAST 列），并通过 trips.version 与 trip_items.version 乐观锁校验（WHERE id=$1 AND version=$2），冲突返回 code=30002（HTTP 409）提示刷新。 |