# SpotWay Gitee OAuth 2.0 登录与登录页优化 · 开发工单拆解

本清单将已敲定的后端技术方案（[source.md](../../tech-design/gitee-oauth-backend/source.md) / [agent.md](../../tech-design/gitee-oauth-backend/agent.md) 的 `S1`–`S16`）与已定稿的产品原型页面结构树（`.scratch/gitee-login/prototype/spotway-gitee-login.html`）拆解为 **6 张可独立 TDD 交付的垂直切片工单（`G01`–`G06`）**，并已同步建立为 GitHub Epic [#19](https://github.com/yangsijie666/spotway/issues/19) 的原生 Sub-Issues（`#20`–`#25`）及原生 `blocked_by` 依赖。

---

## 一、工单依赖拓扑与并行路径

```mermaid
flowchart LR
  G01["G01 (#20)<br/>认证域多渠道契约、配置校验与 GiteeClient"]
  G02["G02 (#21)<br/>多渠道认证服务（防混用）与空头像保留仓储"]
  G03["G03 (#22)<br/>HTTP Gitee 路由、分路径 Cookie 与后端 E2E"]

  G04["G04 (#23)<br/>前端 api.ts 扩展、双实心登录视图与灵动胶囊"]
  G05["G05 (#24)<br/>WorkspaceShell 双渠道接线与错误生命周期"]

  G06["G06 (#25)<br/>全栈联调、真实浏览器验收与双端门禁"]

  G01 --> G02
  G02 --> G03

  G04 --> G05

  G03 --> G06
  G05 --> G06
```

- **关键路径**：`G01 (#20) → G02 (#21) → G03 (#22) → G06 (#25)`（后端主链路）与 `G04 (#23) → G05 (#24) → G06 (#25)`（前端主链路）。
- **最大并行度**：
  - 第 1 波（开局无阻塞）：**后端 `G01 (#20)`** 与 **前端 `G04 (#23)`** 可立即并行启动；
  - 第 2 波：后端沿 `G02 (#21) → G03 (#22)` 推进，前端在 `G04` 完成后推进 `G05 (#24)`；
  - 第 3 波：`G03 (#22)` 与 `G05 (#24)` 均收口后进入 **`G06 (#25)`** 全栈联调与双端验收。

---

## 二、全量覆盖映射校验（零遗漏）

### 后端实施步骤映射（16 / 16）

| 工单 | GitHub Issue | 对应 `agent.md` 步骤 | 覆盖模块 / 接口 / 基础设施 |
| :--- | :---: | :--- | :--- |
| `G01` | [#20](https://github.com/yangsijie666/spotway/issues/20) | `S1`, `S2`, `S3`, `S4`, `S5`, `S6` | `domain/auth`（`ProviderGitee`、`IsSupportedOAuthProvider`、`ErrOAuthProviderNotConfigured`）；`config.go`（Gitee 环境变量、半配置阻断、生产单渠道最小校验）；`oauth/gitee_client.go`（对接 `https://gitee.com/oauth/authorize`、`https://gitee.com/oauth/token`、`https://gitee.com/api/v5/user`、`https://gitee.com/api/v5/emails`）；`backend/.env.example` |
| `G02` | [#21](https://github.com/yangsijie666/spotway/issues/21) | `S7`, `S8`, `S9`, `S10` | `auth_repository.go`（两条 `users` 更新语句增加非空头像保留条件，无 DB 迁移）；`application/auth/service.go`（`providers map`、`NewServiceWithProviders`、`oauthStatePayload.Provider` 防 Mix-Up、`StartOAuthLogin`/`CompleteOAuthCallback` 与既有 GitHub 方法兼容包装） |
| `G03` | [#22](https://github.com/yangsijie666/spotway/issues/22) | `S11`, `S12`, `S13`, `S14`, `S15`, `S16` | `response.go`（`CodeOAuthProviderUnavailable = 20008 / 503`）；`auth_handler.go` & `router.go`（`GET /api/v1/auth/gitee/login`、`GET /api/v1/auth/gitee/callback`、按回调路径隔离并清除 `spotway_oauth_state` Cookie、未配置渠道跳转 `oauth_upstream_failed`）；`cmd/server/main.go` 多渠道装配与启动阻断；真 PG16 后端 E2E |

### 原型页面结构树映射（100% 对齐 `.scratch/gitee-login/prototype/spotway-gitee-login.html`）

| 页面树节点 | 本次状态 | 归属工单 | GitHub Issue | 生产落位（`frontend/src/`） |
| :--- | :---: | :---: | :---: | :--- |
| `AuthSplitShell`（右侧舞台悬浮胶囊插槽） | **本次改动** | `G04` | [#23](https://github.com/yangsijie666/spotway/issues/23) | `src/features/auth/AuthSplitShell.tsx`, `src/features/auth/OAuthErrorPill.tsx`, `src/app/globals.css` |
| `├─ EditorialTripShowcase` | 占位（无调整） | — | — | 保持既有 `src/features/auth/EditorialTripShowcase.tsx` 不变 |
| `├─ LoginView`（双实心按钮栈 + 官方 Gitee 徽标 + 分渠道加载态 + 移除旧内联 Alert） | **本次改动** | `G04` | [#23](https://github.com/yangsijie666/spotway/issues/23) | `src/lib/api.ts`, `src/features/auth/showcaseData.ts`, `src/features/auth/LoginView.tsx`, `src/features/auth/__tests__/AuthViews.test.tsx` |
| `├─ WaitlistView` | 占位（无调整） | — | — | 保持既有 `src/features/auth/WaitlistView.tsx` 不变 |
| `└─ AuthErrorView` | 占位（无调整） | — | — | 保持既有 `src/features/auth/AuthErrorView.tsx` 不变 |
| `WorkspaceShell`（双渠道发起与灵动胶囊错误生命周期接线；工作区与顶栏 UI 不改） | **仅状态机接线** | `G05` | [#24](https://github.com/yangsijie666/spotway/issues/24) | `src/features/shell/WorkspaceShell.tsx`, `src/features/shell/WorkspaceShell.test.tsx` |
| 全栈联调与双主题/双视口真实浏览器验收 | 联调收口 | `G06` | [#25](https://github.com/yangsijie666/spotway/issues/25) | 全栈联调、真实浏览器逐屏核验与双端构建/测试门禁 |

> **显式排除项（不迁入生产）**：原型中的 `#proto-dock` 原型预览面板、模拟回调单选框与主题切换器；`EditorialTripShowcase` 占位框、`WaitlistView` 占位卡片、`AuthErrorView` 占位卡片与工作区占位内容（生产全部沿用既有真实组件）。

---

## 三、后端工单明细（Track B：`G01`–`G03`）

### G01（[#20](https://github.com/yangsijie666/spotway/issues/20)）｜认证领域多渠道契约、配置半配校验与 Gitee OAuth 客户端
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：无（可与前端 `G04 (#23)` 并行启动）
- **关联步骤**：`S1`, `S2`, `S3`, `S4`, `S5`, `S6` + `backend/.env.example`
- **目标与范围**：
  1. `backend/internal/domain/auth/entity.go`（`S1`）：新增 `ProviderGitee = "gitee"` 常量与 `IsSupportedOAuthProvider(provider string) bool`（匹配 `ProviderGitHub` 与 `ProviderGitee`），保持 `OAuthProviderClient` 与 `OAuthIdentityProfile` 不变。
  2. `backend/internal/domain/auth/errors.go`（`S2`）：新增哨兵错误 `ErrOAuthProviderNotConfigured = errors.New("oauth provider is not configured")`。
  3. `backend/internal/infrastructure/config/config.go`（`S3`）与 `config_test.go`（`S6`）：
     - `Config` 新增 `GiteeClientID`、`GiteeClientSecret`、`GiteeOAuthBaseURL`（默认 `https://gitee.com`）与 `GiteeAPIBaseURL`（默认 `https://gitee.com/api/v5`）；
     - `Validate()` 拦截 GitHub 或 Gitee 仅配 ID 或 Secret 的单边半配置；
     - `COOKIE_SECURE=true` 时调整为要求至少配置 1 个完整 OAuth 渠道即可启动，支持先发布代码再注入 Gitee 密钥。
  4. `backend/internal/infrastructure/oauth/gitee_client.go`（`S4`）与 `gitee_client_test.go`（`S5`）：
     - 实现 `domain.OAuthProviderClient`：`NewGiteeClient`、`NewGiteeClientWithBaseURLs`、`AuthorizeURL`（`https://gitee.com/oauth/authorize`，`response_type=code`、`scope=user_info emails`）、`ExchangeCode`（`application/x-www-form-urlencoded` 表单请求 `POST https://gitee.com/oauth/token`）、`FetchUserProfile`（`Authorization: Bearer` + `User-Agent: SpotWay-Backend` 请求 `GET https://gitee.com/api/v5/user`，经 `normalizeGiteeAvatar` 将后缀为 `no_portrait.png` 的默认头像置空）、`fetchVerifiedPrimaryEmail`（请求 `GET https://gitee.com/api/v5/emails`，经 `isPrimaryGiteeEmail` 通过 `json.RawMessage` 兼容字符串与数组 `scope` 字段，严格过滤 `state == "confirmed"` 且排除 `@user.noreply.gitee.com`，优先主邮箱，无命中返回 `domain.ErrVerifiedEmailRequired`）与 `doWithRetry`（5 秒超时、1 MiB 响应上限、网络/5xx 间隔 150 毫秒至多重试 1 次，4xx 不重试；单函数 <= 50 行）。
  5. `backend/.env.example`：补充 `GITEE_CLIENT_ID=` 与 `GITEE_CLIENT_SECRET=` 模板注释项。
- **TDD 接缝（Seams）**：
  - Seam 1：`domain.IsSupportedOAuthProvider` 与 `config.Load()` / `Config.Validate()`（`entity_test.go`、`config_test.go`）
    - *Catches*：渠道白名单、Gitee 端点默认值与覆盖、GitHub/Gitee 单边半配置报错、`COOKIE_SECURE=true` 下仅配 GitHub / 仅配 Gitee / 双空三分支。
    - *Misses*：进程启动退出与 HTTP 运行时分发。
  - Seam 2：`oauth.GiteeClient` 公开接口（`gitee_client_test.go` + `httptest.Server`）
    - *Catches*：授权 URL 编码、表单提交字段、`Bearer` 与 `User-Agent: SpotWay-Backend` 请求头、`state=confirmed` 与非 `@user.noreply.gitee.com` 过滤、`scope` 双格式解析、`no_portrait.png` 清空、5xx 重试 1 次成功与 4xx 零重试。
    - *Misses*：真实 Gitee 公网延迟与 WAF 变更。
- **垂直切片（Red → Green）**：
  1. `entity.go` + `errors.go` 渠道常量、校验函数与哨兵错误 → 2. `config.go` + `config_test.go` 半配置拦截与单渠道最小校验 → 3. `GiteeClient.AuthorizeURL` 与 `ExchangeCode`（含重试策略）→ 4. `GiteeClient.FetchUserProfile` 与 `fetchVerifiedPrimaryEmail`（含 `no_portrait.png` 归一化与 `scope` 双格式）→ 5. `backend/.env.example`。
- **验收标准（DoD）**：`cd backend && go test -race ./internal/domain/auth/... ./internal/infrastructure/config/... ./internal/infrastructure/oauth/... && go build ./cmd/server` 全绿。

---

### G02（[#21](https://github.com/yangsijie666/spotway/issues/21)）｜多渠道认证应用服务（防混用状态校验）与非空头像保留仓储
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`G01 (#20)`
- **关联步骤**：`S7`, `S8`, `S9`, `S10`
- **目标与范围**：
  1. `backend/internal/infrastructure/persistence/postgres/auth_repository.go`（`S7`）与 `auth_repository_test.go`（`S10`）：
     - 在 `UpsertUserByOAuthIdentityWithDefaultTrip` 的两条 `users` 更新语句中对 `avatar_url` 增加非空保留逻辑：
       - 身份命中分支：`avatar_url = CASE WHEN $3 <> '' THEN $3 ELSE users.avatar_url END`；
       - 邮箱冲突分支：`avatar_url = CASE WHEN EXCLUDED.avatar_url <> '' THEN EXCLUDED.avatar_url ELSE users.avatar_url END`；
     - 补充真实 PostgreSQL 16 仓储集成测试：新 Gitee 用户建档生成 `activated_at IS NULL` + 1 天默认空行程；同邮箱先 GitHub 激活后 Gitee 空头像登录复用原 `user_id` 并保留 `activated_at` 与原非空头像；不同邮箱下 GitHub 与 Gitee 相同数值型 `provider_user_id` 互不冲突。
  2. `backend/internal/application/auth/service.go`（`S8`）与 `service_test.go`（`S9`）：
     - `Service.provider` 重构为 `providers map[string]domain.OAuthProviderClient`，新增 `NewServiceWithProviders(repo, providers, cfg)`，保留 `NewService` 兼容单渠道 GitHub 包装；
     - `oauthStatePayload` 新增 `Provider string \`json:"provider"\``；`LoginStartResult` 新增 `CallbackPath string`；
     - 实现 `StartOAuthLogin(provider, redirectPath)`（渠道未注册返回 `domain.ErrOAuthProviderNotConfigured`，生成 `/api/v1/auth/github/callback` 或 `/api/v1/auth/gitee/callback`）与 `CompleteOAuthCallback(ctx, provider, code, queryState, stateCookieValue)`（强校验 `payload.Provider == provider` 与 `profile.Provider == provider`，否则返回 `domain.ErrInvalidOAuthState`）；
     - 保留 `StartGitHubLogin` 与 `CompleteGitHubCallback` 委托包装，新增 `StartGiteeLogin` 与 `CompleteGiteeCallback`。
- **TDD 接缝（Seams）**：
  - Seam 1：`application/auth.Service` 多渠道用例（`service_test.go`，内存 `AuthRepository` + 双桩 `OAuthProviderClient`）
    - *Catches*：双渠道正常登录回调、GitHub 状态 Cookie 重放到 Gitee 回调及反向重放均返 `ErrInvalidOAuthState`、未注册渠道返 `ErrOAuthProviderNotConfigured`、既有 `NewService`/`StartGitHubLogin`/`CompleteGitHubCallback` 回归兼容。
    - *Misses*：真实 PostgreSQL SQL 约束。
  - Seam 2：真实 PostgreSQL 16 `AuthRepository` 集成测试（`auth_repository_test.go`）
    - *Catches*：邮箱自动合并、激活态继承、空头像不覆盖原非空头像、`(provider, provider_user_id)` 复合唯一索引隔离与默认行程幂等。
    - *Misses*：HTTP Cookie 路径隔离与重定向映射。
- **垂直切片（Red → Green）**：
  1. `auth_repository.go` 空头像保留条件 + 真 PG16 集成测试 → 2. `Service` `providers` 注册表与 `NewServiceWithProviders` → 3. `StartOAuthLogin` / `StartGiteeLogin` 与未配置渠道拦截 → 4. `CompleteOAuthCallback` / `CompleteGiteeCallback` 跨渠道防 Mix-Up 校验。
- **验收标准（DoD）**：`cd backend && go test -race ./internal/domain/auth/... ./internal/application/auth/... ./internal/infrastructure/persistence/postgres/... && go build ./cmd/server` 全绿。

---

### G03（[#22](https://github.com/yangsijie666/spotway/issues/22)）｜HTTP Gitee OAuth 公开路由、Cookie 路径隔离、服务端装配与后端 E2E
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`G02 (#21)`
- **关联步骤**：`S11`, `S12`, `S13`, `S14`, `S15`, `S16`
- **覆盖接口**：`GET /api/v1/auth/gitee/login`、`GET /api/v1/auth/gitee/callback`、`GET /api/v1/auth/github/login`、`GET /api/v1/auth/github/callback`
- **目标与范围**：
  1. `backend/internal/interfaces/http/response.go`（`S11`）：新增 `CodeOAuthProviderUnavailable = 20008`（HTTP 503，默认文案 `"oauth provider is not configured"`）并在 `writeDomainError` 映射 `domainAuth.ErrOAuthProviderNotConfigured`。
  2. `backend/internal/interfaces/http/auth_handler.go`（`S12`）与 `router.go`（`S13`）：
     - 抽出 `oauthLogin(w, r, provider)`、`oauthCallback(w, r, provider)` 与 `oauthCallbackPath(provider)`；
     - `oauthLogin` 遇 `domain.ErrOAuthProviderNotConfigured` 时输出带 `provider` 字段的告警日志并 302 跳转 `FrontendErrorRedirectURL("oauth_upstream_failed")`；成功时以 `res.CallbackPath` 作为 `spotway_oauth_state` 的 `Path` 下发 Cookie；
     - `oauthCallback` 入口无条件按对应回调路径立即清理 `spotway_oauth_state`（`Max-Age=-1`），4 类失败精确映射为 `oauth_denied`、`oauth_state_invalid`、`oauth_verified_email_required`、`oauth_upstream_failed`；
     - `GitHubLogin` / `GitHubCallback` 改调通用方法并新增 `GiteeLogin` / `GiteeCallback`；在 `NewRouter` 公开区注册 `GET /api/v1/auth/gitee/login` 与 `GET /api/v1/auth/gitee/callback`。
  3. `backend/cmd/server/main.go`（`S14`）：仅对成对非空凭据分别构造 `NewGitHubClientWithBaseURLs` 与 `NewGiteeClientWithBaseURLs` 填入 `providers` 传入 `appauth.NewServiceWithProviders`，启动日志输出已启用渠道列表；`server` 模式下 `cfg.Validate()` 返回错误时直接以退出码 1 终止启动。
  4. `backend/internal/interfaces/http/auth_handler_test.go`（`S15`）与 `e2e_test.go`（`S16`）：补齐路由/处理器单测与真 PG16 `TestGiteeOAuthAndCrossProviderAccountLinkE2E`。
- **TDD 接缝（Seams）**：
  - Seam 1：`NewRouter` + `AuthHandler` HTTP 测试（`auth_handler_test.go`）
    - *Catches*：路由注册、分路径 Cookie 隔离与清除、未配置渠道 302 跳转而非原始 JSON、4 类错误码精确映射、跨渠道 state 拦截与 GitHub 回归。
    - *Misses*：真实数据库事务与进程装配。
  - Seam 2：真 PG16 + 全路由 E2E（`e2e_test.go`）
    - *Catches*：已激活 GitHub 用户随后走 Gitee 同邮箱（空头像）直通工作区且保留原行程与原头像、全新邮箱经 Gitee 进 `waitlisted` 且含 1 天默认行程、既有 17 路由全绿。
    - *Misses*：浏览器 UI 呈现。
- **垂直切片（Red → Green）**：
  1. `response.go` 注册 `CodeOAuthProviderUnavailable (20008)` → 2. `auth_handler.go` 参数化 `oauthLogin`/`oauthCallback` 与 `GiteeLogin`/`GiteeCallback` → 3. `router.go` 注册路由与 `auth_handler_test.go` 全场景 → 4. `cmd/server/main.go` 多渠道装配与启动门禁 → 5. `e2e_test.go` 新增双渠道合并 E2E。
- **验收标准（DoD）**：`cd backend && go test -race ./... && go build ./cmd/server && go build ./cmd/invite` 全绿。

---

## 四、前端工单明细（Track F：`G04`–`G05`）

### G04（[#23](https://github.com/yangsijie666/spotway/issues/23)）｜前端 API 协议扩展与双实心登录视图及零位移灵动胶囊错误提示
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：无（API 路径与 4 类错误码契约已在 `source.md` 锁定，可与后端 `G01 (#20)` 并行启动）
- **原型参考**：`.scratch/gitee-login/prototype/spotway-gitee-login.html`（`AuthSplitShell` 悬浮胶囊区、`LoginView` 双实心主按钮栈、`OAUTH_ERRORS` 4 类结构化文案与语义图标、Gitee 官方 `#C71D23` SVG 徽标、浅/深双主题胶囊样式）
- **目标与范围**：
  1. `frontend/src/lib/api.ts` + `api.test.ts`：新增 `API_ERROR_CODES.OAUTH_PROVIDER_UNAVAILABLE = 20008`、`OAuthProvider = "github" | "gitee"`、`spotwayApi.getOAuthLoginUrl(provider, redirectPath = "/")` 与 `spotwayApi.getGiteeLoginUrl(redirectPath = "/")`（`getGitHubLoginUrl` 保持向后兼容）。
  2. `frontend/src/features/auth/showcaseData.ts`：新增 `OAuthErrorIconKind = "mail" | "cancel" | "shield" | "alert"`、`OAuthErrorNotice`、`OAUTH_ERROR_NOTICES`（4 类文案逐字对齐定稿原型）与 `resolveOAuthErrorNotice(errorKey)`（含未知错误键兜底），保留 `OAUTH_ERROR_COPY` 兼容导出。
  3. `frontend/src/features/auth/OAuthErrorPill.tsx`（新建）、`AuthSplitShell.tsx`、`frontend/src/app/globals.css`：
     - `AuthSplitShell` 新增可选 `stageNotice?: React.ReactNode` 插槽，定位于右侧 `.relative` 动作舞台独立层（桌面 `lg:absolute lg:top-7 lg:left-1/2 lg:-translate-x-1/2`，移动 `< lg` `fixed bottom-[max(24px,env(safe-area-inset-bottom,0px))] left-1/2 -translate-x-1/2`），保证显示与关闭错误提示时主表单区 **0px 垂直位移**；
     - `OAuthErrorPill` 复刻深黑曜石 `rounded-full` 灵动胶囊（浅色 `#18181B` / `.dark .sw-auth-shell` 下 `#1B1E27`、暖红 26px 图标圆徽章、短标题 + `·` + 说明 + 竖分割线 + `aria-label="关闭提示"` 关闭按钮、`role="alert"`、常驻至用户关闭或重登、窄屏 `<= 520px` 圆角 `16px` 折行、遵守 `useReducedMotion()`）；
     - 胶囊 token 限定在 `.sw-auth-shell` 作用域，不触碰工作区 `.dark` 全局底色 `#151515`。
  4. `frontend/src/features/auth/LoginView.tsx` + `AuthViews.test.tsx`：
     - 双实心主按钮栈（`Button variant="primary" size="lg"` × 2，`gap-3`）：`使用 GitHub 登录` + `使用 Gitee 登录`（内置官方 `#C71D23` + 白色底圆 `GiteeMark` SVG）；
     - Props 升级为 `submittingProvider?: OAuthProvider | null`、`onGitHubLogin: () => void`、`onGiteeLogin: () => void`；点击单一渠道时仅当前按钮显示 `LoaderCircle` + `正在前往 GitHub 登录…` / `正在前往 Gitee 登录…`（`aria-busy="true"`），另一按钮保持原样式且 `disabled` 互斥防双发；
     - 移除旧内联 `<BeAlert>` 渲染。
- **TDD 接缝（Seams）**：
  - Seam 1：`frontend/src/lib/api.ts`（`api.test.ts`）
    - *Catches*：`getOAuthLoginUrl("gitee", "/")`、`getGiteeLoginUrl`、`getGitHubLoginUrl` URL 构造与 `OAUTH_PROVIDER_UNAVAILABLE = 20008`。
    - *Misses*：浏览器实际跳转导航。
  - Seam 2：`OAuthErrorPill`、`AuthSplitShell`、`LoginView` 组件交互单测（`AuthViews.test.tsx`）
    - *Catches*：双实心按钮回调、单渠道独立加载态与另一按钮互斥禁用、4 类 `OAUTH_ERROR_NOTICES` 文案与未知 key 兜底、`role="alert"` 与关闭回调、`LoginView` 仍无内测/排队/邀请码字样。
    - *Misses*：真实浏览器深浅双主题像素还原与零位移核验（留待 `G06`）。
- **垂直切片（Red → Green）**：
  1. `api.ts` + `api.test.ts` → 2. `showcaseData.ts` 结构化错误元数据与兜底解析 → 3. `OAuthErrorPill.tsx` + `AuthSplitShell.tsx` (`stageNotice`) + `globals.css` 作用域 token → 4. `LoginView.tsx` 双实心主按钮与分渠道加载态 + `AuthViews.test.tsx`。
- **验收标准（DoD）**：`cd frontend && npm run test && npm run lint && npm run build` 全绿。

---

### G05（[#24](https://github.com/yangsijie666/spotway/issues/24)）｜`WorkspaceShell` 双渠道登录接入与灵动胶囊错误生命周期集成
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`G04 (#23)`
- **原型参考**：`.scratch/gitee-login/prototype/spotway-gitee-login.html`（错误提示触发与关闭、点击登录清错、按渠道独立进入提交态）
- **目标与范围**：
  1. `frontend/src/features/shell/WorkspaceShell.tsx`：
     - 将 `oauthBanner` 升级为 `oauthErrorKey: string | null`，从 `window.location.search` 解析 `error` 并通过 `resolveOAuthErrorNotice` 渲染；
     - 新增 `handleDismissOAuthError`：清空 `oauthErrorKey` 并通过 `window.history.replaceState` 仅移除 URL 中的 `error` 查询参数（保留其他参数与 pathname/hash），防止关闭后刷新页面重复弹窗；
     - 将 `oauthSubmitting` 升级为 `submittingProvider: OAuthProvider | null`，提取 `handleOAuthLogin(provider: OAuthProvider)`（先清错并清理 URL `error` 参数、再设 `submittingProvider`、调用 `spotwayApi.getOAuthLoginUrl(provider, "/")` 导航），分别绑定 `onGitHubLogin` 与 `onGiteeLogin`；
     - 仅在 `authState === "unauthenticated"` 时将 `<OAuthErrorPill>` 传入 `<AuthSplitShell stageNotice={...}>`；
     - 保持 `AppTopBar`、`WaitlistView`、`AuthErrorView` 及工作区行为零回归。
  2. `frontend/src/features/shell/WorkspaceShell.test.tsx`：
     - 新增 Gitee 与 GitHub 双渠道点击跳转与互斥加载态用例；
     - 新增 4 类 URL `?error=` 参数渲染灵动胶囊、点击关闭清除胶囊并移除地址栏 `error` 参数、点击登录按钮前自动清错、切入 `waitlisted`/`authenticated` 不展示胶囊用例；
     - 全量回归既有排队页、邀请码核销、`500` 进 `AuthErrorView` 与工作区用例。
- **TDD 接缝（Seams）**：
  - Seam 1：`WorkspaceShell.test.tsx`（mock `spotwayApi` + `onNavigate` prop）
    - *Catches*：双渠道 URL 跳转、单渠道提交态与互斥禁用、4 类 `?error=` 解析与未知 key 兜底、关闭同步清理 `window.location.search`、发起新登录自动清错、既有状态机零回归。
    - *Misses*：真实前后端 Cookie 跨域往返与浏览器像素验收。
- **垂直切片（Red → Green）**：
  1. `submittingProvider` + `handleOAuthLogin` 双按钮跳转测试 → 2. `oauthErrorKey` 挂载 `OAuthErrorPill` 至 `stageNotice`（仅 `unauthenticated`）→ 3. `handleDismissOAuthError` 同步清理 URL `?error=` → 4. 重登自动清错与既有全量回归。
- **验收标准（DoD）**：`cd frontend && npm run test && npm run lint && npm run build` 全绿。

---

## 五、联调与收口工单（Track E：`G06`）

### G06（[#25](https://github.com/yangsijie666/spotway/issues/25)）｜双渠道全栈联调、真实浏览器视觉验收与双端验证门禁收口
- **标签**：`ready-for-agent`, `enhancement`
- **前置依赖**：`G03 (#22)`, `G05 (#24)`
- **目标与范围**：
  1. 本地启动 `docker compose up -d`（PG16 + PgBouncer + MinIO），验证零新增迁移、半配置凭据阻断启动、仅配 GitHub 时生产模式正常启动且 `/api/v1/auth/gitee/login` 跳转 `/?error=oauth_upstream_failed`；
  2. 验证双渠道完整链路：新 Gitee 用户建档进 `waitlisted` + 1 天默认行程；同邮箱已激活 GitHub 老用户以 Gitee（空头像）登录直通 `active` 工作区且保留原行程与原非空头像；双标签页并行登录互不覆盖状态 Cookie；跨渠道状态重放跳转 `/?error=oauth_state_invalid`；
  3. 真实浏览器双主题（浅/深）+ 双视口（桌面 `1440×900` / 移动 `390×844`）逐屏对照定稿原型 `.scratch/gitee-login/prototype/spotway-gitee-login.html`：验证双实心按钮、官方 `#C71D23` Gitee 徽标、4 类灵动胶囊（0px 按钮位移、关闭后刷新不复现）、单渠道提交态与既有工作区顶栏零回归；
  4. 强制双端验证门禁全绿：
     - `cd backend && go test -race ./... && go build ./cmd/server && go build ./cmd/invite`
     - `cd frontend && npm run test && npm run lint && npm run build`
  5. 确认 `.scratch/` 原型草稿目录未被误提交到 `main`。
