"use client";

import React, { useMemo, useRef, useState } from 'react';
import { Calendar, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { BePopover } from '@/components/ui/BePopover';
import { BeIconButton } from '@/components/ui/BeIconButton';
import { parseDate, toIsoDate } from '../domain/helpers';

interface Props {
  id?: string;
  value: string;
  onChange: (isoDate: string) => void;
}

function parseValidIsoDate(raw: string): Date {
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const dt = parseDate(raw);
    if (!Number.isNaN(dt.getTime())) return dt;
  }
  return new Date();
}

export const CalendarDatePickerPopup: React.FC<Props> = ({ id, value, onChange }) => {
  const [isOpen, setIsOpen] = useState(false);
  const initial = parseValidIsoDate(value);
  const [viewYear, setViewYear] = useState(initial.getFullYear());
  const [viewMonth, setViewMonth] = useState(initial.getMonth());
  const [rovingIdx, setRovingIdx] = useState<number | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);

  const todayIso = toIsoDate(new Date());

  const stepMonth = (delta: number) => {
    let m = viewMonth + delta;
    let y = viewYear;
    if (m < 0) {
      m = 11;
      y -= 1;
    } else if (m > 11) {
      m = 0;
      y += 1;
    }
    setViewMonth(m);
    setViewYear(y);
    setRovingIdx(null);
  };

  const cells = useMemo(() => {
    const firstDay = new Date(viewYear, viewMonth, 1).getDay();
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();
    const list: Array<{ iso: string; day: number; outside: boolean }> = [];
    for (let i = firstDay - 1; i >= 0; i--) {
      const d = prevMonthDays - i;
      list.push({ iso: toIsoDate(new Date(viewYear, viewMonth - 1, d)), day: d, outside: true });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      list.push({ iso: toIsoDate(new Date(viewYear, viewMonth, d)), day: d, outside: false });
    }
    const trailing = (7 - (list.length % 7)) % 7;
    for (let d = 1; d <= trailing; d++) {
      list.push({ iso: toIsoDate(new Date(viewYear, viewMonth + 1, d)), day: d, outside: true });
    }
    return list;
  }, [viewYear, viewMonth]);

  const weeks = useMemo(() => {
    const rows: Array<Array<{ iso: string; day: number; outside: boolean; idx: number }>> = [];
    for (let i = 0; i < cells.length; i += 7) {
      rows.push(cells.slice(i, i + 7).map((c, offset) => ({ ...c, idx: i + offset })));
    }
    return rows;
  }, [cells]);

  const activeTabIndex = useMemo(() => {
    if (rovingIdx !== null && rovingIdx >= 0 && rovingIdx < cells.length) return rovingIdx;
    const selIdx = cells.findIndex((c) => c.iso === value);
    if (selIdx >= 0) return selIdx;
    const todayIdx = cells.findIndex((c) => c.iso === todayIso);
    if (todayIdx >= 0) return todayIdx;
    const firstInMonth = cells.findIndex((c) => !c.outside);
    return firstInMonth >= 0 ? firstInMonth : 0;
  }, [cells, rovingIdx, todayIso, value]);

  const handleGridKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const deltas: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    const delta = deltas[e.key];
    if (!delta) return;
    e.preventDefault();
    const nextIdx = idx + delta;
    const btns = gridRef.current?.querySelectorAll<HTMLButtonElement>('button[data-cal-idx]');
    if (btns && nextIdx >= 0 && nextIdx < btns.length) {
      setRovingIdx(nextIdx);
      btns[nextIdx].focus();
    }
  };

  return (
    <BePopover
      isOpen={isOpen}
      onClose={() => setIsOpen(false)}
      placement="bottom-start"
      zIndex={620}
      role="dialog"
      label="选择出发日期"
      content={() => (
        <div
          style={{
            padding: 12,
            width: 284,
            maxWidth: 'calc(100vw - 24px)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <BeIconButton
              icon={<ChevronLeft className="size-4" />}
              label="上个月"
              variant="ghost"
              compact
              onClick={() => stepMonth(-1)}
            />
            <strong className="sw-picker-month-title tabular-nums">
              {viewYear} 年 {String(viewMonth + 1).padStart(2, '0')} 月
            </strong>
            <BeIconButton
              icon={<ChevronRight className="size-4" />}
              label="下个月"
              variant="ghost"
              compact
              onClick={() => stepMonth(1)}
            />
          </div>

          <div
            ref={gridRef}
            role="grid"
            aria-label={`${viewYear} 年 ${viewMonth + 1} 月日历`}
            style={{ display: 'flex', flexDirection: 'column', gap: 3 }}
          >
            <div className="sw-picker-weekday-row" role="row">
              {['日', '一', '二', '三', '四', '五', '六'].map((w) => (
                <span key={w} role="columnheader" aria-label={`周${w}`}>
                  {w}
                </span>
              ))}
            </div>

            {weeks.map((week, wIdx) => (
              <div
                key={wIdx}
                role="row"
                style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 3 }}
              >
                {week.map((c) => {
                  const selected = c.iso === value;
                  const isToday = c.iso === todayIso;
                  return (
                    <div key={c.iso} role="gridcell" aria-selected={selected || undefined}>
                      <button
                        type="button"
                        data-cal-idx={c.idx}
                        data-outside={c.outside ? 'true' : undefined}
                        data-today={isToday ? 'true' : undefined}
                        tabIndex={c.idx === activeTabIndex ? 0 : -1}
                        aria-label={`${c.iso}${isToday ? '（今天）' : ''}`}
                        aria-pressed={selected}
                        aria-current={isToday ? 'date' : undefined}
                        className="sw-picker-cell tabular-nums"
                        style={{ width: '100%' }}
                        onFocus={() => setRovingIdx(c.idx)}
                        onKeyDown={(e) => handleGridKeyDown(e, c.idx)}
                        onClick={() => {
                          onChange(c.iso);
                          setIsOpen(false);
                        }}
                      >
                        {c.day}
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="sw-picker-footer">
            <Button
              variant="ghost"
              size="xs"
              onClick={() => {
                const now = new Date();
                setViewYear(now.getFullYear());
                setViewMonth(now.getMonth());
                setRovingIdx(null);
                onChange(todayIso);
                setIsOpen(false);
              }}
            >
              今天
            </Button>
            {value && (
              <Button
                variant="ghost"
                size="xs"
                onClick={() => {
                  onChange('');
                  setIsOpen(false);
                }}
              >
                清空
              </Button>
            )}
          </div>
        </div>
      )}
      trigger={(triggerProps) => (
        <Button
          {...triggerProps}
          id={id}
          variant="outline"
          size="md"
          className="w-full justify-between px-3.5"
          onClick={() => {
            const dt = parseValidIsoDate(value);
            setViewYear(dt.getFullYear());
            setViewMonth(dt.getMonth());
            setRovingIdx(null);
            setIsOpen((prev) => !prev);
          }}
        >
          <span className="inline-flex min-w-0 items-center gap-2">
            <Calendar className="size-3.5 shrink-0 text-muted-foreground" />
            <span
              className={`sw-select-btn-inner ${value ? 'sw-mono-inline' : 'tabular-nums'}`}
              style={{ color: value ? 'var(--foreground)' : 'var(--muted-foreground)' }}
            >
              {value || '选择日期'}
            </span>
          </span>
          <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
        </Button>
      )}
    />
  );
};
