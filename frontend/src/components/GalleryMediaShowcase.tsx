"use client";

import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, LayoutGroup, motion, useReducedMotion, type Variants } from 'motion/react';
import {
  BedDouble,
  Camera,
  ChevronLeft,
  ChevronRight,
  ImageOff,
  Landmark,
  LayoutGrid,
  Maximize2,
  TrainFront,
  Utensils,
} from 'lucide-react';
import type { ViewerMode } from '@/components/motion/image-viewer';
import { EASE_DRAWER, EASE_OUT, SPRING_LAYOUT, SPRING_PRESS, SPRING_SWAP } from '@/lib/ease';
import { useHoverCapable } from '@/lib/hooks/use-hover-capable';
import { useSound } from '@/lib/sound';
import { selectSound } from '@/lib/sounds/select';
import { getTransportTimezoneSummary } from '@/lib/timezone';
import type { GuideItem } from '../domain/types';
import { formatDuration, getCategoryMeta, type DisplayMediaEntry } from '../domain/helpers';
import { spotwayApi } from '@/lib/api';

export interface GalleryMediaShowcaseProps {
  item: GuideItem;
  entries: DisplayMediaEntry[];
  hasMissingMedia: boolean;
  topLeftSlot: React.ReactNode;
  transportDayDiff?: number | null;
  transportDurationMin?: number | null;
  onOpenLightbox: (item: GuideItem, startIdx?: number, mode?: ViewerMode) => void;
  onEditItem: (item: GuideItem) => void;
}

const MAX_STRIP_SLOTS = 5;

type SlideCustom = { direction: -1 | 1; reduce: boolean };

// Matches BeUI MorphingLightbox directional paging curve (EASE_DRAWER)
const SLIDE_TRANSITION = {
  type: 'tween',
  duration: 0.26,
  ease: EASE_DRAWER,
} as const;

const heroSlideVariants: Variants = {
  enter: ({ direction, reduce }: SlideCustom) => ({
    opacity: reduce ? 0 : 0.92,
    x: reduce ? 0 : `${direction * 100}%`,
  }),
  center: ({ reduce }: SlideCustom) => ({
    opacity: 1,
    x: '0%',
    transition: reduce ? { duration: 0.1, ease: EASE_OUT } : SLIDE_TRANSITION,
  }),
  exit: ({ direction, reduce }: SlideCustom) => ({
    opacity: reduce ? 0 : 0.92,
    x: reduce ? 0 : `${direction * -100}%`,
    transition: reduce ? { duration: 0.1, ease: EASE_OUT } : SLIDE_TRANSITION,
  }),
};

/**
 * Editorial multi-photo Lookbook media stage + visible scrubbable filmstrip rail.
 * - Directly surfaces all item images (cover + content images) right on the Gallery card.
 * - Hovering thumbnails on desktop smoothly glides the BeUI shared-layout active ring
 *   (`layoutId` + SPRING_LAYOUT) and slides the Hero Stage directionally; clicking opens
 *   the Lightbox directly at that photo.
 * - Supports hover prev/next arrows and horizontal touch/mouse swipe on the Hero Stage.
 */
export const GalleryMediaShowcase: React.FC<GalleryMediaShowcaseProps> = ({
  item,
  entries,
  hasMissingMedia,
  topLeftSlot,
  transportDayDiff = null,
  transportDurationMin = null,
  onOpenLightbox,
  onEditItem,
}) => {
  const reduce = useReducedMotion() ?? false;
  const canHover = useHoverCapable();
  const playTick = useSound(selectSound, { volume: 0.4 });

  const [failedUrls, setFailedUrls] = useState<Record<string, true>>({});
  const [fallbackIds, setFallbackIds] = useState<Record<string, true>>({});
  const [state, setState] = useState<{ index: number; direction: -1 | 1 }>({
    index: 0,
    direction: 1,
  });

  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const swipedRef = useRef(false);
  const thumbRefs = useRef<Array<HTMLButtonElement | null>>([]);

  // Clamp index safely when item images change
  const safeIndex =
    entries.length > 0 ? Math.max(0, Math.min(state.index, entries.length - 1)) : 0;

  useEffect(() => {
    setFailedUrls({});
    setFallbackIds({});
    setState({ index: 0, direction: 1 });
  }, [item.id]);

  useEffect(() => {
    if (entries.length <= 1) return;
    const node = thumbRefs.current[safeIndex];
    if (node && typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({
        inline: 'nearest',
        block: 'nearest',
        behavior: reduce ? 'auto' : 'smooth',
      });
    }
  }, [safeIndex, entries.length, reduce]);

  const resolveSrc = (entry: DisplayMediaEntry) =>
    fallbackIds[entry.id] ? spotwayApi.getMediaFallbackUrl(entry.id) : entry.url;

  const handleImageError = (entry: DisplayMediaEntry) => {
    const fallbackUrl = spotwayApi.getMediaFallbackUrl(entry.id);
    if (!fallbackIds[entry.id] && entry.url !== fallbackUrl) {
      setFallbackIds((prev) => ({ ...prev, [entry.id]: true }));
      return;
    }
    setFailedUrls((prev) => (prev[entry.id] ? prev : { ...prev, [entry.id]: true }));
  };

  const goTo = (nextIdx: number, playAudio = false) => {
    if (entries.length <= 1) return;
    const wrapped = ((nextIdx % entries.length) + entries.length) % entries.length;
    if (wrapped === safeIndex) return;
    // Choose natural shortest direction for wrap-around vs direct jump
    let direction: -1 | 1 = wrapped > safeIndex ? 1 : -1;
    if (safeIndex === entries.length - 1 && wrapped === 0 && nextIdx >= entries.length) {
      direction = 1;
    } else if (safeIndex === 0 && wrapped === entries.length - 1 && nextIdx < 0) {
      direction = -1;
    }
    if (playAudio) playTick();
    setState({ index: wrapped, direction });
  };

  const activeEntry = entries[safeIndex];
  const isMulti = entries.length > 1;
  const hasPhoto = entries.length > 0;
  const activeCaption = activeEntry?.caption || (isMulti && activeEntry?.isCover ? '封面图' : '');
  const isActiveBroken = activeEntry ? Boolean(failedUrls[activeEntry.id]) : false;

  const hasStripOverflow = entries.length > MAX_STRIP_SLOTS;
  const visibleStripEntries = hasStripOverflow
    ? entries.slice(0, MAX_STRIP_SLOTS - 1)
    : entries;
  const stripOverflowCount = hasStripOverflow
    ? entries.length - visibleStripEntries.length
    : 0;
  const isOverflowActive = hasStripOverflow && safeIndex >= visibleStripEntries.length;

  return (
    <div className="sw-lookbook-showcase">
      <div
        className="sw-lookbook-media"
        data-has-photo={hasPhoto ? 'true' : 'false'}
        data-multi={isMulti ? 'true' : 'false'}
      >
        {hasPhoto && activeEntry ? (
          <div
            className="sw-gallery-stage"
            onClick={(e) => {
              e.stopPropagation();
              if (swipedRef.current) {
                swipedRef.current = false;
                return;
              }
              playTick();
              onOpenLightbox(item, safeIndex);
            }}
            onPointerDown={(e) => {
              if (!isMulti || !e.isPrimary) return;
              // Ignore drags starting on interactive child buttons (Day pill, arrows)
              if ((e.target as Element)?.closest('button[data-stage-ctrl="true"], .sw-lookbook-tl')) {
                return;
              }
              swipeStartRef.current = { x: e.clientX, y: e.clientY };
              swipedRef.current = false;
            }}
            onPointerUp={(e) => {
              const start = swipeStartRef.current;
              swipeStartRef.current = null;
              if (!start || !isMulti) return;
              const dx = e.clientX - start.x;
              const dy = e.clientY - start.y;
              if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.35) {
                swipedRef.current = true;
                goTo(dx < 0 ? safeIndex + 1 : safeIndex - 1, true);
              }
            }}
            onPointerCancel={() => {
              swipeStartRef.current = null;
            }}
          >
            <button
              type="button"
              className="sw-gallery-cover-btn"
              aria-label={`查看 ${item.name} 图集第 ${safeIndex + 1} 张（共 ${entries.length} 张）`}
              onClick={(e) => {
                e.stopPropagation();
                if (swipedRef.current) {
                  swipedRef.current = false;
                  return;
                }
                playTick();
                onOpenLightbox(item, safeIndex);
              }}
            >
              <AnimatePresence initial={false} custom={{ direction: state.direction, reduce }}>
                <motion.div
                  key={`${activeEntry.id}_${safeIndex}`}
                  className="sw-gallery-slide-layer"
                  custom={{ direction: state.direction, reduce }}
                  variants={heroSlideVariants}
                  initial="enter"
                  animate="center"
                  exit="exit"
                >
                  {isActiveBroken ? (
                    <div className="sw-gallery-empty-frame sw-gallery-broken-frame">
                      <ImageOff className="size-5" strokeWidth={1.5} aria-hidden="true" />
                      <span>图片加载失败</span>
                    </div>
                  ) : (
                    <img
                      src={resolveSrc(activeEntry)}
                      alt={`${item.name} ${activeEntry.caption || `图片 ${safeIndex + 1}`}`}
                      loading="lazy"
                      decoding="async"
                      draggable={false}
                      onError={() => handleImageError(activeEntry)}
                    />
                  )}
                </motion.div>
              </AnimatePresence>
            </button>

            {isMulti && (
              <>
                <button
                  type="button"
                  data-stage-ctrl="true"
                  className="sw-gallery-stage-zone sw-gallery-stage-zone--prev"
                  aria-label="上一张"
                  onClick={(e) => {
                    e.stopPropagation();
                    goTo(safeIndex - 1, true);
                  }}
                >
                  <motion.span
                    className="sw-gallery-stage-arrow"
                    whileTap={reduce ? undefined : { scale: 0.9 }}
                    transition={SPRING_PRESS}
                    aria-hidden="true"
                  >
                    <ChevronLeft className="size-4" strokeWidth={2} />
                  </motion.span>
                </button>
                <button
                  type="button"
                  data-stage-ctrl="true"
                  className="sw-gallery-stage-zone sw-gallery-stage-zone--next"
                  aria-label="下一张"
                  onClick={(e) => {
                    e.stopPropagation();
                    goTo(safeIndex + 1, true);
                  }}
                >
                  <motion.span
                    className="sw-gallery-stage-arrow"
                    whileTap={reduce ? undefined : { scale: 0.9 }}
                    transition={SPRING_PRESS}
                    aria-hidden="true"
                  >
                    <ChevronRight className="size-4" strokeWidth={2} />
                  </motion.span>
                </button>
              </>
            )}

            <div className="sw-gallery-bottom-hud" aria-hidden="true">
              <div className="sw-gallery-caption-slot">
                <AnimatePresence mode="wait" initial={false}>
                  {activeCaption && (
                    <motion.span
                      key={`${activeEntry.id}_${activeCaption}`}
                      className="sw-gallery-caption-pill"
                      initial={reduce ? { opacity: 0 } : { opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduce ? { opacity: 0 } : { opacity: 0, y: -3 }}
                      transition={reduce ? { duration: 0.08 } : SPRING_SWAP}
                    >
                      {isMulti && activeEntry.isCover && activeEntry.caption && (
                        <span className="sw-gallery-caption-tag">封面</span>
                      )}
                      <span className="truncate">{activeCaption}</span>
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
              <span className="sw-gallery-zoom-cue">
                <Maximize2 className="size-3" strokeWidth={1.8} />
                <span>大图</span>
              </span>
            </div>
          </div>
        ) : hasMissingMedia ? (
          <button
            type="button"
            className="sw-gallery-cover-btn"
            onClick={(e) => {
              e.stopPropagation();
              onEditItem(item);
            }}
            aria-label={`${item.name} 图片暂不可用，点击重新上传`}
          >
            <div className="sw-gallery-empty-frame sw-gallery-broken-frame">
              <ImageOff className="size-5" strokeWidth={1.5} aria-hidden="true" />
              <span>图片暂不可用 · 点击重新上传</span>
            </div>
          </button>
        ) : item.category === 'transport' ? (() => {
          const tz = getTransportTimezoneSummary(item.mainLocation, item.destinationLocation);
          const legLabel =
            item.mainLocation?.mode === 'coords' && item.destinationLocation?.mode === 'coords'
              ? `${item.mainLocation.name} → ${item.destinationLocation.name}`
              : item.mainLocation?.name || '';
          return (
            <button
              type="button"
              className="sw-gallery-cover-btn"
              onClick={(e) => {
                e.stopPropagation();
                onEditItem(item);
              }}
              aria-label={`查看或编辑 ${item.name}`}
            >
              <div className="sw-gallery-stage-stub">
                <div className="sw-stage-stub-icon" style={{ color: getCategoryMeta('transport').color }}>
                  <TrainFront className="size-5" strokeWidth={1.65} aria-hidden="true" />
                </div>
                {Boolean(item.arrivalTime || item.departureTime) && (
                  <div className="sw-stage-stub-time tabular-nums">
                    <span>{item.arrivalTime || '待定'}</span>
                    {tz.isCrossTimezone && (
                      <span className="sw-tz-micro-tag">
                        {tz.originCity && <span className="sw-tz-city">{tz.originCity}</span>}
                        <span className="sw-tz-gmt">{tz.originGmt}</span>
                      </span>
                    )}
                    <span className="sw-stage-stub-arrow" aria-hidden="true">→</span>
                    <span>{item.departureTime || '待定'}</span>
                    {transportDayDiff != null && transportDayDiff > 0 && (
                      <span className="sw-tz-day-offset tabular-nums">+{transportDayDiff}</span>
                    )}
                    {tz.isCrossTimezone && (
                      <span className="sw-tz-micro-tag">
                        {tz.destCity && <span className="sw-tz-city">{tz.destCity}</span>}
                        <span className="sw-tz-gmt">{tz.destGmt}</span>
                      </span>
                    )}
                  </div>
                )}
                <div className="sw-stage-stub-meta tabular-nums">
                  {legLabel && <span className="truncate">{legLabel}</span>}
                  {formatDuration(transportDurationMin ?? item.suggestedDurationMin) && (
                    <span className="shrink-0 whitespace-nowrap">
                      {tz.isCrossTimezone ? '耗时' : '车程'}{' '}
                      {formatDuration(transportDurationMin ?? item.suggestedDurationMin)}
                    </span>
                  )}
                </div>
                <span className="sw-stage-upload-cue">
                  <Camera className="size-3" strokeWidth={1.7} aria-hidden="true" />
                  <span>添加票据</span>
                </span>
              </div>
            </button>
          );
        })() : item.category === 'stay' ? (
          <button
            type="button"
            className="sw-gallery-cover-btn"
            onClick={(e) => {
              e.stopPropagation();
              onEditItem(item);
            }}
            aria-label={`为 ${item.name} 添加酒店封面`}
          >
            <div className="sw-gallery-stage-stay">
              <div className="sw-stage-stub-icon" style={{ color: getCategoryMeta('stay').color }}>
                <BedDouble className="size-5" strokeWidth={1.65} aria-hidden="true" />
              </div>
              <div className="sw-stage-stay-headline tabular-nums">
                {item.arrivalTime
                  ? `入住 ${item.arrivalTime}`
                  : item.checkInTime
                    ? `最早入住 ${item.checkInTime}`
                    : '住宿驻点'}
              </div>
              {item.mainLocation?.name && (
                <div className="sw-stage-stub-meta">
                  <span className="truncate">{item.mainLocation.name}</span>
                </div>
              )}
              <span className="sw-stage-upload-cue">
                <Camera className="size-3" strokeWidth={1.7} aria-hidden="true" />
                <span>添加封面</span>
              </span>
            </div>
          </button>
        ) : (
          <button
            type="button"
            className="sw-gallery-cover-btn"
            onClick={(e) => {
              e.stopPropagation();
              onEditItem(item);
            }}
            aria-label={`为 ${item.name} 添加图片`}
          >
            <div className="sw-gallery-empty-frame">
              <span
                className="sw-gallery-empty-icon-wrap"
                style={{ color: getCategoryMeta(item.category).color }}
                aria-hidden="true"
              >
                {item.category === 'food' ? (
                  <Utensils className="size-4" strokeWidth={1.65} />
                ) : item.category === 'attraction' ? (
                  <Landmark className="size-4" strokeWidth={1.65} />
                ) : (
                  <Camera className="size-4" strokeWidth={1.65} />
                )}
              </span>
              <span>添加图片</span>
            </div>
          </button>
        )}

        {/* Top-left floating Schedule Control */}
        <div className="sw-lookbook-tl" onClick={(e) => e.stopPropagation()}>
          {topLeftSlot}
        </div>

        {/* Top-right live index pill -> opens Fullscreen Grid Overview */}
        {isMulti && (
          <button
            type="button"
            data-stage-ctrl="true"
            className="sw-lookbook-photo-pill tabular-nums"
            aria-label={`当前第 ${safeIndex + 1} 张，共 ${entries.length} 张，点击查看全部图集`}
            onClick={(e) => {
              e.stopPropagation();
              playTick();
              onOpenLightbox(item, safeIndex, 'grid');
            }}
          >
            <LayoutGrid className="size-3 opacity-80" strokeWidth={2} aria-hidden="true" />
            <span>{safeIndex + 1}</span>
            <span className="opacity-55">/</span>
            <span>{entries.length}</span>
          </button>
        )}
      </div>

      {/* Directly visible multi-photo filmstrip rail with BeUI layoutId spring indicator */}
      {isMulti && (
        <LayoutGroup id={`gallery-strip-${item.id}`}>
          <div
            className="sw-lookbook-filmstrip"
            role="group"
            aria-label={`${item.name} 图集（共 ${entries.length} 张）`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sw-lookbook-strip-track">
              {visibleStripEntries.map((entry, idx) => {
                const isActive = idx === safeIndex;
                const isBroken = Boolean(failedUrls[entry.id]);
                return (
                  <motion.button
                    key={`${entry.blockId ?? entry.id}_${idx}`}
                    ref={(el) => {
                      thumbRefs.current[idx] = el;
                    }}
                    type="button"
                    className="sw-lookbook-strip-thumb"
                    data-active={isActive ? 'true' : undefined}
                    data-broken={isBroken ? 'true' : undefined}
                    aria-pressed={isActive}
                    aria-label={
                      isActive
                        ? `查看大图：${entry.caption || (entry.isCover ? '封面图' : `第 ${idx + 1} 张`)}`
                        : `切换到第 ${idx + 1} 张${entry.isCover ? '（封面）' : ''}${
                            entry.caption ? `：${entry.caption}` : ''
                          }`
                    }
                    whileTap={reduce ? undefined : { scale: 0.94 }}
                    transition={SPRING_PRESS}
                    onPointerEnter={(e) => {
                      if (canHover && e.pointerType === 'mouse' && idx !== safeIndex) {
                        goTo(idx, false);
                      }
                    }}
                    onFocus={() => {
                      if (idx !== safeIndex) goTo(idx, false);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!canHover && !isActive) {
                        goTo(idx, true);
                        return;
                      }
                      playTick();
                      onOpenLightbox(item, idx, 'single');
                    }}
                  >
                    <span className="sw-lookbook-strip-img-wrap">
                      {isBroken ? (
                        <span className="sw-table-thumb-broken" aria-hidden="true">
                          <ImageOff className="size-3.5" strokeWidth={1.6} />
                        </span>
                      ) : (
                        <img
                          src={resolveSrc(entry)}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          draggable={false}
                          onError={() => handleImageError(entry)}
                        />
                      )}
                      {entry.isCover && (
                        <span className="sw-lookbook-strip-cover-dot" aria-hidden="true" />
                      )}
                    </span>

                    {isActive && (
                      <motion.span
                        layoutId={`strip-ring-${item.id}`}
                        className="sw-lookbook-strip-ring"
                        transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
                        aria-hidden="true"
                      />
                    )}
                  </motion.button>
                );
              })}

              {stripOverflowCount > 0 && (
                <motion.button
                  type="button"
                  className="sw-lookbook-strip-more tabular-nums"
                  data-active={isOverflowActive ? 'true' : undefined}
                  aria-label={`查看 ${item.name} 全部 ${entries.length} 张图片`}
                  whileTap={reduce ? undefined : { scale: 0.94 }}
                  transition={SPRING_PRESS}
                  onClick={(e) => {
                    e.stopPropagation();
                    playTick();
                    onOpenLightbox(item, safeIndex, 'grid');
                  }}
                >
                  <span className="sw-lookbook-strip-more-inner">+{stripOverflowCount}</span>
                  {isOverflowActive && (
                    <motion.span
                      layoutId={`strip-ring-${item.id}`}
                      className="sw-lookbook-strip-ring"
                      transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
                      aria-hidden="true"
                    />
                  )}
                </motion.button>
              )}
            </div>
          </div>
        </LayoutGroup>
      )}
    </div>
  );
};
