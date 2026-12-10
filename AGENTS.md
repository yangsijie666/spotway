# SpotWay（标点旅行）

前后端与 CLI 分离 Monorepo：`frontend/`（Next.js 16 + React 19 + TypeScript + Tailwind CSS 4，`npm`）、`backend/`（Go + PostgreSQL，DDD）与 `cli/`（Rust CLI `spotway`，`cargo`）。

## 验证门禁

- 改动 `backend/` 后必须全部通过：`cd backend && go test ./... && go build ./cmd/server`
- 改动 `frontend/` 后必须全部通过：`cd frontend && npm run lint && npm run build`
- 改动 `cli/` 后必须全部通过：`cd cli && cargo test && cargo clippy --all-targets -- -D warnings && cargo build`

## 按需查阅

- **后端架构、DDD 分层与数据库迁移**（改动 `backend/` 时）：读 `backend/AGENTS.md`
- **前端框架规则、品牌组件与 API 收口**（改动 `frontend/` 时）：读 `frontend/AGENTS.md`
- **Rust CLI 分层、凭据安全与领域对齐**（改动 `cli/` 时）：读 `cli/AGENTS.md`
- **品牌色值、Logo 与 Favicon / PWA 资产**（新增或调整品牌展示位时）：读 `docs/brand/README.md`
- **本地启停与环境命令**：见根目录 `Makefile` 与 `docker-compose.yml`

## Agent skills

### Issue tracker

GitHub Issues (`yangsijie666/spotway`, via `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

Default five canonical triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at repo root). See `docs/agents/domain.md`.
