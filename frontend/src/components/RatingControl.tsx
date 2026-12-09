"use client";

import React, { useId, useState } from 'react';
import { X } from 'lucide-react';
import type { GuideCategory } from '../domain/types';
import {
  formatRatingScore,
  getRatingMoodMeta,
  normalizeRating,
} from '../domain/helpers';

/** Plush rounded star SVG supporting empty, half, and full fills smoothly */
const PlushStarGlyph: React.FC<{
  fill: 'empty' | 'half' | 'full';
  size?: number;
}> = ({ fill, size = 18 }) => {
  const clipId = useId().replace(/:/g, '');
  const starPath =
    'M12 2.4c.55 0 1.05.31 1.29.8l2.22 4.49 4.96.72c.54.08.99.46 1.16.98.17.52.03 1.09-.36 1.48l-3.59 3.5.85 4.94c.09.54-.13 1.09-.57 1.41-.44.32-1.03.36-1.51.11L12 18.5l-4.45 2.33c-.48.25-1.07.21-1.51-.11-.44-.32-.66-.87-.57-1.41l.85-4.94-3.59-3.5c-.39-.39-.53-.96-.36-1.48.17-.52.62-.9 1.16-.98l4.96-.72 2.22-4.49c.24-.49.74-.8 1.29-.8Z';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      className="sw-rating-star-svg"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={`grad_${clipId}`} x1="4" y1="2" x2="20" y2="21" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F59E0B" />
        </linearGradient>
        <clipPath id={`half_${clipId}`}>
          <rect x="0" y="0" width="12" height="24" />
        </clipPath>
      </defs>
      <path
        d={starPath}
        fill="#ECECF0"
        stroke="#DDDDE3"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
      {fill === 'full' && (
        <path
          d={starPath}
          fill={`url(#grad_${clipId})`}
          stroke="#D97706"
          strokeWidth="1"
          strokeLinejoin="round"
        />
      )}
      {fill === 'half' && (
        <path
          d={starPath}
          clipPath={`url(#half_${clipId})`}
          fill={`url(#grad_${clipId})`}
          stroke="#D97706"
          strokeWidth="1"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
};

interface PlayfulRatingPickerProps {
  value: number | null | undefined;
  category?: GuideCategory;
  compact?: boolean;
  onChange: (next: number | null) => void;
}

/**
 * Playful tactile rating picker for Stay & Food items:
 * - Plush half-star click/hover bar with playful pop micro-motion
 * - Direct inline decimal input (0.5–5.0, e.g. 4.8 from Google Maps / Tabelog)
 * - Context-aware editorial mood stamp (必吃/好评 for food; 必住/口碑佳 for stay)
 */
export const PlayfulRatingPicker: React.FC<PlayfulRatingPickerProps> = ({
  value,
  category = 'food',
  compact = false,
  onChange,
}) => {
  const norm = normalizeRating(value);
  const [hoverVal, setHoverVal] = useState<number | null>(null);
  const [editingText, setEditingText] = useState<string | null>(null);
  const [popStar, setPopStar] = useState<{ idx: number; seq: number }>({ idx: -1, seq: 0 });

  const displayVal = hoverVal ?? norm;
  const mood = displayVal !== null ? getRatingMoodMeta(displayVal, category) : null;

  const commitScore = (next: number | null, starIdx = -1) => {
    const clean = normalizeRating(next);
    onChange(clean);
    if (starIdx >= 0 && clean !== null) {
      setPopStar((prev) => ({ idx: starIdx, seq: prev.seq + 1 }));
    }
  };

  const handleStarPointer = (
    idx: number,
    e: React.MouseEvent<HTMLButtonElement>,
    isClick: boolean,
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = e.clientX - rect.left;
    const isLeftHalf = relX < rect.width * 0.48;
    const picked = idx + (isLeftHalf ? 0.5 : 1);
    if (isClick) {
      // Clicking the exact already-selected star value toggles it off smoothly
      if (norm !== null && Math.abs(norm - picked) < 0.05) {
        commitScore(null);
      } else {
        commitScore(picked, idx);
      }
      setHoverVal(null);
    } else {
      setHoverVal(picked);
    }
  };

  const commitTypedScore = () => {
    if (editingText === null) return;
    const raw = editingText.trim();
    setEditingText(null);
    if (!raw) {
      commitScore(null);
      return;
    }
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed > 0) {
      commitScore(parsed, Math.min(4, Math.max(0, Math.ceil(parsed) - 1)));
    }
  };

  return (
    <div
      className="sw-rating-picker"
      data-compact={compact ? 'true' : undefined}
      data-rated={norm !== null ? 'true' : undefined}
    >
      <div
        className="sw-rating-stars-track"
        data-tone={mood?.tone ?? 'empty'}
        data-has-score={displayVal !== null || editingText !== null ? 'true' : undefined}
        role="group"
        aria-label="选择评分（支持半星）"
        onMouseLeave={() => setHoverVal(null)}
      >
        <div className="sw-rating-stars-row">
          {[0, 1, 2, 3, 4].map((idx) => {
            const score = displayVal ?? 0;
            const fill: 'empty' | 'half' | 'full' =
              score >= idx + 0.85 ? 'full' : score >= idx + 0.35 ? 'half' : 'empty';
            const isPopping = popStar.idx === idx && popStar.seq > 0;
            return (
              <button
                key={`${idx}_${isPopping ? popStar.seq : 0}`}
                type="button"
                className="sw-rating-star-btn"
                data-fill={fill}
                data-pop={isPopping ? 'true' : undefined}
                aria-label={`设为 ${idx + 1} 分`}
                onMouseMove={(e) => handleStarPointer(idx, e, false)}
                onClick={(e) => handleStarPointer(idx, e, true)}
              >
                <PlushStarGlyph fill={fill} size={compact ? 15 : 18} />
              </button>
            );
          })}
        </div>

        {(displayVal !== null || editingText !== null) && (
          <>
            <span className="sw-rating-track-sep" aria-hidden="true" />
            <input
              type="text"
              inputMode="decimal"
              className="sw-rating-num-input tabular-nums"
              aria-label="微调具体评分（0.5 至 5.0）"
              title="点击可输入精确小数（如 4.8）"
              value={
                editingText !== null
                  ? editingText
                  : displayVal !== null
                    ? formatRatingScore(displayVal)
                    : ''
              }
              onFocus={(e) => {
                setEditingText(norm !== null ? formatRatingScore(norm) : '');
                window.requestAnimationFrame(() => e.target.select());
              }}
              onChange={(e) => {
                const v = e.target.value.replace(/[^\d.]/g, '').slice(0, 4);
                setEditingText(v);
              }}
              onBlur={commitTypedScore}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitTypedScore();
                  (e.target as HTMLInputElement).blur();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditingText(null);
                  (e.target as HTMLInputElement).blur();
                }
              }}
            />
          </>
        )}
      </div>

      {mood && (
        <span className="sw-rating-mood-stamp" data-tone={mood.tone}>
          {mood.label}
        </span>
      )}

      {norm !== null && (
        <button
          type="button"
          className="sw-rating-clear-btn"
          aria-label="清空评分"
          title="清空评分"
          onClick={() => {
            setHoverVal(null);
            setEditingText(null);
            commitScore(null);
          }}
        >
          <X className="size-3" strokeWidth={2.1} aria-hidden="true" />
        </button>
      )}
    </div>
  );
};

interface RatingStampBadgeProps {
  rating: number | null | undefined;
  category?: GuideCategory;
  /** 'stamp' includes the playful mood word (e.g. ★ 4.8 必吃); 'compact' shows ★ 4.8 */
  variant?: 'stamp' | 'compact';
}

export const RatingStampBadge: React.FC<RatingStampBadgeProps> = ({
  rating,
  category = 'food',
  variant = 'compact',
}) => {
  const norm = normalizeRating(rating);
  if (norm === null) return null;
  const mood = getRatingMoodMeta(norm, category);

  return (
    <span
      className="sw-rating-badge tabular-nums"
      data-variant={variant}
      data-tone={mood.tone}
      title={`评分 ${formatRatingScore(norm)} / 5 · ${mood.label}`}
      aria-label={`评分 ${formatRatingScore(norm)} 分，${mood.label}`}
    >
      <svg
        width="11"
        height="11"
        viewBox="0 0 24 24"
        fill="currentColor"
        className="sw-rating-badge-star shrink-0"
        aria-hidden="true"
      >
        <path d="M12 2.4c.55 0 1.05.31 1.29.8l2.22 4.49 4.96.72c.54.08.99.46 1.16.98.17.52.03 1.09-.36 1.48l-3.59 3.5.85 4.94c.09.54-.13 1.09-.57 1.41-.44.32-1.03.36-1.51.11L12 18.5l-4.45 2.33c-.48.25-1.07.21-1.51-.11-.44-.32-.66-.87-.57-1.41l.85-4.94-3.59-3.5c-.39-.39-.53-.96-.36-1.48.17-.52.62-.9 1.16-.98l4.96-.72 2.22-4.49c.24-.49.74-.8 1.29-.8Z" />
      </svg>
      <span className="sw-rating-badge-score">{formatRatingScore(norm)}</span>
      {variant === 'stamp' && (
        <span className="sw-rating-badge-mood">{mood.label}</span>
      )}
    </span>
  );
};
