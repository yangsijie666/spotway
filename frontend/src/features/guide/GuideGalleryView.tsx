"use client";

import React from 'react';
import {
  BedDouble,
  Calendar,
  CalendarOff,
  CalendarPlus,
  ChevronDown,
  Clock,
  Landmark,
  MapPin,
  Store,
  Timer,
  TrainFront,
  Trash2,
  Utensils,
} from 'lucide-react';
import { Tooltip } from '@/components/motion/tooltip';
import { BeIconButton } from '@/components/ui/BeIconButton';
import { computeCrossTzElapsed, getTransportTimezoneSummary } from '@/lib/timezone';
import type { Day, GuideItem } from '../../domain/types';
import {
  checkClosedOnScheduledDay,
  checkOutsideBusinessHours,
  formatClosedDaysShort,
  formatDuration,
  formatStayBudgetSubHint,
  formatStayReceptionLabel,
  getCategoryMeta,
  getItemDisplayMediaEntries,
  getItemDisplayMediaIds,
  getStaySpanInfo,
  getTransportSpanInfo,
  hasAnyOpenHours,
  resolveTransportDurationMin,
  supportsBackupLocations,
  supportsMultiDayRange,
  supportsPerCapita,
  supportsRating,
  timeToMin,
} from '../../domain/helpers';
import { CurrencyAmount, PerCapitaBadge } from '../../components/CurrencyDisplay';
import { DaySelectMenu } from '../../components/DaySelectMenu';
import { DayRangePopover } from '../../components/StayRangePopover';
import { GalleryMediaShowcase } from '../../components/GalleryMediaShowcase';
import { CategoryPill } from '../../components/CategoryBadge';
import { LocationTooltipContent } from '../../components/LocationTooltipContent';
import { OpenHoursCompactDisplay } from '../../components/OpenHoursCompactDisplay';
import { RatingStampBadge } from '../../components/RatingControl';
import type { ViewerMode } from './PhotoLightboxModal';

interface Props {
  items: GuideItem[];
  days: Day[];
  startDate: string;
  mediaMap: Record<string, string>;
  onScheduleToDay: (item: GuideItem, dayId: string) => void;
  onScheduleRange?: (
    item: GuideItem,
    startDayId: string | null,
    endDayId: string | null,
  ) => void;
  onUnschedule: (item: GuideItem) => void;
  onJumpToScheduleDay: (dayId: string, itemId: string) => void;
  onEdit: (item: GuideItem) => void;
  onDelete: (item: GuideItem) => void;
  onOpenLightbox: (item: GuideItem, startIdx?: number, mode?: ViewerMode) => void;
  onPreviewLocation: (item: GuideItem, initialFocusId?: string) => void;
}

export const GuideGalleryView: React.FC<Props> = ({
  items,
  days,
  startDate,
  mediaMap,
  onScheduleToDay,
  onScheduleRange,
  onUnschedule,
  onJumpToScheduleDay,
  onEdit,
  onDelete,
  onOpenLightbox,
  onPreviewLocation,
}) => {
  return (
    <div className="sw-gallery-grid">
      {items.map((item) => {
        const displayMediaIds = getItemDisplayMediaIds(item);
        const mediaEntries = getItemDisplayMediaEntries(item, mediaMap);
        const hasMissingMedia = displayMediaIds.length > 0 && mediaEntries.length === 0;
        const dayIndex = item.dayId ? days.findIndex((d) => d.id === item.dayId) : -1;
        const staySpan = item.category === 'stay' ? getStaySpanInfo(item, days) : null;
        const transportSpan =
          item.category === 'transport' ? getTransportSpanInfo(item, days) : null;
        const dayLabel = staySpan
          ? staySpan.label
          : transportSpan
            ? transportSpan.label
            : dayIndex >= 0
              ? `Day ${dayIndex + 1}`
              : null;
        const spanTag = staySpan?.nights
          ? staySpan.nightsLabel
          : transportSpan?.isCrossDay
            ? transportSpan.spanBadge
            : '';
        const stayReceptionLabel =
          item.category === 'stay' ? formatStayReceptionLabel(item) : '';
        const resolvedDurMin =
          item.category === 'transport'
            ? resolveTransportDurationMin(item, days, startDate)
            : item.suggestedDurationMin;
        const durText = formatDuration(resolvedDurMin);
        const hasOpenHours = hasAnyOpenHours(item);
        const stayBudgetHint =
          item.category === 'stay'
            ? formatStayBudgetSubHint(item.budget, staySpan?.nights ?? 0)
            : '';
        const closedShort = formatClosedDaysShort(item.closedDays, item.category);
        const hasPlannedWindow = Boolean(item.arrivalTime || item.departureTime);
        const hasStayTimeInfo =
          item.category === 'stay' &&
          Boolean(
            stayReceptionLabel ||
              item.arrivalTime ||
              item.departureTime ||
              item.checkInTime ||
              item.checkOutTime,
          );
        const closedWarn =
          dayIndex >= 0 ? checkClosedOnScheduledDay(item, startDate, dayIndex) : null;
        const outsideWarn = checkOutsideBusinessHours(item);
        const hasValidBudget =
          item.budget != null &&
          item.budget.amount != null &&
          Number.isFinite(Number(item.budget.amount));
        const catMeta = getCategoryMeta(item.category);

        return (
          <article
            key={item.id}
            className="sw-lookbook-card sw-lookbook-card-clickable"
            style={
              {
                '--cat-accent': catMeta.color,
                '--cat-tint-bg': catMeta.tintBg,
                '--cat-tint-border': catMeta.tintBorder,
              } as React.CSSProperties
            }
            onClick={() => {
              if (window.getSelection()?.toString()) return;
              onEdit(item);
            }}
          >
            <GalleryMediaShowcase
              item={item}
              entries={mediaEntries}
              hasMissingMedia={hasMissingMedia}
              transportDayDiff={transportSpan?.dayDiff ?? null}
              transportDurationMin={item.category === 'transport' ? resolvedDurMin : null}
              onOpenLightbox={onOpenLightbox}
              onEditItem={onEdit}
              topLeftSlot={
                supportsMultiDayRange(item.category) ? (
                  <DayRangePopover
                    mode={item.category === 'transport' ? 'transport' : 'stay'}
                    days={days}
                    startDate={startDate}
                    dayId={item.dayId}
                    checkoutDayId={item.checkoutDayId ?? null}
                    onJumpToDay={(dayId) => onJumpToScheduleDay(dayId, item.id)}
                    onChangeRange={(startId, endId) => {
                      if (onScheduleRange) {
                        onScheduleRange(item, startId, endId);
                      } else if (startId) {
                        onScheduleToDay(item, startId);
                      } else {
                        onUnschedule(item);
                      }
                    }}
                    renderTrigger={({ open, toggle, ref, ariaExpanded }) => (
                      <button
                        ref={ref}
                        type="button"
                        className="sw-lookbook-day-pill"
                        data-scheduled={dayLabel ? 'true' : 'false'}
                        data-open={open ? 'true' : undefined}
                        aria-expanded={ariaExpanded}
                        aria-label={
                          dayLabel
                            ? `${item.name} 已安排在 ${dayLabel}，点击调整日程区间或查看`
                            : `将 ${item.name} 加入计划（支持区间）`
                        }
                        onClick={toggle}
                      >
                        {dayLabel ? (
                          <>
                            <Calendar
                              className="sw-day-pill-icon size-3.5"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                            <span className="tabular-nums">{dayLabel}</span>
                            {spanTag && (
                              <span
                                className="sw-day-pill-span-tag tabular-nums"
                                data-mode={item.category === 'transport' ? 'transport' : 'stay'}
                              >
                                {spanTag}
                              </span>
                            )}
                            <ChevronDown
                              className="sw-day-pill-chevron size-3.5"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          </>
                        ) : (
                          <>
                            <CalendarPlus
                              className="sw-day-pill-icon size-3.5"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                            <span>加入计划</span>
                            <ChevronDown
                              className="sw-day-pill-chevron size-3.5"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          </>
                        )}
                      </button>
                    )}
                  />
                ) : (
                  <DaySelectMenu
                    days={days}
                    startDate={startDate}
                    selectedDayId={item.dayId}
                    contentClassName="min-w-60 max-w-[min(18rem,calc(100vw-16px))]"
                    onJumpToDay={(dayId) => onJumpToScheduleDay(dayId, item.id)}
                    onSelectDay={(dayId) => onScheduleToDay(item, dayId)}
                    onClearDay={() => onUnschedule(item)}
                    trigger={
                      <button
                        type="button"
                        className="sw-lookbook-day-pill"
                        data-scheduled={dayLabel ? 'true' : 'false'}
                        aria-label={
                          dayLabel
                            ? `${item.name} 已安排在 ${dayLabel}，点击改期或查看`
                            : `将 ${item.name} 加入计划`
                        }
                      >
                        {dayLabel ? (
                          <>
                            <Calendar
                              className="sw-day-pill-icon size-3.5"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                            <span className="tabular-nums">{dayLabel}</span>
                            <ChevronDown
                              className="sw-day-pill-chevron size-3.5"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          </>
                        ) : (
                          <>
                            <CalendarPlus
                              className="sw-day-pill-icon size-3.5"
                              strokeWidth={1.6}
                              aria-hidden="true"
                            />
                            <span>加入计划</span>
                            <ChevronDown
                              className="sw-day-pill-chevron size-3.5"
                              strokeWidth={1.75}
                              aria-hidden="true"
                            />
                          </>
                        )}
                      </button>
                    }
                  />
                )
              }
            />

            <div className="sw-lookbook-body">
              <div className="sw-lookbook-eyebrow">
                <div className="inline-flex flex-wrap items-center gap-1.5 min-w-0">
                  <CategoryPill category={item.category} size="sm" />
                  {supportsRating(item.category) && (
                    <RatingStampBadge
                      rating={item.rating}
                      category={item.category}
                      variant="compact"
                    />
                  )}
                  {supportsPerCapita(item.category) && (
                    <PerCapitaBadge perCapita={item.perCapita} />
                  )}
                </div>
                <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                  <BeIconButton
                    icon={<Trash2 className="size-4" strokeWidth={1.5} aria-hidden="true" />}
                    label="删除"
                    aria-label={`删除 ${item.name}`}
                    showTooltip
                    variant="ghost"
                    compact
                    className="sw-row-delete-btn max-[680px]:h-[34px] max-[680px]:w-[34px] [@media(hover:none)]:h-[34px] [@media(hover:none)]:w-[34px] transition-[opacity,background-color,color] focus-visible:ring-destructive/40"
                    onClick={() => onDelete(item)}
                  />
                </div>
              </div>

              <h2 className="sw-lookbook-title">
                <button
                  type="button"
                  className="sw-plate-title-btn"
                  aria-label={`编辑 ${item.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onEdit(item);
                  }}
                >
                  {item.name}
                </button>
              </h2>

              <div className="sw-lookbook-loc-row">
                {item.mainLocation?.mode === 'coords' ? (
                  <>
                    <Tooltip
                      content={
                        <LocationTooltipContent
                          name={item.mainLocation.name}
                          address={item.mainLocation.address}
                        />
                      }
                      openOnTap={false}
                    >
                      <button
                        type="button"
                        className="sw-loc-map-trigger"
                        onClick={(e) => {
                          e.stopPropagation();
                          onPreviewLocation(item, 'main');
                        }}
                        aria-label={`在地图查看 ${item.mainLocation.name}`}
                      >
                        <span className="sw-loc-map-pin-glyph" aria-hidden="true">
                          <MapPin className="size-3.5" strokeWidth={1.6} />
                        </span>
                        <span className="sw-location-primary">
                          {item.category === 'transport' &&
                          item.destinationLocation?.mode === 'coords'
                            ? `${item.mainLocation.name} → ${item.destinationLocation.name}`
                            : item.mainLocation.name}
                        </span>
                      </button>
                    </Tooltip>
                    {supportsBackupLocations(item.category) && item.backupLocations.length > 0 && (
                      <Tooltip
                        content={`含 ${item.backupLocations.length} 处备用地点`}
                        openOnTap={false}
                      >
                        <button
                          type="button"
                          className="sw-loc-backup-pill tabular-nums"
                          onClick={(e) => {
                            e.stopPropagation();
                            onPreviewLocation(item, item.backupLocations[0].id);
                          }}
                          aria-label={`在地图查看 ${item.backupLocations.length} 处备用地点`}
                        >
                          +{item.backupLocations.length}
                        </button>
                      </Tooltip>
                    )}
                  </>
                ) : supportsBackupLocations(item.category) && item.backupLocations.length > 0 ? (
                  <>
                    <button
                      type="button"
                      className="sw-loc-map-trigger"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPreviewLocation(item, item.backupLocations[0].id);
                      }}
                      aria-label={`在地图查看备用地点 ${item.backupLocations[0].name}`}
                    >
                      <span className="sw-loc-map-pin-glyph" aria-hidden="true">
                        <MapPin className="size-3.5" strokeWidth={1.6} />
                      </span>
                      <span className="sw-location-primary">{item.backupLocations[0].name}</span>
                    </button>
                    <button
                      type="button"
                      className="sw-loc-backup-pill tabular-nums"
                      onClick={(e) => {
                        e.stopPropagation();
                        onPreviewLocation(item, item.backupLocations[0].id);
                      }}
                      aria-label={`在地图查看 ${item.backupLocations.length} 处备用地点`}
                    >
                      {item.backupLocations.length > 1
                        ? `备用 ${item.backupLocations.length}`
                        : '备用'}
                    </button>
                  </>
                ) : (
                  <span className="sw-meta-muted">未选地点</span>
                )}
              </div>

              {item.note && <p className="sw-lookbook-note">{item.note}</p>}

              <div className="sw-lookbook-meta-foot">
                <div className="sw-lookbook-time-meta tabular-nums">
                  {hasStayTimeInfo || hasPlannedWindow || hasOpenHours || durText ? (
                    item.category === 'stay' ? (
                      <>
                        {(item.arrivalTime || item.departureTime) ? (
                          <span className="sw-lookbook-time-primary sw-meta-icon-pair">
                            <span className="sw-meta-icon" aria-hidden="true">
                              <Clock className="size-3" strokeWidth={1.6} />
                            </span>
                            <span>
                              {[
                                item.arrivalTime ? `入住 ${item.arrivalTime}` : '',
                                item.departureTime ? `退房 ${item.departureTime}` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                        ) : stayReceptionLabel ? (
                          <span className="sw-lookbook-time-primary sw-meta-icon-pair">
                            <span className="sw-meta-icon" aria-hidden="true">
                              <BedDouble className="size-3" strokeWidth={1.6} />
                            </span>
                            <span>{stayReceptionLabel}</span>
                          </span>
                        ) : null}
                        {(item.arrivalTime || item.departureTime
                          ? stayReceptionLabel || item.checkInTime || item.checkOutTime
                          : item.checkInTime || item.checkOutTime) && (
                          <span className="sw-lookbook-time-sub sw-meta-icon-pair">
                            <span className="sw-meta-icon" aria-hidden="true">
                              <BedDouble className="size-3" strokeWidth={1.6} />
                            </span>
                            <span>
                              {[
                                item.arrivalTime || item.departureTime ? stayReceptionLabel : '',
                                item.checkInTime ? `最早 ${item.checkInTime}` : '',
                                item.checkOutTime ? `最晚 ${item.checkOutTime}` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                        )}
                      </>
                    ) : item.category === 'transport' ? (() => {
                      const tz = getTransportTimezoneSummary(
                        item.mainLocation,
                        item.destinationLocation,
                        startDate,
                      );
                      const elapsed = computeCrossTzElapsed({
                        startMin: timeToMin(item.arrivalTime),
                        endMin: timeToMin(item.departureTime),
                        originOffsetMin: tz.isCrossTimezone ? tz.originOffsetMin : null,
                        destOffsetMin: tz.isCrossTimezone ? tz.destOffsetMin : null,
                        allowOvernight: true,
                        explicitDayDiff: transportSpan?.dayDiff ?? null,
                      });
                      return (
                        <>
                          {hasPlannedWindow && (
                            <span className="sw-lookbook-time-primary sw-meta-icon-pair">
                              <span className="sw-meta-icon" aria-hidden="true">
                                <TrainFront className="size-3" strokeWidth={1.6} />
                              </span>
                              <span className="sr-only">出发与抵达时间 </span>
                              <span className="sw-mono-inline">
                                {item.arrivalTime || '待定'} → {item.departureTime || '待定'}
                              </span>
                              {elapsed.dayOffset > 0 && (
                                <span className="sw-tz-day-offset tabular-nums">
                                  +{elapsed.dayOffset}
                                </span>
                              )}
                            </span>
                          )}
                          {durText && (
                            <span className="sw-lookbook-time-sub sw-meta-icon-pair">
                              <span className="sw-meta-icon" aria-hidden="true">
                                <Timer className="size-3" strokeWidth={1.6} />
                              </span>
                              <span>
                                {tz.isCrossTimezone ? '耗时' : '车程'} {durText}
                              </span>
                            </span>
                          )}
                        </>
                      );
                    })() : (() => {
                      const poiElapsed = computeCrossTzElapsed({
                        startMin: timeToMin(item.arrivalTime),
                        endMin: timeToMin(item.departureTime),
                        allowOvernight: true,
                      });
                      return (
                      <>
                        {hasPlannedWindow ? (
                          <span className="sw-lookbook-time-primary sw-meta-icon-pair">
                            <span className="sw-meta-icon" aria-hidden="true">
                              <Clock className="size-3" strokeWidth={1.6} />
                            </span>
                            <span className="sr-only">计划时段 </span>
                            <span className="sw-mono-inline">
                              {item.arrivalTime || '待定'}–{item.departureTime || '待定'}
                            </span>
                            {poiElapsed.dayOffset === 1 && (
                              <span className="sw-tz-day-offset tabular-nums">+1</span>
                            )}
                          </span>
                        ) : hasOpenHours ? (
                          <div className="sw-table-open-row">
                            <span className="sw-lookbook-time-primary sw-table-open-unit">
                              <span className="sw-meta-icon" aria-hidden="true">
                                {item.category === 'attraction' ? (
                                  <Landmark className="size-3" strokeWidth={1.6} />
                                ) : item.category === 'food' ? (
                                  <Utensils className="size-3" strokeWidth={1.6} />
                                ) : (
                                  <Store className="size-3" strokeWidth={1.6} />
                                )}
                              </span>
                              <span className="sr-only">
                                {item.category === 'attraction' ? '开放时间 ' : '营业时间 '}
                              </span>
                              <OpenHoursCompactDisplay
                                openStart={item.openStart}
                                openEnd={item.openEnd}
                                openSlots={item.openSlots}
                                category={item.category}
                              />
                            </span>
                            {closedShort && !closedWarn && (
                              <span className="sw-closed-micro-tag">{closedShort}</span>
                            )}
                          </div>
                        ) : (
                          <span className="sw-lookbook-time-primary sw-meta-icon-pair">
                            <span className="sw-meta-icon" aria-hidden="true">
                              <Timer className="size-3" strokeWidth={1.6} />
                            </span>
                            <span className="sr-only">停留时长 </span>
                            <span>{durText}</span>
                          </span>
                        )}

                        {hasPlannedWindow && (hasOpenHours || (closedShort && !closedWarn)) && (
                          <div className="sw-table-open-row sw-lookbook-time-sub">
                            {hasOpenHours && (
                              <span className="sw-table-open-unit">
                                <span className="sw-meta-icon" aria-hidden="true">
                                  {item.category === 'attraction' ? (
                                    <Landmark className="size-3" strokeWidth={1.6} />
                                  ) : item.category === 'food' ? (
                                    <Utensils className="size-3" strokeWidth={1.6} />
                                  ) : (
                                    <Store className="size-3" strokeWidth={1.6} />
                                  )}
                                </span>
                                <span className="sr-only">
                                  {item.category === 'attraction' ? '开放时间 ' : '营业时间 '}
                                </span>
                                <OpenHoursCompactDisplay
                                  openStart={item.openStart}
                                  openEnd={item.openEnd}
                                  openSlots={item.openSlots}
                                  category={item.category}
                                />
                              </span>
                            )}
                            {closedShort && !closedWarn && (
                              <span className="sw-closed-micro-tag">{closedShort}</span>
                            )}
                          </div>
                        )}
                        {hasPlannedWindow && !hasOpenHours && durText && (
                          <span className="sw-lookbook-time-sub sw-meta-icon-pair">
                            <span className="sw-meta-icon" aria-hidden="true">
                              <Timer className="size-3" strokeWidth={1.6} />
                            </span>
                            <span className="sr-only">停留时长 </span>
                            <span>{durText}</span>
                          </span>
                        )}
                        {!hasPlannedWindow && hasOpenHours && durText && (
                          <span className="sw-lookbook-time-sub sw-meta-icon-pair">
                            <span className="sw-meta-icon" aria-hidden="true">
                              <Timer className="size-3" strokeWidth={1.6} />
                            </span>
                            <span className="sr-only">停留时长 </span>
                            <span>{durText}</span>
                          </span>
                        )}
                        {closedWarn && (
                          <span className="sw-closed-badge">
                            <CalendarOff className="size-3 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                            <span>{closedWarn}</span>
                          </span>
                        )}
                        {outsideWarn && <span className="sw-warn-badge">{outsideWarn}</span>}
                      </>
                      );
                    })()
                  ) : (
                    <span className="sw-meta-muted">时间待定</span>
                  )}
                </div>

                {hasValidBudget && item.budget && (
                  <div className="sw-lookbook-price sw-td-budget-stack">
                    <CurrencyAmount
                      budget={item.budget}
                      size="md"
                      muted={item.budget.amount === 0}
                    />
                    {stayBudgetHint && (
                      <span className="sw-stay-budget-sub tabular-nums">
                        {stayBudgetHint}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
};
