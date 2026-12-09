# SpotWay 登录页视觉改造与排队 / 邀请码准入 · TDD 开发交付交接文档

> **用途**：供新会话零失忆接棒开发。开新会话后先读本文档与 [tickets.md](./tickets.md)，即可对照经 3×3 审查收敛的后端技术方案与定稿产品原型，按 **TDD 垂直切片（Red → Green）** 逐单交付 `W01`–`W08`（GitHub Epic [#2](https://github.com/yangsijie666/spotway/issues/2) 子工单 `#8`–`#15`）。

---

## 1. 必读事实来源（Source of Truth）

按优先级查阅，任何命名、接口契约、并发参数或视觉文案冲突以下列文档为准：

| 类型 | 路径 / 链接 | 用途 |
| :--- | :--- | :--- |
| 仓库总规则与门禁 | `AGENTS.md` | 强制验证门禁、模块规范索引 |
| 后端规范 | `backend/AGENTS.md` | Go DDD 分层、单向依赖、标准 JSON 信封与成对迁移 |
| 前端规范 | `frontend/AGENTS.md` | Next.js 16 规则、API 收口 `src/lib/api.ts`、Logo 复用 `src/components/BrandLogo.tsx` |
| 领域统一词表 | `GLOSSARY.md` | 领域术语与禁用词 |
| 品牌规范 | `docs/brand/README.md` | 品牌中文名「标点旅行」、色值 token（`#E85D3F`、`#1A1B1E`）、M1-C 字标 |
| 后端技术方案（源） | `docs/tech-design/waitlist-invite-backend/source.md` | 单一事实源（已过 `validate.py` 0 错 0 警，已合入 3×3 全票 12 项修订） |
| 后端技术方案（评审稿） | `docs/tech-design/waitlist-invite-backend/human.md` | 含 8 张已验证 Mermaid 图、5 组 API 契约、DDL 与风险表 |
| 后端实施清单 | `docs/tech-design/waitlist-invite-backend/agent.md` | 4 Phase / 25 个文件级步骤 `S1`–`S25` |
| 完整工单拆解 | `docs/delivery/auth-waitlist-invite/tickets.md` | `W01`–`W08`（`#8`–`#15`）依赖拓扑、TDD 接缝（Seams）、垂直切片与 DoD |
| GitHub Epic & 子工单 | `yangsijie666/spotway` Epic `#2`（子工单 `#8`–`#15`） | 原生 Sub-Issues 与原生 `blocked_by` 依赖，用 `gh` CLI 追踪状态 |
| 定稿产品原型（只读） | `.scratch/auth-waitlist/prototype/app/src/trees/auth/*`（单文件预览 `.scratch/auth-waitlist/prototype/spotway-auth-waitlist.html`） | 视觉、交互、贴纸、动效与最终中文文案唯一参照（**严禁将 `.scratch/` `git add` 到 `main`**） |

---

## 2. 已锁定的 12 条架构与产品硬约定（3×3 独立审查全票收敛，切勿回退或漂移）

### 后端与 1,000 并发多副本边界
1. **单时间戳单一事实源（P7）**：
   - `users` 表**仅新增**可空列 `activated_at TIMESTAMPTZ`（`NULL` = `waitlisted`，非空 = `active`）；**不新增** `users.access_status` 列与跨列 `CHECK` 约束；
   - 领域层 `User` 仅存 `activatedAt *time.Time`，派生 `IsActive()` 与 `AccessStatus()`，根除非法半状态。
2. **独立核销审计表 + 去代理主键（P6 否决 + P9 采纳）**：
   - **保留**独立表 `invite_redemptions`（不折叠进 `users.invite_code_id`，避免核心身份表反向强依赖阶段性邀请制表）；
   - 按 P9 直接以 `user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE` 作为主键，配 `invite_code_id UUID NOT NULL REFERENCES invite_codes(id) ON DELETE RESTRICT` 与 `idx_invite_redemptions_code_redeemed (invite_code_id, redeemed_at DESC)`，省去冗余代理主键 `id`。
3. **精简对外契约与非 JSON 路由拦截（P1 + P2 + P15）**：
   - `GET /api/v1/auth/me` 与 `UserDTO` **仅新增 `access_status`**（`"waitlisted" | "active"`），**不透出 `activated_at`**；
   - `POST /api/v1/auth/invite/redeem` 成功仅返回 `{"code": 0, "msg": "", "data": {"access_status": "active"}}`；
   - `POST /api/v1/auth/logout` 仅挂接 `RequireSession` 对排队态放行；
   - 全部 13 个工作区路由（包含正常态返回 `302` 的 `GET /api/v1/media/{mediaId}`）在未激活态均由 `RequireActiveUser` 返回标准 JSON `HTTP 403 / code=20005`；
   - 本期**不修改**既有 `GitHubClient` 外部协议（`ConsumedAPIs` 为空）。
4. **修复会话鉴权吞错隐患（P3）**：
   - 现网 `service.go:162` 与 `auth_handler.go:51` 会把 DB/PgBouncer 故障误吞为 `401/20001`，在 1,000 并发下会误踢全体在线用户并诱发千人重登雪崩；
   - 必须在 `AuthenticateSession` 仅对空令牌/`ErrUnauthorized`/`ErrSessionExpired`/`ErrSessionRevoked` 返回 `ErrUnauthorized`，DB/PgBouncer 错误原样透传；`RequireSession` 改走 `writeDomainError(w, err)` 返回 `HTTP 500 / code=10500`，前端进 `AuthErrorView` 重试。
5. **保留 OAuth 建档期默认行程初始化（P4）**：
   - 保留 `AuthRepository.UpsertUserByOAuthIdentityWithDefaultTrip` 原逻辑，`RedeemInviteCode` 事务**不写入 `trips` 与 `trip_days`**，守住全库「每名 `users` 必有默认 `trips`」不变式且不破坏 5+ 个既有后端测试。
6. **核销并发短锁路径（P5 + P10）**：
   - 应用层：`user.IsActive()` 为真直接零锁短路返 `200`；
   - 仓储层：开写事务前先无锁只读快查过滤不存在/已失效码（0 写事务 0 锁）；进入写事务后设 `SET LOCAL lock_timeout = '2s'`（兼容 PgBouncer transaction pooling），固定先查 `users FOR NO KEY UPDATE`（不阻塞 `user_sessions` 外键 `FOR KEY SHARE`）复检激活态，再以**单条可写 CTE + 数据库 `NOW()`** 原子递增 `invite_codes.used_count`、写 `invite_redemptions`、更新 `users.activated_at`；
   - 领域错误收敛为 4 个：`ErrInviteCodeInvalid`（`20006`）、`ErrInviteCodeUnavailable`（`20007`，合并过期/用尽/吊销，CLI 仍靠 `StatusAt` 细分）、`ErrInviteCodeNotFound`、`ErrInviteCodeConflict`；删除死错误 `ErrInviteRequired`。
7. **低锁在线安全 DDL 与索引/HOT 保护（P8 + P9）**：
   - `000004.up.sql` 不加外层显式 `BEGIN/COMMIT`，设 `SET lock_timeout = '3s'`，先独立执行瞬时元数据 `ALTER TABLE users ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ` 立即释放表锁，再用 `DO $$ IF to_regclass(format('%I.invite_codes', current_schema())) IS NULL THEN UPDATE ... END IF; END $$;` 保证无版本表 `psql` 重跑时不误激活新排队用户；
   - 不建 `idx_users_waitlisted_created`、不建 `idx_invite_codes_created_at`（用 UUIDv7 `id DESC`）、不含 `invite_codes.updated_at`、`invite_codes` 配置 `WITH (fillfactor = 70)` 保护热点复用码 HOT 更新。
8. **1,000 并发 + 4 副本 N-1 容错校准（P11）**：
   - `PG_POOL_MAX_CONNS` 默认 `25`、`MinConns = min(int32(4), maxConns)`（夹紧以兼容 CLI `maxConns=1`）、`MaxConnLifetimeJitter = 5 * time.Minute`；
   - `docker-compose.yml` 挂载 `000004`、PgBouncer `DEFAULT_POOL_SIZE = 40`（生产建议 40–50，`MAX_CLIENT_CONN = 1000`）、PostgreSQL 启动护栏 `statement_timeout=5s` / `lock_timeout=2s` / `idle_in_transaction_session_timeout=10s`。
9. **限流位置维持原分层（P12 否决）**：
   - **不要**把未验签 Cookie 哈希限流前置到 `RequireSession` 之前，**不要**改 `rate_limiter.go`；保持 `POST /api/v1/auth/invite/redeem` 在 `RequireSession` 之后挂接 `WithUserRateLimit(10)`（每副本每用户每分钟 10 次，`429/10002`）。
10. **在线/离线契约拆离与 CLI 核销追踪（P13 采纳 + P14 否决）**：
    - 拆分 `domain.InviteAdminRepository` 与轻量 `InviteAdminService`（零 `provider=nil`）；
    - `backend/cmd/invite` 硬编码 `maxConns=1`（忽略 `PG_POOL_MAX_CONNS`），`create` 支持 `--count 1..1000` 单条 `unnest` 批写且**保留最多 5 次随机码冲突补齐重试**；`list` **保留** SQL 状态过滤、`--limit` 默认 50 上限 200 与有界 `LEFT JOIN LATERAL (... ORDER BY ir.redeemed_at DESC LIMIT 3)` 最近核销人邮箱摘要。

### 前端定稿原型视觉与交互硬约定（切勿擅自改文案或加徽章）
11. **已定稿文案（逐字对齐）**：
    - 左侧画板底部标语：**`标出每一处向往，点亮每一程风景。`**
    - 登录页主标题：**`登录账号`**；副标题：**`从这里，继续你的下一程。`**（**严禁**在登录前出现任何「内测 / 需邀请码」劝退文案）
    - 排队页主标题：**`你已在排队名单中`**；副标题：**`名额开放后，我们会第一时间通过邮箱通知你。`**；分隔线：**`已有邀请码？`**；按钮：**`立即解锁进入`**；账号条内联按钮：**`退出登录`**（**严禁**出现「内测」、圆点+文案 Badge、排队位次序号）
    - OAuth 回调错误文案：全面去 GitHub 定制化，取自原型 `authPrototypeData.ts` 的 `OAUTH_ERROR_COPY`；
    - 核销错误提示：`20006` → `邀请码无效，请核对后重试`；`20007` → `该邀请码已过期或已用完`；`10002` → `尝试过于频繁，请稍后再试`；空输入 → `请输入邀请码`；成功 Toast → `邀请码验证通过，欢迎使用标点旅行`。
12. **已定稿视觉与代码集成避坑点**：
    - **品牌标复用**：遵循 `frontend/AGENTS.md` 统一从 `frontend/src/components/BrandLogo.tsx` 导出，采用无裁切 `viewBox="0 0 248 96"`（防裁切 A2 定位针顶弧）并支持 `tone="auto" | "on-dark"`；右侧底部**不再**重复放「SpotWay · 标点旅行」页脚；
    - **深色模式作用域隔离**：`AuthSplitShell` 深色外底 `#0B0C0F` / 卡片 `#14161C` 须限定在认证壳作用域内，**不要**改写 `frontend/src/app/globals.css` 中既有 `.dark` 工作区全局 `--background: #151515`；
    - **排队态跳过工作区拉取**：`WorkspaceShell` 在 `getMe()` 返回 `access_status === "waitlisted"` 时直接切入 `WaitlistView`，**不要**调用 `hydrateWorkspace()`，避免无谓触发 `GET /api/v1/trip` `403/20005`；
    - **原生贴纸复用**：左侧 5 枚贴纸与右侧鸟居/拉面/登机牌贴纸均直接复用既有 `frontend/src/components/MagneticStickerAddButton.tsx` 导出的 `CategoryStickerGlyph`，零重绘。

---

## 3. 仓库当前状态与前置注意事项

- **当前分支**：`main @ efbaa0b`（Phase 1 全栈旅行规划已合入）
- **当前工作树状态**（零生产业务代码改动，均为本需求设计资产）：
  - `?? docs/tech-design/waitlist-invite-backend/`（`source.md`, `human.md`, `agent.md` — 建议随 docs commit 入库）
  - `?? docs/delivery/auth-waitlist-invite/`（`tickets.md`, `handoff.md` — 建议随 docs commit 入库）
  - `?? .scratch/auth-waitlist/prototype/`（定稿原型源码与单文件预览 — **仅作本地只读参考，切勿 `git add` 到 `main`**）
- **前端测试底座现状**：`frontend/package.json` 已预装 `vitest`、`@testing-library/react`、`@testing-library/user-event`、`jsdom`，运行命令为 `cd frontend && npm run test`（无需另装测试框架）。
- **本地服务依赖**：PG16 / PgBouncer / MinIO 由根目录 `docker-compose.yml` 与 `Makefile`（`make db-migrate`）管理。

---

## 4. TDD 执行纪律（严格对齐 `tdd` Skill）

每承接一张工单（`W01`–`W08`），严格按以下四步循环推进：

1. **先对齐接缝（Seam Confirmation）**：
   - 开始写任何测试前，先复述本单在 [tickets.md](./tickets.md) 中列出的 **Seams（Catches / Misses）** 与第一个垂直切片计划，向用户确认后再动代码。
2. **垂直切片（Red → Green Loop）**：
   - 严禁水平切片（禁止先把整单所有测试写完再写实现）。
   - 每次只挑 1 个最小行为切片：**写 1 个失败测试（Red）→ 跑测试确认因预期原因失败 → 写最少代码使其变绿（Green）→ 进入下一个切片**。
3. **测试质量红线**：
   - 只测公开接口行为，不 mock 内部协作者、不测私有方法、不写同义反复断言；重构留在单内全部切片变绿后的收尾阶段。
4. **每单收口门禁与工单流转**：
   - 改动 `backend/` 必跑：`cd backend && go test -race ./... && go build ./cmd/server && go build ./cmd/invite`（`W04` 落地前仅需 `go build ./cmd/server`）
   - 改动 `frontend/` 必跑：`cd frontend && npm run test && npm run lint && npm run build`
   - 每完成一张工单，按 `docs/agents/issue-tracker.md` 在对应 GitHub Issue（`#8`–`#15`）评论验收结果并关闭（同时在 Epic `#2` 勾选进度）。

---

## 5. 新会话可直接复制的首条启动提示词（Bootstrap Prompt）

```text
请先完整阅读以下交接与工单文档，随后严格按 TDD 流程（先确认 Seam，再逐条垂直切片 Red → Green）从工单 W01（GitHub #8）开始交付 SpotWay 登录页改造与排队 / 邀请码准入系统：
1. docs/delivery/auth-waitlist-invite/handoff.md
2. docs/delivery/auth-waitlist-invite/tickets.md
3. docs/tech-design/waitlist-invite-backend/agent.md
4. backend/AGENTS.md 与 frontend/AGENTS.md
5. （进入前端工单 W05–W07 时对照只读原型源码：.scratch/auth-waitlist/prototype/app/src/trees/auth/）

在写任何测试或代码前，请先列出 W01 准备落地的 TDD Seams（Catches / Misses）以及第一个垂直切片计划，等我确认后再开始第一轮 Red → Green。
```
