import L from 'leaflet';
import { isInMainlandChinaOrMacauHK } from '../domain/helpers';
import type { MapProviderId } from '../domain/types';

export type { MapProviderId };
export type MapStyleId = 'standard' | 'satellite';

export type MapTileSourceId =
  | 'google_standard'
  | 'google_satellite'
  | 'amap_standard'
  | 'amap_satellite';

export interface MapTileSource {
  id: MapTileSourceId;
  provider: MapProviderId;
  style: MapStyleId;
  label: string;
  shortLabel: string;
  url: string;
  overlayUrl?: string;
  subdomains?: string[];
  maxZoom: number;
  attribution: string;
}

export const MAP_TILE_SOURCES: readonly MapTileSource[] = [
  {
    id: 'google_standard',
    provider: 'google',
    style: 'standard',
    label: 'Google 地图',
    shortLabel: 'Google',
    url: 'https://mt{s}.google.com/vt/lyrs=m&hl=zh-CN&x={x}&y={y}&z={z}',
    subdomains: ['0', '1', '2', '3'],
    maxZoom: 20,
    attribution: '&copy; Google Maps',
  },
  {
    id: 'google_satellite',
    provider: 'google',
    style: 'satellite',
    label: 'Google 卫星',
    shortLabel: 'Google',
    url: 'https://mt{s}.google.com/vt/lyrs=y&hl=zh-CN&x={x}&y={y}&z={z}',
    subdomains: ['0', '1', '2', '3'],
    maxZoom: 20,
    attribution: '&copy; Google Maps',
  },
  {
    id: 'amap_standard',
    provider: 'amap',
    style: 'standard',
    label: '高德地图',
    shortLabel: '高德',
    url: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}',
    subdomains: ['1', '2', '3', '4'],
    maxZoom: 18,
    attribution: '&copy; 高德地图',
  },
  {
    id: 'amap_satellite',
    provider: 'amap',
    style: 'satellite',
    label: '高德卫星',
    shortLabel: '高德',
    url: 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
    overlayUrl: 'https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}',
    subdomains: ['1', '2', '3', '4'],
    maxZoom: 18,
    attribution: '&copy; 高德地图',
  },
] as const;

export const DEFAULT_MAP_TILE_SOURCE: MapTileSourceId = 'google_standard';

const STORAGE_KEY = 'spotway_map_tile_source_v2';
const LEGACY_STORAGE_KEY = 'spotway_map_tile_source_v1';
const SYNC_EVENT = 'spotway:map-tile-source-change';

function normalizeSourceId(raw: string | null): MapTileSourceId | null {
  if (!raw) return null;
  if (MAP_TILE_SOURCES.some((s) => s.id === raw)) {
    return raw as MapTileSourceId;
  }
  // Seamless migration from v1 tile IDs
  if (raw === 'google_roadmap') return 'google_standard';
  if (raw === 'google_hybrid') return 'google_satellite';
  if (raw === 'amap') return 'amap_standard';
  if (raw === 'arcgis' || raw === 'carto_voyager' || raw === 'osm') return 'google_standard';
  return null;
}

export function getMapTileSource(id: MapTileSourceId): MapTileSource {
  return MAP_TILE_SOURCES.find((s) => s.id === id) ?? MAP_TILE_SOURCES[0];
}

export function getMapProvider(id: MapTileSourceId): MapProviderId {
  return getMapTileSource(id).provider;
}

export function getMapStyle(id: MapTileSourceId): MapStyleId {
  return getMapTileSource(id).style;
}

export function composeMapTileSource(
  provider: MapProviderId,
  style: MapStyleId,
): MapTileSourceId {
  return `${provider}_${style}` as MapTileSourceId;
}

export function getAlternateProviderSource(current: MapTileSourceId): MapTileSourceId {
  const spec = getMapTileSource(current);
  const nextProvider: MapProviderId = spec.provider === 'google' ? 'amap' : 'google';
  return composeMapTileSource(nextProvider, spec.style);
}

export function getNextFallbackSource(
  current: MapTileSourceId,
  tried: ReadonlySet<MapTileSourceId>,
): MapTileSourceId | null {
  const alt = getAlternateProviderSource(current);
  return tried.has(alt) ? null : alt;
}

/**
 * Rough mainland China bounding box check for smart initial provider defaults
 * when the user has not explicitly saved a preference.
 */
export function inferProviderForCoords(lat?: number, lng?: number): MapProviderId {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
    return 'google';
  }
  // Exclude Hong Kong / Macau where Google Maps is standard; Mainland China uses Amap
  const inHkMo = lat >= 22.1 && lat <= 22.58 && lng >= 113.5 && lng <= 114.5;
  if (isInMainlandChinaOrMacauHK(lat, lng) && !inHkMo) {
    return 'amap';
  }
  return 'google';
}

export function hasUserSavedMapTileSource(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return normalizeSourceId(window.localStorage.getItem(STORAGE_KEY)) !== null;
  } catch {
    return false;
  }
}

export function loadSavedMapTileSource(fallbackLat?: number, fallbackLng?: number): MapTileSourceId {
  if (typeof window === 'undefined') return DEFAULT_MAP_TILE_SOURCE;
  try {
    const saved = normalizeSourceId(window.localStorage.getItem(STORAGE_KEY));
    if (saved) return saved;
    const legacy = normalizeSourceId(window.localStorage.getItem(LEGACY_STORAGE_KEY));
    if (legacy) return legacy;
  } catch {
    // ignore storage errors
  }
  if (fallbackLat != null && fallbackLng != null) {
    return composeMapTileSource(inferProviderForCoords(fallbackLat, fallbackLng), 'standard');
  }
  return DEFAULT_MAP_TILE_SOURCE;
}

export function saveMapTileSource(id: MapTileSourceId): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // ignore storage errors
  }
  window.dispatchEvent(new CustomEvent<MapTileSourceId>(SYNC_EVENT, { detail: id }));
}

export function subscribeMapTileSource(
  listener: (nextId: MapTileSourceId) => void,
): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const detail = normalizeSourceId((ev as CustomEvent<string>).detail);
    if (detail) {
      listener(detail);
    }
  };
  window.addEventListener(SYNC_EVENT, handler);
  return () => window.removeEventListener(SYNC_EVENT, handler);
}

export type TileHealth = 'loading' | 'ready' | 'error';

export interface AttachedTileLayerHandle {
  layer: L.TileLayer;
  cleanup: () => void;
}

/**
 * Attaches a Leaflet TileLayer (plus optional hybrid label overlay for Amap satellite)
 * with lightweight load/error telemetry.
 */
export function attachManagedTileLayer(
  map: L.Map,
  sourceId: MapTileSourceId,
  onHealthChange?: (health: TileHealth) => void,
): AttachedTileLayerHandle {
  const spec = getMapTileSource(sourceId);
  let loadedCount = 0;
  let errorCount = 0;
  let disposed = false;

  onHealthChange?.('loading');

  const layer = L.tileLayer(spec.url, {
    maxZoom: spec.maxZoom,
    subdomains: spec.subdomains ?? 'abc',
  });

  const overlayLayer = spec.overlayUrl
    ? L.tileLayer(spec.overlayUrl, {
        maxZoom: spec.maxZoom,
        subdomains: spec.subdomains ?? 'abc',
      })
    : null;

  const timeoutId = window.setTimeout(() => {
    if (!disposed && loadedCount === 0) {
      onHealthChange?.('error');
    }
  }, 7500);

  const onTileLoad = () => {
    if (disposed) return;
    loadedCount += 1;
    if (loadedCount === 1) {
      window.clearTimeout(timeoutId);
      onHealthChange?.('ready');
    }
  };

  const onTileError = () => {
    if (disposed) return;
    errorCount += 1;
    if (loadedCount === 0 && errorCount >= 6) {
      window.clearTimeout(timeoutId);
      onHealthChange?.('error');
    }
  };

  layer.on('tileload', onTileLoad);
  layer.on('tileerror', onTileError);
  layer.addTo(map);
  overlayLayer?.addTo(map);

  map.setMaxZoom(spec.maxZoom);
  if (map.getZoom() > spec.maxZoom) {
    map.setZoom(spec.maxZoom, { animate: false });
  }

  return {
    layer,
    cleanup: () => {
      disposed = true;
      window.clearTimeout(timeoutId);
      layer.off('tileload', onTileLoad);
      layer.off('tileerror', onTileError);
      if (map.hasLayer(layer)) {
        map.removeLayer(layer);
      }
      if (overlayLayer && map.hasLayer(overlayLayer)) {
        map.removeLayer(overlayLayer);
      }
    },
  };
}
