"use client";

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { usePopoverPortalPosition } from '@/components/motion/popover-position';
import { place, type Align, type Placement, type Side } from '@/components/motion/dropdown-menu/placement';
import { EASE_OUT } from '@/lib/ease';
import { focusFirstIn } from '@/lib/focusable';
import { useDismiss } from '@/lib/hooks/use-dismiss';
import { PresenceGate } from '@/lib/presence-gate';
import { cn } from '@/lib/utils';

export type BePopoverPlacement =
  | 'bottom-start'
  | 'bottom-end'
  | 'bottom'
  | 'top-start'
  | 'top-end'
  | 'top';

export interface BePopoverTriggerProps {
  ref: React.RefCallback<HTMLElement>;
  'aria-expanded': boolean;
  'aria-haspopup'?: 'dialog';
}

interface BePopoverProps {
  isOpen: boolean;
  onClose: () => void;
  placement?: BePopoverPlacement;
  sideOffset?: number;
  zIndex?: number;
  role?: 'dialog' | 'region';
  label?: string;
  panelClassName?: string;
  trigger: (triggerProps: BePopoverTriggerProps) => React.ReactNode;
  content: () => React.ReactNode;
}

function parsePlacement(p: BePopoverPlacement): { side: Side; align: Align } {
  switch (p) {
    case 'bottom-start':
      return { side: 'bottom', align: 'start' };
    case 'bottom-end':
      return { side: 'bottom', align: 'end' };
    case 'bottom':
      return { side: 'bottom', align: 'center' };
    case 'top-start':
      return { side: 'top', align: 'start' };
    case 'top-end':
      return { side: 'top', align: 'end' };
    case 'top':
      return { side: 'top', align: 'center' };
  }
}

const PopoverPanelInner: React.FC<{
  anchorRef: React.MutableRefObject<HTMLElement | null>;
  side: Side;
  align: Align;
  sideOffset: number;
  zIndex: number;
  role: 'dialog' | 'region';
  label?: string;
  panelClassName?: string;
  isPresent: boolean;
  gate: { inert: boolean; style: { pointerEvents: 'auto' | 'none' } };
  onClose: () => void;
  children: React.ReactNode;
}> = ({
  anchorRef,
  side,
  align,
  sideOffset,
  zIndex,
  role,
  label,
  panelClassName,
  isPresent,
  gate,
  onClose,
  children,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const reduce = useReducedMotion();
  const focusedOnOpenRef = useRef(false);

  const dismiss = useCallback(
    (reason: string) => {
      if (reason === 'escape' && anchorRef.current?.isConnected) {
        window.requestAnimationFrame(() => {
          anchorRef.current?.focus({ preventScroll: true });
        });
      }
      onClose();
    },
    [onClose, anchorRef],
  );

  const ignore = useCallback(
    (target: Element) => Boolean(anchorRef.current?.contains(target)),
    [anchorRef],
  );

  useDismiss(isPresent, dismiss, panelRef, { ignore });

  const layout = usePopoverPortalPosition(anchorRef, panelRef, true);
  const [pos, setPos] = useState<Placement | null>(null);

  useLayoutEffect(() => {
    if (!layout || !isPresent) return;
    setPos(place(layout.trigger, layout.content, side, align, sideOffset));
  }, [layout, isPresent, side, align, sideOffset]);

  const placed = pos !== null;

  useEffect(() => {
    if (!isPresent || !placed || focusedOnOpenRef.current) return;
    const panel = panelRef.current;
    if (!panel) return;
    focusedOnOpenRef.current = true;
    if (!panel.contains(document.activeElement)) {
      focusFirstIn(panel);
    }
  }, [isPresent, placed]);

  useEffect(() => {
    return () => {
      const panel = panelRef.current;
      if (panel && panel.contains(document.activeElement) && anchorRef.current?.isConnected) {
        anchorRef.current.focus({ preventScroll: true });
      }
    };
  }, [anchorRef]);

  const usedSide = pos?.side ?? side;
  const travel = usedSide === 'top' ? 6 : -6;

  return createPortal(
    <motion.div
      {...gate}
      ref={panelRef}
      tabIndex={-1}
      role={role}
      aria-label={label}
      data-beui-popover=""
      initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: travel }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, scale: 1, y: 0 }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: travel * 0.5 }}
      transition={{ duration: 0.16, ease: EASE_OUT }}
      style={{
        ...gate.style,
        left: pos?.left ?? 0,
        top: pos?.top ?? 0,
        transformOrigin: pos?.origin,
        maxHeight: pos?.maxHeight,
        visibility: pos ? 'visible' : 'hidden',
        zIndex,
      }}
      className={cn(
        'fixed max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-2xl border border-border-strong bg-background text-foreground shadow-[0_12px_32px_-8px_rgb(0_0_0/0.16)] outline-none',
        panelClassName,
      )}
    >
      {children}
    </motion.div>,
    document.body,
  );
};

export const BePopover: React.FC<BePopoverProps> = ({
  isOpen,
  onClose,
  placement = 'bottom-start',
  sideOffset = 6,
  zIndex = 600,
  role = 'dialog',
  label,
  panelClassName,
  trigger,
  content,
}) => {
  const triggerRef = useRef<HTMLElement | null>(null);
  const { side, align } = parsePlacement(placement);

  const setTriggerNode = useCallback((node: HTMLElement | null) => {
    triggerRef.current = node;
  }, []);

  return (
    <>
      {trigger({
        ref: setTriggerNode,
        'aria-expanded': isOpen,
        'aria-haspopup': role === 'dialog' ? 'dialog' : undefined,
      })}
      <AnimatePresence>
        {isOpen && (
          <PresenceGate>
            {({ isPresent, gate }) => (
              <PopoverPanelInner
                anchorRef={triggerRef}
                side={side}
                align={align}
                sideOffset={sideOffset}
                zIndex={zIndex}
                role={role}
                label={label}
                panelClassName={panelClassName}
                isPresent={isPresent}
                gate={gate}
                onClose={onClose}
              >
                {content()}
              </PopoverPanelInner>
            )}
          </PresenceGate>
        )}
      </AnimatePresence>
    </>
  );
};
