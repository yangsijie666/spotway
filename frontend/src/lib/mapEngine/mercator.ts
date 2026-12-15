import type { FitBoundsOptions, LatLng, MarkerIconSpec, PixelPoint } from './types';

const TILE_SIZE = 256;
const MAX_MERCATOR_LAT = 85.05112877980659;

function clampLat(lat: number): number {
  return Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, lat));
}

/**
 * Standard EPSG:3857 Web Mercator pixel projection (identical to Leaflet's `map.project`).
 * Used for synchronous, engine-agnostic pixel offsets (spiderfy, peek card offset, Shift+Arrow).
 */
export function projectLatLng(pos: LatLng, zoom: number): PixelPoint {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const clamped = clampLat(pos.lat);
  const rad = (clamped * Math.PI) / 180;
  const x = ((pos.lng + 180) / 360) * scale;
  const y =
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * scale;
  return { x, y };
}

/**
 * Inverse EPSG:3857 Web Mercator projection (identical to Leaflet's `map.unproject`).
 */
export function unprojectPoint(pt: PixelPoint, zoom: number): LatLng {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lng = (pt.x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * pt.y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lng };
}

export function parseDashArray(dashArray?: string): number[] | undefined {
  if (!dashArray) return undefined;
  const nums = dashArray
    .split(/[\s,]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n >= 0);
  return nums.length > 0 ? nums : undefined;
}

export interface NormalizedPadding {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function normalizeFitPadding(opts?: FitBoundsOptions): NormalizedPadding {
  if (!opts) return { top: 48, right: 48, bottom: 48, left: 48 };
  if (opts.paddingTopLeft || opts.paddingBottomRight) {
    const [left = 48, top = 48] = opts.paddingTopLeft ?? [];
    const [right = 48, bottom = 48] = opts.paddingBottomRight ?? [];
    return { top, right, bottom, left };
  }
  if (opts.padding) {
    const [x, y] = opts.padding;
    return { top: y, right: x, bottom: y, left: x };
  }
  return { top: 48, right: 48, bottom: 48, left: 48 };
}

export function computeLatLngBounds(points: LatLng[]): {
  south: number;
  west: number;
  north: number;
  east: number;
  isSinglePoint: boolean;
} {
  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;
  for (const pt of points) {
    if (pt.lat < south) south = pt.lat;
    if (pt.lat > north) north = pt.lat;
    if (pt.lng < west) west = pt.lng;
    if (pt.lng > east) east = pt.lng;
  }
  const isSinglePoint =
    Math.abs(north - south) < 1e-6 && Math.abs(east - west) < 1e-6;
  return { south, west, north, east, isSinglePoint };
}

/**
 * Checks whether `pos` falls inside a geographic bounding box shrunk by `padRatio`
 * (matching Leaflet's `bounds.pad(-0.04).contains(...)`).
 */
export function isPointInsideBounds(
  pos: LatLng,
  bounds: { south: number; west: number; north: number; east: number },
  padRatio = 0,
): boolean {
  const latSpan = bounds.north - bounds.south;
  const lngSpan = bounds.east - bounds.west;
  const minLat = bounds.south - latSpan * padRatio;
  const maxLat = bounds.north + latSpan * padRatio;
  const minLng = bounds.west - lngSpan * padRatio;
  const maxLng = bounds.east + lngSpan * padRatio;
  return (
    pos.lat >= minLat &&
    pos.lat <= maxLat &&
    pos.lng >= minLng &&
    pos.lng <= maxLng
  );
}

/**
 * Builds a uniform DOM container for custom HTML markers used across Google OverlayView
 * and Amap Marker, preserving exact anchor alignment and pure-CSS hover tooltips.
 */
export function buildMarkerDomContainer(opts: {
  icon: MarkerIconSpec;
  tooltip?: string;
  title?: string;
  alt?: string;
  interactive?: boolean;
  draggable?: boolean;
  opacity?: number;
}): {
  root: HTMLDivElement;
  body: HTMLDivElement;
  tooltipEl: HTMLDivElement;
  applyIcon: (next: MarkerIconSpec) => void;
  applyTooltip: (next?: string) => void;
} {
  const root = document.createElement('div');
  root.className = 'sw-map-marker-root';
  if (opts.interactive === false) {
    root.style.pointerEvents = 'none';
  } else {
    root.style.pointerEvents = 'auto';
    root.style.cursor = opts.draggable ? 'grab' : 'pointer';
  }
  if (opts.draggable) {
    root.style.touchAction = 'none';
    root.style.userSelect = 'none';
  }
  if (opts.opacity !== undefined) {
    root.style.opacity = String(opts.opacity);
  }
  if (opts.title) {
    root.title = opts.title;
  }
  if (opts.alt) {
    root.setAttribute('aria-label', opts.alt);
  }

  const body = document.createElement('div');
  body.className = 'sw-map-marker-body';
  root.appendChild(body);

  const tooltipEl = document.createElement('div');
  tooltipEl.className = 'sw-map-custom-tooltip';
  tooltipEl.setAttribute('role', 'tooltip');
  root.appendChild(tooltipEl);

  const applyIcon = (next: MarkerIconSpec) => {
    body.className = next.className
      ? `sw-map-marker-body ${next.className}`
      : 'sw-map-marker-body';
    body.innerHTML = next.html;
    if (next.size && next.size[0] > 0 && next.size[1] > 0) {
      root.style.width = `${next.size[0]}px`;
      root.style.height = `${next.size[1]}px`;
    } else {
      root.style.width = '';
      root.style.height = '';
    }
  };

  const applyTooltip = (next?: string) => {
    const trimmed = next?.trim() ?? '';
    tooltipEl.textContent = trimmed;
    if (trimmed) {
      root.setAttribute('data-has-tooltip', 'true');
    } else {
      root.removeAttribute('data-has-tooltip');
    }
  };

  applyIcon(opts.icon);
  applyTooltip(opts.tooltip);

  return { root, body, tooltipEl, applyIcon, applyTooltip };
}
