# SpotWay（标点旅行）— Agent 开发约束与索引

前后端分离 Monorepo：`frontend/`（Next.js 16 App Router + React 19 + TypeScript + Tailwind CSS 4，使用 `npm`）与 `backend/`（Go + PostgreSQL，DDD 分层）。

## 开发约束

### 后端（`backend/` · Go DDD）
- **单向依赖与装配**：保持 `interfaces` → `application` → `domain` ← `infrastructure`；所有依赖在 `cmd/server/main.go`（Composition Root）统一装配。
- **纯净领域层**：`internal/domain/<context>/` 仅依赖 Go 标准库与 `github.com/google/uuid`（隔离 HTTP、SQL 与 `pgx`）；所有业务不变式在聚合根与值对象的构造/行为方法中强制校验。
- **应用层编排**：`internal/application/<context>/` 仅依赖 `internal/domain/`，负责用例编排与 Command/DTO 转换，向外隐藏领域内部结构。
- **基础设施持久化**：`internal/infrastructure/persistence/postgres/` 使用 `pgx/v5` 参数化 SQL 实现领域仓储接口，查询重建聚合根时通过领域层 `Rehydrate*` 工厂还原。
- **HTTP 接口契约**：`internal/interfaces/http/` 使用 Go 标准库 `net/http` 路由，响应统一封装为 `{ "data": ... }` / `{ "error": { "code", "message" } }`，领域错误通过 `writeDomainError` 集中映射状态码。
- **数据库迁移**：表结构变更以成对的 `*.up.sql` / `*.down.sql` 落在 `backend/migrations/`，并在 SQL `CHECK`/外键约束中镜像核心领域不变式。

### 前端（`frontend/` · Next.js + Tailwind）
- **Next.js 16 事实来源**：编写或调整路由、Metadata、渲染与缓存逻辑前，遵循 `frontend/AGENTS.md` 查阅 `frontend/node_modules/next/dist/docs/`，以本地版本文档为准。
- **品牌视觉约束**：品牌中文名统一使用「标点旅行」（英文 `SpotWay` 中 `Way` 为品牌色 `#E85D3F`）；页面 Logo 统一复用 `frontend/src/components/BrandLogo.tsx`（支持 `horizontal` M1-C 主标 / `inline` M4 官网单行标 / `vertical` M5 竖标 / `mark` 独立图形标）；样式通过 `frontend/src/app/globals.css` 语义 token（`brand-ink` / `brand-accent` / `brand-muted` / `brand-line` / `brand-surface-subtle`）引用；全站保持曜石黑灰阶克制基调，以 `#E85D3F` 作为核心品牌强调色。
- **API 收口**：后端请求统一经由 `frontend/src/lib/api.ts` 发起，服务端地址通过 `NEXT_PUBLIC_API_BASE_URL` 配置。

### 变更验证门禁
- 改动 `backend/` 后必须全部通过：`cd backend && go test ./... && go build ./cmd/server`
- 改动 `frontend/` 后必须全部通过：`cd frontend && npm run lint && npm run build`

## 信息索引

按当前任务触发分支按需读取以下权威来源：

- **品牌资产与视觉规范**（涉及 Logo、Favicon、浅/深色配色、PWA 图标或新增品牌展示位时读取）：
  - 色值表、资产清单与 `<head>` 接入规范：`docs/brand/README.md`
  - 矢量与高清 Logo 源文件：`frontend/public/brand/`（M1-C 主横标 `logo-horizontal-{light,dark}.{svg,@2x.png}`、M4 官网单行标 `logo-inline-{light,dark}.{svg,@2x.png}`、M5 竖排标 `logo-vertical-{light,dark}.{svg,@2x.png}`、独立图形标 `logo-mark-{light,dark}.svg`、应用方标 `app-icon-square.svg`）
  - 站点图标与 PWA 清单：`frontend/public/{favicon.ico,favicon.svg,apple-touch-icon.png,icon-512.png,manifest.webmanifest}` 及 `frontend/src/app/favicon.ico`
  - 前端品牌组件与样式 Token：`frontend/src/components/BrandLogo.tsx`、`frontend/src/app/globals.css`
- **Next.js 16 破坏性变更与框架指南**（修改前端页面、Layout、Routing 或 Next 配置前读取）：`frontend/AGENTS.md` → `frontend/node_modules/next/dist/docs/`
- **PostgreSQL 表结构与约束**（修改数据模型、新增限界上下文或编写仓储 SQL 前读取）：`backend/migrations/`
- **本地开发与环境变量**（启动本地 Postgres、前后端运行或构建命令查阅）：`Makefile`、`docker-compose.yml`、`backend/.env.example`、`frontend/.env.example`
