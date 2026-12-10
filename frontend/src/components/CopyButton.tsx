"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Check, Copy } from "lucide-react";
import { EASE_OUT, SPRING_PRESS } from "@/lib/ease";
import { cn } from "@/lib/utils";

export interface CopyButtonProps
  extends Omit<
    React.ComponentPropsWithoutRef<"button">,
    | "children"
    | "title"
    | "onDrag"
    | "onDragStart"
    | "onDragEnd"
    | "onAnimationStart"
  > {
  /** Exact text to write to the clipboard */
  text: string;
  /** Optional static text shown beside the icon (e.g. coordinates). Omit for icon-only button. */
  label?: string;
  /** Accessible idle label (default: "复制") */
  idleAriaLabel?: string;
  /** Accessible copied label (default: "已复制") */
  copiedAriaLabel?: string;
  /** Native title attribute override; pass `null` to omit native title (e.g. when wrapped in a custom Tooltip). */
  title?: string | null;
  /** Visual variant: "chip" (elevated tactile pill, default) or "inline" (compact bare trigger) */
  variant?: "chip" | "inline";
  /** Sizing preset (default: "xs") */
  size?: "xs" | "sm";
  /** Duration in ms to show the copied state before smoothly returning to idle (default: 1800) */
  durationMs?: number;
  /** Optional callback fired once copy succeeds */
  onCopied?: () => void;
  className?: string;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy selection fallback
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    ta.style.pointerEvents = "none";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const CopyButton = React.forwardRef<HTMLButtonElement, CopyButtonProps>(
  function CopyButton(
    {
      text,
      label,
      idleAriaLabel = "复制",
      copiedAriaLabel = "已复制",
      title,
      variant = "chip",
      size = "xs",
      durationMs = 1800,
      onCopied,
      onClick,
      className,
      type = "button",
      ...rest
    },
    ref,
  ) {
    const reduce = useReducedMotion();
    const [copied, setCopied] = useState(false);
    const timerRef = useRef<number | null>(null);
    const iconOnly = !label;

    useEffect(() => {
      return () => {
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
      };
    }, []);

    const handleClick = useCallback(
      async (event: React.MouseEvent<HTMLButtonElement>) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        const ok = await copyTextToClipboard(text);
        if (!ok) return;
        setCopied(true);
        onCopied?.();
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          setCopied(false);
        }, durationMs);
      },
      [durationMs, onClick, onCopied, text],
    );

    const sizeClass =
      variant === "inline"
        ? "gap-1.5 text-[12px]"
        : iconOnly
          ? size === "sm"
            ? "size-8 rounded-full"
            : "size-7 rounded-full"
          : size === "sm"
            ? "h-8 px-3 gap-1.5 text-[12.5px] rounded-full"
            : "h-7 px-2.5 gap-1.5 text-[12px] rounded-full";

    const surfaceClass =
      variant === "inline"
        ? copied
          ? "text-emerald-700 dark:text-emerald-300"
          : "text-muted-foreground hover:text-foreground"
        : copied
          ? "border border-emerald-600/25 bg-emerald-500/[0.11] text-emerald-700 shadow-none dark:border-emerald-400/32 dark:bg-emerald-400/[0.15] dark:text-emerald-300"
          : "border border-border-strong/80 bg-background/90 text-foreground/75 shadow-[0_1px_2px_rgba(0,0,0,0.04)] hover:border-foreground/22 hover:bg-background hover:text-foreground dark:border-white/[0.15] dark:bg-white/[0.08] dark:text-zinc-200 dark:shadow-none dark:hover:border-white/[0.28] dark:hover:bg-white/[0.15] dark:hover:text-white";

    const iconSizeClass = iconOnly
      ? size === "sm"
        ? "size-4"
        : "size-3.5"
      : size === "sm"
        ? "size-3.5"
        : "size-3";

    const currentAriaLabel = copied ? copiedAriaLabel : idleAriaLabel;
    const resolvedTitle =
      title === null
        ? undefined
        : title !== undefined
          ? title
          : currentAriaLabel;

    return (
      <motion.button
        {...rest}
        ref={ref}
        type={type}
        whileTap={reduce ? undefined : { scale: 0.94 }}
        transition={SPRING_PRESS}
        onClick={(event) => void handleClick(event)}
        data-copied={copied ? "true" : "false"}
        aria-label={rest["aria-label"] ?? currentAriaLabel}
        title={resolvedTitle}
        className={cn(
          "inline-flex shrink-0 cursor-pointer items-center justify-center whitespace-nowrap font-medium select-none",
          "transition-colors duration-150 ease-out",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/25 focus-visible:ring-offset-1 focus-visible:ring-offset-background",
          sizeClass,
          surfaceClass,
          className,
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "relative inline-flex shrink-0 items-center justify-center",
            iconSizeClass,
          )}
        >
          <AnimatePresence mode="popLayout" initial={false}>
            {copied ? (
              <motion.span
                key="check"
                initial={
                  reduce
                    ? false
                    : { opacity: 0, scale: 0.55, filter: "blur(2px)" }
                }
                animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
                exit={
                  reduce
                    ? undefined
                    : { opacity: 0, scale: 0.55, filter: "blur(2px)" }
                }
                transition={{ duration: 0.16, ease: EASE_OUT }}
                className="inline-flex items-center justify-center"
              >
                <Check className={iconSizeClass} strokeWidth={2.25} />
              </motion.span>
            ) : (
              <motion.span
                key="copy"
                initial={
                  reduce
                    ? false
                    : { opacity: 0, scale: 0.55, filter: "blur(2px)" }
                }
                animate={{ opacity: 1, scale: 1, filter: "blur(0px)" }}
                exit={
                  reduce
                    ? undefined
                    : { opacity: 0, scale: 0.55, filter: "blur(2px)" }
                }
                transition={{ duration: 0.16, ease: EASE_OUT }}
                className="inline-flex items-center justify-center"
              >
                <Copy className={iconSizeClass} strokeWidth={1.75} />
              </motion.span>
            )}
          </AnimatePresence>
        </span>
        {label ? <span>{label}</span> : null}
      </motion.button>
    );
  },
);
CopyButton.displayName = "CopyButton";
