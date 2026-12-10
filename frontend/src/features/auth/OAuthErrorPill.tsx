"use client";

import React from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { AlertCircle, Mail, ShieldAlert, WifiOff, X, XCircle } from "lucide-react";
import { EASE_OUT } from "@/lib/ease";
import type { OAuthErrorIconKind, OAuthErrorNotice } from "./showcaseData";

interface OAuthErrorPillProps {
  notice: OAuthErrorNotice | null;
  dismissible?: boolean;
  onDismiss?: () => void;
}

const NoticeIcon: React.FC<{ kind: OAuthErrorIconKind }> = ({ kind }) => {
  const props = {
    size: 14,
    strokeWidth: 2.1,
    "aria-hidden": true as const,
  };
  switch (kind) {
    case "mail":
      return <Mail {...props} />;
    case "cancel":
      return <XCircle {...props} />;
    case "shield":
      return <ShieldAlert {...props} />;
    case "wifi":
      return <WifiOff {...props} />;
    case "alert":
    default:
      return <AlertCircle {...props} />;
  }
};

/**
 * Floating obsidian dynamic-pill OAuth error notice.
 * Positioned by AuthSplitShell's stageNotice slot so showing/dismissing
 * causes 0px vertical layout shift on the login button stack.
 */
export const OAuthErrorPill: React.FC<OAuthErrorPillProps> = ({
  notice,
  dismissible,
  onDismiss,
}) => {
  const canDismiss = (dismissible ?? Boolean(onDismiss)) && Boolean(onDismiss);
  const reduce = useReducedMotion();
  const isMobileDock =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 1023px)").matches;
  const enterY = isMobileDock ? 10 : -10;
  const exitY = isMobileDock ? 6 : -6;

  return (
    <AnimatePresence initial={false}>
      {notice ? (
        <motion.div
          key={`${notice.icon}:${notice.title}:${notice.description}`}
          role="alert"
          initial={reduce ? { opacity: 0 } : { opacity: 0, y: enterY, scale: 0.96 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, y: exitY, scale: 0.97 }}
          transition={{ duration: 0.24, ease: EASE_OUT }}
          className={
            canDismiss
              ? "sw-pill-notice"
              : "sw-pill-notice sw-pill-notice--persistent"
          }
        >
          <span className="sw-pill-notice-badge" aria-hidden="true">
            <NoticeIcon kind={notice.icon} />
          </span>
          <div className="sw-pill-notice-copy">
            <span className="sw-pill-notice-title">{notice.title}</span>
            <span className="sw-pill-notice-dot" aria-hidden="true">
              ·
            </span>
            <span className="sw-pill-notice-desc">{notice.description}</span>
          </div>
          {canDismiss ? (
            <>
              <span className="sw-pill-notice-sep" aria-hidden="true" />
              <button
                type="button"
                onClick={onDismiss}
                className="sw-pill-notice-close"
                aria-label="关闭提示"
              >
                <X size={13} strokeWidth={2.1} aria-hidden="true" />
              </button>
            </>
          ) : null}
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
};
