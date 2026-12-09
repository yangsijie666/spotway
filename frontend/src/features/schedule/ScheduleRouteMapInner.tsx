"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  ArrowLeftRight,
  BedDouble,
  BookOpen,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  Minus,
  Plane,
  Plus,
  RefreshCw,
  Scan,
  Search,
  TrainFront,
  X,
} from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { MapSourceSwitcher } from '@/components/MapSourceSwitcher';
import { CategoryPill } from '@/components/CategoryBadge';
import { CartographicEmptyPlate } from '@/components/FieldGuideDiagrams';
import { StopPhotoStrip } from '@/components/StopPhotoStrip';
import type { ViewerMode } from '../guide/PhotoLightboxModal';
import { CurrencyAmount, PerCapitaBadge } from '@/components/CurrencyDisplay';
import { FieldSignalBeacon, type FieldSignalItem } from '@/components/FieldSignalBeacon';
import { NavigationDropdown } from '@/components/NavigationDropdown';
import { OpenHoursCompactDisplay } from '@/components/OpenHoursCompactDisplay';
import { RatingStampBadge } from '@/components/RatingControl';
import {
  attachManagedTileLayer,
  composeMapTileSource,
  getMapProvider,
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
import { computeCrossTzElapsed, getTransportTimezoneSummary } from '@/lib/timezone';
import type {
  Budget,
  DayScheduleEntry,
  GuideCategory,
  GuideItem,
  PickedCoords,
  StayDayRole,
  StayOccurrence,
  TransportDayRole,
  TransportOccurrence,
} from '../../domain/types';
import {
  GUIDE_CATEGORIES,
  checkClosedOnScheduledDay,
  checkOutsideBusinessHours,
  checkStayTimeAdvisory,
  computeClosingTightnessMinutes,
  formatClosedDaysShort,
  formatLocationOpenSummary,
  formatStayReceptionLabel,
  getCategoryMeta,
  getItemDisplayMediaEntries,
  getStayRoleLabel,
  hasAnyOpenHours,
  isFlightLikeTransport,
  prefersReducedMotion,
  resolveDayStayAnchors,
  supportsBackupLocations,
  supportsPerCapita,
  supportsRating,
  timeToMin,
} from '../../domain/helpers';
import { extractStopDigest } from './StopCardReader';

export interface ScheduleRouteMapProps {
  dayLabel: string;
  dayIndex: number;
  startDate: string;
  orderedEntries: DayScheduleEntry[];
  mediaMap?: Record<string, string>;
  highlightedItemId: string | null;
  focusSeq?: number;
  visibleTrigger?: string;
  onSelectStop: (itemId: string | null) => void;
  onInspectStop: (itemId: string) => void;
  onOpenLightbox?: (item: GuideItem, startIdx?: number, mode?: ViewerMode) => void;
  onSwapBackupToMain?: (item: GuideItem, backupId: string) => void;
  onOpenEnqueuePopup: () => void;
}

export interface PlottedStop {
  item: GuideItem;
  stayRole: StayDayRole | null;
  stayMeta: StayOccurrence | null;
  transportRole: TransportDayRole | null;
  transportMeta: TransportOccurrence | null;
  effectiveStartTime: string;
  countsBudgetOnDay: boolean;
  dayBudget: Budget | null;
  dayBudgetOrigin?: 'exact' | 'split' | 'nightly' | null;
  /** 1-based route sequence for timed destination stops; null for untimed, transport, or stay */
  seq: number | null;
  isUntimed: boolean;
  isTransport: boolean;
  isStay: boolean;
  isStaying: boolean;
  isFlight: boolean;
  catColor: string;
  rawLat: number;
  rawLng: number;
  primaryLocName: string;
  /** Non-null only when this day should plot a same-day transport origin→destination leg */
  plotDestLocation: PickedCoords | null;
}

export function buildPlottedStops(
  orderedEntries: DayScheduleEntry[],
  startDate: string,
): PlottedStop[] {
  const result: PlottedStop[] = [];
  let placeSeq = 0;
  for (const entry of orderedEntries) {
    const item = entry.item;
    const isStay = item.category === 'stay';
    const isStaying = entry.stayRole === 'staying';
    const isTransport = item.category === 'transport';
    // Mid-journey full-day transit legs have no ground stop on this day
    if (isTransport && entry.transportRole === 'transit') {
      continue;
    }
    const isUntimed = isStaying || timeToMin(entry.effectiveStartTime) === null;
    if (!isUntimed && !isTransport && !isStay) placeSeq += 1;

    const mainCoords = item.mainLocation?.mode === 'coords' ? item.mainLocation : null;
    const destCoords =
      isTransport && item.destinationLocation?.mode === 'coords'
        ? item.destinationLocation
        : null;

    let primaryLoc: PickedCoords | null = mainCoords;
    let plotDestLocation: PickedCoords | null = null;
    if (isTransport) {
      if (entry.transportRole === 'arrive') {
        primaryLoc = destCoords ?? mainCoords;
        plotDestLocation = null;
      } else if (entry.transportRole === 'depart') {
        primaryLoc = mainCoords;
        plotDestLocation = null;
      } else {
        primaryLoc = mainCoords;
        plotDestLocation = destCoords;
      }
    }

    if (primaryLoc) {
      const tz = isTransport
        ? getTransportTimezoneSummary(item.mainLocation, item.destinationLocation, startDate)
        : null;
      result.push({
        item,
        stayRole: entry.stayRole,
        stayMeta: entry.stayMeta,
        transportRole: entry.transportRole ?? null,
        transportMeta: entry.transportMeta ?? null,
        effectiveStartTime: entry.effectiveStartTime,
        countsBudgetOnDay: entry.countsBudgetOnDay,
        dayBudget: entry.dayBudget,
        dayBudgetOrigin: entry.dayBudgetOrigin,
        seq: !isUntimed && !isTransport && !isStay ? placeSeq : null,
        isUntimed,
        isTransport,
        isStay,
        isStaying,
        isFlight: isTransport && isFlightLikeTransport(item, Boolean(tz?.isCrossTimezone)),
        catColor: getCategoryMeta(item.category).color,
        rawLat: primaryLoc.lat,
        rawLng: primaryLoc.lng,
        primaryLocName: primaryLoc.name,
        plotDestLocation,
      });
    }
  }
  return result;
}

function buildPinIcon(opts: {
  seq: number | null;
  isUntimed: boolean;
  isTransport?: boolean;
  isStaying?: boolean;
  isFlight?: boolean;
  catColor: string;
  isActive: boolean;
  isDimmed?: boolean;
  hasAlert?: boolean;
  variant?: 'default' | 'dest';
}) {
  const {
    seq,
    isUntimed,
    isTransport = false,
    isStaying = false,
    isFlight = false,
    catColor,
    isActive,
    isDimmed = false,
    hasAlert = false,
    variant = 'default',
  } = opts;

  const dimAttr = isDimmed ? ' data-dimmed="true"' : '';
  const actAttr = isActive ? ' data-active="true"' : '';
  const alertAttr = hasAlert ? ' data-alert="true"' : '';

  if (variant === 'dest') {
    return L.divIcon({
      className: '',
      html: `<div class="sw-map-pin" data-variant="dest"${actAttr}${dimAttr}>终</div>`,
      iconSize: [28, 26],
      iconAnchor: [14, 13],
    });
  }
  if (isTransport) {
    const glyph = isFlight
      ? `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z"/></svg>`
      : `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 3.1V7a4 4 0 0 0 8 0V3.1"/><path d="m9 15-1-1"/><path d="m15 15 1-1"/><path d="M9 19c-2.8 0-5-2.2-5-5v-4a8 8 0 0 1 16 0v4c0 2.8-2.2 5-5 5Z"/><path d="m8 19-2 3"/><path d="m16 19 2 3"/></svg>`;
    return L.divIcon({
      className: '',
      html: `<div class="sw-map-pin" data-transport="true"${actAttr}${dimAttr}${alertAttr}>${glyph}</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
  }
  if (isStaying) {
    const bedGlyph = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 20v-8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8"/><path d="M4 10V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v4"/><path d="M12 4v6"/><path d="M2 18h20"/></svg>`;
    return L.divIcon({
      className: '',
      html: `<div class="sw-map-pin" data-stay="true"${actAttr}${dimAttr}${alertAttr}>${bedGlyph}</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14],
    });
  }
  if (isUntimed) {
    return L.divIcon({
      className: '',
      html: `<div class="sw-map-pin" data-untimed="true"${actAttr}${dimAttr}${alertAttr} style="--cat-dot:${catColor}"><span class="sw-map-pin-untimed-core" aria-hidden="true"></span></div>`,
      iconSize: [26, 26],
      iconAnchor: [13, 13],
    });
  }
  return L.divIcon({
    className: '',
    html: `<div class="sw-map-pin"${actAttr}${dimAttr}${alertAttr} style="--cat-dot:${catColor}"><span>${seq}</span><span class="sw-map-pin-cat-dot" aria-hidden="true"></span></div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

function buildClusterIcon(count: number, hasAlert: boolean) {
  return L.divIcon({
    className: '',
    html: `<div class="sw-map-cluster-pin"${hasAlert ? ' data-alert="true"' : ''}>+${count}</div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  });
}

function buildBackupPinIcon(idx: number) {
  return L.divIcon({
    className: '',
    html: `<div class="sw-map-backup-pin">备${idx + 1}</div>`,
    iconSize: [26, 22],
    iconAnchor: [13, 11],
  });
}

function scrollTimelineStopNearest(itemId: string) {
  if (typeof window === 'undefined' || window.innerWidth <= 900) return;
  const el = document.getElementById(`schedule-stop-${itemId}`);
  el?.scrollIntoView({
    behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    block: 'nearest',
  });
}

export const ScheduleRouteMapInner: React.FC<ScheduleRouteMapProps> = ({
  dayLabel,
  dayIndex,
  startDate,
  orderedEntries,
  mediaMap = {},
  highlightedItemId,
  focusSeq = 0,
  visibleTrigger,
  onSelectStop,
  onInspectStop,
  onOpenLightbox,
  onSwapBackupToMain,
  onOpenEnqueuePopup: _onOpenEnqueuePopup,
}) => {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileHandleRef = useRef<AttachedTileLayerHandle | null>(null);
  const attributionRef = useRef<L.Control.Attribution | null>(null);
  const markersRef = useRef<
    Map<
      string,
      {
        marker: L.Marker;
        destMarker?: L.Marker;
        stop: PlottedStop;
      }
    >
  >(new Map());
  const spiderfyLayersRef = useRef<L.Layer[]>([]);
  const backupLayersRef = useRef<L.Layer[]>([]);
  const boundsRef = useRef<L.LatLngBounds | null>(null);
  const prevCoordSigRef = useRef<string>('');
  const pendingFitRef = useRef<boolean>(false);
  const highlightedRef = useRef<string | null>(highlightedItemId);
  highlightedRef.current = highlightedItemId;
  const onSelectStopRef = useRef(onSelectStop);
  onSelectStopRef.current = onSelectStop;

  const plotted = useMemo(
    () => buildPlottedStops(orderedEntries, startDate),
    [orderedEntries, startDate],
  );
  const stayLegs = useMemo(() => {
    const staying = orderedEntries.filter((e) => e.stayRole === 'staying');
    const active = orderedEntries.filter((e) => e.stayRole !== 'staying');
    const timed = active.filter((e) => timeToMin(e.effectiveStartTime) !== null);
    const untimed = active.filter((e) => timeToMin(e.effectiveStartTime) === null);
    const flow = resolveDayStayAnchors(timed, untimed, staying);

    const legs: Array<[[number, number], [number, number]]> = [];
    const startCoords = (e: DayScheduleEntry | undefined) => {
      if (!e) return null;
      if (e.transportRole === 'arrive' && e.item.destinationLocation?.mode === 'coords') {
        return [e.item.destinationLocation.lat, e.item.destinationLocation.lng] as [number, number];
      }
      return e.item.mainLocation?.mode === 'coords'
        ? ([e.item.mainLocation.lat, e.item.mainLocation.lng] as [number, number])
        : null;
    };
    const endCoords = (e: DayScheduleEntry | undefined) => {
      if (!e) return null;
      if (e.transportRole === 'depart') {
        return e.item.mainLocation?.mode === 'coords'
          ? ([e.item.mainLocation.lat, e.item.mainLocation.lng] as [number, number])
          : null;
      }
      if (e.item.category === 'transport' && e.item.destinationLocation?.mode === 'coords') {
        return [e.item.destinationLocation.lat, e.item.destinationLocation.lng] as [number, number];
      }
      return e.item.mainLocation?.mode === 'coords'
        ? ([e.item.mainLocation.lat, e.item.mainLocation.lng] as [number, number])
        : null;
    };

    const firstDaytime = flow.timedStops[0] ?? flow.untimedStops[0];
    const lastDaytime =
      flow.timedStops[flow.timedStops.length - 1] ??
      flow.untimedStops[flow.untimedStops.length - 1];

    // Morning departure legs (continuing stay or untimed top checkout -> first daytime stop)
    const morningOrigins =
      flow.departAnchors.length > 0 ? flow.departAnchors : flow.topCheckouts;
    const firstDest = firstDaytime ? startCoords(firstDaytime) : null;
    if (firstDest) {
      for (const origin of morningOrigins) {
        const from = endCoords(origin);
        if (from && (from[0] !== firstDest[0] || from[1] !== firstDest[1])) {
          legs.push([from, firstDest]);
        }
      }
    }

    // Evening return legs (last daytime stop -> returning stay or untimed tail check-in)
    const eveningDests =
      flow.returnAnchors.length > 0 ? flow.returnAnchors : flow.tailCheckins;
    const lastOrigin = lastDaytime ? endCoords(lastDaytime) : null;
    if (lastOrigin) {
      for (const dest of eveningDests) {
        const to = startCoords(dest);
        if (to && (lastOrigin[0] !== to[0] || lastOrigin[1] !== to[1])) {
          legs.push([lastOrigin, to]);
        }
      }
    }
    return legs;
  }, [orderedEntries]);
  const stayLegsRef = useRef(stayLegs);
  stayLegsRef.current = stayLegs;
  const hasPlotted = plotted.length > 0;
  const firstCoord = plotted[0] ? { lat: plotted[0].rawLat, lng: plotted[0].rawLng } : null;

  const [dirOpen, setDirOpen] = useState(false);
  const [catFilter, setCatFilter] = useState<GuideCategory | 'all'>('all');
  const [dirQuery, setDirQuery] = useState('');
  const [peekBackupsOpen, setPeekBackupsOpen] = useState(false);
  const [focusedBackupId, setFocusedBackupId] = useState<string | null>(null);
  const catFilterRef = useRef<GuideCategory | 'all'>('all');
  catFilterRef.current = catFilter;

  useEffect(() => {
    setPeekBackupsOpen(false);
    setFocusedBackupId(null);
  }, [highlightedItemId]);

  const triedSourcesRef = useRef<Set<MapTileSourceId>>(
    new Set([loadSavedMapTileSource(firstCoord?.lat, firstCoord?.lng)]),
  );
  const allowAutoFallbackRef = useRef<boolean>(!hasUserSavedMapTileSource());

  const [tileSource, setTileSource] = useState<MapTileSourceId>(() =>
    loadSavedMapTileSource(firstCoord?.lat, firstCoord?.lng),
  );
  const [tileHealth, setTileHealth] = useState<TileHealth>('ready');
  const [tileRetrySeq, setTileRetrySeq] = useState(0);
  const [mapReadySeq, setMapReadySeq] = useState(0);
  const [zoomState, setZoomState] = useState<{ zoom: number; min: number; max: number }>({
    zoom: 14,
    min: 2,
    max: 19,
  });

  // Reset transient map directory filter when switching days
  useEffect(() => {
    setDirOpen(false);
    setCatFilter('all');
    setDirQuery('');
  }, [dayLabel, dayIndex]);

  useEffect(
    () =>
      subscribeMapTileSource((nextId) => {
        allowAutoFallbackRef.current = false;
        setTileSource(nextId);
      }),
    [],
  );

  const handleManualTileSourceChange = (nextId: MapTileSourceId) => {
    allowAutoFallbackRef.current = false;
    triedSourcesRef.current = new Set([nextId]);
    setTileSource(nextId);
    saveMapTileSource(nextId);
  };

  const placePlottedCount = useMemo(
    () => plotted.filter((p) => !p.isTransport).length,
    [plotted],
  );
  const transportPlottedCount = useMemo(
    () => plotted.filter((p) => p.isTransport).length,
    [plotted],
  );

  const presentCategories = useMemo(() => {
    const counts = new Map<GuideCategory, number>();
    for (const p of plotted) {
      counts.set(p.item.category, (counts.get(p.item.category) ?? 0) + 1);
    }
    return GUIDE_CATEGORIES.filter((c) => (counts.get(c.id) ?? 0) > 0).map((c) => ({
      ...c,
      count: counts.get(c.id) ?? 0,
    }));
  }, [plotted]);

  const filteredDirectoryStops = useMemo(() => {
    const q = dirQuery.trim().toLowerCase();
    return plotted.filter((p) => {
      if (catFilter !== 'all' && p.item.category !== catFilter) return false;
      if (!q) return true;
      const destName = p.plotDestLocation?.name ?? '';
      return (
        p.item.name.toLowerCase().includes(q) ||
        p.primaryLocName.toLowerCase().includes(q) ||
        destName.toLowerCase().includes(q)
      );
    });
  }, [plotted, catFilter, dirQuery]);

  const stopAlertMap = useMemo(() => {
    const map = new Map<
      string,
      {
        shortTag: string;
        tooltipTag: string;
        beacons: FieldSignalItem[];
      }
    >();
    for (const p of plotted) {
      const beacons: FieldSignalItem[] = [];
      let shortTag = '';
      let tooltipTag = '';

      const closedShort = checkClosedOnScheduledDay(p.item, startDate, dayIndex);
      if (closedShort) {
        const closedDetail =
          checkClosedOnScheduledDay(p.item, startDate, dayIndex, {
            detail: true,
            dayLabel: `Day ${dayIndex + 1}`,
          }) || closedShort;
        beacons.push({ icon: 'closed', message: closedDetail });
        shortTag = '休';
        tooltipTag = closedShort;
      }

      if (p.isStay && p.stayRole && p.stayRole !== 'staying') {
        const stayAdv = checkStayTimeAdvisory(p.item, p.effectiveStartTime, p.stayRole);
        if (stayAdv) {
          beacons.push({
            icon: stayAdv.severity === 'info' ? 'info' : 'clock',
            message: stayAdv.detail,
          });
          if (!shortTag) shortTag = stayAdv.label;
          if (!tooltipTag) tooltipTag = stayAdv.label;
        }
      } else if (!p.isStay) {
        const bizShort = checkOutsideBusinessHours(p.item);
        if (bizShort) {
          const bizDetail = checkOutsideBusinessHours(p.item, { detail: true }) || bizShort;
          beacons.push({ icon: 'clock', message: bizDetail });
          if (!shortTag) shortTag = bizShort;
          if (!tooltipTag) tooltipTag = bizShort;
        }
      }

      if (beacons.length > 0) {
        map.set(p.item.id, { shortTag, tooltipTag, beacons });
      }
    }
    return map;
  }, [plotted, startDate, dayIndex]);
  const stopAlertMapRef = useRef(stopAlertMap);
  stopAlertMapRef.current = stopAlertMap;

  const coordSignature = useMemo(() => {
    const stopsSig = plotted
      .map((p) => {
        const dest = p.plotDestLocation
          ? `->${p.plotDestLocation.lat.toFixed(5)},${p.plotDestLocation.lng.toFixed(5)}:${p.plotDestLocation.name}`
          : '';
        const roleTag = p.transportRole ? `:${p.transportRole}` : '';
        const alertEntry = stopAlertMap.get(p.item.id);
        const alertFlag = alertEntry ? `:A:${alertEntry.tooltipTag}` : '';
        return `${p.seq ?? 'u'}:${p.item.category}${roleTag}:${p.item.id}:${p.rawLat.toFixed(5)},${p.rawLng.toFixed(5)}${dest}${alertFlag}`;
      })
      .join('|');
    const legsSig = stayLegs
      .map(([a, b]) => `${a[0].toFixed(4)},${a[1].toFixed(4)}>${b[0].toFixed(4)},${b[1].toFixed(4)}`)
      .join(';');
    return `${stopsSig}##${legsSig}`;
  }, [plotted, stopAlertMap, stayLegs]);

  const plottedRef = useRef(plotted);
  plottedRef.current = plotted;

  /** Zoom-aware clustering (5+ tight stops at low zoom -> cluster badge) & radial spiderfy (2-4 tight stops) */
  const applyDynamicSpiderfy = useCallback((map: L.Map) => {
    spiderfyLayersRef.current.forEach((layer) => {
      if (map.hasLayer(layer)) map.removeLayer(layer);
    });
    spiderfyLayersRef.current = [];

    const stops = plottedRef.current;
    if (stops.length === 0) return;

    const currentZoom = map.getZoom();
    const points = stops.map((s) => map.latLngToLayerPoint([s.rawLat, s.rawLng]));
    const visited = new Set<number>();
    const PX_THRESH = 28;

    for (let i = 0; i < stops.length; i++) {
      if (visited.has(i)) continue;
      const cluster = [i];
      for (let j = i + 1; j < stops.length; j++) {
        if (visited.has(j)) continue;
        const dist = Math.hypot(points[i].x - points[j].x, points[i].y - points[j].y);
        if (dist < PX_THRESH) {
          cluster.push(j);
        }
      }

      if (cluster.length === 1) {
        visited.add(i);
        const entry = markersRef.current.get(stops[i].item.id);
        if (entry) {
          entry.marker.setLatLng([stops[i].rawLat, stops[i].rawLng]);
          entry.marker.setOpacity(1);
        }
      } else if (cluster.length >= 5 && currentZoom < 16) {
        // Dense multi-stop cluster at overview zoom -> clean interactive +N cluster marker
        const cx = cluster.reduce((sum, idx) => sum + points[idx].x, 0) / cluster.length;
        const cy = cluster.reduce((sum, idx) => sum + points[idx].y, 0) / cluster.length;
        const centerLatLng = map.layerPointToLatLng(L.point(cx, cy));
        const clusterLatLngs: L.LatLngExpression[] = [];
        let hasAlert = false;
        const names: string[] = [];

        cluster.forEach((idx) => {
          visited.add(idx);
          const stop = stops[idx];
          if (stopAlertMapRef.current.has(stop.item.id)) hasAlert = true;
          names.push(stop.item.name);
          clusterLatLngs.push([stop.rawLat, stop.rawLng]);
          const entry = markersRef.current.get(stop.item.id);
          if (entry) {
            entry.marker.setLatLng([stop.rawLat, stop.rawLng]);
            entry.marker.setOpacity(0);
          }
        });

        const clusterMarker = L.marker(centerLatLng, {
          icon: buildClusterIcon(cluster.length, hasAlert),
          zIndexOffset: 700,
        }).addTo(map);
        clusterMarker.bindTooltip(
          `${cluster.length} 处地点聚集 · 点击放大展开`,
          { direction: 'top', offset: [0, -16], className: 'sw-map-pin-tooltip' },
        );
        clusterMarker.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          const b = L.latLngBounds(clusterLatLngs);
          if (b.getNorthEast().equals(b.getSouthWest())) {
            map.setView(centerLatLng, Math.min(18, Math.max(currentZoom + 2, 16)), {
              animate: !prefersReducedMotion(),
            });
          } else {
            map.fitBounds(b, {
              padding: [56, 56],
              maxZoom: 17,
              animate: !prefersReducedMotion(),
            });
          }
        });
        spiderfyLayersRef.current.push(clusterMarker);
      } else {
        const cx = cluster.reduce((sum, idx) => sum + points[idx].x, 0) / cluster.length;
        const cy = cluster.reduce((sum, idx) => sum + points[idx].y, 0) / cluster.length;
        const radius = Math.min(34, 20 + cluster.length * 3);

        cluster.forEach((idx, pos) => {
          visited.add(idx);
          const angle = (Math.PI * 2 * pos) / cluster.length - Math.PI / 2;
          const targetPt = L.point(
            cx + Math.cos(angle) * radius,
            cy + Math.sin(angle) * radius,
          );
          const targetLatLng = map.layerPointToLatLng(targetPt);
          const stop = stops[idx];
          const entry = markersRef.current.get(stop.item.id);
          if (entry) {
            entry.marker.setOpacity(1);
            entry.marker.setLatLng(targetLatLng);
          }
          const leg = L.polyline(
            [
              [stop.rawLat, stop.rawLng],
              [targetLatLng.lat, targetLatLng.lng],
            ],
            {
              color: '#171717',
              weight: 1.25,
              opacity: 0.45,
              interactive: false,
            },
          ).addTo(map);
          spiderfyLayersRef.current.push(leg);
        });
      }
    }
  }, []);

  /** Center marker slightly above vertical midpoint so Bottom Stop Peek Card never covers the active pin */
  const focusLatLngAbovePeek = useCallback(
    (map: L.Map, latLng: L.LatLngExpression, targetZoom?: number, animate = true) => {
      const zoom = targetZoom ?? map.getZoom();
      const projected = map.project(latLng, zoom);
      const offsetY = 58;
      const shiftedCenter = map.unproject(L.point(projected.x, projected.y + offsetY), zoom);
      map.setView(shiftedCenter, zoom, {
        animate: animate && !prefersReducedMotion(),
      });
    },
    [],
  );

  const handleJumpToStop = (itemId: string) => {
    onSelectStop(itemId);
    setDirOpen(false);
    const entry = markersRef.current.get(itemId);
    if (entry && mapRef.current) {
      const targetZoom = Math.max(mapRef.current.getZoom(), 15);
      focusLatLngAbovePeek(mapRef.current, [entry.stop.rawLat, entry.stop.rawLng], targetZoom, true);
    }
    scrollTimelineStopNearest(itemId);
  };

  const handleSelectCategoryFilter = (nextCat: GuideCategory | 'all') => {
    setCatFilter(nextCat);
    const map = mapRef.current;
    if (!map) return;
    const matching =
      nextCat === 'all' ? plotted : plotted.filter((p) => p.item.category === nextCat);
    if (matching.length === 1) {
      focusLatLngAbovePeek(map, [matching[0].rawLat, matching[0].rawLng], 15, true);
    } else if (matching.length > 1) {
      const b = L.latLngBounds(matching.map((p) => [p.rawLat, p.rawLng] as [number, number]));
      map.fitBounds(b, {
        paddingTopLeft: [48, 62],
        paddingBottomRight: [56, 84],
        maxZoom: 16,
        animate: !prefersReducedMotion(),
      });
    }
  };

  // Initialize Leaflet map lazily once we actually have plotted points
  useEffect(() => {
    if (!hasPlotted || !mapElRef.current) return undefined;
    if (!mapRef.current) {
      const initCenter: [number, number] = firstCoord
        ? [firstCoord.lat, firstCoord.lng]
        : [35.007, 135.763];
      const m = L.map(mapElRef.current, {
        zoomControl: false,
        attributionControl: false,
        minZoom: 2,
        maxZoom: 19,
      }).setView(initCenter, 14);
      const attr = L.control.attribution({ position: 'bottomleft', prefix: false });
      attr.addTo(m);
      attributionRef.current = attr;

      m.on('click', () => {
        setDirOpen(false);
        if (highlightedRef.current) {
          onSelectStopRef.current(null);
        }
      });

      m.on('zoomend', () => {
        setZoomState({ zoom: m.getZoom(), min: m.getMinZoom(), max: m.getMaxZoom() });
        applyDynamicSpiderfy(m);
      });

      mapRef.current = m;
      setZoomState({ zoom: m.getZoom(), min: m.getMinZoom(), max: m.getMaxZoom() });
      setMapReadySeq((n) => n + 1);
    }

    const map = mapRef.current;
    map.eachLayer((layer) => {
      if (!(layer instanceof L.TileLayer)) {
        map.removeLayer(layer);
      }
    });
    markersRef.current.clear();
    spiderfyLayersRef.current = [];
    backupLayersRef.current = [];

    const currentPlotted = plottedRef.current;
    const routeLatLngs: L.LatLngExpression[] = [];
    const fitLatLngs: L.LatLngExpression[] = [];

    currentPlotted.forEach((p) => {
      const destLoc = p.plotDestLocation;

      if (!p.isUntimed && !p.isStaying) {
        routeLatLngs.push([p.rawLat, p.rawLng]);
      }
      fitLatLngs.push([p.rawLat, p.rawLng]);

      const isAct = highlightedRef.current === p.item.id;
      const isDim = catFilterRef.current !== 'all' && p.item.category !== catFilterRef.current;
      const alertInfo = stopAlertMapRef.current.get(p.item.id);
      const hasAlert = Boolean(alertInfo);
      const baseZ = p.seq !== null ? p.seq * 10 : 5;
      const stayTag = p.stayRole ? ` · ${getStayRoleLabel(p.stayRole, p.stayMeta)}` : '';
      const transportTag =
        p.transportRole === 'depart'
          ? ' · 出发'
          : p.transportRole === 'arrive'
            ? ' · 抵达'
            : '';
      const tooltipLabel = `${p.seq !== null ? `${p.seq}. ` : ''}${p.item.name}${p.effectiveStartTime ? ` · ${p.effectiveStartTime}` : stayTag}${transportTag}${alertInfo ? `（${alertInfo.tooltipTag}）` : ''}`;

      const marker = L.marker([p.rawLat, p.rawLng], {
        icon: buildPinIcon({
          seq: p.seq,
          isUntimed: p.isUntimed,
          isTransport: p.isTransport,
          isStaying: p.isStay,
          isFlight: p.isFlight,
          catColor: p.catColor,
          isActive: isAct,
          isDimmed: isDim,
          hasAlert,
        }),
        alt: tooltipLabel,
        zIndexOffset: isAct ? 1000 : hasAlert ? 500 + baseZ : baseZ,
      }).addTo(map);

      marker.bindTooltip(tooltipLabel, {
        direction: 'top',
        offset: [0, -15],
        className: 'sw-map-pin-tooltip',
      });

      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        setDirOpen(false);
        onSelectStopRef.current(p.item.id);
        scrollTimelineStopNearest(p.item.id);
      });

      let destMarker: L.Marker | undefined;
      if (destLoc) {
        if (!p.isUntimed) {
          routeLatLngs.push([destLoc.lat, destLoc.lng]);
        }
        fitLatLngs.push([destLoc.lat, destLoc.lng]);
        L.polyline(
          [
            [p.rawLat, p.rawLng],
            [destLoc.lat, destLoc.lng],
          ],
          { color: '#7C3AED', weight: 2.6, opacity: 0.85, interactive: false },
        ).addTo(map);
        destMarker = L.marker([destLoc.lat, destLoc.lng], {
          icon: buildPinIcon({
            seq: p.seq,
            isUntimed: p.isUntimed,
            isTransport: true,
            catColor: p.catColor,
            isActive: isAct,
            isDimmed: isDim,
            variant: 'dest',
          }),
          alt: `目的地：${destLoc.name}`,
          zIndexOffset: isAct ? 990 : baseZ - 1,
        }).addTo(map);
        destMarker.bindTooltip(`目的地：${destLoc.name}`, {
          direction: 'top',
          offset: [0, -14],
          className: 'sw-map-pin-tooltip',
        });
        destMarker.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          setDirOpen(false);
          onSelectStopRef.current(p.item.id);
          scrollTimelineStopNearest(p.item.id);
        });
      }

      markersRef.current.set(p.item.id, { marker, destMarker, stop: p });
    });

    if (routeLatLngs.length > 1) {
      L.polyline(routeLatLngs, {
        color: '#171717',
        weight: 2.0,
        dashArray: '5 6',
        opacity: 0.62,
        interactive: false,
      }).addTo(map);
    }

    // Subtle indigo dashed legs connecting hotel start/return anchors into the day's loop
    for (const [fromPt, toPt] of stayLegsRef.current) {
      L.polyline([fromPt, toPt], {
        color: '#4F46E5',
        weight: 1.9,
        dashArray: '4 6',
        opacity: 0.65,
        interactive: false,
      }).addTo(map);
    }

    const shouldRefit = prevCoordSigRef.current !== coordSignature;
    prevCoordSigRef.current = coordSignature;

    if (fitLatLngs.length === 0) {
      boundsRef.current = null;
      pendingFitRef.current = false;
    } else {
      boundsRef.current = L.latLngBounds(fitLatLngs);
      if (shouldRefit) {
        const el = mapElRef.current;
        if (el && el.clientWidth > 40 && el.clientHeight > 40) {
          map.invalidateSize();
          map.fitBounds(boundsRef.current, { paddingTopLeft: [48, 62], paddingBottomRight: [56, 84], maxZoom: 16, animate: false });
          pendingFitRef.current = false;
        } else {
          pendingFitRef.current = true;
        }
      }
    }

    applyDynamicSpiderfy(map);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coordSignature, hasPlotted]);

  // ResizeObserver guards hidden mobile container / viewport shifts
  useEffect(() => {
    const el = mapElRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => {
      const map = mapRef.current;
      if (!map || el.clientWidth <= 40 || el.clientHeight <= 40) return;
      map.invalidateSize();
      if (pendingFitRef.current && boundsRef.current) {
        pendingFitRef.current = false;
        map.fitBounds(boundsRef.current, { paddingTopLeft: [48, 62], paddingBottomRight: [56, 84], maxZoom: 16, animate: false });
      }
      applyDynamicSpiderfy(map);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [mapReadySeq, applyDynamicSpiderfy]);

  // Lightweight highlight, category-dimming, and selected-stop backup-pins sync
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Clear previous backup pins
    backupLayersRef.current.forEach((layer) => {
      if (map.hasLayer(layer)) map.removeLayer(layer);
    });
    backupLayersRef.current = [];

    markersRef.current.forEach(({ marker, destMarker, stop }, id) => {
      const isAct = id === highlightedItemId;
      const isDim = catFilter !== 'all' && stop.item.category !== catFilter;
      const hasAlert = stopAlertMap.has(id);
      const baseZ = stop.seq !== null ? stop.seq * 10 : 5;
      marker.setIcon(
        buildPinIcon({
          seq: stop.seq,
          isUntimed: stop.isUntimed,
          isTransport: stop.isTransport,
          isStaying: stop.isStay,
          isFlight: stop.isFlight,
          catColor: stop.catColor,
          isActive: isAct,
          isDimmed: isDim,
          hasAlert,
        }),
      );
      marker.setZIndexOffset(isAct ? 1000 : hasAlert ? 500 + baseZ : baseZ);
      if (destMarker) {
        destMarker.setIcon(
          buildPinIcon({
            seq: stop.seq,
            isUntimed: stop.isUntimed,
            isTransport: true,
            catColor: stop.catColor,
            isActive: isAct,
            isDimmed: isDim,
            variant: 'dest',
          }),
        );
        destMarker.setZIndexOffset(isAct ? 990 : baseZ - 1);
      }

      if (isAct && mapElRef.current && mapElRef.current.clientWidth > 40) {
        // Render subtle dotted backup-location pins tethered to active stop (shopping & food only)
        if (supportsBackupLocations(stop.item.category) && stop.item.backupLocations.length > 0) {
          stop.item.backupLocations.forEach((bk, bkIdx) => {
            const tether = L.polyline(
              [
                [stop.rawLat, stop.rawLng],
                [bk.lat, bk.lng],
              ],
              {
                color: '#71717A',
                weight: 1.5,
                dashArray: '3 5',
                opacity: 0.72,
                interactive: false,
              },
            ).addTo(map);
            const bkMarker = L.marker([bk.lat, bk.lng], {
              icon: buildBackupPinIcon(bkIdx),
              zIndexOffset: 880,
            }).addTo(map);
            bkMarker.bindTooltip(`备用 ${bkIdx + 1}：${bk.name}`, {
              direction: 'top',
              offset: [0, -12],
              className: 'sw-map-pin-tooltip',
            });
            bkMarker.on('click', (ev) => {
              L.DomEvent.stopPropagation(ev);
              setPeekBackupsOpen(true);
              setFocusedBackupId(bk.id);
              const curZ = map.getZoom();
              focusLatLngAbovePeek(map, [bk.lat, bk.lng], curZ < 14 ? 15 : curZ, true);
            });
            backupLayersRef.current.push(tether, bkMarker);
          });
        }

        const curZoom = map.getZoom();
        const targetZoom = curZoom < 13 ? 15 : curZoom;
        focusLatLngAbovePeek(map, [stop.rawLat, stop.rawLng], targetZoom, true);
      }
    });
  }, [highlightedItemId, focusSeq, catFilter, stopAlertMap, focusLatLngAbovePeek]);

  // Mobile pane switch or day switch invalidate + fit
  useEffect(() => {
    if (!mapRef.current) return undefined;
    const t = window.setTimeout(() => {
      const map = mapRef.current;
      const el = mapElRef.current;
      if (!map || !el || el.clientWidth <= 40 || el.clientHeight <= 40) return;
      map.invalidateSize();
      const activeId = highlightedRef.current;
      const activeEntry = activeId ? markersRef.current.get(activeId) : null;
      if (activeEntry && visibleTrigger?.endsWith('_map')) {
        const safeZoom = Math.max(map.getZoom(), 15);
        focusLatLngAbovePeek(
          map,
          [activeEntry.stop.rawLat, activeEntry.stop.rawLng],
          safeZoom,
          false,
        );
        pendingFitRef.current = false;
      } else if (boundsRef.current && visibleTrigger?.endsWith('_map')) {
        pendingFitRef.current = false;
        map.fitBounds(boundsRef.current, { paddingTopLeft: [48, 62], paddingBottomRight: [56, 84], maxZoom: 16, animate: false });
      }
      applyDynamicSpiderfy(map);
    }, 60);
    return () => window.clearTimeout(t);
  }, [visibleTrigger, focusLatLngAbovePeek, applyDynamicSpiderfy]);

  // Lazy tile mounting
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !hasPlotted) {
      if (tileHandleRef.current) {
        tileHandleRef.current.cleanup();
        tileHandleRef.current = null;
      }
      setTileHealth('ready');
      return undefined;
    }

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

    setTileHealth('loading');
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

    return () => {
      handle.cleanup();
      if (tileHandleRef.current === handle) {
        tileHandleRef.current = null;
      }
    };
  }, [tileSource, mapReadySeq, hasPlotted, tileRetrySeq]);

  // Unmount cleanup
  useEffect(() => {
    return () => {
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
    };
  }, []);

  const handleFitAll = () => {
    if (mapRef.current && boundsRef.current) {
      setCatFilter('all');
      onSelectStop(null);
      mapRef.current.fitBounds(boundsRef.current, {
        padding: [54, 54],
        maxZoom: 16,
        animate: !prefersReducedMotion(),
      });
    }
  };

  const activeProvider = getMapProvider(tileSource);
  const altProviderSource = composeMapTileSource(
    activeProvider === 'amap' ? 'google' : 'amap',
    getMapStyle(tileSource),
  );
  const altProviderLabel = activeProvider === 'amap' ? 'Google 地图' : '高德地图';

  const activeStopIndex = highlightedItemId
    ? plotted.findIndex((p) => p.item.id === highlightedItemId)
    : -1;
  const activeStop = activeStopIndex >= 0 ? plotted[activeStopIndex] : null;

  const handleStepStop = (delta: -1 | 1) => {
    if (plotted.length === 0) return;
    const nextIdx =
      activeStopIndex < 0
        ? 0
        : (activeStopIndex + delta + plotted.length) % plotted.length;
    handleJumpToStop(plotted[nextIdx].item.id);
  };

  const mapCountSummary = (() => {
    if (placePlottedCount > 0 && transportPlottedCount > 0) {
      return `${placePlottedCount} 站 · ${transportPlottedCount} 段交通`;
    }
    if (placePlottedCount > 0) return `${placePlottedCount} 处地点`;
    return `${transportPlottedCount} 段交通`;
  })();

  const renderPeekCard = (stop: PlottedStop) => {
    const { item } = stop;
    const isTransport = item.category === 'transport';
    const isStay = item.category === 'stay';
    const canHaveBackups = supportsBackupLocations(item.category);
    const canHaveRating = supportsRating(item.category);
    const hasDest = isTransport && item.destinationLocation?.mode === 'coords';
    const transportTz = isTransport
      ? getTransportTimezoneSummary(item.mainLocation, item.destinationLocation, startDate)
      : null;
    const elapsed = computeCrossTzElapsed({
      startMin: timeToMin(item.arrivalTime),
      endMin: timeToMin(item.departureTime),
      originOffsetMin: transportTz?.isCrossTimezone ? transportTz.originOffsetMin : null,
      destOffsetMin: transportTz?.isCrossTimezone ? transportTz.destOffsetMin : null,
      allowOvernight: true,
      explicitDayDiff: stop.transportMeta?.dayDiff ?? null,
    });
    const stayRecLabel = isStay ? formatStayReceptionLabel(item) : '';
    const stayPolicyCue = isStay
      ? stop.stayRole === 'checkout'
        ? item.checkOutTime
          ? `最晚 ${item.checkOutTime}`
          : ''
        : stop.stayRole === 'checkin' || stop.stayRole === 'single'
          ? item.checkInTime
            ? `最早 ${item.checkInTime}`
            : ''
          : ''
      : '';
    const hasTime = isStay
      ? Boolean(stop.effectiveStartTime)
      : Boolean(item.arrivalTime || item.departureTime);
    const timeText = isStay
      ? stop.stayRole === 'staying'
        ? stayRecLabel || '24h 接待'
        : stop.effectiveStartTime
          ? `${stop.stayRole === 'checkout' ? '退房' : '入住'} ${stop.effectiveStartTime}${stayPolicyCue ? ` · ${stayPolicyCue}` : ''}`
          : stayPolicyCue || stayRecLabel || '时间待定'
      : hasTime
        ? `${item.arrivalTime || '待定'} ${isTransport ? '→' : '–'} ${item.departureTime || '待定'}`
        : '时间待定';
    const closedWarn = checkClosedOnScheduledDay(item, startDate, dayIndex);
    const stayAdv =
      isStay && stop.stayRole
        ? checkStayTimeAdvisory(item, stop.effectiveStartTime, stop.stayRole)
        : null;
    const bizWarn = isStay
      ? stayAdv
        ? stayAdv.label
        : null
      : checkOutsideBusinessHours(item);
    const peekAlert = stopAlertMap.get(item.id);
    const closingTightMin =
      !stop.isUntimed && !closedWarn && !bizWarn ? computeClosingTightnessMinutes(item) : null;
    const digest = extractStopDigest(item);
    const mainLoc = item.mainLocation?.mode === 'coords' ? item.mainLocation : null;
    const hasBudget = Boolean(
      stop.countsBudgetOnDay && stop.dayBudget && stop.dayBudget.amount !== null,
    );

    return (
      <div
        className="sw-map-peek-card"
        role="region"
        aria-label={`当前选中站点：${item.name}`}
      >
        <div className="sw-map-peek-top">
          <div className="sw-map-peek-title-wrap">
            <span
              className="sw-map-peek-seq tabular-nums"
              style={{
                background: peekAlert
                  ? '#DC2626'
                  : stop.isTransport
                    ? '#7C3AED'
                    : stop.isStay
                      ? '#4F46E5'
                      : stop.isUntimed
                        ? '#FFFFFF'
                        : stop.catColor,
              }}
              data-untimed={
                !peekAlert && stop.isUntimed && !stop.isTransport && !stop.isStay
                  ? 'true'
                  : undefined
              }
            >
              {stop.isTransport ? (
                stop.isFlight ? (
                  <Plane className="size-3" strokeWidth={2.2} aria-hidden="true" />
                ) : (
                  <TrainFront className="size-3" strokeWidth={2.2} aria-hidden="true" />
                )
              ) : stop.isStay ? (
                <BedDouble className="size-3" strokeWidth={2.1} aria-hidden="true" />
              ) : stop.seq !== null ? (
                stop.seq
              ) : (
                ''
              )}
            </span>
            <strong className="sw-map-peek-title" title={item.name}>
              {item.name}
            </strong>
            {isStay && stop.stayRole ? (
              <span className="sw-stay-role-pill" data-role={stop.stayRole}>
                {getStayRoleLabel(stop.stayRole, stop.stayMeta)}
              </span>
            ) : isTransport && stop.transportRole && stop.transportMeta ? (
              <span
                className="sw-transport-role-pill tabular-nums"
                data-role={stop.transportRole}
              >
                {stop.transportRole === 'depart'
                  ? `出发 · D${stop.transportMeta.departDayIdx + 1}→D${stop.transportMeta.arriveDayIdx + 1}`
                  : stop.transportRole === 'arrive'
                    ? `抵达 · 接 Day ${stop.transportMeta.departDayIdx + 1} 出发`
                    : `在途 · D${stop.transportMeta.departDayIdx + 1}→D${stop.transportMeta.arriveDayIdx + 1}`}
              </span>
            ) : (
              <CategoryPill category={item.category} size="sm" />
            )}
          </div>

          <div className="sw-map-peek-nav-btns">
            {plotted.length > 1 && (
              <div className="sw-map-peek-stepper tabular-nums">
                <button
                  type="button"
                  className="sw-map-peek-icon-btn"
                  aria-label="上一站"
                  title="上一站"
                  onClick={() => handleStepStop(-1)}
                >
                  <ChevronLeft className="size-3.5" strokeWidth={2} />
                </button>
                <span className="sw-map-peek-step-idx">
                  {activeStopIndex + 1}/{plotted.length}
                </span>
                <button
                  type="button"
                  className="sw-map-peek-icon-btn"
                  aria-label="下一站"
                  title="下一站"
                  onClick={() => handleStepStop(1)}
                >
                  <ChevronRight className="size-3.5" strokeWidth={2} />
                </button>
              </div>
            )}
            <button
              type="button"
              className="sw-map-peek-icon-btn"
              aria-label="关闭站点卡片"
              title="关闭"
              onClick={() => onSelectStop(null)}
            >
              <X className="size-3.5" strokeWidth={2} />
            </button>
          </div>
        </div>

        <div className="sw-map-peek-meta tabular-nums">
          <span className="sw-map-peek-time">
            <Clock className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className={hasTime ? 'sw-mono-inline' : ''}>{timeText}</span>
            {!isStay && hasTime && elapsed.dayOffset > 0 && (
              <span className="sw-tz-day-offset tabular-nums">+{elapsed.dayOffset}</span>
            )}
          </span>
          {peekAlert && (
            <FieldSignalBeacon
              tone="warn"
              icon={peekAlert.beacons[0].icon}
              message={peekAlert.beacons[0].message}
              items={peekAlert.beacons.length > 1 ? peekAlert.beacons : undefined}
              size="sm"
              placement="top-start"
            />
          )}
          {hasBudget && stop.dayBudget && (
            <span className="sw-map-peek-budget">
              <CurrencyAmount budget={stop.dayBudget} size="sm" muted={stop.dayBudget.amount === 0} />
              {isStay && stop.dayBudgetOrigin === 'split' && (
                <span className="sw-stay-budget-origin-tag">均摊</span>
              )}
            </span>
          )}
          {canHaveRating && (
            <RatingStampBadge rating={item.rating} category={item.category} variant="compact" />
          )}
          {supportsPerCapita(item.category) && (
            <PerCapitaBadge perCapita={item.perCapita} />
          )}
          {digest.todoTotal > 0 && (
            <span
              className="sw-map-peek-todo-tag"
              data-done={digest.todoChecked === digest.todoTotal ? 'true' : undefined}
            >
              <CheckSquare className="size-3 shrink-0" aria-hidden="true" />
              <span>
                待办 {digest.todoChecked}/{digest.todoTotal}
              </span>
            </span>
          )}
          {!closedWarn && !bizWarn && closingTightMin !== null && (
            <span className="sw-pending-badge tabular-nums">
              {item.category === 'attraction' ? '距闭园' : '距打烊'} {closingTightMin}m
            </span>
          )}
        </div>

        {(mainLoc || (hasDest && item.destinationLocation?.mode === 'coords')) && (
          <div className="sw-map-peek-place">
            <div className="sw-map-peek-place-row">
              <button
                type="button"
                className="sw-map-peek-place-name"
                onClick={() => {
                  setFocusedBackupId(null);
                  const map = mapRef.current;
                  if (map) {
                    const curZ = map.getZoom();
                    focusLatLngAbovePeek(map, [stop.rawLat, stop.rawLng], curZ < 14 ? 15 : curZ, true);
                  }
                }}
              >
                <MapPin className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.9} aria-hidden="true" />
                <span className="truncate">
                  {hasDest && mainLoc && item.destinationLocation?.mode === 'coords'
                    ? `${mainLoc.name} → ${item.destinationLocation.name}`
                    : stop.primaryLocName}
                </span>
              </button>
              {canHaveBackups && item.backupLocations.length > 0 && (
                <button
                  type="button"
                  className="sw-map-peek-bk-toggle tabular-nums"
                  aria-expanded={peekBackupsOpen}
                  data-open={peekBackupsOpen ? 'true' : undefined}
                  onClick={() => setPeekBackupsOpen((p) => !p)}
                >
                  <span>{item.backupLocations.length} 处备用</span>
                  <ChevronDown className="sw-map-peek-bk-chev size-3" strokeWidth={2.2} aria-hidden="true" />
                </button>
              )}
            </div>
            {!hasDest && mainLoc?.address && mainLoc.address !== mainLoc.name && (
              <div className="sw-map-peek-addr">{mainLoc.address}</div>
            )}
          </div>
        )}

        {canHaveBackups && item.backupLocations.length > 0 && peekBackupsOpen && (
          <div className="sw-map-peek-bk-tray" role="list" aria-label={`${item.name} 备用地点`}>
            {item.backupLocations.map((bk, bkIdx) => {
              const isFocusedBk = focusedBackupId === bk.id;
              const bkHours = formatLocationOpenSummary(
                bk.openStart,
                bk.openEnd,
                item.category,
                bk.openSlots,
              );
              const bkClosedShort = formatClosedDaysShort(bk.closedDays, item.category);
              const bkClosedWarn = checkClosedOnScheduledDay(
                { category: item.category, closedDays: bk.closedDays },
                startDate,
                dayIndex,
              );
              const bkBizWarn = checkOutsideBusinessHours({
                category: item.category,
                arrivalTime: item.arrivalTime,
                departureTime: item.departureTime,
                openStart: bk.openStart || '',
                openEnd: bk.openEnd || '',
                openSlots: bk.openSlots,
              });
              const bkFitsNow = Boolean(
                (closedWarn || bizWarn) &&
                  !bkClosedWarn &&
                  !bkBizWarn &&
                  hasAnyOpenHours(bk),
              );
              const hasBkMeta = Boolean(
                (canHaveRating && bk.rating != null) ||
                  bkHours ||
                  bkClosedShort ||
                  bkClosedWarn ||
                  bkBizWarn ||
                  bkFitsNow,
              );
              return (
                <div
                  key={bk.id}
                  role="listitem"
                  className="sw-map-peek-bk-row"
                  data-active={isFocusedBk ? 'true' : undefined}
                  onClick={() => {
                    setFocusedBackupId(bk.id);
                    const map = mapRef.current;
                    if (map) {
                      const curZ = map.getZoom();
                      focusLatLngAbovePeek(map, [bk.lat, bk.lng], curZ < 14 ? 15 : curZ, true);
                    }
                  }}
                >
                  <span className="sw-bk-idx-tag tabular-nums">备{bkIdx + 1}</span>
                  <div className="sw-map-peek-bk-info">
                    <div className="sw-map-peek-bk-name truncate">{bk.name}</div>
                    {hasBkMeta ? (
                      <div className="sw-bk-popover-meta tabular-nums">
                        {canHaveRating && bk.rating != null && (
                          <RatingStampBadge
                            rating={bk.rating}
                            category={item.category}
                            variant="compact"
                          />
                        )}
                        {bkHours && (
                          <span className="sw-bk-meta-hours">
                            <OpenHoursCompactDisplay
                              openStart={bk.openStart}
                              openEnd={bk.openEnd}
                              openSlots={bk.openSlots}
                              category={item.category}
                            />
                          </span>
                        )}
                        {bkClosedWarn ? (
                          <span className="sw-bk-status-tag" data-tone="critical">
                            {bkClosedWarn}
                          </span>
                        ) : bkBizWarn ? (
                          <span className="sw-bk-status-tag" data-tone="warn">
                            {bkBizWarn}
                          </span>
                        ) : bkFitsNow ? (
                          <span className="sw-bk-status-tag" data-tone="open">
                            此时营业
                          </span>
                        ) : bkClosedShort ? (
                          <span className="sw-closed-micro-tag">{bkClosedShort}</span>
                        ) : null}
                      </div>
                    ) : bk.address && bk.address !== bk.name ? (
                      <div className="sw-map-peek-bk-addr truncate">{bk.address}</div>
                    ) : null}
                  </div>
                  <div className="sw-map-peek-bk-btns" onClick={(e) => e.stopPropagation()}>
                    <NavigationDropdown
                      location={bk}
                      variant="icon"
                      placement="top-end"
                    />
                    {onSwapBackupToMain && (
                      <button
                        type="button"
                        className="sw-bk-swap-btn"
                        onClick={() => {
                          setFocusedBackupId(null);
                          setPeekBackupsOpen(false);
                          onSwapBackupToMain(item, bk.id);
                        }}
                      >
                        <ArrowLeftRight className="size-3 shrink-0" strokeWidth={2} aria-hidden="true" />
                        <span>换去这里</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {onOpenLightbox &&
          (() => {
            const peekMedia = getItemDisplayMediaEntries(item, mediaMap);
            return peekMedia.length > 0 ? (
              <StopPhotoStrip
                item={item}
                entries={peekMedia}
                variant="peek"
                onOpenLightbox={onOpenLightbox}
              />
            ) : null;
          })()}

        <div className="sw-map-peek-actions">
          {mainLoc && (
            <NavigationDropdown
              location={mainLoc}
              primaryLabel={isTransport ? '出发地' : undefined}
              secondaryLocation={
                hasDest && item.destinationLocation?.mode === 'coords'
                  ? { label: '目的地', location: item.destinationLocation }
                  : null
              }
              variant="pill"
              emphasis="primary"
              placement="top-start"
            />
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() => onInspectStop(item.id)}
          >
            <BookOpen className="size-3.5" strokeWidth={1.85} aria-hidden="true" />
            <span>查看攻略</span>
          </Button>
        </div>
      </div>
    );
  };

  return (
    <aside className="sw-map-panel sw-map-panel--fullbleed" aria-label={`${dayLabel} 地图`}>
      <div className="sw-map-canvas-wrap" data-map-style={getMapStyle(tileSource)}>
        <div ref={mapElRef} className="sw-map-canvas" />

        {hasPlotted && (
          <>
            {/* Top-Left Floating Frosted Directory Pill & Expandable Stop Directory */}
            <div className="sw-map-float-tl">
              <div className="sw-map-tl-bar">
                <button
                  type="button"
                  className="sw-map-dir-trigger tabular-nums"
                  aria-expanded={dirOpen}
                  onClick={() => setDirOpen((p) => !p)}
                >
                  <MapPin className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
                  <span>{mapCountSummary}</span>
                  <ChevronDown
                    className="sw-map-dir-chevron size-3.5 shrink-0"
                    strokeWidth={2}
                    aria-hidden="true"
                  />
                </button>

                {catFilter !== 'all' && (
                  <button
                    type="button"
                    className="sw-map-filter-chip"
                    onClick={() => handleSelectCategoryFilter('all')}
                  >
                    <span>{getCategoryMeta(catFilter).label}</span>
                    <X className="size-3 shrink-0" strokeWidth={2.2} aria-hidden="true" />
                  </button>
                )}
              </div>

              {dirOpen && (
                <div className="sw-map-dir-card" role="dialog" aria-label={`${dayLabel} 地图地点列表`}>
                  {plotted.length >= 6 && (
                    <div className="sw-map-dir-search">
                      <Search className="size-3.5 text-muted-foreground shrink-0" aria-hidden="true" />
                      <input
                        type="text"
                        value={dirQuery}
                        onChange={(e) => setDirQuery(e.target.value)}
                        placeholder="搜索当天地点…"
                        aria-label="搜索当天地点"
                      />
                      {dirQuery && (
                        <button
                          type="button"
                          className="sw-map-dir-search-clear"
                          aria-label="清空搜索"
                          onClick={() => setDirQuery('')}
                        >
                          <X className="size-3" />
                        </button>
                      )}
                    </div>
                  )}

                  {presentCategories.length >= 2 && (
                    <div className="sw-map-dir-cats" role="group" aria-label="按分类筛选地图标记">
                      <button
                        type="button"
                        className="sw-map-dir-cat-pill"
                        aria-pressed={catFilter === 'all'}
                        onClick={() => handleSelectCategoryFilter('all')}
                      >
                        全部
                      </button>
                      {presentCategories.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          className="sw-map-dir-cat-pill tabular-nums"
                          aria-pressed={catFilter === c.id}
                          onClick={() => handleSelectCategoryFilter(c.id)}
                        >
                          <span
                            className="sw-map-dir-cat-dot"
                            style={{ background: c.color }}
                            aria-hidden="true"
                          />
                          <span>{c.label}</span>
                          <span className="opacity-65">{c.count}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="sw-map-dir-list">
                    {filteredDirectoryStops.length === 0 ? (
                      <div className="sw-map-dir-empty">没有匹配的地点</div>
                    ) : (
                      filteredDirectoryStops.map((p) => {
                        const isAct = highlightedItemId === p.item.id;
                        const rowAlert = stopAlertMap.get(p.item.id);
                        return (
                          <button
                            key={p.item.id}
                            type="button"
                            className="sw-map-dir-row tabular-nums"
                            data-active={isAct ? 'true' : undefined}
                            onClick={() => handleJumpToStop(p.item.id)}
                          >
                            <span
                              className="sw-map-dir-seq"
                              style={{
                                background: rowAlert
                                  ? '#DC2626'
                                  : p.isTransport
                                    ? '#7C3AED'
                                    : p.isStay
                                      ? '#4F46E5'
                                      : p.isUntimed
                                        ? '#F4F4F5'
                                        : p.catColor,
                                color:
                                  !rowAlert && p.isUntimed && !p.isTransport && !p.isStay
                                    ? '#52525B'
                                    : '#FFFFFF',
                              }}
                            >
                              {p.isTransport ? (
                                p.isFlight ? (
                                  <Plane className="size-2.5" strokeWidth={2.2} />
                                ) : (
                                  <TrainFront className="size-2.5" strokeWidth={2.2} />
                                )
                              ) : p.isStay ? (
                                <BedDouble className="size-2.5" strokeWidth={2.1} />
                              ) : p.seq !== null ? (
                                p.seq
                              ) : (
                                '·'
                              )}
                            </span>
                            <span className="sw-map-dir-info">
                              <span className="sw-map-dir-name truncate">{p.item.name}</span>
                              {p.effectiveStartTime ? (
                                <span className="sw-map-dir-time sw-mono-inline">
                                  {p.effectiveStartTime}
                                </span>
                              ) : p.stayRole ? (
                                <span className="sw-map-dir-time">
                                  {getStayRoleLabel(p.stayRole, p.stayMeta)}
                                </span>
                              ) : null}
                            </span>
                            {rowAlert && (
                              <span className="sw-closed-badge sw-closed-badge--sm">
                                {rowAlert.shortTag}
                              </span>
                            )}
                          </button>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="sw-map-float-tr">
              <MapSourceSwitcher
                sourceId={tileSource}
                onChange={handleManualTileSourceChange}
              />
            </div>

            {tileHealth === 'loading' && (
              <div className="sw-lp-tile-pill sw-map-tile-status" role="status">
                <span className="sw-map-tile-spinner" aria-hidden="true" />
                <span>加载底图中…</span>
              </div>
            )}

            {tileHealth === 'error' && (
              <div className="sw-lp-tile-pill sw-lp-tile-pill--warn sw-map-tile-status" role="status">
                <span>底图加载受限</span>
                <button
                  type="button"
                  className="sw-lp-tile-switch-btn"
                  onClick={() => setTileRetrySeq((n) => n + 1)}
                >
                  <RefreshCw className="size-3" aria-hidden="true" />
                  <span>重试</span>
                </button>
                <button
                  type="button"
                  className="sw-lp-tile-switch-btn"
                  onClick={() => handleManualTileSourceChange(altProviderSource)}
                >
                  <span>换用 {altProviderLabel}</span>
                </button>
              </div>
            )}

            <div className="sw-map-bottom-overlay">
              <div className="sw-lp-fab-stack sw-map-fab-stack">
                <button
                  type="button"
                  className="sw-lp-recenter-fab"
                  aria-label="视野复位显示全部地点"
                  title="视野复位"
                  onClick={handleFitAll}
                >
                  <Scan className="size-4" strokeWidth={1.9} />
                </button>

                <div className="sw-lp-zoom-pill" role="group" aria-label="缩放地图">
                  <button
                    type="button"
                    className="sw-lp-zoom-btn"
                    aria-label="放大地图"
                    disabled={zoomState.zoom >= zoomState.max}
                    onClick={() => mapRef.current?.zoomIn()}
                  >
                    <Plus className="size-3.5" strokeWidth={2.2} />
                  </button>
                  <span className="sw-lp-zoom-sep" aria-hidden="true" />
                  <button
                    type="button"
                    className="sw-lp-zoom-btn"
                    aria-label="缩小地图"
                    disabled={zoomState.zoom <= zoomState.min}
                    onClick={() => mapRef.current?.zoomOut()}
                  >
                    <Minus className="size-3.5" strokeWidth={2.2} />
                  </button>
                </div>
              </div>

              {activeStop ? (
                renderPeekCard(activeStop)
              ) : (
                <div
                  className="sw-map-dock-rail"
                  role="group"
                  aria-label={`${dayLabel} 快速定位地点`}
                >
                  {plotted.map((p) => {
                    const dockAlert = stopAlertMap.get(p.item.id);
                    const isDim = catFilter !== 'all' && p.item.category !== catFilter;
                    return (
                      <button
                        key={p.item.id}
                        type="button"
                        className="sw-map-dock-chip tabular-nums"
                        data-alert={dockAlert ? 'true' : undefined}
                        data-dimmed={isDim ? 'true' : undefined}
                        title={`${p.seq !== null ? `${p.seq}. ` : ''}${p.item.name}${dockAlert ? ` · ${dockAlert.beacons[0].message}` : ''}`}
                        onClick={() => handleJumpToStop(p.item.id)}
                      >
                        <span
                          className="sw-map-dock-dot"
                          style={{
                            background: dockAlert
                              ? '#DC2626'
                              : p.isTransport
                                ? '#7C3AED'
                                : p.isStay
                                  ? '#4F46E5'
                                  : p.catColor,
                          }}
                        >
                          {p.isTransport ? (
                            p.isFlight ? (
                              <Plane className="size-2.5" strokeWidth={2.2} />
                            ) : (
                              <TrainFront className="size-2.5" strokeWidth={2.2} />
                            )
                          ) : p.isStay ? (
                            <BedDouble className="size-2.5" strokeWidth={2.1} />
                          ) : p.seq !== null ? (
                            p.seq
                          ) : (
                            '·'
                          )}
                        </span>
                        <span className="sw-map-dock-name">{p.item.name}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {!hasPlotted && (
          <div className="sw-map-empty-state" role="status">
            <CartographicEmptyPlate />

            {/* Minimal cartographic corner chrome (North compass + graduated scale bar) */}
            <div className="sw-map-empty-compass" aria-hidden="true">
              <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
                <circle cx="13" cy="13" r="11.5" stroke="#1A1B1E" strokeOpacity="0.14" strokeWidth="1" />
                <path d="M13 4.8L15.4 13H10.6L13 4.8Z" fill="#E85D3F" />
                <path d="M13 21.2L10.6 13H15.4L13 21.2Z" fill="#A1A1AA" fillOpacity="0.72" />
                <circle cx="13" cy="13" r="1.4" fill="#FFFFFF" />
              </svg>
            </div>

            <div className="sw-map-empty-scale" aria-hidden="true">
              <span className="sw-map-scale-seg sw-map-scale-seg--dark" />
              <span className="sw-map-scale-seg" />
              <span className="sw-map-scale-seg sw-map-scale-seg--dark" />
            </div>

            {orderedEntries.length === 0 ? (
              <div className="sw-map-empty-capsule">
                <span className="sw-map-empty-capsule-pin" aria-hidden="true">
                  <MapPin className="size-3.5" strokeWidth={2.1} />
                </span>
                <strong className="sw-map-empty-title">暂无路线</strong>
              </div>
            ) : (
              <div className="sw-map-empty-card">
                <span className="sw-map-empty-pin" aria-hidden="true">
                  <MapPin className="size-4 text-foreground" />
                </span>
                <strong className="sw-map-empty-title tabular-nums">
                  当天 {orderedEntries.length} 项尚未标记坐标
                </strong>
                <span className="sw-map-empty-desc">
                  在左侧卡片点击「去选点」，补充位置后即可显示路线
                </span>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
