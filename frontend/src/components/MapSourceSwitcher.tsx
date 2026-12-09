"use client";

import React, { useState } from 'react';
import { Check, Layers } from 'lucide-react';
import { Tooltip } from '@/components/motion/tooltip';
import { BePopover, type BePopoverPlacement } from '@/components/ui/BePopover';
import {
  composeMapTileSource,
  getMapProvider,
  getMapStyle,
  type MapProviderId,
  type MapStyleId,
  type MapTileSourceId,
} from '@/lib/mapTiles';

interface Props {
  sourceId: MapTileSourceId;
  onChange: (nextId: MapTileSourceId) => void;
  /** Keep optional compact prop for header icon button sizing (e.g. ScheduleRouteMap header). */
  compact?: boolean;
  align?: 'start' | 'end';
}

const StandardThumbSvg: React.FC = () => (
  <svg viewBox="0 0 88 54" width="88" height="54" fill="none" aria-hidden="true">
    <rect width="88" height="54" fill="#F4F3EE" />
    {/* Soft park block */}
    <path d="M0 0H34L26 22H0V0Z" fill="#DCECD9" />
    <rect x="60" y="32" width="28" height="22" rx="3" fill="#E3EFE0" />
    {/* Gentle river */}
    <path
      d="M54 -2C50 14 58 26 48 56"
      stroke="#B9DCF6"
      strokeWidth="7"
      strokeLinecap="round"
    />
    {/* Crisp road grid */}
    <path d="M-2 22L90 16" stroke="#FFFFFF" strokeWidth="4.5" />
    <path d="M-2 22L90 16" stroke="#E4DFD3" strokeWidth="0.7" />
    <path d="M30 -2L38 56" stroke="#FFFFFF" strokeWidth="4" />
    <path d="M30 -2L38 56" stroke="#E4DFD3" strokeWidth="0.7" />
    <path d="M-2 41L64 35" stroke="#FFFFFF" strokeWidth="2.4" />
    <path d="M68 -2L72 34" stroke="#FFFFFF" strokeWidth="2.4" />
    {/* Subtle city blocks */}
    <rect x="8" y="27" width="16" height="9" rx="1.5" fill="#E7E5DE" />
    <rect x="42" y="24" width="9" height="8" rx="1.5" fill="#E7E5DE" />
    {/* Tiny focal pin dot */}
    <circle cx="35" cy="19.5" r="3" fill="#1A1B1E" />
    <circle cx="35" cy="19.5" r="1.2" fill="#E85D3F" />
  </svg>
);

const SatelliteThumbSvg: React.FC = () => (
  <svg viewBox="0 0 88 54" width="88" height="54" fill="none" aria-hidden="true">
    <rect width="88" height="54" fill="#23322D" />
    {/* Aerial terrain patches */}
    <path d="M0 0H36L28 24H0V0Z" fill="#2C4538" />
    <path d="M36 0H88V28L56 26L36 0Z" fill="#2A3936" />
    <path d="M0 24L44 28L38 54H0V24Z" fill="#313E38" />
    <path d="M56 26H88V54H48L56 26Z" fill="#283E33" />
    {/* Aerial water ribbon */}
    <path
      d="M54 -2C50 14 58 26 48 56"
      stroke="#193346"
      strokeWidth="7.5"
      strokeLinecap="round"
    />
    {/* Crisp subtle hybrid road lines */}
    <path d="M-2 22L90 16" stroke="rgb(255 255 255 / 0.42)" strokeWidth="1.8" />
    <path d="M30 -2L38 56" stroke="rgb(255 255 255 / 0.36)" strokeWidth="1.5" />
    <path d="M-2 41L64 35" stroke="rgb(255 255 255 / 0.24)" strokeWidth="1" />
    <circle cx="35" cy="19.5" r="3" fill="#FFFFFF" />
    <circle cx="35" cy="19.5" r="1.3" fill="#E85D3F" />
  </svg>
);

const GoogleMapsEmblem: React.FC = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
    <path
      d="M12 2.2C8.02 2.2 4.8 5.42 4.8 9.4c0 2.02.83 3.85 2.17 5.16l5.03-5.16V2.2Z"
      fill="#EA4335"
    />
    <path
      d="M12 2.2v7.2l5.03 5.16A7.18 7.18 0 0 0 19.2 9.4c0-3.98-3.22-7.2-7.2-7.2Z"
      fill="#4285F4"
    />
    <path
      d="M6.97 14.56c1.56 1.62 3.36 3.55 4.42 6.53a.65.65 0 0 0 1.22 0c1.06-2.98 2.86-4.91 4.42-6.53L12 9.4l-5.03 5.16Z"
      fill="#34A853"
    />
    <path
      d="M4.8 9.4c0 2.02.83 3.85 2.17 5.16L12 9.4H4.8Z"
      fill="#FBBC04"
    />
    <circle cx="12" cy="9.4" r="2.75" fill="#FFFFFF" />
  </svg>
);

const AmapEmblem: React.FC = () => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" aria-hidden="true">
    <rect x="2" y="2" width="20" height="20" rx="6" fill="#1677FF" />
    <path
      d="M12 5.4L17.4 17.6L12 14.9L6.6 17.6L12 5.4Z"
      fill="#FFFFFF"
    />
    <path
      d="M12 5.4L17.4 17.6L12 14.9V5.4Z"
      fill="#CFE4FF"
    />
  </svg>
);

/**
 * Icon-only map layer trigger + visual thumbnail / brand-emblem popover.
 * Keeps provider switching (Google / Amap) gracefully tucked away at rest
 * while staying 1 click away for users switching domestic & overseas trips.
 */
export const MapSourceSwitcher: React.FC<Props> = ({
  sourceId,
  onChange,
  compact = false,
  align = 'end',
}) => {
  const [open, setOpen] = useState(false);
  const activeProvider = getMapProvider(sourceId);
  const activeStyle = getMapStyle(sourceId);
  const placement: BePopoverPlacement = align === 'start' ? 'bottom-start' : 'bottom-end';

  const selectStyle = (nextStyle: MapStyleId) => {
    onChange(composeMapTileSource(activeProvider, nextStyle));
  };

  const selectProvider = (nextProvider: MapProviderId) => {
    onChange(composeMapTileSource(nextProvider, activeStyle));
  };

  return (
    <div className="sw-map-source-wrap" onClick={(e) => e.stopPropagation()}>
      <BePopover
        isOpen={open}
        onClose={() => setOpen(false)}
        placement={placement}
        sideOffset={8}
        zIndex={660}
        label="地图图层与数据源"
        panelClassName="sw-map-layer-popover"
        trigger={(tp) => (
          <Tooltip content="地图图层" side="left" openOnTap={false}>
            <button
              ref={tp.ref as React.RefCallback<HTMLButtonElement>}
              type="button"
              className="sw-map-layer-icon-btn"
              data-compact={compact ? 'true' : undefined}
              data-open={open ? 'true' : undefined}
              aria-label="地图图层与数据源"
              aria-expanded={tp['aria-expanded']}
              onClick={() => setOpen((prev) => !prev)}
            >
              <Layers className="size-4" strokeWidth={1.75} aria-hidden="true" />
            </button>
          </Tooltip>
        )}
        content={() => (
          <div className="sw-map-layer-panel" onClick={(e) => e.stopPropagation()}>
            {/* Visual 2-up Style Thumbnails (Standard vs Satellite) */}
            <div className="sw-map-style-grid" role="radiogroup" aria-label="地图样式">
              {(
                [
                  { id: 'standard' as const, label: '标准', fullLabel: '标准地图', thumb: <StandardThumbSvg /> },
                  { id: 'satellite' as const, label: '卫星', fullLabel: '卫星地图', thumb: <SatelliteThumbSvg /> },
                ] as const
              ).map((opt) => {
                const isSelected = activeStyle === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={opt.fullLabel}
                    className="sw-map-thumb-btn"
                    data-selected={isSelected ? 'true' : undefined}
                    onClick={() => selectStyle(opt.id)}
                  >
                    <span className="sw-map-thumb-canvas">
                      {opt.thumb}
                      {isSelected && (
                        <span className="sw-map-tile-check" aria-hidden="true">
                          <Check className="size-2.5" strokeWidth={3} />
                        </span>
                      )}
                    </span>
                    <span className="sw-map-thumb-label">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="sw-map-layer-sep" aria-hidden="true" />

            {/* Pure Brand Icon Provider Toggle (Google vs Amap) */}
            <div className="sw-map-provider-grid" role="radiogroup" aria-label="地图数据">
              {(
                [
                  { id: 'google' as const, label: 'Google', fullLabel: 'Google 地图', icon: <GoogleMapsEmblem /> },
                  { id: 'amap' as const, label: '高德', fullLabel: '高德地图', icon: <AmapEmblem /> },
                ] as const
              ).map((opt) => {
                const isSelected = activeProvider === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    aria-label={opt.fullLabel}
                    className="sw-map-provider-btn"
                    data-selected={isSelected ? 'true' : undefined}
                    onClick={() => selectProvider(opt.id)}
                  >
                    {opt.icon}
                    <span className="sw-map-provider-label">{opt.label}</span>
                    {isSelected && (
                      <span className="sw-map-provider-dot" aria-hidden="true" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      />
    </div>
  );
};
