"use client";

import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Clock, Globe } from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { Tooltip } from '@/components/motion/tooltip';
import { BePopover } from '@/components/ui/BePopover';
import { cn } from '@/lib/utils';
import type { TimezoneHint } from '@/lib/timezone';
import { normalizeTime, prefersReducedMotion } from '../domain/helpers';

interface Props {
  id?: string;
  value: string;
  placeholder?: string;
  ariaLabel: string;
  invalid?: boolean;
  timezoneHint?: TimezoneHint | null;
  triggerVariant?: 'button' | 'segment' | 'endpoint';
  /** Secondary caption rendered under the clock inside 'endpoint' trigger (e.g. City + GMT) */
  endpointSub?: React.ReactNode;
  /** Optional superscript badge next to clock inside 'endpoint' trigger (e.g. '+1') */
  endpointBadge?: React.ReactNode;
  endpointAlign?: 'start' | 'end';
  /** Optional portal z-index override (e.g. when nested inside another popover) */
  popoverZIndex?: number;
  /** Increment (> 0) to programmatically open this picker (e.g. chained after confirming start time) */
  externalOpenSeq?: number;
  /** Called right after the user confirms a valid non-empty time (via 确定 or Enter) */
  onConfirmComplete?: (confirmedValue: string) => void;
  onChange: (nextTime: string) => void;
}

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = ['00', '05', '10', '15', '20', '25', '30', '35', '40', '45', '50', '55'];
const MAJOR_MINUTES = new Set(['00', '15', '30', '45']);

function scrollOptionToCenter(
  container: HTMLDivElement | null,
  selector: string,
  smooth = false,
) {
  if (!container) return;
  const target = container.querySelector<HTMLElement>(selector);
  if (!target) return;
  const nextTop = Math.max(
    0,
    target.offsetTop - container.clientHeight / 2 + target.clientHeight / 2,
  );
  if (smooth && !prefersReducedMotion()) {
    container.scrollTo({ top: nextTop, behavior: 'smooth' });
  } else {
    container.scrollTop = nextTop;
  }
}

interface DialPanelProps {
  manualInputId: string;
  activeValue: string;
  curHour: string;
  curMin: string;
  typed: string;
  invalid: boolean;
  timezoneHint?: TimezoneHint | null;
  onTypedChange: (val: string) => void;
  onTypedBlur: () => void;
  onPickHour: (h: string) => void;
  onPickMinute: (m: string) => void;
  onClear: () => void;
  onConfirm: () => void;
}

const TimeDialPanel: React.FC<DialPanelProps> = ({
  manualInputId,
  activeValue,
  curHour,
  curMin,
  typed,
  invalid,
  timezoneHint,
  onTypedChange,
  onTypedBlur,
  onPickHour,
  onPickMinute,
  onClear,
  onConfirm,
}) => {
  const hoursColRef = useRef<HTMLDivElement | null>(null);
  const minsColRef = useRef<HTMLDivElement | null>(null);
  const didMountRef = useRef(false);

  useLayoutEffect(() => {
    const syncScroll = (smooth: boolean) => {
      if (activeValue) {
        scrollOptionToCenter(hoursColRef.current, `[data-hour="${curHour}"]`, smooth);
        scrollOptionToCenter(minsColRef.current, `[data-min="${curMin}"]`, smooth);
      } else {
        scrollOptionToCenter(hoursColRef.current, '[data-hour="10"]', false);
        if (minsColRef.current) minsColRef.current.scrollTop = 0;
      }
    };
    const isInitial = !didMountRef.current;
    didMountRef.current = true;
    syncScroll(!isInitial);
    if (isInitial) {
      const raf = window.requestAnimationFrame(() => syncScroll(false));
      return () => window.cancelAnimationFrame(raf);
    }
    return undefined;
  }, [activeValue, curHour, curMin]);

  const canClear = Boolean(activeValue || typed.trim());

  return (
    <div className="sw-tp-popover" onClick={(e) => e.stopPropagation()}>
      <div className="sw-tp-head">
        <div
          className="sw-tp-input-bar"
          data-invalid={invalid ? 'true' : undefined}
        >
          <span className="sw-tp-input-icon" aria-hidden="true">
            <Clock className="size-3.5" strokeWidth={1.6} />
          </span>
          <input
            id={manualInputId}
            type="text"
            inputMode="numeric"
            className="sw-tp-manual-input tabular-nums"
            value={typed}
            placeholder="输入如 09:30"
            aria-label="输入时间，例如 11:15"
            aria-invalid={invalid ? 'true' : undefined}
            onChange={(e) => onTypedChange(e.target.value)}
            onBlur={onTypedBlur}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                onConfirm();
              }
            }}
          />
        </div>
        {invalid && (
          <span className="sw-inline-error sw-tp-err-msg" role="alert">
            请输入 00:00 – 23:59 格式
          </span>
        )}
      </div>

      <div className="sw-tp-columns">
        <div className="sw-tp-col">
          <div className="sw-tp-col-head" aria-hidden="true">
            时
          </div>
          <div className="sw-tp-col-viewport">
            <div
              ref={hoursColRef}
              className="sw-tp-col-scroll"
              role="group"
              aria-label="选择小时"
            >
              {HOURS.map((h) => {
                const active = Boolean(activeValue) && curHour === h;
                return (
                  <button
                    key={h}
                    type="button"
                    data-hour={h}
                    aria-label={`${Number(h)} 点`}
                    aria-pressed={active}
                    className="sw-tp-opt tabular-nums"
                    onClick={() => onPickHour(h)}
                  >
                    {h}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="sw-tp-col">
          <div className="sw-tp-col-head" aria-hidden="true">
            分
          </div>
          <div className="sw-tp-col-viewport">
            <div
              ref={minsColRef}
              className="sw-tp-col-scroll"
              role="group"
              aria-label="选择分钟"
            >
              {MINUTES.map((m) => {
                const active = Boolean(activeValue) && curMin === m;
                const isMinor = !MAJOR_MINUTES.has(m);
                return (
                  <button
                    key={m}
                    type="button"
                    data-min={m}
                    data-minor={isMinor ? 'true' : undefined}
                    aria-label={`${Number(m)} 分`}
                    aria-pressed={active}
                    className="sw-tp-opt tabular-nums"
                    onClick={() => onPickMinute(m)}
                  >
                    {m}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {timezoneHint && (
        <div className="sw-tp-tz-strip">
          {timezoneHint.tooltip ? (
            <Tooltip content={timezoneHint.tooltip} openOnTap={false}>
              <span className="sw-tp-tz-chip tabular-nums" tabIndex={0}>
                <Globe className="size-3 shrink-0 opacity-60" strokeWidth={1.65} aria-hidden="true" />
                {timezoneHint.city && timezoneHint.gmt ? (
                  <>
                    <span className="sw-tz-city">{timezoneHint.city}</span>
                    <span className="sw-tz-gmt">{timezoneHint.gmt}</span>
                  </>
                ) : (
                  <span>{timezoneHint.label}</span>
                )}
              </span>
            </Tooltip>
          ) : (
            <span className="sw-tp-tz-chip tabular-nums">
              <Globe className="size-3 shrink-0 opacity-60" strokeWidth={1.65} aria-hidden="true" />
              {timezoneHint.city && timezoneHint.gmt ? (
                <>
                  <span className="sw-tz-city">{timezoneHint.city}</span>
                  <span className="sw-tz-gmt">{timezoneHint.gmt}</span>
                </>
              ) : (
                <span>{timezoneHint.label}</span>
              )}
            </span>
          )}
        </div>
      )}

      <div className="sw-tp-footer">
        {canClear ? (
          <button type="button" className="sw-tp-foot-clear" onClick={onClear}>
            清空
          </button>
        ) : (
          <span />
        )}
        <button type="button" className="sw-tp-foot-confirm" onClick={onConfirm}>
          确定
        </button>
      </div>
    </div>
  );
};

export const MinuteTimePickerPopup: React.FC<Props> = ({
  id,
  value,
  placeholder = '选择时刻',
  ariaLabel,
  invalid: invalidProp = false,
  timezoneHint = null,
  triggerVariant = 'button',
  endpointSub,
  endpointBadge,
  endpointAlign = 'start',
  popoverZIndex = 620,
  externalOpenSeq = 0,
  onConfirmComplete,
  onChange,
}) => {
  const autoId = useId().replace(/:/g, '');
  const manualInputId = `${id || `tp_${autoId}`}_manual`;
  const [isOpen, setIsOpen] = useState(false);
  const [typed, setTyped] = useState(value || '');
  const [invalid, setInvalid] = useState(false);
  const lastExternalOpenSeqRef = useRef<number>(externalOpenSeq);
  const chainTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setTyped(value || '');
    setInvalid(false);
  }, [value]);

  useEffect(() => {
    if (externalOpenSeq > 0 && externalOpenSeq !== lastExternalOpenSeqRef.current) {
      lastExternalOpenSeqRef.current = externalOpenSeq;
      setTyped(value || '');
      setInvalid(false);
      setIsOpen(true);
    } else {
      lastExternalOpenSeqRef.current = externalOpenSeq;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalOpenSeq]);

  useEffect(() => {
    return () => {
      if (chainTimerRef.current !== null) {
        window.clearTimeout(chainTimerRef.current);
        chainTimerRef.current = null;
      }
    };
  }, []);

  const parsedPreview = (() => {
    const t = typed.trim();
    if (!t) return '';
    // Live-sync dial preview as soon as user finishes typing a valid 4-digit or HH:MM time
    if (/^\d{1,2}[:：]\d{2}$/.test(t) || /^\d{4}$/.test(t)) {
      return normalizeTime(t) ?? value;
    }
    return value;
  })();

  const activeValue = parsedPreview || '';
  const parts = (activeValue || '10:00').split(':');
  const curHour = parts[0]?.padStart(2, '0') || '10';
  const curMin = parts[1]?.padStart(2, '0') || '00';

  const closePopover = () => {
    setIsOpen(false);
    setTyped(value || '');
    setInvalid(false);
  };

  const commitAndClose = () => {
    const trimmed = typed.trim();
    if (!trimmed) {
      setInvalid(false);
      if (value) onChange('');
      setIsOpen(false);
      return;
    }
    const norm = normalizeTime(trimmed);
    if (norm === null) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    setTyped(norm);
    if (norm !== value) onChange(norm);
    setIsOpen(false);
    if (onConfirmComplete) {
      if (chainTimerRef.current !== null) {
        window.clearTimeout(chainTimerRef.current);
      }
      chainTimerRef.current = window.setTimeout(() => {
        chainTimerRef.current = null;
        onConfirmComplete(norm);
      }, 35);
    }
  };

  return (
    <BePopover
      isOpen={isOpen}
      onClose={closePopover}
      placement="bottom-start"
      zIndex={popoverZIndex}
      role="dialog"
      label={ariaLabel}
      panelClassName="overflow-hidden rounded-[14px]"
      content={() => (
        <TimeDialPanel
          manualInputId={manualInputId}
          activeValue={activeValue}
          curHour={curHour}
          curMin={curMin}
          typed={typed}
          invalid={invalid}
          timezoneHint={timezoneHint}
          onTypedChange={(val) => {
            setTyped(val);
            if (invalid) setInvalid(false);
            const trimmed = val.trim();
            if (/^\d{2}[:：]\d{2}$/.test(trimmed)) {
              const norm = normalizeTime(trimmed);
              if (norm) onChange(norm);
            }
          }}
          onTypedBlur={() => {
            const trimmed = typed.trim();
            if (!trimmed) {
              setInvalid(false);
              if (value) onChange('');
              return;
            }
            const norm = normalizeTime(trimmed);
            if (norm !== null) {
              setInvalid(false);
              setTyped(norm);
              if (norm !== value) onChange(norm);
            } else {
              setInvalid(true);
            }
          }}
          onPickHour={(h) => {
            const next = `${h}:${activeValue ? curMin : '00'}`;
            setTyped(next);
            setInvalid(false);
            onChange(next);
          }}
          onPickMinute={(m) => {
            const next = `${activeValue ? curHour : '10'}:${m}`;
            setTyped(next);
            setInvalid(false);
            onChange(next);
          }}
          onClear={() => {
            setTyped('');
            setInvalid(false);
            onChange('');
            setIsOpen(false);
          }}
          onConfirm={commitAndClose}
        />
      )}
      trigger={(triggerProps) =>
        triggerVariant === 'endpoint' ? (
          <button
            {...triggerProps}
            id={id}
            type="button"
            className="sw-flight-ep-btn"
            data-align={endpointAlign}
            data-filled={value ? 'true' : undefined}
            data-open={isOpen ? 'true' : undefined}
            data-invalid={invalidProp ? 'true' : undefined}
            aria-label={ariaLabel}
            aria-invalid={invalidProp || undefined}
            onClick={() => {
              setTyped(value || '');
              setInvalid(false);
              setIsOpen((prev) => !prev);
            }}
          >
            <span className="sw-flight-ep-clock-row">
              <span className="sw-flight-ep-clock tabular-nums">
                {value || placeholder}
              </span>
              {endpointBadge}
            </span>
            {endpointSub && <span className="sw-flight-ep-sub">{endpointSub}</span>}
          </button>
        ) : triggerVariant === 'segment' ? (
          <button
            {...triggerProps}
            id={id}
            type="button"
            className="sw-tr-seg-btn tabular-nums"
            data-filled={value ? 'true' : undefined}
            data-open={isOpen ? 'true' : undefined}
            data-invalid={invalidProp ? 'true' : undefined}
            aria-label={ariaLabel}
            aria-invalid={invalidProp || undefined}
            onClick={() => {
              setTyped(value || '');
              setInvalid(false);
              setIsOpen((prev) => !prev);
            }}
          >
            <span>{value || placeholder}</span>
            {endpointBadge}
          </button>
        ) : (
          <span className="sw-time-trigger-wrap" data-invalid={invalidProp ? 'true' : undefined}>
            <Button
              {...triggerProps}
              id={id}
              variant="outline"
              size="sm"
              aria-label={ariaLabel}
              aria-invalid={invalidProp || undefined}
              className={cn(
                'w-full justify-between px-3',
                invalidProp
                  ? 'border-destructive text-destructive ring-2 ring-destructive/20 hover:border-destructive'
                  : isOpen
                    ? 'border-foreground/30 bg-card'
                    : '',
              )}
              onClick={() => {
                setTyped(value || '');
                setInvalid(false);
                setIsOpen((prev) => !prev);
              }}
            >
              <span className="inline-flex min-w-0 items-center gap-1.5">
                <Clock
                  className={cn(
                    'size-3.5 shrink-0',
                    invalidProp ? 'text-destructive' : 'text-muted-foreground',
                  )}
                  strokeWidth={1.6}
                  aria-hidden="true"
                />
                <span
                  className={cn(
                    'sw-select-btn-inner',
                    value ? 'sw-mono-inline font-medium' : 'tabular-nums font-normal',
                    invalidProp
                      ? 'text-destructive'
                      : value
                        ? 'text-foreground'
                        : 'text-muted-foreground',
                  )}
                >
                  {value || placeholder}
                </span>
                {endpointBadge}
              </span>
              <ChevronDown
                className={cn(
                  'size-3 shrink-0 transition-transform duration-150',
                  invalidProp ? 'text-destructive' : 'text-muted-foreground',
                  isOpen && 'rotate-180',
                )}
                aria-hidden="true"
              />
            </Button>
          </span>
        )
      }
    />
  );
};
