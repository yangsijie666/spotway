import { BrandLogo } from "@/components/BrandLogo";

export default function Home() {
  return (
    <div className="min-h-screen flex flex-col bg-background text-foreground">
      <header className="border-b border-zinc-200/80 dark:border-zinc-800/80">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between px-6">
          <BrandLogo height={34} />
          <span className="text-xs font-medium tracking-wide text-zinc-500 dark:text-zinc-400">
            Travel Guide Planner
          </span>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col items-start justify-center px-6 py-20">
        <div className="inline-flex items-center gap-2 rounded-full bg-brand-pill-bg px-3.5 py-1.5 text-xs font-medium text-brand-pill-text">
          <span className="h-2 w-2 rounded-full bg-brand-accent" />
          踩点串联，轻松制作旅行攻略
        </div>

        <h1 className="mt-6 max-w-2xl text-4xl font-bold tracking-tight sm:text-5xl">
          把散落的想去地点，
          <br />
          变成清晰顺路的每日行程。
        </h1>

        <p className="mt-5 max-w-xl text-base leading-7 text-zinc-600 dark:text-zinc-400">
          SpotWay（踩点）前后端分离工程已初始化完成。前端采用 Next.js + React +
          Tailwind CSS，后端采用 Golang（DDD 分层架构）+ PostgreSQL。
        </p>

        <div className="mt-10 grid w-full max-w-2xl grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
            <div className="text-xs font-mono text-zinc-500">frontend/</div>
            <div className="mt-1 text-sm font-semibold">Next.js + Tailwind</div>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              已内置 L2-1 品牌资产与浅/深色 Logo 组件
            </p>
          </div>
          <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
            <div className="text-xs font-mono text-zinc-500">backend/</div>
            <div className="mt-1 text-sm font-semibold">Golang · DDD</div>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              Domain / Application / Infrastructure / Interfaces
            </p>
          </div>
          <div className="rounded-xl border border-zinc-200 p-4 dark:border-zinc-800">
            <div className="text-xs font-mono text-zinc-500">PostgreSQL</div>
            <div className="mt-1 text-sm font-semibold">Guides &amp; Spots</div>
            <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
              含初始 SQL 迁移脚本与 Docker Compose
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
