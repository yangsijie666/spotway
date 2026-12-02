# SpotWay（踩点）

SpotWay（踩点）是一个专注「高效制作与串联旅行攻略」的前后端分离 Web 应用。

## 技术栈

- **前端（`frontend/`）**：Next.js（App Router）+ React + TypeScript + Tailwind CSS
- **后端（`backend/`）**：Go + PostgreSQL，按 **DDD（领域驱动设计）** 分层组织
- **品牌资产**：位于 `frontend/public/`、`frontend/public/brand/` 及 `docs/brand/`

## 目录结构

```text
spotway/
├── frontend/                   # Next.js + React + Tailwind 前端
│   ├── public/
│   │   ├── favicon.ico
│   │   ├── favicon.svg
│   │   ├── apple-touch-icon.png
│   │   ├── icon-512.png
│   │   └── brand/              # SpotWay L2-1 浅/深色 Logo 与独立图形标
│   └── src/
│       ├── app/                # App Router 页面与全局样式
│       ├── components/         # 可复用 UI 组件（含 BrandLogo）
│       └── lib/                # 后端 REST API 客户端
├── backend/                    # Golang + Postgres DDD 后端
│   ├── cmd/server/             # 依赖装配与 HTTP Server 入口
│   ├── migrations/             # PostgreSQL SQL 迁移脚本
│   └── internal/
│       ├── domain/             # 领域层：聚合根、实体、值对象、仓储接口（零外部依赖）
│       ├── application/        # 应用层：用例编排与 DTO
│       ├── infrastructure/     # 基础设施层：配置与 Postgres 仓储实现
│       └── interfaces/http/    # 接口层：HTTP 路由、Handler 与响应适配
├── docs/brand/                 # 品牌色值与规范说明
├── docker-compose.yml          # 本地 PostgreSQL 16 开发环境
└── Makefile                    # 快捷开发命令
```

## 快速启动

### 1. 启动 PostgreSQL 数据库

```bash
make db-up
```

### 2. 启动 Go 后端

```bash
cp backend/.env.example backend/.env
make dev-backend
# 默认监听 http://localhost:8080，探活接口：GET /api/v1/health
```

### 3. 启动 Next.js 前端

```bash
cp frontend/.env.example frontend/.env.local
make dev-frontend
# 默认访问 http://localhost:3000（依赖包管理工具：npm）
```
