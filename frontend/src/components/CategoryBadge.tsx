"use client";

import React from 'react';
import {
  BedDouble,
  Landmark,
  ShoppingBag,
  TrainFront,
  Utensils,
} from 'lucide-react';
import type { GuideCategory } from '../domain/types';
import { getCategoryMeta } from '../domain/helpers';

export const CategoryGlyph: React.FC<{
  category: GuideCategory | undefined;
  className?: string;
  strokeWidth?: number;
}> = ({ category, className = 'size-3.5', strokeWidth = 1.85 }) => {
  switch (category) {
    case 'stay':
      return <BedDouble className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'food':
      return <Utensils className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'attraction':
      return <Landmark className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'transport':
      return <TrainFront className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
    case 'shopping':
    default:
      return <ShoppingBag className={className} strokeWidth={strokeWidth} aria-hidden="true" />;
  }
};

/**
 * 34x34 tinted squircle icon tile used as the unmistakable visual anchor in Table View rows.
 */
export const CategoryIconTile: React.FC<{
  category: GuideCategory | undefined;
}> = ({ category }) => {
  const meta = getCategoryMeta(category);
  return (
    <span
      className="sw-cat-icon-tile"
      title={meta.label}
      aria-hidden="true"
      style={{
        backgroundColor: meta.tintBg,
        borderColor: meta.tintBorder,
        color: meta.color,
      }}
    >
      <CategoryGlyph category={meta.id} className="size-4" strokeWidth={1.8} />
    </span>
  );
};

/**
 * Distinct tinted category identity badge with matching icon + semantic ink.
 * Used consistently across Gallery card eyebrows, Schedule timeline cards, and Editor topbar.
 */
export const CategoryPill: React.FC<{
  category: GuideCategory | undefined;
  size?: 'sm' | 'md';
}> = ({ category, size = 'sm' }) => {
  const meta = getCategoryMeta(category);
  return (
    <span
      className="sw-cat-identity-pill"
      data-size={size}
      style={{
        backgroundColor: meta.tintBg,
        borderColor: meta.tintBorder,
        color: meta.tintText,
      }}
    >
      <CategoryGlyph
        category={meta.id}
        className={size === 'md' ? 'size-3.5' : 'size-3'}
        strokeWidth={1.95}
      />
      <span>{meta.label}</span>
    </span>
  );
};
