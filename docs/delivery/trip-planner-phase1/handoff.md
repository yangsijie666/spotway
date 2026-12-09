# SpotWay 一期 TDD 开发交付交接文档

> **用途**：供新会话零失忆接棒开发。开新会话后先读本文档与 [tickets.md](./tickets.md)，即可对照敲定的后端技术方案与定稿产品原型，按 **TDD 垂直切片（Red → Green）** 逐单交付。

---

## 1. 必读事实来源（Source of Truth）

按优先级查阅，任何命名、契约或视觉冲突以下列文档为准：

| 类型 | 文件 / 分支 | 用途 |
| :--- | :--- | :--- |
| 仓库总规则与门禁 | `AGENTS.md` | 强制验证门禁、模块规范索引 |
| 后端规范 | `backend/AGENTS.md` | Go DDD 分层、依赖方向、`pgx/v5` 与成对迁移（**注意：第 7 行仍为旧响应信封，须在 `T01` 同步更新**） |
| 前端规范 | `frontend/AGENTS.md` | Next.js 16 规则、API 收口 `src/lib/api.ts`、品牌 Logo 复用 `BrandLogo.tsx` |
| 领域统一词表 | `GLOSSARY.md` | 全部领域术语、系统抽象命名与禁用词（测试命名与类型名必须对齐） |
| 品牌规范 | `docs/brand/README.md` | 品牌中文名「标点旅行」、色值 token（品牌珊瑚橙 `#E85D3F` 等）、Logo/PWA 资产 |
| 后端技术方案（源） | `docs/tech-design/trip-planner-backend/source.md` | 单一事实源（已通过 `validate.py` 0 错误 0 警告） |
| 后端技术方案（评审稿） | `docs/tech-design/trip-planner-backend/human.md` | 含 10 张已验证 Mermaid 图、完整 17 API 契约、DDL 与风险表 |
| 后端实施清单 | `docs/tech-design/trip-planner-backend/agent.md` | 6 Phase / 36 文件级步骤 `S1`–`S36` |
| 完整工单拆解 | `docs/delivery/trip-planner-phase1/tickets.md` | `T01`–`T14` 依赖拓扑、TDD 接缝（Seams）、垂直切片与 DoD |
| 定稿产品原型（只读） | Git 分支 `prototype/trip-planner`（commit `3ab21c9`） | 路径 `.scratch/trip-planner/prototype/app/src/`（**严禁将该分支合并至 `main`**） |

### 安全读取原型源码的命令
```bash
# 查看原型某文件内容（推荐，零工作树污染）
git show prototype/trip-planner:.scratch/trip-planner/prototype/app/src/domain/types.ts

# 如需大批量对照，可建临时只读 detached worktree，用完务必删除并 prune
git worktree add --detach /tmp/spotway-proto prototype/trip-planner
# 用完后：rm -rf /tmp/spotway-proto && git worktree prune
```

---

## 2. 已锁定的 10 条核心架构与产品硬约定（切勿回退或漂移）

1. **HTTP 标准响应信封（全项目强制）**：
   - 所有带响应体的 `/api/v1/*` 接口严格返回 `{"code": int, "msg": string, "data": ...}`：
     - 成功：`code = 0`，`msg = ""`，`data` 为对应接口载荷；
     - 失败：`code != 0`（17 个整型业务码 `10001`–`50002`，见 `source.md` `S32`），`msg` 为人类可读的**英文**提示，`data = null`；
     - 无 JSON 响应体的 `302 Found` 跳转接口：`/api/v1/auth/github/login`、`/api/v1/auth/github/callback`、`GET /api/v1/media/{mediaId}`（成功时；鉴权失败仍返标准 JSON 错误体）。
2. **用户唯一标识为已验证邮箱（非 `github_id`）**：
   - `users` 表不含 `github_id`/`github_login`，以规范化小写非空 `email` 为唯一键（`uq_users_email`），另建 `user_identities (provider, provider_user_id)` 支持未来接入 Google / Apple / 邮箱登录；
   - GitHub 登录必须调用 `GET https://api.github.com/user/emails` 仅采信 `verified=true`（优先 `primary=true`）的邮箱；无已验证邮箱直接拒绝（业务码 `20004`）；查库优先命中 `user_identities` 再回落 `users.email`。
3. **3×3 独立审查全票（3/3）收敛边界**：
   - **已采纳并写入方案**：17 个对外接口（删 `POST /trip/days` 与 `swap-to-main`，`batch-schedule` 支持 `target_day_id: null` 清空当天）；8 张持久表 + 1 张 `UNLOGGED` `place_cache`（删 `oauth_states`/`idempotency_keys`/`trip_item_backups`，去 `note_summary`/`cover_hidden`/`check_in_record`/`archived_at`）；`TripItem.category` 创建后不可变（`30003`）；`budget_amount > 0`；删日/缩天先在事务内收窄跨日住宿再删 `trip_days`（`ON DELETE RESTRICT` + `DEFERRABLE` 唯一约束）；局部列 `PATCH` 不碰未传 `content_blocks` TOAST 列；默认 3 天行程在登录建档初始化使 `GET /trip` 纯只读。
   - **明确不引入/不改动**：一期**不引入 Redis**（地理共享缓存用 PG `UNLOGGED` 表 `place_cache` + `singleflight`）；保留 `trips.version`/`trip_items.version` 乐观锁；保留独立 `GET /api/v1/fx-rates`（Session Cookie，后端 1h 内存缓存 + 7 行快照表）；不给 `GET /trip` 加 `ETag/304`（防复用过期预签名 URL）。
4. **国内云与低成本对象存储适配（一套 S3 代码通吃）**：
   - 一期废弃 `LocalDiskStore`，直上 AWS SDK v2 `S3ObjectStore`（流式上传 + 前 512B 魔数检测 + `io.TeeReader` SHA-256 + 离线 SigV4 预签名）；
   - 通过 `S3_USE_PATH_STYLE` 适配厂商差异（阿里云 OSS / 腾讯云 COS 设 `false` 虚拟主机模式，本地 MinIO 设 `true`）；支持内网上传 `S3_ENDPOINT` 与公网签发 `S3_PUBLIC_ENDPOINT` 分离。
5. **地点代理：国内主源高德 + 海外反代适配**：
   - 中国大陆走高德开放平台（`Amap Place API`，GCJ-02 → WGS-84）；海外走 `Google Places API New` + `Geocoding API`（2.4s 超时，本地无 Key 开发降级 OSM Nominatim）；
   - 通过 `GOOGLE_PLACES_BASE_URL` 与 `GOOGLE_GEOCODE_BASE_URL` 支持中国大陆云服务器走海外反代/Cloudflare Worker；`provider` 枚举前后端对齐 `auto | amap | google`，`search` 顶层保留 `provider_used`（外链导航依赖）。
6. **500+ 并发与 PgBouncer 事务池避坑**：
   - `pgxpool` 须通过 `PG_POOL_MAX_CONNS` 限制单副本连接（默认 10）并兼容 PgBouncer transaction pooling（`QueryExecModeSimpleProtocol`）；
   - **严禁**在 PgBouncer transaction pooling 连接上使用会话级 `pg_try_advisory_lock`；单点汇率同步用事务级 `pg_try_advisory_xact_lock`，后台清理用 `-mode=cleanup` 单实例 CronJob（按 `LIMIT 1000` 分批）。
7. **前端 `ShoppingDrawer` 单飞串行队列与局部 Diff**：
   - 抽屉 150ms 失焦自动保存与关闭保存必须经每条目**单飞串行队列**依次发送 `PATCH`，携带上一包最新 `version` 防止同标签页自冲突 `30002`；仅传变更键，未改富文本绝不发送 `content_blocks`。
8. **一期 Undo 边界**：
   - 仅条目级操作（删条目凭原客户端 UUIDv7 调 `POST /items` 重建；清空当天调 `batch-schedule` 恢复）在前端用无边框 ghost `UndoToastBar` 实现逆操作撤回；已带确认弹窗的删天/缩天不建服务端 Undo 快照表。
9. **Next.js 16 + Leaflet SSR 边界**：
   - 原型为 Vite SPA，迁入 Next.js 16 时 `MapPickerModal`、`ScheduleRouteMap` 等依赖 Leaflet/DOM 的组件必须用 `dynamic(..., { ssr: false })` 与 `'use client'` 隔离，避免 `npm run build` 报 `window is not defined`。
10. **原型已打磨的终版视觉/文案细节（迁移时务必 100% 保留）**：
    - 表格列名「日程」（164px 防跨多日溢出）；
    - 美食/景点可选「人均」双色编辑感微票 `[flag ¥1,800 ┆ 每人]`，tooltip 仅展示 `人均参考 · ...`（不透出「不计入预计花费汇总」文案），自动宽度 `/ 人` 输入；
    - 无时间分组统一称「待补充信息」（amber 菱形虚线轨道 + 自定义笔尖徽章）；
    - Toast 撤回按钮为无边框无底色 ghost 形态；
    - 右上角圆形插画头像配品牌色细环（`#E85D3F`），无头像时降级暖纸底色首字，菜单含退出登录。

---

## 3. 仓库当前状态与前置注意事项

- **当前分支**：`main @ ae70bf1`
- **当前未提交文件**（均为本轮打磨产出的设计资产，建议开干前先按需提交一次 docs commit 保持 diff 干净）：
  - `M AGENTS.md`、`M frontend/AGENTS.md`
  - `?? GLOSSARY.md`、`?? backend/AGENTS.md`、`?? docs/agents/`
  - `?? docs/tech-design/trip-planner-backend/`（`source.md`, `human.md`, `agent.md`）
  - `?? docs/delivery/trip-planner-phase1/`（`tickets.md`, `handoff.md`）
- **待同步项（纳入 `T01`）**：`backend/AGENTS.md` 第 7 行仍描述旧脚手架 `{ "data" } / { "error" }` 响应封装，在 `T01` 改造 `response.go` 时同步更新为 `{"code": int, "msg": string, "data": ...}`。
- **前端现状**：`frontend/package.json` 尚无测试框架（需在 `T08` 装 Vitest + Testing Library）与原型运行时依赖（`leaflet`、`lucide-react`、`motion`、`@floating-ui/dom`、`clsx`、`tailwind-merge`）。

---

## 4. TDD 执行纪律（严格对齐 `tdd` Skill）

每承接一张工单（`T01`–`T14`），按以下四步循环推进：

1. **先对齐接缝（Seam Confirmation）**：
   - 开始写任何测试前，先复述本单在 [tickets.md](./tickets.md) 中列出的 **Seams（测什么 / 漏什么）** 与用户确认，不在未确认的接缝上写测试。
2. **垂直切片（Red → Green Loop）**：
   - 严禁水平切片（禁止先把整单 20 个测试全写完再写实现）。
   - 每次只挑 1 个最小垂直行为切片：**写 1 个失败测试（Red）→ 跑测试确认因正确原因失败 → 写最少代码使其变绿（Green）→ 进入下一个切片**。
3. **测试质量红线**：
   - 只测公开接口行为，不 mock 内部协作者、不测私有方法、不写同义反复断言（预期值来自规格/真实样例，而非复算被测公式）。
   - 重构留到工单收尾 Review 阶段，不混入 Red → Green 循环。
4. **每单收口门禁**：
   - 改 `backend/` 必跑：`cd backend && go test ./... && go build ./cmd/server`
   - 改 `frontend/` 必跑：`cd frontend && npm run test && npm run lint && npm run build`

---

## 5. 新会话可直接复制的首条启动提示词（Bootstrap Prompt）

```text
请先完整阅读以下交接与工单文档，随后严格按 TDD 流程（先确认 Seam，再逐条垂直切片 Red → Green）从工单 T01 开始交付 SpotWay 一期：
1. docs/delivery/trip-planner-phase1/handoff.md
2. docs/delivery/trip-planner-phase1/tickets.md
3. docs/tech-design/trip-planner-backend/agent.md
4. GLOSSARY.md 与 backend/AGENTS.md

在写任何测试或代码前，请先列出 T01 准备落地的 TDD Seams（测什么、漏什么）以及第一个垂直切片计划，等我确认后再开始第一轮 Red → Green。
```
