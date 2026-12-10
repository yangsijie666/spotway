<!-- AUTO-GENERATED FROM source.md, DO NOT EDIT -->

# 技术方案：SpotWay Gitee OAuth 登录后端

## 概述
本方案在 SpotWay 既有 Go 领域驱动设计（DDD，Domain-Driven Design）认证上下文中新增 Gitee 开放授权（OAuth，Open Authorization）2.0 登录渠道，并将现有单渠道 GitHub 认证编排演进为按渠道标识分发的多渠道结构。服务端新增 `GiteeClient` 对接 Gitee 授权、换取访问令牌与读取已确认邮箱接口，同时在基于哈希的消息认证码（HMAC，Hash-based Message Authentication Code）签名的防跨站请求伪造（CSRF，Cross-Site Request Forgery）状态载荷中绑定渠道标识与回调路径，防止跨渠道状态混用。持久化层复用既有 `users`、`user_identities`、`user_sessions` 与 `trips` 表结构，无需数据库结构迁移，同已验证邮箱的 GitHub 与 Gitee 账号在登录时自动归属同一用户并保留其激活态与行程数据。

## 需求
- R1: 认证领域层在 `internal/domain/auth` 新增渠道常量 `ProviderGitee = "gitee"`、校验函数 `IsSupportedOAuthProvider` 与哨兵错误 `ErrOAuthProviderNotConfigured`，继续复用既有 `OAuthProviderClient` 端口与 `OAuthIdentityProfile` 值对象。
- R2: 基础设施层新增 `GiteeClient` 实现 `domain.OAuthProviderClient`，支持通过 `GITEE_CLIENT_ID`、`GITEE_CLIENT_SECRET`、`GITEE_OAUTH_BASE_URL`（默认 `https://gitee.com`）与 `GITEE_API_BASE_URL`（默认 `https://gitee.com/api/v5`）配置；授权地址请求 `response_type=code` 与 `scope=user_info emails`，换取访问令牌采用 `application/x-www-form-urlencoded` 表单请求，读取资料与邮箱时通过请求头 `Authorization: Bearer` 传递令牌并携带固定 `User-Agent: SpotWay-Backend`。
- R3: `GiteeClient` 读取 `GET /api/v5/emails` 后过滤状态为 `state == "confirmed"` 且非 `@user.noreply.gitee.com` 占位域名的真实邮箱，优先选取主邮箱（`primary` 为真或 `scope` 包含 `"primary"`），无主邮箱时回落至首个已确认真实邮箱；若账号无符合条件的已确认邮箱则返回 `domain.ErrVerifiedEmailRequired`。
- R4: 认证应用服务 `internal/application/auth/service.go` 将单一 `provider` 成员重构为 `providers map[string]domain.OAuthProviderClient`，新增 `NewServiceWithProviders` 构造函数并保留 `NewService` 兼容包装；通用化 `StartOAuthLogin(provider, redirectPath)` 与 `CompleteOAuthCallback(ctx, provider, code, queryState, stateCookieValue)`，在签名后的 `oauthStatePayload` 中新增 `provider` 字段并在回调时严格校验渠道一致性，防范跨渠道状态重放。
- R5: 超文本传输协议（HTTP，Hypertext Transfer Protocol）接入层新增 `GET /api/v1/auth/gitee/login` 与 `GET /api/v1/auth/gitee/callback` 两条公开路由，与既有 `/api/v1/auth/github/login`、`/api/v1/auth/github/callback` 共用按渠道参数化的处理器逻辑；每个渠道的 `spotway_oauth_state` Cookie 均限定在各自回调路径下，使双标签页并行发起 GitHub 与 Gitee 登录互不覆盖。
- R6: 登录与回调错误全部采用与定稿前端原型一致的平台中立重定向错误码：`access_denied` 跳转 `/?error=oauth_denied`，状态缺失、过期、篡改或跨渠道不匹配跳转 `/?error=oauth_state_invalid`，缺少已确认真实邮箱跳转 `/?error=oauth_verified_email_required`，上游故障或渠道未配置跳转 `/?error=oauth_upstream_failed`。
- R7: 认证持久化层 `AuthRepository.UpsertUserByOAuthIdentityWithDefaultTrip` 复用既有 `users` 与 `user_identities` 写入链路，在 `ON CONFLICT (email) DO UPDATE` 与按身份更新分支中增加非空头像保留条件（`CASE WHEN EXCLUDED.avatar_url <> '' THEN EXCLUDED.avatar_url ELSE users.avatar_url END`），避免无头像的 Gitee 账号（含默认 `no_portrait.png` 占位图）覆盖老用户已有的真实头像。
- R8: 配置校验 `Config.Validate()` 拦截半配置凭据（GitHub 或 Gitee 的 `CLIENT_ID` 与 `CLIENT_SECRET` 仅配置其一时启动报错）；在生产模式（`COOKIE_SECURE=true`）下要求至少配置 1 个完整 OAuth 渠道即可启动，支持先发布后端再补齐 Gitee 密钥的零停机滚动上线。

## 假设
- A1: 本期不新增独立账号设置页，也不提供手动解绑或切换第三方登录渠道的接口；同已验证邮箱的 GitHub 与 Gitee 账号通过既有 `users.email` 唯一约束自动归属同一 SpotWay 账号。
- A2: Gitee 开放平台对 `GET /api/v5/emails` 返回 `state == "confirmed"` 的邮箱已完成邮箱所有权校验，因此后端允许将该邮箱用于 `users.email` 自动关联既有账号；未确认邮箱（`state != "confirmed"`）及不可投递的 `@user.noreply.gitee.com` 占位邮箱不予采信。
- A3: Gitee 用户通过手机号注册且未绑定已验证邮箱时，后端直接返回 `oauth_verified_email_required` 并重定向至前端登录页，由前端顶部悬浮灵动胶囊引导用户先到 Gitee 完成邮箱验证后再重登；本期不在 SpotWay 侧提供站内补填邮箱或短信登录流程。
- A4: 既有数据库表 `user_identities` 的 `provider` 列为 `VARCHAR(32) NOT NULL CHECK (btrim(provider) <> '')`，且唯一约束为 `UNIQUE (provider, provider_user_id)`，支持直接存储 `provider = "gitee"`，本期不需要新增数据库迁移文件。
- A5: 生产部署链路中的 Cloudflare Edge Worker（`deploy/cloudflare-edge/src/worker.js`）已对 `/api/*` 前缀全部路径执行 `redirect: "manual"` 透传并保留 `Set-Cookie` 与 `Location` 响应头，因此新增 `/api/v1/auth/gitee/login` 与 `/api/v1/auth/gitee/callback` 无需改动边缘代理代码。
- A6: OAuth 登录与回调属于低频短连接请求（沿用既有 1,000 并发系统基线，登录峰值不超过 100 至 300 次/秒），复用既有 PgBouncer 事务级连接池（`DEFAULT_POOL_SIZE = 40`）与 `pgxpool`（单副本 `PG_POOL_MAX_CONNS = 25`），本期不新增缓存层或异步消息队列。
- A7: 生产模式（`COOKIE_SECURE=true`）启动时只需至少配置 GitHub 或 Gitee 其中 1 个完整渠道；在 Gitee 密钥尚未注入的环境里，前端原型与生产页面若点击未配置渠道，`/api/v1/auth/gitee/login` 将重定向回 `/?error=oauth_upstream_failed` 并记录告警日志，避免向浏览器输出原始报错页面。

## 架构概览
- extended context `auth` domain: 在 `internal/domain/auth/entity.go` 新增 `ProviderGitee = "gitee"` 与 `IsSupportedOAuthProvider`，在 `internal/domain/auth/errors.go` 新增 `ErrOAuthProviderNotConfigured`，保持 `OAuthProviderClient` 端口不变。
- new Gitee OAuth infrastructure adapter: 新增 `internal/infrastructure/oauth/gitee_client.go` 实现 `domain.OAuthProviderClient`，封装 `https://gitee.com/oauth/authorize`、`https://gitee.com/oauth/token`、`https://gitee.com/api/v5/user` 与 `https://gitee.com/api/v5/emails` 调用、5 秒超时、至多 1 次网络或 5xx 重试、已确认邮箱筛选与 `no_portrait.png` 默认头像过滤。
- multi-provider auth application service: 重构 `internal/application/auth/service.go` 支持 `providers map[string]domain.OAuthProviderClient` 与 `NewServiceWithProviders`，将 OAuth 发起与回调泛化为 `StartOAuthLogin` 与 `CompleteOAuthCallback`，在签名 `oauthStatePayload` 中绑定 `provider` 字段，同时保留 `NewService`、`StartGitHubLogin` 与 `CompleteGitHubCallback` 兼容既有调用方与测试。
- parameterized HTTP OAuth ingress: 在 `internal/interfaces/http/auth_handler.go` 抽出按渠道分发的内部方法 `oauthLogin` 与 `oauthCallback`，新增 `GiteeLogin` 与 `GiteeCallback`；在 `internal/interfaces/http/router.go` 注册 `GET /api/v1/auth/gitee/login` 与 `GET /api/v1/auth/gitee/callback`；在 `internal/interfaces/http/response.go` 映射 `ErrOAuthProviderNotConfigured`。
- config and server wiring update: 在 `internal/infrastructure/config/config.go` 新增 Gitee OAuth 环境变量加载与半配置校验，将生产必选校验调整为至少存在 1 个完整 OAuth 渠道；在 `cmd/server/main.go` 按配置装配 GitHub 与 Gitee 客户端映射并传入 `NewServiceWithProviders`。
- avatar preservation in auth repository: 在 `internal/infrastructure/persistence/postgres/auth_repository.go` 的用户更新语句中对 `avatar_url` 增加非空保留条件，防止无头像第三方登录覆盖既有头像。

依赖：
- Gitee OAuth: 第三方身份认证平台，提供浏览器授权确认页（`/oauth/authorize`）、授权码换令牌接口（`/oauth/token`）、用户基础资料接口（`/api/v5/user`）与用户邮箱列表接口（`/api/v5/emails`）。
- GitHub OAuth: 既有第三方身份认证平台，继续承担 GitHub 登录渠道的授权、换令牌与已验证邮箱读取，本期外部协议保持不变。
- PostgreSQL 16: 主业务关系数据库，存储 `users`、`user_identities`、`user_sessions` 与 `trips` 记录。
- PgBouncer: 事务级数据库连接池，承载后端多副本对 PostgreSQL 16 的认证建档与会话写入连接复用。

## 模块设计

### 领域边界图
```mermaid
flowchart TD
  subgraph 接入层__sg [接入层]
    http-gateway
  end
  subgraph 认证域__sg [认证域]
    auth-service
    oauth-provider-adapter
    auth-postgres-repo
  end
  http-gateway -->|"StartOAuthLogin(gitee, /) +2"| auth-service
  auth-service -->|"GiteeClient.AuthorizeURL(nonce, {AppBaseURL}/api/v1/auth/gitee/callback) +2"| oauth-provider-adapter
  oauth-provider-adapter -->|"返回带 response_type=code 与 scope=user_info emails 的 Gitee 授权地址 +2"| auth-service
  auth-service -->|"返回 LoginStartResult（含绑定 provider=gitee 的签名状态 Cookie 与 CallbackPath） +2"| http-gateway
  http-gateway -->|"302 Found 设置 Path=/api/v1/auth/gitee/callback 的 spotway_oauth_state Cookie 并跳转 Gitee +2"| user
  Gitee_OAuth["Gitee OAuth"]
  oauth-provider-adapter -->|"POST /oauth/token 换取访问令牌，再以 Bearer 请求 GET /api/v5/user 与 GET /api/v5/emails"| Gitee_OAuth
  Gitee_OAuth -->|"返回 Gitee 用户资料与邮箱状态列表"| oauth-provider-adapter
  auth-service -->|"UpsertUserByOAuthIdentityWithDefaultTrip（优先查 user_identities，未命中时按 email 关联既有账号或新建 waitlisted 账号）与 CreateSession"| auth-postgres-repo
  auth-postgres-repo -->|"经事务级连接池执行参数化 SQL 事务"| PgBouncer
  PostgreSQL_16["PostgreSQL 16"]
  PgBouncer -->|"写入或更新 users、user_identities、默认 trips 与 user_sessions"| PostgreSQL_16
  PostgreSQL_16 -->|"提交事务并返回 User 聚合记录"| PgBouncer
  PgBouncer -->|"返回持久化结果"| auth-postgres-repo
  auth-postgres-repo -->|"返回 User（保留原有 activated_at 或默认 NULL）与会话记录"| auth-service
  GitHub_OAuth["GitHub OAuth"]
  oauth-provider-adapter -->|"既有 GitHub 登录路径经同一 CompleteOAuthCallback(github, ...) 流程调用 GitHub API"| GitHub_OAuth
  GitHub_OAuth -->|"返回 GitHub 资料或返回 ErrVerifiedEmailRequired / 上游故障"| oauth-provider-adapter
```

### 模块交互图
```mermaid
flowchart LR
  user -->|"GET /api/v1/auth/gitee/login?redirect=/ +2"| http-gateway
  http-gateway -->|"StartOAuthLogin(gitee, /) +2"| auth-service
  auth-service -->|"GiteeClient.AuthorizeURL(nonce, {AppBaseURL}/api/v1/auth/gitee/callback) +2"| oauth-provider-adapter
  oauth-provider-adapter -->|"返回带 response_type=code 与 scope=user_info emails 的 Gitee 授权地址 +2"| auth-service
  auth-service -->|"返回 LoginStartResult（含绑定 provider=gitee 的签名状态 Cookie 与 CallbackPath） +2"| http-gateway
  http-gateway -->|"302 Found 设置 Path=/api/v1/auth/gitee/callback 的 spotway_oauth_state Cookie 并跳转 Gitee +2"| user
  Gitee_OAuth["Gitee OAuth"]
  user -->|"在 Gitee 页面确认授权后带 code 与 state 重定向回 SpotWay"| Gitee_OAuth
  oauth-provider-adapter -->|"POST /oauth/token 换取访问令牌，再以 Bearer 请求 GET /api/v5/user 与 GET /api/v5/emails"| Gitee_OAuth
  Gitee_OAuth -->|"返回 Gitee 用户资料与邮箱状态列表"| oauth-provider-adapter
  auth-service -->|"UpsertUserByOAuthIdentityWithDefaultTrip（优先查 user_identities，未命中时按 email 关联既有账号或新建 waitlisted 账号）与 CreateSession"| auth-postgres-repo
  auth-postgres-repo -->|"经事务级连接池执行参数化 SQL 事务"| PgBouncer
  PostgreSQL_16["PostgreSQL 16"]
  PgBouncer -->|"写入或更新 users、user_identities、默认 trips 与 user_sessions"| PostgreSQL_16
  PostgreSQL_16 -->|"提交事务并返回 User 聚合记录"| PgBouncer
  PgBouncer -->|"返回持久化结果"| auth-postgres-repo
  auth-postgres-repo -->|"返回 User（保留原有 activated_at 或默认 NULL）与会话记录"| auth-service
  GitHub_OAuth["GitHub OAuth"]
  oauth-provider-adapter -->|"既有 GitHub 登录路径经同一 CompleteOAuthCallback(github, ...) 流程调用 GitHub API"| GitHub_OAuth
  GitHub_OAuth -->|"返回 GitHub 资料或返回 ErrVerifiedEmailRequired / 上游故障"| oauth-provider-adapter
```

### 数据流向图
```mermaid
flowchart LR
  http-gateway -->|reads| oauth-provider-env
  auth-service -->|reads| users
  auth-service -->|reads| user_identities
  auth-service -->|reads| user_sessions
  auth-service -->|writes| users
  auth-service -->|writes| user_identities
  auth-service -->|writes| user_sessions
  auth-service -->|writes| trips
  oauth-provider-adapter -->|reads| oauth-provider-env
  auth-postgres-repo -->|reads| users
  auth-postgres-repo -->|reads| user_identities
  auth-postgres-repo -->|reads| user_sessions
  auth-postgres-repo -->|reads| trips
  auth-postgres-repo -->|writes| users
  auth-postgres-repo -->|writes| user_identities
  auth-postgres-repo -->|writes| user_sessions
  auth-postgres-repo -->|writes| trips
  Gitee_OAuth["Gitee OAuth"]
  user -.-> Gitee_OAuth
  oauth-provider-adapter -.-> Gitee_OAuth
  Gitee_OAuth -.-> oauth-provider-adapter
  auth-postgres-repo -.-> PgBouncer
  PostgreSQL_16["PostgreSQL 16"]
  PgBouncer -.-> PostgreSQL_16
  PostgreSQL_16 -.-> PgBouncer
  PgBouncer -.-> auth-postgres-repo
  GitHub_OAuth["GitHub OAuth"]
  oauth-provider-adapter -.-> GitHub_OAuth
  GitHub_OAuth -.-> oauth-provider-adapter
```

### 核心链路

**gitee-oauth-login-and-account-link**
```mermaid
sequenceDiagram
  participant Gitee_OAuth as Gitee OAuth
  participant PostgreSQL_16 as PostgreSQL 16
  user->>http-gateway: GET /api/v1/auth/gitee/login?redirect=/
  http-gateway->>auth-service: StartOAuthLogin(gitee, /)
  auth-service->>oauth-provider-adapter: GiteeClient.AuthorizeURL(nonce, {AppBaseURL}/api/v1/auth/gitee/callback)
  oauth-provider-adapter->>auth-service: 返回带 response_type=code 与 scope=user_info emails 的 Gitee 授权地址
  auth-service->>http-gateway: 返回 LoginStartResult（含绑定 provider=gitee 的签名状态 Cookie 与 CallbackPath）
  http-gateway->>user: 302 Found 设置 Path=/api/v1/auth/gitee/callback 的 spotway_oauth_state Cookie 并跳转 Gitee
  user->>Gitee_OAuth: 在 Gitee 页面确认授权后带 code 与 state 重定向回 SpotWay
  user->>http-gateway: GET /api/v1/auth/gitee/callback?code=...&state=...（携带 spotway_oauth_state Cookie）
  http-gateway->>auth-service: 立即清理该路径 state Cookie 后调用 CompleteOAuthCallback(gitee, code, state, stateCookie)
  auth-service->>oauth-provider-adapter: 验签并核对 payload.provider==gitee 与 nonce 后调用 GiteeClient.ExchangeCode 与 FetchUserProfile
  oauth-provider-adapter->>Gitee_OAuth: POST /oauth/token 换取访问令牌，再以 Bearer 请求 GET /api/v5/user 与 GET /api/v5/emails
  Gitee_OAuth->>oauth-provider-adapter: 返回 Gitee 用户资料与邮箱状态列表
  oauth-provider-adapter->>auth-service: 筛选 state=confirmed 非占位主邮箱后返回 OAuthIdentityProfile（provider=gitee）
  auth-service->>auth-postgres-repo: UpsertUserByOAuthIdentityWithDefaultTrip（优先查 user_identities，未命中时按 email 关联既有账号或新建 waitlisted 账号）与 CreateSession
  auth-postgres-repo->>PgBouncer: 经事务级连接池执行参数化 SQL 事务
  PgBouncer->>PostgreSQL_16: 写入或更新 users、user_identities、默认 trips 与 user_sessions
  PostgreSQL_16->>PgBouncer: 提交事务并返回 User 聚合记录
  PgBouncer->>auth-postgres-repo: 返回持久化结果
  auth-postgres-repo->>auth-service: 返回 User（保留原有 activated_at 或默认 NULL）与会话记录
  auth-service->>http-gateway: 返回 CallbackResult（30 天 SessionToken 与安全校验后的前端跳转地址）
  http-gateway->>user: 302 Found 写入 spotway_session HttpOnly Cookie 并跳转前端首页
```


**gitee-oauth-error-and-github-regression-path**
```mermaid
sequenceDiagram
  participant GitHub_OAuth as GitHub OAuth
  user->>http-gateway: GET /api/v1/auth/gitee/callback?error=access_denied 或已授权但缺少已确认邮箱的回调
  http-gateway->>auth-service: 若存在上游 error 参数直接映射；否则进入 CompleteOAuthCallback
  auth-service->>oauth-provider-adapter: 调用 GiteeClient.FetchUserProfile（或 GitHub 路径调用 GitHubClient.FetchUserProfile）
  oauth-provider-adapter->>GitHub_OAuth: 既有 GitHub 登录路径经同一 CompleteOAuthCallback(github, ...) 流程调用 GitHub API
  GitHub_OAuth->>oauth-provider-adapter: 返回 GitHub 资料或返回 ErrVerifiedEmailRequired / 上游故障
  oauth-provider-adapter->>auth-service: 返回 ErrVerifiedEmailRequired 或上游错误
  auth-service->>http-gateway: 返回领域错误并由 FrontendErrorRedirectURL 生成平台中立错误跳转地址
  http-gateway->>user: 302 Found 重定向至 /?error=oauth_denied|oauth_verified_email_required|oauth_state_invalid|oauth_upstream_failed
```

## 暴露的 API

| Method | Path | 鉴权 | 说明 |
|---|---|---|---|
| GET | /api/v1/auth/gitee/login | public（无需登录会话） | 发起 Gitee OAuth 2.0 登录流程，下发绑定 provider=gitee 的签名状态 Cookie 并重定向至 Gitee 授权页。 |
| GET | /api/v1/auth/gitee/callback | public（受 10 分钟短期 HMAC-SHA256 状态 Cookie 与 provider 强绑定校验约束） | 处理 Gitee OAuth 2.0 授权回调，换取令牌、验证已确认邮箱、完成账号归档或同邮箱关联并签发 30 天登录会话。 |
| GET | /api/v1/auth/github/login | public（无需登录会话） | 既有 GitHub OAuth 2.0 登录入口，底层切入通用 StartOAuthLogin(github, redirect) 并在状态载荷绑定 provider=github。 |
| GET | /api/v1/auth/github/callback | public（受 HMAC-SHA256 状态 Cookie 与 provider=github 强校验约束） | 既有 GitHub OAuth 2.0 回调入口，底层切入通用 CompleteOAuthCallback(github, ...) 以消除重复实现并防止跨渠道状态混用。 |

### GET /api/v1/auth/gitee/login
**Request Schema**
| 字段 | 类型 |
|---|---|
| `query.redirect` | string (可选，仅允许以单斜杠 / 开头的站内相对路径；非法外链或空值归一化为 /) |
**Request Example**
```json
{
  "query": {
    "redirect": "/"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `status` | int (固定 302 Found；渠道未配置时重定向至 FrontendBaseURL/?error=oauth_upstream_failed) |
| `location` | string (Gitee OAuth 2.0 授权地址，或在渠道未配置时为前端错误页地址) |
| `set_cookie` | spotway_oauth_state=<signed_payload>; Path=/api/v1/auth/gitee/callback; Max-Age=600; HttpOnly; SameSite=Lax; Secure(生产) |
**Response Example**
```json
{
  "status": 302,
  "location": "https://gitee.com/oauth/authorize?client_id=gitee_cid&redirect_uri=https%3A%2F%2Fspotway.app%2Fapi%2Fv1%2Fauth%2Fgitee%2Fcallback&response_type=code&scope=user_info+emails&state=random_nonce"
}
```
### GET /api/v1/auth/gitee/callback
**Request Schema**
| 字段 | 类型 |
|---|---|
| `query.code` | string (Gitee 返回的一次性授权码；用户拒绝授权时为空且携带 query.error=access_denied) |
| `query.state` | string (必须与 spotway_oauth_state 载荷内 nonce 常量时间相等) |
| `query.error` | string (可选，Gitee 授权页取消时返回 access_denied) |
| `cookie.spotway_oauth_state` | string (有效期 10 分钟的 HMAC-SHA256 签名状态 Cookie，载荷包含 provider=gitee) |
**Request Example**
```json
{
  "query": {
    "code": "7d3e9f8a1b2c4d5e",
    "state": "random_nonce"
  },
  "cookie": {
    "spotway_oauth_state": "eyJwcm92aWRlciI6ImdpdGVlIiwibm9uY2UiOiJyYW5kb21fbm9uY2UiLCJyZWRpcmVjdF9wYXRoIjoiLyIsImV4cCI6MTc5Njg4NDIwMH0.hmac_sig"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `status` | int (固定 302 Found；回调入口立即清除 spotway_oauth_state Cookie) |
| `location` | string (成功跳转站内目标页；失败跳转 FrontendBaseURL/?error=oauth_denied\|oauth_state_invalid\|oauth_verified_email_required\|oauth_upstream_failed) |
| `set_cookie` | 成功时设置 spotway_session=<opaque_token>; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure(生产) |
**Response Example**
```json
{
  "status": 302,
  "location": "https://spotway.app/"
}
```
### GET /api/v1/auth/github/login
**Request Schema**
| 字段 | 类型 |
|---|---|
| `query.redirect` | string (可选，站内相对路径，默认 /) |
**Request Example**
```json
{
  "query": {
    "redirect": "/"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `status` | int (302 Found，与既有契约完全兼容，状态载荷新增 provider=github 绑定) |
| `location` | string (GitHub 授权页地址) |
| `set_cookie` | spotway_oauth_state=<signed_payload>; Path=/api/v1/auth/github/callback; Max-Age=600; HttpOnly; SameSite=Lax; Secure(生产) |
**Response Example**
```json
{
  "status": 302,
  "location": "https://github.com/login/oauth/authorize?client_id=gh_cid&redirect_uri=https%3A%2F%2Fspotway.app%2Fapi%2Fv1%2Fauth%2Fgithub%2Fcallback&scope=read%3Auser+user%3Aemail&state=random_nonce"
}
```
### GET /api/v1/auth/github/callback
**Request Schema**
| 字段 | 类型 |
|---|---|
| `query.code` | string (GitHub 授权码) |
| `query.state` | string (须与 state Cookie 中 nonce 及 provider=github 一致) |
**Request Example**
```json
{
  "query": {
    "code": "gh_code_123",
    "state": "random_nonce"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `status` | int (302 Found，保持既有会话 Cookie 与错误重定向契约不变) |
| `location` | string (成功跳转站内目标页；失败跳转平台中立错误码) |
**Response Example**
```json
{
  "status": 302,
  "location": "https://spotway.app/"
}
```
## 调用的三方 API

| Method | Path | 鉴权 | 说明 |
|---|---|---|---|
| GET | https://gitee.com/oauth/authorize | Gitee OAuth App Client ID（浏览器前端重定向） | 引导用户在 Gitee 授权页面同意读取基础资料与邮箱列表。 |
| POST | https://gitee.com/oauth/token | Gitee OAuth Client ID 与 Client Secret（application/x-www-form-urlencoded 表单提交，携带 User-Agent: SpotWay-Backend） | 使用一次性授权码向 Gitee 换取访问令牌；单次超时 5 秒，仅对网络错误或 HTTP 5xx 至多重试 1 次（间隔 150 毫秒）。 |
| GET | https://gitee.com/api/v5/user | Authorization: Bearer <access_token> | 读取当前授权 Gitee 用户的基础身份信息与头像地址。 |
| GET | https://gitee.com/api/v5/emails | Authorization: Bearer <access_token>（需用户已授予 emails 权限） | 读取授权 Gitee 用户全部绑定邮箱及确认状态；仅采信 state 为 confirmed 且非 @user.noreply.gitee.com 的真实邮箱，优先选取主邮箱。 |

### GET https://gitee.com/oauth/authorize
**Request Schema**
| 字段 | 类型 |
|---|---|
| `query.client_id` | string (必填，来自 GITEE_CLIENT_ID) |
| `query.redirect_uri` | string (必填，必须与 Gitee 应用后台配置的回调地址完全一致) |
| `query.response_type` | string (固定为 code) |
| `query.scope` | string (固定为 user_info emails) |
| `query.state` | string (24 字节随机 Base64URL nonce) |
**Request Example**
```json
{
  "query": {
    "client_id": "gitee_client_id",
    "redirect_uri": "https://spotway.app/api/v1/auth/gitee/callback",
    "response_type": "code",
    "scope": "user_info emails",
    "state": "random_nonce"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `status` | int (浏览器重定向回 SpotWay 回调地址；拒绝时携带 error=access_denied) |
**Response Example**
```json
{
  "status": 302,
  "location": "https://spotway.app/api/v1/auth/gitee/callback?code=7d3e9f8a1b2c4d5e&state=random_nonce"
}
```
### POST https://gitee.com/oauth/token
**Request Schema**
| 字段 | 类型 |
|---|---|
| `form.grant_type` | string (固定为 authorization_code) |
| `form.code` | string (回调收到的一次性授权码) |
| `form.client_id` | string (GITEE_CLIENT_ID) |
| `form.client_secret` | string (GITEE_CLIENT_SECRET) |
| `form.redirect_uri` | string (必须与授权阶段 redirect_uri 逐字一致) |
**Request Example**
```json
{
  "form": {
    "grant_type": "authorization_code",
    "code": "7d3e9f8a1b2c4d5e",
    "client_id": "gitee_client_id",
    "client_secret": "gitee_client_secret",
    "redirect_uri": "https://spotway.app/api/v1/auth/gitee/callback"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `access_token` | string (成功时非空；失败时返回 error 与 error_description 字段) |
| `token_type` | string |
| `expires_in` | int (秒) |
| `scope` | string |
**Response Example**
```json
{
  "access_token": "gitee_access_token_example",
  "token_type": "bearer",
  "expires_in": 86400,
  "scope": "user_info emails"
}
```
### GET https://gitee.com/api/v5/user
**Request Schema**
| 字段 | 类型 |
|---|---|
| `headers.Authorization` | string (Bearer 访问令牌，禁止拼入 URL 查询参数以防日志泄露) |
| `headers.User-Agent` | string (固定为 SpotWay-Backend，规避上游 Web 应用防火墙（WAF，Web Application Firewall）拦截空 User-Agent) |
**Request Example**
```json
{
  "headers": {
    "Authorization": "Bearer gitee_access_token_example",
    "Accept": "application/json",
    "User-Agent": "SpotWay-Backend"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `id` | int64 (必须大于 0，转为十进制字符串写入 provider_user_id) |
| `login` | string (Gitee 用户名，作为 provider_login 及 name 为空时的显示名回退) |
| `name` | string (Gitee 昵称) |
| `avatar_url` | string (头像地址；命中 no_portrait.png 默认占位图时归一化为空字符串) |
**Response Example**
```json
{
  "id": 1024888,
  "login": "linyu-gitee",
  "name": "林屿",
  "avatar_url": "https://foruda.gitee.com/avatar/1700000000/1024888_linyu.png"
}
```
### GET https://gitee.com/api/v5/emails
**Request Schema**
| 字段 | 类型 |
|---|---|
| `headers.Authorization` | string (Bearer 访问令牌) |
| `headers.User-Agent` | string (固定为 SpotWay-Backend) |
**Request Example**
```json
{
  "headers": {
    "Authorization": "Bearer gitee_access_token_example",
    "Accept": "application/json",
    "User-Agent": "SpotWay-Backend"
  }
}
```
**Response Schema**
| 字段 | 类型 |
|---|---|
| `emails` | list[object] (上游根级为 JSON 数组，此处以 emails 键示例；每项含 email: string、state: string、可选 primary: bool 与 scope: string \| list[string]) |
**Response Example**
```json
{
  "emails": [
    {
      "email": "linyu@spotway.app",
      "state": "confirmed",
      "scope": [
        "primary",
        "committed"
      ]
    },
    {
      "email": "1024888+linyu-gitee@user.noreply.gitee.com",
      "state": "confirmed",
      "scope": [
        "committed"
      ]
    }
  ]
}
```
## 数据层

### 表 `users` (引用)
- 既有核心账号表，表结构零改动；沿用 uq_users_email 唯一约束实现同已验证邮箱的 GitHub 与 Gitee 账号归属同一 user_id，保留原有 activated_at 状态。
- AuthRepository 更新用户信息时对 avatar_url 增加非空保留条件：当新登录渠道返回空头像（含 Gitee 默认占位图归一化为空后）时保留原有 users.avatar_url。

### 表 `user_identities` (引用)
- 既有第三方身份绑定表，表结构零改动；provider 列为 VARCHAR(32) 且唯一约束 uq_user_identities_provider_uid 覆盖 (provider, provider_user_id)，天然隔离 GitHub 与 Gitee 的数值型用户 ID。
- 同邮箱用户首次使用 Gitee 登录时新增 1 条 provider='gitee' 绑定行指向既有 user_id，后续再以 Gitee 登录直接命中 (provider, provider_user_id) 不再依赖邮箱匹配。

### 表 `user_sessions` (引用)
- 既有 30 天持久会话表，表结构零改动；Gitee 与 GitHub 回调完成后均写入 SHA-256 哈希后的不透明会话令牌。

### 表 `trips` (引用)
- 既有单用户默认行程表，表结构零改动；Gitee 首次注册建档沿用 UpsertUserByOAuthIdentityWithDefaultTrip 的 ON CONFLICT (owner_user_id) DO NOTHING 幂等初始化默认 1 天空行程，同邮箱关联老用户不重复建档。

### 环境变量 `oauth-provider-env`

后端服务启动时加载的 GitHub 与 Gitee OAuth 2.0 凭据及上游端点配置

| 变量名 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `GITEE_CLIENT_ID` | string | no | Gitee 开放平台应用 Client ID；与 GITEE_CLIENT_SECRET 必须成对配置 |
| `GITEE_CLIENT_SECRET` | string | no | Gitee 开放平台应用 Client Secret；与 GITEE_CLIENT_ID 必须成对配置，禁止写入日志或响应 |
| `GITEE_OAUTH_BASE_URL` | string | no | Gitee OAuth 基础地址，默认 https://gitee.com（供集成测试指向 httptest 桩服务） |
| `GITEE_API_BASE_URL` | string | no | Gitee OpenAPI v5 基础地址，默认 https://gitee.com/api/v5（供集成测试指向 httptest 桩服务） |
| `GITHUB_CLIENT_ID` | string | no | 既有 GitHub OAuth Client ID；与 GITHUB_CLIENT_SECRET 必须成对配置，生产模式至少存在 1 个完整渠道 |
| `GITHUB_CLIENT_SECRET` | string | no | 既有 GitHub OAuth Client Secret；与 GITHUB_CLIENT_ID 必须成对配置 |
| `OAUTH_STATE_SECRET` | string | yes | 既有 HMAC-SHA256 状态签名密钥，长度不得少于 32 字节，供 GitHub 与 Gitee 共享签发绑定 provider 的防 CSRF 状态 Cookie |
## 风险与对策

| 风险 | 严重度 | 对策 |
|---|---|---|
| Gitee OAuth 上游接口（/oauth/token、/api/v5/user 或 /api/v5/emails）响应超时超过 5 秒、返回 HTTP 5xx、触发 WAF 拦截或返回结构变更，导致用户登录回调失败。 | High | GiteeClient 为每次 HTTP 请求设置 5 秒超时与 1 MiB 响应体读取上限，固定携带 User-Agent: SpotWay-Backend 请求头，并在遇网络错误或 HTTP 5xx 时按 150 毫秒间隔至多重试 1 次（4xx 立即失败不重试）；/api/v5/emails 解析对 scope 字段使用 json.RawMessage 同时兼容字符串数组与单字符串格式；失败时记录带 provider=gitee 的结构化错误日志并重定向至 /?error=oauth_upstream_failed，不写入半残用户记录，用户可在前端悬浮提示出现后原地重试或改用 GitHub 登录。 |
| Gitee 用户通过手机号注册未绑定邮箱，或仅存在 unconfirmed 邮箱、仅存在不可投递的 @user.noreply.gitee.com 占位邮箱，导致账号缺少可信通知邮箱或被他人借未验证邮箱抢占已有账号。 | High | GiteeClient.fetchVerifiedPrimaryEmail 严格要求 state 忽略大小写等于 confirmed 且排除后缀为 @user.noreply.gitee.com 的占位地址，优先取主邮箱并拒绝任何未确认邮箱；不满足条件时返回 domain.ErrVerifiedEmailRequired，AuthHandler 重定向至 /?error=oauth_verified_email_required，由前端引导用户先到 Gitee 完成邮箱验证后再重登，既阻断未验证邮箱接管老账号，又避免排队页后续无法邮件通知。 |
| 攻击者或双标签页并发操作发起跨渠道 OAuth 混用（Mix-Up）攻击，例如持 GitHub 阶段签发的 spotway_oauth_state Cookie 重放到 /api/v1/auth/gitee/callback，或并行发起双渠道登录时 Cookie 互相覆盖。 | High | oauthStatePayload 强制包含 provider 字段并纳入 HMAC-SHA256 签名，CompleteOAuthCallback 校验 payload.Provider 必须与当前回调路由 provider 严格一致否则返回 ErrInvalidOAuthState；同时 AuthHandler 将 spotway_oauth_state 的 Cookie Path 分别隔离为 /api/v1/auth/github/callback 与 /api/v1/auth/gitee/callback，并在回调入口无条件立即清除该 Cookie（Max-Age=-1）。 |
| GitHub OAuth 在接入多渠道分发重构后出现回调路径拼错、状态校验不兼容或已有测试回归，影响存量 GitHub 用户登录。 | High | 保留 internal/infrastructure/oauth/github_client.go 零改动，保留 Service.NewService、StartGitHubLogin 与 CompleteGitHubCallback 兼容入口；在 service_test.go 与 auth_handler_test.go 覆盖 GitHub 与 Gitee 两条全链路及跨渠道 state 互斥测试，且上线后 10 分钟内旧版无 provider 字段的 state Cookie 自然过期，用户重新点击登录即可恢复。 |
| PostgreSQL 16 或 PgBouncer 在 OAuth 回调建档阶段发生短暂连接池耗尽、锁等待超时或主库不可达，导致同邮箱用户建档事务失败或并发重复回调触发唯一键冲突。 | Medium | AuthRepository.UpsertUserByOAuthIdentityWithDefaultTrip 复用单事务内 ON CONFLICT (email) DO UPDATE、ON CONFLICT (provider, provider_user_id) DO UPDATE 与 trips 的 ON CONFLICT (owner_user_id) DO NOTHING 幂等写入，依托 PostgreSQL 16 角色级 statement_timeout=5s、lock_timeout=2s 与 PgBouncer 事务级连接池快速失败释放槽位；若持久化失败，AuthHandler 不下发 spotway_session Cookie，记录错误日志并重定向至 /?error=oauth_upstream_failed，用户重试登录可自动恢复。 |
| 运维在生产环境仅配置了 GITEE_CLIENT_ID 而漏配 GITEE_CLIENT_SECRET，或上线代码早于密钥注入导致服务启动失败或 Gitee 登录返回 500 原始报文。 | Medium | Config.Validate() 强制校验每个渠道的 CLIENT_ID 与 CLIENT_SECRET 必须成对出现，半配置在进程启动阶段直接阻断；生产模式（COOKIE_SECURE=true）要求至少存在 1 个完整渠道，支持先发版再配 Gitee 密钥；若点击尚未配置凭据的渠道登录，AuthHandler 捕获 ErrOAuthProviderNotConfigured 并重定向至 /?error=oauth_upstream_failed，同时输出带 provider 字段的告警日志，运维补齐环境变量并重启副本即可恢复。 |
| 已激活老用户（原通过 GitHub 登录带有真实头像）首次使用同邮箱 Gitee 账号登录时，Gitee 返回默认占位头像 no_portrait.png 或空字符串，覆盖用户既有头像。 | Low | GiteeClient.FetchUserProfile 将以 no_portrait.png 结尾的默认占位头像归一化为空字符串，同时 AuthRepository 在更新 users 表时改用 CASE WHEN EXCLUDED.avatar_url <> '' THEN EXCLUDED.avatar_url ELSE users.avatar_url END，保留用户已有头像不被空值覆盖。 |