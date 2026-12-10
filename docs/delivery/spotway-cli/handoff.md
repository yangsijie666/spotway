# SpotWay CLI（Rust）、浏览器回调授权与配套 Agent Skill · TDD 开发交付交接文档

> **用途**：供新会话零失忆接棒开发。开新会话后先读本文档与 [tickets.md](./tickets.md)，即可对照已敲定的后端技术方案与定稿产品原型，按 **TDD 垂直切片（Red → Green）** 逐单交付 `C01`–`C10`（GitHub Epic [#27](https://github.com/yangsijie666/spotway/issues/27) 原生子工单 `#28`–`#37`）。

---

## 1. 必读事实来源（Source of Truth）

按优先级查阅，任何命名、接口字段、安全校验、性能护栏或原型文案冲突均以下列文档为准：

| 类型 | 路径 / 链接 | 用途 |
| :--- | :--- | :--- |
| 仓库总规则与门禁 | `AGENTS.md` | 强制验证门禁、模块规范与 Issue Tracker 索引 |
| 后端规范 | `backend/AGENTS.md` | Go DDD 分层、单向依赖、标准 `{"code","msg","data"}` 信封与成对迁移规范 |
| 前端规范 | `frontend/AGENTS.md` | Next.js 16 静态导出（`output: "export"`）、API 收口 `src/lib/api.ts`、Logo 复用 `BrandLogo.tsx` |
| 领域统一词表 | `GLOSSARY.md` | 五类清单项、日程日、预算、图集、行程核对与禁用词权威定义 |
| 品牌规范 | `docs/brand/README.md` | 品牌中文名「标点旅行」、色值 token、A2 Pin 与字标规范 |
| 后端技术方案（源） | `docs/tech-design/cli-auth-backend/source.md` | 唯一事实源（已纳 3 审 + 3 独立全票投票通过的 15 项优化，V1–V10 零错零警） |
| 后端技术方案（评审稿） | `docs/tech-design/cli-auth-backend/human.md` | 含 7 张经 `mmdc` 实渲染校验的 Mermaid 图、8 组 API 契约、DDL 与风险矩阵 |
| 后端实施清单 | `docs/tech-design/cli-auth-backend/agent.md` | 3 Phase / 23 个文件级步骤 `S1`–`S23` |
| 完整工单拆解 | `docs/delivery/spotway-cli/tickets.md` | `C01`–`C10`（`#28`–`#37`）依赖拓扑、全量映射、TDD 接缝（Seams）、垂直切片与 DoD |
| GitHub Epic & 子工单 | `yangsijie666/spotway` Epic `#27`（子工单 `#28`–`#37`） | 原生 Sub-Issues 与原生 `blocked_by` 依赖，用 `gh` CLI 追踪与关闭 |
| 定稿产品原型（只读） | `.scratch/spotway-cli/prototype/spotway-cli-auth.html` | `/cli-auth` 全部视图与 `127.0.0.1:<port>/callback` 回执页的视觉、结构树与文案唯一参照（**严禁 `git add .scratch/`**） |

---

## 2. 已锁定的架构、产品、原型与 Rust CLI 硬约定（切勿回退或漂移）

### 一、后端与边缘代理硬约定（经 3 审 + 3 票全票锁死）
1. **数据库迁移 `000005_add_cli_auth.{up,down}.sql`（零删账号 `Seq Scan` + 真 HOT）**：
   - `cli_auth_requests`：13 列（**不含** `consumed_at` 与 `updated_at`）、默认 `fillfactor = 100`、`handled_by_user_id` 为可空 `UUID`（**不设硬外键**，消除删用户 `Seq Scan` 与批准路径对 `users` 的 `FOR KEY SHARE`），只设 `status IN ('pending','approved','denied','consumed')`、`approved` 态非空 `CHECK` 与基础非空/长度 `CHECK`（严禁写脆弱 SQL URL 前缀 `CHECK`），只建 **2 棵索引** `uq_cli_auth_requests_token_hash` 与 `idx_cli_auth_requests_expires_at`（**不建**死索引 `uq_cli_auth_requests_auth_code_hash`）；
   - `cli_tokens`：`WITH (fillfactor = 80)`、保留 `user_id REFERENCES users(id) ON DELETE CASCADE`，建 `uq_cli_tokens_token_hash`、**非部分索引** `idx_cli_tokens_user_created ON cli_tokens (user_id, created_at DESC)`（同时服务列表倒序与删账号级联零 `Seq Scan`）、`idx_cli_tokens_expires_at` 与部分索引 `idx_cli_tokens_revoked_at WHERE revoked_at IS NOT NULL`；
   - `users` 与 `user_sessions` 表结构零改动。
2. **Cloudflare Worker 真实 IP 透传（`deploy/cloudflare-edge/src/worker.js`）**：
   - 在 `handleApiProxy` 中剥离客户端伪造的 `x-edge-client-ip`，将入站 `cf-connecting-ip` 显式写入 `X-Edge-Client-IP` 并随 `X-Edge-Secret` 一并回源（`deploy/cloudflare-edge/test/sigv4.test.mjs` 补单测）；
   - 后端 `extractClientIP` 在 `EdgeSharedSecret != ""` 时按 `X-Edge-Client-IP` → `CF-Connecting-IP` → `RemoteAddr` 主机回退，并将 IPv6 归并至 `/64` 前缀。
3. **64 分片有界限流与匿名写熔断（`rate_limiter.go`）**：
   - 公开路由严禁复用无上限单全局互斥锁 `UserRateLimiter`；新增 64 分片无指针值类型 `ShardedRateLimiter`（每分片 256 桶、全局硬上限 16,384 桶、增量淘汰与低水位重建 map），适配生产 `512mb` Fly VM；
   - 限流配额：`/start`（单 IP 10/min + **单副本全局熔断 120/min**）、`/token`（单 IP 10/min）、`/approve` & `/deny`（单用户 10/min）、`GET /requests` & `sessions`（单用户 30/min）。
4. **双通道鉴权、权限隔离与同源守卫（`auth_handler.go` + `cli_auth_handler.go` + `router.go`）**：
   - 7 个 CLI HTTP 处理器写在独立文件 `cli_auth_handler.go` 但直接定义为 `*AuthHandler` 方法（**不另建 `CLIAuthHandler` 与 `RouterDeps.CLIAuth`**），通过 `authHandler.WithCLIAuth(cliSvc)` 挂载；
   - `RequireSession` 检测到非空 `Authorization` 头时严格走 `Bearer spw_` 校验（失败返 `401/20001`，读库故障透传 `500/10500`，**绝不回退 Cookie**）；无 `Authorization` 头走既有 `spotway_session` Cookie；上下文注入 `*domain.User` 与 `AuthPrincipal`；
   - `GET /requests/{id}`、`/approve`、`/deny` 强制挂接 `RequireBrowserSession`（拒绝 CLI Bearer 令牌返 `403/20003`）与 `RequireActiveUser`；`/approve` 与 `/deny` 叠加独立中间件 `RequireSameOrigin(RouterDeps.AllowedOrigin)`，**显式拒绝空 `Origin`**、不匹配 `Origin` 与 `Sec-Fetch-Site=cross-site`（返 `403/20003`）；
   - `POST /api/v1/auth/logout` 与 `DELETE /api/v1/auth/cli/sessions/{sessionId}` 挂接 `RequireSessionNoTouch` 跳过活跃时间刷新，且 `logout` 在 Bearer 分支直接吊销当前 CLI 令牌而不修改浏览器 Cookie。
5. **HOT 友好同步刷新（适配 Fly.io `auto_stop_machines = "suspend"`）**：
   - **禁止**为 `TouchCLIToken` 引入请求外后台异步写协程（`backend/fly.toml` 开启 `auto_stop_machines = "suspend"` 且 `PG_POOL_MAX_CONNS = "5"`）；
   - 在 `AuthenticateToken` 同步路径内包裹 `200ms` 子上下文超时与告警降级，SQL 强制带 `FOR NO KEY UPDATE SKIP LOCKED` 消除并发同令牌锁护航；
   - 拆分双更新语句：剩余有效期满 83 天（`CLITokenSlideThreshold = 83d`）时只更新未建索引的 `last_used_at`（命中真实 HOT），不足 83 天时才同步顺延 `expires_at` 至 `+90d`（7 天滑动粒度）。
6. **1-RTT CTE、无锁预检换票与有界双通道清理**：
   - `ApproveCLIAuthRequest`、`DenyCLIAuthRequest`、`RevokeCLIToken` 均用单往返 CTE（`Deny` 对 `pending`/已 `denied`/已过期 `pending` 幂等返 `200`，后两者及重复 `Revoke` 均零写锁零死元组）；`CLIAuthRequest.StatusAt(now)` **先判 `status != pending`（`used`）再判过期（`expired`）**；
   - `ConsumeAuthCodeAndCreateToken` 先 Go 预计算 PKCE + 无锁只读 JOIN 预检拦截非法/重放（0 写锁），再 1-RTT 自动提交可写 CTE 消费并建票；提交后最佳努力执行 `OFFSET 20 FOR NO KEY UPDATE SKIP LOCKED` LRU 淘汰（失败记告警不回滚登录）；
   - `CLIAuthRequestRetention = 1h`、`CLITokenRevokeGrace = 1h`、`ListActiveCLITokensByUser` `LIMIT 20`；
   - `PurgeExpiredCLITokensBatch` 拆分为过期与已吊销超 1 小时两条独立单索引语句（严禁 `OR + ORDER BY`），与 `PurgeCLIAuthRequestsBatch` 一并加 `FOR UPDATE SKIP LOCKED` 与单批短事务内 `pg_try_advisory_xact_lock`；`runCleanupMode` 单表每轮封顶 `maxBatches = 50` 且批间休眠 `50ms`。
7. **精简 API 契约与收敛错误码**：
   - 业务错误码两处 404 复用既有 `CodeNotFound (30001)`，仅新增 **3 个专属码**：`20009`（`410` Expired）、`20010`（`409` AlreadyHandled）、`20011`（`400` GrantInvalid）；
   - `/start` 的 `code_challenge_method` 可选默认 `"S256"`（拒绝其他非空值）；`GET /requests/{id}` 只返 `expires_in_seconds`（不返 `expires_at`）；`POST /token` 返 `{access_token, session, user}`（无重复顶层 `expires_at` 与常量 `token_type`）；`DELETE /sessions/{id}` 返 `{"revoked": true}`。

### 二、前端 `/cli-auth` 定稿原型视觉与文案硬约定
8. **Next.js 16 静态导出约束（`frontend/next.config.ts` `output: "export"`）**：
   - 新增唯一页面路由 `frontend/src/app/cli-auth/page.tsx`，必须用 `<Suspense fallback={<AuthBootLoading />}>` 包裹消费 `useSearchParams()` 的 `<CliAuthShell />`，保证 `npm run build` 稳定导出静态页。
9. **逐字锁定的界面文案与视觉细节（对照 `.scratch/spotway-cli/prototype/spotway-cli-auth.html`）**：
   - `CliAuthorizeView`：标题 `授权 SpotWay CLI` / 副标题 `允许此设备访问你的行程数据。`；账号条按钮 `切换账号`；**严格 4 行事实卡**（`核对码` + `?` 气泡「`由本次登录一次性生成，请确认与终端显示的核对码一致后再授权。`」、`请求设备`、`本机回调`、`剩余有效` `MM:SS` 倒计时 `<=120s` warn / `<=60s` critical，**绝不加回「访问范围」行**）；按钮 `确认授权`（提交态 `正在授权终端…`）与 `取消`；
   - `CliInvalidView` 三态：
     - `expired`：`授权链接已过期` / `该请求已超过 10 分钟有效期，请在终端重新发起。`
     - `used`：`该授权已处理` / `该授权链接已使用，如需再次登录请重新发起。`
     - `missing`：`无效的授权链接` / `缺少有效授权请求，请重新发起登录。`
     - 均含 `$ spotway auth login` 复制命令框（`复制` / `已复制`）与 `前往标点旅行`；
   - `CliDeniedView`：`已取消授权` / `未授权该设备访问，现在可以关闭此页面。` + `前往标点旅行`；
   - 悬浮灵动胶囊：`cli_approve_failed`（`授权未能提交` · `服务暂时无响应，请重试`，可关闭）；`network_bootstrap`（`网络连接异常` · `未能获取账号状态`，常驻不可关闭）；
   - **严格限定改动范围**：不改动 `/` 主工作区、`WorkspaceShell`、`EditorialTripShowcase`、`AppTopBar`，不迁入原型 `#proto-dock`。

### 三、Rust CLI（`cli/`）、本机回执页与 Skill 硬约定
10. **严格命令范围与排除红线**：
    - 保留全部 8 组用户命令：`auth`（`login`, `status`/`me`, `logout`, `sessions list`, `sessions revoke`）、`trip`（`show`, `update`）、`day`（`list`, `add`, `update`, `delete`）、`item`（`list`, `show`, `create`, `update`, `delete`, `backup add|remove|swap`, `doc show|set|append|toggle-todo`）、`schedule`（`show`, `assign`, `unassign`, `check`）、`budget`（`summary`）、`media`（`upload`, `list`, `url`, `download`）、`fx`（`rates`, `convert`）；
    - **已确认移除 / 排除**：**直接移除 `spotway auth redeem`**（未激活用户在 `/cli-auth` 网页完成核销）；**不做 `spotway trip export`**；**不做 `spotway place`**（本地 Agent 自行搜 POI 后直传坐标，CLI 提供 `--coord-system wgs84|gcj02` 纠偏转换）；**不向用户/Agent 暴露后端乐观锁 `version`**（CLI 写前静默拉取）。
11. **凭据、回执页与安全边界**：
    - 默认存 `~/.config/spotway/credentials.json`（目录 `0700`、文件 `0600`），支持 `SPOTWAY_TOKEN` 环境变量覆盖与 `--server` / `SPOTWAY_SERVER`（默认 `https://spotway.app`）；
    - `127.0.0.1:<port>/callback` 内嵌 `CliCallbackView` HTML（1:1 复刻原型 L2563–2772 的 A2 Pin → 珊瑚轨迹弧 → 中点验证章 → `>_` 节点 + 平坦档案条，浅/深自动跟随系统主题，成功态文案 `SpotWay CLI 已登录` / `现在可以关闭此页面，返回终端。`，失败态文案 `本地授权未完成` / `未能完成本次登录，请返回终端重新发起。` + `$ spotway auth login` 复制框，动态文本全量 HTML 转义防 XSS）；
    - `media download` 跟随预签名 `Location` 下载对象时必须使用无 `Authorization` 头的独立客户端，严防向 S3/R2 泄露长期令牌；
    - 配套 `skills/spotway/SKILL.md`（并软链至 `~/.agents/skills/spotway`）与 `cli/AGENTS.md` + 根目录 `AGENTS.md` 更新均按 `/writing-for-agents` 规范编写。

---

## 3. 仓库当前状态与本地工具链底座

- **当前分支**：`feat/spotway-cli`（基于最新 `origin/main @ b325aae` 切出）
- **当前工作树状态**（零生产业务代码改动，均为本需求设计与交付资产）：
  - `?? docs/tech-design/cli-auth-backend/`（`source.md`, `human.md`, `agent.md` — 随本分支提交）
  - `?? docs/delivery/spotway-cli/`（`tickets.md`, `handoff.md` — 随本分支提交）
  - `?? .scratch/spotway-cli/prototype/spotway-cli-auth.html`（定稿单文件交互原型 — **仅作本地只读参照，严禁 `git add` 到仓库**）
- **本地工具链确认可用**：
  - 后端：`go test -race ./...` + `docker-compose.yml`（PostgreSQL 16 + PgBouncer `6432` + MinIO `9000`）；
  - 边缘代理：`deploy/cloudflare-edge/` 已配置 `npm test`（`node --test`）；
  - 前端：`frontend/` 已预装 `vitest`、`@testing-library/react`、`@testing-library/user-event`、`jsdom`（`npm run test`）；
  - Rust：`rustc 1.94.0` 与 `cargo 1.94.0` 已就绪。

---

## 4. TDD 执行纪律（严格对齐 `tdd` Skill）

每承接一张工单（`C01`–`C10`），严格按以下四步循环推进：

1. **先对齐接缝（Seam Confirmation）**：
   - 开始写任何测试前，先复述本单在 [tickets.md](./tickets.md) 中列出的 **Seams（Catches / Misses）** 与第一个垂直切片计划，向用户确认后再动代码。
2. **垂直切片（Red → Green Loop）**：
   - 严禁水平切片（禁止先把整单所有测试写完再写实现）。
   - 每次只挑 1 个最小行为切片：**写 1 个失败测试（Red）→ 跑测试确认因预期原因失败 → 写最少代码使其变绿（Green）→ 进入下一个切片**。
3. **测试质量红线**：
   - 只测公开接口行为（Go 测领域公开方法 / `CLIAuthService` / `CLIAuthRepository` / `NewRouter`，前端测组件渲染与用户交互，Rust 测 CLI 命令 / 凭据 / 领域纯函数与 mock HTTP 契约），不 mock 内部协作者、不测私有方法、不写同义反复断言；重构留在单内全部切片变绿后的收尾阶段。
4. **每单收口门禁与工单流转**：
   - 改动 `backend/` 必跑：`cd backend && go test -race ./... && go build ./cmd/server && go build ./cmd/invite`
   - 改动 `deploy/cloudflare-edge/` 必跑：`cd deploy/cloudflare-edge && npm test`
   - 改动 `frontend/` 必跑：`cd frontend && npm run test && npm run lint && npm run build`
   - 改动 `cli/` 必跑：`cd cli && cargo test && cargo clippy --all-targets -- -D warnings && cargo build`
   - 每完成一张工单，按 `docs/agents/issue-tracker.md` 在对应 GitHub Issue（`#28`–`#37`）评论验收结果并关闭，同时在 Epic `#27` 勾选进度。

---

## 5. 新会话可直接复制的首条启动提示词（Bootstrap Prompt）

```text
请先完整阅读以下交接与工单文档，随后在当前分支 feat/spotway-cli 上严格按 TDD 流程（先确认 Seam，再逐条垂直切片 Red → Green）交付 SpotWay CLI 全栈需求（Epic #27，子工单 C01–C10 / #28–#37）：
1. docs/delivery/spotway-cli/handoff.md
2. docs/delivery/spotway-cli/tickets.md
3. docs/tech-design/cli-auth-backend/agent.md
4. AGENTS.md、backend/AGENTS.md、frontend/AGENTS.md 与 GLOSSARY.md
5. （进入前端工单 C04–C05 与 Rust 回执页 C06 时对照只读定稿原型：.scratch/spotway-cli/prototype/spotway-cli-auth.html，严禁将 .scratch/ 加入 git）

开局第 1 波无阻塞工单为 C01 (#28)、C04 (#31)、C06 (#33)。请先从 C01 (#28) 开始（如我指定并行再同步推进其他轨）；在写任何测试或代码前，请先列出 C01 准备落地的 TDD Seams（Catches / Misses）以及第一个垂直切片计划，等我确认后再开始第一轮 Red → Green。
```
