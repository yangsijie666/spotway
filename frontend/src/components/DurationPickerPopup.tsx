"use client";

import React, { useEffect, useState } from 'react';
import { Timer } from 'lucide-react';
import { BePopover } from '@/components/ui/BePopover';
import { cn } from '@/lib/utils';
import { formatDuration } from '../domain/helpers';

interface DurationPreset {
  minutes: number;
  label: string;
}

const POI_PRESETS: DurationPreset[] = [
  { minutes: 30, label: '30m' },
  { minutes: 45, label: '45m' },
  { minutes: 60, label: '1h' },
  { minutes: 90, label: '1.5h' },
  { minutes: 120, label: '2h' },
  { minutes: 180, label: '3h' },
];

const TRANSPORT_PRESETS: DurationPreset[] = [
  { minutes: 30, label: '30m' },
  { minutes: 60, label: '1h' },
  { minutes: 90, label: '1.5h' },
  { minutes: 120, label: '2h' },
  { minutes: 150, label: '2.5h' },
  { minutes: 180, label: '3h' },
  { minutes: 300, label: '5h' },
  { minutes: 600, label: '10h' },
];

interface Props {
  value: number | null;
  placeholder?: string;
  ariaLabel: string;
  mode?: 'poi' | 'transport';
  variant?: 'pill' | 'bridge';
  maxMinutes?: number;
  onChange: (nextMinutes: number | null) => void;
}

export const DurationPickerPopup: React.FC<Props> = ({
  value,
  placeholder = '停留',
  ariaLabel,
  mode = 'poi',
  variant = 'pill',
  maxMinutes = mode === 'transport' ? 1440 : 720,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [hoursStr, setHoursStr] = useState('');
  const [minsStr, setMinsStr] = useState('');

  const syncFromValue = (v: number | null) => {
    if (!v || v <= 0) {
      setHoursStr('');
      setMinsStr('');
      return;
    }
    const h = Math.floor(v / 60);
    const m = v % 60;
    setHoursStr(h > 0 ? String(h) : '');
    setMinsStr(m > 0 || h === 0 ? String(m) : '');
  };

  useEffect(() => {
    if (!open) {
      syncFromValue(value);
    }
  }, [value, open]);

  const presets = mode === 'transport' ? TRANSPORT_PRESETS : POI_PRESETS;
  const maxHours = Math.floor(maxMinutes / 60);

  const commitManual = (nextHStr: string, nextMStr: string, closeAfter = false) => {
    const hNum = nextHStr.trim() ? Number(nextHStr) : 0;
    const mNum = nextMStr.trim() ? Number(nextMStr) : 0;
    const total = Math.min(maxMinutes, hNum * 60 + mNum);
    onChange(total > 0 ? total : null);
    if (closeAfter) setOpen(false);
  };

  const displayText = formatDuration(value);

  return (
    <BePopover
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom-start"
      zIndex={620}
      role="dialog"
      label={ariaLabel}
      panelClassName="overflow-hidden rounded-[14px]"
      content={() => (
        <div className="sw-dp-popover" onClick={(e) => e.stopPropagation()}>
          <div className="sw-dp-inputs-row">
            <label className="sw-dp-unit-box">
              <input
                type="text"
                inputMode="numeric"
                className="sw-dp-num-input tabular-nums"
                value={hoursStr}
                placeholder="0"
                aria-label="小时数"
                onChange={(e) => {
                  const clean = e.target.value.replace(/[^\d]/g, '').slice(0, 2);
                  const clamped = clean ? String(Math.min(maxHours, Number(clean))) : '';
                  setHoursStr(clamped);
                  commitManual(clamped, minsStr, false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitManual(hoursStr, minsStr, true);
                  }
                }}
              />
              <span className="sw-dp-unit-label">小时</span>
            </label>

            <label className="sw-dp-unit-box">
              <input
                type="text"
                inputMode="numeric"
                className="sw-dp-num-input tabular-nums"
                value={minsStr}
                placeholder="0"
                aria-label="分钟数"
                onChange={(e) => {
                  const clean = e.target.value.replace(/[^\d]/g, '').slice(0, 2);
                  const clamped = clean ? String(Math.min(59, Number(clean))) : '';
                  setMinsStr(clamped);
                  commitManual(hoursStr, clamped, false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitManual(hoursStr, minsStr, true);
                  }
                }}
              />
              <span className="sw-dp-unit-label">分钟</span>
            </label>
          </div>

          <div className="sw-dp-preset-grid" role="group" aria-label="快捷时长">
            {presets.map((p) => {
              const active = value === p.minutes;
              return (
                <button
                  key={p.minutes}
                  type="button"
                  className="sw-dp-preset-btn tabular-nums"
                  aria-pressed={active}
                  data-active={active ? 'true' : undefined}
                  onClick={() => {
                    syncFromValue(p.minutes);
                    onChange(p.minutes);
                    setOpen(false);
                  }}
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="sw-tp-footer">
            {value && value > 0 ? (
              <button
                type="button"
                className="sw-tp-foot-clear"
                onClick={() => {
                  syncFromValue(null);
                  onChange(null);
                  setOpen(false);
                }}
              >
                清空
              </button>
            ) : (
              <span />
            )}
            <button
              type="button"
              className="sw-tp-foot-confirm"
              onClick={() => commitManual(hoursStr, minsStr, true)}
            >
              确定
            </button>
          </div>
        </div>
      )}
      trigger={(triggerProps) => (
        <button
          {...triggerProps}
          type="button"
          className={cn(
            variant === 'bridge' ? 'sw-flight-dur-pill' : 'sw-doc-dur-trigger',
            'tabular-nums',
          )}
          data-filled={displayText ? 'true' : undefined}
          data-open={open ? 'true' : undefined}
          aria-label={displayText ? `${ariaLabel}：${displayText}` : ariaLabel}
          onClick={(e) => {
            e.stopPropagation();
            syncFromValue(value);
            setOpen((prev) => !prev);
          }}
        >
          <Timer className="sw-dur-trigger-icon size-3 shrink-0" strokeWidth={1.7} aria-hidden="true" />
          <span>{displayText || placeholder}</span>
        </button>
      )}
    />
  );
};
