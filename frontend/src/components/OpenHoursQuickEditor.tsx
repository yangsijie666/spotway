"use client";

import React, { useEffect, useRef, useState } from 'react';
import { CalendarOff, ChevronDown, Clock, Plus, X } from 'lucide-react';
import { Tooltip } from '@/components/motion/tooltip';
import { BePopover } from '@/components/ui/BePopover';
import type { TimezoneHint } from '@/lib/timezone';
import type { GuideCategory, TimeSlot } from '../domain/types';
import {
  WEEKDAY_CHAR,
  WEEKDAY_ORDER,
  formatClosedDaysShort,
  isOpenHours24h,
  normalizeClosedDays,
  timeToMin,
} from '../domain/helpers';
import { MinuteTimePickerPopup } from './MinuteTimePickerPopup';

const MAX_OPEN_SLOTS = 4;

interface Props {
  category: GuideCategory;
  openStart: string;
  openEnd: string;
  openSlots?: TimeSlot[];
  closedDays?: number[];
  /** Optional weekday (0-6) of the scheduled day, highlighted if toggled closed */
  scheduledDayOfWeek?: number | null;
  timezoneHint?: TimezoneHint | null;
  /** 'inline' for ShoppingDrawer property row; 'panel' for ScheduleTimeline inline time popover tray */
  layout?: 'inline' | 'panel';
  /** Optional inline conflict pill rendered only when an active conflict exists */
  closedConflictSlot?: React.ReactNode;
  onChange: (next: {
    openStart: string;
    openEnd: string;
    openSlots: TimeSlot[];
    closedDays: number[];
  }) => void;
}

function resolveEditableSlots(
  openStart: string,
  openEnd: string,
  openSlots?: TimeSlot[],
): TimeSlot[] {
  if (Array.isArray(openSlots) && openSlots.length > 0) {
    return openSlots.map((s) => ({ start: s.start || '', end: s.end || '' }));
  }
  if (openStart || openEnd) {
    return [{ start: openStart || '', end: openEnd || '' }];
  }
  return [{ start: '', end: '' }];
}

export const OpenHoursQuickEditor: React.FC<Props> = ({
  category,
  openStart,
  openEnd,
  openSlots,
  closedDays = [],
  scheduledDayOfWeek = null,
  timezoneHint = null,
  layout = 'inline',
  closedConflictSlot = null,
  onChange,
}) => {
  const isStay = category === 'stay';
  const isAttraction = category === 'attraction';
  const supportsClosedDays = !isStay && category !== 'transport';
  const supportsMultiSlots = !isStay && category !== 'transport';
  const normClosed = normalizeClosedDays(closedDays);
  const [rulesPopoverOpen, setRulesPopoverOpen] = useState(false);
  const [endOpenSeqByKey, setEndOpenSeqByKey] = useState<Record<string, number>>({});

  const triggerEndPicker = (key: string) => {
    setEndOpenSeqByKey((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
  };

  const editableSlots = resolveEditableSlots(openStart, openEnd, openSlots);
  const nonEmptySlots = editableSlots.filter((s) => Boolean(s.start || s.end));
  const is24h = isOpenHours24h({ openStart, openEnd, openSlots });
  const hasAnyHours = nonEmptySlots.length > 0;
  const hasAnyValue = hasAnyHours || normClosed.length > 0;
  const extraSlotCount = is24h ? 0 : Math.max(0, nonEmptySlots.length - 1);
  const closedShort = formatClosedDaysShort(normClosed, category);
  const hasClosedConflict = Boolean(
    scheduledDayOfWeek !== null && normClosed.includes(scheduledDayOfWeek),
  );

  // Remember the user's most recent non-24h slots so toggling 24h -> 固定时段 restores cleanly
  const lastCustomRef = useRef<TimeSlot[] | null>(null);
  useEffect(() => {
    if (!is24h && hasAnyHours) {
      lastCustomRef.current = editableSlots.map((s) => ({ ...s }));
    }
  }, [is24h, hasAnyHours, openStart, openEnd, openSlots]);

  const emitSlots = (nextSlots: TimeSlot[], nextClosed: number[] = normClosed) => {
    const filled = nextSlots.filter((s) => Boolean(s.start || s.end));
    const first = filled[0] ?? nextSlots[0] ?? { start: '', end: '' };
    onChange({
      openStart: first.start,
      openEnd: first.end,
      openSlots: nextSlots,
      closedDays: nextClosed,
    });
  };

  const handleSelectMode = (mode: 'custom' | '24h') => {
    if (mode === '24h') {
      if (!is24h) {
        if (hasAnyHours) {
          lastCustomRef.current = editableSlots.map((s) => ({ ...s }));
        }
        onChange({
          openStart: '00:00',
          openEnd: '00:00',
          openSlots: [{ start: '00:00', end: '00:00' }],
          closedDays: normClosed,
        });
      }
      return;
    }
    if (is24h) {
      const restored = lastCustomRef.current;
      if (restored && restored.length > 0) {
        emitSlots(restored, normClosed);
      } else {
        onChange({
          openStart: '',
          openEnd: '',
          openSlots: [],
          closedDays: normClosed,
        });
      }
    }
  };

  const updateSlotField = (index: number, field: 'start' | 'end', value: string) => {
    const next = editableSlots.map((s, idx) =>
      idx === index ? { ...s, [field]: value } : { ...s },
    );
    emitSlots(next);
  };

  const addSlot = () => {
    if (!supportsMultiSlots || editableSlots.length >= MAX_OPEN_SLOTS) return;
    emitSlots([...editableSlots, { start: '', end: '' }]);
  };

  const removeSlot = (index: number) => {
    if (editableSlots.length <= 1) {
      onChange({ openStart: '', openEnd: '', openSlots: [], closedDays: normClosed });
      return;
    }
    const next = editableSlots.filter((_, idx) => idx !== index);
    emitSlots(next);
  };

  const toggleClosedDay = (dow: number) => {
    const exists = normClosed.includes(dow);
    const nextDays = exists
      ? normClosed.filter((d) => d !== dow)
      : normalizeClosedDays([...normClosed, dow]);
    emitSlots(
      is24h ? [{ start: '00:00', end: '00:00' }] : editableSlots,
      nextDays,
    );
  };

  const startPlaceholder = isStay ? '开始' : isAttraction ? '开放' : '开门';
  const endPlaceholder = isStay ? '结束' : isAttraction ? '闭园' : '打烊';
  const allDayTabLabel = isAttraction ? '全天' : '24h';
  const closedRowLabel = isAttraction ? '闭馆日' : '休息日';
  const slotsSectionLabel = isAttraction ? '开放时段' : '营业时段';

  const canAddMoreInList =
    supportsMultiSlots && !is24h && editableSlots.length < MAX_OPEN_SLOTS;

  const renderSlotCard = (
    slot: TimeSlot,
    idx: number,
    opts?: {
      fullWidth?: boolean;
      popoverZIndex?: number;
      hideClearWhenMulti?: boolean;
      scopeKey?: string;
    },
  ) => {
    const sMin = timeToMin(slot.start);
    const eMin = timeToMin(slot.end);
    const isOvernight = sMin !== null && eMin !== null && eMin < sMin;
    const isMulti = editableSlots.length > 1;
    const showClearOrRemove = opts?.hideClearWhenMulti
      ? !isMulti && Boolean(slot.start || slot.end)
      : isMulti || Boolean(slot.start || slot.end);
    const chainKey = `${opts?.scopeKey ?? 'main'}_${idx}`;

    return (
      <div
        key={idx}
        className={`sw-time-range-card${opts?.fullWidth ? ' sw-ohq-range-card' : ''}`}
      >
        <MinuteTimePickerPopup
          value={slot.start}
          placeholder={startPlaceholder}
          ariaLabel={`选择第 ${idx + 1} 段${startPlaceholder}时间`}
          timezoneHint={timezoneHint}
          triggerVariant="segment"
          popoverZIndex={opts?.popoverZIndex}
          onConfirmComplete={() => triggerEndPicker(chainKey)}
          onChange={(val) => updateSlotField(idx, 'start', val)}
        />
        <span className="sw-tr-sep" aria-hidden="true">–</span>
        <MinuteTimePickerPopup
          value={slot.end}
          placeholder={endPlaceholder}
          ariaLabel={`选择第 ${idx + 1} 段${endPlaceholder}时间`}
          timezoneHint={timezoneHint}
          triggerVariant="segment"
          popoverZIndex={opts?.popoverZIndex}
          externalOpenSeq={endOpenSeqByKey[chainKey] ?? 0}
          endpointBadge={
            isOvernight ? (
              <Tooltip content="跨日营业至次日" openOnTap={false}>
                <span className="sw-tz-day-offset tabular-nums">+1</span>
              </Tooltip>
            ) : undefined
          }
          onChange={(val) => updateSlotField(idx, 'end', val)}
        />
        {showClearOrRemove && (
          <button
            type="button"
            className="sw-tr-clear-btn"
            aria-label={isMulti ? `移除第 ${idx + 1} 段时段` : '清空时间'}
            onClick={() => removeSlot(idx)}
          >
            <X className="size-3" strokeWidth={2} />
          </button>
        )}
      </div>
    );
  };

  const renderWeekdayBar = () => {
    const closedWord = isAttraction ? '闭馆' : '休息';
    return (
      <div
        className="sw-ohq-weekday-group"
        role="group"
        aria-label={`选择每周${closedRowLabel}`}
      >
        {WEEKDAY_ORDER.map((dow) => {
          const active = normClosed.includes(dow);
          const isScheduled = scheduledDayOfWeek === dow;
          const hitsScheduled = active && isScheduled;
          return (
            <button
              key={dow}
              type="button"
              className="sw-ohq-weekday-btn"
              aria-pressed={active}
              data-scheduled={isScheduled ? 'true' : undefined}
              data-conflict={hitsScheduled ? 'true' : undefined}
              aria-label={`每周周${WEEKDAY_CHAR[dow]}${active ? `（已设为${closedWord}）` : ''}${isScheduled ? '，当前行程日' : ''}`}
              onClick={() => toggleClosedDay(dow)}
            >
              {WEEKDAY_CHAR[dow]}
            </button>
          );
        })}
      </div>
    );
  };

  /**
   * Layered Secondary Rules Trigger + Popover (for inline layout):
   * Keeps the primary row single-line and quiet (Mode + Primary Slot),
   * while cleanly grouping multi-segment sessions & weekly closed days in one calm popover.
   */
  const renderLayeredRulesPopover = () => {
    if (!supportsClosedDays && !supportsMultiSlots) return null;
    const hasSecondaryData = extraSlotCount > 0 || normClosed.length > 0;

    const triggerParts: string[] = [];
    if (extraSlotCount > 0) triggerParts.push(`+${extraSlotCount} 段`);
    if (closedShort) triggerParts.push(closedShort);

    const idleLabel = is24h
      ? closedRowLabel
      : `分段 · ${closedRowLabel}`;

    const popoverTitle = is24h
      ? `配置每周${closedRowLabel}`
      : `配置${slotsSectionLabel}与${closedRowLabel}`;

    return (
      <BePopover
        isOpen={rulesPopoverOpen}
        onClose={() => setRulesPopoverOpen(false)}
        placement="bottom-start"
        zIndex={610}
        role="dialog"
        label={popoverTitle}
        trigger={(tp) => (
          <button
            {...tp}
            type="button"
            className="sw-ohq-closed-trigger tabular-nums"
            data-has-value={hasSecondaryData ? 'true' : undefined}
            data-conflict={hasClosedConflict ? 'true' : undefined}
            data-open={rulesPopoverOpen ? 'true' : undefined}
            aria-expanded={rulesPopoverOpen}
            aria-label={
              hasSecondaryData
                ? `${triggerParts.join('，')}，点击调整`
                : `设置${idleLabel}`
            }
            onClick={(e) => {
              e.stopPropagation();
              setRulesPopoverOpen((p) => !p);
            }}
          >
            {hasSecondaryData ? (
              <>
                {normClosed.length > 0 ? (
                  <CalendarOff className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <Clock className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                )}
                <span>{triggerParts.join(' · ')}</span>
                <ChevronDown
                  className="sw-ohq-closed-chev size-3 shrink-0"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </>
            ) : (
              <>
                <Plus className="size-3 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                <span>{idleLabel}</span>
              </>
            )}
          </button>
        )}
        content={() => (
          <div className="sw-ohq-rules-popover" onClick={(e) => e.stopPropagation()}>
            {supportsMultiSlots && !is24h && (
              <div className="sw-ohq-rules-section">
                <div className="sw-ohq-rules-head">
                  <span className="sw-ohq-closed-pop-title">{slotsSectionLabel}</span>
                  {editableSlots.length > 1 && (
                    <span className="sw-ohq-rules-count tabular-nums">
                      共 {editableSlots.length} 段
                    </span>
                  )}
                </div>

                <div className="sw-ohq-rules-slots">
                  {editableSlots.map((slot, idx) => (
                    <div key={idx} className="sw-ohq-rules-slot-row">
                      <span className="sw-ohq-slot-idx tabular-nums">{idx + 1}</span>
                      {renderSlotCard(slot, idx, {
                        fullWidth: true,
                        popoverZIndex: 740,
                        scopeKey: 'pop',
                      })}
                    </div>
                  ))}
                </div>

                {canAddMoreInList && (
                  <button
                    type="button"
                    className="sw-ohq-add-slot-btn sw-ohq-add-slot-btn--full"
                    onClick={addSlot}
                  >
                    <Plus className="size-3 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                    <span>添加{isAttraction ? '开放时段' : '分市时段'}</span>
                  </button>
                )}
              </div>
            )}

            {supportsClosedDays && (
              <div
                className={`sw-ohq-rules-section${supportsMultiSlots && !is24h ? ' sw-ohq-rules-section--divider' : ''}`}
              >
                <div className="sw-ohq-rules-head">
                  <span className="sw-ohq-closed-pop-title">每周{closedRowLabel}</span>
                  {normClosed.length > 0 && (
                    <button
                      type="button"
                      className="sw-ohq-clear-link"
                      onClick={() =>
                        emitSlots(is24h ? [{ start: '00:00', end: '00:00' }] : editableSlots, [])
                      }
                    >
                      清空
                    </button>
                  )}
                </div>
                {renderWeekdayBar()}
              </div>
            )}
          </div>
        )}
      />
    );
  };

  // Panel layout inside ScheduleTimeline's InlineTimeEditor popover (already inside a popover, so render cleanly stacked directly)
  if (layout === 'panel') {
    return (
      <div className="sw-ohq-panel">
        <div className="sw-ohq-panel-top">
          <span className="sw-ohq-panel-label">
            {isStay ? '接待时间' : isAttraction ? '开放时间' : '营业时间'}
          </span>

          <div className="sw-ohq-panel-head-right">
            <div className="sw-ohq-mode-seg" role="group" aria-label={isStay ? '接待模式' : '营业模式'}>
              <button
                type="button"
                className="sw-ohq-mode-btn"
                aria-pressed={!is24h}
                onClick={() => handleSelectMode('custom')}
              >
                固定时段
              </button>
              <button
                type="button"
                className="sw-ohq-mode-btn"
                aria-pressed={is24h}
                onClick={() => handleSelectMode('24h')}
              >
                {allDayTabLabel}
              </button>
            </div>
            {hasAnyValue && !isStay && (
              <button
                type="button"
                className="sw-ohq-clear-link"
                onClick={() => onChange({ openStart: '', openEnd: '', openSlots: [], closedDays: [] })}
              >
                清空
              </button>
            )}
          </div>
        </div>

        {!is24h && (
          <div className="sw-ohq-slots-stack">
            {editableSlots.map((slot, idx) => (
              <div key={idx} className="sw-ohq-rules-slot-row">
                {editableSlots.length > 1 && (
                  <span className="sw-ohq-slot-idx tabular-nums">{idx + 1}</span>
                )}
                {renderSlotCard(slot, idx, {
                  fullWidth: true,
                  popoverZIndex: 740,
                  scopeKey: 'panel',
                })}
              </div>
            ))}
            {canAddMoreInList && (
              <button
                type="button"
                className="sw-ohq-add-slot-btn sw-ohq-add-slot-btn--full"
                onClick={addSlot}
              >
                <Plus className="size-3 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                <span>添加时段</span>
              </button>
            )}
          </div>
        )}

        {supportsClosedDays && (
          <div className="sw-ohq-panel-closed-section">
            <div className="sw-ohq-panel-closed-head">
              <span className="sw-ohq-closed-label">每周{closedRowLabel}</span>
              {normClosed.length > 0 && (
                <button
                  type="button"
                  className="sw-ohq-clear-link"
                  onClick={() =>
                    emitSlots(is24h ? [{ start: '00:00', end: '00:00' }] : editableSlots, [])
                  }
                >
                  清空
                </button>
              )}
            </div>
            {renderWeekdayBar()}
          </div>
        )}
      </div>
    );
  }

  // Inline layout (ShoppingDrawer & Backup Cards): ALWAYS one crisp row on the surface!
  return (
    <div className="sw-ohq-inline-root">
      <div className="sw-ohq-inline-row">
        <div className="sw-ohq-mode-seg" role="group" aria-label={isStay ? '接待模式' : '营业模式'}>
          <button
            type="button"
            className="sw-ohq-mode-btn"
            aria-pressed={!is24h}
            onClick={() => handleSelectMode('custom')}
          >
            固定时段
          </button>
          <button
            type="button"
            className="sw-ohq-mode-btn"
            aria-pressed={is24h}
            onClick={() => handleSelectMode('24h')}
          >
            {allDayTabLabel}
          </button>
        </div>

        {!is24h &&
          renderSlotCard(editableSlots[0], 0, {
            fullWidth: false,
            hideClearWhenMulti: true,
            scopeKey: 'surface',
          })}

        {renderLayeredRulesPopover()}
        {closedConflictSlot}
      </div>
    </div>
  );
};
