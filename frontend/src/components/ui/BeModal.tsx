"use client";

import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { X } from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { EASE_OUT } from '@/lib/ease';
import { useFocusTrap } from '@/lib/hooks/use-focus-trap';
import { PresenceGate } from '@/lib/presence-gate';
import { useScrollLock } from '@/lib/scroll-lock';
import { cn } from '@/lib/utils';

export type BeModalWidth = 'small' | 'medium' | 'large' | number;

interface BeModalProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  titleTone?: 'default' | 'danger';
  variant?: 'default' | 'alert';
  surface?: 'light' | 'dark';
  role?: 'dialog' | 'alertdialog';
  ariaDescribedBy?: string;
  width?: BeModalWidth;
  zIndex?: number;
  closeOnEscape?: boolean;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  bodyClassName?: string;
  footer?: React.ReactNode;
  children: React.ReactNode;
}

function resolveMaxWidth(width: BeModalWidth): number {
  if (typeof width === 'number') return width;
  if (width === 'small') return 368;
  if (width === 'large') return 820;
  return 540;
}

const ModalSurface: React.FC<{
  onClose: () => void;
  title: React.ReactNode;
  titleTone: 'default' | 'danger';
  variant: 'default' | 'alert';
  surface: 'light' | 'dark';
  role: 'dialog' | 'alertdialog';
  ariaDescribedBy?: string;
  maxWidth: number;
  zIndex: number;
  closeOnEscape: boolean;
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  bodyClassName?: string;
  footer?: React.ReactNode;
  isPresent: boolean;
  gate: { inert: boolean; style: { pointerEvents: 'auto' | 'none' } };
  children: React.ReactNode;
}> = ({
  onClose,
  title,
  titleTone,
  variant,
  surface,
  role,
  ariaDescribedBy,
  maxWidth,
  zIndex,
  closeOnEscape,
  initialFocusRef,
  bodyClassName,
  footer,
  isPresent,
  gate,
  children,
}) => {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const reduce = useReducedMotion();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useScrollLock(isPresent);
  useFocusTrap(isPresent, panelRef, {
    onEscape: closeOnEscape ? () => onCloseRef.current() : undefined,
  });

  useEffect(() => {
    if (!isPresent) return;
    if (initialFocusRef?.current) {
      initialFocusRef.current.focus({ preventScroll: true });
    }
  }, [isPresent, initialFocusRef]);

  const isDark = surface === 'dark';
  const isAlert = variant === 'alert';

  return createPortal(
    <>
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.16, ease: EASE_OUT }}
        style={{ zIndex, pointerEvents: gate.style.pointerEvents }}
        className={cn(
          'fixed inset-0',
          isDark
            ? 'bg-black/65 backdrop-blur-[6px]'
            : isAlert
              ? 'bg-black/30 backdrop-blur-[4px]'
              : 'bg-foreground/25 backdrop-blur-[3px]',
        )}
        onClick={() => onCloseRef.current()}
      />

      <div
        inert={!isPresent}
        style={{ zIndex: zIndex + 1 }}
        className="pointer-events-none fixed inset-0 flex items-center justify-center overflow-y-auto p-4 sm:p-6"
      >
        <motion.div
          ref={panelRef}
          role={role}
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={ariaDescribedBy}
          tabIndex={-1}
          initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.955, y: 6 }}
          animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 4 }}
          transition={{ duration: 0.18, ease: EASE_OUT }}
          style={{ maxWidth }}
          className={cn(
            'pointer-events-auto relative flex max-h-[calc(100dvh-32px)] w-full flex-col overflow-hidden bg-background text-foreground outline-none',
            isAlert
              ? 'rounded-[18px] p-5 ring-1 ring-black/[0.08] shadow-[0_24px_60px_-14px_rgb(0_0_0/0.24),0_4px_14px_-4px_rgb(0_0_0/0.08)]'
              : 'rounded-2xl border border-border-strong shadow-[0_24px_64px_-16px_rgb(0_0_0/0.22)]',
            isDark && 'dark',
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {isAlert ? (
            <>
              <h2
                id={titleId}
                className="m-0 min-w-0 break-words text-[16px] font-semibold leading-[1.35] tracking-[-0.02em] text-foreground"
              >
                {title}
              </h2>
              <div className={cn('mt-1.5 min-h-0 flex-1 overflow-y-auto', bodyClassName)}>
                {children}
              </div>
              {footer && (
                <div className="mt-5 shrink-0">
                  {footer}
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-border px-5 py-4">
                <h2
                  id={titleId}
                  className={cn(
                    'm-0 min-w-0 flex-1 break-words text-[16px] font-semibold leading-snug tracking-[-0.012em]',
                    titleTone === 'danger' ? 'text-destructive' : 'text-foreground',
                  )}
                >
                  {title}
                </h2>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="关闭"
                  onClick={() => onCloseRef.current()}
                  className={cn(
                    '-mr-1.5 h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground focus-visible:ring-offset-background',
                    isDark && 'hover:bg-white/10 focus-visible:ring-white/45',
                  )}
                >
                  <X className="size-4" />
                </Button>
              </div>

              <div className={cn('min-h-0 flex-1 overflow-y-auto px-5 py-4', bodyClassName)}>
                {children}
              </div>

              {footer && (
                <div
                  className={cn(
                    'flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3.5',
                    isDark ? 'bg-white/[0.03]' : 'bg-card/50',
                  )}
                >
                  {footer}
                </div>
              )}
            </>
          )}
        </motion.div>
      </div>
    </>,
    document.body,
  );
};

export const BeModal: React.FC<BeModalProps> = ({
  open,
  onClose,
  title,
  titleTone = 'default',
  variant = 'default',
  surface = 'light',
  role = 'dialog',
  ariaDescribedBy,
  width = 'medium',
  zIndex = 400,
  closeOnEscape = true,
  initialFocusRef,
  bodyClassName,
  footer,
  children,
}) => {
  const maxWidth = resolveMaxWidth(width);

  return (
    <AnimatePresence>
      {open && (
        <PresenceGate>
          {({ isPresent, gate }) => (
            <ModalSurface
              onClose={onClose}
              title={title}
              titleTone={titleTone}
              variant={variant}
              surface={surface}
              role={role}
              ariaDescribedBy={ariaDescribedBy}
              maxWidth={maxWidth}
              zIndex={zIndex}
              closeOnEscape={closeOnEscape}
              initialFocusRef={initialFocusRef}
              bodyClassName={bodyClassName}
              footer={footer}
              isPresent={isPresent}
              gate={gate}
            >
              {children}
            </ModalSurface>
          )}
        </PresenceGate>
      )}
    </AnimatePresence>
  );
};
