# SpotWay 一期开发工单拆解（后端技术方案 + 原型页面树）

本清单将已敲定的后端技术方案（[source.md](../../tech-design/trip-planner-backend/source.md) / [agent.md](../../tech-design/trip-planner-backend/agent.md) 的 `S1`–`S36`）与已定稿的产品原型页面树（分支 `prototype/trip-planner @ 3ab21c9` 下的 `trees/shell/`、`trees/guide/`、`trees/schedule/` 及共享底座）拆解为 **14 张可独立 TDD 交付的垂直切片工单（`T01`–`T14`）**。

---

## 一、工单依赖拓扑与并行路径

```mermaid
flowchart LR
  T01["T01 基建迁移与响应信封"]
  T02["T02 认证域与邮箱唯一建档"]
  T03["T03 地点代理缓存与时区"]
  T04["T04 媒体S3流式与预签名"]
  T05["T05 Trip核心纯领域模型"]
  T06["T06 Trip仓储接口与批量排期"]
  T07["T07 汇率同步路由与运行时硬化"]

  T08["T08 前端测试底座API与领域层"]
  T09["T09 共享控件与动效库"]
  T10["T10 Shell登录顶栏设置与撤回"]
  T11["T11 Guide清单页表格画廊灯箱"]
  T12["T12 Guide编辑抽屉富文本传图"]
  T13["T13 Schedule时间轴排期与地图"]

  T14["T14 全栈联调与双端门禁收口"]

  T01 --> T02
  T01 --> T05
  T01 --> T08
  T02 --> T03
  T02 --> T04
  T02 --> T06
  T03 --> T06
  T04 --> T06
  T05 --> T06
  T03 --> T07
  T04 --> T07
  T06 --> T07

  T08 --> T09
  T08 --> T10
  T09 --> T10
  T09 --> T11
  T10 --> T11
  T09 --> T12
  T10 --> T12
  T09 --> T13
  T10 --> T13
  T12 --> T13

  T07 --> T14
  T11 --> T14
  T12 --> T14
  T13 --> T14
```

- **关键路径**：`T01 → T02 → T03/T04 → T06 → T07 → T14`
- **最大并行度**：`T01` 完成后，**后端 `T02` + `T05`** 与 **前端 `T08`** 可立即并行；`T02` 完成后，**`T03` + `T04`** 可并行；`T10` 完成后，**`T11` + `T12`** 可并行。

---

## 二、全量覆盖映射校验（零遗漏）

### 后端实施步骤映射（36 / 36）

| 工单 | 对应 `agent.md` 步骤 | 覆盖表 / 接口 |
| :--- | :--- | :--- |
| `T01` | `S1`, `S2`, `S3`, `S4`, `S32`, `S36` | 全部 8 张持久表 + 1 张 `UNLOGGED` 表迁移、标准响应信封与 17 个整型错误码、`docker-compose.yml`（PG16 + PgBouncer + MinIO） |
| `T02` | `S5`, `S6`, `S7`, `S8`, `S9`, `S10` | `users`（`email` 唯一）、`user_identities`、`user_sessions`；4 个 `/api/v1/auth/*` 接口 |
| `T03` | `S23`, `S24`, `S25`, `S26`, `S27`, `S33` | `place_cache`；2 个 `/api/v1/places/*` 接口与每用户限流中间件 |
| `T04` | `S18`, `S19`, `S20`, `S21`, `S22` | `media_assets`、`S3ObjectStore`；2 个 `/api/v1/media*` 接口 |
| `T05` | `S11`, `S12`, `S13` | `internal/domain/trip` 全部聚合根、值对象与不变式 |
| `T06` | `S14`, `S15`, `S16`, `S17` | `trips`、`trip_days`、`trip_items`；8 个 `/api/v1/trip*` 接口 |
| `T07` | `S28`, `S29`, `S30`, `S31`, `S34`, `S35` | `fx_rates`；`GET /api/v1/fx-rates`、全路由总装、PgBouncer 与分批清理运行时 |

### 原型页面树映射（100% 对齐 `prototype/trip-planner @ 3ab21c9`）

| 工单 | 原型源路径（`.scratch/trip-planner/prototype/app/src/`） | Next.js 目标落位（`frontend/src/`） |
| :--- | :--- | :--- |
| `T08` | `domain/types.ts`, `domain/helpers.ts`, `lib/timezone.ts`, `lib/richText.ts`, `lib/mapTiles.ts`, `lib/utils.ts`, `theme/theme.css`（替换 `storage/storage.ts` 与 `lib/placeProvider.ts`） | `src/lib/api.ts`, `src/domain/*`, `src/lib/*`, `src/app/globals.css`, `vitest.config.ts` |
| `T09` | `components/*`（19 业务控件）, `components/ui/*`（5）, `components/motion/*`（20）, `lib/hooks/*`（7）, `lib/sounds/*`, `lib/sound.tsx`, `lib/audio-context.ts`, `lib/ease.ts`, `lib/focusable.ts`, `lib/i18n.tsx`, `lib/layers.ts`, `lib/merge-refs.ts`, `lib/presence-gate.tsx`, `lib/scroll-lock.ts`, `lib/touch.ts` | `src/components/*`（复用既有 `src/components/BrandLogo.tsx`）, `src/lib/*` |
| `T10` | `App.tsx`, `trees/shell/AppTopBar.tsx`, `trees/shell/TripEditModal.tsx`, `trees/shell/ConfirmDialog.tsx`, `trees/shell/UndoToastBar.tsx` | `src/app/page.tsx`, `src/features/shell/*` |
| `T11` | `trees/guide/GuidePage.tsx`, `trees/guide/GuideTableView.tsx`, `trees/guide/GuideGalleryView.tsx`, `trees/guide/PhotoLightboxModal.tsx` | `src/features/guide/*` |
| `T12` | `trees/guide/ShoppingDrawer.tsx`, `trees/guide/RichEditableBlock.tsx`, `trees/guide/NotionTableBlock.tsx` | `src/features/guide/*` |
| `T13` | `trees/schedule/SchedulePage.tsx`, `trees/schedule/ScheduleTimeline.tsx`, `trees/schedule/AddStopsModal.tsx`, `trees/schedule/MapPickerModal.tsx`, `trees/schedule/ScheduleRouteMap.tsx`, `trees/schedule/StopCardReader.tsx` | `src/features/schedule/*` |

> 注：原型 `main.tsx` 由 Next.js App Router `src/app/layout.tsx` 与 `src/app/page.tsx` 替代；原型 `data/sampleThumbs.json` 仅为离线演示样例，不迁入生产代码。

---

## 三、后端工单明细（Track B：`T01`–`T07`）

### T01｜后端基建、数据库迁移与标准响应信封骨架
- **建议标签**：`ready-for-agent`, `backend`, `infra`
- **前置依赖**：无
- **关联步骤**：`S1`, `S2`, `S3`, `S4`, `S32`, `S36` + 同步更新 `backend/AGENTS.md` 第 7 行响应契约
- **目标与范围**：
  1. 彻底移除旧脚手架：`internal/domain/guide`、`internal/application/guide`、`internal/infrastructure/persistence/postgres/guide_repository.go`、`internal/interfaces/http/guide_handler.go`。
  2. 编写 `000002_init_trip_planner.{up,down}.sql`：删除 `guide_spots`/`guides`，新建 `users`（`UNIQUE(email)` 且小写非空 `CHECK`，无 GitHub 专属列）、`user_identities`（`UNIQUE(provider, provider_user_id)`）、`user_sessions`、`trips`（`UNIQUE(owner_user_id)`、`CHECK budget_amount > 0`）、`trip_days`（`CONSTRAINT uq_trip_days_trip_day_number UNIQUE(trip_id, day_number) DEFERRABLE INITIALLY DEFERRED`）、`trip_items`（`backup_locations jsonb` + 类目 `CHECK`、`day_id`/`checkout_day_id` 设 `ON DELETE RESTRICT` + 非孤立 checkout `CHECK`，不含 `note_summary`/`cover_hidden`/`check_in_record`）、`media_assets`（`UNIQUE(trip_id, sha256_hex)`、`status` 列与 `WHERE status='pending'` 部分索引）、`fx_rates`（`quote_currency` 主键 7 行快照）以及 `UNLOGGED` 表 `place_cache`。
  3. 扩展 `config.go`（读取 `PG_POOL_MAX_CONNS`、`OAUTH_STATE_SECRET`、`S3_*` 含 `S3_USE_PATH_STYLE`、`AMAP_API_KEY`、`GOOGLE_PLACES_*` 反代根地址）与 `go.mod`（引入 `tzf`、AWS SDK v2 `service/s3`、`singleflight`）。
  4. 重构 `internal/interfaces/http/response.go`：严格实现 `{"code": int, "msg": string, "data": any}`（成功 `code=0, msg=""`，错误 `data=null` + 英文可读 `msg` + `10001`–`50002` 共 17 个整型错误码）；同步更新 `backend/AGENTS.md` 与 `backend/.env.example`。
  5. 更新 `docker-compose.yml` 编排 PostgreSQL 16 + PgBouncer + MinIO（含桶初始化）。
- **TDD 接缝（Seams）**：
  - Seam 1：`internal/interfaces/http` 的 `writeJSON` / `writeError` / `writeDomainError`
    - *Catches*：响应体 JSON 键名、`code=0` 时 `msg` 必为空、17 个错误码与 HTTP 状态码一一映射、非零错误 `data` 为 `null` 且 `msg` 为英文。
    - *Misses*：具体业务 Handler 路由匹配与反序列化。
  - Seam 2：真实 PostgreSQL 16 执行 `.up.sql` / `.down.sql` 迁移测试
    - *Catches*：表外键顺序、大小写邮箱 `CHECK`、负/零预算拦截、`ON DELETE RESTRICT` 拦截孤立住宿、`DEFERRABLE` 单语句重排 `day_number - 1` 不抛 `23505`。
    - *Misses*：应用层 Go SQL 拼接。
- **垂直切片（Red → Green）**：
  1. 响应信封成功态 (`code=0, msg=""`) → 2. 17 个业务错误码映射 → 3. `config.Load()` 默认值与必填校验 → 4. PG16 双向迁移与全部关键 SQL 约束验证。
- **验收标准（DoD）**：`docker compose up -d` 拉起 PG16 + PgBouncer + MinIO；旧 `guide` 引用彻底清零；`cd backend && go test ./...` 全绿。

---

### T02｜认证域：GitHub OAuth 2.0、邮箱唯一建档与无状态防重放会话
- **建议标签**：`ready-for-agent`, `backend`, `auth`
- **前置依赖**：`T01`
- **关联步骤**：`S5`, `S6`, `S7`, `S8`, `S9`, `S10`
- **覆盖接口**：`GET /api/v1/auth/github/login`、`GET /api/v1/auth/github/callback`、`GET /api/v1/auth/me`、`POST /api/v1/auth/logout`
- **目标与范围**：
  1. 领域层定义 `User`（规范化小写非空 `Email`）、`UserIdentity`、`Session` 与领域错误（含 `ErrVerifiedEmailRequired`）。
  2. `github_client.go` 接入 `POST /login/oauth/access_token`、`GET /user`、`GET /user/emails`（仅采信 `verified=true`，优先 `primary=true`），5s 超时 + 1 次重试。
  3. `auth_repository.go` 实现 `UpsertUserByOAuthIdentityWithDefaultTrip`：单事务内先按 `user_identities(provider, provider_user_id)` 查找，未命中再按规范化小写 `users.email` 查找或插入并绑定 `user_identities`，随后幂等插入默认 3 天空行程（`trips` `ON CONFLICT (owner_user_id) DO NOTHING` + `trip_days`）；另实现 `LIMIT 1000` 过期会话分批清理。
  4. `auth/service.go` 用 `OAUTH_STATE_SECRET` 做 HMAC-SHA256 签名短期 `HttpOnly` Cookie 校验 `state`（无 `oauth_states` 表），拦截开放重定向；`auth_handler.go` 与 `RequireSession` 注入用户上下文。
- **TDD 接缝（Seams）**：
  - Seam 1：`AuthService` 公共用例（内存仓储桩 + `httptest.Server` 模拟 GitHub）
    - *Catches*：隐私邮箱回查 `/user/emails`、无已验证邮箱拒登（`20004`）、HMAC state 篡改/过期（`20002`）、开放重定向过滤、登出吊销。
    - *Misses*：PostgreSQL 唯一索引并发竞争。
  - Seam 2：`AuthRepository` + `AuthHandler` 集成测试（真 PG16）
    - *Catches*：同已验证邮箱归并同一 `users.id`、用户后续改绑 GitHub 邮箱不分裂账号、同事务初始化 3 天行程幂等、`Cookie` 属性与未登录 `code=20001`（HTTP 401）。
    - *Misses*：真实公网 GitHub 连通性。
- **垂直切片（Red → Green）**：
  1. `StartGitHubLogin` 签发 HMAC Cookie 与防开放重定向 → 2. `GitHubClient` 拉取 `/user` + `/user/emails` 仅采信已验证主邮箱 → 3. `CompleteGitHubCallback` 验签 + `user_identities`/邮箱归并 + 初始化 3 天行程 → 4. `RequireSession` + `GET /auth/me` + `POST /auth/logout` 吊销校验。
- **验收标准（DoD）**：`internal/domain/auth` 单测覆盖率 ≥ 85%；4 个认证接口集成测试通过。

---

### T03｜地点搜索代理、坐标纠偏、共享地理缓存与离线时区派生
- **建议标签**：`ready-for-agent`, `backend`, `place`
- **前置依赖**：`T01`, `T02`
- **关联步骤**：`S23`, `S24`, `S25`, `S26`, `S27`, `S33`
- **覆盖接口**：`GET /api/v1/places/search`、`GET /api/v1/places/reverse`
- **目标与范围**：
  1. `coord_transform.go`：`WGS84ToGCJ02`、`GCJ02ToWGS84`、`IsInMainlandChina` 与经纬度范围校验（越界返 `50002`）。
  2. `amap_client.go`（国内主源，2.4s 超时，GCJ-02→WGS-84）与 `google_places_client.go`（海外主源 Places API New + Geocoding API，2.4s 超时，支持 `GOOGLE_PLACES_BASE_URL` 与 `GOOGLE_GEOCODE_BASE_URL` 反代，本地无 Key 开发降级 OSM Nominatim）。
  3. `place/service.go`：`tzf.NewDefaultFinder()` 离线派生时区；`singleflight` + PostgreSQL `UNLOGGED` 表 `place_cache`（搜索 6h、4 位小数网格逆地理 24h）；`provider` 枚举严格为 `auto | amap | google`，降级仅记结构化日志。
  4. `place_handler.go`（`search` 顶层返回 `provider_used`，去掉 `candidates[].provider` 与 `degraded`，双上游失败返 `50001`）与 `rate_limiter.go`（每用户 30 次/分钟，超限返 `10002`）。
- **TDD 接缝（Seams）**：
  - Seam 1：`coord_transform` 与 `ResolveTimezoneFromCoords` 纯函数接口
    - *Catches*：往返纠偏误差 `<0.0001°`、国内外边界判定、东京/北京/伦敦时区正确性。
    - *Misses*：HTTP 超时与缓存失效。
  - Seam 2：`PlaceHandler` + `PlaceService`（`httptest` 模拟高德/Google + 真 PG `place_cache`）
    - *Catches*：国内走高德/海外走 Google、高德 2.4s 超时降级、反代 Base URL 覆盖、命中 `place_cache` 零回源、`provider_used` 契约、限流 `10002` 与故障 `50001`。
    - *Misses*：真实第三方配额与公网抖动。
- **垂直切片（Red → Green）**：
  1. 坐标纠偏与离线时区 → 2. 高德 + Google（含自定义反代 URL）适配器 → 3. `place_cache` + `singleflight` 与降级路由 → 4. HTTP 处理器与每用户限流。
- **验收标准（DoD）**：高德超时降级、缓存命中、限流 `429 (10002)` 与坐标越界 `400 (50002)` 全通过。

---

### T04｜媒体域：S3 兼容流式上传、内容去重与离线 SigV4 预签名直出
- **建议标签**：`ready-for-agent`, `backend`, `media`
- **前置依赖**：`T01`, `T02`
- **关联步骤**：`S18`, `S19`, `S20`, `S21`, `S22`
- **覆盖接口**：`POST /api/v1/media`、`GET /api/v1/media/{mediaId}`
- **目标与范围**：
  1. `internal/domain/media`：`MediaAsset`（`pending`/`attached`）、`ObjectStore`（`PutStream`, `PresignGetURL`, `Delete`）、白名单 MIME 与 10MB 限制。
  2. `s3_store.go`：AWS SDK v2 流式上传，支持 `S3_ENDPOINT`（内网上传）、`S3_PUBLIC_ENDPOINT`（公网/CDN 签名）与 `S3_USE_PATH_STYLE`（OSS/COS 为 `false`，MinIO 为 `true`）；本地微秒级离线 SigV4 签发 `PresignGetURL`。
  3. `media_repository.go`：`UNIQUE(trip_id, sha256_hex)` 自然去重、`MarkAttachedByIDs`、`ListPendingOrphansBefore`（仅扫 `status='pending'` 部分索引 `LIMIT 1000`）。
  4. `media/service.go` + `media_handler.go`：`http.MaxBytesReader(10MB)` + 前 512B 魔数检测（非法返 `40003`，超限返 `40002`）+ `io.MultiReader`/`io.TeeReader` 边算 SHA-256 边流式上传 + 写库失败触发 `Delete` 补偿；`GET /media/{id}` 校验 `owner_user_id`（无权返 `20003`）后 `302 Found` 跳转 15 分钟预签名 URL（`Cache-Control: private, max-age=300`）。
- **TDD 接缝（Seams）**：
  - Seam 1：`MediaService`（内存 `ObjectStore` 桩）
    - *Catches*：魔数伪造拦截（`40003`）、超 10MB 拦截（`40002`）、写库异常补偿删对象、跨用户拒访（`20003`）。
    - *Misses*：S3 SigV4 签名与真实对象存储兼容。
  - Seam 2：`S3ObjectStore` + `MediaHandler`（本地 MinIO + 真 PG16）
    - *Catches*：流式上传落桶、重复上传同图去重返回同 ID、签发预签名 URL 可真实 HTTP GET 拉取图片、`302` 响应头正确。
    - *Misses*：云厂商生产 Bucket CORS/CDN 策略。
- **垂直切片（Red → Green）**：
  1. 魔数与大小校验 + 流式哈希上传（桩）→ 2. MinIO `S3ObjectStore`（路径/虚拟主机模式 + 离线 SigV4）→ 3. `CreateOrReuseBySHA256` + 补偿删除 → 4. `POST /media` 与 `GET /media/{id}` 302 鉴权隔离。
- **验收标准（DoD）**：MinIO 集成测试全绿；跨用户读图 `403 (20003)` 与写库回滚补偿删除通过。

---

### T05｜旅行与五类清单项核心领域模型（纯领域单元测试）
- **建议标签**：`ready-for-agent`, `backend`, `domain`
- **前置依赖**：`T01`（纯 Go 领域包，无数据库依赖，可与 `T02`–`T04` 并行）
- **关联步骤**：`S11`, `S12`, `S13`
- **目标与范围**：
  1. `value_object.go`：`CurrencyCode`（7 币种）、不可变 `Category`（5 类目）、`ConfirmedLocation`（`amap|google`）、`BackupLocation`（独立多段营业时间、休息日与美食评分）、`TimeSlot`（最多 6 段）、`EstimatedSpend`（`total`/`nightly` 与逐晚总和校验，不含无消费方 `SplitAmountEvenly`）、`PerCapitaCost`。
  2. `trip.go`：`Trip`、`TripDay`、`NewDefaultTrip`（3 天空行程）、`ApplyPartialUpdate`（名称、正数 `budget_amount > 0`、出发日、局部 `days_count 1..30` 扩缩容）、`RemoveDay`（至少保留 1 天）。
  3. `item.go`：`TripItem`、薄公共底座 + 三种时空原型（点位停留型 / 跨日驻留型 / 点对点位移型）类目互斥不变式、软校验排期（`main_location` 可空入日）、锁定 `category` 不可变（`ErrCategoryImmutable`）、三态局部 Patch 语义、`TruncateStayForRemovedDays`（删入住日/中间日/退房日/单日住宿区间收窄与 `nightly` 房费重算）。
- **TDD 接缝（Seams）**：
  - Seam 1：`internal/domain/trip` 全部导出的构造函数与聚合行为方法
    - *Catches*：五类目互斥字段、不可变类目、正数预算、1–30 天边界、软校验排期、跨日住宿所有删日收窄分支。
    - *Misses*：数据库持久化与 JSON 反序列化三态。
- **垂直切片（Red → Green）**：
  1. `Trip` 局部设置更新与天数扩缩容 → 2. `TripItem` 五类目建项与字段互斥矩阵 → 3. `ApplyPatch` 三态语义与不可变类目拦截 → 4. `TruncateStayForRemovedDays` 跨日住宿收窄与 `nightly` 房费重算。
- **验收标准（DoD）**：`internal/domain/trip` 零外部框架依赖（仅标准库 + `google/uuid`），单测覆盖率 ≥ 85%。

---

### T06｜旅行与清单项持久化、HTTP 处理器与批量排期
- **建议标签**：`ready-for-agent`, `backend`, `trip`
- **前置依赖**：`T02`, `T03`, `T04`, `T05`
- **关联步骤**：`S14`, `S15`, `S16`, `S17`
- **覆盖接口**：`GET /api/v1/trip`、`PATCH /api/v1/trip`、`PATCH /api/v1/trip/days/{dayId}`、`DELETE /api/v1/trip/days/{dayId}`、`POST /api/v1/trip/items`、`PATCH /api/v1/trip/items/{itemId}`、`DELETE /api/v1/trip/items/{itemId}`、`POST /api/v1/trip/items/batch-schedule`
- **目标与范围**：
  1. `trip_repository.go`：纯只读 `LoadTripAggregateReadOnly`；`CreateItemIdempotent`（可选客户端 UUIDv7 `ON CONFLICT (id) DO NOTHING`，跨行程返 `ErrItemIDConflict` / `30005`，同事务把封面与正文引用的 `media_assets` 标为 `attached`）；`PatchItemPartialWithOptimisticLock`（显式更新字段掩码动态拼 `SET`，省略 `content_blocks` 绝不写 TOAST 列，校验 `WHERE id=$1 AND version=$2` 冲突返 `30002`）；缩天/删日单事务先更新住宿收窄与退回非住宿条目再删 `trip_days` 并单语句重排 `day_number`（依赖 `DEFERRABLE` 与 `ON DELETE RESTRICT`）；`BatchScheduleItems` 支持 `target_day_id = nil` 原子清空当天。
  2. `trip/service.go` + `trip_handler.go`：`GET /trip` 单 SQL 查行程媒体并本地离线 SigV4 签发 6h `media_urls`；写坐标前调 `place-service` 派生 `timezone`；`PATCH /items/{id}` 承接主备互换并返回规范化完整 `TripItemDTO`；`PATCH /trip`、`DELETE /days/{id}`、`batch-schedule` 统一回传 `affected_items`。
- **TDD 接缝（Seams）**：
  - Seam 1：`TripHandler` + `TripRepository` 集成测试（真 PG16 + 内存 `ObjectStore` 桩）
    - *Catches*：纯只读 `GET /trip` 返回 `media_urls`、UUIDv7 重复提交自然幂等与跨用户 `30005`、局部 `PATCH` 不修改未传 `content_blocks`、乐观锁 `30002`、跨类目 `30003`、主备互换重算 `timezone`、删中间日住宿收窄无 `23505` 无脏外键、`batch-schedule(null)` 清空当天、媒体挂载状态转 `attached`。
    - *Misses*：前端串行队列竞态。
- **垂直切片（Red → Green）**：
  1. 纯只读 `GET /trip` + `media_urls` → 2. `PATCH /trip` 局部增删天 + `PATCH /days/{id}` → 3. `POST /items` UUIDv7 幂等 + 媒体 `attached` → 4. `PATCH /items/{id}` 三态局部更新 + 乐观锁 + 主备互换 + 禁改类目 → 5. `DELETE /days/{id}` 住宿收窄 + 延迟唯一约束重排 → 6. `DELETE /items/{id}` + `batch-schedule`（排入与 `null` 清空）。
- **验收标准（DoD）**：8 个旅行/清单项接口全套集成测试通过，全部响应严格符合 `{"code", "msg", "data"}`。

---

### T07｜参考汇率单点同步、路由总装与多副本运行时硬化
- **建议标签**：`ready-for-agent`, `backend`, `fx`, `ops`
- **前置依赖**：`T02`, `T03`, `T04`, `T06`
- **关联步骤**：`S28`, `S29`, `S30`, `S31`, `S34`, `S35`
- **覆盖接口**：`GET /api/v1/fx-rates`、`GET /api/v1/health` + 全量 17 路由装配
- **目标与范围**：
  1. `frankfurter_client.go`（5s 超时 + 2 次指数退避重试 + 倒算正数汇率）、`fx_repository.go`（`pg_try_advisory_xact_lock` 事务锁 + `ON CONFLICT (quote_currency) DO UPDATE` 覆盖 7 行快照表）、`fx/service.go`（进程内 1h `sync.RWMutex` 缓存 + 内置 7 币种静态兜底）、`fx_handler.go`（仅返 `data.rates_to_cny`，无 `base_currency`/`source`）。
  2. `router.go` 总装全部 17 个业务路由与 `/api/v1/health`（同样走标准 JSON 信封），配置支持凭证的 CORS（不再需要 `Idempotency-Key` 头）。
  3. `cmd/server/main.go`：配置 `pgxpool` `MaxConns=cfg.PGPoolMaxConns` 与 PgBouncer 兼容模式（`QueryExecModeSimpleProtocol`）、`http.Server` 超时（`ReadTimeout=15s`, `WriteTimeout=15s`, `IdleTimeout=60s`）、优雅停机，并提供单实例 `-mode=cleanup` 清理子命令（`LIMIT 1000` 分批清理超时 `pending` 媒体、过期 `user_sessions`、过期 `place_cache`）。
- **TDD 接缝（Seams）**：
  - Seam 1：`FxService` + `FxHandler`（`httptest` 模拟 Frankfurter + 真 PG16）
    - *Catches*：1h 缓存命中、上游超时/缺失币种回落快照或静态兜底、7 行覆盖无历史堆积。
    - *Misses*：真实公网 Frankfurter 可达性。
  - Seam 2：全路由端到端集成测试（`NewRouter` + 真 PG16 + 本地 MinIO + 模拟 OAuth/Amap/Google/Frankfurter）
    - *Catches*：17 个接口从登录到登出的完整状态流转、健康探针、清理模式分批删除验证。
    - *Misses*：真实浏览器 UI 交互。
- **垂直切片（Red → Green）**：
  1. Frankfurter 客户端与 7 行快照仓储 → 2. 1h 内存缓存 + 静态兜底 + `GET /fx-rates` → 3. `router.go` 总装与 `-mode=cleanup` 分批清理 → 4. 全链路 E2E 集成测试。
- **验收标准（DoD）**：`cd backend && go test ./... && go build ./cmd/server` 全绿且零编译警告。

---

## 四、前端工单明细（Track F：`T08`–`T13`）

### T08｜前端测试基建、协议 API 层与领域纯函数底座
- **建议标签**：`ready-for-agent`, `frontend`, `foundation`
- **前置依赖**：`T01`（响应信封与错误码锁定即可启动，无需等后端全部写完）
- **原型参考**：`domain/types.ts`, `domain/helpers.ts`, `lib/timezone.ts`, `lib/richText.ts`, `lib/mapTiles.ts`, `lib/utils.ts`, `theme/theme.css`（替换 `storage/storage.ts`, `lib/placeProvider.ts`）
- **目标与范围**：
  1. 在 `frontend/package.json` 安装原型依赖（`leaflet`, `@types/leaflet`, `lucide-react`, `motion`, `@floating-ui/dom`, `clsx`, `tailwind-merge`）与测试依赖（`vitest`, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom`），补齐 `npm run test` 脚本与 `vitest.config.ts`。
  2. 重写 `frontend/src/lib/api.ts`：统一携带 `credentials: "include"`，严格解包 `{"code": int, "msg": string, "data": T}`，非零 `code` 抛出强类型 `ApiError(code, msg, httpStatus)`；封装全部 17 个接口方法与客户端 UUIDv7 生成函数（彻底清除旧 `GuideDTO`/`SpotDTO` 脚手架）。
  3. 迁移 `domain/types.ts`、`domain/helpers.ts`、`lib/timezone.ts`、`lib/richText.ts`、`lib/mapTiles.ts` 与 `theme/theme.css`（合入 `src/app/globals.css` 保留品牌 token），并将汇率源切换为服务端 `rates_to_cny`（静态表仅作未加载前初始兜底）。
- **TDD 接缝（Seams）**：
  - Seam 1：`src/lib/api.ts`（注入 mock `fetch`）
    - *Catches*：`code=0` 解包、非零 `code` 抛 `ApiError`、`20001` 未登录识别、表单上传不硬设 `Content-Type`、`PATCH` 三态序列化（缺省不发、`null` 显式发送）。
    - *Misses*：真实浏览器跨源 Cookie 策略。
  - Seam 2：`src/domain/helpers.ts` 纯函数套件
    - *Catches*：7 币种折算、美食/景点人均不计入预计花费汇总、多晚住宿入住/连住/退房角色与退房日 0 房费、跨时区耗时与冲突检测、外链导航 `provider==='google' && placeId`。
    - *Misses*：DOM 渲染与样式排版。
- **垂直切片（Red → Green）**：
  1. Vitest 基建就绪 → 2. `api.ts` 信封解包与 17 接口契约 → 3. `helpers.ts` 预算折算/住宿投影/时区冲突纯函数单测。
- **验收标准（DoD）**：`cd frontend && npm run test && npm run lint && npm run build` 全部通过。

---

### T09｜共享基础控件、动效原语与通用弹窗/选择器库
- **建议标签**：`ready-for-agent`, `frontend`, `ui`
- **前置依赖**：`T08`
- **原型参考**：`components/*`（19 业务控件）、`components/ui/*`（5）、`components/motion/*`（20）、`lib/hooks/*`（7）、`lib/sound.tsx` + `lib/sounds/*`、`lib/i18n.tsx` 等底层工具
- **目标与范围**：
  1. 将共享 UI/Motion 原语与 19 个领域业务控件迁入 `frontend/src/components/`，遵循 Next.js 16 `'use client'` 约束并对 `window`/`document`/`matchMedia`/`AudioContext` 做 SSR 安全守护。
  2. 品牌展示严格按 `frontend/AGENTS.md` 复用 `src/components/BrandLogo.tsx` 与 `docs/brand/README.md` 品牌色 token。
  3. 保持最终打磨完成的视觉细节：双色编辑感人均微票（无「不计入预计花费汇总」说明文案）、自定义待补充信息笔尖徽章、紧密自动宽度 `/ 人` 输入框等。
- **TDD 接缝（Seams）**：
  - Seam 1：核心业务控件交互组件测试（`StayRangePopover`、`OpenHoursQuickEditor`、`CurrencyDisplay`、`NavigationDropdown`、`RatingControl`）
    - *Catches*：跨日住宿区间起止联动、多段营业时间增删与 24h 归一化、多币种切换显示、0.5–5.0 评分边界。
    - *Misses*：纯视觉像素与 CSS 动画曲线。
- **垂直切片（Red → Green）**：
  1. `ui/` + `motion/` + `hooks/` 基础层迁移与 build 验证 → 2. 价格/时间/日程/评分核心业务控件逐一补齐交互测试 → 3. 地图外链与媒体缩略图控件接入 `media_urls`。
- **验收标准（DoD）**：无 SSR 构建报错；`npm run test && npm run lint && npm run build` 全绿。

---

### T10｜页面树 `trees/shell/`：登录门禁、工作台顶栏、行程设置与撤回体系
- **建议标签**：`ready-for-agent`, `frontend`, `shell`
- **前置依赖**：`T08`, `T09`
- **原型参考**：`App.tsx`、`trees/shell/AppTopBar.tsx`、`TripEditModal.tsx`、`ConfirmDialog.tsx`、`UndoToastBar.tsx`
- **目标与范围**：
  1. 在 `src/app/page.tsx` + `src/features/shell/` 落地工作台壳层：启动时并发调用 `GET /api/v1/auth/me`；返回 `20001` 时展示品牌登录门禁页，点击登录跳转 `${API_BASE_URL}/api/v1/auth/github/login`；登录成功后拉取 `GET /api/v1/trip`（含 `media_urls`）与 `GET /api/v1/fx-rates`。
  2. `AppTopBar`：品牌 Logo、清单/计划双视图切换、KPI 汇总与展示币种切换、右上角品牌色细环圆头像（`avatar_url` 为空时渲染首字暖纸底色头像）+ 用户菜单 + 退出登录确认弹窗（调 `POST /api/v1/auth/logout`）。
  3. `TripEditModal`：对接局部 `PATCH /api/v1/trip`（预算严格校验 `> 0` 或留空、出发日期、行程天数 `1..30` 增减），收到响应后直接按 `trip`、`days`、`affected_items` 原地更新本地状态。
  4. `UndoToastBar`（无边框/无底色 ghost 撤回按钮）：承接条目级逆操作撤回（删除条目用原 UUIDv7 调 `POST /api/v1/trip/items` 重建；清空当天调 `POST /api/v1/trip/items/batch-schedule` 恢复）；删天/缩天走 `ConfirmDialog` 不提供服务端撤回。
- **TDD 接缝（Seams）**：
  - Seam 1：`WorkspaceShell` 集成组件测试（mock `spotwayApi`）
    - *Catches*：`20001` 展示登录门禁、无头像渲染首字、退出登录清除状态并回登录页、`TripEditModal` 拦截 `0`/负数预算与按 `affected_items` 更新状态、撤回条触发对应逆 API。
    - *Misses*：浏览器真实 OAuth 302 跳转。
- **垂直切片（Red → Green）**：
  1. 登录门禁 + `auth/me` 状态切换 → 2. 顶栏头像菜单与退出登录 → 3. `TripEditModal` 局部保存与 `affected_items` 合并 → 4. `UndoToastBar` 条目级逆操作撤回。
- **验收标准（DoD）**：`npm run test && npm run lint && npm run build` 全绿。

---

### T11｜页面树 `trees/guide/`（列表）：清单页、表格视图、画廊视图与灯箱
- **建议标签**：`ready-for-agent`, `frontend`, `guide`
- **前置依赖**：`T09`, `T10`
- **原型参考**：`trees/guide/GuidePage.tsx`、`GuideTableView.tsx`、`GuideGalleryView.tsx`、`PhotoLightboxModal.tsx`
- **目标与范围**：
  1. `GuidePage`：五类目筛选、搜索、排期状态筛选、表格/画廊视图切换、新建清单项入口。
  2. `GuideTableView`：「日程」列宽与跨多日防溢出省略保护；美食/景点双色编辑感人均微票（tooltip 仅呈现 `人均参考 · ...`）；表内快捷修改日程日/住宿区间/营业时间/评分直接发精确局部 `PATCH /api/v1/trip/items/{itemId}`（不含 `content_blocks`）并用回包更新 `version`；删除条目走 `ConfirmDialog` + `DELETE /api/v1/trip/items/{itemId}` + `UndoToastBar`。
  3. `GuideGalleryView` + `PhotoLightboxModal`：图片直接读取 `media_urls[mediaId]`，在 `onError`（如超长会话 6h 签名过期）时自动回退至 `${API_BASE_URL}/api/v1/media/${mediaId}` 触发 `302` 兜底。
- **TDD 接缝（Seams）**：
  - Seam 1：`GuidePage`（表格 + 画廊 + 灯箱）组件测试（mock `spotwayApi`）
    - *Catches*：五类目与待安排过滤、美食/景点展示人均徽章且不计入预计花费汇总、表内快捷改排期不传 `content_blocks`、图片 `onError` 回退 `/api/v1/media/{id}`、删除条目触发撤回重建。
    - *Misses*：复杂响应式断点的真实像素溢出。
- **垂直切片（Red → Green）**：
  1. 筛选与双视图切换 → 2. 表格快捷局部 `PATCH` 与人均微票 → 3. 画廊与灯箱消费 `media_urls` + 过期回退 → 4. 删除确认与撤回重建。
- **验收标准（DoD）**：`npm run test && npm run lint && npm run build` 全绿。

---

### T12｜页面树 `trees/guide/`（编辑）：五类清单项编辑抽屉、块级富文本与图片上传
- **建议标签**：`ready-for-agent`, `frontend`, `guide`
- **前置依赖**：`T09`, `T10`
- **原型参考**：`trees/guide/ShoppingDrawer.tsx`、`RichEditableBlock.tsx`、`NotionTableBlock.tsx`
- **目标与范围**：
  1. **新建与类目锁定**：草稿状态可选五类目，首次保存携带客户端生成 UUIDv7 发 `POST /api/v1/trip/items`；落库成功后立即锁定类目为静态 `<CategoryPill>`，不再向 `PATCH` 传 `category`。
  2. **单飞串行自动保存队列 + 局部 Diff**：抽屉内 150ms 失焦自动保存与关闭保存经**每条目单飞串行队列**（in-flight promise queue）依次发送，后发请求等待前包返回最新 `version` 再合并脏字段发出，避免同标签页自冲突 `30002`；仅发送变更字段（未改富文本绝不传 `content_blocks`），并用回包权威 `TripItemDTO`（含新 `timezone` 与重算花费）回填状态；遇真实跨设备 `30002` 时给出刷新提示。
  3. **备用地点主备互换**：购物/美食项编辑 `backup_locations`，点击「换去这里」将对调后的 `main_location`、`open_slots`、`closed_days`、`rating`、`backup_locations` 经 `PATCH /api/v1/trip/items/{itemId}` 原子提交。
  4. **富文本与图片上传**：迁入 `RichEditableBlock` 与 `NotionTableBlock`；图片经前端 1280px JPEG 压缩后直传 `POST /api/v1/media`，立即将返回的 `{ id, url }` 写入本地 `media_urls` 与封面/图片块。
- **TDD 接缝（Seams）**：
  - Seam 1：`ShoppingDrawer` 持久化队列与字段契约测试（mock `spotwayApi`）
    - *Catches*：首次保存走 `POST`（带 UUIDv7）随后锁定类目、连续两次快速保存串行传递最新 `version`、只改名称时不传 `content_blocks`、主备互换发 `PATCH` 并消费服务端返回的新 `timezone`、`30002` 冲突提示、图片上传写入 `media_urls`。
    - *Misses*：真实 `contentEditable` 浏览器光标选区细节。
- **垂直切片（Red → Green）**：
  1. 新建 `POST` + UUIDv7 + 落库锁类目 → 2. 单飞串行队列 + 局部字段 diff `PATCH` + `30002` 冲突处理 → 3. 人均 `/ 人` 与住宿总价/逐晚双模式 + 主备互换 → 4. 富文本块、表格块与图片上传。
- **验收标准（DoD）**：`npm run test && npm run lint && npm run build` 全绿。

---

### T13｜页面树 `trees/schedule/`：计划页、时间轴、批量排期/清空、地图选点与路线图
- **建议标签**：`ready-for-agent`, `frontend`, `schedule`, `map`
- **前置依赖**：`T09`, `T10`, `T12`
- **原型参考**：`trees/schedule/SchedulePage.tsx`、`ScheduleTimeline.tsx`、`AddStopsModal.tsx`、`MapPickerModal.tsx`、`ScheduleRouteMap.tsx`、`StopCardReader.tsx`
- **目标与范围**：
  1. `SchedulePage`：日程日 Tab 切换、加一天（调用局部 `PATCH /api/v1/trip { days_count: N+1, version }`）、当日主题内联编辑（`PATCH /api/v1/trip/days/{dayId}`）、删除日程日（`DELETE /api/v1/trip/days/{dayId}` 用 `affected_items` 更新跨日住宿收窄与退回条目）、清空当天（`POST /api/v1/trip/items/batch-schedule { target_day_id: null }` + `UndoToastBar` 撤回）。
  2. `ScheduleTimeline` + `StopCardReader`：渲染已定时段站点 + 抓眼 amber 菱形虚线「待补充信息」分组（自定义笔尖徽章）、跨日住宿首尾驻地锚点与无白日站点连住卡、跨时区耗时与冲突、直线距离、内联勾选 todo（走局部 `PATCH` 更新 `content_blocks`）。
  3. `AddStopsModal`：软校验允许未选点清单项勾选批量加入当日（`POST /api/v1/trip/items/batch-schedule`）。
  4. `MapPickerModal` + `ScheduleRouteMap`：在 Next.js 16 中通过 `dynamic(..., { ssr: false })` 隔离 Leaflet；搜索框 350ms 防抖调用 `GET /api/v1/places/search`（消费顶层 `provider_used` 补全候选 `provider`），拖拽地图调用 `GET /api/v1/places/reverse`（2.6s 超时保护），上游报 `50001` 时降级允许手动落点保存坐标。
- **TDD 接缝（Seams）**：
  - Seam 1：`SchedulePage` + `ScheduleTimeline` + `AddStopsModal` 组件测试（mock `spotwayApi`）
    - *Catches*：加一天走 `PATCH /trip`、删中间日按 `affected_items` 收窄住宿、清空当天发单次 `batch-schedule(null)` 并可撤回、未选点条目软校验入日并落入「待补充信息」区。
    - *Misses*：Leaflet 真实瓦片绘制。
  - Seam 2：`MapPickerModal` 代理交互测试（mock `spotwayApi` + stub Leaflet）
    - *Catches*：350ms 防抖发 `/places/search` 并正确把顶层 `provider_used` 注入选中地点、`50001` 故障降级手选坐标不阻断确认。
    - *Misses*：真实地图拖拽像素手势。
- **垂直切片（Red → Green）**：
  1. 日程日增删改主题与 `affected_items` 同步 → 2. `ScheduleTimeline` 排期投影 + 「待补充信息」区 + 住宿锚点 → 3. `AddStopsModal` 批量排期与清空当天 + 撤回 → 4. `MapPickerModal` 与 `ScheduleRouteMap`（`ssr: false`）接入真实地点代理。
- **验收标准（DoD）**：`npm run build` 无 Leaflet SSR 报错；`npm run test && npm run lint && npm run build` 全绿。

---

## 五、全栈联调与收口工单（Track E：`T14`）

### T14｜全栈联调、生产配置自检与双端门禁收口
- **建议标签**：`ready-for-agent`, `e2e`, `release`
- **前置依赖**：`T07`, `T11`, `T12`, `T13`
- **目标与范围**：
  1. 启动 `docker-compose.yml`（PG16 + PgBouncer + MinIO）+ 本地 Go 后端 + Next.js 前端，端到端验证全部核心业务闭环：GitHub 登录（或开发态 OAuth 模拟）→ 首屏 3 天空行程 → 建五类条目（含未选点软校验、人均、多段营业时间、备用地点、多晚住宿）→ 图片流式上传与画廊/灯箱展示 → 搜点与逆地理编码 → 主备互换 → 加天/删中间日住宿收窄 → 清空当天与撤回 → 7 币种折算 → 退出登录。
  2. 核对 `backend/.env.example`、`frontend/.env.example`、`Makefile` 与 `source.md` 环境变量清单一致（含 `S3_USE_PATH_STYLE`、`GOOGLE_PLACES_BASE_URL`、`GOOGLE_GEOCODE_BASE_URL`、`PG_POOL_MAX_CONNS`）。
  3. 确认仓库中不再残留指向旧 `guides` / `guide_spots` / 旧 `{ data, error }` 信封的活跃代码引用。
- **验收标准（DoD / 强制门禁）**：
  - `cd backend && go test -race ./... && go build ./cmd/server` 全部通过（`internal/domain/trip` 与 `internal/domain/auth` 覆盖率 ≥ 85%）
  - `cd frontend && npm run test && npm run lint && npm run build` 全部通过
  - 跨用户媒体 `403 (20003)`、版本冲突 `409 (30002)`、不可变类目 `400 (30003)`、无已验证邮箱拒登 `400 (20004)` 均有自动化测试守护。

---

> **可选：同步发布到 GitHub Issues**
> 本仓库在 [docs/agents/issue-tracker.md](../../agents/issue-tracker.md) 中配置了 GitHub Issues（`yangsijie666/spotway`）与 [docs/agents/triage-labels.md](../../agents/triage-labels.md) 标签规范。如需将上述 `T01`–`T14` 批量创建为 GitHub Issues 并挂载原生 `blocked-by` 依赖边，可在新会话直接要求执行 `gh issue create`。
