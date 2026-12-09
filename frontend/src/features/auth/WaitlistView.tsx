"use client";

import React, { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, KeyRound, LoaderCircle, LogOut } from "lucide-react";
import { CategoryStickerGlyph } from "@/components/MagneticStickerAddButton";
import { Button } from "@/components/motion/button/base";
import { Input } from "@/components/motion/input";
import { SPRING_PRESS } from "@/lib/ease";
import { TravelerAvatar } from "./TravelerAvatar";

export interface WaitlistUser {
  displayName: string;
  email: string;
  avatarUrl?: string | null;
}

interface WaitlistViewProps {
  user: WaitlistUser;
  signingOut?: boolean;
  onRedeem: (
    normalizedCode: string,
  ) => Promise<{ ok: true } | { ok: false; message: string }>;
  onSignOut: () => void;
}

/**
 * Minimalist Waitlist Gate:
 * - Zero dot-badges, zero "内测" jargon, zero queue position number, zero provider-specific copy
 * - Warm departure-pass sticker accent + clear email notification expectation
 * - Clean account strip with inline sign-out / account switch
 * - Direct invite-code unlock input
 */
export const WaitlistView: React.FC<WaitlistViewProps> = ({
  user,
  signingOut = false,
  onRedeem,
  onSignOut,
}) => {
  const reduce = useReducedMotion();
  const [code, setCode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [verified, setVerified] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const busy = submitting || verified || signingOut;

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;

    const normalized = code.trim().toUpperCase();
    if (!normalized) {
      setError("请输入邀请码");
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      const result = await onRedeem(normalized);
      if (result.ok) {
        setVerified(true);
      } else {
        setError(result.message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section aria-labelledby="sw_waitlist_heading" className="flex flex-col">
      {/* Boarding-pass die-cut sticker symbolizing queued departure */}
      <div className="mb-4 flex items-center" aria-hidden="true">
        <motion.span
          whileHover={reduce ? undefined : { rotate: -2, y: -3, scale: 1.06 }}
          transition={SPRING_PRESS}
          className="inline-flex -rotate-7 drop-shadow-[0_8px_14px_rgba(0,0,0,0.14)] dark:drop-shadow-[0_10px_18px_rgba(0,0,0,0.5)]"
        >
          <CategoryStickerGlyph
            category="transport"
            size={48}
            className="block"
          />
        </motion.span>
      </div>

      <h1
        id="sw_waitlist_heading"
        className="text-[26px] font-semibold tracking-[-0.022em] leading-[1.22] text-foreground text-balance"
      >
        你已在排队名单中
      </h1>
      <p className="mt-2.5 text-[14px] leading-relaxed text-muted-foreground text-pretty">
        名额开放后，我们会第一时间通过邮箱通知你。
      </p>

      {/* Current signed-in account strip with direct account switch */}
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
          onClick={onSignOut}
          className="shrink-0 gap-1 text-muted-foreground hover:text-foreground"
        >
          <LogOut className="size-3.5" aria-hidden="true" />
          <span>退出登录</span>
        </Button>
      </div>

      {/* Natural divider introducing invite-code fast-track */}
      <div className="mt-7 mb-4 flex items-center gap-3">
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
        <span className="text-xs font-medium text-muted-foreground">
          已有邀请码？
        </span>
        <span className="h-px flex-1 bg-border" aria-hidden="true" />
      </div>

      {/* Invite code redemption form */}
      <form
        onSubmit={(e) => void handleSubmit(e)}
        noValidate
        className="space-y-3"
      >
        <Input
          aria-label="邀请码"
          name="invite_code"
          placeholder="输入邀请码，例如 SPOT-XXXX-XXXX"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={32}
          disabled={busy}
          value={code}
          onChange={(next) => {
            setCode(next.toUpperCase());
            if (error) setError(null);
          }}
          error={error ?? undefined}
          reserveErrorLine
          success={verified}
          leftIcon={<KeyRound aria-hidden="true" />}
          classNames={{
            field: "bg-background border-border-strong",
            input:
              "font-mono text-[14px] tracking-[0.07em] uppercase placeholder:font-sans placeholder:normal-case placeholder:tracking-normal placeholder:text-[13.5px]",
          }}
        />

        <Button
          type="submit"
          variant="primary"
          size="lg"
          disabled={busy}
          className="w-full h-11 text-[14px] font-medium gap-2"
        >
          {submitting ? (
            <>
              <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
              <span>验证中…</span>
            </>
          ) : verified ? (
            <span>验证通过，正在进入…</span>
          ) : (
            <>
              <span>立即解锁进入</span>
              <ArrowRight className="size-4" aria-hidden="true" />
            </>
          )}
        </Button>
      </form>
    </section>
  );
};
