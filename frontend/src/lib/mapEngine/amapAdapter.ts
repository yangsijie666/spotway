import {
  gcj02ToWgs84Mainland,
  prefersReducedMotion,
  wgs84ToGcj02Mainland,
} from '../../domain/helpers';
import { loadAmapSdk } from './loaders';
import {
  buildMarkerDomContainer,
  computeLatLngBounds,
  isPointInsideBounds,
  normalizeFitPadding,
  parseDashArray,
} from './mercator';
import type {
  FitBoundsOptions,
  LatLng,
  MapStyleId,
  MarkerIconSpec,
  MarkerOptions,
  NativeDriverMountOptions,
  NativeMapDriver,
  NativeMarkerRef,
  NativePolylineRef,
  PolylineOptions,
  ViewTransitionOptions,
} from './types';

/* eslint-disable @typescript-eslint/no-explicit-any */

const AMAP_READY_TIMEOUT_MS = 8500;

function toAmapCoord(pos: LatLng): [number, number] {
  const gcj = wgs84ToGcj02Mainland(pos.lat, pos.lng);
  return [gcj.lng, gcj.lat];
}

function fromAmapLngLat(raw: any): LatLng | null {
  if (!raw) return null;
  let lng: number | null = null;
  let lat: number | null = null;
  if (typeof raw.getLng === 'function' && typeof raw.getLat === 'function') {
    lng = raw.getLng();
    lat = raw.getLat();
  } else if (Array.isArray(raw) && raw.length >= 2) {
    lng = Number(raw[0]);
    lat = Number(raw[1]);
  } else if (typeof raw.lng === 'number' && typeof raw.lat === 'number') {
    lng = raw.lng;
    lat = raw.lat;
  }
  if (lng === null || lat === null || !Number.isFinite(lng) || !Number.isFinite(lat)) {
    return null;
  }
  return gcj02ToWgs84Mainland(lat, lng);
}

function clampZoom(zoom: number, minZoom: number, maxZoom: number): number {
  return Math.max(minZoom, Math.min(maxZoom, zoom));
}

export async function createAmapMapDriver(
  opts: NativeDriverMountOptions,
): Promise<NativeMapDriver> {
  const AMap = (await loadAmapSdk()) as any;
  const minZoom = Math.max(3, opts.minZoom);
  const maxZoom = Math.min(opts.maxZoom, 20);

  opts.container.innerHTML = '';
  const host = document.createElement('div');
  host.className = 'sw-map-native-host sw-map-native-host--amap';
  opts.container.appendChild(host);

  const defaultLayer =
    typeof AMap.createDefaultLayer === 'function' ? AMap.createDefaultLayer() : null;
  const satelliteLayer = AMap.TileLayer?.Satellite ? new AMap.TileLayer.Satellite() : null;
  const roadNetLayer = AMap.TileLayer?.RoadNet ? new AMap.TileLayer.RoadNet() : null;

  const layersForStyle = (style: MapStyleId): any[] | undefined => {
    if (style === 'satellite' && satelliteLayer) {
      return roadNetLayer ? [satelliteLayer, roadNetLayer] : [satelliteLayer];
    }
    return defaultLayer ? [defaultLayer] : undefined;
  };

  const initialLayers = layersForStyle(opts.style);
  const map = new AMap.Map(host, {
    center: toAmapCoord(opts.center),
    zoom: clampZoom(opts.zoom, minZoom, maxZoom),
    zooms: [minZoom, maxZoom],
    viewMode: '2D',
    animateEnable: !prefersReducedMotion(),
    showLabel: true,
    resizeEnable: true,
    ...(initialLayers ? { layers: initialLayers } : {}),
  });

  let disposed = false;
  let readyEmitted = false;
  let lastCenter: LatLng = { ...opts.center };
  let lastZoom = clampZoom(opts.zoom, minZoom, maxZoom);
  let lastMarkerInteractionAt = 0;

  const markMarkerInteraction = () => {
    lastMarkerInteractionAt = performance.now();
  };

  opts.onHealthChange('loading');

  const readyTimeout = window.setTimeout(() => {
    if (!disposed && !readyEmitted) {
      opts.onHealthChange('error', 'timeout');
    }
  }, AMAP_READY_TIMEOUT_MS);

  const syncCenterZoom = () => {
    const c = fromAmapLngLat(map.getCenter?.());
    if (c) lastCenter = c;
    const z = map.getZoom?.();
    if (typeof z === 'number' && Number.isFinite(z)) {
      lastZoom = z;
    }
  };

  const onComplete = () => {
    if (disposed || readyEmitted) return;
    readyEmitted = true;
    window.clearTimeout(readyTimeout);
    opts.onHealthChange('ready');
  };

  const onClick = (ev: any) => {
    if (disposed) return;
    if (performance.now() - lastMarkerInteractionAt < 80) return;
    const pos = fromAmapLngLat(ev?.lnglat);
    if (pos) opts.onClick(pos);
  };

  const onDragStart = () => {
    if (!disposed) opts.onDragStart();
  };

  const onMoveEnd = () => {
    if (disposed) return;
    syncCenterZoom();
    opts.onMoveEnd();
  };

  const onZoomEnd = () => {
    if (disposed) return;
    syncCenterZoom();
    opts.onZoomEnd();
  };

  map.on('complete', onComplete);
  map.on('click', onClick);
  map.on('dragstart', onDragStart);
  map.on('moveend', onMoveEnd);
  map.on('zoomend', onZoomEnd);

  const activeMarkers = new Set<any>();
  const activePolylines = new Set<any>();

  return {
    kind: 'amap',
    getCenter: () => {
      syncCenterZoom();
      return { ...lastCenter };
    },
    getZoom: () => {
      syncCenterZoom();
      return lastZoom;
    },
    getMinZoom: () => minZoom,
    getMaxZoom: () => maxZoom,
    setStyle: (style: MapStyleId) => {
      if (disposed) return;
      const nextLayers = layersForStyle(style);
      if (nextLayers && typeof map.setLayers === 'function') {
        map.setLayers(nextLayers);
      }
    },
    setView: (center: LatLng, zoom: number, viewOpts?: ViewTransitionOptions) => {
      if (disposed) return;
      const targetZoom = clampZoom(zoom, minZoom, maxZoom);
      lastCenter = { ...center };
      lastZoom = targetZoom;
      const immediately = viewOpts?.animate === false;
      map.setZoomAndCenter(targetZoom, toAmapCoord(center), immediately);
    },
    panTo: (center: LatLng, viewOpts?: ViewTransitionOptions) => {
      if (disposed) return;
      lastCenter = { ...center };
      const immediately = viewOpts?.animate === false;
      if (immediately) {
        map.setCenter(toAmapCoord(center), true);
      } else {
        map.panTo(toAmapCoord(center));
      }
    },
    panBy: (dx: number, dy: number) => {
      if (disposed) return;
      // Amap panBy shifts the map canvas by (x, y) where positive values move content right/down;
      // Leaflet panBy([dx, dy]) moves viewport right/down (opposite sign).
      map.panBy(-dx, -dy);
    },
    fitBounds: (points: LatLng[], fitOpts?: FitBoundsOptions) => {
      if (disposed || points.length === 0) return;
      const b = computeLatLngBounds(points);
      const capZoom = Math.min(fitOpts?.maxZoom ?? 16, maxZoom);
      const immediately = fitOpts?.animate === false;
      if (b.isSinglePoint) {
        const target = { lat: b.south, lng: b.west };
        lastCenter = target;
        lastZoom = clampZoom(capZoom, minZoom, maxZoom);
        map.setZoomAndCenter(lastZoom, toAmapCoord(target), immediately);
        return;
      }

      const sw = toAmapCoord({ lat: b.south, lng: b.west });
      const ne = toAmapCoord({ lat: b.north, lng: b.east });
      const pad = normalizeFitPadding(fitOpts);
      const amapBounds = new AMap.Bounds(sw, ne);
      map.setBounds(amapBounds, immediately, [pad.top, pad.right, pad.bottom, pad.left]);
      const curZ = map.getZoom?.();
      if (typeof curZ === 'number' && curZ > capZoom) {
        map.setZoom(capZoom, immediately);
      }
    },
    zoomIn: () => {
      if (disposed) return;
      map.zoomIn();
    },
    zoomOut: () => {
      if (disposed) return;
      map.zoomOut();
    },
    stop: () => {
      // Amap 2.0 interrupts animations automatically on next setCenter/setZoom
    },
    invalidateSize: () => {
      if (disposed) return;
      map.resize?.();
    },
    isLatLngInBounds: (pos: LatLng, padRatio = 0): boolean => {
      const b = map.getBounds?.();
      if (!b) return true;
      const sw = fromAmapLngLat(b.getSouthWest?.());
      const ne = fromAmapLngLat(b.getNorthEast?.());
      if (!sw || !ne) return true;
      return isPointInsideBounds(
        pos,
        { south: sw.lat, west: sw.lng, north: ne.lat, east: ne.lng },
        padRatio,
      );
    },
    createMarker: (markerOpts: MarkerOptions): NativeMarkerRef => {
      const dom = buildMarkerDomContainer({
        icon: markerOpts.icon,
        tooltip: markerOpts.tooltip,
        title: markerOpts.title,
        alt: markerOpts.alt,
        interactive: markerOpts.interactive,
        draggable: markerOpts.draggable,
        opacity: markerOpts.opacity,
      });

      const makeOffset = (icon: MarkerIconSpec) => {
        const [ax, ay] = icon.anchor ?? [0, 0];
        return new AMap.Pixel(-ax, -ay);
      };

      const marker = new AMap.Marker({
        position: toAmapCoord(markerOpts.position),
        content: dom.root,
        offset: makeOffset(markerOpts.icon),
        zIndex: markerOpts.zIndex ?? 100,
        draggable: Boolean(markerOpts.draggable),
        clickable: markerOpts.interactive !== false,
        bubble: markerOpts.interactive === false,
      });

      const handleClick = (e: MouseEvent) => {
        e.stopPropagation();
        markMarkerInteraction();
        markerOpts.onClick?.();
      };
      const handleEnter = () => markerOpts.onMouseEnter?.();
      const handleLeave = () => markerOpts.onMouseLeave?.();

      if (markerOpts.interactive !== false) {
        dom.root.addEventListener('click', handleClick);
        dom.root.addEventListener('mouseenter', handleEnter);
        dom.root.addEventListener('mouseleave', handleLeave);
      }

      if (markerOpts.draggable) {
        marker.on('dragstart', () => {
          markMarkerInteraction();
          const pos = fromAmapLngLat(marker.getPosition?.()) ?? markerOpts.position;
          markerOpts.onDragStart?.(pos);
        });
        marker.on('dragging', () => {
          const pos = fromAmapLngLat(marker.getPosition?.());
          if (pos) markerOpts.onDrag?.(pos);
        });
        marker.on('dragend', () => {
          markMarkerInteraction();
          const pos = fromAmapLngLat(marker.getPosition?.()) ?? markerOpts.position;
          markerOpts.onDragEnd?.(pos);
        });
      }

      map.add(marker);
      activeMarkers.add(marker);

      return {
        setPosition: (pos) => {
          marker.setPosition(toAmapCoord(pos));
        },
        setIcon: (nextIcon) => {
          dom.applyIcon(nextIcon);
          marker.setOffset(makeOffset(nextIcon));
        },
        setZIndex: (z) => {
          marker.setzIndex?.(z);
          marker.setZIndex?.(z);
        },
        setOpacity: (op) => {
          dom.root.style.opacity = String(op);
        },
        setTooltip: (t) => {
          dom.applyTooltip(t);
        },
        getElement: () => dom.root,
        remove: () => {
          dom.root.removeEventListener('click', handleClick);
          dom.root.removeEventListener('mouseenter', handleEnter);
          dom.root.removeEventListener('mouseleave', handleLeave);
          activeMarkers.delete(marker);
          if (!disposed) {
            map.remove(marker);
          }
        },
      };
    },
    createPolyline: (polyOpts: PolylineOptions): NativePolylineRef => {
      const dash = parseDashArray(polyOpts.dashArray);
      const poly = new AMap.Polyline({
        path: polyOpts.path.map(toAmapCoord),
        strokeColor: polyOpts.color,
        strokeWeight: polyOpts.weight,
        strokeOpacity: polyOpts.opacity ?? 0.85,
        strokeStyle: dash ? 'dashed' : 'solid',
        ...(dash ? { strokeDasharray: dash } : {}),
        lineCap: polyOpts.lineCap ?? 'round',
        bubble: true,
        clickable: false,
      });
      map.add(poly);
      activePolylines.add(poly);

      return {
        setPath: (path) => {
          poly.setPath(path.map(toAmapCoord));
        },
        remove: () => {
          activePolylines.delete(poly);
          if (!disposed) {
            map.remove(poly);
          }
        },
      };
    },
    destroy: () => {
      disposed = true;
      window.clearTimeout(readyTimeout);
      map.off('complete', onComplete);
      map.off('click', onClick);
      map.off('dragstart', onDragStart);
      map.off('moveend', onMoveEnd);
      map.off('zoomend', onZoomEnd);
      activeMarkers.clear();
      activePolylines.clear();
      try {
        map.destroy();
      } catch {
        // ignore destroy errors during unmount
      }
      host.remove();
    },
  };
}
