"use client";

import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  BedDouble,
  BookOpen,
  Calendar,
  CalendarOff,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Info,
  Landmark,
  LogIn,
  LogOut,
  MapPin,
  Moon,
  MoreHorizontal,
  Pencil,
  Plane,
  Plus,
  Store,
  Sun,
  Timer,
  TrainFront,
  Utensils,
  X,
  XCircle,
} from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { Tooltip } from '@/components/motion/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu';
import { BePopover } from '@/components/ui/BePopover';
import { BeIconButton } from '@/components/ui/BeIconButton';
import { BeEmptyState } from '@/components/ui/BeEmptyState';
import {
  buildTimePickerTimezoneHint,
  computeCrossTzElapsed,
  getTransportTimezoneSummary,
  resolveLocationTimezone,
} from '@/lib/timezone';
import type {
  Day,
  DayScheduleEntry,
  DocBlock,
  GuideItem,
  StayDayRole,
  TimeSlot,
} from '../../domain/types';
import {
  analyzeDayScheduleTimings,
  buildExternalRouteUrl,
  checkClosedOnScheduledDay,
  checkOutsideBusinessHours,
  checkStayTimeAdvisory,
  computeClosingTightnessMinutes,
  computeLinkedTimes,
  formatClosedDaysShort,
  formatDayDate,
  formatDuration,
  formatLocationOpenSummary,
  formatOpenHoursSummary,
  formatStayReceptionLabel,
  formatStraightDistance,
  getCategoryMeta,
  getDayOfWeekForDayIndex,
  getItemDisplayMediaEntries,
  getNormalizedOpenSlots,
  getStayRoleLabel,
  getStaySpanInfo,
  getTransportSpanInfo,
  hasAnyOpenHours,
  haversineMeters,
  isFlightLikeTransport,
  isOpenHours24h,
  isStayReception24h,
  minToTime,
  normalizeClosedDays,
  resolveDayStayAnchors,
  resolveTransportDurationMin,
  supportsBackupLocations,
  supportsPerCapita,
  supportsRating,
  syncOpenHoursFields,
  timeToMin,
} from '../../domain/helpers';
import { NavigationDropdown } from '../../components/NavigationDropdown';
import { MinuteTimePickerPopup } from '../../components/MinuteTimePickerPopup';
import { OpenHoursQuickEditor } from '../../components/OpenHoursQuickEditor';
import { OpenHoursCompactDisplay } from '../../components/OpenHoursCompactDisplay';
import { RatingStampBadge } from '../../components/RatingControl';
import { FieldSignalBeacon, type FieldSignalItem } from '../../components/FieldSignalBeacon';
import { ItinerarySheetDiagram } from '../../components/FieldGuideDiagrams';
import { CurrencyAmount, PerCapitaBadge } from '../../components/CurrencyDisplay';
import { CategoryPill } from '../../components/CategoryBadge';
import { StopPhotoStrip } from '../../components/StopPhotoStrip';
import type { ViewerMode } from '../guide/PhotoLightboxModal';
import { extractStopDigest } from './StopCardReader';

interface Props {
  dayLabel: string;
  dayIndex: number;
  days: Day[];
  startDate: string;
  timedEntries: DayScheduleEntry[];
  untimedEntries: DayScheduleEntry[];
  stayingEntries: DayScheduleEntry[];
  mediaMap: Record<string, string>;
  highlightedItemId: string | null;
  beaconItemId?: string | null;
  onSelectStop: (itemId: string, focusMap?: boolean) => void;
  onUpdateInlineItem: (
    itemId: string,
    patch: Partial<
      Pick<
        GuideItem,
        | 'name'
        | 'arrivalTime'
        | 'departureTime'
        | 'suggestedDurationMin'
        | 'checkInTime'
        | 'checkOutTime'
        | 'checkoutDayId'
        | 'openStart'
        | 'openEnd'
        | 'openSlots'
        | 'closedDays'
      >
    >,
  ) => void;
  onToggleTodoBlock: (itemId: string, blockId: string) => void;
  onLocateItem: (item: GuideItem) => void;
  onSwapBackupToMain: (item: GuideItem, backupId: string) => void;
  onMoveItemToDay: (item: GuideItem, targetDayId: string) => void;
  onUnscheduleItem: (item: GuideItem) => void;
  onOpenFullEdit: (item: GuideItem) => void;
  onOpenReaderSheet: (item: GuideItem) => void;
  onOpenLightbox: (item: GuideItem, startIdx?: number, mode?: ViewerMode) => void;
  onPreviewLocation: (item: GuideItem, initialFocusId?: string) => void;
  onOpenEnqueuePopup: () => void;
}

const POI_DURATION_PRESETS = [
  { min: 30, label: '30m' },
  { min: 45, label: '45m' },
  { min: 60, label: '1h' },
  { min: 90, label: '1.5h' },
  { min: 120, label: '2h' },
];
const TRANSPORT_DURATION_PRESETS = [
  { min: 30, label: '30m' },
  { min: 60, label: '1h' },
  { min: 90, label: '1.5h' },
  { min: 150, label: '2.5h' },
  { min: 180, label: '3h' },
];

interface SiblingGhostSlot {
  id: string;
  name: string;
  startMin: number;
  endMin: number;
}

const SNAP_MIN = 15;

function snapToStep(min: number, step = SNAP_MIN): number {
  return Math.round(min / step) * step;
}

/**
 * Tactile Visual Day-Timeline Scrubber inside the Inline Timepiece Popover:
 * - Drag the slot block to slide earlier / later (15m snapping, keeps duration locked)
 * - Drag right/left edge handles to stretch or shrink duration in real time
 * - Displays open-hours safe zone & sibling stops so conflicts are visible while dragging
 */
const InteractiveSlotScrubber: React.FC<{
  startMin: number | null;
  durationMin: number | null;
  openSlots: TimeSlot[];
  is24h: boolean;
  isTransport: boolean;
  siblings: SiblingGhostSlot[];
  hasConflict: boolean;
  hasBizWarn: boolean;
  prevEndClock: string | null;
  onChangeSlot: (nextStartMin: number, nextDurationMin: number) => void;
  onNudge: (deltaMin: number) => void;
  onSnapAfterPrev?: () => void;
}> = ({
  startMin,
  durationMin,
  openSlots,
  is24h,
  isTransport,
  siblings,
  hasConflict,
  hasBizWarn,
  prevEndClock,
  onChangeSlot,
  onNudge,
  onSnapAfterPrev,
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragMode, setDragMode] = useState<'none' | 'move' | 'resize-start' | 'resize-end'>('none');
  const dragRef = useRef<{
    pointerId: number;
    mode: 'move' | 'resize-start' | 'resize-end';
    originX: number;
    trackW: number;
    origStart: number;
    origDur: number;
  } | null>(null);

  const effectiveDur = durationMin && durationMin > 0 ? durationMin : 60;
  const endMin = startMin !== null ? startMin + effectiveDur : null;

  const parsedSlots = openSlots
    .map((s) => ({ start: timeToMin(s.start), end: timeToMin(s.end) }))
    .filter((s): s is { start: number; end: number } => s.start !== null && s.end !== null);

  // Dynamic clean daytime ruler (06:00–24:00 by default; expands smoothly for early-morning or overnight slots)
  let viewStart = 360; // 06:00
  let viewEnd = 1440;  // 24:00
  if (startMin !== null && startMin < viewStart) {
    viewStart = 0;
  }
  if (!is24h && parsedSlots.length > 0) {
    const earliestOpen = Math.min(...parsedSlots.map((s) => s.start));
    if (earliestOpen < viewStart) {
      viewStart = Math.max(0, Math.floor(earliestOpen / 120) * 120);
    }
  }
  if (endMin !== null && endMin > viewEnd) {
    viewEnd = Math.min(1800, Math.ceil(endMin / 120) * 120);
  }
  const viewSpan = Math.max(240, viewEnd - viewStart);

  const toPct = (m: number) => ((m - viewStart) / viewSpan) * 100;
  const clampPct = (v: number) => Math.max(0, Math.min(100, v));

  // Build open-hours safe zone segment(s) across all openSlots
  const openBands: Array<{ left: number; width: number }> = [];
  if (!isTransport && !is24h && parsedSlots.length > 0) {
    const pushBand = (a: number, b: number) => {
      const l = clampPct(toPct(a));
      const r = clampPct(toPct(b));
      if (r - l > 0.5) openBands.push({ left: l, width: r - l });
    };
    for (const slot of parsedSlots) {
      if (slot.end > slot.start) {
        pushBand(slot.start, slot.end);
      } else if (slot.end < slot.start) {
        pushBand(slot.start, 1440 + slot.end);
        pushBand(0, slot.end);
      }
    }
  }

  // Crisp evenly spaced 6-hour ruler ticks (e.g. 06:00 · 12:00 · 18:00 · 24:00) with edge guard so labels never collide
  const tickStep = 360;
  const firstTick = Math.ceil(viewStart / tickStep) * tickStep;
  const ticks: number[] = [];
  for (let t = firstTick; t <= viewEnd; t += tickStep) {
    const pct = toPct(t);
    if (pct < 18 || pct > 82) continue;
    ticks.push(t);
  }

  const startDrag = (
    e: React.PointerEvent,
    mode: 'move' | 'resize-start' | 'resize-end',
  ) => {
    if (startMin === null || !trackRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    const rect = trackRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
    dragRef.current = {
      pointerId: e.pointerId,
      mode,
      originX: e.clientX,
      trackW: rect.width,
      origStart: startMin,
      origDur: effectiveDur,
    };
    setDragMode(mode);
  };

  const handleDragMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dxPx = e.clientX - d.originX;
    const deltaMin = snapToStep((dxPx / d.trackW) * viewSpan);

    if (d.mode === 'move') {
      const nextStart = Math.max(0, Math.min(1425, d.origStart + deltaMin));
      if (nextStart !== startMin) {
        onChangeSlot(nextStart, d.origDur);
      }
      return;
    }

    if (d.mode === 'resize-end') {
      const nextDur = Math.max(15, Math.min(720, d.origDur + deltaMin));
      if (nextDur !== effectiveDur) {
        onChangeSlot(d.origStart, nextDur);
      }
      return;
    }

    if (d.mode === 'resize-start') {
      const origEnd = d.origStart + d.origDur;
      const nextStart = Math.max(0, Math.min(origEnd - 15, d.origStart + deltaMin));
      const nextDur = Math.max(15, Math.min(720, origEnd - nextStart));
      if (nextStart !== startMin || nextDur !== effectiveDur) {
        onChangeSlot(nextStart, nextDur);
      }
    }
  };

  const finishDrag = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    if ((e.currentTarget as HTMLElement).hasPointerCapture?.(e.pointerId)) {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
    setDragMode('none');
  };

  const handleTrackClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!trackRef.current) return;
    if ((e.target as Element).closest('.sw-itp-scrub-block')) return;
    const rect = trackRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const clickedMin = snapToStep(viewStart + ratio * viewSpan);
    const clampedStart = Math.max(0, Math.min(1425, clickedMin));
    onChangeSlot(clampedStart, effectiveDur);
  };

  const blockLeft = startMin !== null ? clampPct(toPct(startMin)) : 0;
  const blockRight = endMin !== null ? clampPct(toPct(endMin)) : 0;
  const blockWidth = Math.max(blockRight - blockLeft, 4.5);

  const blockState = hasConflict ? 'conflict' : hasBizWarn ? 'warn' : 'normal';
  const canNudge = startMin !== null;
  const showSnapAfterPrev = Boolean(
    onSnapAfterPrev &&
      prevEndClock &&
      (startMin === null || minToTime(startMin) !== prevEndClock),
  );

  return (
    <div className="sw-itp-scrubber">
      <div
        ref={trackRef}
        className="sw-itp-scrub-track"
        data-has-open-band={openBands.length > 0 ? 'true' : undefined}
        data-dragging={dragMode !== 'none' ? 'true' : undefined}
        title="点击或拖动色块调整时段"
        onClick={handleTrackClick}
      >
        {/* Business Hours Safe Zone */}
        {openBands.map((band, idx) => (
          <span
            key={idx}
            className="sw-itp-scrub-open"
            style={{ left: `${band.left}%`, width: `${band.width}%` }}
            aria-hidden="true"
          />
        ))}

        {/* Sibling Stops Ghost Blocks */}
        {siblings.map((sib) => {
          const l = clampPct(toPct(sib.startMin));
          const r = clampPct(toPct(sib.endMin));
          if (r - l <= 0.4) return null;
          return (
            <span
              key={sib.id}
              className="sw-itp-scrub-ghost"
              style={{ left: `${l}%`, width: `${Math.max(r - l, 1.5)}%` }}
              title={`${sib.name}（${minToTime(sib.startMin % 1440)}–${minToTime(sib.endMin % 1440)}）`}
              aria-hidden="true"
            />
          );
        })}

        {/* Draggable & Resizable Active Slot Block */}
        {startMin !== null && (
          <div
            className="sw-itp-scrub-block"
            data-state={blockState}
            data-dragging={dragMode !== 'none' ? 'true' : undefined}
            style={{
              left: `${Math.min(blockLeft, 100 - blockWidth)}%`,
              width: `${blockWidth}%`,
            }}
            role="slider"
            aria-label="拖动调整计划时段"
            aria-valuemin={0}
            aria-valuemax={1425}
            aria-valuenow={startMin}
            aria-valuetext={`${minToTime(startMin)}，时长 ${formatDuration(effectiveDur)}`}
            tabIndex={0}
            onPointerDown={(e) => startDrag(e, 'move')}
            onPointerMove={handleDragMove}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') {
                e.preventDefault();
                onNudge(-15);
              } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                onNudge(15);
              }
            }}
          >
            <span
              className="sw-itp-scrub-grip sw-itp-scrub-grip--left"
              aria-hidden="true"
              onPointerDown={(e) => startDrag(e, 'resize-start')}
              onPointerMove={handleDragMove}
              onPointerUp={finishDrag}
              onPointerCancel={finishDrag}
            />
            <span
              className="sw-itp-scrub-grip sw-itp-scrub-grip--right"
              aria-hidden="true"
              onPointerDown={(e) => startDrag(e, 'resize-end')}
              onPointerMove={handleDragMove}
              onPointerUp={finishDrag}
              onPointerCancel={finishDrag}
            />
          </div>
        )}
      </div>

      {/* Crisp Time Ruler Labels */}
      <div className="sw-itp-scrub-ruler tabular-nums" aria-hidden="true">
        <span>{minToTime(viewStart % 1440)}</span>
        {ticks.map((t) => (
          <span key={t} style={{ left: `${toPct(t)}%` }} className="sw-itp-scrub-tick">
            {minToTime(t % 1440)}
          </span>
        ))}
        <span>{viewEnd === 1440 ? '24:00' : `${minToTime(viewEnd % 1440)} +1`}</span>
      </div>

      {/* Natural Chinese Quick-Nudge & Smart-Snap Controls */}
      <div className="sw-itp-nudge-bar">
        <button
          type="button"
          className="sw-itp-nudge-btn tabular-nums"
          disabled={!canNudge}
          onClick={() => onNudge(-15)}
          aria-label="整体提前 15 分钟"
        >
          <ChevronLeft className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
          <span>提前 15m</span>
        </button>

        {showSnapAfterPrev ? (
          <button
            type="button"
            className="sw-itp-snap-btn tabular-nums"
            onClick={onSnapAfterPrev}
            title={`从上一站结束时间 ${prevEndClock} 紧接开始`}
          >
            紧接上一站 {prevEndClock}
          </button>
        ) : (
          <span className="sw-itp-scrub-hint">
            {startMin === null ? '点选时间轴安排' : '拖动色块微调'}
          </span>
        )}

        <button
          type="button"
          className="sw-itp-nudge-btn tabular-nums"
          disabled={!canNudge}
          onClick={() => onNudge(15)}
          aria-label="整体推迟 15 分钟"
        >
          <span>推迟 15m</span>
          <ChevronRight className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

const InlineTimeEditorButton: React.FC<{
  item: GuideItem;
  days: Day[];
  startDate: string;
  dayIndex: number;
  siblings: SiblingGhostSlot[];
  prevEndClock: string | null;
  externalOpenSeq?: number;
  onSaveTimes: (patch: {
    arrivalTime: string;
    departureTime: string;
    suggestedDurationMin: number | null;
    openStart?: string;
    openEnd?: string;
    openSlots?: TimeSlot[];
    closedDays?: number[];
  }) => void;
  onMoveToDay?: (targetDayId: string) => void;
}> = ({
  item,
  days,
  startDate,
  dayIndex,
  siblings,
  prevEndClock,
  externalOpenSeq = 0,
  onSaveTimes,
  onMoveToDay,
}) => {
  const [open, setOpen] = useState(false);
  const [arr, setArr] = useState(item.arrivalTime);
  const [dep, setDep] = useState(item.departureTime);
  const [dur, setDur] = useState(item.suggestedDurationMin);
  const [draftOpenStart, setDraftOpenStart] = useState(item.openStart);
  const [draftOpenEnd, setDraftOpenEnd] = useState(item.openEnd);
  const [draftOpenSlots, setDraftOpenSlots] = useState<TimeSlot[]>(() =>
    getNormalizedOpenSlots(item),
  );
  const [draftClosedDays, setDraftClosedDays] = useState<number[]>(
    normalizeClosedDays(item.closedDays),
  );
  const [bizOpen, setBizOpen] = useState(false);
  const [endTimeOpenSeq, setEndTimeOpenSeq] = useState(0);

  const resetDraftFromItem = () => {
    setArr(item.arrivalTime);
    setDep(item.departureTime);
    setDur(item.suggestedDurationMin);
    setDraftOpenStart(item.openStart);
    setDraftOpenEnd(item.openEnd);
    setDraftOpenSlots(getNormalizedOpenSlots(item));
    setDraftClosedDays(normalizeClosedDays(item.closedDays));
    setBizOpen(false);
  };

  useEffect(() => {
    if (externalOpenSeq > 0) {
      resetDraftFromItem();
      setOpen(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalOpenSeq]);

  const isTransport = item.category === 'transport';
  const transportSpan = isTransport ? getTransportSpanInfo(item, days) : null;
  const transportTz = isTransport
    ? getTransportTimezoneSummary(item.mainLocation, item.destinationLocation, startDate)
    : null;
  const isCrossTzTransport = Boolean(transportTz?.isCrossTimezone);
  const isFlight = isFlightLikeTransport(item, isCrossTzTransport);
  const singleLocTz = resolveLocationTimezone(item.mainLocation);
  const singleTzHint = buildTimePickerTimezoneHint(singleLocTz, startDate, false);
  const startTimeTzHint = isCrossTzTransport
    ? buildTimePickerTimezoneHint(transportTz!.originTz, startDate, true)
    : singleTzHint;
  const endTimeTzHint = isCrossTzTransport
    ? buildTimePickerTimezoneHint(transportTz!.destTz, startDate, true)
    : singleTzHint;

  const linkedTzOpts = {
    originOffsetMin: isCrossTzTransport ? transportTz!.originOffsetMin : null,
    destOffsetMin: isCrossTzTransport ? transportTz!.destOffsetMin : null,
    allowOvernight: true,
    explicitDayDiff: transportSpan?.dayDiff ?? null,
  };

  const arrM = timeToMin(arr);
  const depM = timeToMin(dep);
  const elapsedEval = computeCrossTzElapsed({
    startMin: arrM,
    endMin: depM,
    originOffsetMin: isCrossTzTransport ? transportTz!.originOffsetMin : null,
    destOffsetMin: isCrossTzTransport ? transportTz!.destOffsetMin : null,
    allowOvernight: true,
    explicitDayDiff: transportSpan?.dayDiff ?? null,
  });
  const invalidOrder = elapsedEval.invalid;

  const startLabel = isTransport ? '出发时间' : '到达时间';
  const endLabel = isTransport ? '抵达时间' : '离开时间';
  const startMicro = isTransport ? '出发' : '到达';
  const endMicro = isTransport ? '抵达' : '离开';
  const durLabel = isTransport ? (isCrossTzTransport ? '耗时' : '车程') : '停留';

  const savedElapsed = computeCrossTzElapsed({
    startMin: timeToMin(item.arrivalTime),
    endMin: timeToMin(item.departureTime),
    originOffsetMin: isCrossTzTransport ? transportTz!.originOffsetMin : null,
    destOffsetMin: isCrossTzTransport ? transportTz!.destOffsetMin : null,
    allowOvernight: true,
    explicitDayDiff: transportSpan?.dayDiff ?? null,
  });

  const scheduledDow = getDayOfWeekForDayIndex(startDate, dayIndex);
  const previewClosedWarn = checkClosedOnScheduledDay(
    { category: item.category, closedDays: draftClosedDays },
    startDate,
    dayIndex,
    { detail: true, dayLabel: `Day ${dayIndex + 1}` },
  );
  const previewBizWarn = !invalidOrder
    ? checkOutsideBusinessHours(
        {
          category: item.category,
          arrivalTime: arr,
          departureTime: dep,
          openStart: draftOpenStart,
          openEnd: draftOpenEnd,
          openSlots: draftOpenSlots,
        },
        { detail: true },
      )
    : null;

  const previewOverlapWithSibling = (() => {
    if (arrM === null) return false;
    const myDur = dur && dur > 0 ? dur : 60;
    const myEnd = arrM + myDur;
    return siblings.some((s) => arrM < s.endMin && s.startMin < myEnd);
  })();

  const syncOpen = () => {
    resetDraftFromItem();
    setOpen((p) => !p);
  };

  const hasTime = Boolean(item.arrivalTime || item.departureTime);
  const hasDraftValues = Boolean(arr || dep || dur);

  const handleNudge = (deltaMin: number) => {
    const shiftClock = (m: number | null) =>
      m === null ? '' : minToTime(((m + deltaMin) % 1440 + 1440) % 1440);
    setArr(shiftClock(arrM));
    setDep(shiftClock(depM));
  };

  const handleScrubSlot = (nextStartMin: number, nextDurMin: number) => {
    const startClock = minToTime(((nextStartMin % 1440) + 1440) % 1440);
    const linked = computeLinkedTimes(
      { arrivalTime: startClock, departureTime: '', suggestedDurationMin: nextDurMin },
      'duration',
      linkedTzOpts,
    );
    setArr(linked.arrivalTime);
    setDep(linked.departureTime);
    setDur(linked.suggestedDurationMin);
  };

  const handleSnapAfterPrev = () => {
    if (!prevEndClock) return;
    const useDur = dur && dur > 0 ? dur : 60;
    const linked = computeLinkedTimes(
      { arrivalTime: prevEndClock, departureTime: '', suggestedDurationMin: useDur },
      'duration',
      linkedTzOpts,
    );
    setArr(linked.arrivalTime);
    setDep(linked.departureTime);
    setDur(linked.suggestedDurationMin);
  };

  const draftClosedShort = formatClosedDaysShort(draftClosedDays, item.category);
  const draftOpenSummary = formatOpenHoursSummary(
    { openStart: draftOpenStart, openEnd: draftOpenEnd, openSlots: draftOpenSlots },
    item.category,
  );
  const openHoursRefLabel = (() => {
    if (isTransport) return '';
    if (item.category === 'stay') {
      if (!draftOpenStart) return '';
      const endPart =
        draftOpenEnd && draftOpenEnd !== '23:59' && draftOpenEnd !== '24:00'
          ? `–${draftOpenEnd}`
          : '';
      return `入住 ${draftOpenStart}${endPart}`;
    }
    const base = draftOpenSummary
      ? isOpenHours24h({ openStart: draftOpenStart, openEnd: draftOpenEnd, openSlots: draftOpenSlots })
        ? draftOpenSummary
        : `${item.category === 'attraction' ? '开放' : '营业'} ${draftOpenSummary}`
      : '';
    if (base && draftClosedShort) return `${base} · ${draftClosedShort}`;
    if (base) return base;
    if (draftClosedShort) return draftClosedShort;
    return '';
  })();

  const isDraft24h = Boolean(
    !isTransport &&
      item.category !== 'stay' &&
      isOpenHours24h({ openStart: draftOpenStart, openEnd: draftOpenEnd, openSlots: draftOpenSlots }),
  );

  const stageDurationText = dur && dur > 0 ? formatDuration(dur) : '';

  return (
    <BePopover
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom-start"
      zIndex={600}
      role="dialog"
      label={`调整 ${item.name} 时间`}
      content={() => (
        <div onClick={(e) => e.stopPropagation()} className="sw-itp-popover">
          {/* Clean Uncluttered Header: Title + Quiet Inline Timezone */}
          <div className="sw-itp-head sw-itp-head--inline">
            <span className="sw-itp-title">{isTransport ? '调整行程' : '调整时段'}</span>
            {!isCrossTzTransport && singleLocTz && singleTzHint && (
              <span className="sw-itp-tz tabular-nums">
                {singleTzHint.city && <span>{singleTzHint.city}</span>}
                {singleTzHint.gmt && <span className="sw-itp-tz-gmt">{singleTzHint.gmt}</span>}
              </span>
            )}
          </div>

          {/* Hero Dual-Endpoint Timepiece Stage */}
          <div className="sw-itp-stage" data-invalid={invalidOrder ? 'true' : undefined}>
            <MinuteTimePickerPopup
              value={arr}
              placeholder={startMicro}
              ariaLabel={`修改${startLabel}`}
              invalid={invalidOrder}
              timezoneHint={startTimeTzHint}
              triggerVariant="endpoint"
              endpointAlign="start"
              endpointSub={
                isCrossTzTransport && transportTz ? (
                  <span className="sw-tz-micro-tag tabular-nums">
                    {transportTz.originCity && (
                      <span className="sw-tz-city">{transportTz.originCity}</span>
                    )}
                    <span className="sw-tz-gmt">{transportTz.originGmt}</span>
                  </span>
                ) : (
                  <span className="sw-itp-ep-label">{startMicro}</span>
                )
              }
              onConfirmComplete={() => setEndTimeOpenSeq((s) => s + 1)}
              onChange={(nextArr) => {
                const linked = computeLinkedTimes(
                  { arrivalTime: nextArr, departureTime: dep, suggestedDurationMin: dur },
                  'arrival',
                  linkedTzOpts,
                );
                setArr(linked.arrivalTime);
                setDep(linked.departureTime);
                setDur(linked.suggestedDurationMin);
              }}
            />

            <div className="sw-itp-bridge" aria-hidden="true">
              <span className="sw-itp-bridge-line" />
              <span className="sw-itp-dur-pill tabular-nums">
                {isTransport ? (
                  isFlight ? (
                    <Plane className="size-3 shrink-0 opacity-65" />
                  ) : (
                    <TrainFront className="size-3 shrink-0 opacity-65" />
                  )
                ) : null}
                <span>{stageDurationText || (isTransport ? '→' : '–')}</span>
                {isTransport && stageDurationText && (
                  <ArrowRight className="size-2.5 shrink-0 opacity-55" />
                )}
              </span>
              <span className="sw-itp-bridge-line" />
            </div>

            <MinuteTimePickerPopup
              value={dep}
              placeholder={endMicro}
              ariaLabel={`修改${endLabel}`}
              invalid={invalidOrder}
              timezoneHint={endTimeTzHint}
              triggerVariant="endpoint"
              endpointAlign="end"
              externalOpenSeq={endTimeOpenSeq}
              endpointBadge={
                elapsedEval.dayOffset > 0 ? (
                  <span className="sw-tz-day-offset tabular-nums">
                    +{elapsedEval.dayOffset}
                  </span>
                ) : undefined
              }
              endpointSub={
                isCrossTzTransport && transportTz ? (
                  <span className="sw-tz-micro-tag tabular-nums">
                    {transportTz.destCity && (
                      <span className="sw-tz-city">{transportTz.destCity}</span>
                    )}
                    <span className="sw-tz-gmt">{transportTz.destGmt}</span>
                  </span>
                ) : (
                  <span className="sw-itp-ep-label">{endMicro}</span>
                )
              }
              onChange={(nextDep) => {
                const linked = computeLinkedTimes(
                  { arrivalTime: arr, departureTime: nextDep, suggestedDurationMin: dur },
                  'departure',
                  linkedTzOpts,
                );
                setArr(linked.arrivalTime);
                setDep(linked.departureTime);
                setDur(linked.suggestedDurationMin);
              }}
            />
          </div>

          {/* Direct-Manipulation Visual Day-Timeline Scrubber + Natural 提前 / 推迟 Controls */}
          <InteractiveSlotScrubber
            startMin={arrM}
            durationMin={dur}
            openSlots={getNormalizedOpenSlots({
              openStart: draftOpenStart,
              openEnd: draftOpenEnd,
              openSlots: draftOpenSlots,
            })}
            is24h={isDraft24h}
            isTransport={isTransport}
            siblings={siblings}
            hasConflict={previewOverlapWithSibling || Boolean(previewClosedWarn)}
            hasBizWarn={Boolean(previewBizWarn)}
            prevEndClock={!isCrossTzTransport ? prevEndClock : null}
            onChangeSlot={handleScrubSlot}
            onNudge={handleNudge}
            onSnapAfterPrev={!isCrossTzTransport ? handleSnapAfterPrev : undefined}
          />

          {/* Compact Duration Presets Rail */}
          <div className="sw-itp-control-row">
            <span className="sw-itp-row-label">{durLabel}</span>
            <div className="sw-itp-seg-rail sw-itp-seg-rail--5" role="group" aria-label={`快捷选择${durLabel}`}>
              {(isTransport ? TRANSPORT_DURATION_PRESETS : POI_DURATION_PRESETS).map((p) => (
                <button
                  key={p.min}
                  type="button"
                  className="sw-itp-seg-btn tabular-nums"
                  aria-pressed={dur === p.min}
                  onClick={() => {
                    const linked = computeLinkedTimes(
                      { arrivalTime: arr, departureTime: dep, suggestedDurationMin: p.min },
                      'duration',
                      linkedTzOpts,
                    );
                    setArr(linked.arrivalTime);
                    setDep(linked.departureTime);
                    setDur(linked.suggestedDurationMin);
                  }}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* Full-Width Business Hours Disclosure Row (Never Truncated, Zero Duplication When Expanded) */}
          {!isTransport && (
            <div
              className="sw-itp-biz-disclosure"
              data-open={bizOpen ? 'true' : undefined}
              data-warn={previewClosedWarn || previewBizWarn ? 'true' : undefined}
            >
              {!bizOpen ? (
                <button
                  type="button"
                  className="sw-itp-biz-row-btn tabular-nums"
                  aria-expanded={false}
                  onClick={() => setBizOpen(true)}
                >
                  <span className="sw-itp-biz-row-main">
                    <span className="sw-itp-biz-icon" aria-hidden="true">
                      {item.category === 'attraction' ? (
                        <Landmark className="size-3.5" />
                      ) : item.category === 'food' ? (
                        <Utensils className="size-3.5" />
                      ) : (
                        <Store className="size-3.5" />
                      )}
                    </span>
                    <span className="sw-itp-biz-row-text" data-empty={!openHoursRefLabel ? 'true' : undefined}>
                      {openHoursRefLabel ||
                        (item.category === 'attraction' ? '设置开放时间与闭馆日' : '设置营业时间与休息日')}
                    </span>
                  </span>
                  <span className="sw-itp-biz-row-toggle">
                    <span>{openHoursRefLabel ? '修改' : '设置'}</span>
                    <ChevronDown className="size-3.5 shrink-0" aria-hidden="true" />
                  </span>
                </button>
              ) : (
                <div className="sw-itp-biz-expanded">
                  <OpenHoursQuickEditor
                    category={item.category}
                    openStart={draftOpenStart}
                    openEnd={draftOpenEnd}
                    openSlots={draftOpenSlots}
                    closedDays={draftClosedDays}
                    scheduledDayOfWeek={scheduledDow}
                    timezoneHint={singleTzHint}
                    layout="panel"
                    onChange={({
                      openStart: nextStart,
                      openEnd: nextEnd,
                      openSlots: nextSlots,
                      closedDays: nextClosed,
                    }) => {
                      setDraftOpenStart(nextStart);
                      setDraftOpenEnd(nextEnd);
                      setDraftOpenSlots(nextSlots);
                      setDraftClosedDays(nextClosed);
                    }}
                  />
                  <button
                    type="button"
                    className="sw-itp-biz-collapse-link"
                    onClick={() => setBizOpen(false)}
                  >
                    <span>收起</span>
                    <ChevronDown className="size-3 rotate-180" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          )}

          {invalidOrder && (
            <div className="sw-doc-field-note sw-doc-field-note--tight" data-tone="error" role="alert">
              <AlertCircle className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden="true" />
              <span>{isTransport ? '抵达时间不能与出发相同' : '离开时间不能与到达相同'}</span>
            </div>
          )}

          {previewClosedWarn && (
            <div
              className="sw-closed-advisory sw-closed-advisory--compact sw-closed-advisory--soft"
              role="alert"
            >
              <span className="sw-closed-advisory-icon" aria-hidden="true">
                <CalendarOff className="size-3.5" strokeWidth={1.9} />
              </span>
              <span className="sw-closed-advisory-text">{previewClosedWarn}</span>
            </div>
          )}

          {!previewClosedWarn && previewBizWarn && (
            <div
              className="sw-closed-advisory sw-closed-advisory--compact sw-closed-advisory--soft"
              role="status"
            >
              <span className="sw-closed-advisory-icon" aria-hidden="true">
                <Clock className="size-3.5" strokeWidth={1.85} />
              </span>
              <span className="sw-closed-advisory-text">{previewBizWarn}</span>
            </div>
          )}

          <div className="sw-itp-footer">
            <div>
              {hasDraftValues && (
                <button
                  type="button"
                  className="sw-itp-foot-clear"
                  onClick={() => {
                    setArr('');
                    setDep('');
                    setDur(null);
                  }}
                >
                  清空时段
                </button>
              )}
            </div>
            <div className="sw-itp-foot-actions">
              <button
                type="button"
                className="sw-itp-foot-cancel"
                onClick={() => setOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="sw-itp-foot-confirm"
                disabled={invalidOrder}
                onClick={() => {
                  const origClosed = normalizeClosedDays(item.closedDays);
                  const closedChanged =
                    origClosed.length !== draftClosedDays.length ||
                    origClosed.some((d, i) => d !== draftClosedDays[i]);
                  const origOpenSynced = syncOpenHoursFields(getNormalizedOpenSlots(item));
                  const nextOpenSynced = syncOpenHoursFields(
                    draftOpenSlots.length > 0
                      ? draftOpenSlots
                      : draftOpenStart || draftOpenEnd
                        ? [{ start: draftOpenStart, end: draftOpenEnd }]
                        : [],
                  );
                  const openChanged =
                    JSON.stringify(origOpenSynced) !== JSON.stringify(nextOpenSynced);
                  onSaveTimes({
                    arrivalTime: arr,
                    departureTime: dep,
                    suggestedDurationMin: dur,
                    ...(openChanged
                      ? {
                          openStart: nextOpenSynced.openStart,
                          openEnd: nextOpenSynced.openEnd,
                          openSlots: nextOpenSynced.openSlots,
                        }
                      : {}),
                    ...(closedChanged ? { closedDays: draftClosedDays } : {}),
                  });
                  setOpen(false);
                }}
              >
                确定
              </button>
            </div>
          </div>
        </div>
      )}
      trigger={(triggerProps) => (
        <button
          {...triggerProps}
          type="button"
          className="sw-stop-time-trigger"
          data-empty={!hasTime ? 'true' : undefined}
          data-open={open ? 'true' : undefined}
          aria-expanded={open}
          aria-label={
            hasTime
              ? `调整 ${item.name} 计划时段：${item.arrivalTime || '待定'} 至 ${item.departureTime || '待定'}`
              : `为 ${item.name} 添加计划时段`
          }
          onClick={(e) => {
            e.stopPropagation();
            syncOpen();
          }}
        >
          <span className="sw-stop-time-clock" aria-hidden="true">
            <Clock className="size-3.5" />
          </span>
          <span className={hasTime ? 'sw-mono-time' : 'tabular-nums'}>
            {hasTime
              ? `${item.arrivalTime || '待定'} ${isTransport ? '→' : '–'} ${item.departureTime || '待定'}`
              : '添加时间'}
          </span>
          {hasTime && savedElapsed.dayOffset > 0 && (
            <span className="sw-tz-day-offset tabular-nums">+{savedElapsed.dayOffset}</span>
          )}
        </button>
      )}
    />
  );
};

const StayInlineTimeEditorButton: React.FC<{
  item: GuideItem;
  stayRole: StayDayRole;
  startDate: string;
  externalOpenSeq?: number;
  onSaveStayTimes: (
    patch: Partial<Pick<GuideItem, 'arrivalTime' | 'departureTime' | 'openStart' | 'openEnd'>>,
  ) => void;
}> = ({ item, stayRole, startDate, externalOpenSeq = 0, onSaveStayTimes }) => {
  const isCheckout = stayRole === 'checkout';
  const currentClock = isCheckout ? item.departureTime || '' : item.arrivalTime || '';
  const policyClock = isCheckout ? item.checkOutTime || '' : item.checkInTime || '';
  const [open, setOpen] = useState(false);
  const [clockVal, setClockVal] = useState(currentClock);
  const [draftOpenStart, setDraftOpenStart] = useState(item.openStart || '00:00');
  const [draftOpenEnd, setDraftOpenEnd] = useState(item.openEnd || '00:00');
  const [recOpen, setRecOpen] = useState(false);
  const lastExtSeqRef = useRef(externalOpenSeq);

  const singleLocTz = resolveLocationTimezone(item.mainLocation);
  const singleTzHint = buildTimePickerTimezoneHint(singleLocTz, startDate, false);

  const syncOpen = () => {
    setClockVal(currentClock);
    setDraftOpenStart(item.openStart || '00:00');
    setDraftOpenEnd(item.openEnd || '00:00');
    setRecOpen(false);
    setOpen((p) => !p);
  };

  useEffect(() => {
    if (externalOpenSeq > lastExtSeqRef.current) {
      lastExtSeqRef.current = externalOpenSeq;
      setClockVal(currentClock);
      setDraftOpenStart(item.openStart || '00:00');
      setDraftOpenEnd(item.openEnd || '00:00');
      setRecOpen(false);
      setOpen(true);
    }
  }, [externalOpenSeq, currentClock, item.openStart, item.openEnd]);

  const previewAdvisory = checkStayTimeAdvisory(
    {
      category: 'stay',
      openStart: draftOpenStart,
      openEnd: draftOpenEnd,
      checkInTime: item.checkInTime,
      checkOutTime: item.checkOutTime,
    },
    clockVal,
    stayRole,
  );
  const recLabel = formatStayReceptionLabel({ openStart: draftOpenStart, openEnd: draftOpenEnd });
  const isRec24h = isStayReception24h({ openStart: draftOpenStart, openEnd: draftOpenEnd });
  const fieldLabel = isCheckout ? '办理退房' : '办理入住';
  const presets = isCheckout
    ? ['09:30', '10:00', '10:30', '11:00']
    : ['14:00', '15:00', '16:00', '17:00'];

  const handleStepClock = (deltaMin: number) => {
    const curMin = timeToMin(clockVal);
    if (curMin === null) {
      const baseMin = timeToMin(policyClock) ?? (isCheckout ? 630 : 900);
      setClockVal(minToTime(((baseMin + deltaMin) % 1440 + 1440) % 1440));
      return;
    }
    setClockVal(minToTime(((curMin + deltaMin) % 1440 + 1440) % 1440));
  };

  return (
    <BePopover
      isOpen={open}
      onClose={() => setOpen(false)}
      placement="bottom-start"
      zIndex={600}
      role="dialog"
      label={`调整 ${item.name} ${fieldLabel}时间`}
      content={() => (
        <div onClick={(e) => e.stopPropagation()} className="sw-itp-popover sw-itp-popover--stay">
          <div className="sw-itp-head">
            <div className="sw-itp-head-left">
              <span className="sw-itp-title">{fieldLabel}</span>
              {singleLocTz && singleTzHint && (
                <span className="sw-itp-tz tabular-nums">
                  {singleTzHint.city && <span>{singleTzHint.city}</span>}
                  {singleTzHint.gmt && <span className="sw-itp-tz-gmt">{singleTzHint.gmt}</span>}
                </span>
              )}
            </div>
            <button
              type="button"
              className="sw-itp-biz-btn tabular-nums"
              data-open={recOpen ? 'true' : undefined}
              data-warn={previewAdvisory?.kind === 'reception' ? 'true' : undefined}
              data-allday={isRec24h ? 'true' : undefined}
              aria-expanded={recOpen}
              onClick={() => setRecOpen((p) => !p)}
            >
              <span className="sw-itp-biz-icon" aria-hidden="true">
                <BedDouble className="size-3" />
              </span>
              <span>{recLabel || '24h 接待'}</span>
              <ChevronDown className="sw-itp-biz-chevron size-3 shrink-0" aria-hidden="true" />
            </button>
          </div>

          {/* Focused Hero Clock Stage */}
          <div
            className="sw-stay-clock-stage"
            data-tone={previewAdvisory ? previewAdvisory.severity : 'normal'}
          >
            <div className="sw-stay-clock-hero">
              <button
                type="button"
                className="sw-stay-step-btn"
                aria-label="提前 15 分钟"
                title="提前 15 分钟"
                onClick={() => handleStepClock(-15)}
              >
                <ChevronLeft className="size-4" strokeWidth={2} aria-hidden="true" />
              </button>

              <div className="sw-stay-hero-dial">
                <MinuteTimePickerPopup
                  value={clockVal}
                  placeholder="选择时间"
                  ariaLabel={`修改${fieldLabel}时间`}
                  timezoneHint={singleTzHint}
                  triggerVariant="endpoint"
                  onChange={setClockVal}
                />
              </div>

              <button
                type="button"
                className="sw-stay-step-btn"
                aria-label="推迟 15 分钟"
                title="推迟 15 分钟"
                onClick={() => handleStepClock(15)}
              >
                <ChevronRight className="size-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>

            {previewAdvisory ? (
              <div
                className="sw-stay-stage-caption"
                data-tone={previewAdvisory.severity}
                role="status"
              >
                {previewAdvisory.severity === 'info' ? (
                  <Info className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                ) : (
                  <AlertTriangle className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                )}
                <span>{previewAdvisory.detail}</span>
              </div>
            ) : policyClock ? (
              <div className="sw-stay-stage-caption tabular-nums" data-tone="muted">
                <span>
                  {isCheckout ? `最晚退房 ${policyClock}` : `最早入住 ${policyClock}`}
                </span>
              </div>
            ) : null}
          </div>

          {/* Clean Equal-Width 4-Column Quick Presets */}
          <div className="sw-stay-preset-grid" role="group" aria-label="快捷时间">
            {presets.map((preset) => (
              <button
                key={preset}
                type="button"
                className="sw-stay-preset-btn tabular-nums"
                aria-pressed={clockVal === preset}
                onClick={() => setClockVal(preset)}
              >
                {preset}
              </button>
            ))}
          </div>

          {recOpen && (
            <div className="mt-2">
              <OpenHoursQuickEditor
                category="stay"
                openStart={draftOpenStart}
                openEnd={draftOpenEnd}
                timezoneHint={singleTzHint}
                layout="panel"
                onChange={({ openStart: ns, openEnd: ne }) => {
                  setDraftOpenStart(ns);
                  setDraftOpenEnd(ne);
                }}
              />
            </div>
          )}

          <div className="sw-itp-footer mt-3">
            <div>
              {clockVal && (
                <button
                  type="button"
                  className="sw-itp-foot-clear"
                  onClick={() => setClockVal('')}
                >
                  清空
                </button>
              )}
            </div>
            <div className="sw-itp-foot-actions">
              <button
                type="button"
                className="sw-itp-foot-cancel"
                onClick={() => setOpen(false)}
              >
                取消
              </button>
              <button
                type="button"
                className="sw-itp-foot-confirm"
                onClick={() => {
                  const openChanged =
                    draftOpenStart !== item.openStart || draftOpenEnd !== item.openEnd;
                  onSaveStayTimes({
                    ...(isCheckout ? { departureTime: clockVal } : { arrivalTime: clockVal }),
                    ...(openChanged
                      ? { openStart: draftOpenStart, openEnd: draftOpenEnd }
                      : {}),
                  });
                  setOpen(false);
                }}
              >
                确定
              </button>
            </div>
          </div>
        </div>
      )}
      trigger={(triggerProps) => (
        <button
          {...triggerProps}
          type="button"
          className="sw-stop-time-trigger"
          data-empty={!currentClock ? 'true' : undefined}
          data-open={open ? 'true' : undefined}
          aria-expanded={open}
          aria-label={
            currentClock
              ? `调整 ${item.name} ${fieldLabel}：${currentClock}`
              : `设置 ${item.name} ${fieldLabel}时间`
          }
          onClick={(e) => {
            e.stopPropagation();
            syncOpen();
          }}
        >
          <span className="sw-stop-time-clock" aria-hidden="true">
            {isCheckout ? (
              <LogOut className="size-3.5" strokeWidth={1.9} />
            ) : (
              <LogIn className="size-3.5" strokeWidth={1.9} />
            )}
          </span>
          <span className={currentClock ? 'sw-mono-time' : 'tabular-nums'}>
            {currentClock || (isCheckout ? '设退房时间' : '设入住时间')}
          </span>
        </button>
      )}
    />
  );
};

export const ScheduleTimeline: React.FC<Props> = ({
  dayLabel,
  dayIndex,
  days,
  startDate,
  timedEntries,
  untimedEntries,
  stayingEntries,
  mediaMap,
  highlightedItemId,
  beaconItemId = null,
  onSelectStop,
  onUpdateInlineItem,
  onToggleTodoBlock,
  onLocateItem,
  onSwapBackupToMain,
  onMoveItemToDay,
  onUnscheduleItem,
  onOpenFullEdit,
  onOpenReaderSheet,
  onOpenLightbox,
  onPreviewLocation,
  onOpenEnqueuePopup,
}) => {
  const [backupPopoverItemId, setBackupPopoverItemId] = useState<string | null>(null);

  if (
    timedEntries.length === 0 &&
    untimedEntries.length === 0 &&
    stayingEntries.length === 0
  ) {
    const ghostHours = ['09:00', '12:00', '15:00', '18:00', '21:00'];
    return (
      <div className="sw-timeline-pane sw-empty-surface sw-timeline-empty-card">
        <div className="sw-timeline-ghost-rail" aria-hidden="true">
          <span className="sw-timeline-ghost-spine" />
          {ghostHours.map((hour, idx) => (
            <div key={hour} className="sw-timeline-ghost-mark">
              <span className="sw-timeline-ghost-hour tabular-nums">{hour}</span>
              <span
                className="sw-timeline-ghost-dot"
                data-origin={idx === 0 ? 'true' : undefined}
              />
            </div>
          ))}
        </div>
        <BeEmptyState
          title={`${dayLabel} 暂无行程`}
          description="从清单添加，或新建当天行程"
          illustration={() => <ItinerarySheetDiagram />}
          action={
            <Button variant="outline" size="sm" onClick={onOpenEnqueuePopup}>
              <Plus className="size-3.5" />
              <span>添加行程</span>
            </Button>
          }
        />
      </div>
    );
  }

  const timelineAnalysis = analyzeDayScheduleTimings(timedEntries, startDate);
  const flow = resolveDayStayAnchors(timelineAnalysis.orderedTimed, untimedEntries, stayingEntries);
  const spans = timelineAnalysis.spans;
  const timedIntervals = timelineAnalysis.intervals;
  const conflictBottomIds = timelineAnalysis.conflictBottomIds;
  const conflictTopIds = timelineAnalysis.conflictTopIds;
  const nestedOverlapByIdx = timelineAnalysis.nestedOverlapByIdx;

  const placeSeqMap = new Map<string, number>();
  let placeSeqCounter = 0;
  for (const entry of flow.timedStops) {
    if (entry.item.category !== 'transport' && entry.item.category !== 'stay') {
      placeSeqCounter += 1;
      placeSeqMap.set(entry.item.id, placeSeqCounter);
    }
  }

  const renderStopNode = (
    entry: DayScheduleEntry,
    opts: {
      isFirst: boolean;
      isLast: boolean;
      isUntimed: boolean;
      prevEndClock?: string | null;
    },
  ) => {
    const item = entry.item;
    const isStay = item.category === 'stay';
    const canHaveBackups = supportsBackupLocations(item.category);
    const canHaveRating = supportsRating(item.category);
    const stayRole = entry.stayRole;
    const staySpan = isStay ? getStaySpanInfo(item, days) : null;
    const placeSeq = placeSeqMap.get(item.id) ?? null;
    const mediaEntries = getItemDisplayMediaEntries(item, mediaMap);
    const resolvedDurMin =
      item.category === 'transport'
        ? resolveTransportDurationMin(item, days, startDate)
        : item.suggestedDurationMin;
    const durText = formatDuration(resolvedDurMin);
    const closedWarn = checkClosedOnScheduledDay(item, startDate, dayIndex);
    const closedWarnDetail = checkClosedOnScheduledDay(item, startDate, dayIndex, {
      detail: true,
      dayLabel: `Day ${dayIndex + 1}`,
    });
    const closedShortLabel = formatClosedDaysShort(item.closedDays, item.category);
    const stayAdvisory =
      isStay && stayRole
        ? checkStayTimeAdvisory(item, entry.effectiveStartTime, stayRole)
        : null;
    const bizWarn = isStay
      ? stayAdvisory?.severity === 'warn'
        ? stayAdvisory.label
        : null
      : checkOutsideBusinessHours(item);
    const bizWarnDetail = isStay
      ? stayAdvisory?.severity === 'warn'
        ? stayAdvisory.detail
        : null
      : checkOutsideBusinessHours(item, { detail: true });
    const stayInfoHint =
      isStay && stayAdvisory?.severity === 'info' ? stayAdvisory.detail : null;
    const stayPolicyCue = isStay
      ? stayRole === 'checkout'
        ? item.checkOutTime
          ? `最晚 ${item.checkOutTime}`
          : ''
        : item.checkInTime
          ? `最早 ${item.checkInTime}`
          : ''
      : '';
    const isTransport = item.category === 'transport';
    const hasMainCoords = item.mainLocation?.mode === 'coords';
    const cardBeacons: FieldSignalItem[] = [];
    if (closedWarnDetail) {
      cardBeacons.push({ icon: 'closed', message: closedWarnDetail });
    }
    if (bizWarnDetail) {
      cardBeacons.push({ icon: 'clock', message: bizWarnDetail });
    }
    if (stayInfoHint) {
      cardBeacons.push({ icon: 'info', message: stayInfoHint });
    }
    if (!hasMainCoords) {
      cardBeacons.push({
        icon: 'pin',
        message: isStay
          ? '尚未选定酒店位置，地图暂不落点'
          : isTransport
            ? '尚未选定出发地，地图暂不落点'
            : '尚未选定主地点，地图暂不落点',
      });
    }
    const hasConflictTop = !opts.isUntimed && conflictTopIds.has(item.id);
    const hasConflictBottom = !opts.isUntimed && conflictBottomIds.has(item.id);
    const closingTightMin =
      !opts.isUntimed && !closedWarn && !bizWarn
        ? computeClosingTightnessMinutes(item)
        : null;
    const isHighlighted = highlightedItemId === item.id;
    const isBeacon = beaconItemId === item.id;
    const hasOpenHours = hasAnyOpenHours(item);
    const openSummary = hasOpenHours ? formatOpenHoursSummary(item, item.category) : '';
    const is24h = isOpenHours24h(item);

    // Build sibling ghost blocks for the visual day-timeline scrubber inside InlineTimeEditorButton
    const siblingGhosts: SiblingGhostSlot[] = flow.timedStops
      .map((otherEntry, otherIdx) => ({ otherEntry, span: spans[otherIdx] }))
      .filter(({ otherEntry }) => otherEntry.item.id !== item.id)
      .map(({ otherEntry, span }) => {
        if (!span || span.startMin === null) return null;
        const clampedStart = Math.max(0, Math.min(1439, span.startMin));
        const rawEnd =
          span.endLocalMin !== null && span.endLocalMin > span.startMin
            ? span.endLocalMin
            : span.isPointAnchor
              ? clampedStart + 15
              : clampedStart + 45;
        return {
          id: otherEntry.item.id,
          name: otherEntry.item.name,
          startMin: clampedStart,
          endMin: Math.min(1440, Math.max(clampedStart + 15, rawEnd)),
        };
      })
      .filter((x): x is SiblingGhostSlot => x !== null);
    const transportTz = isTransport
      ? getTransportTimezoneSummary(item.mainLocation, item.destinationLocation, startDate)
      : null;
    const isFlight = isFlightLikeTransport(item, Boolean(transportTz?.isCrossTimezone));
    const hasTransportBothEndpoints = Boolean(
      isTransport &&
        item.mainLocation?.mode === 'coords' &&
        item.destinationLocation?.mode === 'coords',
    );
    const digest = extractStopDigest(item);
    const todoBlocks = (item.contentBlocks ?? []).filter(
      (b): b is Extract<DocBlock, { type: 'todo' }> =>
        b.type === 'todo' && Boolean(b.text.trim()),
    );
    const visibleTodos = todoBlocks.slice(0, 4);
    const hiddenTodoCount = Math.max(0, todoBlocks.length - visibleTodos.length);

    const showAddrLine = Boolean(
      hasMainCoords &&
        !hasTransportBothEndpoints &&
        item.mainLocation?.mode === 'coords' &&
        item.mainLocation.address &&
        item.mainLocation.address.trim() !== item.mainLocation.name.trim(),
    );
    const stayReceptionLabel = isStay ? formatStayReceptionLabel(item) : '';

    const handleCardClick = () => {
      onSelectStop(item.id, true);
    };

    const hasBudget = Boolean(
      entry.countsBudgetOnDay && entry.dayBudget && entry.dayBudget.amount !== null,
    );

    // Compact factual cues for the quiet detail bar (only non-todo details)
    const hasNonTodoText = Boolean(
      (item.contentBlocks ?? []).some(
        (b) =>
          (b.type === 'paragraph' ||
            b.type === 'heading' ||
            b.type === 'callout' ||
            b.type === 'bullet' ||
            b.type === 'numbered' ||
            b.type === 'quote') &&
          b.text.trim(),
      ) ||
        digest.hasTable ||
        item.note.trim(),
    );
    const detailMetaParts: string[] = [];
    if (hasNonTodoText) detailMetaParts.push('攻略笔记');
    const hasDetailSheetContent =
      detailMetaParts.length > 0 ||
      mediaEntries.length > 0 ||
      hiddenTodoCount > 0 ||
      (canHaveBackups && item.backupLocations.length > 0);

    return (
      <div
        key={item.id}
        id={`schedule-stop-${item.id}`}
        className="sw-timeline-node"
        role="listitem"
        data-first={opts.isFirst ? 'true' : undefined}
        data-last={opts.isLast ? 'true' : undefined}
        data-untimed={opts.isUntimed ? 'true' : undefined}
        data-transport={isTransport ? 'true' : undefined}
        data-conflict-top={hasConflictTop ? 'true' : undefined}
        data-conflict-bottom={hasConflictBottom ? 'true' : undefined}
      >
        <div className="sw-timeline-rail">
          <button
            type="button"
            className="sw-stop-index-btn tabular-nums"
            data-highlighted={isHighlighted ? 'true' : undefined}
            data-beacon={isBeacon ? 'true' : undefined}
            data-untimed={opts.isUntimed && !isStay ? 'true' : undefined}
            data-transport={isTransport ? 'true' : undefined}
            data-stay={isStay ? 'true' : undefined}
            aria-label={
              isTransport
                ? `在地图定位交通：${item.name}`
                : isStay
                  ? `在地图定位住宿：${item.name}`
                  : opts.isUntimed
                    ? `在地图定位待定站点：${item.name}`
                    : `在地图定位第 ${placeSeq} 站：${item.name}`
            }
            onClick={(e) => {
              e.stopPropagation();
              onSelectStop(item.id, true);
            }}
          >
            {isTransport ? (
              isFlight ? (
                <Plane className="size-3.5" strokeWidth={2} aria-hidden="true" />
              ) : (
                <TrainFront className="size-3.5" strokeWidth={2} aria-hidden="true" />
              )
            ) : isStay ? (
              <BedDouble className="size-3.5" strokeWidth={2} aria-hidden="true" />
            ) : opts.isUntimed ? (
              <span className="sw-untimed-rail-dot" aria-hidden="true" />
            ) : (
              placeSeq
            )}
          </button>
        </div>

        <article
          className="sw-stop-card"
          style={
            {
              '--cat-accent': getCategoryMeta(item.category).color,
            } as React.CSSProperties
          }
          data-highlighted={isHighlighted ? 'true' : undefined}
          data-beacon={isBeacon ? 'true' : undefined}
          data-conflict-top={hasConflictTop ? 'true' : undefined}
          data-conflict-bottom={hasConflictBottom ? 'true' : undefined}
          data-transport={isTransport ? 'true' : undefined}
          onClick={handleCardClick}
        >
          <div className="sw-stop-card-head">
            <div className="sw-stop-head-temporal">
              {isStay && stayRole ? (
                <StayInlineTimeEditorButton
                  item={item}
                  stayRole={stayRole}
                  startDate={startDate}
                  onSaveStayTimes={(patch) => onUpdateInlineItem(item.id, patch)}
                />
              ) : (
                <InlineTimeEditorButton
                  item={item}
                  days={days}
                  startDate={startDate}
                  dayIndex={dayIndex}
                  siblings={siblingGhosts}
                  prevEndClock={opts.prevEndClock ?? null}
                  onSaveTimes={(patch) => onUpdateInlineItem(item.id, patch)}
                  onMoveToDay={(targetDayId) => onMoveItemToDay(item, targetDayId)}
                />
              )}

              {isStay ? (
                <>
                  {stayRole && (
                    <span className="sw-stay-role-pill" data-role={stayRole}>
                      {getStayRoleLabel(stayRole, entry.stayMeta)}
                    </span>
                  )}
                  {cardBeacons.length > 0 && (
                    <FieldSignalBeacon
                      tone="critical"
                      icon={cardBeacons[0].icon}
                      size="sm"
                      placement="bottom-start"
                      message={cardBeacons[0].message}
                      items={cardBeacons}
                    />
                  )}
                  {stayPolicyCue && (
                    <span
                      className="sw-stop-head-meta sw-meta-icon-pair tabular-nums"
                      title={stayRole === 'checkout' ? '酒店规定最晚退房时间' : '酒店规定最早入住时间'}
                    >
                      <span className="sw-meta-icon" aria-hidden="true">
                        <Clock className="size-3" />
                      </span>
                      <span>{stayPolicyCue}</span>
                    </span>
                  )}
                  {stayReceptionLabel && (
                    <>
                      {stayPolicyCue && <span className="sw-stop-head-dot" aria-hidden="true" />}
                      <span
                        className="sw-stop-head-meta sw-meta-icon-pair tabular-nums"
                        title="前台接待时间"
                      >
                        <span className="sw-meta-icon" aria-hidden="true">
                          <BedDouble className="size-3" />
                        </span>
                        <span>{stayReceptionLabel}</span>
                      </span>
                    </>
                  )}
                  {staySpan && staySpan.nights > 0 && (
                    <>
                      <span className="sw-stop-head-dot" aria-hidden="true" />
                      <span className="sw-stop-head-meta tabular-nums">
                        {staySpan.shortLabel} · {staySpan.nightsLabel}
                      </span>
                    </>
                  )}
                </>
              ) : isTransport ? (
                <>
                  {entry.transportRole && entry.transportMeta && (
                    <span
                      className="sw-transport-role-pill tabular-nums"
                      data-role={entry.transportRole}
                    >
                      {entry.transportRole === 'depart'
                        ? `出发 · D${entry.transportMeta.departDayIdx + 1}→D${entry.transportMeta.arriveDayIdx + 1}`
                        : entry.transportRole === 'arrive'
                          ? `抵达 · 接 Day ${entry.transportMeta.departDayIdx + 1} 出发`
                          : `在途 · D${entry.transportMeta.departDayIdx + 1}→D${entry.transportMeta.arriveDayIdx + 1}`}
                    </span>
                  )}
                  {cardBeacons.length > 0 && (
                    <FieldSignalBeacon
                      tone="critical"
                      icon={cardBeacons[0].icon}
                      size="sm"
                      placement="bottom-start"
                      message={cardBeacons[0].message}
                      items={cardBeacons}
                    />
                  )}
                  {durText && (
                    <span
                      className="sw-stop-head-meta sw-meta-icon-pair tabular-nums"
                      title={
                        transportTz?.isCrossTimezone
                          ? `${transportTz.originDisplay} → ${transportTz.destDisplay}`
                          : isFlight
                            ? '飞行耗时'
                            : '车程耗时'
                      }
                      aria-label={`${isFlight || transportTz?.isCrossTimezone ? '耗时' : '车程'} ${durText}`}
                    >
                      <span className="sw-meta-icon" aria-hidden="true">
                        {isFlight ? <Plane className="size-3" /> : <TrainFront className="size-3" />}
                      </span>
                      <span>
                        {isFlight || transportTz?.isCrossTimezone ? '耗时' : '车程'} {durText}
                      </span>
                    </span>
                  )}
                </>
              ) : (
                <>
                  {cardBeacons.length > 0 && (
                    <FieldSignalBeacon
                      tone="critical"
                      icon={cardBeacons[0].icon}
                      size="sm"
                      placement="bottom-start"
                      message={cardBeacons[0].message}
                      items={cardBeacons}
                    />
                  )}
                  {durText && (
                    <span
                      className="sw-stop-head-meta sw-meta-icon-pair tabular-nums"
                      title="停留时长"
                      aria-label={`停留时长 ${durText}`}
                    >
                      <span className="sw-meta-icon" aria-hidden="true">
                        <Timer className="size-3" />
                      </span>
                      <span>{durText}</span>
                    </span>
                  )}

                  {(hasOpenHours || (closedShortLabel && !closedWarn)) && (
                    <>
                      {durText && <span className="sw-stop-head-dot" aria-hidden="true" />}
                      <span
                        className="sw-stop-head-meta sw-meta-icon-pair tabular-nums"
                        title={item.category === 'attraction' ? '开放时间' : '营业时间'}
                        aria-label={
                          hasOpenHours
                            ? is24h
                              ? item.category === 'attraction'
                                ? '全天开放'
                                : '24 小时营业'
                              : `${item.category === 'attraction' ? '开放时间' : '营业时间'} ${openSummary}${closedShortLabel ? `，${closedShortLabel}` : ''}`
                            : closedShortLabel
                        }
                      >
                        <span className="sw-meta-icon" aria-hidden="true">
                          {item.category === 'attraction' ? (
                            <Landmark className="size-3" />
                          ) : item.category === 'food' ? (
                            <Utensils className="size-3" />
                          ) : (
                            <Store className="size-3" />
                          )}
                        </span>
                        {hasOpenHours && (
                          <OpenHoursCompactDisplay
                            openStart={item.openStart}
                            openEnd={item.openEnd}
                            openSlots={item.openSlots}
                            category={item.category}
                          />
                        )}
                        {closedShortLabel && !closedWarn && (
                          <span className="sw-closed-micro-tag">{closedShortLabel}</span>
                        )}
                      </span>
                    </>
                  )}
                </>
              )}

              {cardBeacons.length === 0 && closingTightMin !== null && (
                <span className="sw-pending-badge tabular-nums">
                  {item.category === 'attraction' ? '距闭园' : '距打烊'} {closingTightMin}m
                </span>
              )}
            </div>

            <div className="sw-stop-head-right" onClick={(e) => e.stopPropagation()}>
              {hasBudget && entry.dayBudget && (
                <span className="sw-stop-head-budget">
                  <CurrencyAmount
                    budget={entry.dayBudget}
                    size="sm"
                    muted={entry.dayBudget.amount === 0}
                  />
                  {isStay && entry.dayBudgetOrigin === 'split' && (
                    <span className="sw-stay-budget-origin-tag">均摊</span>
                  )}
                </span>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger>
                  <BeIconButton
                    icon={<MoreHorizontal className="size-4" />}
                    label={`${item.name} 更多操作`}
                    variant="ghost"
                    compact
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-48">
                  {isStay ? (
                    <>
                      <DropdownMenuItem onSelect={() => onOpenFullEdit(item)} className="gap-2">
                        <Calendar className="size-3.5 text-muted-foreground" />
                        <span>调整入离日期</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  ) : isTransport && entry.transportRole ? (
                    <>
                      <DropdownMenuItem onSelect={() => onOpenFullEdit(item)} className="gap-2">
                        <Calendar className="size-3.5 text-muted-foreground" />
                        <span>调整行程日期</span>
                      </DropdownMenuItem>
                      <DropdownMenuSeparator />
                    </>
                  ) : (
                    days.length > 1 &&
                    (days.length > 5 ? (
                      <>
                        <DropdownMenuSub>
                          <DropdownMenuSubTrigger>改期至…</DropdownMenuSubTrigger>
                          <DropdownMenuSubContent className="min-w-48">
                            {days.map((d, idx) => {
                              const sub = formatDayDate(startDate, idx);
                              const isCurrent = item.dayId === d.id;
                              return (
                                <DropdownMenuItem
                                  key={d.id}
                                  disabled={isCurrent}
                                  onSelect={() => onMoveItemToDay(item, d.id)}
                                  className="justify-between gap-2"
                                >
                                  <span className="truncate">
                                    Day {idx + 1}
                                    {sub ? `（${sub}）` : ''}
                                    {d.title.trim() ? ` · ${d.title.trim()}` : ''}
                                  </span>
                                  {isCurrent && (
                                    <Check className="size-3.5 shrink-0 text-foreground" strokeWidth={2.4} />
                                  )}
                                </DropdownMenuItem>
                              );
                            })}
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuSeparator />
                      </>
                    ) : (
                      <>
                        <DropdownMenuLabel>改期</DropdownMenuLabel>
                        {days.map((d, idx) => {
                          const sub = formatDayDate(startDate, idx);
                          const isCurrent = item.dayId === d.id;
                          return (
                            <DropdownMenuItem
                              key={d.id}
                              disabled={isCurrent}
                              onSelect={() => onMoveItemToDay(item, d.id)}
                              className="justify-between gap-2"
                            >
                              <span className="truncate max-w-[210px]">
                                Day {idx + 1}
                                {sub ? `（${sub}）` : ''}
                                {d.title.trim() ? ` · ${d.title.trim()}` : ''}
                              </span>
                              {isCurrent && (
                                <Check className="size-3.5 shrink-0 text-foreground" strokeWidth={2.4} />
                              )}
                            </DropdownMenuItem>
                          );
                        })}
                        <DropdownMenuSeparator />
                      </>
                    ))
                  )}
                  {canHaveBackups && item.backupLocations.length > 0 && item.mainLocation?.mode === 'coords' && (
                    <>
                      <DropdownMenuSub>
                        <DropdownMenuSubTrigger className="gap-2">
                          <ArrowLeftRight className="size-3.5 text-muted-foreground" />
                          <span>切换主地点</span>
                        </DropdownMenuSubTrigger>
                        <DropdownMenuSubContent className="min-w-48">
                          {item.backupLocations.map((bk) => (
                            <DropdownMenuItem
                              key={bk.id}
                              onSelect={() => onSwapBackupToMain(item, bk.id)}
                              className="truncate max-w-[240px]"
                            >
                              {bk.name}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuSubContent>
                      </DropdownMenuSub>
                      <DropdownMenuSeparator />
                    </>
                  )}
                  <DropdownMenuItem onSelect={() => onOpenReaderSheet(item)} className="gap-2">
                    <BookOpen className="size-3.5 text-muted-foreground" />
                    <span>查看攻略</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onOpenFullEdit(item)} className="gap-2">
                    <Pencil className="size-3.5 text-muted-foreground" />
                    <span>编辑详情</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => onUnscheduleItem(item)} className="gap-2">
                    <XCircle className="size-3.5 text-muted-foreground" />
                    <span>移出计划</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>

          {/* Clean Single-Column Hero Destination Zone */}
          <div className="sw-stop-card-body sw-stop-card-body--hero">
            <div className="sw-stop-title-row">
              <h3 className="sw-stop-title" title={item.name}>
                {item.name}
              </h3>
              <CategoryPill category={item.category} size="sm" />
              {canHaveRating && (
                <RatingStampBadge rating={item.rating} category={item.category} variant="stamp" />
              )}
              {supportsPerCapita(item.category) && (
                <PerCapitaBadge perCapita={item.perCapita} />
              )}
            </div>

            {hasTransportBothEndpoints &&
            item.mainLocation?.mode === 'coords' &&
            item.destinationLocation?.mode === 'coords' ? (
              <button
                type="button"
                className="sw-stop-boarding-strip"
                onClick={(e) => {
                  e.stopPropagation();
                  onPreviewLocation(item, 'main');
                }}
                aria-label={`查看交通路线：${item.mainLocation.name} 至 ${item.destinationLocation.name}`}
              >
                <span className="sw-boarding-leg">
                  <span className="sw-boarding-tag" data-end="origin">
                    起
                  </span>
                  <span className="sw-boarding-place">{item.mainLocation.name}</span>
                  {transportTz?.isCrossTimezone && transportTz.originDisplay && (
                    <span className="sw-boarding-tz tabular-nums">
                      {transportTz.originCity} {transportTz.originGmt}
                    </span>
                  )}
                </span>
                <ArrowRight className="sw-boarding-arrow size-3.5 shrink-0" aria-hidden="true" />
                <span className="sw-boarding-leg">
                  <span className="sw-boarding-tag" data-end="dest">
                    终
                  </span>
                  <span className="sw-boarding-place">{item.destinationLocation.name}</span>
                  {transportTz?.isCrossTimezone && transportTz.destDisplay && (
                    <span className="sw-boarding-tz tabular-nums">
                      {transportTz.destCity} {transportTz.destGmt}
                    </span>
                  )}
                </span>
              </button>
            ) : hasMainCoords && item.mainLocation?.mode === 'coords' ? (
              <div className="sw-stop-location-block">
                <div className="sw-stop-location-row">
                  <button
                    type="button"
                    className="sw-loc-map-trigger"
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelectStop(item.id, true);
                    }}
                    aria-label={`在地图定位 ${item.mainLocation.name}`}
                  >
                    <span className="sw-loc-map-pin-glyph" aria-hidden="true">
                      <MapPin className="size-3.5" />
                    </span>
                    <span className="sw-location-primary">{item.mainLocation.name}</span>
                  </button>

                  {canHaveBackups && item.backupLocations.length > 0 && (
                    <span onClick={(e) => e.stopPropagation()}>
                      <BePopover
                        isOpen={backupPopoverItemId === item.id}
                        onClose={() => setBackupPopoverItemId(null)}
                        placement="bottom-start"
                        zIndex={610}
                        role="dialog"
                        label={`${item.name} 备用地点`}
                        trigger={(tp) => (
                          <button
                            {...tp}
                            type="button"
                            className="sw-loc-backup-chip tabular-nums"
                            data-open={backupPopoverItemId === item.id ? 'true' : undefined}
                            onClick={() =>
                              setBackupPopoverItemId((curr) => (curr === item.id ? null : item.id))
                            }
                          >
                            <span>{item.backupLocations.length} 处备用</span>
                            <ChevronDown className="sw-loc-backup-chev size-3" strokeWidth={2.1} aria-hidden="true" />
                          </button>
                        )}
                        content={() => (
                          <div className="sw-bk-popover">
                            <div className="sw-bk-popover-head">
                              <span className="sw-bk-popover-title tabular-nums">
                                备用地点（{item.backupLocations.length}）
                              </span>
                              <button
                                type="button"
                                className="sw-bk-popover-map-link"
                                onClick={() => {
                                  setBackupPopoverItemId(null);
                                  onPreviewLocation(item, item.backupLocations[0].id);
                                }}
                              >
                                地图对比
                              </button>
                            </div>
                            <div className="sw-bk-popover-list">
                              {item.backupLocations.map((bk, bkIdx) => {
                                const bkHours = formatLocationOpenSummary(
                                  bk.openStart,
                                  bk.openEnd,
                                  item.category,
                                  bk.openSlots,
                                );
                                const bkClosedShort = formatClosedDaysShort(
                                  bk.closedDays,
                                  item.category,
                                );
                                const bkClosedWarn = checkClosedOnScheduledDay(
                                  { category: item.category, closedDays: bk.closedDays },
                                  startDate,
                                  dayIndex,
                                );
                                const bkBizWarn = checkOutsideBusinessHours({
                                  category: item.category,
                                  arrivalTime: item.arrivalTime,
                                  departureTime: item.departureTime,
                                  openStart: bk.openStart || '',
                                  openEnd: bk.openEnd || '',
                                  openSlots: bk.openSlots,
                                });
                                const bkFitsNow = Boolean(
                                  (closedWarn || bizWarn) &&
                                    !bkClosedWarn &&
                                    !bkBizWarn &&
                                    hasAnyOpenHours(bk),
                                );
                                const hasBkMeta = Boolean(
                                  (canHaveRating && bk.rating != null) ||
                                    bkHours ||
                                    bkClosedShort ||
                                    bkClosedWarn ||
                                    bkBizWarn ||
                                    bkFitsNow,
                                );

                                return (
                                  <div key={bk.id} className="sw-bk-popover-row">
                                    <span className="sw-bk-idx-tag tabular-nums">备{bkIdx + 1}</span>
                                    <div className="sw-bk-popover-info">
                                      <div className="sw-bk-popover-name truncate">{bk.name}</div>
                                      {bk.address && bk.address !== bk.name && (
                                        <div className="sw-bk-popover-addr truncate">{bk.address}</div>
                                      )}
                                      {hasBkMeta && (
                                        <div className="sw-bk-popover-meta tabular-nums">
                                          {canHaveRating && bk.rating != null && (
                                            <RatingStampBadge
                                              rating={bk.rating}
                                              category={item.category}
                                              variant="compact"
                                            />
                                          )}
                                          {bkHours && (
                                            <span className="sw-bk-meta-hours">
                                              <OpenHoursCompactDisplay
                                                openStart={bk.openStart}
                                                openEnd={bk.openEnd}
                                                openSlots={bk.openSlots}
                                                category={item.category}
                                              />
                                            </span>
                                          )}
                                          {bkClosedWarn ? (
                                            <span className="sw-bk-status-tag" data-tone="critical">
                                              {bkClosedWarn}
                                            </span>
                                          ) : bkBizWarn ? (
                                            <span className="sw-bk-status-tag" data-tone="warn">
                                              {bkBizWarn}
                                            </span>
                                          ) : bkFitsNow ? (
                                            <span className="sw-bk-status-tag" data-tone="open">
                                              此时营业
                                            </span>
                                          ) : bkClosedShort ? (
                                            <span className="sw-closed-micro-tag">{bkClosedShort}</span>
                                          ) : null}
                                        </div>
                                      )}
                                    </div>
                                    <div className="sw-bk-popover-actions">
                                      <NavigationDropdown
                                        location={bk}
                                        variant="icon"
                                        placement="bottom-end"
                                      />
                                      <button
                                        type="button"
                                        className="sw-bk-swap-btn"
                                        onClick={() => {
                                          setBackupPopoverItemId(null);
                                          onSwapBackupToMain(item, bk.id);
                                        }}
                                      >
                                        <ArrowLeftRight className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                                        <span>换去这里</span>
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      />
                    </span>
                  )}
                </div>

                {showAddrLine && (
                  <div className="sw-stop-addr-line" title={item.mainLocation.address}>
                    {item.mainLocation.address}
                  </div>
                )}
              </div>
            ) : (
              <div className="sw-stop-location-row">
                <button
                  type="button"
                  className="sw-loc-unlocated-btn"
                  onClick={(e) => {
                    e.stopPropagation();
                    onLocateItem(item);
                  }}
                >
                  <MapPin className="size-3.5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                  <span>未选地点</span>
                  <span className="sw-loc-unlocated-cta">去选点</span>
                </button>

                {canHaveBackups && item.backupLocations.length > 0 && (
                  <button
                    type="button"
                    className="sw-loc-backup-chip tabular-nums"
                    onClick={(e) => {
                      e.stopPropagation();
                      onPreviewLocation(item, item.backupLocations[0].id);
                    }}
                  >
                    <span>{item.backupLocations.length} 处备用</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Direct On-Card Contact-Sheet Photo Strip (1-Tap Fullscreen Lightbox) */}
          {mediaEntries.length > 0 && (
            <StopPhotoStrip
              item={item}
              entries={mediaEntries}
              variant="card"
              onOpenLightbox={onOpenLightbox}
            />
          )}

          {/* Flat Hairline Inline Todo Section (Zero Card-in-Card Nesting) */}
          {todoBlocks.length > 0 && (
            <div className="sw-stop-inline-todos" onClick={(e) => e.stopPropagation()}>
              <div className="sw-stop-todos-head tabular-nums">
                <div className="sw-stop-todos-head-left">
                  <span className="sw-stop-todos-label">待办</span>
                  <span
                    className="sw-stop-todos-count"
                    data-done={digest.todoChecked === digest.todoTotal ? 'true' : undefined}
                  >
                    {digest.todoChecked}/{digest.todoTotal}
                  </span>
                </div>
                {hiddenTodoCount > 0 && (
                  <button
                    type="button"
                    className="sw-stop-todos-more"
                    onClick={() => onOpenReaderSheet(item)}
                  >
                    <span>全部 {digest.todoTotal} 项</span>
                    <ChevronRight className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className="sw-stop-todos-rows">
                {visibleTodos.map((tb) => (
                  <button
                    key={tb.id}
                    type="button"
                    role="checkbox"
                    aria-checked={tb.checked}
                    className="sw-stop-todo-row"
                    data-checked={tb.checked ? 'true' : 'false'}
                    onClick={() => onToggleTodoBlock(item.id, tb.id)}
                  >
                    <span className="sw-stop-todo-box" aria-hidden="true">
                      {tb.checked && <Check className="size-2.5" strokeWidth={3} />}
                    </span>
                    <span className="sw-stop-todo-label">{tb.text}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Unified Action Footer Bar: Clear Primary CTA (Navigate) + Secondary (Guide) + Quiet Meta */}
          <div className="sw-stop-action-footer" onClick={(e) => e.stopPropagation()}>
            <div className="sw-stop-footer-actions">
              {hasMainCoords && item.mainLocation?.mode === 'coords' ? (
                <NavigationDropdown
                  location={item.mainLocation}
                  primaryLabel={isTransport ? '出发地' : undefined}
                  secondaryLocation={
                    isTransport && item.destinationLocation?.mode === 'coords'
                      ? { label: '目的地', location: item.destinationLocation }
                      : null
                  }
                  variant="pill"
                  emphasis="primary"
                  placement="bottom-start"
                />
              ) : (
                <button
                  type="button"
                  className="sw-stop-footer-primary-btn"
                  onClick={() => onLocateItem(item)}
                >
                  <MapPin className="size-3.5" strokeWidth={2} aria-hidden="true" />
                  <span>选定地点</span>
                </button>
              )}

              {hasDetailSheetContent ? (
                <button
                  type="button"
                  className="sw-stop-footer-secondary-btn"
                  onClick={() => onOpenReaderSheet(item)}
                >
                  <BookOpen className="size-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />
                  <span>查看攻略</span>
                </button>
              ) : (
                <button
                  type="button"
                  className="sw-stop-footer-secondary-btn sw-stop-footer-secondary-btn--subtle"
                  onClick={() => onOpenFullEdit(item)}
                >
                  <Pencil className="size-3 shrink-0" strokeWidth={1.85} aria-hidden="true" />
                  <span>补充攻略</span>
                </button>
              )}
            </div>

            {detailMetaParts.length > 0 && (
              <span className="sw-stop-detail-meta tabular-nums">
                {detailMetaParts.join(' · ')}
              </span>
            )}
          </div>
        </article>
      </div>
    );
  };

  const getStopStartCoords = (e: DayScheduleEntry | null | undefined) => {
    if (!e) return null;
    if (e.transportRole === 'arrive' && e.item.destinationLocation?.mode === 'coords') {
      return e.item.destinationLocation;
    }
    return e.item.mainLocation?.mode === 'coords' ? e.item.mainLocation : null;
  };
  const getStopEndCoords = (e: DayScheduleEntry | null | undefined) => {
    if (!e) return null;
    if (e.transportRole === 'depart') {
      return e.item.mainLocation?.mode === 'coords' ? e.item.mainLocation : null;
    }
    if (e.item.category === 'transport' && e.item.destinationLocation?.mode === 'coords') {
      return e.item.destinationLocation;
    }
    return e.item.mainLocation?.mode === 'coords' ? e.item.mainLocation : null;
  };

  const renderHotelLegStrip = (
    key: string,
    fromLoc: Extract<GuideItem['mainLocation'], { mode: 'coords' }> | null,
    toLoc: Extract<GuideItem['mainLocation'], { mode: 'coords' }> | null,
    direction: 'depart' | 'return',
  ) => {
    const distMeters =
      fromLoc && toLoc ? haversineMeters(fromLoc.lat, fromLoc.lng, toLoc.lat, toLoc.lng) : null;
    const distText = distMeters !== null ? formatStraightDistance(distMeters) : '';
    const routeUrl = fromLoc && toLoc ? buildExternalRouteUrl(fromLoc, toLoc) : '';
    const legLabel = direction === 'depart' ? '从酒店出发' : '返回酒店';

    return (
      <div
        key={key}
        className="sw-interval-strip sw-interval-strip--stay"
        data-status="stay-leg"
        role="note"
        aria-label={`${legLabel}${distText ? `，${distText}` : ''}`}
      >
        <div className="sw-interval-rail" aria-hidden="true">
          <span className="sw-interval-dot" />
        </div>
        <div className="sw-interval-body tabular-nums">
          <div className="sw-interval-telemetry">
            <span className="sw-interval-stay-leg-label">
              {direction === 'depart' ? '出发前往首站' : '行程结束返回'}
            </span>
            {distText && (
              <>
                <span className="sw-interval-sep" aria-hidden="true" />
                <span className="sw-interval-dist-fact">{distText}</span>
              </>
            )}
          </div>
          <span className="sw-interval-hairline" aria-hidden="true" />
          {routeUrl && (
            <a
              href={routeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="sw-interval-route-link"
              aria-label={`查看${legLabel}路线`}
              onClick={(e) => e.stopPropagation()}
            >
              <span>路线</span>
              <ArrowUpRight className="size-3" strokeWidth={1.85} aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    );
  };

  const timedItemIdSet = new Set(flow.timedStops.map((e) => e.item.id));
  const topCheckoutIdSet = new Set(flow.topCheckouts.map((e) => e.item.id));
  const tailCheckinIdSet = new Set(flow.tailCheckins.map((e) => e.item.id));

  const renderStayBookendNode = (
    entry: DayScheduleEntry,
    mode: 'depart' | 'return',
    opts: { isFirst: boolean; isLast: boolean; primaryDomId: boolean },
  ) => {
    const item = entry.item;
    const isHighlighted = highlightedItemId === item.id;
    const isBeacon = beaconItemId === item.id;
    const staySpan = getStaySpanInfo(item, days);
    const recLabel = formatStayReceptionLabel(item);
    const mainLoc = item.mainLocation?.mode === 'coords' ? item.mainLocation : null;
    const nightCue =
      entry.stayMeta && entry.stayMeta.nights > 0
        ? entry.stayRole === 'staying'
          ? `连住 · 第 ${entry.stayMeta.nightNumber}/${entry.stayMeta.nights} 晚`
          : entry.stayRole === 'checkin'
            ? `第 1/${entry.stayMeta.nights} 晚`
            : staySpan?.nightsLabel || ''
        : '';

    return (
      <div
        key={`${item.id}_${mode}`}
        id={opts.primaryDomId ? `schedule-stop-${item.id}` : `schedule-stop-${item.id}-${mode}`}
        className="sw-timeline-node sw-stay-anchor-node"
        role="listitem"
        data-first={opts.isFirst ? 'true' : undefined}
        data-last={opts.isLast ? 'true' : undefined}
        data-anchor-mode={mode}
      >
        <div className="sw-timeline-rail">
          <button
            type="button"
            className="sw-stop-index-btn sw-stay-anchor-pin"
            data-stay="true"
            data-anchor-mode={mode}
            data-highlighted={isHighlighted ? 'true' : undefined}
            data-beacon={isBeacon ? 'true' : undefined}
            aria-label={`在地图定位住宿：${item.name}`}
            onClick={(e) => {
              e.stopPropagation();
              onSelectStop(item.id, true);
            }}
          >
            <BedDouble className="size-3.5" strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <article
          className="sw-stay-anchor-card"
          data-anchor-mode={mode}
          data-highlighted={isHighlighted ? 'true' : undefined}
          data-beacon={isBeacon ? 'true' : undefined}
          onClick={() => onSelectStop(item.id, true)}
        >
          <div className="sw-stay-anchor-main">
            <div className="sw-stay-anchor-head">
              <span className="sw-stay-anchor-tag" data-anchor-mode={mode}>
                {mode === 'depart' ? (
                  <Sun className="size-3 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                ) : (
                  <Moon className="size-3 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                )}
                <span>{mode === 'depart' ? '从酒店出发' : '返回酒店'}</span>
              </span>
              <h3 className="sw-stay-anchor-title" title={item.name}>
                {item.name}
              </h3>
              {mode === 'return' && nightCue && (
                <span className="sw-stay-anchor-night tabular-nums">{nightCue}</span>
              )}
              {mode === 'return' &&
                entry.stayRole === 'staying' &&
                entry.countsBudgetOnDay &&
                entry.dayBudget &&
                entry.dayBudget.amount !== null && (
                  <span className="sw-stay-anchor-budget">
                    <CurrencyAmount
                      budget={entry.dayBudget}
                      size="xs"
                      muted={entry.dayBudget.amount === 0}
                    />
                    {entry.dayBudgetOrigin === 'split' && (
                      <span className="sw-stay-budget-origin-tag">均摊</span>
                    )}
                  </span>
                )}
              {mode === 'return' && item.rating != null && (
                <RatingStampBadge rating={item.rating} category="stay" variant="compact" />
              )}
            </div>

            <div className="sw-stay-anchor-sub tabular-nums">
              {mainLoc ? (
                <span className="sw-stay-anchor-place truncate">
                  <MapPin className="size-3 shrink-0 opacity-60" aria-hidden="true" />
                  <span className="truncate">{mainLoc.name}</span>
                </span>
              ) : (
                <button
                  type="button"
                  className="sw-stay-anchor-locate"
                  onClick={(e) => {
                    e.stopPropagation();
                    onLocateItem(item);
                  }}
                >
                  <MapPin className="size-3 shrink-0" aria-hidden="true" />
                  <span>选定酒店位置</span>
                </button>
              )}
              {recLabel && (
                <>
                  <span className="sw-stop-head-dot" aria-hidden="true" />
                  <span className="shrink-0">{recLabel}</span>
                </>
              )}
              {mode === 'depart' && staySpan && staySpan.nights > 0 && (
                <>
                  <span className="sw-stop-head-dot" aria-hidden="true" />
                  <span className="shrink-0">{staySpan.shortLabel}</span>
                </>
              )}
            </div>
          </div>

          <div className="sw-stay-anchor-actions" onClick={(e) => e.stopPropagation()}>
            {mainLoc && (
              <NavigationDropdown location={mainLoc} variant="icon" placement="bottom-end" />
            )}
            <button
              type="button"
              className="sw-stay-anchor-guide-btn"
              onClick={() => onOpenReaderSheet(item)}
            >
              <BookOpen className="size-3 shrink-0" strokeWidth={1.85} aria-hidden="true" />
              <span>攻略</span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger>
                <BeIconButton
                  icon={<MoreHorizontal className="size-3.5" />}
                  label={`${item.name} 更多操作`}
                  variant="ghost"
                  compact
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem onSelect={() => onOpenFullEdit(item)} className="gap-2">
                  <Calendar className="size-3.5 text-muted-foreground" />
                  <span>调整入离日期</span>
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onOpenReaderSheet(item)} className="gap-2">
                  <BookOpen className="size-3.5 text-muted-foreground" />
                  <span>查看攻略</span>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => onUnscheduleItem(item)} className="gap-2">
                  <XCircle className="size-3.5 text-muted-foreground" />
                  <span>移出计划</span>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </article>
      </div>
    );
  };

  // Determine exact first and last nodes on the connected rail so rail lines terminate cleanly
  const inlineUntimedInRail =
    flow.timedStops.length === 0 &&
    flow.untimedStops.length > 0 &&
    (flow.departAnchors.length > 0 ||
      flow.returnAnchors.length > 0 ||
      flow.topCheckouts.length > 0 ||
      flow.tailCheckins.length > 0);
  const railMiddleEntries = inlineUntimedInRail ? flow.untimedStops : flow.timedStops;
  const standaloneUntimedStops = inlineUntimedInRail ? [] : flow.untimedStops;

  const hasConnectedRail =
    flow.departAnchors.length > 0 ||
    flow.topCheckouts.length > 0 ||
    railMiddleEntries.length > 0 ||
    flow.tailCheckins.length > 0 ||
    flow.returnAnchors.length > 0;

  type RailBoundary = 'depart' | 'topCheckout' | 'middle' | 'tailCheckin' | 'return';
  const railOrder: RailBoundary[] = [];
  if (flow.departAnchors.length > 0) railOrder.push('depart');
  if (flow.topCheckouts.length > 0) railOrder.push('topCheckout');
  if (railMiddleEntries.length > 0) railOrder.push('middle');
  if (flow.tailCheckins.length > 0) railOrder.push('tailCheckin');
  if (flow.returnAnchors.length > 0) railOrder.push('return');
  const firstRailSection = railOrder[0] ?? null;
  const lastRailSection = railOrder[railOrder.length - 1] ?? null;

  const firstTargetAfterDepart = flow.topCheckouts[0] ?? railMiddleEntries[0] ?? null;
  const lastSourceBeforeReturn =
    flow.tailCheckins[flow.tailCheckins.length - 1] ??
    railMiddleEntries[railMiddleEntries.length - 1] ??
    flow.topCheckouts[flow.topCheckouts.length - 1] ??
    null;

  return (
    <div className="sw-timeline-pane">
      {hasConnectedRail && (
        <div
          className="sw-timeline-connected"
          role="list"
          aria-label={`${dayLabel} 计划时间轴`}
        >
          {/* 1. Morning Departure Hotel Anchor(s) */}
          {flow.departAnchors.map((entry, idx) => {
            const isFirst = firstRailSection === 'depart' && idx === 0;
            const isLast =
              lastRailSection === 'depart' && idx === flow.departAnchors.length - 1;
            const primaryDomId =
              !timedItemIdSet.has(entry.item.id) &&
              !topCheckoutIdSet.has(entry.item.id) &&
              !tailCheckinIdSet.has(entry.item.id);
            const showLeg =
              idx === flow.departAnchors.length - 1 && Boolean(firstTargetAfterDepart);
            return (
              <React.Fragment key={`depart_${entry.item.id}`}>
                {renderStayBookendNode(entry, 'depart', { isFirst, isLast, primaryDomId })}
                {showLeg &&
                  renderHotelLegStrip(
                    `leg_depart_${entry.item.id}`,
                    getStopEndCoords(entry),
                    getStopStartCoords(firstTargetAfterDepart),
                    'depart',
                  )}
              </React.Fragment>
            );
          })}

          {/* 2. Untimed Checkout Card(s) Anchored at Day Start */}
          {flow.topCheckouts.map((entry, idx) => {
            const isFirst = firstRailSection === 'topCheckout' && idx === 0;
            const isLast =
              lastRailSection === 'topCheckout' && idx === flow.topCheckouts.length - 1;
            const showLeg =
              idx === flow.topCheckouts.length - 1 && railMiddleEntries.length > 0;
            return (
              <React.Fragment key={`topco_${entry.item.id}`}>
                {renderStopNode(entry, {
                  isFirst,
                  isLast,
                  isUntimed: true,
                  prevEndClock: null,
                })}
                {showLeg &&
                  renderHotelLegStrip(
                    `leg_topco_${entry.item.id}`,
                    getStopEndCoords(entry),
                    getStopStartCoords(railMiddleEntries[0]),
                    'depart',
                  )}
              </React.Fragment>
            );
          })}

          {/* 3. Main Chronological Stops (or Inline Untimed Stops Framed by Hotel Start/End) */}
          {railMiddleEntries.map((entry, idx) => {
            const item = entry.item;
            const isFirst = firstRailSection === 'middle' && idx === 0;
            const isLast =
              lastRailSection === 'middle' && idx === railMiddleEntries.length - 1;

            if (inlineUntimedInRail) {
              return (
                <React.Fragment key={item.id}>
                  {renderStopNode(entry, {
                    isFirst,
                    isLast,
                    isUntimed: true,
                    prevEndClock: null,
                  })}
                </React.Fragment>
              );
            }

            const isLastTimed = idx === flow.timedStops.length - 1;
            const prevSpan = idx > 0 ? spans[idx - 1] : null;
            const prevEndClock = prevSpan?.endClock || null;
            const nextEntry = !isLastTimed ? flow.timedStops[idx + 1] : null;
            const interval = timedIntervals[idx] ?? null;
            const nestedOverlap = nestedOverlapByIdx.get(idx) ?? null;
            const prevEndLoc =
              entry.transportRole === 'depart'
                ? item.mainLocation?.mode === 'coords'
                  ? item.mainLocation
                  : null
                : item.category === 'transport' && item.destinationLocation?.mode === 'coords'
                  ? item.destinationLocation
                  : item.mainLocation?.mode === 'coords'
                    ? item.mainLocation
                    : null;
            const nextStartLoc =
              nextEntry?.transportRole === 'arrive' &&
              nextEntry.item.destinationLocation?.mode === 'coords'
                ? nextEntry.item.destinationLocation
                : nextEntry?.item.mainLocation?.mode === 'coords'
                  ? nextEntry.item.mainLocation
                  : null;
            const routeUrl =
              prevEndLoc && nextStartLoc
                ? buildExternalRouteUrl(prevEndLoc, nextStartLoc)
                : '';

            return (
              <React.Fragment key={item.id}>
                {renderStopNode(entry, {
                  isFirst,
                  isLast,
                  isUntimed: false,
                  prevEndClock,
                })}

                {interval && (() => {
                  const isOverlap =
                    interval.timeStatus === 'overlap' || Boolean(nestedOverlap);
                  const overlapDurationText =
                    interval.timeStatus === 'overlap'
                      ? interval.timeSummary.replace(/^行程冲突\s*·\s*/, '') ||
                        (interval.gapMinutes !== null
                          ? `重叠 ${formatDuration(Math.abs(interval.gapMinutes))}`
                          : '')
                      : nestedOverlap?.note || '';
                  const overlapStartClock =
                    interval.timeStatus === 'overlap'
                      ? interval.overlapStartClock || ''
                      : nestedOverlap?.startClock || '';
                  const overlapEndClock =
                    interval.timeStatus === 'overlap'
                      ? interval.overlapEndClock || ''
                      : nestedOverlap?.endClock || '';
                  const hasOverlapBounds = Boolean(overlapStartClock && overlapEndClock);

                  return (
                    <div
                      className="sw-interval-strip"
                      data-status={isOverlap ? 'overlap' : interval.timeStatus}
                      role={isOverlap ? 'alert' : 'note'}
                      aria-label={`${
                        isOverlap
                          ? `行程冲突，${overlapDurationText}${
                              hasOverlapBounds ? `，${overlapStartClock} 至 ${overlapEndClock}` : ''
                            }`
                          : interval.timeSummary
                      }${interval.distanceSummary ? `，${interval.distanceSummary}` : ''}`}
                    >
                      <div className="sw-interval-rail" aria-hidden="true">
                        <span className="sw-interval-dot" />
                      </div>

                      <div className="sw-interval-body tabular-nums">
                        <div className="sw-interval-telemetry">
                          {isOverlap ? (
                            <div className="sw-interval-conflict-hub">
                              <span className="sw-interval-conflict-title">
                                <span className="sw-conflict-emblem" aria-hidden="true">
                                  <svg viewBox="0 0 16 16" width="14" height="14" fill="none">
                                    <circle cx="5.8" cy="8" r="3.8" stroke="currentColor" strokeWidth="1.45" />
                                    <circle cx="10.2" cy="8" r="3.8" stroke="currentColor" strokeWidth="1.45" />
                                    <path
                                      d="M8 4.9 A3.8 3.8 0 0 1 8 11.1 A3.8 3.8 0 0 1 8 4.9 Z"
                                      fill="currentColor"
                                    />
                                  </svg>
                                </span>
                                <strong>行程冲突</strong>
                              </span>
                              {overlapDurationText && (
                                <>
                                  <span className="sw-conflict-divider" aria-hidden="true" />
                                  <div className="sw-conflict-gauge">
                                    {hasOverlapBounds && (
                                      <>
                                        <span className="sw-conflict-bound sw-mono-inline">
                                          {overlapStartClock}
                                        </span>
                                        <span className="sw-conflict-tick" aria-hidden="true" />
                                      </>
                                    )}
                                    <span className="sw-conflict-span">
                                      {overlapDurationText}
                                    </span>
                                    {hasOverlapBounds && (
                                      <>
                                        <span className="sw-conflict-tick sw-conflict-tick--right" aria-hidden="true" />
                                        <span className="sw-conflict-bound sw-mono-inline">
                                          {overlapEndClock}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </>
                              )}
                            </div>
                          ) : (
                            <span className="sw-interval-time-fact">
                              <strong>{interval.timeSummary}</strong>
                              {interval.clockSpan && (
                                <span className="sw-interval-clock sw-mono-inline">
                                  {interval.clockSpan}
                                </span>
                              )}
                            </span>
                          )}

                          {interval.distanceSummary && (
                            <>
                              <span className="sw-interval-sep" aria-hidden="true" />
                              <span className="sw-interval-dist-fact">
                                {interval.distanceSummary}
                              </span>
                            </>
                          )}
                        </div>

                        <span className="sw-interval-hairline" aria-hidden="true" />

                        {routeUrl && (
                          <a
                            href={routeUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="sw-interval-route-link"
                            aria-label={`查看两站之间路线`}
                            onClick={(e) => e.stopPropagation()}
                          >
                            <span>路线</span>
                            <ArrowUpRight className="size-3" strokeWidth={1.85} aria-hidden="true" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </React.Fragment>
            );
          })}

          {/* 4. Untimed Check-in Card(s) Anchored at Day End */}
          {flow.tailCheckins.map((entry, idx) => {
            const isFirst = firstRailSection === 'tailCheckin' && idx === 0;
            const isLast =
              lastRailSection === 'tailCheckin' && idx === flow.tailCheckins.length - 1;
            const prevSource =
              idx === 0
                ? railMiddleEntries[railMiddleEntries.length - 1] ??
                  flow.topCheckouts[flow.topCheckouts.length - 1] ??
                  null
                : null;
            return (
              <React.Fragment key={`tailci_${entry.item.id}`}>
                {prevSource &&
                  renderHotelLegStrip(
                    `leg_tailci_${entry.item.id}`,
                    getStopEndCoords(prevSource),
                    getStopStartCoords(entry),
                    'return',
                  )}
                {renderStopNode(entry, {
                  isFirst,
                  isLast,
                  isUntimed: true,
                  prevEndClock:
                    spans.length > 0 ? spans[spans.length - 1]?.endClock || null : null,
                })}
              </React.Fragment>
            );
          })}

          {/* 5. Evening Return Hotel Anchor(s) */}
          {flow.returnAnchors.map((entry, idx) => {
            const isFirst = firstRailSection === 'return' && idx === 0;
            const isLast =
              lastRailSection === 'return' && idx === flow.returnAnchors.length - 1;
            const primaryDomId =
              !timedItemIdSet.has(entry.item.id) &&
              !topCheckoutIdSet.has(entry.item.id) &&
              !tailCheckinIdSet.has(entry.item.id) &&
              !flow.departAnchors.some((d) => d.item.id === entry.item.id);
            const showLeg = idx === 0 && Boolean(lastSourceBeforeReturn);
            return (
              <React.Fragment key={`return_${entry.item.id}`}>
                {showLeg &&
                  renderHotelLegStrip(
                    `leg_return_${entry.item.id}`,
                    getStopEndCoords(lastSourceBeforeReturn),
                    getStopStartCoords(entry),
                    'return',
                  )}
                {renderStayBookendNode(entry, 'return', { isFirst, isLast, primaryDomId })}
              </React.Fragment>
            );
          })}
        </div>
      )}

      {flow.transitTransports.length > 0 && (
        <section className="sw-staying-section" aria-labelledby="transit_transport_heading">
          <div className="sw-untimed-header">
            <h2 id="transit_transport_heading" className="sw-untimed-divider">
              在途交通
            </h2>
            <span className="sw-untimed-rule" aria-hidden="true" />
          </div>

          <div className="sw-untimed-list" role="list" aria-label={`${dayLabel} 在途交通`}>
            {flow.transitTransports.map((entry) =>
              renderStopNode(entry, {
                isFirst: false,
                isLast: false,
                isUntimed: false,
                prevEndClock: null,
              }),
            )}
          </div>
        </section>
      )}

      {standaloneUntimedStops.length > 0 && (
        <section
          className="sw-untimed-section sw-pending-info-section"
          data-after-timed={hasConnectedRail ? 'true' : undefined}
          aria-labelledby="untimed_stops_heading"
        >
          <div className="sw-pending-info-header">
            <span className="sw-pending-info-rail-col" aria-hidden="true">
              <span className="sw-pending-info-rail-dot" />
            </span>
            <h2 id="untimed_stops_heading" className="sw-pending-info-pill tabular-nums">
              <svg
                className="sw-pending-info-icon shrink-0"
                width="14"
                height="14"
                viewBox="0 0 16 16"
                fill="none"
                aria-hidden="true"
              >
                <path
                  d="M10.9 2.5a1.56 1.56 0 0 1 2.2 2.2L6.5 11.3 3.2 12.4l1.1-3.3 6.6-6.6Z"
                  fill="rgba(245, 158, 11, 0.24)"
                  stroke="currentColor"
                  strokeWidth="1.45"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M9.6 3.8L11.8 6"
                  stroke="currentColor"
                  strokeWidth="1.35"
                  strokeLinecap="round"
                />
                <circle cx="8.6" cy="13.2" r="0.85" fill="currentColor" opacity="0.85" />
                <circle cx="11.4" cy="13.2" r="0.85" fill="currentColor" opacity="0.52" />
                <circle cx="14.0" cy="13.2" r="0.85" fill="currentColor" opacity="0.28" />
              </svg>
              <span>待补充信息</span>
              <span className="sw-pending-info-count">{standaloneUntimedStops.length}</span>
            </h2>
            <span className="sw-pending-info-rule" aria-hidden="true" />
          </div>

          <div
            className="sw-untimed-list"
            role="list"
            aria-label={`${dayLabel} 待补充信息项目`}
          >
            {standaloneUntimedStops.map((entry) =>
              renderStopNode(entry, {
                isFirst: false,
                isLast: false,
                isUntimed: true,
                prevEndClock:
                  spans.length > 0 ? spans[spans.length - 1]?.endClock || null : null,
              }),
            )}
          </div>
        </section>
      )}

      {/* Continuing Stay on a Day with Zero Daytime Stops: One Calm Card + Quick Add */}
      {flow.loneStaying.length > 0 && (
        <section className="sw-staying-section" aria-labelledby="staying_overnight_heading">
          <div className="sw-untimed-header">
            <h2 id="staying_overnight_heading" className="sw-untimed-divider">
              当晚住宿
            </h2>
            <span className="sw-untimed-rule" aria-hidden="true" />
          </div>

          <div className="sw-staying-list" role="list" aria-label={`${dayLabel} 连住住宿`}>
            {flow.loneStaying.map((entry) => {
              const item = entry.item;
              const isHighlighted = highlightedItemId === item.id;
              const isBeacon = beaconItemId === item.id;
              const staySpan = getStaySpanInfo(item, days);
              const recLabel = formatStayReceptionLabel(item);
              const hasMainCoords = item.mainLocation?.mode === 'coords';
              const digest = extractStopDigest(item);
              const hasGuideNotes = Boolean(
                item.note.trim() ||
                  (item.contentBlocks ?? []).some((b) =>
                    b.type === 'divider'
                      ? false
                      : b.type === 'table'
                        ? b.rows.some((r) => r.some((c) => c.text.trim()))
                        : b.type === 'image'
                          ? Boolean(b.imageId)
                          : Boolean(b.text.trim()),
                  ),
              );

              return (
                <article
                  key={item.id}
                  id={`schedule-stop-${item.id}`}
                  role="listitem"
                  className="sw-staying-card"
                  data-highlighted={isHighlighted ? 'true' : undefined}
                  data-beacon={isBeacon ? 'true' : undefined}
                  onClick={() => onSelectStop(item.id, true)}
                >
                  <div className="sw-staying-card-top">
                    <div className="sw-staying-badges tabular-nums">
                      <span className="sw-stay-role-pill" data-role="staying">
                        <BedDouble className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                        <span>{getStayRoleLabel('staying', entry.stayMeta)}</span>
                      </span>
                      {!hasMainCoords && (
                        <FieldSignalBeacon
                          tone="critical"
                          icon="pin"
                          size="sm"
                          placement="bottom-start"
                          message="尚未选定酒店位置，地图暂不落点"
                        />
                      )}
                      {staySpan && (
                        <span className="sw-staying-meta-text">{staySpan.label}</span>
                      )}
                      {recLabel && (
                        <>
                          <span className="sw-stop-head-dot" aria-hidden="true" />
                          <span className="sw-staying-meta-text">{recLabel}</span>
                        </>
                      )}
                      {entry.countsBudgetOnDay &&
                        entry.dayBudget &&
                        entry.dayBudget.amount !== null && (
                          <>
                            <span className="sw-stop-head-dot" aria-hidden="true" />
                            <span className="sw-stay-anchor-budget">
                              <CurrencyAmount
                                budget={entry.dayBudget}
                                size="xs"
                                muted={entry.dayBudget.amount === 0}
                              />
                              {entry.dayBudgetOrigin === 'split' && (
                                <span className="sw-stay-budget-origin-tag">均摊</span>
                              )}
                            </span>
                          </>
                        )}
                    </div>

                    <div onClick={(e) => e.stopPropagation()}>
                      <DropdownMenu>
                        <DropdownMenuTrigger>
                          <BeIconButton
                            icon={<MoreHorizontal className="size-4" />}
                            label={`${item.name} 更多操作`}
                            variant="ghost"
                            compact
                          />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-44">
                          <DropdownMenuItem onSelect={() => onOpenFullEdit(item)} className="gap-2">
                            <Calendar className="size-3.5 text-muted-foreground" />
                            <span>调整入离日期</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => onOpenReaderSheet(item)} className="gap-2">
                            <BookOpen className="size-3.5 text-muted-foreground" />
                            <span>查看攻略</span>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem onSelect={() => onUnscheduleItem(item)} className="gap-2">
                            <XCircle className="size-3.5 text-muted-foreground" />
                            <span>移出计划</span>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>

                  <div className="sw-staying-card-body">
                    <div className="sw-stop-title-row">
                      <h3 className="sw-stop-title" title={item.name}>
                        {item.name}
                      </h3>
                      <CategoryPill category="stay" size="sm" />
                      <RatingStampBadge rating={item.rating} category="stay" variant="stamp" />
                    </div>

                    {hasMainCoords && item.mainLocation?.mode === 'coords' ? (
                      <div className="sw-stop-location-block">
                        <div className="sw-stop-location-row">
                          <button
                            type="button"
                            className="sw-loc-map-trigger"
                            onClick={(e) => {
                              e.stopPropagation();
                              onSelectStop(item.id, true);
                            }}
                          >
                            <span className="sw-loc-map-pin-glyph" aria-hidden="true">
                              <MapPin className="size-3.5" />
                            </span>
                            <span className="sw-location-primary">{item.mainLocation.name}</span>
                          </button>
                        </div>
                        {item.mainLocation.address &&
                          item.mainLocation.address !== item.mainLocation.name && (
                            <div className="sw-stop-addr-line" title={item.mainLocation.address}>
                              {item.mainLocation.address}
                            </div>
                          )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="sw-loc-unlocated-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onLocateItem(item);
                        }}
                      >
                        <MapPin className="size-3.5 shrink-0" strokeWidth={1.7} aria-hidden="true" />
                        <span>未选地点</span>
                        <span className="sw-loc-unlocated-cta">去选点</span>
                      </button>
                    )}
                  </div>

                  {(() => {
                    const stayMedia = getItemDisplayMediaEntries(item, mediaMap);
                    return stayMedia.length > 0 ? (
                      <StopPhotoStrip
                        item={item}
                        entries={stayMedia}
                        variant="card"
                        onOpenLightbox={onOpenLightbox}
                      />
                    ) : null;
                  })()}

                  <div className="sw-stop-action-footer" onClick={(e) => e.stopPropagation()}>
                    <div className="sw-stop-footer-actions">
                      {hasMainCoords && item.mainLocation?.mode === 'coords' ? (
                        <NavigationDropdown
                          location={item.mainLocation}
                          variant="pill"
                          emphasis="primary"
                          placement="bottom-start"
                        />
                      ) : (
                        <button
                          type="button"
                          className="sw-stop-footer-primary-btn"
                          onClick={() => onLocateItem(item)}
                        >
                          <MapPin className="size-3.5" strokeWidth={2} aria-hidden="true" />
                          <span>选定地点</span>
                        </button>
                      )}
                      {hasGuideNotes ? (
                        <button
                          type="button"
                          className="sw-stop-footer-secondary-btn"
                          onClick={() => onOpenReaderSheet(item)}
                        >
                          <BookOpen className="size-3.5 shrink-0" strokeWidth={1.85} aria-hidden="true" />
                          <span>查看攻略</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="sw-stop-footer-secondary-btn sw-stop-footer-secondary-btn--subtle"
                          onClick={() => onOpenFullEdit(item)}
                        >
                          <Pencil className="size-3 shrink-0" strokeWidth={1.85} aria-hidden="true" />
                          <span>补充攻略</span>
                        </button>
                      )}
                    </div>
                    {digest.todoTotal > 0 && (
                      <span className="sw-stop-detail-meta tabular-nums">
                        待办 {digest.todoChecked}/{digest.todoTotal}
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          <div className="sw-lone-stay-cta-row">
            <Button variant="outline" size="sm" onClick={onOpenEnqueuePopup}>
              <Plus className="size-3.5" />
              <span>添加行程</span>
            </Button>
          </div>
        </section>
      )}
    </div>
  );
};
