"use client";

import React from "react";
import { useReducedMotion } from "motion/react";
import { CloudOff, RefreshCw, WifiOff } from "lucide-react";
import { Button } from "@/components/motion/button/base";
import {
  BOOTSTRAP_ERROR_STATES,
  type BootstrapErrorKind,
} from "./showcaseData";

interface AuthErrorViewProps {
  kind?: BootstrapErrorKind;
  subtitle?: string;
  retrying?: boolean;
  onRetry: () => void;
}

/**
 * Right-stage service / connection recovery view aligned with LoginView:
 * - Diagnostic status floats in AuthSplitShell.stageNotice via OAuthErrorPill
 * - Clean architectural signal emblem + crisp heading + solid primary retry CTA
 */
export const AuthErrorView: React.FC<AuthErrorViewProps> = ({
  kind = "network",
  subtitle = BOOTSTRAP_ERROR_STATES[kind].subtitle,
  retrying = false,
  onRetry,
}) => {
  const reduce = useReducedMotion();
  const StatusIcon = kind === "network" ? WifiOff : CloudOff;

  return (
    <section aria-labelledby="sw_auth_error_heading" className="flex flex-col">
      <div className="mb-5 flex items-center" aria-hidden="true">
        <div className="relative inline-flex size-11 items-center justify-center rounded-[14px] border border-border bg-card shadow-[0_6px_16px_-6px_rgba(0,0,0,0.12)] dark:shadow-[0_10px_22px_-8px_rgba(0,0,0,0.55)]">
          {retrying && !reduce ? (
            <span className="sw-error-emblem-ping pointer-events-none absolute -inset-1 rounded-[17px] border border-[#E85D3F]/45" />
          ) : null}
          <StatusIcon
            className="size-[19px] text-[#E85D3F] dark:text-[#FF7B6D]"
            strokeWidth={1.9}
          />
        </div>
      </div>

      <h1
        id="sw_auth_error_heading"
        className="text-[28px] font-semibold tracking-[-0.024em] leading-[1.2] text-foreground text-balance"
      >
        暂时无法连接服务
      </h1>
      <p className="mt-2.5 text-[14px] leading-relaxed text-muted-foreground text-pretty">
        {subtitle}
      </p>

      <div className="mt-8">
        <Button
          variant="primary"
          size="lg"
          disabled={retrying}
          onClick={onRetry}
          className="w-full h-11 text-[14px] font-medium gap-2 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <RefreshCw
            className={`size-4 ${retrying ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>{retrying ? "重新加载中…" : "重新加载"}</span>
        </Button>
      </div>
    </section>
  );
};
