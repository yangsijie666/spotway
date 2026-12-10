---
feature: SpotWay Gitee OAuth 登录后端
complexity:
  level: Low
  breakdown:
    backend: "4-6h"
    testing: "2-3h"
    total: "6-9h"
audience: [human, agent]
---

## Overview
本方案在 SpotWay 既有 Go 领域驱动设计（DDD，Domain-Driven Design）认证上下文中新增 Gitee 开放授权（OAuth，Open Authorization）2.0 登录渠道，并将现有单渠道 GitHub 认证编排演进为按渠道标识分发的多渠道结构。服务端新增 `GiteeClient` 对接 Gitee 授权、换取访问令牌与读取已确认邮箱接口，同时在基于哈希的消息认证码（HMAC，Hash-based Message Authentication Code）签名的防跨站请求伪造（CSRF，Cross-Site Request Forgery）状态载荷中绑定渠道标识与回调路径，防止跨渠道状态混用。持久化层复用既有 `users`、`user_identities`、`user_sessions` 与 `trips` 表结构，无需数据库结构迁移，同已验证邮箱的 GitHub 与 Gitee 账号在登录时自动归属同一用户并保留其激活态与行程数据。

## Requirements
- R1: 认证领域层在 `internal/domain/auth` 新增渠道常量 `ProviderGitee = "gitee"`、校验函数 `IsSupportedOAuthProvider` 与哨兵错误 `ErrOAuthProviderNotConfigured`，继续复用既有 `OAuthProviderClient` 端口与 `OAuthIdentityProfile` 值对象。
- R2: 基础设施层新增 `GiteeClient` 实现 `domain.OAuthProviderClient`，支持通过 `GITEE_CLIENT_ID`、`GITEE_CLIENT_SECRET`、`GITEE_OAUTH_BASE_URL`（默认 `https://gitee.com`）与 `GITEE_API_BASE_URL`（默认 `https://gitee.com/api/v5`）配置；授权地址请求 `response_type=code` 与 `scope=user_info emails`，换取访问令牌采用 `application/x-www-form-urlencoded` 表单请求，读取资料与邮箱时通过请求头 `Authorization: Bearer` 传递令牌并携带固定 `User-Agent: SpotWay-Backend`。
- R3: `GiteeClient` 读取 `GET /api/v5/emails` 后过滤状态为 `state == "confirmed"` 且非 `@user.noreply.gitee.com` 占位域名的真实邮箱，优先选取主邮箱（`primary` 为真或 `scope` 包含 `"primary"`），无主邮箱时回落至首个已确认真实邮箱；若账号无符合条件的已确认邮箱则返回 `domain.ErrVerifiedEmailRequired`。
- R4: 认证应用服务 `internal/application/auth/service.go` 将单一 `provider` 成员重构为 `providers map[string]domain.OAuthProviderClient`，新增 `NewServiceWithProviders` 构造函数并保留 `NewService` 兼容包装；通用化 `StartOAuthLogin(provider, redirectPath)` 与 `CompleteOAuthCallback(ctx, provider, code, queryState, stateCookieValue)`，在签名后的 `oauthStatePayload` 中新增 `provider` 字段并在回调时严格校验渠道一致性，防范跨渠道状态重放。
- R5: 超文本传输协议（HTTP，Hypertext Transfer Protocol）接入层新增 `GET /api/v1/auth/gitee/login` 与 `GET /api/v1/auth/gitee/callback` 两条公开路由，与既有 `/api/v1/auth/github/login`、`/api/v1/auth/github/callback` 共用按渠道参数化的处理器逻辑；每个渠道的 `spotway_oauth_state` Cookie 均限定在各自回调路径下，使双标签页并行发起 GitHub 与 Gitee 登录互不覆盖。
- R6: 登录与回调错误全部采用与定稿前端原型一致的平台中立重定向错误码：`access_denied` 跳转 `/?error=oauth_denied`，状态缺失、过期、篡改或跨渠道不匹配跳转 `/?error=oauth_state_invalid`，缺少已确认真实邮箱跳转 `/?error=oauth_verified_email_required`，上游故障或渠道未配置跳转 `/?error=oauth_upstream_failed`。
- R7: 认证持久化层 `AuthRepository.UpsertUserByOAuthIdentityWithDefaultTrip` 复用既有 `users` 与 `user_identities` 写入链路，在 `ON CONFLICT (email) DO UPDATE` 与按身份更新分支中增加非空头像保留条件（`CASE WHEN EXCLUDED.avatar_url <> '' THEN EXCLUDED.avatar_url ELSE users.avatar_url END`），避免无头像的 Gitee 账号（含默认 `no_portrait.png` 占位图）覆盖老用户已有的真实头像。
- R8: 配置校验 `Config.Validate()` 拦截半配置凭据（GitHub 或 Gitee 的 `CLIENT_ID` 与 `CLIENT_SECRET` 仅配置其一时启动报错）；在生产模式（`COOKIE_SECURE=true`）下要求至少配置 1 个完整 OAuth 渠道即可启动，支持先发布后端再补齐 Gitee 密钥的零停机滚动上线。

## Assumptions
- A1: 本期不新增独立账号设置页，也不提供手动解绑或切换第三方登录渠道的接口；同已验证邮箱的 GitHub 与 Gitee 账号通过既有 `users.email` 唯一约束自动归属同一 SpotWay 账号。
- A2: Gitee 开放平台对 `GET /api/v5/emails` 返回 `state == "confirmed"` 的邮箱已完成邮箱所有权校验，因此后端允许将该邮箱用于 `users.email` 自动关联既有账号；未确认邮箱（`state != "confirmed"`）及不可投递的 `@user.noreply.gitee.com` 占位邮箱不予采信。
- A3: Gitee 用户通过手机号注册且未绑定已验证邮箱时，后端直接返回 `oauth_verified_email_required` 并重定向至前端登录页，由前端顶部悬浮灵动胶囊引导用户先到 Gitee 完成邮箱验证后再重登；本期不在 SpotWay 侧提供站内补填邮箱或短信登录流程。
- A4: 既有数据库表 `user_identities` 的 `provider` 列为 `VARCHAR(32) NOT NULL CHECK (btrim(provider) <> '')`，且唯一约束为 `UNIQUE (provider, provider_user_id)`，支持直接存储 `provider = "gitee"`，本期不需要新增数据库迁移文件。
- A5: 生产部署链路中的 Cloudflare Edge Worker（`deploy/cloudflare-edge/src/worker.js`）已对 `/api/*` 前缀全部路径执行 `redirect: "manual"` 透传并保留 `Set-Cookie` 与 `Location` 响应头，因此新增 `/api/v1/auth/gitee/login` 与 `/api/v1/auth/gitee/callback` 无需改动边缘代理代码。
- A6: OAuth 登录与回调属于低频短连接请求（沿用既有 1,000 并发系统基线，登录峰值不超过 100 至 300 次/秒），复用既有 PgBouncer 事务级连接池（`DEFAULT_POOL_SIZE = 40`）与 `pgxpool`（单副本 `PG_POOL_MAX_CONNS = 25`），本期不新增缓存层或异步消息队列。
- A7: 生产模式（`COOKIE_SECURE=true`）启动时只需至少配置 GitHub 或 Gitee 其中 1 个完整渠道；在 Gitee 密钥尚未注入的环境里，前端原型与生产页面若点击未配置渠道，`/api/v1/auth/gitee/login` 将重定向回 `/?error=oauth_upstream_failed` 并记录告警日志，避免向浏览器输出原始报错页面。

## ArchitectureChanges
- extended context `auth` domain: 在 `internal/domain/auth/entity.go` 新增 `ProviderGitee = "gitee"` 与 `IsSupportedOAuthProvider`，在 `internal/domain/auth/errors.go` 新增 `ErrOAuthProviderNotConfigured`，保持 `OAuthProviderClient` 端口不变。
- new Gitee OAuth infrastructure adapter: 新增 `internal/infrastructure/oauth/gitee_client.go` 实现 `domain.OAuthProviderClient`，封装 `https://gitee.com/oauth/authorize`、`https://gitee.com/oauth/token`、`https://gitee.com/api/v5/user` 与 `https://gitee.com/api/v5/emails` 调用、5 秒超时、至多 1 次网络或 5xx 重试、已确认邮箱筛选与 `no_portrait.png` 默认头像过滤。
- multi-provider auth application service: 重构 `internal/application/auth/service.go` 支持 `providers map[string]domain.OAuthProviderClient` 与 `NewServiceWithProviders`，将 OAuth 发起与回调泛化为 `StartOAuthLogin` 与 `CompleteOAuthCallback`，在签名 `oauthStatePayload` 中绑定 `provider` 字段，同时保留 `NewService`、`StartGitHubLogin` 与 `CompleteGitHubCallback` 兼容既有调用方与测试。
- parameterized HTTP OAuth ingress: 在 `internal/interfaces/http/auth_handler.go` 抽出按渠道分发的内部方法 `oauthLogin` 与 `oauthCallback`，新增 `GiteeLogin` 与 `GiteeCallback`；在 `internal/interfaces/http/router.go` 注册 `GET /api/v1/auth/gitee/login` 与 `GET /api/v1/auth/gitee/callback`；在 `internal/interfaces/http/response.go` 映射 `ErrOAuthProviderNotConfigured`。
- config and server wiring update: 在 `internal/infrastructure/config/config.go` 新增 Gitee OAuth 环境变量加载与半配置校验，将生产必选校验调整为至少存在 1 个完整 OAuth 渠道；在 `cmd/server/main.go` 按配置装配 GitHub 与 Gitee 客户端映射并传入 `NewServiceWithProviders`。
- avatar preservation in auth repository: 在 `internal/infrastructure/persistence/postgres/auth_repository.go` 的用户更新语句中对 `avatar_url` 增加非空保留条件，防止无头像第三方登录覆盖既有头像。

## ExternalDependencies
- Gitee OAuth: 第三方身份认证平台，提供浏览器授权确认页（`/oauth/authorize`）、授权码换令牌接口（`/oauth/token`）、用户基础资料接口（`/api/v5/user`）与用户邮箱列表接口（`/api/v5/emails`）。
- GitHub OAuth: 既有第三方身份认证平台，继续承担 GitHub 登录渠道的授权、换令牌与已验证邮箱读取，本期外部协议保持不变。
- PostgreSQL 16: 主业务关系数据库，存储 `users`、`user_identities`、`user_sessions` 与 `trips` 记录。
- PgBouncer: 事务级数据库连接池，承载后端多副本对 PostgreSQL 16 的认证建档与会话写入连接复用。

## ExternalSystems
```yaml
- name: Gitee OAuth
  kind: external-api
  direction: bidirectional
- name: GitHub OAuth
  kind: external-api
  direction: bidirectional
- name: PgBouncer
  kind: connection-pooler
  direction: bidirectional
- name: PostgreSQL 16
  kind: relational-database
  direction: bidirectional
```

## Modules
```yaml
- name: http-gateway
  domain: 接入层
  role: "Ingress（internal/interfaces/http）：注册 GitHub 与 Gitee 两组公开 OAuth 登录及回调路由，按渠道作用域下发与清理 spotway_oauth_state Cookie，将领域与上游错误映射为前端重定向错误码"
  reads: [oauth-provider-env]
  writes: []
  changes:
    - "在 router.go 注册 GET /api/v1/auth/gitee/login 与 GET /api/v1/auth/gitee/callback"
    - "在 auth_handler.go 提取按渠道分发的 oauthLogin 与 oauthCallback，新增 GiteeLogin 与 GiteeCallback，按各自回调路径写入并清理 spotway_oauth_state Cookie"
    - "在 response.go 注册 CodeOAuthProviderUnavailable (20008) 并将 ErrOAuthProviderNotConfigured 映射为 HTTP 503"

- name: auth-service
  domain: 认证域
  role: "Service（internal/application/auth 与 internal/domain/auth）：维护多渠道 OAuthProviderClient 注册表，签发并校验绑定 provider 字段的 HMAC 状态令牌，编排换令牌、校验已确认邮箱、身份归档与 30 天会话签发"
  reads: [users, user_identities, user_sessions]
  writes: [users, user_identities, user_sessions, trips]
  changes:
    - "在 domain/auth/entity.go 新增 ProviderGitee 与 IsSupportedOAuthProvider，在 domain/auth/errors.go 新增 ErrOAuthProviderNotConfigured"
    - "在 application/auth/service.go 将单一 provider 重构为 providers map，新增 NewServiceWithProviders、StartOAuthLogin 与 CompleteOAuthCallback，在 oauthStatePayload 中新增 provider 字段并在回调强校验"
    - "在 cmd/server/main.go 与 config.go 读取 Gitee 环境变量、校验半配置凭据并按可用渠道装配 Service"

- name: oauth-provider-adapter
  domain: 认证域
  role: "Infrastructure（internal/infrastructure/oauth）：封装 Gitee 与 GitHub OAuth 2.0 客户端，设置 5 秒单次超时、单次网络或 5xx 重试、1 MiB 响应体上限，并解析已确认非占位主邮箱"
  reads: [oauth-provider-env]
  writes: []
  changes:
    - "新增 internal/infrastructure/oauth/gitee_client.go 实现 domain.OAuthProviderClient（AuthorizeURL、ExchangeCode、FetchUserProfile 与 fetchVerifiedPrimaryEmail）"
    - "保留 internal/infrastructure/oauth/github_client.go 既有协议逻辑不变"

- name: auth-postgres-repo
  domain: 认证域
  role: "Infrastructure（internal/infrastructure/persistence/postgres）：执行按 (provider, provider_user_id) 优先查询、按 users.email 关联建档、默认 1 天行程幂等初始化与会话持久化"
  reads: [users, user_identities, user_sessions, trips]
  writes: [users, user_identities, user_sessions, trips]
  changes:
    - "在 auth_repository.go 的用户更新语句增加非空头像保留条件，仅在 EXCLUDED.avatar_url 非空时覆写 users.avatar_url"
```

## Flows
```yaml
- name: gitee-oauth-login-and-account-link
  steps:
    - from: user
      to: http-gateway
      message: "GET /api/v1/auth/gitee/login?redirect=/"
    - from: http-gateway
      to: auth-service
      message: "StartOAuthLogin(gitee, /)"
    - from: auth-service
      to: oauth-provider-adapter
      message: "GiteeClient.AuthorizeURL(nonce, {AppBaseURL}/api/v1/auth/gitee/callback)"
    - from: oauth-provider-adapter
      to: auth-service
      message: "返回带 response_type=code 与 scope=user_info emails 的 Gitee 授权地址"
    - from: auth-service
      to: http-gateway
      message: "返回 LoginStartResult（含绑定 provider=gitee 的签名状态 Cookie 与 CallbackPath）"
    - from: http-gateway
      to: user
      message: "302 Found 设置 Path=/api/v1/auth/gitee/callback 的 spotway_oauth_state Cookie 并跳转 Gitee"
    - from: user
      to: Gitee OAuth
      message: "在 Gitee 页面确认授权后带 code 与 state 重定向回 SpotWay"
    - from: user
      to: http-gateway
      message: "GET /api/v1/auth/gitee/callback?code=...&state=...（携带 spotway_oauth_state Cookie）"
    - from: http-gateway
      to: auth-service
      message: "立即清理该路径 state Cookie 后调用 CompleteOAuthCallback(gitee, code, state, stateCookie)"
    - from: auth-service
      to: oauth-provider-adapter
      message: "验签并核对 payload.provider==gitee 与 nonce 后调用 GiteeClient.ExchangeCode 与 FetchUserProfile"
    - from: oauth-provider-adapter
      to: Gitee OAuth
      message: "POST /oauth/token 换取访问令牌，再以 Bearer 请求 GET /api/v5/user 与 GET /api/v5/emails"
    - from: Gitee OAuth
      to: oauth-provider-adapter
      message: "返回 Gitee 用户资料与邮箱状态列表"
    - from: oauth-provider-adapter
      to: auth-service
      message: "筛选 state=confirmed 非占位主邮箱后返回 OAuthIdentityProfile（provider=gitee）"
    - from: auth-service
      to: auth-postgres-repo
      message: "UpsertUserByOAuthIdentityWithDefaultTrip（优先查 user_identities，未命中时按 email 关联既有账号或新建 waitlisted 账号）与 CreateSession"
    - from: auth-postgres-repo
      to: PgBouncer
      message: "经事务级连接池执行参数化 SQL 事务"
    - from: PgBouncer
      to: PostgreSQL 16
      message: "写入或更新 users、user_identities、默认 trips 与 user_sessions"
    - from: PostgreSQL 16
      to: PgBouncer
      message: "提交事务并返回 User 聚合记录"
    - from: PgBouncer
      to: auth-postgres-repo
      message: "返回持久化结果"
    - from: auth-postgres-repo
      to: auth-service
      message: "返回 User（保留原有 activated_at 或默认 NULL）与会话记录"
    - from: auth-service
      to: http-gateway
      message: "返回 CallbackResult（30 天 SessionToken 与安全校验后的前端跳转地址）"
    - from: http-gateway
      to: user
      message: "302 Found 写入 spotway_session HttpOnly Cookie 并跳转前端首页"

- name: gitee-oauth-error-and-github-regression-path
  steps:
    - from: user
      to: http-gateway
      message: "GET /api/v1/auth/gitee/callback?error=access_denied 或已授权但缺少已确认邮箱的回调"
    - from: http-gateway
      to: auth-service
      message: "若存在上游 error 参数直接映射；否则进入 CompleteOAuthCallback"
    - from: auth-service
      to: oauth-provider-adapter
      message: "调用 GiteeClient.FetchUserProfile（或 GitHub 路径调用 GitHubClient.FetchUserProfile）"
    - from: oauth-provider-adapter
      to: GitHub OAuth
      message: "既有 GitHub 登录路径经同一 CompleteOAuthCallback(github, ...) 流程调用 GitHub API"
    - from: GitHub OAuth
      to: oauth-provider-adapter
      message: "返回 GitHub 资料或返回 ErrVerifiedEmailRequired / 上游故障"
    - from: oauth-provider-adapter
      to: auth-service
      message: "返回 ErrVerifiedEmailRequired 或上游错误"
    - from: auth-service
      to: http-gateway
      message: "返回领域错误并由 FrontendErrorRedirectURL 生成平台中立错误跳转地址"
    - from: http-gateway
      to: user
      message: "302 Found 重定向至 /?error=oauth_denied|oauth_verified_email_required|oauth_state_invalid|oauth_upstream_failed"
```

## ProvidedAPIs
```yaml
- method: GET
  path: /api/v1/auth/gitee/login
  request:
    query:
      redirect: "/"
  request_schema:
    query.redirect: "string (可选，仅允许以单斜杠 / 开头的站内相对路径；非法外链或空值归一化为 /)"
  response:
    status: 302
    location: "https://gitee.com/oauth/authorize?client_id=gitee_cid&redirect_uri=https%3A%2F%2Fspotway.app%2Fapi%2Fv1%2Fauth%2Fgitee%2Fcallback&response_type=code&scope=user_info+emails&state=random_nonce"
  response_schema:
    status: "int (固定 302 Found；渠道未配置时重定向至 FrontendBaseURL/?error=oauth_upstream_failed)"
    location: "string (Gitee OAuth 2.0 授权地址，或在渠道未配置时为前端错误页地址)"
    set_cookie: "spotway_oauth_state=<signed_payload>; Path=/api/v1/auth/gitee/callback; Max-Age=600; HttpOnly; SameSite=Lax; Secure(生产)"
  auth: public（无需登录会话）
  summary: "发起 Gitee OAuth 2.0 登录流程，下发绑定 provider=gitee 的签名状态 Cookie 并重定向至 Gitee 授权页。"

- method: GET
  path: /api/v1/auth/gitee/callback
  request:
    query:
      code: "7d3e9f8a1b2c4d5e"
      state: "random_nonce"
    cookie:
      spotway_oauth_state: "eyJwcm92aWRlciI6ImdpdGVlIiwibm9uY2UiOiJyYW5kb21fbm9uY2UiLCJyZWRpcmVjdF9wYXRoIjoiLyIsImV4cCI6MTc5Njg4NDIwMH0.hmac_sig"
  request_schema:
    query.code: "string (Gitee 返回的一次性授权码；用户拒绝授权时为空且携带 query.error=access_denied)"
    query.state: "string (必须与 spotway_oauth_state 载荷内 nonce 常量时间相等)"
    query.error: "string (可选，Gitee 授权页取消时返回 access_denied)"
    cookie.spotway_oauth_state: "string (有效期 10 分钟的 HMAC-SHA256 签名状态 Cookie，载荷包含 provider=gitee)"
  response:
    status: 302
    location: "https://spotway.app/"
  response_schema:
    status: "int (固定 302 Found；回调入口立即清除 spotway_oauth_state Cookie)"
    location: "string (成功跳转站内目标页；失败跳转 FrontendBaseURL/?error=oauth_denied|oauth_state_invalid|oauth_verified_email_required|oauth_upstream_failed)"
    set_cookie: "成功时设置 spotway_session=<opaque_token>; Path=/; Max-Age=2592000; HttpOnly; SameSite=Lax; Secure(生产)"
  auth: public（受 10 分钟短期 HMAC-SHA256 状态 Cookie 与 provider 强绑定校验约束）
  summary: "处理 Gitee OAuth 2.0 授权回调，换取令牌、验证已确认邮箱、完成账号归档或同邮箱关联并签发 30 天登录会话。"

- method: GET
  path: /api/v1/auth/github/login
  request:
    query:
      redirect: "/"
  request_schema:
    query.redirect: "string (可选，站内相对路径，默认 /)"
  response:
    status: 302
    location: "https://github.com/login/oauth/authorize?client_id=gh_cid&redirect_uri=https%3A%2F%2Fspotway.app%2Fapi%2Fv1%2Fauth%2Fgithub%2Fcallback&scope=read%3Auser+user%3Aemail&state=random_nonce"
  response_schema:
    status: "int (302 Found，与既有契约完全兼容，状态载荷新增 provider=github 绑定)"
    location: "string (GitHub 授权页地址)"
    set_cookie: "spotway_oauth_state=<signed_payload>; Path=/api/v1/auth/github/callback; Max-Age=600; HttpOnly; SameSite=Lax; Secure(生产)"
  auth: public（无需登录会话）
  summary: "既有 GitHub OAuth 2.0 登录入口，底层切入通用 StartOAuthLogin(github, redirect) 并在状态载荷绑定 provider=github。"

- method: GET
  path: /api/v1/auth/github/callback
  request:
    query:
      code: "gh_code_123"
      state: "random_nonce"
  request_schema:
    query.code: "string (GitHub 授权码)"
    query.state: "string (须与 state Cookie 中 nonce 及 provider=github 一致)"
  response:
    status: 302
    location: "https://spotway.app/"
  response_schema:
    status: "int (302 Found，保持既有会话 Cookie 与错误重定向契约不变)"
    location: "string (成功跳转站内目标页；失败跳转平台中立错误码)"
  auth: public（受 HMAC-SHA256 状态 Cookie 与 provider=github 强校验约束）
  summary: "既有 GitHub OAuth 2.0 回调入口，底层切入通用 CompleteOAuthCallback(github, ...) 以消除重复实现并防止跨渠道状态混用。"
```

## ConsumedAPIs
```yaml
- method: GET
  path: https://gitee.com/oauth/authorize
  request:
    query:
      client_id: "gitee_client_id"
      redirect_uri: "https://spotway.app/api/v1/auth/gitee/callback"
      response_type: "code"
      scope: "user_info emails"
      state: "random_nonce"
  request_schema:
    query.client_id: "string (必填，来自 GITEE_CLIENT_ID)"
    query.redirect_uri: "string (必填，必须与 Gitee 应用后台配置的回调地址完全一致)"
    query.response_type: "string (固定为 code)"
    query.scope: "string (固定为 user_info emails)"
    query.state: "string (24 字节随机 Base64URL nonce)"
  response:
    status: 302
    location: "https://spotway.app/api/v1/auth/gitee/callback?code=7d3e9f8a1b2c4d5e&state=random_nonce"
  response_schema:
    status: "int (浏览器重定向回 SpotWay 回调地址；拒绝时携带 error=access_denied)"
  auth: Gitee OAuth App Client ID（浏览器前端重定向）
  summary: "引导用户在 Gitee 授权页面同意读取基础资料与邮箱列表。"

- method: POST
  path: https://gitee.com/oauth/token
  request:
    form:
      grant_type: "authorization_code"
      code: "7d3e9f8a1b2c4d5e"
      client_id: "gitee_client_id"
      client_secret: "gitee_client_secret"
      redirect_uri: "https://spotway.app/api/v1/auth/gitee/callback"
  request_schema:
    form.grant_type: "string (固定为 authorization_code)"
    form.code: "string (回调收到的一次性授权码)"
    form.client_id: "string (GITEE_CLIENT_ID)"
    form.client_secret: "string (GITEE_CLIENT_SECRET)"
    form.redirect_uri: "string (必须与授权阶段 redirect_uri 逐字一致)"
  response:
    access_token: "gitee_access_token_example"
    token_type: "bearer"
    expires_in: 86400
    scope: "user_info emails"
  response_schema:
    access_token: "string (成功时非空；失败时返回 error 与 error_description 字段)"
    token_type: "string"
    expires_in: "int (秒)"
    scope: "string"
  auth: "Gitee OAuth Client ID 与 Client Secret（application/x-www-form-urlencoded 表单提交，携带 User-Agent: SpotWay-Backend）"
  summary: "使用一次性授权码向 Gitee 换取访问令牌；单次超时 5 秒，仅对网络错误或 HTTP 5xx 至多重试 1 次（间隔 150 毫秒）。"

- method: GET
  path: https://gitee.com/api/v5/user
  request:
    headers:
      Authorization: "Bearer gitee_access_token_example"
      Accept: "application/json"
      User-Agent: "SpotWay-Backend"
  request_schema:
    headers.Authorization: "string (Bearer 访问令牌，禁止拼入 URL 查询参数以防日志泄露)"
    headers.User-Agent: "string (固定为 SpotWay-Backend，规避上游 Web 应用防火墙（WAF，Web Application Firewall）拦截空 User-Agent)"
  response:
    id: 1024888
    login: "linyu-gitee"
    name: "林屿"
    avatar_url: "https://foruda.gitee.com/avatar/1700000000/1024888_linyu.png"
  response_schema:
    id: "int64 (必须大于 0，转为十进制字符串写入 provider_user_id)"
    login: "string (Gitee 用户名，作为 provider_login 及 name 为空时的显示名回退)"
    name: "string (Gitee 昵称)"
    avatar_url: "string (头像地址；命中 no_portrait.png 默认占位图时归一化为空字符串)"
  auth: "Authorization: Bearer <access_token>"
  summary: "读取当前授权 Gitee 用户的基础身份信息与头像地址。"

- method: GET
  path: https://gitee.com/api/v5/emails
  request:
    headers:
      Authorization: "Bearer gitee_access_token_example"
      Accept: "application/json"
      User-Agent: "SpotWay-Backend"
  request_schema:
    headers.Authorization: "string (Bearer 访问令牌)"
    headers.User-Agent: "string (固定为 SpotWay-Backend)"
  response:
    emails:
      - email: "linyu@spotway.app"
        state: "confirmed"
        scope: ["primary", "committed"]
      - email: "1024888+linyu-gitee@user.noreply.gitee.com"
        state: "confirmed"
        scope: ["committed"]
  response_schema:
    emails: "list[object] (上游根级为 JSON 数组，此处以 emails 键示例；每项含 email: string、state: string、可选 primary: bool 与 scope: string | list[string])"
  auth: "Authorization: Bearer <access_token>（需用户已授予 emails 权限）"
  summary: "读取授权 Gitee 用户全部绑定邮箱及确认状态；仅采信 state 为 confirmed 且非 @user.noreply.gitee.com 的真实邮箱，优先选取主邮箱。"
```

## Data
```yaml
- table: users
  referenced_only: true
  changes:
    - "既有核心账号表，表结构零改动；沿用 uq_users_email 唯一约束实现同已验证邮箱的 GitHub 与 Gitee 账号归属同一 user_id，保留原有 activated_at 状态。"
    - "AuthRepository 更新用户信息时对 avatar_url 增加非空保留条件：当新登录渠道返回空头像（含 Gitee 默认占位图归一化为空后）时保留原有 users.avatar_url。"

- table: user_identities
  referenced_only: true
  changes:
    - "既有第三方身份绑定表，表结构零改动；provider 列为 VARCHAR(32) 且唯一约束 uq_user_identities_provider_uid 覆盖 (provider, provider_user_id)，天然隔离 GitHub 与 Gitee 的数值型用户 ID。"
    - "同邮箱用户首次使用 Gitee 登录时新增 1 条 provider='gitee' 绑定行指向既有 user_id，后续再以 Gitee 登录直接命中 (provider, provider_user_id) 不再依赖邮箱匹配。"

- table: user_sessions
  referenced_only: true
  changes:
    - "既有 30 天持久会话表，表结构零改动；Gitee 与 GitHub 回调完成后均写入 SHA-256 哈希后的不透明会话令牌。"

- table: trips
  referenced_only: true
  changes:
    - "既有单用户默认行程表，表结构零改动；Gitee 首次注册建档沿用 UpsertUserByOAuthIdentityWithDefaultTrip 的 ON CONFLICT (owner_user_id) DO NOTHING 幂等初始化默认 1 天空行程，同邮箱关联老用户不重复建档。"

- name: oauth-provider-env
  kind: env-var
  description: "后端服务启动时加载的 GitHub 与 Gitee OAuth 2.0 凭据及上游端点配置"
  variables:
    - name: GITEE_CLIENT_ID
      type: string
      required: false
      description: "Gitee 开放平台应用 Client ID；与 GITEE_CLIENT_SECRET 必须成对配置"
    - name: GITEE_CLIENT_SECRET
      type: string
      required: false
      description: "Gitee 开放平台应用 Client Secret；与 GITEE_CLIENT_ID 必须成对配置，禁止写入日志或响应"
    - name: GITEE_OAUTH_BASE_URL
      type: string
      required: false
      description: "Gitee OAuth 基础地址，默认 https://gitee.com（供集成测试指向 httptest 桩服务）"
    - name: GITEE_API_BASE_URL
      type: string
      required: false
      description: "Gitee OpenAPI v5 基础地址，默认 https://gitee.com/api/v5（供集成测试指向 httptest 桩服务）"
    - name: GITHUB_CLIENT_ID
      type: string
      required: false
      description: "既有 GitHub OAuth Client ID；与 GITHUB_CLIENT_SECRET 必须成对配置，生产模式至少存在 1 个完整渠道"
    - name: GITHUB_CLIENT_SECRET
      type: string
      required: false
      description: "既有 GitHub OAuth Client Secret；与 GITHUB_CLIENT_ID 必须成对配置"
    - name: OAUTH_STATE_SECRET
      type: string
      required: true
      description: "既有 HMAC-SHA256 状态签名密钥，长度不得少于 32 字节，供 GitHub 与 Gitee 共享签发绑定 provider 的防 CSRF 状态 Cookie"
```

## Risks
```yaml
- risk: "Gitee OAuth 上游接口（/oauth/token、/api/v5/user 或 /api/v5/emails）响应超时超过 5 秒、返回 HTTP 5xx、触发 WAF 拦截或返回结构变更，导致用户登录回调失败。"
  severity: High
  mitigation: "GiteeClient 为每次 HTTP 请求设置 5 秒超时与 1 MiB 响应体读取上限，固定携带 User-Agent: SpotWay-Backend 请求头，并在遇网络错误或 HTTP 5xx 时按 150 毫秒间隔至多重试 1 次（4xx 立即失败不重试）；/api/v5/emails 解析对 scope 字段使用 json.RawMessage 同时兼容字符串数组与单字符串格式；失败时记录带 provider=gitee 的结构化错误日志并重定向至 /?error=oauth_upstream_failed，不写入半残用户记录，用户可在前端悬浮提示出现后原地重试或改用 GitHub 登录。"

- risk: "Gitee 用户通过手机号注册未绑定邮箱，或仅存在 unconfirmed 邮箱、仅存在不可投递的 @user.noreply.gitee.com 占位邮箱，导致账号缺少可信通知邮箱或被他人借未验证邮箱抢占已有账号。"
  severity: High
  mitigation: "GiteeClient.fetchVerifiedPrimaryEmail 严格要求 state 忽略大小写等于 confirmed 且排除后缀为 @user.noreply.gitee.com 的占位地址，优先取主邮箱并拒绝任何未确认邮箱；不满足条件时返回 domain.ErrVerifiedEmailRequired，AuthHandler 重定向至 /?error=oauth_verified_email_required，由前端引导用户先到 Gitee 完成邮箱验证后再重登，既阻断未验证邮箱接管老账号，又避免排队页后续无法邮件通知。"

- risk: "攻击者或双标签页并发操作发起跨渠道 OAuth 混用（Mix-Up）攻击，例如持 GitHub 阶段签发的 spotway_oauth_state Cookie 重放到 /api/v1/auth/gitee/callback，或并行发起双渠道登录时 Cookie 互相覆盖。"
  severity: High
  mitigation: "oauthStatePayload 强制包含 provider 字段并纳入 HMAC-SHA256 签名，CompleteOAuthCallback 校验 payload.Provider 必须与当前回调路由 provider 严格一致否则返回 ErrInvalidOAuthState；同时 AuthHandler 将 spotway_oauth_state 的 Cookie Path 分别隔离为 /api/v1/auth/github/callback 与 /api/v1/auth/gitee/callback，并在回调入口无条件立即清除该 Cookie（Max-Age=-1）。"

- risk: "GitHub OAuth 在接入多渠道分发重构后出现回调路径拼错、状态校验不兼容或已有测试回归，影响存量 GitHub 用户登录。"
  severity: High
  mitigation: "保留 internal/infrastructure/oauth/github_client.go 零改动，保留 Service.NewService、StartGitHubLogin 与 CompleteGitHubCallback 兼容入口；在 service_test.go 与 auth_handler_test.go 覆盖 GitHub 与 Gitee 两条全链路及跨渠道 state 互斥测试，且上线后 10 分钟内旧版无 provider 字段的 state Cookie 自然过期，用户重新点击登录即可恢复。"

- risk: "PostgreSQL 16 或 PgBouncer 在 OAuth 回调建档阶段发生短暂连接池耗尽、锁等待超时或主库不可达，导致同邮箱用户建档事务失败或并发重复回调触发唯一键冲突。"
  severity: Medium
  mitigation: "AuthRepository.UpsertUserByOAuthIdentityWithDefaultTrip 复用单事务内 ON CONFLICT (email) DO UPDATE、ON CONFLICT (provider, provider_user_id) DO UPDATE 与 trips 的 ON CONFLICT (owner_user_id) DO NOTHING 幂等写入，依托 PostgreSQL 16 角色级 statement_timeout=5s、lock_timeout=2s 与 PgBouncer 事务级连接池快速失败释放槽位；若持久化失败，AuthHandler 不下发 spotway_session Cookie，记录错误日志并重定向至 /?error=oauth_upstream_failed，用户重试登录可自动恢复。"

- risk: "运维在生产环境仅配置了 GITEE_CLIENT_ID 而漏配 GITEE_CLIENT_SECRET，或上线代码早于密钥注入导致服务启动失败或 Gitee 登录返回 500 原始报文。"
  severity: Medium
  mitigation: "Config.Validate() 强制校验每个渠道的 CLIENT_ID 与 CLIENT_SECRET 必须成对出现，半配置在进程启动阶段直接阻断；生产模式（COOKIE_SECURE=true）要求至少存在 1 个完整渠道，支持先发版再配 Gitee 密钥；若点击尚未配置凭据的渠道登录，AuthHandler 捕获 ErrOAuthProviderNotConfigured 并重定向至 /?error=oauth_upstream_failed，同时输出带 provider 字段的告警日志，运维补齐环境变量并重启副本即可恢复。"

- risk: "已激活老用户（原通过 GitHub 登录带有真实头像）首次使用同邮箱 Gitee 账号登录时，Gitee 返回默认占位头像 no_portrait.png 或空字符串，覆盖用户既有头像。"
  severity: Low
  mitigation: "GiteeClient.FetchUserProfile 将以 no_portrait.png 结尾的默认占位头像归一化为空字符串，同时 AuthRepository 在更新 users 表时改用 CASE WHEN EXCLUDED.avatar_url <> '' THEN EXCLUDED.avatar_url ELSE users.avatar_url END，保留用户已有头像不被空值覆盖。"
```

## Implementation
```yaml
change_type: structural
structural_signals:
  - "认证应用服务 internal/application/auth/service.go 从单渠道 provider 成员重构为 providers map 注册表，并新增多渠道分发入口 StartOAuthLogin 与 CompleteOAuthCallback。"
  - "HMAC-SHA256 签名载荷 oauthStatePayload 新增 provider 字段作为跨渠道防混用契约，并按渠道回调路径隔离 spotway_oauth_state Cookie 作用域。"
  - "HTTP 接入层 internal/interfaces/http/auth_handler.go 提取按渠道参数化的 oauthLogin 与 oauthCallback 替换单一 GitHub 专有处理逻辑，集中维护双渠道回调路由与错误重定向映射。"
phases:
  - name: "领域契约、配置校验与 Gitee OAuth 客户端"
    steps:
      - id: S1
        file: backend/internal/domain/auth/entity.go
        action: "新增常量 ProviderGitee = \"gitee\" 与校验函数 IsSupportedOAuthProvider(provider string) bool（匹配 ProviderGitHub 与 ProviderGitee），保持既有 OAuthProviderClient 接口与 OAuthIdentityProfile 结构体不变。"
        why: "领域层是受支持 OAuth 渠道列表的唯一事实源，集中定义常量与校验函数可防止应用层与 HTTP 层硬编码渠道名产生漂移。"
        dependencies: []
        risk: Low

      - id: S2
        file: backend/internal/domain/auth/errors.go
        action: "新增领域哨兵错误 ErrOAuthProviderNotConfigured = errors.New(\"oauth provider is not configured\")。"
        why: "后端支持先发布代码再注入 Gitee 密钥，需要独立领域错误区分渠道未配置与上游故障或状态令牌失效。"
        dependencies: []
        risk: Low

      - id: S3
        file: backend/internal/infrastructure/config/config.go
        action: "在 Config 新增 GiteeClientID、GiteeClientSecret、GiteeOAuthBaseURL 与 GiteeAPIBaseURL 字段并在 Load() 中加载环境变量（GITEE_OAUTH_BASE_URL 默认 https://gitee.com，GITEE_API_BASE_URL 默认 https://gitee.com/api/v5）；在 Config.Validate() 中阻断 GitHub 或 Gitee 仅配 ID 或 Secret 的半配置，并将 COOKIE_SECURE=true 时的必选校验调整为至少存在 1 个完整 OAuth 渠道。"
        why: "半配置凭据必须由启动校验拦截以免故障延迟至用户点击登录时暴露；生产环境要求至少 1 个完整渠道可支持先发版再补齐 Gitee 环境变量的零停机上线。"
        dependencies: []
        risk: Medium

      - id: S4
        file: backend/internal/infrastructure/oauth/gitee_client.go
        action: "新建 GiteeClient 实现 domain.OAuthProviderClient，包含 NewGiteeClient、NewGiteeClientWithBaseURLs、AuthorizeURL（生成 https://gitee.com/oauth/authorize 地址并附带 response_type=code 与 scope=user_info emails）、ExchangeCode（以 application/x-www-form-urlencoded 表单调用 https://gitee.com/oauth/token）、FetchUserProfile（以 Authorization: Bearer 与 User-Agent: SpotWay-Backend 调用 https://gitee.com/api/v5/user 并经 normalizeGiteeAvatar 将结尾为 no_portrait.png 的默认头像归一化为空字符串）、fetchVerifiedPrimaryEmail（调用 https://gitee.com/api/v5/emails，经 isPrimaryGiteeEmail 解析兼容字符串与数组格式的 scope 原始 JSON 字段，过滤 state 等于 confirmed 且非 @user.noreply.gitee.com 的邮箱，优先主邮箱，无命中返回 domain.ErrVerifiedEmailRequired）与 doWithRetry（5 秒超时、1 MiB 响应读取上限、网络或 5xx 间隔 150 毫秒至多重试 1 次，单个函数不超过 50 行）。"
        why: "Gitee 在表单换令牌、邮箱确认字段 state=confirmed、无邮箱手机号账号与 no_portrait.png 占位头像上均与 GitHub 存在协议差异，需要在基础设施适配层隔离并转换为标准 OAuthIdentityProfile。"
        dependencies: [S1]
        risk: High

      - id: S5
        file: backend/internal/infrastructure/oauth/gitee_client_test.go
        action: "基于 httptest.Server 编写 GiteeClient 单元测试，覆盖 AuthorizeURL 参数编码、ExchangeCode 表单字段校验与令牌解析、FetchUserProfile 主邮箱命中与首个已确认邮箱回落、scope 字符串与数组双格式解析、仅含未确认或 @user.noreply.gitee.com 邮箱返回 ErrVerifiedEmailRequired、no_portrait.png 头像清空、HTTP 5xx 重试 1 次成功以及 HTTP 4xx 立即失败不重试。"
        why: "离线桩服务单测可稳定验证 Gitee 协议边界与容错逻辑，避免依赖外网可用性导致持续集成构建波动。"
        dependencies: [S4]
        risk: Low

      - id: S6
        file: backend/internal/infrastructure/config/config_test.go
        action: "扩展 Config 单元测试，覆盖 GITEE_OAUTH_BASE_URL 与 GITEE_API_BASE_URL 默认值及覆盖值、GitHub 半配置报错、Gitee 半配置报错、COOKIE_SECURE=true 时仅配 GitHub 或仅配 Gitee 均通过校验、以及双渠道均未配置时返回启动校验错误。"
        why: "锁定配置门禁回归测试，防止后续改动意外恢复强依赖 GitHub 或放行半配置密钥。"
        dependencies: [S3]
        risk: Low

  - name: "多渠道认证服务与非空头像保留仓储"
    steps:
      - id: S7
        file: backend/internal/infrastructure/persistence/postgres/auth_repository.go
        action: "更新 AuthRepository.UpsertUserByOAuthIdentityWithDefaultTrip 中的两条 users 更新 SQL：身份命中分支改为 SET display_name = $2, avatar_url = CASE WHEN $3 <> '' THEN $3 ELSE users.avatar_url END, updated_at = $4；邮箱冲突分支改为 ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name, avatar_url = CASE WHEN EXCLUDED.avatar_url <> '' THEN EXCLUDED.avatar_url ELSE users.avatar_url END, updated_at = EXCLUDED.updated_at。"
        why: "同已验证邮箱的老用户首次用无头像或占位图被清空的 Gitee 账号登录时，不能以空字符串覆盖既有的真实头像地址。"
        dependencies: []
        risk: Low

      - id: S8
        file: backend/internal/application/auth/service.go
        action: "将 Service.provider 字段重构为 providers map[string]domain.OAuthProviderClient 并新增 NewServiceWithProviders(repo, providers, cfg) 构造函数（保留 NewService 兼容单渠道 GitHub 包装）；在 oauthStatePayload 新增 Provider string 字段、在 LoginStartResult 新增 CallbackPath string 字段；实现 StartOAuthLogin(provider, redirectPath)（检查渠道已注册否则返回 domain.ErrOAuthProviderNotConfigured，生成 /api/v1/auth/github/callback 或 /api/v1/auth/gitee/callback 回调地址）与 CompleteOAuthCallback(ctx, provider, code, queryState, stateCookieValue)（强校验 payload.Provider == provider 与 profile.Provider == provider 否则返回 domain.ErrInvalidOAuthState）；保留 StartGitHubLogin 与 CompleteGitHubCallback 委托包装，并新增 StartGiteeLogin 与 CompleteGiteeCallback。"
        why: "在 HMAC-SHA256 签名载荷中绑定 provider 并在回调时强比对可阻断跨渠道状态混用攻击，同时保留既有 GitHub 方法签名使存量调用方与测试保持兼容。"
        dependencies: [S1, S2]
        risk: High

      - id: S9
        file: backend/internal/application/auth/service_test.go
        action: "补充多渠道 Service 单元测试，覆盖 NewServiceWithProviders 注册双渠道后各自发起与回调成功、持 GitHub 状态 Cookie 提交到 Gitee 回调及反向跨渠道重放均返回 ErrInvalidOAuthState、未注册渠道调用 StartOAuthLogin 与 CompleteOAuthCallback 返回 ErrOAuthProviderNotConfigured、以及既有 NewService、StartGitHubLogin 与 CompleteGitHubCallback 兼容用例。"
        why: "在应用层隔离验证多渠道注册分发与跨渠道防混用安全约束，不依赖外部数据库或 HTTP 容器。"
        dependencies: [S8]
        risk: Low

      - id: S10
        file: backend/internal/infrastructure/persistence/postgres/auth_repository_test.go
        action: "补充真实 PostgreSQL 16 仓储集成测试，验证新 Gitee 用户调用 UpsertUserByOAuthIdentityWithDefaultTrip 后生成 activated_at IS NULL 的账号与默认 1 天空行程、已激活 GitHub 用户以同邮箱且空头像的 Gitee 身份登录时复用原 user_id 且保留 activated_at 与原头像、以及不同邮箱下 GitHub 与 Gitee 相同数值型 provider_user_id 互不冲突。"
        why: "邮箱合并、激活态保留与复合唯一键 (provider, provider_user_id) 隔离由数据库 SQL 与约束直接决定，需要真实 PostgreSQL 事务验证。"
        dependencies: [S1, S7]
        risk: Low

  - name: "HTTP 路由接入、服务端装配与全链路验证"
    steps:
      - id: S11
        file: backend/internal/interfaces/http/response.go
        action: "新增错误码常量 CodeOAuthProviderUnavailable = 20008 及 errorSpecs 条目（HTTP 状态码 503 与默认消息 \"oauth provider is not configured\"），并在 writeDomainError 中映射 domainAuth.ErrOAuthProviderNotConfigured。"
        why: "避免任何走 JSON 错误响应路径的调用方将未配置渠道错误误报为未分类 HTTP 500 内部异常。"
        dependencies: [S2]
        risk: Low

      - id: S12
        file: backend/internal/interfaces/http/auth_handler.go
        action: "提取 oauthLogin(w, r, provider)、oauthCallback(w, r, provider) 与 oauthCallbackPath(provider) 内部方法；oauthLogin 在遇到 domain.ErrOAuthProviderNotConfigured 时记录带 provider 字段的告警日志并重定向至 FrontendErrorRedirectURL(\"oauth_upstream_failed\")，成功时以 res.CallbackPath 为 Cookie Path 写入 spotway_oauth_state；oauthCallback 入口按对应回调路径立即清理 spotway_oauth_state（Max-Age=-1），将 access_denied、ErrInvalidOAuthState、ErrVerifiedEmailRequired 及其他错误分别映射为 oauth_denied、oauth_state_invalid、oauth_verified_email_required 与 oauth_upstream_failed；将 GitHubLogin 与 GitHubCallback 改为调用通用方法并新增 GiteeLogin 与 GiteeCallback。"
        why: "按渠道隔离状态 Cookie Path 可防止双标签页并行登录互相覆盖，且渠道未配置时跳转前端错误提示可避免浏览器直接渲染原始 JSON 报文。"
        dependencies: [S8, S11]
        risk: Medium

      - id: S13
        file: backend/internal/interfaces/http/router.go
        action: "在 NewRouter 公开认证路由区新增 r.Get(\"/api/v1/auth/gitee/login\", deps.Auth.GiteeLogin) 与 r.Get(\"/api/v1/auth/gitee/callback\", deps.Auth.GiteeCallback)，与既有 /api/v1/auth/github/login 及 /api/v1/auth/github/callback 并列且不挂载 RequireSession 中间件。"
        why: "向前端登录页与 Gitee 开放平台回调地址暴露公开 HTTP 入口，将双渠道登录与回调请求路由到 AuthHandler。"
        dependencies: [S12]
        risk: Low

      - id: S14
        file: backend/cmd/server/main.go
        action: "在 main() 装配阶段按成对非空凭据分别构造 oauth.NewGitHubClientWithBaseURLs 与 oauth.NewGiteeClientWithBaseURLs，填入 map[string]domainAuth.OAuthProviderClient 传入 appauth.NewServiceWithProviders 并在启动日志输出已启用渠道列表；同时在 server 模式下当 cfg.Validate() 返回错误时输出错误日志并以退出码 1 终止启动。"
        why: "仅注册配置完整的渠道可让未配置渠道在运行期走既定错误重定向路径，同时启动期拦截半配置凭据避免错误配置带病上线。"
        dependencies: [S3, S4, S8]
        risk: Medium

      - id: S15
        file: backend/internal/interfaces/http/auth_handler_test.go
        action: "扩展路由与处理器测试，覆盖 GET /api/v1/auth/gitee/login 设置 Path=/api/v1/auth/gitee/callback 的 state Cookie、未配置 Gitee 时重定向 /?error=oauth_upstream_failed、GET /api/v1/auth/gitee/callback 成功签发 spotway_session、携带 access_denied 跳转 oauth_denied、缺少已确认邮箱跳转 oauth_verified_email_required、携带 GitHub 状态 Cookie 请求 Gitee 回调跳转 oauth_state_invalid，以及 GET /api/v1/auth/github/login 与 GET /api/v1/auth/github/callback 回归用例。"
        why: "锁定接入层路由、Cookie 路径隔离、回调清理动作与前端错误码契约，防止前端灵动胶囊提示与后端重定向参数失配。"
        dependencies: [S12, S13]
        risk: Low

      - id: S16
        file: backend/internal/interfaces/http/e2e_test.go
        action: "新增 TestGiteeOAuthAndCrossProviderAccountLinkE2E 集成测试，在真实 PostgreSQL 16 与双渠道桩客户端下验证：已通过 GitHub 登录并兑换邀请码激活的用户随后经 /api/v1/auth/gitee/login 与 /api/v1/auth/gitee/callback（同邮箱且空头像）登录仍保持 active 访问既有行程并保留原头像；全新邮箱经 Gitee 登录后保持 waitlisted 状态并已初始化 1 天默认行程。"
        why: "通过真实数据库与完整路由器验证跨渠道同邮箱合并、激活态沿用与新用户候补隔离路径，降低上线后数据关联缺陷风险。"
        dependencies: [S7, S12, S13]
        risk: Low
```

## TestingStrategy
### Unit
- `backend/internal/infrastructure/oauth/gitee_client_test.go`：使用 `httptest.Server` 覆盖 `GiteeClient.AuthorizeURL`、`ExchangeCode`（表单字段、令牌缺失、上游错误）、`FetchUserProfile`（`no_portrait.png` 归一化为空、主邮箱选择、非主已确认邮箱回落、`scope` 字符串与数组双格式、拒绝未确认邮箱与 `@user.noreply.gitee.com` 占位邮箱）、5xx 重试 1 次与 4xx 不重试。
- `backend/internal/infrastructure/config/config_test.go`：覆盖 Gitee 默认端点与自定义覆盖、GitHub 或 Gitee 半配置凭据拒绝、以及 `COOKIE_SECURE=true` 下单渠道最小配置放行与零渠道阻断。
- `backend/internal/application/auth/service_test.go`：覆盖双渠道注册表分发、跨渠道状态 Cookie 重放拦截（GitHub 到 Gitee 及 Gitee 到 GitHub 均返回 `ErrInvalidOAuthState`）、未配置渠道返回 `ErrOAuthProviderNotConfigured` 以及既有 `NewService`、`StartGitHubLogin`、`CompleteGitHubCallback` 兼容回归。
- `backend/internal/interfaces/http/auth_handler_test.go`：覆盖 `GET /api/v1/auth/gitee/login`、`GET /api/v1/auth/gitee/callback` 及对应 GitHub 路由的 302 跳转、分路径状态 Cookie 写入与清除、未配置渠道跳转 `/?error=oauth_upstream_failed` 及 4 类前端错误码映射。

### Integration
- `backend/internal/infrastructure/persistence/postgres/auth_repository_test.go`：连接本地 PostgreSQL 16（经 PgBouncer），验证新 Gitee 用户建档生成 `waitlisted` 账号与 1 天默认行程、同邮箱先 GitHub 激活后 Gitee 登录复用原 `user_id` 且保留 `activated_at` 与原非空头像、以及不同邮箱下 GitHub 与 Gitee 相同数值型 `provider_user_id` 的独立隔离。

### E2E
- `backend/internal/interfaces/http/e2e_test.go`：在真实 PostgreSQL 16 与完整 `NewRouter` 路由链下运行 `TestGiteeOAuthAndCrossProviderAccountLinkE2E` 及既有 `TestFullBackendE2E_All17RoutesRealPG16AndS3`，验证 GitHub 与 Gitee 双渠道登录、同邮箱账号自动合并、激活态与既有行程数据保留以及新 Gitee 用户候补拦截。
- 本地全量门禁与竞态检测：在 `backend/` 目录执行 `go test -race ./...` 与 `go build ./cmd/server`，要求全部用例通过且零编译错误。

## SuccessCriteria
- [ ] `cd backend && go test -race ./... && go build ./cmd/server` 全部通过且退出码为 0。
- [ ] `GET /api/v1/auth/gitee/login` 返回 302 重定向至 `https://gitee.com/oauth/authorize`（携带 `response_type=code` 与 `scope=user_info emails`），并写入 `Path=/api/v1/auth/gitee/callback`、`Max-Age=600`、`HttpOnly`、`SameSite=Lax` 的 `spotway_oauth_state` Cookie。
- [ ] `GET /api/v1/auth/gitee/callback` 换取访问令牌并仅采信 `state == "confirmed"` 且非 `@user.noreply.gitee.com` 的邮箱；新用户建档后为 `waitlisted` 且包含 1 天默认行程，同已验证邮箱的既有已激活 GitHub 用户登录复用同一 `user_id`、保持 `active` 状态且保留原有非空头像。
- [ ] 跨渠道状态重放（GitHub 状态 Cookie 提交至 Gitee 回调或反向提交）返回 302 重定向至 `/?error=oauth_state_invalid` 且不签发 `spotway_session` Cookie；并行双标签页发起 GitHub 与 Gitee 登录互不覆盖状态 Cookie。
- [ ] 4 类回调失败场景准确重定向至前端平台中立错误码（`oauth_denied`、`oauth_state_invalid`、`oauth_verified_email_required`、`oauth_upstream_failed`），且未配置 Gitee 凭据时点击 `/api/v1/auth/gitee/login` 跳转 `/?error=oauth_upstream_failed` 不返回原始 JSON。
- [ ] `Config.Validate()` 拦截任意单边半配置 OAuth 凭据，且在 `COOKIE_SECURE=true` 时允许仅配置 GitHub 或仅配置 Gitee 启动服务，不引入任何数据库结构迁移文件。
- [ ] 既有 GitHub 登录路由（`/api/v1/auth/github/login`、`/api/v1/auth/github/callback`）与存量 `TestFullBackendE2E_All17RoutesRealPG16AndS3` 全部回归通过。
