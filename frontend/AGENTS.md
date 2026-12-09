<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## SpotWay 前端约束

- **API 收口**：后端请求统一经由 `src/lib/api.ts` 发起，服务端地址通过 `NEXT_PUBLIC_API_BASE_URL` 配置。
- **品牌实现**：品牌中文名统一使用「标点旅行」；Logo 统一复用 `src/components/BrandLogo.tsx`；品牌色与中性色阶通过 `src/app/globals.css` 语义 token 引用；完整色值表、资产清单与 `<head>` 接入规范见 `../docs/brand/README.md`。

