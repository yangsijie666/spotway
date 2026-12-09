"use client";

import React, { useEffect, useState } from 'react';
import { ImageOff, Images, LayoutGrid, Maximize2 } from 'lucide-react';
import type { ViewerMode } from '@/components/motion/image-viewer';
import { spotwayApi } from '@/lib/api';
import type { DisplayMediaEntry } from '@/domain/helpers';
import type { GuideItem } from '@/domain/types';

export interface StopPhotoStripProps {
  item: GuideItem;
  entries: DisplayMediaEntry[];
  variant?: 'card' | 'peek';
  onOpenLightbox: (item: GuideItem, startIdx?: number, mode?: ViewerMode) => void;
}

/**
 * Direct on-card horizontal contact-sheet photo strip for Schedule stops & Map peek cards.
 * Gives travelers 1-tap fullscreen lightbox inspection without detouring into the full guide sheet.
 */
export const StopPhotoStrip: React.FC<StopPhotoStripProps> = ({
  item,
  entries,
  variant = 'card',
  onOpenLightbox,
}) => {
  const [fallbackIds, setFallbackIds] = useState<Record<string, true>>({});
  const [brokenIds, setBrokenIds] = useState<Record<string, true>>({});

  useEffect(() => {
    setFallbackIds({});
    setBrokenIds({});
  }, [item.id, entries.length]);

  if (entries.length === 0) return null;

  const resolveSrc = (entry: DisplayMediaEntry) =>
    fallbackIds[entry.id] ? spotwayApi.getMediaFallbackUrl(entry.id) : entry.url;

  const handleImgError = (entry: DisplayMediaEntry) => {
    const fallbackUrl = spotwayApi.getMediaFallbackUrl(entry.id);
    if (!fallbackIds[entry.id] && entry.url !== fallbackUrl) {
      setFallbackIds((prev) => ({ ...prev, [entry.id]: true }));
      return;
    }
    setBrokenIds((prev) => (prev[entry.id] ? prev : { ...prev, [entry.id]: true }));
  };

  const maxVisible = 4;
  const hasOverflow = entries.length > maxVisible;
  const visible = entries.slice(0, maxVisible);
  const overflowCount = Math.max(0, entries.length - maxVisible);

  // Single-photo layout on timeline card: refined wide frame + optional inline caption
  if (variant === 'card' && entries.length === 1) {
    const only = entries[0];
    const isBroken = Boolean(brokenIds[only.id]);
    const caption = only.caption?.trim();
    return (
      <div
        className="sw-stop-media-strip sw-stop-media-strip--single"
        data-variant="card"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          className="sw-stop-photo-single-btn"
          aria-label={`查看大图：${item.name}${caption ? ` · ${caption}` : ''}`}
          onClick={() => onOpenLightbox(item, 0, 'single')}
        >
          <span className="sw-stop-photo-tile sw-stop-photo-tile--single">
            {isBroken ? (
              <span className="sw-stop-photo-broken" aria-hidden="true">
                <ImageOff className="size-4" strokeWidth={1.6} />
              </span>
            ) : (
              <img
                src={resolveSrc(only)}
                alt={caption || item.name}
                loading="lazy"
                draggable={false}
                onError={() => handleImgError(only)}
              />
            )}
            <span className="sw-stop-photo-zoom" aria-hidden="true">
              <Maximize2 className="size-3" strokeWidth={2.2} />
            </span>
          </span>
          {caption ? (
            <span className="sw-stop-photo-single-meta">
              <span className="sw-stop-photo-single-caption">{caption}</span>
            </span>
          ) : null}
        </button>
      </div>
    );
  }

  const countBucket =
    entries.length >= 4 ? '4+' : String(entries.length);

  return (
    <div
      className="sw-stop-media-strip"
      data-variant={variant}
      data-count={countBucket}
      role="group"
      aria-label={`${item.name} 图集（共 ${entries.length} 张）`}
      onClick={(e) => e.stopPropagation()}
    >
      {visible.map((entry, idx) => {
        const isOverflowTile = hasOverflow && idx === maxVisible - 1;
        const isBroken = Boolean(brokenIds[entry.id]);
        const caption = entry.caption?.trim();
        return (
          <button
            key={`${entry.id}_${idx}`}
            type="button"
            className="sw-stop-photo-tile"
            data-overflow={isOverflowTile ? 'true' : undefined}
            aria-label={
              isOverflowTile
                ? `查看 ${item.name} 全部 ${entries.length} 张图片`
                : `查看 ${item.name} 第 ${idx + 1} 张图片${caption ? `：${caption}` : ''}`
            }
            onClick={() =>
              onOpenLightbox(item, idx, isOverflowTile ? 'grid' : 'single')
            }
          >
            {isBroken ? (
              <span className="sw-stop-photo-broken" aria-hidden="true">
                <ImageOff className="size-3.5" strokeWidth={1.6} />
              </span>
            ) : (
              <img
                src={resolveSrc(entry)}
                alt={caption || `${item.name} 图片 ${idx + 1}`}
                loading="lazy"
                draggable={false}
                onError={() => handleImgError(entry)}
              />
            )}
            {isOverflowTile ? (
              <span className="sw-stop-photo-overflow-scrim tabular-nums">
                <LayoutGrid className="size-3.5" strokeWidth={2} aria-hidden="true" />
                <span>+{overflowCount + 1}</span>
              </span>
            ) : (
              <>
                <span className="sw-stop-photo-zoom" aria-hidden="true">
                  <Maximize2 className="size-2.5" strokeWidth={2.2} />
                </span>
                {variant === 'card' && caption && (
                  <span className="sw-stop-photo-caption-scrim">{caption}</span>
                )}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
};

export interface DayGalleryReelItem {
  id: string;
  url: string;
  caption?: string;
  isCover?: boolean;
}

export interface DayGalleryPillProps {
  dayLabel: string;
  items: DayGalleryReelItem[];
  onOpen: () => void;
}

/**
 * Compact overlapping squircle film-roll capsule inside the Day Masthead.
 * Clicking opens a day-wide Lightbox reel spanning every photo scheduled on that day.
 */
export const DayGalleryPill: React.FC<DayGalleryPillProps> = ({
  dayLabel,
  items,
  onOpen,
}) => {
  const [fallbackIds, setFallbackIds] = useState<Record<string, true>>({});

  if (items.length === 0) return null;

  const previews = items.slice(0, 3);

  return (
    <button
      type="button"
      className="sw-day-gallery-pill tabular-nums"
      aria-label={`查看 ${dayLabel} 图集（共 ${items.length} 张图片）`}
      onClick={onOpen}
    >
      <span className="sw-day-gallery-stack" aria-hidden="true">
        {previews.map((entry, idx) => (
          <span
            key={`${entry.id}_${idx}`}
            className="sw-day-gallery-mini"
            data-slot={idx}
          >
            <img
              src={
                fallbackIds[entry.id]
                  ? spotwayApi.getMediaFallbackUrl(entry.id)
                  : entry.url
              }
              alt=""
              loading="lazy"
              draggable={false}
              onError={() => {
                const fb = spotwayApi.getMediaFallbackUrl(entry.id);
                if (!fallbackIds[entry.id] && entry.url !== fb) {
                  setFallbackIds((prev) => ({ ...prev, [entry.id]: true }));
                }
              }}
            />
          </span>
        ))}
      </span>
      <span className="sw-day-gallery-label">
        <Images className="sw-day-gallery-ico size-3" strokeWidth={2} aria-hidden="true" />
        <span>图集</span>
        <strong>{items.length}</strong>
      </span>
    </button>
  );
};
