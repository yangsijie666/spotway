"use client";

import React from 'react';
import { Tooltip } from '@/components/motion/tooltip';
import type { GuideCategory, TimeSlot } from '../domain/types';
import { getNormalizedOpenSlots, isOpenHours24h, timeToMin } from '../domain/helpers';

interface Props {
  openStart?: string;
  openEnd?: string;
  openSlots?: TimeSlot[];
  category?: GuideCategory;
  /** Number of slots rendered inline before collapsing extra slots into a +N pill with tooltip */
  maxInline?: number;
  className?: string;
}

function renderSlotText(slot: TimeSlot) {
  const osM = timeToMin(slot.start);
  const oeM = timeToMin(slot.end);
  const isOvernight = osM !== null && oeM !== null && oeM < osM;
  return (
    <span className="sw-oh-slot-token sw-mono-inline">
      <span>
        {slot.start || '--:--'}–{slot.end || '--:--'}
      </span>
      {isOvernight && <span className="sw-tz-day-offset tabular-nums">+1</span>}
    </span>
  );
}

/**
 * Compact, overflow-proof open/business hours readout.
 * - Single slot or 24h renders cleanly inline.
 * - Multi-slot shows the first `maxInline` slot(s) plus a crisp `+N` badge whose tooltip lists every segment.
 */
export const OpenHoursCompactDisplay: React.FC<Props> = ({
  openStart,
  openEnd,
  openSlots,
  category,
  maxInline = 1,
  className = '',
}) => {
  const slots = getNormalizedOpenSlots({ openStart, openEnd, openSlots });
  if (slots.length === 0) return null;

  if (isOpenHours24h({ openSlots: slots })) {
    const label =
      category === 'stay'
        ? '24h 接待'
        : category === 'attraction'
          ? '全天开放'
          : '24h 营业';
    return <span className={`sw-mono-inline ${className}`.trim()}>{label}</span>;
  }

  const visibleSlots = slots.slice(0, Math.max(1, maxInline));
  const hiddenCount = Math.max(0, slots.length - visibleSlots.length);
  const heading = category === 'attraction' ? '开放时段' : '营业时段';

  const tooltipBody = (
    <div className="sw-oh-tooltip-list tabular-nums">
      <div className="sw-oh-tooltip-head">
        <span>{heading}</span>
        <span className="sw-oh-tooltip-count">{slots.length} 段</span>
      </div>
      {slots.map((slot, idx) => (
        <div key={idx} className="sw-oh-tooltip-row">
          <span className="sw-oh-tooltip-idx">{idx + 1}</span>
          {renderSlotText(slot)}
        </div>
      ))}
    </div>
  );

  const inlineNode = (
    <span
      className={`sw-oh-compact-root ${maxInline > 1 ? 'sw-oh-compact-root--wrap' : ''} ${className}`.trim()}
    >
      {visibleSlots.map((slot, idx) => (
        <React.Fragment key={idx}>
          {idx > 0 && (
            <span className="sw-oh-slot-sep" aria-hidden="true">
              /
            </span>
          )}
          {renderSlotText(slot)}
        </React.Fragment>
      ))}
      {hiddenCount > 0 && (
        <span className="sw-oh-more-pill tabular-nums" aria-label={`另有 ${hiddenCount} 个时段`}>
          +{hiddenCount}
        </span>
      )}
    </span>
  );

  if (hiddenCount > 0) {
    return (
      <Tooltip
        content={tooltipBody}
        side="top"
        sideOffset={6}
        openOnTap={false}
        className="rounded-xl px-3 py-2"
      >
        {inlineNode}
      </Tooltip>
    );
  }

  return inlineNode;
};
