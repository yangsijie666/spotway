import type { MapProviderId } from '../../domain/types';

export type { MapProviderId };
export type MapStyleId = 'standard' | 'satellite';

export type MapTileSourceId =
  | 'google_standard'
  | 'google_satellite'
  | 'amap_standard'
  | 'amap_satellite';

export type MapEngineKind = 'google' | 'amap' | 'fallback';

export type MapHealth = 'loading' | 'ready' | 'error';

export type MapFallbackReason =
  | 'missing_key'
  | 'load_failed'
  | 'auth_failed'
  | 'timeout';

export interface MapEngineStatus {
  health: MapHealth;
  activeEngine: MapEngineKind;
  requestedSource: MapTileSourceId;
  fallbackActive: boolean;
  fallbackReason?: MapFallbackReason;
}

export interface LatLng {
  lat: number;
  lng: number;
}

export interface PixelPoint {
  x: number;
  y: number;
}

export interface MarkerIconSpec {
  html: string;
  className?: string;
  size?: [number, number];
  anchor?: [number, number];
}

export interface MarkerOptions {
  position: LatLng;
  icon: MarkerIconSpec;
  zIndex?: number;
  opacity?: number;
  interactive?: boolean;
  draggable?: boolean;
  title?: string;
  alt?: string;
  tooltip?: string;
  onClick?: () => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onDragStart?: (pos: LatLng) => void;
  onDrag?: (pos: LatLng) => void;
  onDragEnd?: (pos: LatLng) => void;
}

export interface MapMarkerHandle {
  readonly id: string;
  setPosition: (pos: LatLng) => void;
  getPosition: () => LatLng;
  setIcon: (icon: MarkerIconSpec) => void;
  setZIndex: (zIndex: number) => void;
  setOpacity: (opacity: number) => void;
  setTooltip: (tooltip?: string) => void;
  getElement: () => HTMLElement | null;
  remove: () => void;
}

export interface PolylineOptions {
  path: LatLng[];
  color: string;
  weight: number;
  opacity?: number;
  dashArray?: string;
  lineCap?: 'round' | 'butt' | 'square';
}

export interface MapPolylineHandle {
  readonly id: string;
  setPath: (path: LatLng[]) => void;
  remove: () => void;
}

export interface FitBoundsOptions {
  padding?: [number, number];
  paddingTopLeft?: [number, number];
  paddingBottomRight?: [number, number];
  maxZoom?: number;
  animate?: boolean;
}

export interface ViewTransitionOptions {
  animate?: boolean;
  duration?: number;
}

export interface MapViewportEvents {
  click: (pos: LatLng) => void;
  dragstart: () => void;
  moveend: () => void;
  zoomend: () => void;
}

export interface CreateSpotwayMapOptions {
  container: HTMLElement;
  center: LatLng;
  zoom: number;
  minZoom?: number;
  maxZoom?: number;
  sourceId: MapTileSourceId;
  onStatusChange?: (status: MapEngineStatus) => void;
}

/**
 * Engine-agnostic map handle consumed by SpotWay's route map, location picker,
 * and location preview modals. All coordinates crossing this boundary are WGS-84.
 */
export interface MapViewportHandle {
  getCenter: () => LatLng;
  getZoom: () => number;
  getMinZoom: () => number;
  getMaxZoom: () => number;
  setView: (center: LatLng, zoom: number, opts?: ViewTransitionOptions) => void;
  panTo: (center: LatLng, opts?: ViewTransitionOptions) => void;
  panBy: (dx: number, dy: number, opts?: ViewTransitionOptions) => void;
  fitBounds: (points: LatLng[], opts?: FitBoundsOptions) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  stop: () => void;
  invalidateSize: () => void;
  isLatLngInBounds: (pos: LatLng, padRatio?: number) => boolean;
  project: (pos: LatLng, zoom?: number) => PixelPoint;
  unproject: (pt: PixelPoint, zoom?: number) => LatLng;
  addMarker: (opts: MarkerOptions) => MapMarkerHandle;
  addPolyline: (opts: PolylineOptions) => MapPolylineHandle;
  clearOverlays: () => void;
  setSource: (sourceId: MapTileSourceId, opts?: { retry?: boolean }) => void;
  on: <K extends keyof MapViewportEvents>(
    event: K,
    handler: MapViewportEvents[K],
  ) => () => void;
  destroy: () => void;
}

/**
 * Internal driver interface implemented by Google Maps JS, Amap JS 2.0,
 * and Leaflet (Esri World Topo / World Imagery) fallback engines.
 */
export interface NativeMarkerRef {
  setPosition: (pos: LatLng) => void;
  setIcon: (icon: MarkerIconSpec) => void;
  setZIndex: (zIndex: number) => void;
  setOpacity: (opacity: number) => void;
  setTooltip: (tooltip?: string) => void;
  getElement: () => HTMLElement | null;
  remove: () => void;
}

export interface NativePolylineRef {
  setPath: (path: LatLng[]) => void;
  remove: () => void;
}

export interface NativeDriverMountOptions {
  container: HTMLElement;
  center: LatLng;
  zoom: number;
  minZoom: number;
  maxZoom: number;
  style: MapStyleId;
  onHealthChange: (health: MapHealth, reason?: MapFallbackReason) => void;
  onClick: (pos: LatLng) => void;
  onDragStart: () => void;
  onMoveEnd: () => void;
  onZoomEnd: () => void;
}

export interface NativeMapDriver {
  readonly kind: MapEngineKind;
  getCenter: () => LatLng;
  getZoom: () => number;
  getMinZoom: () => number;
  getMaxZoom: () => number;
  setStyle: (style: MapStyleId) => void;
  setView: (center: LatLng, zoom: number, opts?: ViewTransitionOptions) => void;
  panTo: (center: LatLng, opts?: ViewTransitionOptions) => void;
  panBy: (dx: number, dy: number, opts?: ViewTransitionOptions) => void;
  fitBounds: (points: LatLng[], opts?: FitBoundsOptions) => void;
  zoomIn: () => void;
  zoomOut: () => void;
  stop: () => void;
  invalidateSize: () => void;
  isLatLngInBounds: (pos: LatLng, padRatio?: number) => boolean;
  createMarker: (opts: MarkerOptions) => NativeMarkerRef;
  createPolyline: (opts: PolylineOptions) => NativePolylineRef;
  destroy: () => void;
}

export type DriverFactory = (
  kind: MapEngineKind,
  opts: NativeDriverMountOptions,
) => Promise<NativeMapDriver>;
