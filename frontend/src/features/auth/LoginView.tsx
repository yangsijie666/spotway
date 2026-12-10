"use client";

import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { LoaderCircle } from "lucide-react";
import { CategoryStickerGlyph } from "@/components/MagneticStickerAddButton";
import { Button } from "@/components/motion/button/base";
import type { OAuthProvider } from "@/lib/api";
import { SPRING_PRESS } from "@/lib/ease";

interface LoginViewProps {
  submittingProvider?: OAuthProvider | null;
  onGitHubLogin: () => void;
  onGiteeLogin: () => void;
}

const GitHubMark: React.FC = () => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 16 16"
    fill="currentColor"
    aria-hidden="true"
    className="shrink-0"
  >
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>
);

const GiteeMark: React.FC = () => (
  <svg
    width="17"
    height="17"
    viewBox="0 0 24 24"
    aria-hidden="true"
    className="shrink-0"
  >
    <circle cx="12" cy="12" r="10.2" fill="#FFFFFF" />
    <path
      fill="#C71D23"
      d="M11.984 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.016 0zm6.09 5.333c.328 0 .593.266.592.593v1.482a.594.594 0 0 1-.593.592H9.777c-.982 0-1.778.796-1.778 1.778v5.63c0 .327.266.592.593.592h5.63c.982 0 1.778-.796 1.778-1.778v-.889a.594.594 0 0 1 .593-.593h1.481c.328 0 .593.266.593.593v.889c0 2.29-1.856 4.148-4.148 4.148H8.593c-2.29 0-4.148-1.856-4.148-4.148V9.778c0-2.29 1.856-4.148 4.148-4.148z"
    />
  </svg>
);

/**
 * Provider-agnostic login stage:
 * - Welcoming travel sticker accent (reused from MagneticStickerAddButton)
 * - Dual solid primary buttons for GitHub and Gitee with per-provider loading state
 * - Errors float via AuthSplitShell stageNotice so this stack stays at 0px shift
 * - No waitlist/invite disclaimer before sign-in so first-time visitors enter smoothly
 */
export const LoginView: React.FC<LoginViewProps> = ({
  submittingProvider = null,
  onGitHubLogin,
  onGiteeLogin,
}) => {
  const reduce = useReducedMotion();
  const busy = submittingProvider !== null;
  const ghLoading = submittingProvider === "github";
  const giteeLoading = submittingProvider === "gitee";

  return (
    <section aria-labelledby="sw_login_heading" className="flex flex-col">
      {/* Playful die-cut travel sticker duo */}
      <div className="mb-5 flex items-center" aria-hidden="true">
        <motion.span
          whileHover={reduce ? undefined : { rotate: -15, y: -3, scale: 1.06 }}
          transition={SPRING_PRESS}
          className="inline-flex -rotate-8 drop-shadow-[0_6px_12px_rgba(0,0,0,0.12)] dark:drop-shadow-[0_8px_16px_rgba(0,0,0,0.45)]"
        >
          <CategoryStickerGlyph category="attraction" size={42} className="block" />
        </motion.span>
        <motion.span
          whileHover={reduce ? undefined : { rotate: 14, y: -3, scale: 1.06 }}
          transition={SPRING_PRESS}
          className="-ml-2.5 inline-flex rotate-7 drop-shadow-[0_6px_12px_rgba(0,0,0,0.12)] dark:drop-shadow-[0_8px_16px_rgba(0,0,0,0.45)]"
        >
          <CategoryStickerGlyph category="food" size={42} className="block" />
        </motion.span>
      </div>

      <h1
        id="sw_login_heading"
        className="text-[28px] font-semibold tracking-[-0.024em] leading-[1.2] text-foreground text-balance"
      >
        登录账号
      </h1>
      <p className="mt-2.5 text-[14px] leading-relaxed text-muted-foreground text-pretty">
        从这里，继续你的下一程。
      </p>

      {/* Dual solid primary sign-in provider stack */}
      <div className="mt-8 flex flex-col gap-3">
        <Button
          variant="primary"
          size="lg"
          disabled={busy && !ghLoading}
          data-loading={ghLoading ? "true" : undefined}
          aria-busy={ghLoading ? "true" : undefined}
          onClick={() => {
            if (!busy) onGitHubLogin();
          }}
          className="w-full h-11 text-[14px] font-medium gap-2.5 focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[loading=true]:pointer-events-none data-[loading=true]:cursor-wait data-[loading=true]:opacity-90"
        >
          {ghLoading ? (
            <>
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              <span>正在前往 GitHub 登录…</span>
            </>
          ) : (
            <>
              <GitHubMark />
              <span>使用 GitHub 登录</span>
            </>
          )}
        </Button>

        <Button
          variant="primary"
          size="lg"
          disabled={busy && !giteeLoading}
          data-loading={giteeLoading ? "true" : undefined}
          aria-busy={giteeLoading ? "true" : undefined}
          onClick={() => {
            if (!busy) onGiteeLogin();
          }}
          className="w-full h-11 text-[14px] font-medium gap-2.5 focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[loading=true]:pointer-events-none data-[loading=true]:cursor-wait data-[loading=true]:opacity-90"
        >
          {giteeLoading ? (
            <>
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              <span>正在前往 Gitee 登录…</span>
            </>
          ) : (
            <>
              <GiteeMark />
              <span>使用 Gitee 登录</span>
            </>
          )}
        </Button>
      </div>
    </section>
  );
};
