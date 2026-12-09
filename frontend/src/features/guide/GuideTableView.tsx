"use client";

import React from 'react';
import {
  ArrowRight,
  BedDouble,
  Calendar,
  CalendarOff,
  CalendarPlus,
  ChevronDown,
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
  formatDurationCompact,
  formatStayBudgetSubHint,
  formatStayReceptionLabel,
  getCategoryMeta,
  getItemDisplayMediaEntries,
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
import { MediaThumbnailStack } from '../../components/MediaThumbnailStack';
import { CategoryIconTile } from '../../components/CategoryBadge';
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

export const GuideTableView: React.FC<Props> = ({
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
    <div className="sw-table-surface">
      <div className="sw-table-scroll">
        <table aria-label="清单列表">
          <colgroup>
            <col className="sw-col-name" />
            <col className="sw-col-media" />
            <col className="sw-col-loc" />
            <col className="sw-col-time" />
            <col className="sw-col-day" />
            <col className="sw-col-budget" />
            <col className="sw-col-act" />
          </colgroup>
          <thead>
            <tr>
              <th scope="col" className="text-left">
                名称
              </th>
              <th scope="col" className="sw-th-media text-left">
                图集
              </th>
              <th scope="col" className="text-left">
                地点
              </th>
              <th scope="col" className="text-left">
                时间
              </th>
              <th scope="col" className="text-left">
                日程
              </th>
              <th scope="col" className="text-right">
                <span className="sw-th-right">预计花费</span>
              </th>
              <th scope="col" aria-label="操作" />
            </tr>
          </thead>
          <tbody>
            {items.map((item) => {
              const mediaEntries = getItemDisplayMediaEntries(item, mediaMap);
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
              const durCompact = formatDurationCompact(resolvedDurMin);
              const hasPlanned = Boolean(item.arrivalTime || item.departureTime);
              const hasOpen = hasAnyOpenHours(item);
              const stayBudgetHint =
                item.category === 'stay'
                  ? formatStayBudgetSubHint(item.budget, staySpan?.nights ?? 0)
                  : '';
              const closedShort = formatClosedDaysShort(item.closedDays, item.category);
              const rowClosedWarn =
                dayIndex >= 0 ? checkClosedOnScheduledDay(item, startDate, dayIndex) : null;
              const rowOutsideWarn = checkOutsideBusinessHours(item);
              const hasStayTimeInfo =
                item.category === 'stay' &&
                Boolean(
                  stayReceptionLabel ||
                    item.arrivalTime ||
                    item.departureTime ||
                    item.checkInTime ||
                    item.checkOutTime,
                );
              const hasAnyTime =
                hasStayTimeInfo ||
                hasPlanned ||
                hasOpen ||
                Boolean(closedShort) ||
                Boolean(durText);
              const hasValidBudget =
                item.budget != null &&
                item.budget.amount != null &&
                Number.isFinite(Number(item.budget.amount));

              const catMeta = getCategoryMeta(item.category);
              const isTransportLeg =
                item.category === 'transport' &&
                item.mainLocation?.mode === 'coords' &&
                item.destinationLocation?.mode === 'coords';
              const transportTz =
                item.category === 'transport'
                  ? getTransportTimezoneSummary(
                      item.mainLocation,
                      item.destinationLocation,
                      startDate,
                    )
                  : null;
              const plannedElapsed = computeCrossTzElapsed({
                startMin: timeToMin(item.arrivalTime),
                endMin: timeToMin(item.departureTime),
                originOffsetMin:
                  item.category === 'transport' && transportTz?.isCrossTimezone
                    ? transportTz.originOffsetMin
                    : null,
                destOffsetMin:
                  item.category === 'transport' && transportTz?.isCrossTimezone
                    ? transportTz.destOffsetMin
                    : null,
                allowOvernight: true,
                explicitDayDiff: transportSpan?.dayDiff ?? null,
              });

              return (
                <tr
                  key={item.id}
                  className="sw-table-row-clickable"
                  style={
                    {
                      '--cat-accent': catMeta.color,
                      '--cat-tint-bg': catMeta.tintBg,
                    } as React.CSSProperties
                  }
                  onClick={() => {
                    if (window.getSelection()?.toString()) return;
                    onEdit(item);
                  }}
                >
                  <td className="sw-table-name-td">
                    <div className="sw-table-name-wrap">
                      <CategoryIconTile category={item.category} />
                      <div className="sw-table-item-text">
                        <button
                          type="button"
                          className="sw-table-title-btn"
                          aria-label={`编辑 ${item.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            onEdit(item);
                          }}
                        >
                          {item.name}
                        </button>
                        <div className="sw-table-sub-row">
                          <span
                            className="sw-table-cat-label"
                            style={{ color: catMeta.tintText }}
                          >
                            {catMeta.label}
                          </span>
                          {supportsRating(item.category) && item.rating != null && (
                            <RatingStampBadge
                              rating={item.rating}
                              category={item.category}
                              variant="compact"
                            />
                          )}
                          {supportsPerCapita(item.category) && (
                            <PerCapitaBadge perCapita={item.perCapita} />
                          )}
                          {item.note && (
                            <>
                              <span className="sw-table-cat-sep" aria-hidden="true">
                                ·
                              </span>
                              <p className="sw-table-note-text">{item.note}</p>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </td>

                  <td className="sw-table-media-td">
                    <MediaThumbnailStack
                      item={item}
                      entries={mediaEntries}
                      maxVisible={3}
                      onOpenLightbox={onOpenLightbox}
                      onAddPhoto={onEdit}
                    />
                  </td>

                  <td className="sw-table-loc-td">
                    {isTransportLeg && item.mainLocation?.mode === 'coords' && item.destinationLocation?.mode === 'coords' ? (
                      <div className="sw-loc-cell">
                        <div className="sw-loc-cell-head">
                          <Tooltip
                            content={`${item.mainLocation.name} → ${item.destinationLocation.name}`}
                            openOnTap={false}
                          >
                            <button
                              type="button"
                              className="sw-loc-name-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                onPreviewLocation(item, 'main');
                              }}
                              aria-label={`在地图查看 ${item.mainLocation.name} 至 ${item.destinationLocation.name}`}
                            >
                              <span className="sw-loc-name-text">{item.mainLocation.name}</span>
                            </button>
                          </Tooltip>
                        </div>
                        <button
                          type="button"
                          className="sw-loc-addr-btn"
                          title={item.destinationLocation.name}
                          onClick={(e) => {
                            e.stopPropagation();
                            onPreviewLocation(item, 'dest');
                          }}
                          aria-label={`在地图定位目的地 ${item.destinationLocation.name}`}
                        >
                          <ArrowRight
                            className="sw-loc-addr-pin size-3"
                            strokeWidth={1.8}
                            aria-hidden="true"
                          />
                          <span className="sw-loc-addr-text">
                            {item.destinationLocation.name}
                          </span>
                        </button>
                      </div>
                    ) : item.mainLocation?.mode === 'coords' ? (
                      <div className="sw-loc-cell">
                        <div className="sw-loc-cell-head">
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
                              className="sw-loc-name-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                onPreviewLocation(item, 'main');
                              }}
                              aria-label={`在地图查看 ${item.mainLocation.name}`}
                            >
                              <span className="sw-loc-name-text">{item.mainLocation.name}</span>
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
                        </div>
                        <Tooltip
                          content={
                            <LocationTooltipContent
                              name={item.mainLocation.name}
                              address={
                                item.mainLocation.address ||
                                `${item.mainLocation.lat.toFixed(4)}, ${item.mainLocation.lng.toFixed(4)}`
                              }
                            />
                          }
                          openOnTap={false}
                        >
                          <button
                            type="button"
                            className="sw-loc-addr-btn"
                            onClick={(e) => {
                              e.stopPropagation();
                              onPreviewLocation(item, 'main');
                            }}
                            aria-label={`在地图定位 ${item.mainLocation.name}`}
                          >
                            <MapPin
                              className="sw-loc-addr-pin size-3"
                              strokeWidth={1.7}
                              aria-hidden="true"
                            />
                            <span className="sw-loc-addr-text">
                              {item.mainLocation.address ||
                                `${item.mainLocation.lat.toFixed(4)}, ${item.mainLocation.lng.toFixed(4)}`}
                            </span>
                          </button>
                        </Tooltip>
                      </div>
                    ) : supportsBackupLocations(item.category) && item.backupLocations.length > 0 ? (
                      <div className="sw-loc-cell">
                        <div className="sw-loc-cell-head">
                          <Tooltip
                            content={
                              <LocationTooltipContent
                                name={item.backupLocations[0].name}
                                address={item.backupLocations[0].address}
                              />
                            }
                            openOnTap={false}
                          >
                            <button
                              type="button"
                              className="sw-loc-name-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                onPreviewLocation(item, item.backupLocations[0].id);
                              }}
                              aria-label={`在地图查看备用地点 ${item.backupLocations[0].name}`}
                            >
                              <span className="sw-loc-name-text">
                                {item.backupLocations[0].name}
                              </span>
                            </button>
                          </Tooltip>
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
                        </div>
                        {item.backupLocations[0].address && (
                          <button
                            type="button"
                            className="sw-loc-addr-btn"
                            title={item.backupLocations[0].address}
                            onClick={(e) => {
                              e.stopPropagation();
                              onPreviewLocation(item, item.backupLocations[0].id);
                            }}
                            aria-label={`在地图定位 ${item.backupLocations[0].name}`}
                          >
                            <MapPin
                              className="sw-loc-addr-pin size-3"
                              strokeWidth={1.7}
                              aria-hidden="true"
                            />
                            <span className="sw-loc-addr-text">
                              {item.backupLocations[0].address}
                            </span>
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="sw-cell-dash">
                        <span aria-hidden="true">—</span>
                        <span className="sr-only">未设置地点</span>
                      </span>
                    )}
                  </td>

                  <td>
                    {hasAnyTime ? (
                      <div className="sw-table-time-display tabular-nums">
                        {item.category === 'stay' ? (
                          <>
                            {(item.arrivalTime || item.departureTime) ? (
                              <span className="sw-time-window-row">
                                <strong className="sw-time-window">
                                  {[
                                    item.arrivalTime ? `入住 ${item.arrivalTime}` : '',
                                    item.departureTime ? `退房 ${item.departureTime}` : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </strong>
                              </span>
                            ) : stayReceptionLabel ? (
                              <span className="sw-time-secondary-strong sw-meta-icon-pair">
                                <span className="sw-meta-icon" aria-hidden="true">
                                  <BedDouble className="size-3" strokeWidth={1.6} />
                                </span>
                                <span>{stayReceptionLabel}</span>
                              </span>
                            ) : null}
                            {(item.arrivalTime || item.departureTime
                              ? stayReceptionLabel || item.checkInTime || item.checkOutTime
                              : item.checkInTime || item.checkOutTime) && (
                              <span className="sw-time-meta sw-meta-icon-pair">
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
                        ) : item.category === 'transport' ? (
                          <>
                            {hasPlanned ? (
                              <span className="sw-time-window-row">
                                <strong className="sw-time-window">
                                  <span className="sr-only">出发与抵达时间 </span>
                                  {item.arrivalTime || '待定'} → {item.departureTime || '待定'}
                                </strong>
                                {plannedElapsed.dayOffset > 0 && (
                                  <span className="sw-tz-day-offset tabular-nums">
                                    +{plannedElapsed.dayOffset}
                                  </span>
                                )}
                              </span>
                            ) : null}
                            {durText && (
                              <span className="sw-time-meta sw-meta-icon-pair">
                                <span className="sw-meta-icon" aria-hidden="true">
                                  <TrainFront className="size-3" strokeWidth={1.6} />
                                </span>
                                <span>
                                  {transportTz?.isCrossTimezone ? '耗时' : '车程'} {durText}
                                </span>
                              </span>
                            )}
                          </>
                        ) : (
                          <>
                            {hasPlanned ? (
                              <div className="sw-table-slot-row">
                                <span className="sw-time-window-row">
                                  <strong className="sw-time-window">
                                    <span className="sr-only">计划时段 </span>
                                    {item.arrivalTime || '待定'}–{item.departureTime || '待定'}
                                  </strong>
                                  {plannedElapsed.dayOffset === 1 && (
                                    <span className="sw-tz-day-offset tabular-nums">+1</span>
                                  )}
                                </span>
                                {durCompact && (
                                  <span
                                    className="sw-table-dur-pill"
                                    title={`停留时长 ${durText}`}
                                  >
                                    <span className="sr-only">停留时长 {durText}</span>
                                    <span aria-hidden="true">{durCompact}</span>
                                  </span>
                                )}
                              </div>
                            ) : durText ? (
                              <span className="sw-time-secondary-strong sw-meta-icon-pair">
                                <span className="sw-meta-icon" aria-hidden="true">
                                  <Timer className="size-3" strokeWidth={1.6} />
                                </span>
                                <span className="sr-only">停留时长 </span>
                                <span>{durText}</span>
                              </span>
                            ) : null}

                            {(hasOpen || (closedShort && !rowClosedWarn)) && (
                              <div className="sw-table-open-row">
                                {hasOpen && (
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
                                {closedShort && !rowClosedWarn && (
                                  <span className="sw-closed-micro-tag">{closedShort}</span>
                                )}
                              </div>
                            )}

                            {rowClosedWarn && (
                              <span className="sw-table-time-warn">
                                <span className="sw-closed-badge">
                                  <CalendarOff className="size-3 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                                  <span>{rowClosedWarn}</span>
                                </span>
                              </span>
                            )}
                            {rowOutsideWarn && (
                              <span className="sw-table-time-warn">
                                <span className="sw-warn-badge">{rowOutsideWarn}</span>
                              </span>
                            )}
                          </>
                        )}
                      </div>
                    ) : (
                      <span className="sw-cell-dash">
                        <span aria-hidden="true">—</span>
                        <span className="sr-only">未设置时间</span>
                      </span>
                    )}
                  </td>

                  <td className="cursor-default" onClick={(e) => e.stopPropagation()}>
                    <div className="sw-day-menu-wrap">
                      {supportsMultiDayRange(item.category) ? (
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
                              className="sw-day-pill-trigger"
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
                                  <span className="sw-day-pill-label tabular-nums">{dayLabel}</span>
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
                                  <span className="sw-day-pill-label">加入计划</span>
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
                          onJumpToDay={(dayId) => onJumpToScheduleDay(dayId, item.id)}
                          onSelectDay={(dayId) => onScheduleToDay(item, dayId)}
                          onClearDay={() => onUnschedule(item)}
                          trigger={
                            <button
                              type="button"
                              className="sw-day-pill-trigger"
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
                                  <span className="sw-day-pill-label tabular-nums">{dayLabel}</span>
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
                                  <span className="sw-day-pill-label">加入计划</span>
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
                      )}
                    </div>
                  </td>

                  <td>
                    <div className="sw-td-right sw-td-budget-stack">
                      {hasValidBudget && item.budget ? (
                        <>
                          <CurrencyAmount
                            budget={item.budget}
                            size="sm"
                            muted={item.budget.amount === 0}
                          />
                          {stayBudgetHint && (
                            <span className="sw-stay-budget-sub tabular-nums">
                              {stayBudgetHint}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="sw-cell-dash">
                          <span aria-hidden="true">—</span>
                          <span className="sr-only">未填写预计花费</span>
                        </span>
                      )}
                    </div>
                  </td>

                  <td className="cursor-default" onClick={(e) => e.stopPropagation()}>
                    <div className="sw-td-right">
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
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
