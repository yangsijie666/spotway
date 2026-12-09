"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowRight,
  ArrowUpRight,
  CalendarOff,
  ChevronDown,
  Clock,
  Eraser,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/motion/dropdown-menu';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/motion/tabs';
import { Tooltip } from '@/components/motion/tooltip';
import { BePopover } from '@/components/ui/BePopover';
import { SPRING_LAYOUT } from '@/lib/ease';
import type {
  CurrencyCode,
  Day,
  DayScheduleEntry,
  FocusBeaconRequest,
  GuideItem,
} from '../../domain/types';
import {
  type DayScheduleIssue,
  analyzeDayScheduleTimings,
  collectDayEntryIssues,
  computeTripBudgetAnalytics,
  formatDayDate,
  formatMoneyForCurrency,
  getCurrencyMeta,
  getDayScheduleEntries,
  getItemDisplayMediaEntries,
  getOrderedCurrencyEntries,
  minToTime,
  prefersReducedMotion,
  sortTimedDayEntries,
  timeToMin,
} from '../../domain/helpers';
import { CurrencyIcon, MultiCurrencySummary } from '../../components/CurrencyDisplay';
import { DayGalleryPill, type DayGalleryReelItem } from '../../components/StopPhotoStrip';
import type { LightboxState, ViewerMode } from '../guide/PhotoLightboxModal';
import { ScheduleTimeline } from './ScheduleTimeline';
import { ScheduleRouteMap } from './ScheduleRouteMap';
import { StopReaderSheet } from './StopCardReader';
import { AddStopsModal } from './AddStopsModal';

function shortTagForIssue(issue: DayScheduleIssue): string {
  if (issue.kind === 'closed') return issue.label.includes('闭馆') ? '闭馆' : '店休';
  if (issue.kind === 'overlap') return '冲突';
  if (issue.kind === 'unlocated') return '待选点';
  if (issue.label.includes('营业') || issue.label.includes('开放')) return '超时段';
  if (issue.label.includes('接待')) return '非接待';
  return issue.label;
}

function summarizeDayIssues(issues: ReadonlyArray<DayScheduleIssue>): {
  parts: string[];
  hasMore: boolean;
  emblemKind: DayScheduleIssue['kind'] | 'mixed';
} {
  if (issues.length === 1) {
    const first = issues[0];
    return {
      parts: [first.label],
      hasMore: false,
      emblemKind: first.kind,
    };
  }
  const priorityOrder: Record<DayScheduleIssue['kind'], number> = {
    closed: 0,
    overlap: 1,
    biz: 2,
    unlocated: 3,
  };
  const ordered = [...issues].sort((a, b) => priorityOrder[a.kind] - priorityOrder[b.kind]);
  const seen = new Set<string>();
  const uniqueTags: string[] = [];
  for (const it of ordered) {
    const tag = shortTagForIssue(it);
    if (!seen.has(tag)) {
      seen.add(tag);
      uniqueTags.push(tag);
    }
  }
  if (uniqueTags.length === 1) {
    const only = uniqueTags[0];
    const display =
      only === '店休' ? '多处店休' : only === '冲突' ? '行程冲突' : only;
    return {
      parts: [display],
      hasMore: false,
      emblemKind: ordered[0].kind,
    };
  }
  return {
    parts: uniqueTags.slice(0, 2),
    hasMore: uniqueTags.length > 2,
    emblemKind: 'mixed',
  };
}

function renderIssueGlyph(kind: DayScheduleIssue['kind'] | 'mixed', size: 'pill' | 'row' = 'pill') {
  const iconPx = size === 'pill' ? 11 : 12;
  if (kind === 'closed') {
    return <CalendarOff style={{ width: iconPx, height: iconPx }} strokeWidth={2.25} aria-hidden="true" />;
  }
  if (kind === 'overlap') {
    const vennPx = size === 'pill' ? 12.5 : 13.5;
    return (
      <svg viewBox="0 0 16 16" width={vennPx} height={vennPx} fill="none" aria-hidden="true">
        <circle cx="5.8" cy="8" r="3.8" stroke="currentColor" strokeWidth="1.5" />
        <circle cx="10.2" cy="8" r="3.8" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 4.9 A3.8 3.8 0 0 1 8 11.1 A3.8 3.8 0 0 1 8 4.9 Z" fill="currentColor" />
      </svg>
    );
  }
  if (kind === 'unlocated') {
    return <MapPin style={{ width: iconPx, height: iconPx }} strokeWidth={2.25} aria-hidden="true" />;
  }
  // Swiss Schedule-Wedge Dial: bespoke itinerary check emblem for time advisories & mixed alerts
  const dialPx = size === 'pill' ? 12 : 13;
  return (
    <svg viewBox="0 0 16 16" width={dialPx} height={dialPx} fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.5" />
      <path d="M8 8 L8 3.8 A4.2 4.2 0 0 1 12.2 8 Z" fill="currentColor" />
      <circle cx="8" cy="8" r="1" fill="currentColor" />
    </svg>
  );
}

interface DayThemeInlineTitleProps {
  dayId: string;
  dayLabel: string;
  value: string;
  onCommit: (nextTitle: string) => void;
}

const DayThemeInlineTitle: React.FC<DayThemeInlineTitleProps> = ({
  dayId,
  dayLabel,
  value,
  onCommit,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    setDraft(value);
  }, [dayId, value]);

  const isEmpty = draft.trim().length === 0;
  const placeholderText = focused ? '输入当日主题…' : '添加当日主题';
  const sizerText = draft.length > 0 ? draft : placeholderText;

  return (
    <div
      className="sw-day-theme-wrap"
      data-focused={focused ? 'true' : undefined}
      data-empty={isEmpty ? 'true' : undefined}
      onClick={() => {
        if (!focused) {
          inputRef.current?.focus();
        }
      }}
    >
      <span className="sw-day-theme-field">
        <span className="sw-day-theme-sizer" aria-hidden="true">
          {sizerText}
        </span>
        <input
          ref={inputRef}
          type="text"
          size={1}
          className="sw-day-theme-input"
          aria-label={`${dayLabel} 当日主题`}
          placeholder={placeholderText}
          value={draft}
          onFocus={() => setFocused(true)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={() => {
            setFocused(false);
            const trimmed = draft.trim();
            setDraft(trimmed);
            if (trimmed !== value) {
              onCommit(trimmed);
            }
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return;
            if (e.key === 'Enter') {
              e.preventDefault();
              inputRef.current?.blur();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setDraft(value);
              window.requestAnimationFrame(() => inputRef.current?.blur());
            }
          }}
        />
      </span>
      <span className="sw-day-theme-pencil" aria-hidden="true">
        <Pencil className="size-3.5" strokeWidth={1.85} />
      </span>
    </div>
  );
};

interface Props {
  days: Day[];
  activeDayId: string;
  startDate: string;
  defaultCurrency: CurrencyCode;
  displayCurrency: CurrencyCode;
  guideItems: GuideItem[];
  mediaMap: Record<string, string>;
  highlightedItemId: string | null;
  focusBeacon?: FocusBeaconRequest | null;
  onSelectStop: (itemId: string | null) => void;
  onChangeActiveDay: (dayId: string) => void;
  onAddDay: () => void;
  onDeleteDay: (day: Day, dayIndex: number) => void;
  onClearDayStops: (day: Day, dayIndex: number) => void;
  onUpdateDayTitle: (dayId: string, title: string) => void;
  onScheduleItemToDay: (item: GuideItem, dayId: string) => void;
  onBatchScheduleItemsToDay: (items: GuideItem[], dayId: string) => void;
  onUnscheduleItem: (item: GuideItem) => void;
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
  onOpenFullEdit: (item: GuideItem) => void;
  onOpenLightbox: (item: GuideItem, startIdx?: number, mode?: ViewerMode) => void;
  onOpenDayGallery?: (state: LightboxState) => void;
  onPreviewLocation: (item: GuideItem, initialFocusId?: string) => void;
  onCreateStopInDay: (dayId: string) => void;
}

export const SchedulePage: React.FC<Props> = ({
  days,
  activeDayId,
  startDate,
  defaultCurrency,
  displayCurrency,
  guideItems,
  mediaMap,
  highlightedItemId,
  focusBeacon = null,
  onSelectStop,
  onChangeActiveDay,
  onAddDay,
  onDeleteDay,
  onClearDayStops,
  onUpdateDayTitle,
  onScheduleItemToDay,
  onBatchScheduleItemsToDay,
  onUnscheduleItem,
  onUpdateInlineItem,
  onToggleTodoBlock,
  onLocateItem,
  onSwapBackupToMain,
  onOpenFullEdit,
  onOpenLightbox,
  onOpenDayGallery,
  onPreviewLocation,
  onCreateStopInDay,
}) => {
  const reduce = useReducedMotion() ?? false;
  const [enqueueOpen, setEnqueueOpen] = useState(false);
  const [dayBudgetOpen, setDayBudgetOpen] = useState(false);
  const [dayIssuesOpen, setDayIssuesOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<'timeline' | 'map'>('timeline');
  const [beaconItemId, setBeaconItemId] = useState<string | null>(null);
  const [mapFocusSeq, setMapFocusSeq] = useState(0);
  const [readerSheetItemId, setReaderSheetItemId] = useState<string | null>(null);
  const tabsBarRef = useRef<HTMLDivElement | null>(null);

  const handleInspectStopFromMap = (itemId: string) => {
    onSelectStop(itemId);
    setReaderSheetItemId(itemId);
  };

  const scrollToStopCard = (itemId: string) => {
    onSelectStop(itemId);
    setBeaconItemId(itemId);
    if (typeof window !== 'undefined' && window.innerWidth <= 900) {
      setMobilePane('timeline');
    }
    window.setTimeout(() => {
      const el = document.getElementById(`schedule-stop-${itemId}`);
      el?.scrollIntoView({
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
        block: 'center',
      });
    }, 40);
    window.setTimeout(() => {
      setBeaconItemId((curr) => (curr === itemId ? null : curr));
    }, 750);
  };

  useEffect(() => {
    if (!focusBeacon || focusBeacon.dayId !== activeDayId) return undefined;

    setMobilePane('timeline');
    setBeaconItemId(null);

    let rafInner = 0;
    const rafOuter = window.requestAnimationFrame(() => {
      rafInner = window.requestAnimationFrame(() => {
        setBeaconItemId(focusBeacon.itemId);
        const stopEl = document.getElementById(`schedule-stop-${focusBeacon.itemId}`);
        stopEl?.scrollIntoView({
          behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          block: 'center',
        });
      });
    });

    const clearTimer = window.setTimeout(() => {
      setBeaconItemId((curr) => (curr === focusBeacon.itemId ? null : curr));
    }, 700);

    return () => {
      window.cancelAnimationFrame(rafOuter);
      if (rafInner) window.cancelAnimationFrame(rafInner);
      window.clearTimeout(clearTimer);
    };
  }, [focusBeacon, activeDayId]);

  useEffect(() => {
    const hasAnyOnActive = getDayScheduleEntries(guideItems, days, activeDayId).length > 0;
    if (!hasAnyOnActive) {
      setMobilePane('timeline');
    }
  }, [activeDayId, guideItems, days]);

  useEffect(() => {
    setDayBudgetOpen(false);
    setDayIssuesOpen(false);
    setReaderSheetItemId(null);
  }, [activeDayId]);

  const selectedIndex = Math.max(
    0,
    days.findIndex((d) => d.id === activeDayId),
  );
  const currentDay = days[selectedIndex] || days[0];

  const unscheduledCount = useMemo(
    () => guideItems.filter((i) => !i.dayId).length,
    [guideItems],
  );

  const activeDayOrdered = useMemo(() => {
    if (!currentDay) {
      return {
        timed: [] as DayScheduleEntry[],
        untimed: [] as DayScheduleEntry[],
        staying: [] as DayScheduleEntry[],
        ordered: [] as DayScheduleEntry[],
        locatedCount: 0,
      };
    }
    const dayEntries = getDayScheduleEntries(guideItems, days, currentDay.id);
    const staying = dayEntries.filter((e) => e.stayRole === 'staying');
    const activeEntries = dayEntries.filter((e) => e.stayRole !== 'staying');
    const timed = activeEntries
      .filter((e) => timeToMin(e.effectiveStartTime) !== null)
      .sort(
        (a, b) =>
          (timeToMin(a.effectiveStartTime) ?? 0) - (timeToMin(b.effectiveStartTime) ?? 0),
      );
    const untimed = activeEntries.filter((e) => timeToMin(e.effectiveStartTime) === null);
    const ordered = [...timed, ...untimed, ...staying];
    const locatedCount = ordered.filter((e) => e.item.mainLocation?.mode === 'coords').length;
    return { timed, untimed, staying, ordered, locatedCount };
  }, [guideItems, days, currentDay]);

  return (
    <section className="sw-page-stack" aria-labelledby="schedule_page_heading">
      <h1 id="schedule_page_heading" className="sr-only">
        计划
      </h1>

      <div className="sw-schedule-tabs-wrap">
        <Tabs
          value={currentDay?.id ?? ''}
          variant="underline"
          labels={{ scrollLeft: '向左滚动', scrollRight: '向右滚动' }}
          onValueChange={(nextId) => {
            onChangeActiveDay(nextId);
            onSelectStop(null);
          }}
        >
          <div ref={tabsBarRef} className="sw-day-tabs-bar">
            {days.length === 1 ? (
              <div className="sw-day-tabs-tray">
                <div className="sw-single-day-bar-label">
                  <strong className="font-semibold text-foreground">Day 1</strong>
                  {formatDayDate(startDate, 0) && (
                    <span className="sw-day-tab-date tabular-nums">
                      {formatDayDate(startDate, 0)}
                    </span>
                  )}
                  {(() => {
                    const day0Entries = getDayScheduleEntries(guideItems, days, days[0].id);
                    const placeCount = day0Entries.filter(
                      (e) => e.item.category !== 'transport' && e.stayRole !== 'staying',
                    ).length;
                    const c0 = placeCount > 0 ? placeCount : day0Entries.length;
                    return c0 > 0 ? (
                      <span className="sw-day-tab-count sw-day-tab-count--active tabular-nums">
                        {c0}
                      </span>
                    ) : null;
                  })()}
                </div>
              </div>
            ) : (
              <div className="sw-day-tabs-tray min-w-0">
                <TabsList
                  className="sw-day-tabs-list"
                  wrapperClassName="sw-day-tabs-list-wrap"
                >
                  {days.map((day, idx) => {
                    const dayEntries = getDayScheduleEntries(guideItems, days, day.id);
                    const placeTabCount = dayEntries.filter(
                      (e) => e.item.category !== 'transport' && e.stayRole !== 'staying',
                    ).length;
                    const count = placeTabCount > 0 ? placeTabCount : dayEntries.length;
                    const tabIssues = collectDayEntryIssues(dayEntries, startDate, idx);
                    const tabSeverity = tabIssues.some((x) => x.severity === 'critical')
                      ? 'critical'
                      : tabIssues.length > 0
                        ? 'warn'
                        : null;
                    const dateLabel = formatDayDate(startDate, idx);
                    const triggerNode = (
                      <TabsTrigger
                        key={day.id}
                        value={day.id}
                        className="sw-day-tab-trigger"
                        indicatorClassName="sw-day-tab-indicator"
                        data-has-alert={tabSeverity ?? undefined}
                      >
                        <span className="sw-day-tab-inner">
                          <span className="sw-day-tab-label">Day {idx + 1}</span>
                          {dateLabel && (
                            <span className="sw-day-tab-date tabular-nums">{dateLabel}</span>
                          )}
                          {count > 0 && (
                            <span className="sw-day-tab-count tabular-nums">{count}</span>
                          )}
                          {tabSeverity && (
                            <span
                              className="sw-day-tab-alert-dot"
                              data-severity={tabSeverity}
                              aria-label={`${tabIssues.length} 处需注意`}
                            />
                          )}
                        </span>
                      </TabsTrigger>
                    );
                    return day.title.trim() ? (
                      <Tooltip key={day.id} content={day.title.trim()} openOnTap={false}>
                        <span className="inline-flex shrink-0">{triggerNode}</span>
                      </Tooltip>
                    ) : (
                      triggerNode
                    );
                  })}
                </TabsList>
              </div>
            )}

            <button
              type="button"
              className="sw-day-add-btn"
              onClick={onAddDay}
              aria-label="加一天"
            >
              <span className="sw-day-add-icon" aria-hidden="true">
                <Plus className="size-3 shrink-0" strokeWidth={2.4} />
              </span>
              <span className="sw-day-add-btn-text">加一天</span>
            </button>
          </div>

          {days.map((day, idx) => {
            const isSelectedDay = idx === selectedIndex;
            const dayEntries = getDayScheduleEntries(guideItems, days, day.id);
            const stayingEntries = dayEntries.filter((e) => e.stayRole === 'staying');
            const activeEntries = dayEntries.filter((e) => e.stayRole !== 'staying');
            const timedEntries = sortTimedDayEntries(activeEntries, startDate);
            const untimedEntries = activeEntries.filter(
              (e) => timeToMin(e.effectiveStartTime) === null,
            );
            const orderedEntries = [...timedEntries, ...untimedEntries, ...stayingEntries];

            const dayLabel = `Day ${idx + 1}`;
            const dayNumeral = String(idx + 1).padStart(2, '0');
            const dateText = formatDayDate(startDate, idx);
            const dayBudgetItems = dayEntries
              .filter((e) => e.countsBudgetOnDay && e.dayBudget && e.dayBudget.amount !== null)
              .map((e) => ({ ...e.item, budget: e.dayBudget }));
            const dayBudgetEntries = getOrderedCurrencyEntries(dayBudgetItems, defaultCurrency);
            const dayAnalytics = computeTripBudgetAnalytics(
              dayBudgetItems,
              defaultCurrency,
              null,
              displayCurrency,
            );
            const displayCurMeta = getCurrencyMeta(displayCurrency);

            const placeCount = activeEntries.filter((e) => e.item.category !== 'transport').length;
            const transportCount = activeEntries.filter((e) => e.item.category === 'transport').length;
            const stayingCount = stayingEntries.length;
            const primaryClearableCount = guideItems.filter((g) => g.dayId === day.id).length;

            // Day time window & unified day attention issues (closed, outside hours, overlap, unlocated)
            const { spans } = analyzeDayScheduleTimings(timedEntries, startDate);
            let minDisplayStartMin: number | null = null;
            let maxEndLocalMin: number | null = null;
            let maxEndClock = '';
            let maxEndDayOffset = 0;

            for (let i = 0; i < spans.length; i++) {
              const span = spans[i];
              const dispStartMin = timeToMin(span.displayStartClock || '');
              if (
                dispStartMin !== null &&
                (minDisplayStartMin === null || dispStartMin < minDisplayStartMin)
              ) {
                minDisplayStartMin = dispStartMin;
              }
              const candidateEnd = span.endLocalMin ?? span.startMin;
              if (candidateEnd !== null && (maxEndLocalMin === null || candidateEnd > maxEndLocalMin)) {
                maxEndLocalMin = candidateEnd;
                maxEndDayOffset = span.endDayOffset;
                maxEndClock =
                  span.endClock ||
                  span.displayStartClock ||
                  (span.startMin !== null ? minToTime(span.startMin) : '');
              }
            }

            const dayIssues = collectDayEntryIssues(dayEntries, startDate, idx);
            const hasCriticalIssue = dayIssues.some((x) => x.severity === 'critical');
            const issueSummary = dayIssues.length > 0 ? summarizeDayIssues(dayIssues) : null;

            const firstTime = minDisplayStartMin !== null ? minToTime(minDisplayStartMin) : '';
            const dayWindowText =
              firstTime && maxEndClock && (firstTime !== maxEndClock || maxEndDayOffset > 0)
                ? `${firstTime} – ${maxEndClock}${maxEndDayOffset > 0 ? ` +${maxEndDayOffset}` : ''}`
                : firstTime;

            // Collect all photos across today's stops in itinerary order for the 1-tap Day Gallery Lightbox
            const seenReelItemIds = new Set<string>();
            const dayMediaReel: DayGalleryReelItem[] = [];
            for (const entry of [...orderedEntries, ...stayingEntries]) {
              if (seenReelItemIds.has(entry.item.id)) continue;
              seenReelItemIds.add(entry.item.id);
              const stopMedia = getItemDisplayMediaEntries(entry.item, mediaMap);
              for (const m of stopMedia) {
                dayMediaReel.push({
                  id: m.id,
                  url: m.url,
                  caption: m.caption?.trim()
                    ? `${entry.item.name} · ${m.caption.trim()}`
                    : entry.item.name,
                  isCover: m.isCover,
                });
              }
            }

            return (
              <TabsContent key={day.id} value={day.id} className="mt-0 pt-0">
                <div className="sw-day-panel-body">
                  <header className="sw-field-masthead">
                    <div className="sw-field-identity">
                      <div className="sw-day-numeral-block tabular-nums" aria-hidden="true">
                        <span className="sw-day-numeral-eyebrow">DAY</span>
                        <span className="sw-day-numeral-val">{dayNumeral}</span>
                      </div>

                      <div className="sw-field-title-stack">
                        <DayThemeInlineTitle
                          dayId={day.id}
                          dayLabel={dayLabel}
                          value={day.title}
                          onCommit={(nextTitle) => onUpdateDayTitle(day.id, nextTitle)}
                        />

                        <div className="sw-field-meta-row tabular-nums">
                          {dateText && (
                            <>
                              <span className="sw-field-date-label">{dateText}</span>
                              <span className="sw-field-sep" aria-hidden="true" />
                            </>
                          )}

                          {dayEntries.length > 0 ? (
                            <span className="sw-day-count-summary">
                              {placeCount > 0 && (
                                <span>
                                  <strong>{placeCount}</strong> 站
                                </span>
                              )}
                              {placeCount > 0 && transportCount > 0 && (
                                <span className="sw-field-sep" aria-hidden="true" />
                              )}
                              {transportCount > 0 && (
                                <span>
                                  <strong>{transportCount}</strong> 段交通
                                </span>
                              )}
                              {(placeCount > 0 || transportCount > 0) && stayingCount > 0 && (
                                <span className="sw-field-sep" aria-hidden="true" />
                              )}
                              {stayingCount > 0 && (
                                <span>
                                  <strong>{stayingCount}</strong> 处连住
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className="sw-meta-muted">暂无安排</span>
                          )}

                          {dayWindowText && (
                            <>
                              <span className="sw-field-sep" aria-hidden="true" />
                              <span className="sw-mono-inline">{dayWindowText}</span>
                            </>
                          )}

                          {dayBudgetEntries.length > 0 && (
                            <>
                              <span className="sw-field-sep" aria-hidden="true" />
                              <span className="sw-field-budget-inline">
                                {dayAnalytics.hasFxConversion || dayBudgetEntries.length > 1 ? (
                                  <BePopover
                                    isOpen={dayBudgetOpen && currentDay?.id === day.id}
                                    onClose={() => setDayBudgetOpen(false)}
                                    placement="bottom-start"
                                    zIndex={600}
                                    role="dialog"
                                    label={`${dayLabel} 花费折合明细`}
                                    trigger={(tp) => (
                                      <button
                                        {...tp}
                                        type="button"
                                        className="sw-day-budget-btn tabular-nums"
                                        onClick={() => setDayBudgetOpen((p) => !p)}
                                      >
                                        <CurrencyIcon code={displayCurrency} size={13} />
                                        <strong>
                                          {displayCurMeta.symbol}
                                          {formatMoneyForCurrency(
                                            dayAnalytics.totalSpent,
                                            displayCurrency,
                                          )}
                                        </strong>
                                      </button>
                                    )}
                                    content={() => (
                                      <div className="sw-day-budget-popover">
                                        <div className="sw-popup-title">
                                          {dayLabel} 预计花费明细
                                        </div>
                                        <div className="sw-day-budget-list">
                                          {dayBudgetEntries.map((entry) => (
                                            <div key={entry.code} className="sw-currency-ledger-row">
                                              <span className="sw-currency-ledger-left">
                                                <CurrencyIcon code={entry.code} size={13} />
                                                <span>{entry.shortName}</span>
                                              </span>
                                              <strong className="sw-currency-ledger-val tabular-nums">
                                                {entry.symbol}
                                                {formatMoneyForCurrency(entry.amount, entry.code)}
                                              </strong>
                                            </div>
                                          ))}
                                        </div>
                                        {dayAnalytics.hasFxConversion && (
                                          <div className="sw-day-budget-fx-note">
                                            按参考汇率折合为 {displayCurMeta.shortName}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                  />
                                ) : (
                                  <MultiCurrencySummary
                                    entries={dayBudgetEntries}
                                    maxVisible={1}
                                    size="sm"
                                    placement="bottom-start"
                                    popoverHeading={`${dayLabel} 预计花费明细`}
                                  />
                                )}
                              </span>
                            </>
                          )}

                          {dayMediaReel.length > 0 && onOpenDayGallery && (
                            <>
                              <span className="sw-field-sep" aria-hidden="true" />
                              <DayGalleryPill
                                dayLabel={dayLabel}
                                items={dayMediaReel}
                                onOpen={() =>
                                  onOpenDayGallery({
                                    title: `${dayLabel} 图集`,
                                    urls: dayMediaReel.map((m) => m.url),
                                    mediaIds: dayMediaReel.map((m) => m.id),
                                    captions: dayMediaReel.map((m) => m.caption),
                                    coverFlags: dayMediaReel.map((m) => Boolean(m.isCover)),
                                    index: 0,
                                    initialMode: dayMediaReel.length >= 3 ? 'grid' : 'single',
                                  })
                                }
                              />
                            </>
                          )}

                          {dayIssues.length > 0 && issueSummary && (
                            <>
                              <span className="sw-field-sep" aria-hidden="true" />
                              {dayIssues.length === 1 ? (
                                <button
                                  type="button"
                                  className="sw-day-alert-pill tabular-nums"
                                  data-severity={hasCriticalIssue ? 'critical' : 'warn'}
                                  onClick={() => scrollToStopCard(dayIssues[0].itemId)}
                                  title={`${dayIssues[0].itemName} · ${dayIssues[0].label}（点击定位）`}
                                >
                                  <span className="sw-day-alert-emblem" aria-hidden="true">
                                    {renderIssueGlyph(issueSummary.emblemKind, 'pill')}
                                  </span>
                                  <span className="sw-day-alert-summary">
                                    {issueSummary.parts[0]}
                                  </span>
                                  <ArrowUpRight
                                    className="sw-day-alert-arrow size-3 shrink-0"
                                    strokeWidth={2.2}
                                    aria-hidden="true"
                                  />
                                </button>
                              ) : (
                                <BePopover
                                  isOpen={dayIssuesOpen && currentDay?.id === day.id}
                                  onClose={() => setDayIssuesOpen(false)}
                                  placement="bottom-start"
                                  zIndex={600}
                                  role="dialog"
                                  label={`${dayLabel} 行程核对`}
                                  trigger={(tp) => (
                                    <button
                                      {...tp}
                                      type="button"
                                      className="sw-day-alert-pill tabular-nums"
                                      data-severity={hasCriticalIssue ? 'critical' : 'warn'}
                                      aria-expanded={dayIssuesOpen && currentDay?.id === day.id}
                                      onClick={() => setDayIssuesOpen((p) => !p)}
                                    >
                                      <span className="sw-day-alert-emblem" aria-hidden="true">
                                        {renderIssueGlyph(issueSummary.emblemKind, 'pill')}
                                      </span>
                                      <span className="sw-day-alert-summary">
                                        {issueSummary.parts.map((part, pIdx) => (
                                          <React.Fragment key={part}>
                                            {pIdx > 0 && (
                                              <span className="sw-day-alert-dot" aria-hidden="true">·</span>
                                            )}
                                            <span>{part}</span>
                                          </React.Fragment>
                                        ))}
                                        {issueSummary.hasMore && (
                                          <span className="sw-day-alert-more">等</span>
                                        )}
                                      </span>
                                      <span className="sw-day-alert-count">
                                        {dayIssues.length}
                                      </span>
                                      <ChevronDown
                                        className="sw-day-alert-chev size-3 shrink-0"
                                        strokeWidth={2.2}
                                        aria-hidden="true"
                                      />
                                    </button>
                                  )}
                                  content={() => (
                                    <div className="sw-day-issues-popover">
                                      <div className="sw-day-issues-head">
                                        <span className="sw-day-issues-title">
                                          <span>行程核对</span>
                                          <span className="sw-day-issues-count tabular-nums">
                                            {dayIssues.length}
                                          </span>
                                        </span>
                                        <span className="sw-day-issues-day">{dayLabel}</span>
                                      </div>
                                      <div className="sw-day-issues-list">
                                        {dayIssues.map((issue, issueIdx) => (
                                          <button
                                            key={`${issue.itemId}_${issue.kind}_${issueIdx}`}
                                            type="button"
                                            className="sw-day-issue-row"
                                            onClick={() => {
                                              setDayIssuesOpen(false);
                                              scrollToStopCard(issue.itemId);
                                            }}
                                          >
                                            <span className="sw-day-issue-icon" aria-hidden="true">
                                              {renderIssueGlyph(issue.kind, 'row')}
                                            </span>
                                            <span className="sw-day-issue-name truncate">
                                              {issue.itemName}
                                            </span>
                                            <span className="sw-day-issue-tag">
                                              {issue.label}
                                            </span>
                                            <ArrowRight
                                              className="sw-day-issue-go size-3 shrink-0"
                                              aria-hidden="true"
                                            />
                                          </button>
                                        ))}
                                      </div>
                                    </div>
                                  )}
                                />
                              )}
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="sw-field-actions">
                      <button
                        type="button"
                        className="sw-masthead-add-btn"
                        data-has-count={unscheduledCount > 0 ? 'true' : undefined}
                        title={
                          unscheduledCount > 0
                            ? `添加行程（清单中还有 ${unscheduledCount} 项待排）`
                            : '添加行程'
                        }
                        onClick={() => setEnqueueOpen(true)}
                      >
                        <Plus className="sw-masthead-add-icon size-3.5 shrink-0" strokeWidth={2.3} aria-hidden="true" />
                        <span className="sw-enqueue-btn-full">添加行程</span>
                        <span className="sw-enqueue-btn-short">添加</span>
                        {unscheduledCount > 0 && (
                          <span className="sw-enqueue-trigger-badge tabular-nums">
                            {unscheduledCount}
                          </span>
                        )}
                      </button>

                      <DropdownMenu>
                        <DropdownMenuTrigger>
                          <button
                            type="button"
                            className="sw-masthead-more-btn"
                            aria-label={`${dayLabel} 更多操作`}
                          >
                            <MoreHorizontal className="size-4" strokeWidth={1.9} aria-hidden="true" />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-44">
                          <DropdownMenuItem
                            disabled={primaryClearableCount === 0}
                            onSelect={() => onClearDayStops(day, idx)}
                            className="gap-2"
                          >
                            <Eraser className="size-3.5 text-muted-foreground" />
                            <span>清空当天行程</span>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            tone="destructive"
                            disabled={days.length <= 1}
                            onSelect={() => onDeleteDay(day, idx)}
                            className="gap-2"
                          >
                            <Trash2 className="size-3.5" />
                            <span className="flex flex-col">
                              <span>删除这一天</span>
                              {days.length <= 1 && (
                                <span className="text-[11px] text-muted-foreground">
                                  至少保留 1 天
                                </span>
                              )}
                            </span>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </header>

                  <div className="sw-schedule-workspace">
                    {isSelectedDay && (
                      <div
                        className="sw-schedule-split"
                        data-mobile-pane={mobilePane}
                        data-empty={orderedEntries.length === 0 ? 'true' : undefined}
                      >
                        <ScheduleTimeline
                          dayLabel={dayLabel}
                          dayIndex={idx}
                          days={days}
                          startDate={startDate}
                          timedEntries={timedEntries}
                          untimedEntries={untimedEntries}
                          stayingEntries={stayingEntries}
                          mediaMap={mediaMap}
                          highlightedItemId={highlightedItemId}
                          beaconItemId={beaconItemId}
                          onSelectStop={(id, focusMap) => {
                            onSelectStop(id);
                            if (focusMap) {
                              setMapFocusSeq((n) => n + 1);
                              if (window.innerWidth <= 900) {
                                setMobilePane('map');
                              }
                            }
                          }}
                          onUpdateInlineItem={onUpdateInlineItem}
                          onToggleTodoBlock={onToggleTodoBlock}
                          onLocateItem={onLocateItem}
                          onSwapBackupToMain={onSwapBackupToMain}
                          onMoveItemToDay={onScheduleItemToDay}
                          onUnscheduleItem={onUnscheduleItem}
                          onOpenFullEdit={onOpenFullEdit}
                          onOpenReaderSheet={(target) => {
                            onSelectStop(target.id);
                            setReaderSheetItemId(target.id);
                          }}
                          onOpenLightbox={onOpenLightbox}
                          onPreviewLocation={onPreviewLocation}
                          onOpenEnqueuePopup={() => setEnqueueOpen(true)}
                        />

                        <ScheduleRouteMap
                          dayLabel={dayLabel}
                          dayIndex={idx}
                          startDate={startDate}
                          orderedEntries={orderedEntries}
                          mediaMap={mediaMap}
                          highlightedItemId={highlightedItemId}
                          focusSeq={mapFocusSeq}
                          visibleTrigger={`${day.id}_${mobilePane}`}
                          onSelectStop={(id) => onSelectStop(id)}
                          onInspectStop={handleInspectStopFromMap}
                          onOpenLightbox={onOpenLightbox}
                          onSwapBackupToMain={onSwapBackupToMain}
                          onOpenEnqueuePopup={() => setEnqueueOpen(true)}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </TabsContent>
            );
          })}
        </Tabs>
      </div>

      {/* Mobile Bottom Floating Frosted Switcher (<= 900px, frees ~168px above the fold) */}
      {activeDayOrdered.ordered.length > 0 && (
        <div
          className="sw-mobile-floating-switch"
          role="group"
          aria-label="移动端时间轴与地图切换"
        >
          <button
            type="button"
            className="sw-mobile-float-tab"
            aria-pressed={mobilePane === 'timeline'}
            onClick={() => setMobilePane('timeline')}
          >
            {mobilePane === 'timeline' && (
              <motion.span
                layoutId="sw-mobile-pane-pill"
                className="sw-mobile-float-thumb"
                transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
                aria-hidden="true"
              />
            )}
            <span className="sw-mobile-float-label">
              <Clock className="size-3.5" aria-hidden="true" />
              <span>时间轴</span>
              <span className="sw-mobile-float-num tabular-nums">
                {activeDayOrdered.ordered.length}
              </span>
            </span>
          </button>

          <button
            type="button"
            className="sw-mobile-float-tab"
            aria-pressed={mobilePane === 'map'}
            disabled={activeDayOrdered.locatedCount === 0}
            title={activeDayOrdered.locatedCount === 0 ? '当天暂无已定位站点' : undefined}
            onClick={() => setMobilePane('map')}
          >
            {mobilePane === 'map' && (
              <motion.span
                layoutId="sw-mobile-pane-pill"
                className="sw-mobile-float-thumb"
                transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
                aria-hidden="true"
              />
            )}
            <span className="sw-mobile-float-label">
              <MapPin className="size-3.5" aria-hidden="true" />
              <span>地图</span>
              <span className="sw-mobile-float-num tabular-nums">
                {activeDayOrdered.locatedCount}
              </span>
            </span>
          </button>
        </div>
      )}

      <AddStopsModal
        open={enqueueOpen}
        day={currentDay ?? null}
        dayIndex={selectedIndex}
        days={days}
        startDate={startDate}
        guideItems={guideItems}
        mediaMap={mediaMap}
        onClose={() => setEnqueueOpen(false)}
        onScheduleSingle={onScheduleItemToDay}
        onBatchSchedule={onBatchScheduleItemsToDay}
        onCreateNewInDay={onCreateStopInDay}
      />

      <StopReaderSheet
        item={
          readerSheetItemId
            ? guideItems.find((g) => g.id === readerSheetItemId) ?? null
            : null
        }
        stayEntry={
          readerSheetItemId
            ? activeDayOrdered.ordered.find((e) => e.item.id === readerSheetItemId) ?? null
            : null
        }
        days={days}
        dayLabel={`Day ${selectedIndex + 1}`}
        dayIndex={selectedIndex}
        startDate={startDate}
        mediaMap={mediaMap}
        onClose={() => setReaderSheetItemId(null)}
        onToggleTodoBlock={onToggleTodoBlock}
        onOpenLightbox={onOpenLightbox}
        onPreviewLocation={onPreviewLocation}
        onOpenFullEdit={onOpenFullEdit}
      />
    </section>
  );
};
