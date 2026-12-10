"use client";

import React, { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Check, LoaderCircle, LogOut } from "lucide-react";
import { Button } from "@/components/motion/button/base";
import { TravelerAvatar } from "@/features/auth/TravelerAvatar";

export interface CliAuthorizeUser {
  displayName: string;
  email: string;
  avatarUrl?: string | null;
}

interface CliAuthorizeViewProps {
  user: CliAuthorizeUser;
  userCode: string;
  deviceName: string;
  callbackHost: string;
  expiresInSeconds: number;
  approving?: boolean;
  denying?: boolean;
  switchingAccount?: boolean;
  onApprove: () => void;
  onDeny: () => void;
  onSwitchAccount: () => void;
  onExpired: () => void;
}

function formatCountdown(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec));
  const mm = String(Math.floor(sec / 60)).padStart(2, "0");
  const ss = String(sec % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

export const CliAuthorizeView: React.FC<CliAuthorizeViewProps> = ({
  user,
  userCode,
  deviceName,
  callbackHost,
  expiresInSeconds,
  approving = false,
  denying = false,
  switchingAccount = false,
  onApprove,
  onDeny,
  onSwitchAccount,
  onExpired,
}) => {
  const reduce = useReducedMotion();
  const [remainingSec, setRemainingSec] = useState<number>(() =>
    Math.max(0, Math.floor(expiresInSeconds)),
  );
  const [helpOpen, setHelpOpen] = useState(false);
  const [helpPinned, setHelpPinned] = useState(false);
  const helpWrapRef = useRef<HTMLDivElement | null>(null);
  const helpBtnRef = useRef<HTMLButtonElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const expiredNotifiedRef = useRef(false);
  const onExpiredRef = useRef(onExpired);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  const clearHoverTimer = () => {
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
  };

  const handleHelpMouseEnter = () => {
    clearHoverTimer();
    if (helpOpen) return;
    hoverTimerRef.current = window.setTimeout(() => {
      setHelpOpen(true);
    }, 80);
  };

  const handleHelpMouseLeave = () => {
    clearHoverTimer();
    if (helpPinned) return;
    hoverTimerRef.current = window.setTimeout(() => {
      setHelpOpen(false);
    }, 140);
  };

  const handleHelpClick = () => {
    clearHoverTimer();
    if (helpOpen && helpPinned) {
      setHelpPinned(false);
      setHelpOpen(false);
    } else {
      setHelpPinned(true);
      setHelpOpen(true);
    }
  };

  useEffect(() => {
    onExpiredRef.current = onExpired;
  }, [onExpired]);

  useEffect(() => {
    const initial = Math.max(0, Math.floor(expiresInSeconds));
    setRemainingSec(initial);
    expiredNotifiedRef.current = false;
  }, [expiresInSeconds]);

  const isPositive = remainingSec > 0;
  useEffect(() => {
    if (!isPositive) {
      if (!expiredNotifiedRef.current) {
        expiredNotifiedRef.current = true;
        onExpiredRef.current();
      }
      return;
    }
    const timer = window.setInterval(() => {
      setRemainingSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isPositive]);

  useEffect(() => {
    if (!helpOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (
        helpWrapRef.current &&
        e.target instanceof Node &&
        !helpWrapRef.current.contains(e.target)
      ) {
        setHelpPinned(false);
        setHelpOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setHelpPinned(false);
        setHelpOpen(false);
        helpBtnRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [helpOpen]);

  const busy = approving || denying || switchingAccount;
  const urgency: "normal" | "warn" | "critical" =
    remainingSec <= 60 ? "critical" : remainingSec <= 120 ? "warn" : "normal";

  const dotColorClass =
    urgency === "critical"
      ? "bg-[var(--danger)]"
      : urgency === "warn"
        ? "bg-[var(--warning)]"
        : "bg-[var(--success)]";

  return (
    <section
      aria-labelledby="sw_cli_auth_heading"
      className="flex flex-col"
    >
      <div className="mb-5 flex items-center" aria-hidden="true">
        <div className="relative inline-flex size-11 items-center justify-center rounded-[14px] border border-border bg-card shadow-[0_6px_16px_-6px_rgba(0,0,0,0.12)] dark:shadow-[0_10px_22px_-8px_rgba(0,0,0,0.55)] text-foreground">
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.95"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="4 17 10 11 4 5" />
            <line
              x1="12"
              y1="19"
              x2="20"
              y2="19"
              stroke="#E85D3F"
              strokeWidth="2.2"
            />
          </svg>
        </div>
      </div>

      <h1
        id="sw_cli_auth_heading"
        className="text-[28px] font-semibold tracking-[-0.024em] leading-[1.2] text-foreground text-balance"
      >
        授权 SpotWay CLI
      </h1>
      <p className="mt-2.5 text-[14px] leading-relaxed text-muted-foreground text-pretty">
        允许此设备访问你的行程数据。
      </p>

      {/* Signed-in Account Strip */}
      <div className="mt-5 flex items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-2.5">
        <TravelerAvatar
          displayName={user.displayName}
          avatarUrl={user.avatarUrl}
          size={36}
        />
        <div className="min-w-0 flex-1">
          <p className="text-[13.5px] font-medium leading-snug text-foreground truncate">
            {user.displayName}
          </p>
          <p className="text-xs leading-snug text-muted-foreground truncate">
            {user.email}
          </p>
        </div>
        <Button
          variant="ghost"
          size="xs"
          disabled={busy}
          onClick={onSwitchAccount}
          className="shrink-0 gap-1 text-muted-foreground hover:text-foreground"
        >
          <LogOut className="size-3.5" aria-hidden="true" />
          <span>切换账号</span>
        </Button>
      </div>

      {/* Strict 4-row Authorization Fact Card */}
      <div
        aria-label="本次授权信息"
        className="mt-3 rounded-2xl border border-border bg-card overflow-visible"
      >
        <div className="flex items-center justify-between gap-3.5 px-3.5 py-[11px] min-h-[42px]">
          <div
            ref={helpWrapRef}
            onMouseEnter={handleHelpMouseEnter}
            onMouseLeave={handleHelpMouseLeave}
            className="relative inline-flex items-center gap-[5px] shrink-0"
          >
            <span className="text-[12.5px] font-normal text-muted-foreground whitespace-nowrap">
              核对码
            </span>
            <button
              ref={helpBtnRef}
              type="button"
              aria-label="什么是核对码"
              aria-expanded={helpOpen}
              aria-controls="sw_cli_code_help_popover"
              onClick={handleHelpClick}
              className="inline-flex size-[17px] items-center justify-center rounded-full border border-border-strong bg-transparent p-0 font-sans text-[10.5px] font-semibold leading-none text-muted-foreground cursor-pointer transition-colors hover:text-foreground hover:border-foreground hover:bg-foreground/[0.05] aria-expanded:text-foreground aria-expanded:border-foreground aria-expanded:bg-foreground/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/25 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
            >
              ?
            </button>
            {helpOpen ? (
              <motion.div
                id="sw_cli_code_help_popover"
                role="dialog"
                aria-label="核对码说明"
                initial={reduce ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                className="absolute left-0 bottom-[calc(100%+8px)] z-45 w-[248px] rounded-xl border border-border-strong bg-background px-3 py-2.5 shadow-[0_14px_36px_-10px_rgba(0,0,0,0.18),0_2px_6px_rgba(0,0,0,0.06)] dark:border-white/14 dark:bg-[#1B1E27] dark:shadow-[0_18px_44px_-10px_rgba(0,0,0,0.72)]"
              >
                <p className="mb-1 text-[12.5px] font-semibold leading-[1.3] text-foreground">
                  核对码
                </p>
                <p className="text-[12px] font-normal leading-[1.5] text-muted-foreground">
                  由本次登录一次性生成，请确认与终端显示的核对码一致后再授权。
                </p>
              </motion.div>
            ) : null}
          </div>
          <span className="inline-flex items-center rounded-[7px] border border-border-strong bg-background px-[9px] py-[2px] font-mono text-[13.5px] font-semibold leading-[1.2] tracking-[0.08em] text-foreground tabular-nums">
            {userCode}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3.5 border-t border-border px-3.5 py-[11px] min-h-[42px]">
          <span className="text-[12.5px] font-normal text-muted-foreground whitespace-nowrap">
            请求设备
          </span>
          <span className="min-w-0 truncate text-right font-mono text-[12.5px] font-medium tracking-[-0.01em] text-foreground">
            {deviceName}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3.5 border-t border-border px-3.5 py-[11px] min-h-[42px]">
          <span className="text-[12.5px] font-normal text-muted-foreground whitespace-nowrap">
            本机回调
          </span>
          <span className="min-w-0 truncate text-right font-mono text-[12.5px] font-normal tracking-[-0.01em] text-muted-foreground tabular-nums">
            {callbackHost}
          </span>
        </div>

        <div className="flex items-center justify-between gap-3.5 border-t border-border px-3.5 py-[11px] min-h-[42px]">
          <span className="text-[12.5px] font-normal text-muted-foreground whitespace-nowrap">
            剩余有效
          </span>
          <span
            data-urgency={urgency}
            className={`inline-flex items-center gap-1.5 font-mono text-[12.5px] font-medium tabular-nums ${
              urgency === "critical" ? "text-[var(--danger)]" : "text-foreground"
            }`}
          >
            <span
              className={`size-1.5 shrink-0 rounded-full ${dotColorClass}`}
              aria-hidden="true"
            />
            <span>{formatCountdown(remainingSec)}</span>
          </span>
        </div>
      </div>

      {/* Primary & Secondary Actions */}
      <div className="mt-6 flex flex-col gap-2.5">
        <Button
          variant="primary"
          size="lg"
          disabled={busy && !approving}
          data-loading={approving ? "true" : undefined}
          aria-busy={approving ? "true" : undefined}
          onClick={() => {
            if (!busy) onApprove();
          }}
          className="w-full h-11 text-[14px] font-medium gap-2.5 focus-visible:ring-offset-2 focus-visible:ring-offset-background data-[loading=true]:pointer-events-none data-[loading=true]:cursor-wait data-[loading=true]:opacity-90"
        >
          {approving ? (
            <>
              <LoaderCircle
                className="size-4 animate-spin"
                aria-hidden="true"
              />
              <span>正在授权终端…</span>
            </>
          ) : (
            <>
              <Check className="size-4" strokeWidth={2.1} aria-hidden="true" />
              <span>确认授权</span>
            </>
          )}
        </Button>

        <Button
          variant="outline"
          size="lg"
          disabled={busy}
          onClick={() => {
            if (!busy) onDeny();
          }}
          className="w-full h-11 text-[14px] font-medium focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          <span>取消</span>
        </Button>
      </div>
    </section>
  );
};
