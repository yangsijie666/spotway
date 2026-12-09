"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { AlertCircle, Check, Copy, Minus, Plus, RefreshCw, Scan } from 'lucide-react';
import { Tooltip } from '@/components/motion/tooltip';
import { BeModal } from '@/components/ui/BeModal';
import { MapSourceSwitcher } from '@/components/MapSourceSwitcher';
import {
  attachManagedTileLayer,
  getMapStyle,
  getMapTileSource,
  getNextFallbackSource,
  hasUserSavedMapTileSource,
  loadSavedMapTileSource,
  saveMapTileSource,
  subscribeMapTileSource,
  type AttachedTileLayerHandle,
  type MapTileSourceId,
  type TileHealth,
} from '@/lib/mapTiles';
import type { BackupLocation } from '../domain/types';
import { haversineMeters, prefersReducedMotion } from '../domain/helpers';
import { NavigationDropdown } from './NavigationDropdown';

export interface PreviewPoint {
  id: string;
  kind: 'main' | 'backup';
  badgeLabel: string;
  pinLabel: string;
  name: string;
  address?: string;
  lat: number;
  lng: number;
  provider?: 'google' | 'amap';
  placeId?: string;
  distanceLabel?: string;
}

export interface LocationPreviewState {
  itemTitle: string;
  mode?: 'place' | 'transport';
  mainLocation: {
    name: string;
    address?: string;
    lat: number;
    lng: number;
    provider?: 'google' | 'amap';
    placeId?: string;
  } | null;
  backupLocations: BackupLocation[];
  initialFocusId?: string;
}

interface Props {
  state: LocationPreviewState | null;
  onClose: () => void;
}

function formatDistanceFromMain(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '';
  if (meters < 1000) {
    const rounded = Math.max(10, Math.round(meters / 10) * 10);
    return `${rounded}m`;
  }
  const km = meters / 1000;
  if (km < 100) return `${km.toFixed(1)}km`;
  return `${Math.round(km)}km`;
}

function buildPreviewPinIcon(label: string, isMain: boolean, isHighlighted: boolean) {
  const cls = [
    'sw-lpv-pin',
    isMain ? 'sw-lpv-pin--main' : 'sw-lpv-pin--backup',
  ].join(' ');
  return L.divIcon({
    className: 'sw-map-pin-anchor',
    html: `<div class="${cls}"${isHighlighted ? ' data-active="true"' : ''}>${label}</div>`,
    iconSize: [0, 0],
    iconAnchor: [0, 0],
  });
}

async function copyCoordsText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export const LocationPreviewModal: React.FC<Props> = ({ state, onClose }) => {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileHandleRef = useRef<AttachedTileLayerHandle | null>(null);
  const attributionRef = useRef<L.Control.Attribution | null>(null);
  const markersRef = useRef<Map<string, L.Marker>>(new Map());
  const cardRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const allBoundsRef = useRef<L.LatLngBounds | null>(null);
  const triedSourcesRef = useRef<Set<MapTileSourceId>>(new Set());
  const allowAutoFallbackRef = useRef<boolean>(!hasUserSavedMapTileSource());
  const copyTimerRef = useRef<number | null>(null);

  const [tileSource, setTileSource] = useState<MapTileSourceId>(() =>
    loadSavedMapTileSource(),
  );
  const [tileHealth, setTileHealth] = useState<TileHealth>('loading');
  const [mapReadySeq, setMapReadySeq] = useState(0);
  const [retryTileSeq, setRetryTileSeq] = useState(0);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [copiedCoords, setCopiedCoords] = useState(false);

  useEffect(
    () =>
      subscribeMapTileSource((nextId) => {
        allowAutoFallbackRef.current = false;
        setTileSource(nextId);
      }),
    [],
  );

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleManualTileSourceChange = (nextId: MapTileSourceId) => {
    allowAutoFallbackRef.current = false;
    triedSourcesRef.current = new Set([nextId]);
    setTileSource(nextId);
    saveMapTileSource(nextId);
  };

  const handleCycleFallbackSource = () => {
    allowAutoFallbackRef.current = false;
    const next =
      getNextFallbackSource(tileSource, triedSourcesRef.current) ||
      getNextFallbackSource(tileSource, new Set([tileSource]));
    if (!next) return;
    triedSourcesRef.current.add(next);
    setTileSource(next);
    saveMapTileSource(next);
  };

  const points = useMemo<PreviewPoint[]>(() => {
    if (!state) return [];
    const list: PreviewPoint[] = [];
    const main = state.mainLocation;
    const isTransport = state.mode === 'transport';
    if (main) {
      list.push({
        id: 'main',
        kind: 'main',
        badgeLabel: isTransport ? '出发地' : '主地点',
        pinLabel: isTransport ? '起' : '主',
        name: main.name,
        address: main.address,
        lat: main.lat,
        lng: main.lng,
        provider: main.provider,
        placeId: main.placeId,
      });
    }
    let backupSeq = 0;
    state.backupLocations.forEach((bk) => {
      const isDest = isTransport && bk.id === 'dest';
      if (!isDest) backupSeq += 1;
      const distMeters = main ? haversineMeters(main.lat, main.lng, bk.lat, bk.lng) : NaN;
      list.push({
        id: bk.id,
        kind: 'backup',
        badgeLabel: isDest ? '目的地' : `备用 ${backupSeq}`,
        pinLabel: isDest ? '终' : String(backupSeq),
        name: bk.name,
        address: bk.address,
        lat: bk.lat,
        lng: bk.lng,
        provider: bk.provider,
        placeId: bk.placeId,
        distanceLabel: Number.isFinite(distMeters)
          ? formatDistanceFromMain(distMeters)
          : undefined,
      });
    });
    return list;
  }, [state]);

  const [activeId, setActiveId] = useState<string>('main');
  const [canZoomIn, setCanZoomIn] = useState(true);
  const [canZoomOut, setCanZoomOut] = useState(true);

  useEffect(() => {
    if (!state) return;
    setHoveredId(null);
    setCopiedCoords(false);
    if (state.initialFocusId && points.some((p) => p.id === state.initialFocusId)) {
      setActiveId(state.initialFocusId);
    } else if (points[0]) {
      setActiveId(points[0].id);
    }
  }, [state, points]);

  const activePoint = useMemo(
    () => points.find((p) => p.id === activeId) || points[0] || null,
    [points, activeId],
  );

  const isMulti = points.length > 1;
  const backupCount = useMemo(
    () => points.filter((p) => p.kind === 'backup').length,
    [points],
  );
  const hasMain = useMemo(() => points.some((p) => p.kind === 'main'), [points]);

  const focusPoint = useCallback((pt: PreviewPoint) => {
    if (!mapRef.current) return;
    const targetZoom = Math.max(mapRef.current.getZoom(), 16);
    mapRef.current.setView([pt.lat, pt.lng], targetZoom, {
      animate: !prefersReducedMotion(),
    });
  }, []);

  useEffect(() => {
    if (!state || !points.length) return undefined;

    const initialTarget =
      (state.initialFocusId && points.find((p) => p.id === state.initialFocusId)) || points[0];
    triedSourcesRef.current = new Set([loadSavedMapTileSource()]);
    allowAutoFallbackRef.current = !hasUserSavedMapTileSource();

    const timer = window.setTimeout(() => {
      if (!mapElRef.current) return;
      if (tileHandleRef.current) {
        tileHandleRef.current.cleanup();
        tileHandleRef.current = null;
      }
      if (mapRef.current) {
        mapRef.current.stop();
        mapRef.current.off();
        mapRef.current.remove();
        mapRef.current = null;
        attributionRef.current = null;
      }
      markersRef.current.clear();

      const map = L.map(mapElRef.current, {
        zoomControl: false,
        attributionControl: false,
        minZoom: 3,
        maxZoom: 19,
      }).setView([initialTarget.lat, initialTarget.lng], 16);

      const attr = L.control.attribution({ position: 'bottomleft', prefix: false });
      attr.addTo(map);
      attributionRef.current = attr;

      const syncZoomBounds = () => {
        setCanZoomIn(map.getZoom() < map.getMaxZoom());
        setCanZoomOut(map.getZoom() > map.getMinZoom());
      };
      syncZoomBounds();
      map.on('zoomend', syncZoomBounds);

      const latLngs: L.LatLngExpression[] = [];
      points.forEach((pt) => {
        latLngs.push([pt.lat, pt.lng]);
        const isAct = pt.id === initialTarget.id;
        const marker = L.marker([pt.lat, pt.lng], {
          icon: buildPreviewPinIcon(pt.pinLabel, pt.kind === 'main', isAct),
          alt: `${pt.badgeLabel}：${pt.name}`,
          title: pt.name,
          zIndexOffset: isAct ? 1000 : pt.kind === 'main' ? 500 : 100,
        }).addTo(map);

        marker.on('click', () => {
          setActiveId(pt.id);
          focusPoint(pt);
          const cardEl = cardRefs.current.get(pt.id);
          cardEl?.scrollIntoView({
            block: 'nearest',
            behavior: prefersReducedMotion() ? 'auto' : 'smooth',
          });
        });
        marker.on('mouseover', () => setHoveredId(pt.id));
        marker.on('mouseout', () =>
          setHoveredId((curr) => (curr === pt.id ? null : curr)),
        );
        markersRef.current.set(pt.id, marker);
      });

      if (state.mode === 'transport' && latLngs.length >= 2) {
        L.polyline(latLngs.slice(0, 2), {
          color: '#7C3AED',
          weight: 2.6,
          dashArray: '6 6',
          opacity: 0.85,
        }).addTo(map);
      }

      allBoundsRef.current = latLngs.length > 0 ? L.latLngBounds(latLngs) : null;
      mapRef.current = map;
      map.invalidateSize();
      setMapReadySeq((n) => n + 1);

      if (points.length > 1 && (state.mode === 'transport' || !state.initialFocusId) && allBoundsRef.current) {
        map.fitBounds(allBoundsRef.current, { padding: [56, 56], maxZoom: 16 });
      } else {
        map.setView([initialTarget.lat, initialTarget.lng], 16);
      }
    }, 80);

    return () => {
      window.clearTimeout(timer);
      if (tileHandleRef.current) {
        tileHandleRef.current.cleanup();
        tileHandleRef.current = null;
      }
      if (mapRef.current) {
        mapRef.current.stop();
        mapRef.current.off();
        mapRef.current.remove();
        mapRef.current = null;
        attributionRef.current = null;
      }
      markersRef.current.clear();
      allBoundsRef.current = null;
    };
  }, [state, points, focusPoint]);

  useEffect(() => {
    const map = mapRef.current;
    if (!state || !map) return undefined;

    if (tileHandleRef.current) {
      tileHandleRef.current.cleanup();
      tileHandleRef.current = null;
    }

    const spec = getMapTileSource(tileSource);
    const attr = attributionRef.current;
    if (attr) {
      (attr as unknown as { _attributions: Record<string, number> })._attributions = {};
      attr.addAttribution(spec.attribution);
    }

    const handle = attachManagedTileLayer(map, tileSource, (health) => {
      setTileHealth(health);
      if (health === 'error') {
        triedSourcesRef.current.add(tileSource);
        if (allowAutoFallbackRef.current) {
          allowAutoFallbackRef.current = false;
          const fallback = getNextFallbackSource(tileSource, triedSourcesRef.current);
          if (fallback) {
            triedSourcesRef.current.add(fallback);
            setTileSource(fallback);
          }
        }
      }
    });
    tileHandleRef.current = handle;
    setCanZoomIn(map.getZoom() < map.getMaxZoom());
    setCanZoomOut(map.getZoom() > map.getMinZoom());

    return () => {
      handle.cleanup();
      if (tileHandleRef.current === handle) {
        tileHandleRef.current = null;
      }
    };
  }, [state, tileSource, mapReadySeq, retryTileSeq]);

  useEffect(() => {
    if (!mapRef.current || !points.length) return;
    points.forEach((pt) => {
      const marker = markersRef.current.get(pt.id);
      if (!marker) return;
      const isAct = pt.id === activeId;
      const isHov = pt.id === hoveredId;
      marker.setIcon(buildPreviewPinIcon(pt.pinLabel, pt.kind === 'main', isAct || isHov));
      marker.setZIndexOffset(isHov ? 1200 : isAct ? 1000 : pt.kind === 'main' ? 500 : 100);
    });
  }, [activeId, hoveredId, points]);

  const handleSelectPoint = (pt: PreviewPoint) => {
    setActiveId(pt.id);
    setCopiedCoords(false);
    focusPoint(pt);
  };

  const handleFitAll = () => {
    if (mapRef.current && allBoundsRef.current) {
      mapRef.current.fitBounds(allBoundsRef.current, {
        padding: [56, 56],
        maxZoom: 16,
        animate: !prefersReducedMotion(),
      });
    }
  };

  const handleCopyCoords = async (pt: PreviewPoint) => {
    const ok = await copyCoordsText(`${pt.lat.toFixed(5)}, ${pt.lng.toFixed(5)}`);
    if (!ok) return;
    setCopiedCoords(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedCoords(false);
      copyTimerRef.current = null;
    }, 1600);
  };

  return (
    <BeModal
      open={Boolean(state && activePoint)}
      onClose={onClose}
      width={isMulti ? 980 : 880}
      zIndex={420}
      title={state?.itemTitle ?? ''}
      bodyClassName="p-0 overflow-hidden"
    >
      {state && activePoint && (
        <div className="sw-lpv-shell" data-multi={isMulti ? 'true' : 'false'}>
          {isMulti && (
            <aside className="sw-lpv-rail" aria-label="地点列表">
              <div className="sw-lpv-rail-head">
                <span className="sw-lpv-rail-summary tabular-nums">
                  {state.mode === 'transport'
                    ? '出发地 → 目的地'
                    : hasMain
                      ? `主地点 · ${backupCount} 处备用`
                      : `${backupCount} 处备用地点`}
                </span>
                <button
                  type="button"
                  className="sw-lpv-fit-btn"
                  onClick={handleFitAll}
                  aria-label="在地图中查看全部地点"
                >
                  <Scan className="size-3.5" strokeWidth={1.7} aria-hidden="true" />
                  <span>全览</span>
                </button>
              </div>

              <div
                className="sw-lpv-list"
                role="listbox"
                aria-label="主地点与备用地点"
              >
                {points.map((pt) => {
                  const selected = pt.id === activePoint.id;
                  const highlighted = pt.id === hoveredId;
                  return (
                    <button
                      key={pt.id}
                      ref={(el) => {
                        if (el) cardRefs.current.set(pt.id, el);
                        else cardRefs.current.delete(pt.id);
                      }}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      data-active={selected ? 'true' : undefined}
                      data-hovered={highlighted ? 'true' : undefined}
                      data-kind={pt.kind}
                      className="sw-lpv-card"
                      onClick={() => handleSelectPoint(pt)}
                      onMouseEnter={() => setHoveredId(pt.id)}
                      onMouseLeave={() =>
                        setHoveredId((curr) => (curr === pt.id ? null : curr))
                      }
                    >
                      <span
                        className="sw-lpv-disc tabular-nums"
                        data-kind={pt.kind}
                        data-active={selected ? 'true' : undefined}
                        aria-hidden="true"
                      >
                        {pt.pinLabel}
                      </span>
                      <div className="sw-lpv-card-body">
                        <div className="sw-lpv-card-head">
                          <span className="sw-lpv-card-name">{pt.name}</span>
                          {pt.kind === 'main' ? (
                            <span className="sw-lpv-main-tag">主地点</span>
                          ) : pt.distanceLabel ? (
                            <span className="sw-lpv-dist-label tabular-nums">
                              {pt.distanceLabel}
                            </span>
                          ) : null}
                        </div>
                        <p className="sw-lpv-card-addr">
                          {pt.address || `${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}`}
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="sw-lpv-dock">
                <Tooltip content="点击复制经纬度坐标" openOnTap={false}>
                  <button
                    type="button"
                    className="sw-lpv-coords-btn tabular-nums"
                    onClick={() => handleCopyCoords(activePoint)}
                    aria-label="复制当前选中地点坐标"
                  >
                    {copiedCoords ? (
                      <>
                        <Check className="size-3.5 text-emerald-600" strokeWidth={2.2} aria-hidden="true" />
                        <span className="text-emerald-700">已复制坐标</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-3 opacity-65" strokeWidth={1.7} aria-hidden="true" />
                        <span>
                          {activePoint.lat.toFixed(5)}, {activePoint.lng.toFixed(5)}
                        </span>
                      </>
                    )}
                  </button>
                </Tooltip>

                <NavigationDropdown
                  location={activePoint}
                  variant="button"
                  placement="top-end"
                />
              </div>
            </aside>
          )}

          <div className="sw-lpv-map-pane" data-map-style={getMapStyle(tileSource)}>
            <div
              ref={mapElRef}
              className="sw-lpv-canvas"
              role="region"
              aria-label="地点地图预览"
            />

            {tileHealth === 'error' && (
              <div className="sw-lp-tile-pill sw-lp-tile-pill--warn" role="alert">
                <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{getMapTileSource(tileSource).shortLabel} 瓦片暂不可用</span>
                <button
                  type="button"
                  className="sw-lp-tile-switch-btn"
                  onClick={() => setRetryTileSeq((n) => n + 1)}
                >
                  <RefreshCw className="size-3" aria-hidden="true" />
                  <span>重试</span>
                </button>
                <button
                  type="button"
                  className="sw-lp-tile-switch-btn"
                  onClick={handleCycleFallbackSource}
                >
                  <span>换底图</span>
                </button>
              </div>
            )}

            <div className="sw-lp-layer-ctrl">
              <MapSourceSwitcher
                sourceId={tileSource}
                onChange={handleManualTileSourceChange}
                compact
              />
            </div>

            {!isMulti && (
              <div className="sw-lpv-float-card">
                <span
                  className="sw-lpv-disc tabular-nums"
                  data-kind={activePoint.kind}
                  data-active="true"
                  aria-hidden="true"
                >
                  {activePoint.pinLabel}
                </span>
                <div className="sw-lpv-float-meta">
                  <div className="sw-lpv-float-name">{activePoint.name}</div>
                  {activePoint.address && (
                    <div className="sw-lpv-float-addr">{activePoint.address}</div>
                  )}
                  <button
                    type="button"
                    className="sw-lpv-coords-inline tabular-nums"
                    onClick={() => handleCopyCoords(activePoint)}
                    aria-label="复制经纬度坐标"
                  >
                    {copiedCoords ? (
                      <>
                        <Check className="size-3 text-emerald-600" strokeWidth={2.2} aria-hidden="true" />
                        <span className="text-emerald-700">已复制坐标</span>
                      </>
                    ) : (
                      <>
                        <Copy className="size-2.5 opacity-60" strokeWidth={1.8} aria-hidden="true" />
                        <span>
                          {activePoint.lat.toFixed(5)}, {activePoint.lng.toFixed(5)}
                        </span>
                      </>
                    )}
                  </button>
                </div>
                <div className="shrink-0">
                  <NavigationDropdown
                    location={activePoint}
                    variant="button"
                    placement="top-end"
                  />
                </div>
              </div>
            )}

            <div className="sw-lp-fab-stack">
              <div className="sw-lp-zoom-pill" role="group" aria-label="缩放地图">
                <Tooltip content="放大" openOnTap={false}>
                  <span className="inline-flex">
                    <button
                      type="button"
                      className="sw-lp-zoom-btn"
                      disabled={!canZoomIn}
                      aria-label="放大地图"
                      onClick={() => mapRef.current?.zoomIn()}
                    >
                      <Plus className="size-3.5" aria-hidden="true" />
                    </button>
                  </span>
                </Tooltip>
                <span className="sw-lp-zoom-sep" aria-hidden="true" />
                <Tooltip content="缩小" openOnTap={false}>
                  <span className="inline-flex">
                    <button
                      type="button"
                      className="sw-lp-zoom-btn"
                      disabled={!canZoomOut}
                      aria-label="缩小地图"
                      onClick={() => mapRef.current?.zoomOut()}
                    >
                      <Minus className="size-3.5" aria-hidden="true" />
                    </button>
                  </span>
                </Tooltip>
              </div>
            </div>
          </div>
        </div>
      )}
    </BeModal>
  );
};
