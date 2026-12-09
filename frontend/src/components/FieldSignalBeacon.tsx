"use client";

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarOff,
  Clock,
  Info,
  MapPin,
} from 'lucide-react';
import { BePopover } from '@/components/ui/BePopover';

export type FieldSignalTone = 'critical' | 'warn' | 'info';
export type FieldSignalIconKind = 'closed' | 'warn' | 'clock' | 'info' | 'pin';

export interface FieldSignalAction {
  label: string;
  onClick: () => void;
}

export interface FieldSignalItem {
  icon?: FieldSignalIconKind;
  message: string;
}

interface Props {
  tone?: FieldSignalTone;
  message: string;
  icon?: FieldSignalIconKind;
  /** Optional list when a single beacon consolidates multiple anomalies cleanly */
  items?: FieldSignalItem[];
  action?: FieldSignalAction | null;
  size?: 'sm' | 'md';
  placement?: 'top-start' | 'top-end' | 'bottom-start' | 'bottom-end';
}

/**
 * Eye-catching compact inline alert beacon that keeps full explanatory copy
 * tucked cleanly inside a hover/click popover, eliminating full-width banner clutter.
 */
export const FieldSignalBeacon: React.FC<Props> = ({
  tone = 'critical',
  message,
  icon,
  items,
  action = null,
  size = 'md',
  placement = 'top-start',
}) => {
  const [open, setOpen] = useState(false);
  const closeTimerRef = useRef<number | null>(null);

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, 170);
  };

  useEffect(() => () => cancelClose(), []);

  const resolvedItems: FieldSignalItem[] =
    items && items.length > 0 ? items : [{ icon, message }];
  const primaryIcon: FieldSignalIconKind =
    icon ??
    resolvedItems[0]?.icon ??
    (tone === 'critical' ? 'closed' : tone === 'warn' ? 'warn' : 'info');
  const combinedAriaLabel = resolvedItems.map((it) => it.message).join('；');

  const iconSizeCls = size === 'sm' ? 'size-3' : 'size-3.5';
  const renderGlyph = (kind: FieldSignalIconKind, cls: string) => {
    switch (kind) {
      case 'closed':
        return <CalendarOff className={cls} strokeWidth={2.2} aria-hidden="true" />;
      case 'clock':
        return <Clock className={cls} strokeWidth={2.2} aria-hidden="true" />;
      case 'pin':
        return <MapPin className={cls} strokeWidth={2.2} aria-hidden="true" />;
      case 'warn':
        return <AlertTriangle className={cls} strokeWidth={2.2} aria-hidden="true" />;
      case 'info':
      default:
        return <Info className={cls} strokeWidth={2.2} aria-hidden="true" />;
    }
  };

  return (
    <span
      className="sw-signal-beacon-wrap"
      onClick={(e) => e.stopPropagation()}
      onMouseEnter={() => {
        cancelClose();
        setOpen(true);
      }}
      onMouseLeave={scheduleClose}
    >
      <BePopover
        isOpen={open}
        onClose={() => {
          cancelClose();
          setOpen(false);
        }}
        placement={placement}
        zIndex={760}
        role="region"
        label={combinedAriaLabel}
        trigger={(tp) => (
          <button
            {...tp}
            type="button"
            className="sw-signal-beacon"
            data-tone={tone}
            data-size={size}
            data-open={open ? 'true' : undefined}
            aria-label={combinedAriaLabel}
            aria-expanded={open}
            onFocus={() => {
              cancelClose();
              setOpen(true);
            }}
            onBlur={scheduleClose}
            onClick={(e) => {
              e.stopPropagation();
              cancelClose();
              setOpen((p) => !p);
            }}
          >
            {renderGlyph(primaryIcon, iconSizeCls)}
          </button>
        )}
        content={() => (
          <div
            className="sw-signal-card"
            data-tone={tone}
            role={tone === 'info' ? 'status' : 'alert'}
            onMouseEnter={cancelClose}
            onMouseLeave={scheduleClose}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sw-signal-card-list">
              {resolvedItems.map((it, idx) => (
                <div key={`${it.message}_${idx}`} className="sw-signal-card-row">
                  <span className="sw-signal-card-icon" data-tone={tone} aria-hidden="true">
                    {renderGlyph(it.icon ?? primaryIcon, 'size-3.5')}
                  </span>
                  <span className="sw-signal-card-msg">{it.message}</span>
                </div>
              ))}
            </div>
            {action && (
              <div className="sw-signal-card-foot">
                <button
                  type="button"
                  className="sw-signal-card-action"
                  data-tone={tone}
                  onClick={() => {
                    cancelClose();
                    setOpen(false);
                    action.onClick();
                  }}
                >
                  <span>{action.label}</span>
                  <ArrowRight className="size-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}
      />
    </span>
  );
};
