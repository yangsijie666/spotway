"use client";

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowUp,
  BedDouble,
  BookOpen,
  CalendarOff,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Clock,
  Info,
  Landmark,
  Lightbulb,
  MapPin,
  Pencil,
  Sparkles,
  Square,
  Store,
  Tag,
  Utensils,
  X,
} from 'lucide-react';
import { spotwayApi } from '@/lib/api';
import type {
  CalloutIconId,
  Day,
  DayScheduleEntry,
  DocBlock,
  GuideItem,
} from '../../domain/types';
import {
  checkClosedOnScheduledDay,
  checkOutsideBusinessHours,
  checkStayTimeAdvisory,
  formatClosedDaysShort,
  formatLocationOpenSummary,
  formatStayReceptionLabel,
  formatStraightDistance,
  getItemDisplayMediaEntries,
  getStayRoleLabel,
  getStaySpanInfo,
  hasAnyOpenHours,
  haversineMeters,
  prefersReducedMotion,
  supportsBackupLocations,
  supportsPerCapita,
  supportsRating,
} from '../../domain/helpers';
import { CategoryPill } from '../../components/CategoryBadge';
import { PerCapitaBadge } from '../../components/CurrencyDisplay';
import { NavigationDropdown } from '../../components/NavigationDropdown';
import { OpenHoursCompactDisplay } from '../../components/OpenHoursCompactDisplay';
import { RatingStampBadge } from '../../components/RatingControl';

export interface StopContentDigest {
  todoTotal: number;
  todoChecked: number;
  firstCalloutText: string;
  hasTable: boolean;
  hasRichBlocks: boolean;
  hasExpandableContent: boolean;
  headingCount: number;
  charCount: number;
}

export function extractStopDigest(item: GuideItem): StopContentDigest {
  const blocks = item.contentBlocks ?? [];
  let todoTotal = 0;
  let todoChecked = 0;
  let firstCalloutText = '';
  let hasTable = false;
  let nonEmptyBlocks = 0;
  let headingCount = 0;
  let charCount = 0;

  for (const b of blocks) {
    if (b.type === 'divider') continue;
    if (b.type === 'todo') {
      const t = b.text.trim();
      if (t) {
        todoTotal += 1;
        if (b.checked) todoChecked += 1;
        nonEmptyBlocks += 1;
        charCount += t.length;
      }
      continue;
    }
    if (b.type === 'callout') {
      const t = b.text.trim();
      if (t) {
        if (!firstCalloutText) firstCalloutText = t;
        nonEmptyBlocks += 1;
        charCount += t.length;
      }
      continue;
    }
    if (b.type === 'table') {
      const cellChars = b.rows.reduce(
        (sum, r) => sum + r.reduce((s, c) => s + c.text.trim().length, 0),
        0,
      );
      if (cellChars > 0) {
        hasTable = true;
        nonEmptyBlocks += 1;
        charCount += cellChars;
      }
      continue;
    }
    if (b.type === 'image') {
      if (b.imageId) nonEmptyBlocks += 1;
      continue;
    }
    const t = b.text.trim();
    if (t) {
      if (b.type === 'heading') headingCount += 1;
      nonEmptyBlocks += 1;
      charCount += t.length;
    }
  }

  if (charCount === 0 && item.note) {
    charCount = item.note.trim().length;
  }

  const hasRichBlocks =
    todoTotal > 0 || Boolean(firstCalloutText) || hasTable || nonEmptyBlocks > 1;
  const hasLongNote = Boolean(item.note && item.note.trim().length > 52);
  const hasBackups =
    supportsBackupLocations(item.category) && item.backupLocations.length > 0;
  const hasExpandableContent = hasRichBlocks || hasLongNote || hasBackups;

  return {
    todoTotal,
    todoChecked,
    firstCalloutText,
    hasTable,
    hasRichBlocks,
    hasExpandableContent,
    headingCount,
    charCount,
  };
}

const CalloutIcon: React.FC<{ id?: CalloutIconId }> = ({ id }) => {
  switch (id) {
    case 'alert':
      return <AlertTriangle className="size-3.5 shrink-0 text-amber-600" strokeWidth={1.8} />;
    case 'info':
      return <Info className="size-3.5 shrink-0 text-sky-600" strokeWidth={1.8} />;
    case 'sparkles':
      return <Sparkles className="size-3.5 shrink-0 text-violet-600" strokeWidth={1.8} />;
    case 'pin':
      return <MapPin className="size-3.5 shrink-0 text-rose-600" strokeWidth={1.8} />;
    case 'tag':
      return <Tag className="size-3.5 shrink-0 text-emerald-600" strokeWidth={1.8} />;
    case 'lightbulb':
    default:
      return <Lightbulb className="size-3.5 shrink-0 text-amber-600" strokeWidth={1.8} />;
  }
};

type RenderEntry =
  | { kind: 'single'; block: DocBlock }
  | { kind: 'images'; blocks: Array<Extract<DocBlock, { type: 'image' }>> }
  | { kind: 'todos'; blocks: Array<Extract<DocBlock, { type: 'todo' }>> };

function buildRenderEntries(item: GuideItem, mediaMap: Record<string, string>): RenderEntry[] {
  const blocks: DocBlock[] = (item.contentBlocks ?? []).filter((b) => {
    if (b.type === 'divider') return true;
    if (b.type === 'table') return b.rows.some((r) => r.some((c) => c.text.trim()));
    if (b.type === 'image') return Boolean(b.imageId && mediaMap[b.imageId]);
    return Boolean(b.text.trim());
  });

  const entries: RenderEntry[] = [];
  for (const b of blocks) {
    if (b.type === 'image') {
      const last = entries[entries.length - 1];
      if (last && last.kind === 'images') {
        last.blocks.push(b);
      } else {
        entries.push({ kind: 'images', blocks: [b] });
      }
    } else if (b.type === 'todo') {
      const last = entries[entries.length - 1];
      if (last && last.kind === 'todos') {
        last.blocks.push(b);
      } else {
        entries.push({ kind: 'todos', blocks: [b] });
      }
    } else {
      entries.push({ kind: 'single', block: b });
    }
  }
  return entries;
}

const ReaderBlocksContent: React.FC<{
  item: GuideItem;
  mediaMap: Record<string, string>;
  headingIdPrefix?: string;
  onToggleTodoBlock: (itemId: string, blockId: string) => void;
  onOpenLightbox: (item: GuideItem, startIdx?: number) => void;
  onPreviewLocation: (item: GuideItem, initialFocusId?: string) => void;
  navPlacement?: 'top-end' | 'bottom-end';
}> = ({
  item,
  mediaMap,
  headingIdPrefix,
  onToggleTodoBlock,
  onOpenLightbox,
  onPreviewLocation,
  navPlacement = 'top-end',
}) => {
  const entries = useMemo(() => buildRenderEntries(item, mediaMap), [item, mediaMap]);
  const displayMediaEntries = useMemo(
    () => getItemDisplayMediaEntries(item, mediaMap),
    [item, mediaMap],
  );
  const mainCoords = item.mainLocation?.mode === 'coords' ? item.mainLocation : null;
  let numberedIdx = 0;

  return (
    <>
      {entries.length > 0 ? (
        <div className="sw-reader-blocks">
          {entries.map((entry) => {
            if (entry.kind === 'images') {
              numberedIdx = 0;
              const isMulti = entry.blocks.length > 1;
              return (
                <div
                  key={`imgs_${entry.blocks[0].id}`}
                  className={isMulti ? 'sw-reader-img-grid' : 'sw-reader-img-single'}
                >
                  {entry.blocks.map((imgBlock) => {
                    const url = mediaMap[imgBlock.imageId];
                    if (!url) return null;
                    const byBlockIdx = displayMediaEntries.findIndex(
                      (e) => e.blockId === imgBlock.id,
                    );
                    const lbIdx =
                      byBlockIdx >= 0
                        ? byBlockIdx
                        : Math.max(
                            0,
                            displayMediaEntries.findIndex(
                              (e) => e.id === imgBlock.imageId,
                            ),
                          );
                    return (
                      <figure key={imgBlock.id} className="sw-reader-figure">
                        <button
                          type="button"
                          className="sw-reader-img-btn"
                          onClick={() => onOpenLightbox(item, lbIdx)}
                          aria-label={
                            imgBlock.caption ? `放大查看：${imgBlock.caption}` : '放大查看图片'
                          }
                        >
                          <img
                            src={url}
                            alt={imgBlock.caption || item.name}
                            loading="lazy"
                            onError={(e) => {
                              const el = e.currentTarget;
                              if (el.dataset.fbApplied) return;
                              el.dataset.fbApplied = '1';
                              const fb = spotwayApi.getMediaFallbackUrl(imgBlock.imageId);
                              if (el.src !== fb) el.src = fb;
                            }}
                          />
                        </button>
                        {imgBlock.caption && (
                          <figcaption className="sw-reader-figcaption" title={imgBlock.caption}>
                            {imgBlock.caption}
                          </figcaption>
                        )}
                      </figure>
                    );
                  })}
                </div>
              );
            }

            if (entry.kind === 'todos') {
              numberedIdx = 0;
              const doneCount = entry.blocks.filter((t) => t.checked).length;
              return (
                <div
                  key={`todos_${entry.blocks[0].id}`}
                  className="sw-reader-todo-group"
                >
                  {entry.blocks.length >= 2 && (
                    <div className="sw-reader-todo-group-head tabular-nums">
                      <span>待办清单</span>
                      <span
                        className="sw-reader-todo-group-count"
                        data-done={doneCount === entry.blocks.length ? 'true' : undefined}
                      >
                        {doneCount}/{entry.blocks.length}
                      </span>
                    </div>
                  )}
                  <div className="sw-reader-todo-group-rows">
                    {entry.blocks.map((tb) => (
                      <button
                        key={tb.id}
                        type="button"
                        role="checkbox"
                        aria-checked={tb.checked}
                        className="sw-reader-todo"
                        data-checked={tb.checked ? 'true' : 'false'}
                        onClick={() => onToggleTodoBlock(item.id, tb.id)}
                      >
                        <span className="sw-reader-todo-box" aria-hidden="true">
                          {tb.checked && <Check className="size-3" strokeWidth={2.8} />}
                        </span>
                        <span className="sw-reader-todo-text">{tb.text}</span>
                      </button>
                    ))}
                  </div>
                </div>
              );
            }

            const block = entry.block;
            if (block.type === 'numbered') {
              numberedIdx += 1;
            } else {
              numberedIdx = 0;
            }

            switch (block.type) {
              case 'heading':
                return (
                  <h4
                    key={block.id}
                    id={headingIdPrefix ? `${headingIdPrefix}${block.id}` : undefined}
                    className="sw-reader-heading"
                    data-level={block.level ?? 2}
                  >
                    {block.text}
                  </h4>
                );

              case 'paragraph':
                return (
                  <p key={block.id} className="sw-reader-para">
                    {block.text}
                  </p>
                );

              case 'bullet':
                return (
                  <div key={block.id} className="sw-reader-list-row">
                    <span className="sw-reader-bullet-dot" aria-hidden="true" />
                    <span className="sw-reader-list-text">{block.text}</span>
                  </div>
                );

              case 'numbered':
                return (
                  <div key={block.id} className="sw-reader-list-row tabular-nums">
                    <span className="sw-reader-num-idx">{numberedIdx}.</span>
                    <span className="sw-reader-list-text">{block.text}</span>
                  </div>
                );

              case 'todo':
                return (
                  <button
                    key={block.id}
                    type="button"
                    role="checkbox"
                    aria-checked={block.checked}
                    className="sw-reader-todo"
                    data-checked={block.checked ? 'true' : 'false'}
                    onClick={() => onToggleTodoBlock(item.id, block.id)}
                  >
                    <span className="sw-reader-todo-box" aria-hidden="true">
                      {block.checked && <Check className="size-3" strokeWidth={2.8} />}
                    </span>
                    <span className="sw-reader-todo-text">{block.text}</span>
                  </button>
                );

              case 'callout':
                return (
                  <div key={block.id} className="sw-reader-callout">
                    <span className="sw-reader-callout-icon" aria-hidden="true">
                      <CalloutIcon id={block.icon} />
                    </span>
                    <span className="sw-reader-callout-text">{block.text}</span>
                  </div>
                );

              case 'quote':
                return (
                  <blockquote key={block.id} className="sw-reader-quote">
                    {block.text}
                  </blockquote>
                );

              case 'divider':
                return <hr key={block.id} className="sw-reader-divider" />;

              case 'table': {
                const hasHeaderRow = block.hasHeaderRow !== false;
                const hasHeaderCol = Boolean(block.hasHeaderColumn);
                return (
                  <div key={block.id} className="sw-reader-table-wrap">
                    <table className="sw-reader-table">
                      <tbody>
                        {block.rows.map((row, rIdx) => (
                          <tr
                            key={`r_${rIdx}`}
                            data-header-row={hasHeaderRow && rIdx === 0 ? 'true' : undefined}
                          >
                            {row.map((cell, cIdx) => {
                              const isTh =
                                (hasHeaderRow && rIdx === 0) || (hasHeaderCol && cIdx === 0);
                              return isTh ? (
                                <th key={cell.id}>{cell.text}</th>
                              ) : (
                                <td key={cell.id}>{cell.text}</td>
                              );
                            })}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              }

              default:
                return null;
            }
          })}
        </div>
      ) : item.note ? (
        <p className="sw-reader-para">{item.note}</p>
      ) : !supportsBackupLocations(item.category) || item.backupLocations.length === 0 ? (
        <p className="sw-reader-empty">暂无备注与攻略正文</p>
      ) : null}

      {supportsBackupLocations(item.category) && item.backupLocations.length > 0 && (
        <div className="sw-reader-backups">
          <div className="sw-reader-section-label">备用地点</div>
          <div className="sw-reader-backup-list">
            {item.backupLocations.map((bk, idx) => {
              const dist = mainCoords
                ? formatStraightDistance(
                    haversineMeters(mainCoords.lat, mainCoords.lng, bk.lat, bk.lng),
                  )
                : '';
              const bkHours = formatLocationOpenSummary(
                bk.openStart,
                bk.openEnd,
                item.category,
                bk.openSlots,
              );
              const bkClosedShort = formatClosedDaysShort(bk.closedDays, item.category);
              const showBkRating = supportsRating(item.category) && bk.rating != null;
              return (
                <div key={bk.id} className="sw-reader-backup-row">
                  <button
                    type="button"
                    className="sw-reader-backup-main"
                    onClick={() => onPreviewLocation(item, bk.id)}
                  >
                    <span className="sw-reader-backup-idx tabular-nums">{idx + 1}</span>
                    <span className="sw-reader-backup-text">
                      <span className="sw-reader-backup-name">{bk.name}</span>
                      {(showBkRating || bkHours || bkClosedShort || bk.address || dist) && (
                        <span className="sw-reader-backup-meta tabular-nums">
                          {showBkRating && (
                            <RatingStampBadge
                              rating={bk.rating}
                              category={item.category}
                              variant="compact"
                            />
                          )}
                          {bkHours && (
                            <OpenHoursCompactDisplay
                              openStart={bk.openStart}
                              openEnd={bk.openEnd}
                              openSlots={bk.openSlots}
                              category={item.category}
                            />
                          )}
                          {bkClosedShort && (
                            <span className="sw-closed-micro-tag">{bkClosedShort}</span>
                          )}
                          {dist && <span>{dist}</span>}
                          {dist && bk.address && <span aria-hidden="true">·</span>}
                          {bk.address && <span className="truncate">{bk.address}</span>}
                        </span>
                      )}
                    </span>
                  </button>
                  <NavigationDropdown
                    location={bk}
                    variant="inline"
                    placement={navPlacement}
                  />
                </div>
              );
            })}
          </div>
        </div>
      )}
    </>
  );
};

interface AccordionProps {
  item: GuideItem;
  mediaMap: Record<string, string>;
  onToggleTodoBlock: (itemId: string, blockId: string) => void;
  onOpenLightbox: (item: GuideItem, startIdx?: number) => void;
  onPreviewLocation: (item: GuideItem, initialFocusId?: string) => void;
  onOpenFullEdit: (item: GuideItem) => void;
  onOpenReaderSheet: (item: GuideItem) => void;
  onCollapse: () => void;
}

const INLINE_CLAMP_THRESHOLD_PX = 310;

export const StopAccordionBody: React.FC<AccordionProps> = ({
  item,
  mediaMap,
  onToggleTodoBlock,
  onOpenLightbox,
  onPreviewLocation,
  onOpenFullEdit,
  onOpenReaderSheet,
  onCollapse,
}) => {
  const innerRef = useRef<HTMLDivElement | null>(null);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [fullInline, setFullInline] = useState(false);

  useLayoutEffect(() => {
    const el = innerRef.current;
    if (!el) return undefined;
    const measure = () => {
      setIsOverflowing(el.scrollHeight > INLINE_CLAMP_THRESHOLD_PX);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [item.id, item.contentBlocks, item.note, item.backupLocations.length]);

  const clamped = isOverflowing && !fullInline;
  const stickyFoot = isOverflowing && fullInline;

  return (
    <div
      className="sw-stop-accordion"
      onClick={(e) => e.stopPropagation()}
    >
      <div
        className="sw-reader-viewport"
        data-clamped={clamped ? 'true' : undefined}
      >
        <div ref={innerRef} className="sw-reader-inner">
          <ReaderBlocksContent
            item={item}
            mediaMap={mediaMap}
            onToggleTodoBlock={onToggleTodoBlock}
            onOpenLightbox={onOpenLightbox}
            onPreviewLocation={onPreviewLocation}
          />
        </div>

        {clamped && (
          <div className="sw-reader-fade-mask">
            <div className="sw-reader-overflow-pills">
              <button
                type="button"
                className="sw-reader-overflow-btn"
                onClick={() => setFullInline(true)}
              >
                <ChevronDown className="size-3.5" strokeWidth={2} aria-hidden="true" />
                <span>展开全文</span>
              </button>
              <button
                type="button"
                className="sw-reader-overflow-btn sw-reader-overflow-btn--primary"
                onClick={() => onOpenReaderSheet(item)}
              >
                <BookOpen className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
                <span>沉浸阅读</span>
              </button>
            </div>
          </div>
        )}
      </div>

      <div
        className="sw-stop-accordion-foot"
        data-sticky={stickyFoot ? 'true' : undefined}
      >
        <div className="sw-reader-foot-left">
          <button
            type="button"
            className="sw-reader-foot-btn"
            onClick={() => onOpenFullEdit(item)}
          >
            <Pencil className="size-3" strokeWidth={1.75} aria-hidden="true" />
            <span>编辑详情</span>
          </button>
          {isOverflowing && fullInline && (
            <button
              type="button"
              className="sw-reader-foot-btn"
              onClick={() => onOpenReaderSheet(item)}
            >
              <BookOpen className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
              <span>沉浸阅读</span>
            </button>
          )}
        </div>

        <div className="sw-reader-foot-right">
          {isOverflowing && fullInline && (
            <button
              type="button"
              className="sw-reader-foot-btn"
              onClick={() => setFullInline(false)}
            >
              <span>收起全文</span>
            </button>
          )}
          <button
            type="button"
            className="sw-reader-foot-btn"
            onClick={onCollapse}
          >
            <ChevronUp className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
            <span>收起</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export interface StopReaderSheetProps {
  item: GuideItem | null;
  stayEntry?: DayScheduleEntry | null;
  days?: Day[];
  dayLabel: string;
  dayIndex: number;
  startDate: string;
  mediaMap: Record<string, string>;
  onClose: () => void;
  onToggleTodoBlock: (itemId: string, blockId: string) => void;
  onOpenLightbox: (item: GuideItem, startIdx?: number) => void;
  onPreviewLocation: (item: GuideItem, initialFocusId?: string) => void;
  onOpenFullEdit: (item: GuideItem) => void;
}

export const StopReaderSheet: React.FC<StopReaderSheetProps> = ({
  item,
  stayEntry = null,
  days = [],
  dayLabel,
  dayIndex,
  startDate,
  mediaMap,
  onClose,
  onToggleTodoBlock,
  onOpenLightbox,
  onPreviewLocation,
  onOpenFullEdit,
}) => {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollPct, setScrollPct] = useState(0);
  const [showBackTop, setShowBackTop] = useState(false);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const tocLockUntilRef = useRef(0);

  const headings = useMemo(() => {
    if (!item) return [];
    return (item.contentBlocks ?? [])
      .filter(
        (b): b is Extract<DocBlock, { type: 'heading' }> =>
          b.type === 'heading' && Boolean(b.text.trim()),
      )
      .map((b) => ({ id: b.id, text: b.text.trim(), level: b.level ?? 2 }));
  }, [item]);

  useEffect(() => {
    if (!item) return undefined;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    setScrollPct(0);
    setShowBackTop(false);
    setActiveHeadingId(headings[0]?.id ?? null);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [item?.id]);

  if (!item) return null;

  const digest = extractStopDigest(item);
  const isTransport = item.category === 'transport';
  const isStay = item.category === 'stay';
  const staySpan = isStay && days.length > 0 ? getStaySpanInfo(item, days) : null;
  const stayReception = isStay ? formatStayReceptionLabel(item) : '';
  const hasTime = !isStay && Boolean(item.arrivalTime || item.departureTime);
  const hasOpen = !isTransport && !isStay && hasAnyOpenHours(item);
  const closedShort = !isTransport && !isStay ? formatClosedDaysShort(item.closedDays, item.category) : '';
  const closedWarn = checkClosedOnScheduledDay(item, startDate, dayIndex);
  const stayAdv =
    isStay && stayEntry?.stayRole
      ? checkStayTimeAdvisory(item, stayEntry.effectiveStartTime, stayEntry.stayRole)
      : null;
  const bizWarn = isStay
    ? stayAdv?.severity === 'warn'
      ? stayAdv.label
      : null
    : checkOutsideBusinessHours(item);
  const mainLoc = item.mainLocation?.mode === 'coords' ? item.mainLocation : null;
  const headingPrefix = `reader-h-${item.id}-`;

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    const pct = maxScroll > 20 ? Math.min(100, Math.max(0, (el.scrollTop / maxScroll) * 100)) : 0;
    setScrollPct(pct);
    setShowBackTop(el.scrollTop > 260);

    if (headings.length >= 2 && Date.now() >= tocLockUntilRef.current) {
      if (maxScroll > 0 && el.scrollTop >= maxScroll - 8) {
        setActiveHeadingId(headings[headings.length - 1].id);
      } else {
        const topThreshold = el.getBoundingClientRect().top + 96;
        let current = headings[0].id;
        for (const h of headings) {
          const node = document.getElementById(`${headingPrefix}${h.id}`);
          if (node && node.getBoundingClientRect().top <= topThreshold) {
            current = h.id;
          }
        }
        setActiveHeadingId(current);
      }
    }
  };

  const jumpToHeading = (headingId: string) => {
    const container = scrollRef.current;
    const target = document.getElementById(`${headingPrefix}${headingId}`);
    if (!container || !target) return;
    tocLockUntilRef.current = Date.now() + 950;
    setActiveHeadingId(headingId);
    const offset =
      target.getBoundingClientRect().top -
      container.getBoundingClientRect().top +
      container.scrollTop -
      16;
    container.scrollTo({
      top: Math.max(0, offset),
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  const scrollToTop = () => {
    scrollRef.current?.scrollTo({
      top: 0,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  return createPortal(
    <>
      <div
        className="sw-reader-sheet-backdrop"
        aria-hidden="true"
        onClick={onClose}
      />
      <aside
        className="sw-reader-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="sw_reader_sheet_title"
      >
        <header className="sw-reader-sheet-head">
          <div className="sw-reader-sheet-head-top">
            <div className="sw-reader-sheet-identity">
              <CategoryPill category={item.category} size="sm" />
              {supportsRating(item.category) && (
                <RatingStampBadge rating={item.rating} category={item.category} variant="stamp" />
              )}
              {supportsPerCapita(item.category) && (
                <PerCapitaBadge perCapita={item.perCapita} />
              )}
              {isStay && stayEntry?.stayRole ? (
                <span className="sw-stay-role-pill" data-role={stayEntry.stayRole}>
                  {getStayRoleLabel(stayEntry.stayRole, stayEntry.stayMeta)}
                </span>
              ) : null}
              <span className="sw-reader-sheet-day tabular-nums">
                {isStay && staySpan
                  ? staySpan.nights > 0
                    ? `${staySpan.label} · ${staySpan.nightsLabel}`
                    : staySpan.label
                  : dayLabel}
              </span>
              {closedWarn && (
                <span className="sw-closed-badge sw-closed-badge--sm">
                  <CalendarOff className="size-3 shrink-0" strokeWidth={2.1} aria-hidden="true" />
                  <span>{closedWarn}</span>
                </span>
              )}
              {bizWarn && <span className="sw-warn-badge">{bizWarn}</span>}
            </div>
            <div className="sw-reader-sheet-head-actions">
              <button
                type="button"
                className="sw-reader-sheet-edit-btn"
                onClick={() => {
                  onClose();
                  onOpenFullEdit(item);
                }}
              >
                <Pencil className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>编辑详情</span>
              </button>
              <button
                type="button"
                className="sw-reader-sheet-close"
                aria-label="关闭阅读视图"
                onClick={onClose}
              >
                <X className="size-4" strokeWidth={1.9} aria-hidden="true" />
              </button>
            </div>
          </div>

          <h2 id="sw_reader_sheet_title" className="sw-reader-sheet-title">
            {item.name}
          </h2>

          <div className="sw-reader-sheet-meta tabular-nums">
            {isStay && (
              <>
                {(item.arrivalTime || item.departureTime) && (
                  <span className="sw-meta-icon-pair">
                    <Clock className="size-3 text-muted-foreground" aria-hidden="true" />
                    <span className="sw-mono-inline">
                      {[
                        item.arrivalTime ? `办理入住 ${item.arrivalTime}` : '',
                        item.departureTime ? `办理退房 ${item.departureTime}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                )}
                {stayReception && (
                  <span className="sw-meta-icon-pair">
                    <BedDouble className="size-3 text-muted-foreground" aria-hidden="true" />
                    <span>{stayReception}</span>
                  </span>
                )}
                {(item.checkInTime || item.checkOutTime) && (
                  <span className="sw-meta-icon-pair">
                    <span className="sw-mono-inline text-muted-foreground">
                      {[
                        item.checkInTime ? `最早 ${item.checkInTime}` : '',
                        item.checkOutTime ? `最晚 ${item.checkOutTime}` : '',
                      ]
                        .filter(Boolean)
                        .join(' / ')}
                    </span>
                  </span>
                )}
              </>
            )}
            {hasTime && (
              <span className="sw-meta-icon-pair">
                <Clock className="size-3 text-muted-foreground" aria-hidden="true" />
                <span className="sw-mono-inline">
                  {item.arrivalTime || '待定'} {isTransport ? '→' : '–'} {item.departureTime || '待定'}
                </span>
              </span>
            )}
            {hasOpen && (
              <span className="sw-meta-icon-pair">
                {item.category === 'attraction' ? (
                  <Landmark className="size-3 text-muted-foreground" aria-hidden="true" />
                ) : item.category === 'food' ? (
                  <Utensils className="size-3 text-muted-foreground" aria-hidden="true" />
                ) : (
                  <Store className="size-3 text-muted-foreground" aria-hidden="true" />
                )}
                <OpenHoursCompactDisplay
                  openStart={item.openStart}
                  openEnd={item.openEnd}
                  openSlots={item.openSlots}
                  category={item.category}
                  maxInline={4}
                />
              </span>
            )}
            {closedShort && !closedWarn && (
              <span className="sw-closed-micro-tag">{closedShort}</span>
            )}
            {mainLoc && (
              <button
                type="button"
                className="sw-reader-sheet-place-btn"
                onClick={() => onPreviewLocation(item, 'main')}
              >
                <MapPin className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{mainLoc.name}</span>
              </button>
            )}
          </div>

          {headings.length >= 2 && (
            <nav className="sw-reader-toc-strip" aria-label="章节目录">
              {headings.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  className="sw-reader-toc-pill"
                  data-active={activeHeadingId === h.id ? 'true' : undefined}
                  onClick={() => jumpToHeading(h.id)}
                >
                  {h.text}
                </button>
              ))}
            </nav>
          )}

          <div className="sw-reader-sheet-progress-track" aria-hidden="true">
            <div
              className="sw-reader-sheet-progress-fill"
              style={{ width: `${scrollPct}%` }}
            />
          </div>
        </header>

        <div
          ref={scrollRef}
          className="sw-reader-sheet-scroll"
          onScroll={handleScroll}
        >
          <div className="sw-reader-sheet-body">
            <ReaderBlocksContent
              item={item}
              mediaMap={mediaMap}
              headingIdPrefix={headingPrefix}
              onToggleTodoBlock={onToggleTodoBlock}
              onOpenLightbox={onOpenLightbox}
              onPreviewLocation={onPreviewLocation}
              navPlacement="top-end"
            />
          </div>
        </div>

        <footer className="sw-reader-sheet-foot">
          <div className="sw-reader-sheet-foot-left">
            {mainLoc && (
              <NavigationDropdown
                location={mainLoc}
                primaryLabel={isTransport ? '出发地' : undefined}
                secondaryLocation={
                  isTransport && item.destinationLocation?.mode === 'coords'
                    ? { label: '目的地', location: item.destinationLocation }
                    : null
                }
                variant="inline"
                placement="top-start"
              />
            )}
            {digest.todoTotal > 0 && (
              <span
                className="sw-reader-sheet-stat tabular-nums"
                data-done={digest.todoChecked === digest.todoTotal ? 'true' : undefined}
              >
                {digest.todoChecked === digest.todoTotal ? (
                  <CheckSquare className="size-3.5" aria-hidden="true" />
                ) : (
                  <Square className="size-3.5" aria-hidden="true" />
                )}
                <span>
                  待办 {digest.todoChecked}/{digest.todoTotal}
                </span>
              </span>
            )}
            {digest.charCount > 0 && (
              <span className="sw-reader-sheet-chars tabular-nums">
                约 {digest.charCount} 字
              </span>
            )}
          </div>

          <div className="sw-reader-sheet-foot-right">
            {showBackTop && (
              <button
                type="button"
                className="sw-reader-foot-btn"
                onClick={scrollToTop}
                aria-label="返回顶部"
              >
                <ArrowUp className="size-3.5" strokeWidth={1.9} aria-hidden="true" />
                <span>顶部</span>
              </button>
            )}
          </div>
        </footer>
      </aside>
    </>,
    document.body,
  );
};
