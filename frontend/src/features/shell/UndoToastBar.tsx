"use client";

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { AlertCircle, AlertTriangle, Check, Info, Undo2, X } from 'lucide-react';
import { Tooltip } from '@/components/motion/tooltip';
import { EASE_OUT } from '@/lib/ease';

export interface ToastMessage {
  id: string;
  title: string;
  description?: string;
  tone?: 'success' | 'warning' | 'error' | 'normal';
  canUndo?: boolean;
  actionLabel?: string;
  onAction?: () => void;
}

interface Props {
  toasts: ToastMessage[];
  onDismiss: (id: string | number) => void;
  onUndo: (id: string) => void;
}

const AUTO_DISMISS_MS = 6000;

const ToastItem: React.FC<{
  toast: ToastMessage;
  showUndo: boolean;
  onDismiss: (id: string) => void;
  onUndo: (id: string) => void;
}> = ({ toast, showUndo, onDismiss, onUndo }) => {
  const isError = toast.tone === 'error';
  const [paused, setPaused] = useState(false);
  const reduce = useReducedMotion();
  const remainingRef = useRef<number>(AUTO_DISMISS_MS);
  const startedAtRef = useRef<number>(0);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;

  useEffect(() => {
    if (isError || paused) return undefined;
    startedAtRef.current = Date.now();
    const timer = window.setTimeout(() => {
      onDismissRef.current(toast.id);
    }, remainingRef.current);

    return () => {
      window.clearTimeout(timer);
      const elapsed = Date.now() - startedAtRef.current;
      remainingRef.current = Math.max(0, remainingRef.current - elapsed);
    };
  }, [toast.id, isError, paused]);

  const tone = toast.tone || 'success';

  return (
    <motion.div
      layout
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.96 }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
      transition={{ duration: 0.2, ease: EASE_OUT }}
      className="sw-toast-pill"
      data-tone={tone}
      data-paused={paused ? 'true' : undefined}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setPaused(false);
        }
      }}
    >
      <span className="sw-toast-glyph" data-tone={tone} aria-hidden="true">
        {tone === 'error' ? (
          <AlertCircle className="size-3.5" />
        ) : tone === 'warning' ? (
          <AlertTriangle className="size-3.5" />
        ) : tone === 'normal' ? (
          toast.title === '已撤销' ? (
            <Undo2 className="size-3.5" />
          ) : (
            <Info className="size-3.5" />
          )
        ) : (
          <Check className="size-3.5" strokeWidth={2.5} />
        )}
      </span>

      <div className="sw-toast-copy">
        <span className="sw-toast-title">{toast.title}</span>
        {toast.description && <span className="sw-toast-desc">{toast.description}</span>}
      </div>

      <div className="sw-toast-actions">
        {toast.actionLabel && toast.onAction && (
          <button
            type="button"
            className="sw-toast-action-link"
            onClick={() => {
              const fn = toast.onAction;
              onDismiss(toast.id);
              fn?.();
            }}
          >
            {toast.actionLabel}
          </button>
        )}

        {showUndo && (
          <Tooltip content="撤销" openOnTap={false}>
            <button
              type="button"
              className="sw-toast-undo-btn"
              aria-label="撤销"
              onClick={() => onUndo(toast.id)}
            >
              <Undo2 className="size-3.5" strokeWidth={2} aria-hidden="true" />
            </button>
          </Tooltip>
        )}

        <button
          type="button"
          className="sw-toast-close-btn"
          aria-label="关闭提示"
          onClick={() => onDismiss(toast.id)}
        >
          <X className="size-3" />
        </button>
      </div>

      {!isError && (
        <span
          className="sw-toast-progress"
          data-tone={tone}
          style={{ animationDuration: `${AUTO_DISMISS_MS}ms` }}
          aria-hidden="true"
        />
      )}
    </motion.div>
  );
};

export const UndoToastBar: React.FC<Props> = ({ toasts, onDismiss, onUndo }) => {
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div
      className="sw-toast-region"
      data-toast-region="true"
      role="region"
      style={{ zIndex: 750 }}
      aria-label="操作提示"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t, idx) => (
          <ToastItem
            key={t.id}
            toast={t}
            showUndo={idx === 0 && Boolean(t.canUndo)}
            onDismiss={onDismiss}
            onUndo={onUndo}
          />
        ))}
      </AnimatePresence>
    </div>,
    document.body,
  );
};
