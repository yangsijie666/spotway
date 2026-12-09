"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  AlertCircle,
  Check,
  LocateFixed,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from 'lucide-react';
import { Button } from '@/components/motion/button/base';
import { Tooltip } from '@/components/motion/tooltip';
import { BeModal } from '@/components/ui/BeModal';
import { BeAlert } from '@/components/ui/BeAlert';
import { MapSourceSwitcher } from '@/components/MapSourceSwitcher';
import {
  attachManagedTileLayer,
  getAlternateProviderSource,
  getMapProvider,
  getMapStyle,
  getMapTileSource,
  getNextFallbackSource,
  hasUserSavedMapTileSource,
  loadSavedMapTileSource,
  saveMapTileSource,
  subscribeMapTileSource,
  type AttachedTileLayerHandle,
  type MapProviderId,
  type MapTileSourceId,
  type TileHealth,
} from '@/lib/mapTiles';
import {
  reverseGeocodePlace,
  searchPlaces,
  type PlaceCandidate,
} from '@/lib/placeProvider';
import { resolveTimezoneFromCoords } from '@/lib/timezone';
import type { PickedCoords } from '../../domain/types';
import {
  formatStraightDistance,
  haversineMeters,
  parsePastedCoord,
  prefersReducedMotion,
} from '../../domain/helpers';

export interface MapPickerRequest {
  title: string;
  initialQuery?: string;
  initialLoc?: PickedCoords | null;
  confirmLabel?: string;
  gateBannerText?: string;
  biasLat?: number;
  biasLng?: number;
  onPicked: (loc: PickedCoords) => void;
}

interface Props {
  request: MapPickerRequest | null;
  onClose: () => void;
}

type PickerStatus = 'moving' | 'locating' | 'ready';

const AUTOCOMPLETE_DEBOUNCE_MS = 350;
const COORD_LIKE_REGEX = /^\s*-?\d+(?:\.\d+)?\s*[,，\s]\s*-?\d+(?:\.\d+)?\s*$/;
const UNSUPPORTED_SHORT_URL_REGEX =
  /^https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|surl\.amap\.com|j\.map\.baidu\.com|m\.amap\.com)/i;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  return new Promise((resolve) => {
    let settled = false;
    const id = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(null);
      }
    }, ms);
    promise
      .then((val) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(id);
          resolve(val);
        }
      })
      .catch(() => {
        if (!settled) {
          settled = true;
          window.clearTimeout(id);
          resolve(null);
        }
      });
  });
}

function makeOriginDotIcon() {
  return L.divIcon({
    className: '',
    html:
      '<div class="sw-lp-origin-marker" aria-hidden="true">' +
      '<span class="sw-lp-origin-halo"></span>' +
      '<span class="sw-lp-origin-core"></span>' +
      '</div>',
    iconSize: [36, 36],
    iconAnchor: [18, 18],
  });
}

function makeCandidatePinIcon(num: number, isActive: boolean) {
  return L.divIcon({
    className: '',
    html: `<div class="sw-lp-candidate-pin" data-active="${isActive ? 'true' : 'false'}">${num}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
  });
}

function makeSelectedPinIcon() {
  return L.divIcon({
    className: 'sw-lp-pin-marker-host',
    html:
      '<div class="sw-lp-marker-pin" data-lifted="false" data-dropping="true">' +
      '<span class="sw-lp-pin-ripple" aria-hidden="true"></span>' +
      '<span class="sw-lp-pin-reticle" aria-hidden="true"></span>' +
      '<span class="sw-lp-pin-shadow" aria-hidden="true"></span>' +
      '<svg class="sw-lp-pin-glyph" width="32" height="42" viewBox="0 0 28 38" fill="none" focusable="false">' +
      '<path d="M14 1C6.8203 1 1 6.8203 1 14C1 22.8 11.4 33.9 13.38 35.94C13.72 36.29 14.28 36.29 14.62 35.94C16.6 33.9 27 22.8 27 14C27 6.8203 21.1797 1 14 1Z" fill="#171717" stroke="#FFFFFF" stroke-width="1.5" />' +
      '<circle cx="14" cy="14" r="4.8" fill="#E85D3F" />' +
      '</svg>' +
      '</div>',
    iconSize: [36, 46],
    iconAnchor: [18, 44],
  });
}

function formatCompactDistance(meters?: number): string {
  if (meters == null || !Number.isFinite(meters)) return '';
  if (meters < 40) return '';
  if (meters < 1000) return `${Math.round(meters / 10) * 10}m`;
  if (meters < 100_000) return `${(meters / 1000).toFixed(1)}km`;
  return `${Math.round(meters / 1000)}km`;
}

export const MapPickerModalInner: React.FC<Props> = ({ request, onClose }) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileHandleRef = useRef<AttachedTileLayerHandle | null>(null);
  const attributionRef = useRef<L.Control.Attribution | null>(null);
  const anchorMarkerRef = useRef<L.Marker | null>(null);
  const selectedMarkerRef = useRef<L.Marker | null>(null);
  const tetherLineRef = useRef<L.Polyline | null>(null);
  const candidateMarkersRef = useRef<Map<number, L.Marker>>(new Map());
  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const nameEditRowRef = useRef<HTMLDivElement | null>(null);

  const [tileSource, setTileSource] = useState<MapTileSourceId>(() =>
    loadSavedMapTileSource(),
  );
  const [tileHealth, setTileHealth] = useState<TileHealth>('loading');
  const [mapReadySeq, setMapReadySeq] = useState(0);
  const [retryTileSeq, setRetryTileSeq] = useState(0);
  const triedSourcesRef = useRef<Set<MapTileSourceId>>(new Set());
  const allowAutoFallbackRef = useRef<boolean>(!hasUserSavedMapTileSource());
  const tileSourceRef = useRef<MapTileSourceId>(tileSource);
  tileSourceRef.current = tileSource;

  const [query, setQuery] = useState('');
  const queryRef = useRef('');
  const isComposingRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const searchSeqRef = useRef(0);
  const resolveSeqRef = useRef(0);
  const settleTimerRef = useRef<number | null>(null);
  const confirmTimerRef = useRef<number | null>(null);
  const pickedRef = useRef<PickedCoords | null>(null);
  const draggingPinRef = useRef(false);
  const resultsOpenRef = useRef(false);
  const dismissedResultsOnDownRef = useRef(false);
  const requestRef = useRef<MapPickerRequest | null>(request);
  requestRef.current = request;

  const [searching, setSearching] = useState(false);
  const [searchHint, setSearchHint] = useState('');
  const [searchTone, setSearchTone] = useState<'neutral' | 'error'>('neutral');
  const [canRetrySearch, setCanRetrySearch] = useState(false);
  const [searchValidationErr, setSearchValidationErr] = useState(false);
  const [geoLocating, setGeoLocating] = useState(false);
  const [geoHint, setGeoHint] = useState('');
  const [results, setResults] = useState<PlaceCandidate[]>([]);
  const [resultsOpen, setResultsOpen] = useState(false);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [activeKeyIdx, setActiveKeyIdx] = useState<number>(-1);

  const [picked, setPicked] = useState<PickedCoords | null>(null);
  const [status, setStatus] = useState<PickerStatus>('ready');
  const [dragLiveCoord, setDragLiveCoord] = useState<{ lat: number; lng: number } | null>(null);
  const [pinOffScreen, setPinOffScreen] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [canZoomIn, setCanZoomIn] = useState(true);
  const [canZoomOut, setCanZoomOut] = useState(true);

  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');

  const activeProvider: MapProviderId = getMapProvider(tileSource);
  const altProviderLabel = activeProvider === 'google' ? '高德' : 'Google';

  useEffect(
    () =>
      subscribeMapTileSource((nextId) => {
        allowAutoFallbackRef.current = false;
        setTileSource(nextId);
      }),
    [],
  );

  useEffect(() => {
    queryRef.current = query;
  }, [query]);

  useEffect(() => {
    pickedRef.current = picked;
  }, [picked]);

  useEffect(() => {
    resultsOpenRef.current = resultsOpen;
  }, [resultsOpen]);

  useEffect(() => {
    if (editingName) {
      nameInputRef.current?.focus();
      nameInputRef.current?.select();
    }
  }, [editingName]);

  const clearTimers = () => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    if (confirmTimerRef.current !== null) {
      window.clearTimeout(confirmTimerRef.current);
      confirmTimerRef.current = null;
    }
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  };

  const clearCandidateMarkers = () => {
    const map = mapRef.current;
    candidateMarkersRef.current.forEach((m) => {
      if (map && map.hasLayer(m)) map.removeLayer(m);
    });
    candidateMarkersRef.current.clear();
  };

  const handleManualTileSourceChange = (nextId: MapTileSourceId) => {
    const prevProvider = getMapProvider(tileSourceRef.current);
    const nextProvider = getMapProvider(nextId);
    allowAutoFallbackRef.current = false;
    triedSourcesRef.current = new Set([nextId]);
    setTileSource(nextId);
    tileSourceRef.current = nextId;
    saveMapTileSource(nextId);

    // If user switched data provider while a search query is open, seamlessly re-query on the new engine
    if (prevProvider !== nextProvider && queryRef.current.trim() && resultsOpen) {
      executeSearch(queryRef.current, false, nextProvider);
    }
  };

  const handleSwitchAlternateProviderAndSearch = () => {
    const altSource = getAlternateProviderSource(tileSourceRef.current);
    const altProvider = getMapProvider(altSource);
    allowAutoFallbackRef.current = false;
    triedSourcesRef.current = new Set([altSource]);
    setTileSource(altSource);
    tileSourceRef.current = altSource;
    saveMapTileSource(altSource);
    if (queryRef.current.trim()) {
      executeSearch(queryRef.current, false, altProvider);
    }
  };

  const handleCycleFallbackSource = () => {
    allowAutoFallbackRef.current = false;
    const next =
      getNextFallbackSource(tileSourceRef.current, triedSourcesRef.current) ||
      getAlternateProviderSource(tileSourceRef.current);
    triedSourcesRef.current.add(next);
    setTileSource(next);
    tileSourceRef.current = next;
    saveMapTileSource(next);
  };

  const syncPinOffScreen = (
    map: L.Map | null = mapRef.current,
    target: { lat: number; lng: number } | null = pickedRef.current,
  ) => {
    if (!map || !target || typeof map.getBounds !== 'function') {
      setPinOffScreen(false);
      return;
    }
    const bounds = map.getBounds();
    if (!bounds || typeof bounds.contains !== 'function') {
      setPinOffScreen(false);
      return;
    }
    const padded = typeof bounds.pad === 'function' ? bounds.pad(-0.04) : bounds;
    setPinOffScreen(!padded.contains([target.lat, target.lng]));
  };

  const syncSelectedPinDom = (opts: {
    lifted?: boolean;
    muted?: boolean;
    pulseDrop?: boolean;
  }) => {
    const marker = selectedMarkerRef.current;
    const hostEl =
      marker && typeof marker.getElement === 'function' ? marker.getElement() : null;
    const pinEl = hostEl?.querySelector('.sw-lp-marker-pin') as HTMLElement | null;
    if (!pinEl) return;

    if (opts.lifted !== undefined) {
      pinEl.setAttribute('data-lifted', opts.lifted ? 'true' : 'false');
    }
    if (opts.muted !== undefined) {
      pinEl.setAttribute('data-muted', opts.muted ? 'true' : 'false');
    }
    if (opts.pulseDrop && !prefersReducedMotion()) {
      pinEl.setAttribute('data-dropping', 'false');
      void pinEl.offsetWidth;
      pinEl.setAttribute('data-dropping', 'true');
    }
  };

  const updateTetherLine = (
    map: L.Map | null,
    target: { lat: number; lng: number } | null,
    visible: boolean,
  ) => {
    if (!map) return;
    const anchor = requestRef.current?.initialLoc;
    if (!anchor || !target || !visible) {
      if (tetherLineRef.current) {
        map.removeLayer(tetherLineRef.current);
        tetherLineRef.current = null;
      }
      return;
    }

    const dist = haversineMeters(anchor.lat, anchor.lng, target.lat, target.lng);
    if (dist < 8) {
      if (tetherLineRef.current) {
        map.removeLayer(tetherLineRef.current);
        tetherLineRef.current = null;
      }
      return;
    }

    const pts: L.LatLngExpression[] = [
      [anchor.lat, anchor.lng],
      [target.lat, target.lng],
    ];
    if (tetherLineRef.current && typeof tetherLineRef.current.setLatLngs === 'function') {
      tetherLineRef.current.setLatLngs(pts);
    } else {
      tetherLineRef.current = L.polyline(pts, {
        color: '#171717',
        weight: 3,
        dashArray: '1 8',
        lineCap: 'round',
        opacity: 0.72,
        interactive: false,
      }).addTo(map);
    }
  };

  const resolvePointAt = (lat: number, lng: number) => {
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    const seq = ++resolveSeqRef.current;
    const provider = getMapProvider(tileSourceRef.current);
    setStatus('locating');
    const coordStr = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
    const fallbackName = `地图选点 (${lat.toFixed(4)}, ${lng.toFixed(4)})`;

    const resolveStart = performance.now();
    withTimeout(reverseGeocodePlace({ lat, lng, provider }), 2600).then((rev) => {
      if (seq !== resolveSeqRef.current) return;
      const elapsed = performance.now() - resolveStart;
      const minCadence = prefersReducedMotion() ? 0 : 120;
      const wait = Math.max(0, minCadence - elapsed);

      const commit = () => {
        if (seq !== resolveSeqRef.current) return;
        const resolved: PickedCoords = {
          name: rev?.name || fallbackName,
          address: rev?.address || coordStr,
          lat,
          lng,
          provider: rev?.provider ?? provider,
          placeId: rev?.placeId,
          timezone: rev?.timezone,
        };
        pickedRef.current = resolved;
        setPicked(resolved);
        setStatus('ready');
        syncPinOffScreen(mapRef.current, resolved);
      };

      if (wait <= 0) {
        commit();
      } else {
        settleTimerRef.current = window.setTimeout(commit, wait);
      }
    });
  };

  const ensureSelectedMarker = (
    map: L.Map,
    lat: number,
    lng: number,
    opts?: { pulseDrop?: boolean },
  ) => {
    if (selectedMarkerRef.current) {
      selectedMarkerRef.current.setLatLng([lat, lng]);
      syncSelectedPinDom({ lifted: false, pulseDrop: opts?.pulseDrop });
      return selectedMarkerRef.current;
    }

    const marker = L.marker([lat, lng], {
      icon: makeSelectedPinIcon(),
      draggable: true,
      autoPan: true,
      autoPanPadding: [48, 48],
      zIndexOffset: 360,
    }).addTo(map);

    marker.on('click', (ev) => {
      L.DomEvent.stopPropagation(ev);
    });

    marker.on('dragstart', () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
        settleTimerRef.current = null;
      }
      resolveSeqRef.current += 1;
      draggingPinRef.current = true;
      setResultsOpen(false);
      setHoveredIdx(null);
      setActiveKeyIdx(-1);
      setConfirmed(false);
      setEditingName(false);
      setStatus('moving');
      syncSelectedPinDom({ lifted: true, muted: false });
      const ll =
        typeof marker.getLatLng === 'function' ? marker.getLatLng() : { lat, lng };
      setDragLiveCoord({ lat: ll.lat, lng: ll.lng });
    });

    marker.on('drag', () => {
      if (typeof marker.getLatLng !== 'function') return;
      const ll = marker.getLatLng();
      setDragLiveCoord({ lat: ll.lat, lng: ll.lng });
      updateTetherLine(map, ll, true);
    });

    marker.on('dragend', () => {
      draggingPinRef.current = false;
      setDragLiveCoord(null);
      syncSelectedPinDom({ lifted: false, pulseDrop: true });
      const ll =
        typeof marker.getLatLng === 'function' ? marker.getLatLng() : { lat, lng };
      updateTetherLine(map, ll, true);
      resolvePointAt(ll.lat, ll.lng);
    });

    selectedMarkerRef.current = marker;
    if (opts?.pulseDrop) {
      requestAnimationFrame(() => syncSelectedPinDom({ pulseDrop: true }));
    }
    return marker;
  };

  // Select a known location (search candidate, pasted coord, GPS, or reset to origin):
  // Immediately drops the geographic pin there and pans the map smoothly to center on it.
  const selectPresetLocation = (loc: PickedCoords, minZoom = 16) => {
    const map = mapRef.current;
    if (settleTimerRef.current !== null) {
      window.clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    resolveSeqRef.current += 1;
    draggingPinRef.current = false;
    setDragLiveCoord(null);
    setResultsOpen(false);
    setHoveredIdx(null);
    setActiveKeyIdx(-1);
    setConfirmed(false);
    setEditingName(false);

    pickedRef.current = loc;
    setPicked(loc);
    setStatus('ready');

    if (!map) return;

    ensureSelectedMarker(map, loc.lat, loc.lng, { pulseDrop: true });
    syncSelectedPinDom({ muted: false });
    updateTetherLine(map, loc, true);
    setPinOffScreen(false);

    const center = map.getCenter();
    const dist = haversineMeters(center.lat, center.lng, loc.lat, loc.lng);
    const targetZoom = Math.min(map.getMaxZoom(), Math.max(map.getZoom(), minZoom));
    if (dist < 2 && map.getZoom() >= targetZoom) return;

    map.stop();
    if (prefersReducedMotion()) {
      map.setView([loc.lat, loc.lng], targetZoom, { animate: false });
    } else if (targetZoom === map.getZoom()) {
      map.panTo([loc.lat, loc.lng], {
        animate: true,
        duration: 0.42,
        easeLinearity: 0.25,
      });
    } else {
      map.setView([loc.lat, loc.lng], targetZoom, {
        animate: true,
        duration: 0.42,
      });
    }
  };

  const handleFocusPickedPin = () => {
    const map = mapRef.current;
    const cur = pickedRef.current;
    if (!map || !cur) return;
    setResultsOpen(false);
    setHoveredIdx(null);
    setActiveKeyIdx(-1);
    const currentZoom = map.getZoom();
    const targetZoom = currentZoom < 12 ? 15 : currentZoom;
    map.stop();
    if (prefersReducedMotion()) {
      map.setView([cur.lat, cur.lng], targetZoom, { animate: false });
    } else if (targetZoom === currentZoom) {
      map.panTo([cur.lat, cur.lng], { animate: true, duration: 0.38 });
    } else {
      map.setView([cur.lat, cur.lng], targetZoom, { animate: true, duration: 0.4 });
    }
    syncSelectedPinDom({ pulseDrop: true });
    setPinOffScreen(false);
  };

  // Unified search (800ms debounced autocomplete + Enter immediate + direct link/coord paste)
  const executeSearch = async (
    rawQuery: string,
    isAutoInitial = false,
    providerOverride?: MapProviderId,
  ) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    const trimmed = rawQuery.trim();
    if (!trimmed) {
      setResults([]);
      setSearchHint('');
      setSearchTone('neutral');
      setCanRetrySearch(false);
      setSearchValidationErr(false);
      setResultsOpen(false);
      setHoveredIdx(null);
      setActiveKeyIdx(-1);
      return;
    }

    const provider = providerOverride ?? getMapProvider(tileSourceRef.current);

    // Direct coordinate or full map URL paste support (silent, zero prose clutter)
    const parsedCoord = parsePastedCoord(trimmed);
    if (parsedCoord) {
      setResults([]);
      setSearchHint('');
      setSearchTone('neutral');
      setCanRetrySearch(false);
      setSearchValidationErr(false);
      setResultsOpen(false);

      const fallbackLoc: PickedCoords = {
        name: `地图选点 (${parsedCoord.lat.toFixed(4)}, ${parsedCoord.lng.toFixed(4)})`,
        address: `${parsedCoord.lat.toFixed(5)}, ${parsedCoord.lng.toFixed(5)}`,
        lat: parsedCoord.lat,
        lng: parsedCoord.lng,
        provider,
      };
      selectPresetLocation(fallbackLoc, 16);

      const seq = ++resolveSeqRef.current;
      const rev = await withTimeout(
        reverseGeocodePlace({ lat: parsedCoord.lat, lng: parsedCoord.lng, provider }),
        2600,
      );
      if (seq !== resolveSeqRef.current || !rev) return;
      const resolvedLoc: PickedCoords = {
        name: rev.name || fallbackLoc.name,
        address: rev.address || fallbackLoc.address,
        lat: parsedCoord.lat,
        lng: parsedCoord.lng,
        provider: rev.provider ?? provider,
        placeId: rev.placeId,
        timezone: rev.timezone,
      };
      if (
        pickedRef.current &&
        haversineMeters(
          pickedRef.current.lat,
          pickedRef.current.lng,
          parsedCoord.lat,
          parsedCoord.lng,
        ) < 5
      ) {
        pickedRef.current = resolvedLoc;
        setPicked(resolvedLoc);
      }
      return;
    }

    if (!isAutoInitial && COORD_LIKE_REGEX.test(trimmed)) {
      setResults([]);
      setSearching(false);
      setSearchTone('error');
      setCanRetrySearch(false);
      setSearchValidationErr(true);
      setSearchHint('经纬度超出有效范围（纬度 -90~90，经度 -180~180）');
      setResultsOpen(true);
      return;
    }
    if (!isAutoInitial && UNSUPPORTED_SHORT_URL_REGEX.test(trimmed)) {
      setResults([]);
      setSearching(false);
      setSearchTone('error');
      setCanRetrySearch(false);
      setSearchValidationErr(true);
      setSearchHint('暂不支持解析地图短链接，请粘贴完整链接或直接搜索店名');
      setResultsOpen(true);
      return;
    }

    const seq = ++searchSeqRef.current;
    setSearching(true);
    setResults([]);
    setSearchHint('');
    setSearchTone('neutral');
    setCanRetrySearch(false);
    setSearchValidationErr(false);
    setHoveredIdx(null);
    setActiveKeyIdx(-1);
    if (!isAutoInitial) {
      setResultsOpen(true);
    }

    const map = mapRef.current;
    const mapCenter = map?.getCenter();
    const mapZoom = map?.getZoom() ?? 0;
    const useMapCenter = Boolean(mapCenter && mapZoom >= 8);
    const res = await searchPlaces({
      query: trimmed,
      provider,
      biasLat: useMapCenter ? mapCenter!.lat : (request?.biasLat ?? 35.008),
      biasLng: useMapCenter ? mapCenter!.lng : (request?.biasLng ?? 135.762),
    });
    if (seq !== searchSeqRef.current) return;

    setSearching(false);

    if (res.status === 'error') {
      setResults([]);
      setSearchTone('error');
      setCanRetrySearch(true);
      setSearchHint('搜索服务暂不可用');
      setResultsOpen(true);
      return;
    }

    const list = res.results.slice(0, 6);
    setResults(list);
    if (!list.length) {
      setSearchTone('neutral');
      setCanRetrySearch(false);
      setSearchHint('未找到匹配地点');
      setResultsOpen(true);
      return;
    }

    if (isAutoInitial && list.length === 1) {
      selectPresetLocation(list[0], 15);
    } else {
      setResultsOpen(true);
    }
  };

  const scheduleDebouncedSearch = (nextVal: string) => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const trimmed = nextVal.trim();
    if (!trimmed) {
      setResults([]);
      setSearchHint('');
      setSearchTone('neutral');
      setCanRetrySearch(false);
      setResultsOpen(false);
      setHoveredIdx(null);
      setActiveKeyIdx(-1);
      return;
    }
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      if (!isComposingRef.current) {
        executeSearch(nextVal, false);
      }
    }, AUTOCOMPLETE_DEBOUNCE_MS);
  };

  // Sync numbered candidate markers on the open right portion of the map when search results are open
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    clearCandidateMarkers();
    if (!resultsOpen || results.length === 0) return;

    const latLngs: L.LatLngExpression[] = [];
    results.forEach((cand, idx) => {
      const marker = L.marker([cand.lat, cand.lng], {
        icon: makeCandidatePinIcon(idx + 1, false),
        zIndexOffset: 240 - idx,
      });
      marker.on('mouseover', () => setHoveredIdx(idx));
      marker.on('mouseout', () =>
        setHoveredIdx((prev) => (prev === idx ? null : prev)),
      );
      marker.on('click', (ev) => {
        L.DomEvent.stopPropagation(ev);
        selectPresetLocation(cand, 16);
      });
      marker.addTo(map);
      candidateMarkersRef.current.set(idx, marker);
      latLngs.push([cand.lat, cand.lng]);
    });

    // Pad left side by floating search panel width so ALL numbered pins land in the open right map area
    const isNarrow = typeof window !== 'undefined' && window.innerWidth <= 680;
    const padLeft = isNarrow ? 36 : 380;
    const padTop = isNarrow ? 210 : 54;

    // Filter fitBounds targets to avoid zooming out to mid-ocean when global outliers exist (>150km from top match)
    const anchor = results[0];
    const localLatLngs: L.LatLngExpression[] = results
      .filter(
        (cand) =>
          haversineMeters(anchor.lat, anchor.lng, cand.lat, cand.lng) <= 150_000,
      )
      .map((cand) => [cand.lat, cand.lng]);
    const fitTargets = localLatLngs.length > 0 ? localLatLngs : [latLngs[0]];

    if (fitTargets.length === 1) {
      const targetZoom = Math.min(map.getMaxZoom(), 15);
      // Offset center slightly right when panel is open on desktop
      if (!isNarrow) {
        const pt = map.project(fitTargets[0], targetZoom);
        const shifted = map.unproject(L.point(pt.x - 160, pt.y), targetZoom);
        map.setView(shifted, targetZoom, { animate: !prefersReducedMotion(), duration: 0.35 });
      } else {
        map.setView(fitTargets[0], targetZoom, { animate: !prefersReducedMotion(), duration: 0.35 });
      }
    } else {
      const bounds = L.latLngBounds(fitTargets);
      map.fitBounds(bounds, {
        paddingTopLeft: [padLeft, padTop],
        paddingBottomRight: [56, 56],
        maxZoom: 16,
        animate: !prefersReducedMotion(),
      });
    }

    return () => {
      clearCandidateMarkers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultsOpen, results, mapReadySeq]);

  // Update active highlight styling on candidate markers without re-fitting bounds
  useEffect(() => {
    const activeIdx = hoveredIdx !== null ? hoveredIdx : activeKeyIdx >= 0 ? activeKeyIdx : null;
    candidateMarkersRef.current.forEach((marker, idx) => {
      const isActive = activeIdx === idx;
      marker.setIcon(makeCandidatePinIcon(idx + 1, isActive));
      marker.setZIndexOffset(isActive ? 500 : 240 - idx);
    });
  }, [hoveredIdx, activeKeyIdx]);

  // Dim the existing selected pin while multi-pin search candidates are open
  useEffect(() => {
    const dimSelected = resultsOpen && results.length > 0;
    syncSelectedPinDom({ muted: dimSelected });
  }, [resultsOpen, results.length]);

  // Keep tether polyline synchronized with anchor (original spot) & current settled pin
  useEffect(() => {
    const map = mapRef.current;
    if (!map || draggingPinRef.current) return;
    updateTetherLine(map, picked, status === 'ready' && !resultsOpen);
  }, [request?.initialLoc, picked, status, resultsOpen, mapReadySeq]);

  // Keep off-screen return pill synced whenever picked location or map state updates
  useEffect(() => {
    syncPinOffScreen(mapRef.current, picked);
  }, [picked, mapReadySeq]);

  // Close search results when clicking outside the floating search stack (except candidate pins)
  useEffect(() => {
    if (!resultsOpen) return undefined;
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.sw-lp-candidate-pin')) return;
      if (searchWrapRef.current && !searchWrapRef.current.contains(target)) {
        dismissedResultsOnDownRef.current = true;
        window.setTimeout(() => {
          dismissedResultsOnDownRef.current = false;
        }, 250);
        setResultsOpen(false);
        setHoveredIdx(null);
        setActiveKeyIdx(-1);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [resultsOpen]);

  // Initialize Leaflet map when modal opens
  useEffect(() => {
    if (!request) return undefined;

    clearTimers();
    const startLat = request.initialLoc?.lat ?? request.biasLat ?? 35.008;
    const startLng = request.initialLoc?.lng ?? request.biasLng ?? 135.762;
    const initialSource = loadSavedMapTileSource(startLat, startLng);
    setTileSource(initialSource);
    tileSourceRef.current = initialSource;

    const initQ = request.initialQuery || request.initialLoc?.name || '';
    setQuery(initQ);
    queryRef.current = initQ;
    searchSeqRef.current += 1;
    resolveSeqRef.current += 1;
    draggingPinRef.current = false;
    dismissedResultsOnDownRef.current = false;
    triedSourcesRef.current = new Set([initialSource]);
    allowAutoFallbackRef.current = !hasUserSavedMapTileSource();

    setSearching(false);
    setSearchHint('');
    setSearchTone('neutral');
    setCanRetrySearch(false);
    setSearchValidationErr(false);
    setGeoLocating(false);
    setGeoHint('');
    setResults([]);
    setResultsOpen(false);
    setHoveredIdx(null);
    setActiveKeyIdx(-1);
    setConfirmed(false);
    setEditingName(false);
    setDragLiveCoord(null);
    setPinOffScreen(false);

    if (request.initialLoc) {
      pickedRef.current = request.initialLoc;
      setPicked(request.initialLoc);
      setStatus('ready');
    } else {
      pickedRef.current = null;
      setPicked(null);
      setStatus('ready');
    }

    const initTimer = window.setTimeout(() => {
      if (!mapContainerRef.current) return;
      if (tileHandleRef.current) {
        tileHandleRef.current.cleanup();
        tileHandleRef.current = null;
      }
      if (mapRef.current) {
        mapRef.current.stop();
        mapRef.current.off();
        mapRef.current.remove();
        mapRef.current = null;
        anchorMarkerRef.current = null;
        selectedMarkerRef.current = null;
        tetherLineRef.current = null;
        attributionRef.current = null;
        candidateMarkersRef.current.clear();
      }

      const map = L.map(mapContainerRef.current, {
        zoomControl: false,
        attributionControl: false,
        minZoom: 3,
        maxZoom: 19,
      }).setView([startLat, startLng], request.initialLoc ? 16 : 14);

      const attr = L.control.attribution({ position: 'bottomleft', prefix: false });
      attr.addTo(map);
      attributionRef.current = attr;

      const syncViewportMeta = () => {
        setCanZoomIn(map.getZoom() < map.getMaxZoom());
        setCanZoomOut(map.getZoom() > map.getMinZoom());
        syncPinOffScreen(map, pickedRef.current);
      };
      syncViewportMeta();
      map.on('zoomend', syncViewportMeta);
      map.on('moveend', syncViewportMeta);

      if (request.initialLoc) {
        anchorMarkerRef.current = L.marker(
          [request.initialLoc.lat, request.initialLoc.lng],
          {
            icon: makeOriginDotIcon(),
            interactive: false,
            zIndexOffset: -50,
          },
        ).addTo(map);

        ensureSelectedMarker(map, request.initialLoc.lat, request.initialLoc.lng);
      }

      // Panning/dragging the map ONLY explores the map — it NEVER alters the selected pin!
      map.on('dragstart', () => {
        if (resultsOpenRef.current) {
          setResultsOpen(false);
          setHoveredIdx(null);
          setActiveKeyIdx(-1);
        }
      });

      // Explicit click on the map drops or repositions the draggable geographic pin directly there.
      map.on('click', (ev: L.LeafletMouseEvent) => {
        if (dismissedResultsOnDownRef.current) {
          dismissedResultsOnDownRef.current = false;
          return;
        }
        if (resultsOpenRef.current) {
          setResultsOpen(false);
          setHoveredIdx(null);
          setActiveKeyIdx(-1);
          return;
        }
        setConfirmed(false);
        setEditingName(false);

        const { lat, lng } = ev.latlng;
        ensureSelectedMarker(map, lat, lng, { pulseDrop: true });
        syncSelectedPinDom({ muted: false });
        updateTetherLine(map, { lat, lng }, true);
        setPinOffScreen(false);
        resolvePointAt(lat, lng);
      });

      mapRef.current = map;
      map.invalidateSize();
      setMapReadySeq((n) => n + 1);

      if (!request.initialLoc && initQ.trim()) {
        executeSearch(initQ, true);
      }
    }, 90);

    return () => {
      window.clearTimeout(initTimer);
      clearTimers();
      searchSeqRef.current += 1;
      resolveSeqRef.current += 1;
      draggingPinRef.current = false;
      clearCandidateMarkers();
      if (tileHandleRef.current) {
        tileHandleRef.current.cleanup();
        tileHandleRef.current = null;
      }
      if (mapRef.current) {
        mapRef.current.stop();
        mapRef.current.off();
        mapRef.current.remove();
        mapRef.current = null;
        anchorMarkerRef.current = null;
        selectedMarkerRef.current = null;
        tetherLineRef.current = null;
        attributionRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  // Swap tile layer seamlessly whenever `tileSource` changes (or map mounts)
  useEffect(() => {
    const map = mapRef.current;
    if (!request || !map) return undefined;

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
            tileSourceRef.current = fallback;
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
  }, [request, tileSource, mapReadySeq, retryTileSeq]);

  const handleGpsLocate = () => {
    if (geoLocating) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoHint('当前浏览器不支持定位');
      window.setTimeout(() => setGeoHint(''), 2600);
      return;
    }
    setGeoLocating(true);
    setGeoHint('');
    setResultsOpen(false);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeoLocating(false);
        const { latitude: lat, longitude: lng } = pos.coords;
        const provider = getMapProvider(tileSourceRef.current);
        const fallbackLoc: PickedCoords = {
          name: '当前位置',
          address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          lat,
          lng,
          provider,
        };
        selectPresetLocation(fallbackLoc, 16);
        const seq = ++resolveSeqRef.current;
        withTimeout(reverseGeocodePlace({ lat, lng, provider }), 2600).then((rev) => {
          if (seq !== resolveSeqRef.current || !rev) return;
          const resolved: PickedCoords = {
            name: rev.name || '当前位置',
            address: rev.address || fallbackLoc.address,
            lat,
            lng,
            provider: rev.provider ?? provider,
            placeId: rev.placeId,
            timezone: rev.timezone,
          };
          pickedRef.current = resolved;
          setPicked(resolved);
        });
      },
      () => {
        setGeoLocating(false);
        setGeoHint('无法获取当前定位，请检查权限');
        window.setTimeout(() => setGeoHint(''), 2800);
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 30000 },
    );
  };

  const handleRecenter = () => {
    if (!request) return;
    setResultsOpen(false);
    if (request.initialLoc) {
      selectPresetLocation(request.initialLoc, 16);
      return;
    }
    if (pickedRef.current) {
      handleFocusPickedPin();
      return;
    }
    const lat = request.biasLat ?? 35.008;
    const lng = request.biasLng ?? 135.762;
    const map = mapRef.current;
    if (!map) return;
    map.stop();
    if (prefersReducedMotion()) {
      map.setView([lat, lng], 14, { animate: false });
    } else if (map.getZoom() === 14) {
      map.panTo([lat, lng], { animate: true, duration: 0.42 });
    } else {
      map.setView([lat, lng], 14, { animate: true, duration: 0.42 });
    }
  };

  const handleMapKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const map = mapRef.current;
    if (!map) return;
    const STEP = e.shiftKey ? 24 : 72;
    let dx = 0;
    let dy = 0;
    if (e.key === 'ArrowLeft') dx = -STEP;
    else if (e.key === 'ArrowRight') dx = STEP;
    else if (e.key === 'ArrowUp') dy = -STEP;
    else if (e.key === 'ArrowDown') dy = STEP;
    else return;

    e.preventDefault();
    setResultsOpen(false);

    // Shift + Arrow fine-tunes the selected pin; plain Arrow keys freely pan the viewport
    if (e.shiftKey && pickedRef.current && typeof map.latLngToContainerPoint === 'function') {
      const pt = map.latLngToContainerPoint([pickedRef.current.lat, pickedRef.current.lng]);
      const nextLatLng = map.containerPointToLatLng(L.point(pt.x + dx, pt.y + dy));
      setConfirmed(false);
      ensureSelectedMarker(map, nextLatLng.lat, nextLatLng.lng, { pulseDrop: true });
      updateTetherLine(map, nextLatLng, true);
      resolvePointAt(nextLatLng.lat, nextLatLng.lng);
      return;
    }

    map.panBy([dx, dy], { animate: !prefersReducedMotion(), duration: 0.25 });
  };

  const commitNameEdit = () => {
    setEditingName(false);
    const trimmed = nameDraft.trim();
    if (trimmed && picked && trimmed !== picked.name) {
      setPicked({ ...picked, name: trimmed });
    }
  };

  const handleConfirm = () => {
    if (!request || !picked || status !== 'ready' || searching || confirmed) return;
    const baseLoc =
      editingName && nameDraft.trim()
        ? { ...picked, name: nameDraft.trim() }
        : picked;
    const finalLoc: PickedCoords = {
      ...baseLoc,
      timezone: baseLoc.timezone || resolveTimezoneFromCoords(baseLoc.lat, baseLoc.lng),
    };
    const cb = request.onPicked;

    if (prefersReducedMotion()) {
      onClose();
      cb(finalLoc);
      return;
    }

    setConfirmed(true);
    confirmTimerRef.current = window.setTimeout(() => {
      onClose();
      cb(finalLoc);
    }, 220);
  };

  const originDistanceLabel = useMemo(() => {
    if (!request?.initialLoc || !picked || status !== 'ready') return '';
    const meters = haversineMeters(
      request.initialLoc.lat,
      request.initialLoc.lng,
      picked.lat,
      picked.lng,
    );
    if (meters < 8) return '';
    const formatted = formatStraightDistance(meters);
    return `距原址${formatted}`;
  }, [request, picked, status]);

  const readoutKey = useMemo(() => {
    if (searching) return 'searching';
    if (status !== 'ready') return status;
    if (!picked) return 'empty';
    return `${picked.lat.toFixed(5)}_${picked.lng.toFixed(5)}_${picked.name}`;
  }, [searching, status, picked]);

  const isCoordFallback = Boolean(picked?.name.startsWith('地图选点 ('));
  const showEmptyDropHint = !picked && !resultsOpen && !searching && status === 'ready';
  const showReturnToPinPill = Boolean(
    picked && pinOffScreen && !resultsOpen && status !== 'moving',
  );

  return (
    <BeModal
      open={Boolean(request)}
      onClose={onClose}
      width={960}
      zIndex={450}
      closeOnEscape={!editingName && !resultsOpen}
      title={request?.title ?? ''}
      footer={
        request ? (
          <div className="sw-lp-footer-bar">
            <div className="sw-lp-footer-actions">
              <Button variant="outline" size="sm" onClick={onClose}>
                取消
              </Button>
              <Button
                variant="primary"
                size="sm"
                className={confirmed ? 'bg-[#15803d] text-white hover:bg-[#15803d]' : undefined}
                disabled={status !== 'ready' || searching || !picked}
                onClick={handleConfirm}
              >
                {confirmed ? (
                  <>
                    <Check className="size-3.5" strokeWidth={2.4} aria-hidden="true" />
                    <span>已选定</span>
                  </>
                ) : (
                  <span>{request.confirmLabel || '确认地点'}</span>
                )}
              </Button>
            </div>
          </div>
        ) : undefined
      }
    >
      {request && (
        <div className="sw-lp-modal-stack">
          {request.gateBannerText && (
            <BeAlert variant="warning">{request.gateBannerText}</BeAlert>
          )}

          {/* Full-Bleed Map Viewport: Top-Left Floating Search + Top-Right Icon Layer Switcher */}
          <div className="sw-lp-map-frame" data-map-style={getMapStyle(tileSource)}>
            <div
              ref={mapContainerRef}
              className="sw-lp-map-canvas"
              tabIndex={0}
              role="application"
              aria-label="可自由拖动浏览的选点地图，点击地图落点或拖动图钉调整位置"
              onKeyDown={handleMapKeyDown}
            />

            {/* Top-Left Floating Search Capsule + On-Demand Candidate Card */}
            <div
              ref={searchWrapRef}
              className="sw-lp-float-search"
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && resultsOpen) {
                  e.preventDefault();
                  e.stopPropagation();
                  setResultsOpen(false);
                  setHoveredIdx(null);
                  setActiveKeyIdx(-1);
                  searchInputRef.current?.focus();
                  return;
                }
                if (resultsOpen && results.length > 0) {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setActiveKeyIdx((prev) => (prev + 1) % results.length);
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setActiveKeyIdx((prev) => (prev <= 0 ? results.length - 1 : prev - 1));
                  }
                }
              }}
            >
              <form
                className="sw-lp-search-bar"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (resultsOpen && activeKeyIdx >= 0 && results[activeKeyIdx]) {
                    selectPresetLocation(results[activeKeyIdx], 16);
                    return;
                  }
                  executeSearch(query, false);
                }}
              >
                <span className="sw-lp-search-icon" aria-hidden="true">
                  {searching ? (
                    <span className="sw-lp-spinner sw-lp-spinner--dark" />
                  ) : (
                    <Search className="size-4" strokeWidth={1.75} />
                  )}
                </span>
                <input
                  ref={searchInputRef}
                  type="text"
                  className="sw-lp-search-input"
                  value={query}
                  aria-label="搜索地点、店名或地址"
                  placeholder="搜索地点、店名或地址…"
                  onFocus={() => {
                    if (results.length > 0 || searchHint) setResultsOpen(true);
                  }}
                  onCompositionStart={() => {
                    isComposingRef.current = true;
                  }}
                  onCompositionEnd={(e) => {
                    isComposingRef.current = false;
                    scheduleDebouncedSearch((e.target as HTMLInputElement).value);
                  }}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    setQuery(nextVal);
                    if (!isComposingRef.current) {
                      scheduleDebouncedSearch(nextVal);
                    }
                  }}
                />
                {query && (
                  <Tooltip content="清空搜索" openOnTap={false}>
                    <button
                      type="button"
                      className="sw-lp-search-clear"
                      aria-label="清空搜索"
                      onClick={() => {
                        if (debounceTimerRef.current !== null) {
                          window.clearTimeout(debounceTimerRef.current);
                          debounceTimerRef.current = null;
                        }
                        setQuery('');
                        setResults([]);
                        setSearchHint('');
                        setSearchTone('neutral');
                        setCanRetrySearch(false);
                        setResultsOpen(false);
                        setHoveredIdx(null);
                        setActiveKeyIdx(-1);
                        requestAnimationFrame(() => searchInputRef.current?.focus());
                      }}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                )}
              </form>

              {resultsOpen && (searching || results.length > 0 || searchHint) && (
                <div className="sw-lp-float-results" role="listbox" aria-label="候选地点">
                  {searching ? (
                    <div className="sw-lp-results-empty">
                      <span className="sw-lp-spinner sw-lp-spinner--dark" aria-hidden="true" />
                      <span>正在搜索…</span>
                    </div>
                  ) : results.length === 0 ? (
                    <div
                      className="sw-lp-results-empty"
                      data-tone={searchTone}
                      role={searchTone === 'error' ? 'alert' : 'status'}
                    >
                      <span>{searchHint}</span>
                      <span className="sw-lp-results-empty-actions">
                        {canRetrySearch && (
                          <button
                            type="button"
                            className="sw-lp-retry-btn"
                            onClick={() => executeSearch(query, false)}
                          >
                            重试
                          </button>
                        )}
                        {!searchValidationErr && query.trim() && (
                          <button
                            type="button"
                            className="sw-lp-alt-provider-btn"
                            onClick={handleSwitchAlternateProviderAndSearch}
                          >
                            改用 {altProviderLabel} 搜索
                          </button>
                        )}
                      </span>
                    </div>
                  ) : (
                    results.map((r, idx) => {
                      const isSel = Boolean(
                        picked && haversineMeters(picked.lat, picked.lng, r.lat, r.lng) < 4,
                      );
                      const isHot = hoveredIdx === idx || activeKeyIdx === idx;
                      const distStr = formatCompactDistance(r.distanceMeters);
                      return (
                        <button
                          key={`${r.placeId}_${idx}`}
                          type="button"
                          role="option"
                          aria-selected={isSel}
                          className="sw-lp-result-item"
                          data-hot={isHot ? 'true' : undefined}
                          onMouseEnter={() => setHoveredIdx(idx)}
                          onMouseLeave={() =>
                            setHoveredIdx((prev) => (prev === idx ? null : prev))
                          }
                          onClick={() => selectPresetLocation(r, 16)}
                        >
                          <span
                            className="sw-lp-result-num tabular-nums"
                            data-hot={isHot ? 'true' : undefined}
                            aria-hidden="true"
                          >
                            {idx + 1}
                          </span>
                          <span className="sw-lp-result-text">
                            <strong className="sw-lp-result-name">{r.name}</strong>
                            <span className="sw-lp-result-addr tabular-nums">
                              <span className="truncate">
                                {r.address || `${r.lat.toFixed(5)}, ${r.lng.toFixed(5)}`}
                              </span>
                              {distStr && (
                                <span className="sw-lp-result-dist">{distStr}</span>
                              )}
                            </span>
                          </span>
                          {isSel && (
                            <Check
                              className="size-3.5 shrink-0 text-foreground mt-1"
                              strokeWidth={2.3}
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })
                  )}
                </div>
              )}
            </div>

            {/* Quiet Error Pill (Tile failure or GPS denial) */}
            {geoHint && (
              <div className="sw-lp-tile-pill sw-lp-tile-pill--warn" role="status">
                <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{geoHint}</span>
              </div>
            )}
            {!geoHint && tileHealth === 'error' && (
              <div className="sw-lp-tile-pill sw-lp-tile-pill--warn" role="alert">
                <AlertCircle className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{getMapTileSource(tileSource).shortLabel} 地图暂不可用</span>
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
                  <span>换用 {altProviderLabel}</span>
                </button>
              </div>
            )}

            {/* Top-Right Single Icon-Only Layer & Provider Switcher */}
            <div className="sw-lp-layer-ctrl">
              <MapSourceSwitcher
                sourceId={tileSource}
                onChange={handleManualTileSourceChange}
              />
            </div>

            {/* Bottom-Center Contextual Pill: Empty Drop Prompt or Return-to-Pin Pill when panned away */}
            {showEmptyDropHint && (
              <div className="sw-lp-floating-pill sw-lp-floating-pill--hint" aria-hidden="true">
                <MapPin className="size-3.5" strokeWidth={1.85} />
                <span>点击地图任意位置落点</span>
              </div>
            )}
            {showReturnToPinPill && picked && (
              <button
                type="button"
                className="sw-lp-floating-pill sw-lp-floating-pill--action"
                aria-label={`回到已选点：${picked.name}`}
                onClick={handleFocusPickedPin}
              >
                <span className="sw-lp-pill-pin-dot" aria-hidden="true" />
                <span className="sw-lp-pill-label">回到已选点</span>
                <span className="sw-lp-pill-sep" aria-hidden="true">·</span>
                <span className="sw-lp-pill-name">{picked.name}</span>
              </button>
            )}

            {/* Bottom-Right Floating Zoom + Circular Recenter Button */}
            <div className="sw-lp-fab-stack">
              <div className="sw-lp-zoom-pill" role="group" aria-label="缩放地图">
                <Tooltip content="放大地图" openOnTap={false}>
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
                <Tooltip content="缩小地图" openOnTap={false}>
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

              <Tooltip content="定位到当前位置" openOnTap={false}>
                <button
                  type="button"
                  className="sw-lp-recenter-fab"
                  aria-label="定位到当前位置"
                  disabled={geoLocating}
                  onClick={handleGpsLocate}
                >
                  {geoLocating ? (
                    <span className="sw-lp-spinner sw-lp-spinner--dark" aria-hidden="true" />
                  ) : (
                    <LocateFixed className="size-3.5" aria-hidden="true" />
                  )}
                </button>
              </Tooltip>

              <Tooltip
                content={
                  request.initialLoc
                    ? '回到原位置'
                    : picked
                      ? '居中到已选点'
                      : '回到默认区域'
                }
                openOnTap={false}
              >
                <button
                  type="button"
                  className="sw-lp-recenter-fab"
                  aria-label={
                    request.initialLoc
                      ? '回到原位置'
                      : picked
                        ? '居中到已选点'
                        : '回到默认区域'
                  }
                  onClick={handleRecenter}
                >
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          </div>

          {/* Selected Location Inset Strip (Pure Location Selection — Plan A) */}
          <div className="sw-lp-place-card" aria-live="polite">
            {picked ? (
              <Tooltip content="居中显示已选点" openOnTap={false}>
                <button
                  type="button"
                  className="sw-lp-place-card-icon"
                  aria-label="居中显示已选点"
                  onClick={handleFocusPickedPin}
                >
                  <MapPin className="size-4" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </Tooltip>
            ) : (
              <span className="sw-lp-place-card-icon" aria-hidden="true">
                <MapPin className="size-4" strokeWidth={1.75} />
              </span>
            )}

            <div className="sw-lp-place-card-body">
              {editingName && picked ? (
                <div
                  ref={nameEditRowRef}
                  className="sw-lp-name-edit-row"
                  onBlur={(e) => {
                    if (nameEditRowRef.current?.contains(e.relatedTarget as Node | null)) return;
                    commitNameEdit();
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setEditingName(false);
                    }
                  }}
                >
                  <input
                    ref={nameInputRef}
                    type="text"
                    className="sw-lp-name-input"
                    value={nameDraft}
                    aria-label="自定义地点名称"
                    placeholder="输入地点名称"
                    onChange={(e) => setNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        commitNameEdit();
                      }
                    }}
                  />
                  <Tooltip content="保存名称" openOnTap={false}>
                    <button
                      type="button"
                      className="sw-lp-name-action-btn"
                      aria-label="保存地点名称"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={commitNameEdit}
                    >
                      <Check className="size-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                  <Tooltip content="取消" openOnTap={false}>
                    <button
                      type="button"
                      className="sw-lp-name-action-btn"
                      aria-label="取消修改地点名称"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setEditingName(false)}
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
              ) : (
                <div key={readoutKey} className="sw-lp-readout-inner">
                  {searching ? (
                    <div className="sw-lp-status-line">
                      <span className="sw-lp-locating-dot" aria-hidden="true" />
                      <span>正在搜索地点…</span>
                    </div>
                  ) : status === 'moving' ? (
                    <div className="sw-lp-place-head">
                      <div className="sw-lp-status-line">松手以更新标点位置</div>
                      {dragLiveCoord && (
                        <span className="sw-lp-coord-pill tabular-nums">
                          {dragLiveCoord.lat.toFixed(5)}, {dragLiveCoord.lng.toFixed(5)}
                        </span>
                      )}
                    </div>
                  ) : status === 'locating' ? (
                    <div className="sw-lp-status-line">
                      <span className="sw-lp-locating-dot" aria-hidden="true" />
                      <span>正在解析地址信息…</span>
                    </div>
                  ) : picked ? (
                    <>
                      <div className="sw-lp-place-head">
                        <Tooltip content="修改地点名称" openOnTap={false}>
                          <button
                            type="button"
                            className="sw-lp-place-name-btn"
                            aria-label={`修改地点名称：${picked.name}`}
                            onClick={() => {
                              setNameDraft(picked.name);
                              setEditingName(true);
                            }}
                          >
                            <span className="sw-lp-place-name">{picked.name}</span>
                          </button>
                        </Tooltip>
                        <span className="sw-lp-coord-pill tabular-nums">
                          {picked.lat.toFixed(5)}, {picked.lng.toFixed(5)}
                        </span>
                      </div>
                      <div className="sw-lp-place-meta tabular-nums">
                        {originDistanceLabel && (
                          <>
                            <span className="sw-lp-origin-dist">{originDistanceLabel}</span>
                            <span className="sw-lp-meta-dot" aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="sw-lp-place-addr">
                          {isCoordFallback
                            ? '未解析到具体地址 · 可点击上方名称自定义'
                            : picked.address &&
                                picked.address !==
                                  `${picked.lat.toFixed(5)}, ${picked.lng.toFixed(5)}`
                              ? picked.address
                              : `${picked.lat.toFixed(5)}, ${picked.lng.toFixed(5)}`}
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="sw-lp-status-line">
                      点击地图任意位置落点，或搜索店名、粘贴坐标
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </BeModal>
  );
};
