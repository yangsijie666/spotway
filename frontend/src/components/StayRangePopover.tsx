"use client";

import React, { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Calendar,
  CalendarPlus,
  ChevronDown,
  X,
} from 'lucide-react';
import { Tooltip } from '@/components/motion/tooltip';
import { BePopover, type BePopoverPlacement } from '@/components/ui/BePopover';
import type { Day } from '../domain/types';
import {
  formatDayDate,
  getStaySpanInfo,
  getTransportSpanInfo,
} from '../domain/helpers';

export type DayRangeMode = 'stay' | 'transport';

export interface DayRangePopoverProps {
  mode?: DayRangeMode;
  days: Day[];
  startDate: string;
  dayId: string | null;
  checkoutDayId: string | null;
  onChangeRange: (nextDayId: string | null, nextCheckoutDayId: string | null) => void;
  /** Optional jump-to-schedule callback shown at the top of the popover (Table & Gallery views) */
  onJumpToDay?: (dayId: string) => void;
  /** Custom trigger renderer (used by Table & Gallery schedule pills; falls back to Drawer token pill) */
  renderTrigger?: (args: {
    open: boolean;
    toggle: () => void;
    ref: React.RefCallback<HTMLElement>;
    ariaExpanded: boolean;
  }) => React.ReactNode;
  placement?: BePopoverPlacement;
  clearLabel?: string;
}

/**
 * Unified 2-click Day Range Picker for multi-day categories ('stay' & 'transport'):
 * - 'stay': Check-in day → Check-out day (Indigo theme, 住 / 离, N 晚)
 * - 'transport': Departure day → Arrival day (Sky theme, 出 / 途 / 抵, 当日 / +N天, with 1-click 当日抵达 shortcut)
 * - Supports both Drawer inline pill trigger and custom Table/Gallery triggers with jump-to-day actions.
 */
export const DayRangePopover: React.FC<DayRangePopoverProps> = ({
  mode = 'stay',
  days,
  startDate,
  dayId,
  checkoutDayId,
  onChangeRange,
  onJumpToDay,
  renderTrigger,
  placement = 'bottom-start',
  clearLabel,
}) => {
  const [open, setOpen] = useState(false);
  const [pendingStartIdx, setPendingStartIdx] = useState<number | null>(null);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const isTransport = mode === 'transport';

  const rangeSpan = useMemo(() => {
    if (isTransport) {
      const sp = getTransportSpanInfo(
        { category: 'transport', dayId, checkoutDayId },
        days,
      );
      if (!sp) return null;
      return {
        startIdx: sp.departIdx,
        endIdx: sp.arriveIdx,
        diff: sp.dayDiff,
        label: sp.label,
      };
    }
    const sp = getStaySpanInfo({ category: 'stay', dayId, checkoutDayId }, days);
    if (!sp) return null;
    return {
      startIdx: sp.checkInIdx,
      endIdx: sp.checkOutIdx,
      diff: sp.nights,
      label: sp.label,
    };
  }, [isTransport, dayId, checkoutDayId, days]);

  const handleToggleOpen = () => {
    setPendingStartIdx(null);
    setHoverIdx(null);
    setOpen((p) => !p);
  };

  const handleClose = () => {
    setPendingStartIdx(null);
    setHoverIdx(null);
    setOpen(false);
  };

  const commitRange = (startIdx: number, endIdx: number) => {
    const startDay = days[startIdx];
    const endDay = days[endIdx];
    if (!startDay || !endDay) return;
    if (isTransport) {
      onChangeRange(startDay.id, endIdx > startIdx ? endDay.id : null);
    } else {
      onChangeRange(startDay.id, endDay.id);
    }
    handleClose();
  };

  const handleClickDay = (idx: number) => {
    const clicked = days[idx];
    if (!clicked) return;

    // On a 1-day trip, commit immediately on the first click
    if (days.length === 1) {
      commitRange(idx, idx);
      return;
    }

    // Step 1: start a new range
    if (pendingStartIdx === null) {
      setPendingStartIdx(idx);
      setHoverIdx(idx);
      return;
    }

    // Step 2: if user clicked earlier than pending start, restart from clicked day
    if (idx < pendingStartIdx) {
      setPendingStartIdx(idx);
      setHoverIdx(idx);
      return;
    }

    // Commit [pendingStartIdx, idx] and close smoothly
    commitRange(pendingStartIdx, idx);
  };

  const previewStart = pendingStartIdx ?? rangeSpan?.startIdx ?? -1;
  const previewEnd =
    pendingStartIdx !== null
      ? hoverIdx !== null && hoverIdx >= pendingStartIdx
        ? hoverIdx
        : pendingStartIdx
      : rangeSpan?.endIdx ?? -1;
  const previewDiff =
    previewStart >= 0 && previewEnd >= previewStart ? previewEnd - previewStart : 0;

  const startDateShort =
    rangeSpan ? formatDayDate(startDate, rangeSpan.startIdx).split(' ')[0] : '';
  const endDateShort =
    rangeSpan ? formatDayDate(startDate, rangeSpan.endIdx).split(' ')[0] : '';

  const startTagLabel = isTransport ? '出发' : '入住';
  const endTagLabel = isTransport ? '抵达' : '离店';
  const startCellTag = isTransport ? '出' : '住';
  const endCellTag = isTransport ? '抵' : '离';
  const midCellTag = isTransport ? '途' : '';
  const effectiveClearLabel = clearLabel ?? (onJumpToDay ? '移出计划' : '清空');

  const formatDiffBadge = (diff: number) => {
    if (isTransport) return diff > 0 ? `+${diff}天` : '当日';
    return diff > 0 ? `${diff} 晚` : '当日';
  };

  const startDayObj = rangeSpan ? days[rangeSpan.startIdx] : null;
  const endDayObj =
    rangeSpan && rangeSpan.endIdx > rangeSpan.startIdx ? days[rangeSpan.endIdx] : null;

  return (
    <div className="sw-stay-range-root" data-mode={mode}>
      <BePopover
        isOpen={open}
        onClose={handleClose}
        placement={placement}
        zIndex={700}
        role="dialog"
        label={isTransport ? '选择出发与抵达日程日' : '选择入住与离店日期'}
        trigger={(tp) =>
          renderTrigger ? (
            renderTrigger({
              open,
              toggle: handleToggleOpen,
              ref: tp.ref,
              ariaExpanded: tp['aria-expanded'],
            })
          ) : (
            <div className="sw-stay-range-trigger-wrap">
              {rangeSpan ? (
                <div
                  className="sw-stay-range-pill"
                  data-mode={mode}
                  data-open={open ? 'true' : undefined}
                >
                  <button
                    {...tp}
                    type="button"
                    className="sw-stay-range-pill-main"
                    aria-expanded={open}
                    aria-label={
                      isTransport
                        ? rangeSpan.diff > 0
                          ? `当前行程日期：Day ${rangeSpan.startIdx + 1} 出发至 Day ${rangeSpan.endIdx + 1} 抵达，点击修改`
                          : `当前行程日期：Day ${rangeSpan.startIdx + 1}，点击修改`
                        : `当前入离日期：Day ${rangeSpan.startIdx + 1} 至 Day ${rangeSpan.endIdx + 1}，点击修改`
                    }
                    onClick={handleToggleOpen}
                  >
                    <Calendar
                      className="size-3.5 shrink-0 text-foreground"
                      strokeWidth={1.7}
                      aria-hidden="true"
                    />
                    {isTransport && rangeSpan.diff === 0 ? (
                      <>
                        <span className="sw-stay-range-ep tabular-nums">
                          <strong>Day {rangeSpan.startIdx + 1}</strong>
                          {startDateShort && (
                            <span className="sw-stay-range-ep-date">{startDateShort}</span>
                          )}
                        </span>
                        <span className="sw-stay-nights-inline" data-mode="transport">
                          当日
                        </span>
                      </>
                    ) : (
                      <>
                        <span className="sw-stay-range-ep tabular-nums">
                          <span className="sw-stay-range-ep-tag">{startTagLabel}</span>
                          <strong>Day {rangeSpan.startIdx + 1}</strong>
                          {startDateShort && (
                            <span className="sw-stay-range-ep-date">{startDateShort}</span>
                          )}
                        </span>
                        <ArrowRight
                          className="size-3 shrink-0 opacity-45"
                          strokeWidth={2}
                          aria-hidden="true"
                        />
                        <span className="sw-stay-range-ep tabular-nums">
                          <span className="sw-stay-range-ep-tag">{endTagLabel}</span>
                          <strong>Day {rangeSpan.endIdx + 1}</strong>
                          {endDateShort && (
                            <span className="sw-stay-range-ep-date">{endDateShort}</span>
                          )}
                        </span>
                        <span
                          className="sw-stay-nights-inline tabular-nums"
                          data-mode={mode}
                        >
                          {formatDiffBadge(rangeSpan.diff)}
                        </span>
                      </>
                    )}
                    <ChevronDown
                      className="sw-day-pill-chevron size-3.5 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                  </button>
                  <Tooltip
                    content={isTransport ? '清空行程日期' : '清空入离日期'}
                    openOnTap={false}
                  >
                    <button
                      type="button"
                      className="sw-stay-range-pill-clear"
                      aria-label={isTransport ? '清空行程日期' : '清空入离日期'}
                      onClick={() => {
                        handleClose();
                        onChangeRange(null, null);
                      }}
                    >
                      <X className="size-3" strokeWidth={2.2} aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
              ) : (
                <button
                  {...tp}
                  type="button"
                  className="sw-doc-prop-trigger sw-doc-prop-trigger--empty"
                  aria-expanded={open}
                  aria-label={isTransport ? '选择行程日期' : '选择入离日期'}
                  onClick={handleToggleOpen}
                >
                  <CalendarPlus
                    className="size-3.5 shrink-0 text-muted-foreground"
                    strokeWidth={1.6}
                    aria-hidden="true"
                  />
                  <span>{isTransport ? '选择行程日期' : '选择入离日期'}</span>
                  <ChevronDown
                    className="sw-day-pill-chevron size-3.5 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                </button>
              )}
            </div>
          )
        }
        content={() => (
          <div
            className="sw-stay-pop"
            data-mode={mode}
            onClick={(e) => e.stopPropagation()}
          >
            {onJumpToDay && rangeSpan && startDayObj && (
              <div className="sw-stay-pop-jump-bar">
                <button
                  type="button"
                  className="sw-stay-pop-jump-main"
                  onClick={() => {
                    onJumpToDay(startDayObj.id);
                    handleClose();
                  }}
                >
                  <span className="inline-flex items-center gap-1.5 tabular-nums">
                    <Calendar
                      className="size-3.5 text-muted-foreground"
                      strokeWidth={1.6}
                      aria-hidden="true"
                    />
                    <span>
                      查看 Day {rangeSpan.startIdx + 1} 计划
                    </span>
                  </span>
                  <ArrowUpRight
                    className="size-3.5 text-muted-foreground"
                    strokeWidth={1.65}
                    aria-hidden="true"
                  />
                </button>
                {endDayObj && (
                  <button
                    type="button"
                    className="sw-stay-pop-jump-end tabular-nums"
                    onClick={() => {
                      onJumpToDay(endDayObj.id);
                      handleClose();
                    }}
                  >
                    <span>
                      D{rangeSpan.endIdx + 1} {endTagLabel}
                    </span>
                    <ArrowUpRight className="size-3" strokeWidth={1.75} aria-hidden="true" />
                  </button>
                )}
              </div>
            )}

            <div className="sw-stay-pop-head">
              <div className="sw-stay-pop-status tabular-nums">
                {pendingStartIdx !== null ? (
                  <>
                    <span className="sw-stay-pop-step-dot" aria-hidden="true" />
                    <span>
                      {isTransport
                        ? `已选出发 Day ${pendingStartIdx + 1}，再选抵达日${
                            previewDiff > 0 ? `（+${previewDiff}天）` : ''
                          }`
                        : `已选入住 Day ${pendingStartIdx + 1}，再选离店日${
                            previewDiff > 0 ? `（${previewDiff} 晚）` : ''
                          }`}
                    </span>
                  </>
                ) : rangeSpan ? (
                  <span>
                    {isTransport
                      ? rangeSpan.diff > 0
                        ? `Day ${rangeSpan.startIdx + 1} 出发 → Day ${rangeSpan.endIdx + 1} 抵达 · +${rangeSpan.diff}天`
                        : `Day ${rangeSpan.startIdx + 1} 出发 · 当日抵达`
                      : `Day ${rangeSpan.startIdx + 1} 入住 → Day ${rangeSpan.endIdx + 1} 离店${
                          rangeSpan.diff > 0 ? ` · ${rangeSpan.diff} 晚` : ''
                        }`}
                  </span>
                ) : (
                  <span>
                    {isTransport ? '选择出发日与抵达日（支持跨日）' : '点击选择入住日与离店日'}
                  </span>
                )}
              </div>

              {(dayId || pendingStartIdx !== null) && (
                <button
                  type="button"
                  className="sw-ohq-clear-link"
                  onClick={() => {
                    onChangeRange(null, null);
                    handleClose();
                  }}
                >
                  {effectiveClearLabel}
                </button>
              )}
            </div>

            {days.length === 0 ? (
              <div className="sw-stay-pop-empty">暂无日程日</div>
            ) : (
              <>
                <div
                  className="sw-stay-pop-grid"
                  role="grid"
                  aria-label={isTransport ? '交通出发与抵达日程日选择' : '旅行日程日范围选择'}
                  onMouseLeave={() => {
                    if (pendingStartIdx !== null) setHoverIdx(pendingStartIdx);
                  }}
                >
                  {days.map((d, idx) => {
                    const dateText = formatDayDate(startDate, idx);
                    const [shortDate, weekday] = dateText ? dateText.split(' ') : ['', ''];
                    const isStart = previewStart === idx;
                    const isEnd = previewEnd === idx && previewEnd > previewStart;
                    const isSingle = isStart && previewEnd === previewStart;
                    const isMid =
                      previewStart >= 0 && idx > previewStart && idx < previewEnd;
                    const role = isSingle
                      ? 'single'
                      : isStart
                        ? 'checkin'
                        : isEnd
                          ? 'checkout'
                          : isMid
                            ? 'staying'
                            : 'none';
                    const isPreviewing = pendingStartIdx !== null && role !== 'none';

                    return (
                      <button
                        key={d.id}
                        type="button"
                        className="sw-stay-pop-cell tabular-nums"
                        data-role={role}
                        data-preview={isPreviewing ? 'true' : undefined}
                        title={
                          d.title.trim() ? `Day ${idx + 1} · ${d.title.trim()}` : `Day ${idx + 1}`
                        }
                        onMouseEnter={() => {
                          if (pendingStartIdx !== null) setHoverIdx(idx);
                        }}
                        onClick={() => handleClickDay(idx)}
                      >
                        <span className="sw-stay-pop-cell-top">
                          <span className="sw-stay-pop-cell-day">D{idx + 1}</span>
                          {(role === 'checkin' || role === 'single') && (
                            <span className="sw-stay-pop-cell-tag">{startCellTag}</span>
                          )}
                          {role === 'checkout' && (
                            <span className="sw-stay-pop-cell-tag">{endCellTag}</span>
                          )}
                          {role === 'staying' && midCellTag && (
                            <span className="sw-stay-pop-cell-tag">{midCellTag}</span>
                          )}
                        </span>
                        {(shortDate || weekday) && (
                          <span className="sw-stay-pop-cell-sub">
                            {shortDate}
                            {weekday ? ` ${weekday}` : ''}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {isTransport && pendingStartIdx !== null && (
                  <div className="sw-stay-pop-quick-bar">
                    <span className="sw-stay-pop-quick-hint">
                      再点后续日期可跨日抵达
                    </span>
                    <button
                      type="button"
                      className="sw-stay-pop-quick-btn tabular-nums"
                      onClick={() => commitRange(pendingStartIdx, pendingStartIdx)}
                    >
                      当日抵达（D{pendingStartIdx + 1}）
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      />
    </div>
  );
};

export const StayRangePopover = DayRangePopover;

