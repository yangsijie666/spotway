# SpotWay Gitee OAuth 2.0 登录与登录页优化 · TDD 开发交付交接文档

> **用途**：供新会话零失忆接棒开发。开新会话后先读本文档与 [tickets.md](./tickets.md)，即可对照已敲定的后端技术方案与定稿产品原型，按 **TDD 垂直切片（Red → Green）** 逐单交付 `G01`–`G06`（GitHub Epic [#19](https://github.com/yangsijie666/spotway/issues/19) 子工单 `#20`–`#25`）。

---

## 1. 必读事实来源（Source of Truth）

按优先级查阅，任何命名、协议字段、安全校验或视觉文案冲突以下列文档为准：

| 类型 | 路径 / 链接 | 用途 |
| :--- | :--- | :--- |
| 仓库总规则与门禁 | `AGENTS.md` | 强制验证门禁、模块规范与 Issue Tracker 索引 |
| 后端规范 | `backend/AGENTS.md` | Go DDD 分层、单向依赖、标准 JSON 信封与数据库迁移规范 |
| 前端规范 | `frontend/AGENTS.md` | Next.js 16 规则、API 收口 `src/lib/api.ts`、Logo 复用 `src/components/BrandLogo.tsx` |
| 领域统一词表 | `GLOSSARY.md` | 领域术语与禁用词 |
| 品牌规范 | `docs/brand/README.md` | 品牌中文名「标点旅行」、色值 token 与字标规范 |
| 后端技术方案（源） | `docs/tech-design/gitee-oauth-backend/source.md` | 单一事实源（已过 `validate.py` 0 错 0 警） |
| 后端技术方案（评审稿） | `docs/tech-design/gitee-oauth-backend/human.md` | 含 5 张经 `mmdc` 实渲染校验的 Mermaid 图、8 组 API 契约与风险矩阵 |
| 后端实施清单 | `docs/tech-design/gitee-oauth-backend/agent.md` | 3 Phase / 16 个文件级步骤 `S1`–`S16` |
| 完整工单拆解 | `docs/delivery/gitee-login/tickets.md` | `G01`–`G06`（`#20`–`#25`）依赖拓扑、TDD 接缝（Seams）、垂直切片与 DoD |
| GitHub Epic & 子工单 | `yangsijie666/spotway` Epic `#19`（子工单 `#20`–`#25`） | 原生 Sub-Issues 与原生 `blocked_by` 依赖，用 `gh` CLI 追踪与关闭 |
| 定稿产品原型（只读） | `.scratch/gitee-login/prototype/spotway-gitee-login.html` | 页面结构树、双实心按钮、官方 Gitee 徽标、灵动胶囊样式与 4 类文案唯一参照（**严禁将 `.scratch/` `git add` 到 `main`**） |

---

## 2. 已锁定的 10 条架构与产品硬约定（切勿回退或漂移）

### 后端多渠道架构与安全边界
1. **零数据库迁移**：
   - 既有 `user_identities.provider` 为 `VARCHAR(32) NOT NULL CHECK (btrim(provider) <> '')` 且唯一约束为 `UNIQUE (provider, provider_user_id)`，本期**不新增任何 SQL 迁移文件**；
   - 同已验证邮箱的 GitHub 与 Gitee 账号通过 `users.email` 唯一约束自动归属同一 `user_id`，保留原有 `activated_at` 激活态与既有行程数据；新 Gitee 用户沿用 `activated_at = NULL`（`waitlisted`）与默认 1 天空行程幂等初始化。
2. **Gitee OAuth 2.0 协议适配细节（`internal/infrastructure/oauth/gitee_client.go`）**：
   - 授权地址：`GET https://gitee.com/oauth/authorize`，必须携带 `response_type=code` 与 `scope=user_info emails`；
   - 换取令牌：`POST https://gitee.com/oauth/token`，必须使用 `application/x-www-form-urlencoded` 表单请求（`grant_type=authorization_code`、`code`、`client_id`、`client_secret`、`redirect_uri`）并携带 `Accept: application/json` 与 `User-Agent: SpotWay-Backend`；
   - 资料与邮箱接口：`GET https://gitee.com/api/v5/user` 与 `GET https://gitee.com/api/v5/emails` 均通过请求头 `Authorization: Bearer <access_token>` 认证（**禁止**把 `access_token` 拼入 URL 查询参数），并固定携带 `User-Agent: SpotWay-Backend` 规避上游 WAF 拦截；
   - 邮箱可信过滤：仅采信 `state` 忽略大小写等于 `"confirmed"` 且后缀非 `@user.noreply.gitee.com` 的真实邮箱；`scope` 字段用 `json.RawMessage` 同时兼容 `["primary", ...]` 数组与 `"primary"` 单字符串格式（同时兼容可选 `primary: true` 布尔字段），优先取主邮箱，次选首个已确认真实邮箱；无命中返回 `domain.ErrVerifiedEmailRequired`；
   - 网络容错：单次超时 5 秒、响应体读取上限 1 MiB、仅对网络错误或 HTTP 5xx 按 150 毫秒间隔至多重试 1 次（4xx 立即失败不重试）；单个函数控制在 50 行以内。
3. **空头像与占位图防覆写**：
   - `GiteeClient.FetchUserProfile` 将后缀为 `no_portrait.png` 的 Gitee 默认占位头像归一化为空字符串 `""`；
   - `AuthRepository.UpsertUserByOAuthIdentityWithDefaultTrip` 的两条 `users` 更新 SQL（身份命中分支与邮箱冲突分支）对 `avatar_url` 均采用 `CASE WHEN ... <> '' THEN ... ELSE users.avatar_url END`，确保无头像第三方登录绝不覆盖既有真实头像。
4. **防跨渠道 OAuth Mix-Up 攻击（RFC 9700）**：
   - `oauthStatePayload` 新增 `Provider string \`json:"provider"\`` 并纳入 HMAC-SHA256 签名；`CompleteOAuthCallback` 强校验 `payload.Provider == provider` 且 `profile.Provider == provider`，否则返回 `domain.ErrInvalidOAuthState`；
   - `AuthHandler` 将 `spotway_oauth_state` Cookie 的 `Path` 按渠道隔离为 `/api/v1/auth/github/callback` 与 `/api/v1/auth/gitee/callback`，保证双标签页并行登录互不覆盖；回调入口无条件立即清除该路径 Cookie（`Max-Age=-1`）。
5. **向后兼容既有 GitHub 契约与测试**：
   - `internal/infrastructure/oauth/github_client.go` 零改动；
   - `appauth.Service` 新增 `NewServiceWithProviders`、`StartOAuthLogin`、`CompleteOAuthCallback`、`StartGiteeLogin`、`CompleteGiteeCallback`，同时保留 `NewService`、`StartGitHubLogin`、`CompleteGitHubCallback` 作为单行兼容包装，不破坏存量测试与既有 GitHub 路由行为；
   - Cloudflare Edge Worker（`deploy/cloudflare-edge/src/worker.js`）已对 `/api/*` 透传 `Set-Cookie` 与 `Location`，本期无需改动。
6. **配置启动门禁与零停机滚动上线**：
   - `Config.Validate()` 拦截任意单边半配置（GitHub 或 Gitee 仅设 `CLIENT_ID` 或 `CLIENT_SECRET` 之一）；`cmd/server/main.go` 在 `server` 模式下 `cfg.Validate()` 返回错误即退出码 1；
   - 生产模式（`COOKIE_SECURE=true`）只需至少配置 1 个完整 OAuth 渠道即可启动，允许先发布代码再注入 Gitee 密钥；
   - 若用户点击未配置渠道的 `/api/v1/auth/<provider>/login`，`AuthHandler` 捕获 `domain.ErrOAuthProviderNotConfigured`，记录带 `provider` 字段的 `slog.Warn` 日志并 302 重定向至 `/?error=oauth_upstream_failed`（避免向浏览器暴露原始 JSON）；同时在 `response.go` 注册 `CodeOAuthProviderUnavailable = 20008`（HTTP `503`）兜底。

### 前端定稿原型视觉与交互硬约定（切勿擅自改样式或文案）
7. **双实心主按钮栈（`LoginView.tsx`）**：
   - 两条登录按钮均使用 SpotWay BeUI `Button variant="primary" size="lg"`（浅色 `#171717` / `#fafafa`，深色 `.dark .sw-auth-shell` 下 `#f5f5f5` / `#0B0C0F`，高度 `44px`，全圆角 `rounded-full`，间距 `gap-3`）；
   - 顺序与文案固定：上 `使用 GitHub 登录`（原 `GitHubMark`）、下 `使用 Gitee 登录`（官方 `#C71D23` + 白底圆 `GiteeMark` SVG，完整路径见 `.scratch/gitee-login/prototype/spotway-gitee-login.html` 第 2183–2184 行）；
   - 分渠道独立提交态：`submittingProvider: "github" | "gitee" | null`，点击单一渠道时仅当前按钮显示 `LoaderCircle` + `正在前往 GitHub 登录…` / `正在前往 Gitee 登录…`（`aria-busy="true"`），另一按钮保持原图标文案并 `disabled`。
8. **零位移悬浮灵动胶囊错误提示（`OAuthErrorPill.tsx` + `AuthSplitShell.tsx`）**：
   - **彻底移除** `LoginView` 内的 `<BeAlert>` 占位块，改为通过 `AuthSplitShell` 的 `stageNotice` 插槽渲染在右侧动作舞台的独立定位层（桌面 `>= 1024px` 顶部居中 `top: 28px`，移动 `< 1024px` 底部居中 `bottom: max(24px, env(safe-area-inset-bottom))`），出现与关闭时登录按钮 **0px 垂直位移**；
   - 胶囊采用深黑曜石 `rounded-full`（浅色 `#18181B` / 深色 `#1B1E27`，窄屏 `<= 520px` 折行 `rounded-2xl`）+ 26px 暖红语义图标圆徽章 + 短标题 + `·` + 简短说明 + 竖分割线 + `关闭提示` 按钮，`role="alert"`，**常驻不自动消失**，直至用户手动关闭或重新发起登录；
   - 手动关闭胶囊或重新点击登录按钮时，同步使用 `window.history.replaceState` 移除 URL 查询参数中的 `error`（保留其他查询参数），防止刷新页面重复弹错。
9. **4 类已定稿错误文案（逐字对齐原型 `OAUTH_ERRORS`）**：
   - `oauth_verified_email_required`：`需要已验证邮箱` · `请先完成邮箱验证后再登录`（图标：`Mail`）
   - `oauth_denied`：`已取消登录授权` · `可重新选择登录方式`（图标：`XCircle`）
   - `oauth_state_invalid`：`登录状态已失效` · `请重新发起登录`（图标：`ShieldAlert`）
   - `oauth_upstream_failed`：`登录服务暂不可用` · `第三方平台响应异常，请稍后重试`（图标：`AlertCircle`）
   - 未知 `error` 键兜底：`登录未完成` · `请尝试重新登录`（图标：`AlertCircle`）
10. **严格限定改动范围（防范围蔓延）**：
    - 本期**不改动** `EditorialTripShowcase`、`WaitlistView`、`AuthErrorView`、`AppTopBar` 与工作区主界面；
    - 本期**不新增**账号设置页或手动解绑/绑定第三方账号功能；
    - `LoginView` 依然**严禁**出现「内测」「排队」「邀请码」等登录前劝退措辞；
    - 严禁把原型中的 `#proto-dock` 预览抽屉或模拟回调代码带入生产代码。

---

## 3. 仓库当前状态与前置注意事项

- **当前分支**：`main @ 70bd788`（`auth-waitlist-invite` 全栈功能已合入）
- **当前工作树状态**（零生产业务代码改动，均为本需求设计资产）：
  - `?? docs/tech-design/gitee-oauth-backend/`（`source.md`, `human.md`, `agent.md` — 建议随 docs commit 入库）
  - `?? docs/delivery/gitee-login/`（`tickets.md`, `handoff.md` — 建议随 docs commit 入库）
  - `?? .scratch/gitee-login/prototype/spotway-gitee-login.html`（定稿单文件交互原型 — **仅作本地只读参考，切勿 `git add` 到 `main`**）
- **测试底座现状**：
  - 后端：Go 测试运行命令 `cd backend && go test -race ./...`；集成/E2E 依赖本地 PostgreSQL 16 + PgBouncer（默认连接 `postgres://spotway:spotway_dev@localhost:6432/spotway?sslmode=disable`，由根目录 `docker-compose.yml` 管理）；
  - 前端：`frontend/package.json` 已预装 `vitest`、`@testing-library/react`、`@testing-library/user-event`、`jsdom`，运行命令为 `cd frontend && npm run test`（无需另装依赖）。

---

## 4. TDD 执行纪律（严格对齐 `tdd` Skill）

每承接一张工单（`G01`–`G06`），严格按以下四步循环推进：

1. **先对齐接缝（Seam Confirmation）**：
   - 开始写任何测试前，先复述本单在 [tickets.md](./tickets.md) 中列出的 **Seams（Catches / Misses）** 与第一个垂直切片计划，向用户确认后再动代码。
2. **垂直切片（Red → Green Loop）**：
   - 严禁水平切片（禁止先把整单所有测试写完再写实现）。
   - 每次只挑 1 个最小行为切片：**写 1 个失败测试（Red）→ 跑测试确认因预期原因失败 → 写最少代码使其变绿（Green）→ 进入下一个切片**。
3. **测试质量红线**：
   - 只测公开接口行为（后端测 `GiteeClient` / `Service` / `AuthRepository` / `NewRouter` 公开入口，前端测组件渲染与用户交互），不 mock 内部协作者、不测私有方法、不写同义反复断言；重构留在单内全部切片变绿后的收尾阶段。
4. **每单收口门禁与工单流转**：
   - 改动 `backend/` 必跑：`cd backend && go test -race ./... && go build ./cmd/server && go build ./cmd/invite`
   - 改动 `frontend/` 必跑：`cd frontend && npm run test && npm run lint && npm run build`
   - 每完成一张工单，按 `docs/agents/issue-tracker.md` 在对应 GitHub Issue（`#20`–`#25`）评论验收结果并关闭（同时在 Epic `#19` 勾选进度）。

---

## 5. 新会话可直接复制的首条启动提示词（Bootstrap Prompt）

```text
请先完整阅读以下交接与工单文档，随后严格按 TDD 流程（先确认 Seam，再逐条垂直切片 Red → Green）从工单 G01（GitHub #20）开始交付 SpotWay Gitee OAuth 2.0 登录功能：
1. docs/delivery/gitee-login/handoff.md
2. docs/delivery/gitee-login/tickets.md
3. docs/tech-design/gitee-oauth-backend/agent.md
4. backend/AGENTS.md 与 frontend/AGENTS.md
5. （进入前端工单 G04–G05 时对照只读定稿原型：.scratch/gitee-login/prototype/spotway-gitee-login.html）

在写任何测试或代码前，请先列出 G01 准备落地的 TDD Seams（Catches / Misses）以及第一个垂直切片计划，等我确认后再开始第一轮 Red → Green。
```
