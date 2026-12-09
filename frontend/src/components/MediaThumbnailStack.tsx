"use client";

import React, { useEffect, useState, type PointerEvent } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Camera, ImageOff, Ticket } from 'lucide-react';
import { Tooltip, TooltipProvider } from '@/components/motion/tooltip';
import type { ViewerMode } from '@/components/motion/image-viewer';
import { SPRING_LAYOUT, SPRING_PRESS } from '@/lib/ease';
import { useHoverCapable } from '@/lib/hooks/use-hover-capable';
import { useSound } from '@/lib/sound';
import { selectSound } from '@/lib/sounds/select';
import type { GuideItem } from '../domain/types';
import type { DisplayMediaEntry } from '../domain/helpers';
import { spotwayApi } from '@/lib/api';

export interface MediaThumbnailStackProps {
  item: GuideItem;
  entries: DisplayMediaEntry[];
  /** Maximum visible thumbnails when no overflow. When exceeded, shows (maxVisible - 1) thumbs + `+N`. */
  maxVisible?: number;
  onOpenLightbox: (item: GuideItem, startIdx?: number, mode?: ViewerMode) => void;
  onAddPhoto: (item: GuideItem) => void;
}

/**
 * BeUI AvatarGroup-inspired overlapping squircle photo stack for Guide Table View.
 * - Hovering any thumbnail parts neighbors apart with BeUI SPRING_LAYOUT physics,
 *   lifts the hovered photo unobstructed, and opens a crisp floating photo peek tooltip.
 * - Clicking any thumbnail launches the Fullscreen ImageViewer directly at that photo index.
 * - When an item has >4 photos, clicking `+N` opens the Fullscreen ImageViewer directly
 *   in Grid Overview mode so 5 to 50+ photos can be scanned effortlessly.
 */
export const MediaThumbnailStack: React.FC<MediaThumbnailStackProps> = ({
  item,
  entries,
  maxVisible = 4,
  onOpenLightbox,
  onAddPhoto,
}) => {
  const reduce = useReducedMotion() ?? false;
  const canHover = useHoverCapable();
  const playTick = useSound(selectSound, { volume: 0.45 });

  const [hovered, setHovered] = useState<number | null>(null);
  const [brokenUrls, setBrokenUrls] = useState<Record<string, true>>({});
  const [fallbackIds, setFallbackIds] = useState<Record<string, true>>({});

  // Reset broken map if entries change
  useEffect(() => {
    setBrokenUrls({});
    setFallbackIds({});
  }, [item.id, entries.length]);

  const resolveSrc = (entry: DisplayMediaEntry) =>
    fallbackIds[entry.id] ? spotwayApi.getMediaFallbackUrl(entry.id) : entry.url;

  const handleImageError = (entry: DisplayMediaEntry) => {
    const fallbackUrl = spotwayApi.getMediaFallbackUrl(entry.id);
    if (!fallbackIds[entry.id] && entry.url !== fallbackUrl) {
      setFallbackIds((prev) => ({ ...prev, [entry.id]: true }));
      return;
    }
    setBrokenUrls((prev) => (prev[entry.id] ? prev : { ...prev, [entry.id]: true }));
  };

  if (entries.length === 0) {
    const isTransport = item.category === 'transport';
    const tip = isTransport ? '添加票据截图' : '添加图片';
    return (
      <Tooltip content={tip} side="top" openOnTap={false}>
        <motion.button
          type="button"
          className={`sw-table-thumb-placeholder${isTransport ? ' sw-table-thumb-placeholder--subtle' : ''}`}
          whileTap={reduce ? undefined : { scale: 0.94 }}
          transition={SPRING_PRESS}
          aria-label={`为 ${item.name} ${tip}`}
          onClick={(e) => {
            e.stopPropagation();
            onAddPhoto(item);
          }}
        >
          {isTransport ? (
            <Ticket className="size-4" strokeWidth={1.5} aria-hidden="true" />
          ) : (
            <Camera className="size-4" strokeWidth={1.5} aria-hidden="true" />
          )}
        </motion.button>
      </Tooltip>
    );
  }

  const hasOverflow = entries.length > maxVisible;
  const visibleLimit = hasOverflow ? Math.max(1, maxVisible - 1) : entries.length;
  const visible = entries.slice(0, visibleLimit);
  const overflowCount = Math.max(0, entries.length - visible.length);

  // Parting geometry adapted from BeUI AvatarGroup (36px squircle, 10px overlap, max 88px rest / 100px hover)
  const overlap = 10;
  const push = 6;
  const parting = !reduce && canHover && hovered !== null;
  const totalSlots = visible.length + (overflowCount > 0 ? 1 : 0);

  const getOffsetX = (slotIndex: number) => {
    if (!parting || hovered === null || slotIndex === hovered) return 0;
    return slotIndex < hovered ? -push : push;
  };

  const getRestRotate = (slotIndex: number) => {
    if (reduce || totalSlots <= 1) return 0;
    const center = (totalSlots - 1) / 2;
    return Number(((slotIndex - center) * 1.4).toFixed(2));
  };

  const hoverHandlers = (slotIndex: number) => ({
    onPointerEnter: (event: PointerEvent) => {
      if (event.pointerType === 'mouse') {
        setHovered(slotIndex);
      }
    },
  });

  const renderPeekTooltip = (entry: DisplayMediaEntry, idx: number) => {
    const isBroken = Boolean(brokenUrls[entry.id]);
    const labelText = entry.caption || (entry.isCover ? '封面图' : `图片 ${idx + 1}`);
    return (
      <span className="sw-thumb-peek">
        <span className="sw-thumb-peek-frame">
          {isBroken ? (
            <span className="sw-thumb-peek-broken" aria-hidden="true">
              <ImageOff className="size-4" strokeWidth={1.5} />
            </span>
          ) : (
            <img src={resolveSrc(entry)} alt="" draggable={false} onError={() => handleImageError(entry)} />
          )}
          {entry.isCover && <span className="sw-thumb-peek-cover-pill">封面</span>}
          <span className="sw-thumb-peek-idx tabular-nums">
            {idx + 1} / {entries.length}
          </span>
        </span>
        <span className="sw-thumb-peek-caption">{labelText}</span>
      </span>
    );
  };

  return (
    <TooltipProvider delay={110} skipDelay={320}>
      <div
        className="sw-media-stack"
        onClick={(e) => e.stopPropagation()}
        onPointerLeave={() => setHovered(null)}
      >
        <ul
          className="sw-media-stack-list"
          aria-label={`${item.name} 图集（共 ${entries.length} 张）`}
        >
          {visible.map((entry, idx) => {
            const isHovered = parting && hovered === idx;
            const isBroken = Boolean(brokenUrls[entry.id]);
            const ariaLabel = `预览 ${item.name} 第 ${idx + 1} 张${
              entry.isCover ? '（封面）' : ''
            }${entry.caption ? `：${entry.caption}` : ''}，共 ${entries.length} 张`;

            return (
              <li
                key={entry.blockId ?? `${entry.id}_${idx}`}
                className="sw-media-stack-slot"
                style={{
                  marginLeft: idx === 0 ? 0 : -overlap,
                  zIndex: isHovered ? totalSlots + 4 : idx + 1,
                }}
              >
                <Tooltip
                  content={renderPeekTooltip(entry, idx)}
                  side="top"
                  sideOffset={12}
                  openOnTap={false}
                  className="sw-thumb-peek-surface w-[196px] rounded-xl p-1.5 whitespace-normal"
                >
                  <motion.button
                    type="button"
                    className="sw-media-stack-thumb"
                    data-cover={entry.isCover ? 'true' : undefined}
                    data-broken={isBroken ? 'true' : undefined}
                    data-active={isHovered ? 'true' : undefined}
                    aria-label={ariaLabel}
                    {...hoverHandlers(idx)}
                    animate={{
                      x: getOffsetX(idx),
                      y: isHovered ? -5 : 0,
                      scale: isHovered ? 1.16 : 1,
                      rotate: isHovered ? 0 : getRestRotate(idx),
                    }}
                    whileTap={reduce ? undefined : { scale: 0.94 }}
                    transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
                    onClick={(e) => {
                      e.stopPropagation();
                      playTick();
                      onOpenLightbox(item, idx);
                    }}
                  >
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
                    {entry.isCover && entries.length > 1 && (
                      <span className="sw-media-stack-cover-dot" aria-hidden="true" />
                    )}
                  </motion.button>
                </Tooltip>
              </li>
            );
          })}

          {overflowCount > 0 && (
            <li
              key="overflow"
              className="sw-media-stack-slot"
              style={{
                marginLeft: -overlap,
                zIndex: parting && hovered === visible.length ? totalSlots + 4 : visible.length + 1,
              }}
            >
              <Tooltip
                content={`查看全部 ${entries.length} 张图片`}
                side="top"
                sideOffset={10}
                openOnTap={false}
              >
                <motion.button
                  type="button"
                  className="sw-media-stack-more tabular-nums"
                  aria-label={`查看 ${item.name} 全部 ${entries.length} 张图片`}
                  {...hoverHandlers(visible.length)}
                  animate={{
                    x: getOffsetX(visible.length),
                    y: parting && hovered === visible.length ? -4 : 0,
                    scale: parting && hovered === visible.length ? 1.08 : 1,
                  }}
                  whileTap={reduce ? undefined : { scale: 0.92 }}
                  transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
                  onClick={(e) => {
                    e.stopPropagation();
                    playTick();
                    setHovered(null);
                    onOpenLightbox(item, 0, 'grid');
                  }}
                >
                  +{overflowCount}
                </motion.button>
              </Tooltip>
            </li>
          )}
        </ul>
      </div>
    </TooltipProvider>
  );
};
