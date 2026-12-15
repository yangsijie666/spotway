import L from 'leaflet';
import { buildMarkerDomContainer } from './mercator';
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

export interface FallbackTileSpec {
  url: string;
  subdomains?: string[];
  maxZoom: number;
  attribution: string;
}

/**
 * Compliant open-access XYZ tile fallback used strictly when official Google Maps JS API
 * or Amap JS API 2.0 is unconfigured, blocked by network/proxy, or hits quota/auth failure.
 */
export const FALLBACK_TILE_SPECS: Record<MapStyleId, FallbackTileSpec> = {
  standard: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 19,
    attribution: '&copy; Esri',
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxZoom: 19,
    attribution: '&copy; Esri',
  },
};

const FALLBACK_TILE_TIMEOUT_MS = 7500;

export async function createLeafletFallbackDriver(
  opts: NativeDriverMountOptions,
): Promise<NativeMapDriver> {
  opts.container.innerHTML = '';
  const host = document.createElement('div');
  host.className = 'sw-map-native-host sw-map-native-host--fallback';
  opts.container.appendChild(host);

  const map = L.map(host, {
    zoomControl: false,
    attributionControl: false,
    minZoom: opts.minZoom,
    maxZoom: opts.maxZoom,
  }).setView([opts.center.lat, opts.center.lng], opts.zoom);

  const attr = L.control.attribution({ position: 'bottomleft', prefix: false });
  attr.addTo(map);

  let disposed = false;
  let activeTileLayer: L.TileLayer | null = null;
  let tileTimeoutId: number | null = null;

  const clearTileLayer = () => {
    if (tileTimeoutId !== null) {
      window.clearTimeout(tileTimeoutId);
      tileTimeoutId = null;
    }
    if (activeTileLayer) {
      activeTileLayer.off();
      if (map.hasLayer(activeTileLayer)) {
        map.removeLayer(activeTileLayer);
      }
      activeTileLayer = null;
    }
  };

  const attachStyleLayer = (style: MapStyleId) => {
    clearTileLayer();
    if (disposed) return;
    const spec = FALLBACK_TILE_SPECS[style];
    (attr as unknown as { _attributions: Record<string, number> })._attributions = {};
    attr.addAttribution(spec.attribution);

    let loadedCount = 0;
    let errorCount = 0;
    opts.onHealthChange('loading');

    const layer = L.tileLayer(spec.url, {
      maxZoom: spec.maxZoom,
      subdomains: spec.subdomains ?? 'abc',
    });

    tileTimeoutId = window.setTimeout(() => {
      if (!disposed && loadedCount === 0) {
        opts.onHealthChange('error', 'timeout');
      }
    }, FALLBACK_TILE_TIMEOUT_MS);

    layer.on('tileload', () => {
      if (disposed) return;
      loadedCount += 1;
      if (loadedCount === 1) {
        if (tileTimeoutId !== null) {
          window.clearTimeout(tileTimeoutId);
          tileTimeoutId = null;
        }
        opts.onHealthChange('ready');
      }
    });

    layer.on('tileerror', () => {
      if (disposed) return;
      errorCount += 1;
      if (loadedCount === 0 && errorCount >= 6) {
        if (tileTimeoutId !== null) {
          window.clearTimeout(tileTimeoutId);
          tileTimeoutId = null;
        }
        opts.onHealthChange('error', 'load_failed');
      }
    });

    layer.addTo(map);
    activeTileLayer = layer;
    const cappedMax = Math.min(opts.maxZoom, spec.maxZoom);
    map.setMaxZoom(cappedMax);
    if (map.getZoom() > cappedMax) {
      map.setZoom(cappedMax, { animate: false });
    }
  };

  map.on('click', (ev: L.LeafletMouseEvent) => {
    if (!disposed) {
      opts.onClick({ lat: ev.latlng.lat, lng: ev.latlng.lng });
    }
  });
  map.on('dragstart', () => {
    if (!disposed) opts.onDragStart();
  });
  map.on('moveend', () => {
    if (!disposed) opts.onMoveEnd();
  });
  map.on('zoomend', () => {
    if (!disposed) opts.onZoomEnd();
  });

  attachStyleLayer(opts.style);
  map.invalidateSize();

  const makeLeafletDivIcon = (
    domRoot: HTMLElement,
    iconSpec: MarkerIconSpec,
  ): L.DivIcon =>
    L.divIcon({
      className: 'sw-map-leaflet-marker-shell',
      html: domRoot,
      iconSize: iconSpec.size ?? [0, 0],
      iconAnchor: iconSpec.anchor ?? [0, 0],
    });

  return {
    kind: 'fallback',
    getCenter: () => {
      const c = map.getCenter();
      return { lat: c.lat, lng: c.lng };
    },
    getZoom: () => map.getZoom(),
    getMinZoom: () => map.getMinZoom(),
    getMaxZoom: () => map.getMaxZoom(),
    setStyle: (style: MapStyleId) => {
      attachStyleLayer(style);
    },
    setView: (center: LatLng, zoom: number, viewOpts?: ViewTransitionOptions) => {
      if (disposed) return;
      map.setView([center.lat, center.lng], zoom, {
        animate: viewOpts?.animate ?? true,
        duration: viewOpts?.duration,
      });
    },
    panTo: (center: LatLng, viewOpts?: ViewTransitionOptions) => {
      if (disposed) return;
      map.panTo([center.lat, center.lng], {
        animate: viewOpts?.animate ?? true,
        duration: viewOpts?.duration,
        easeLinearity: 0.25,
      });
    },
    panBy: (dx: number, dy: number, viewOpts?: ViewTransitionOptions) => {
      if (disposed) return;
      map.panBy([dx, dy], {
        animate: viewOpts?.animate ?? true,
        duration: viewOpts?.duration,
      });
    },
    fitBounds: (points: LatLng[], fitOpts?: FitBoundsOptions) => {
      if (disposed || points.length === 0) return;
      const bounds = L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number]));
      const leafletOpts: L.FitBoundsOptions = {
        maxZoom: fitOpts?.maxZoom,
        animate: fitOpts?.animate,
      };
      if (fitOpts?.paddingTopLeft) leafletOpts.paddingTopLeft = fitOpts.paddingTopLeft;
      if (fitOpts?.paddingBottomRight) leafletOpts.paddingBottomRight = fitOpts.paddingBottomRight;
      if (fitOpts?.padding) leafletOpts.padding = fitOpts.padding;
      map.fitBounds(bounds, leafletOpts);
    },
    zoomIn: () => {
      if (!disposed) map.zoomIn();
    },
    zoomOut: () => {
      if (!disposed) map.zoomOut();
    },
    stop: () => {
      if (!disposed) map.stop();
    },
    invalidateSize: () => {
      if (!disposed) map.invalidateSize();
    },
    isLatLngInBounds: (pos: LatLng, padRatio = 0): boolean => {
      const bounds = map.getBounds();
      const target = padRatio !== 0 ? bounds.pad(padRatio) : bounds;
      return target.contains([pos.lat, pos.lng]);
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

      const marker = L.marker([markerOpts.position.lat, markerOpts.position.lng], {
        icon: makeLeafletDivIcon(dom.root, markerOpts.icon),
        draggable: Boolean(markerOpts.draggable),
        autoPan: Boolean(markerOpts.draggable),
        autoPanPadding: markerOpts.draggable ? [48, 48] : undefined,
        interactive: markerOpts.interactive !== false,
        zIndexOffset: markerOpts.zIndex ?? 0,
        opacity: markerOpts.opacity ?? 1,
        alt: markerOpts.alt ?? '',
        title: markerOpts.title ?? '',
      }).addTo(map);

      if (markerOpts.interactive !== false) {
        marker.on('click', (ev) => {
          L.DomEvent.stopPropagation(ev);
          markerOpts.onClick?.();
        });
        marker.on('mouseover', () => markerOpts.onMouseEnter?.());
        marker.on('mouseout', () => markerOpts.onMouseLeave?.());
      }

      if (markerOpts.draggable) {
        marker.on('dragstart', () => {
          const ll = marker.getLatLng();
          markerOpts.onDragStart?.({ lat: ll.lat, lng: ll.lng });
        });
        marker.on('drag', () => {
          const ll = marker.getLatLng();
          markerOpts.onDrag?.({ lat: ll.lat, lng: ll.lng });
        });
        marker.on('dragend', () => {
          const ll = marker.getLatLng();
          markerOpts.onDragEnd?.({ lat: ll.lat, lng: ll.lng });
        });
      }

      return {
        setPosition: (pos) => {
          marker.setLatLng([pos.lat, pos.lng]);
        },
        setIcon: (nextIcon) => {
          dom.applyIcon(nextIcon);
          marker.setIcon(makeLeafletDivIcon(dom.root, nextIcon));
        },
        setZIndex: (z) => {
          marker.setZIndexOffset(z);
        },
        setOpacity: (op) => {
          dom.root.style.opacity = String(op);
          marker.setOpacity(op);
        },
        setTooltip: (t) => {
          dom.applyTooltip(t);
        },
        getElement: () => marker.getElement() ?? dom.root,
        remove: () => {
          if (map.hasLayer(marker)) {
            map.removeLayer(marker);
          }
        },
      };
    },
    createPolyline: (polyOpts: PolylineOptions): NativePolylineRef => {
      const poly = L.polyline(
        polyOpts.path.map((p) => [p.lat, p.lng] as [number, number]),
        {
          color: polyOpts.color,
          weight: polyOpts.weight,
          opacity: polyOpts.opacity ?? 0.85,
          dashArray: polyOpts.dashArray,
          lineCap: polyOpts.lineCap,
          interactive: false,
        },
      ).addTo(map);

      return {
        setPath: (path) => {
          poly.setLatLngs(path.map((p) => [p.lat, p.lng] as [number, number]));
        },
        remove: () => {
          if (map.hasLayer(poly)) {
            map.removeLayer(poly);
          }
        },
      };
    },
    destroy: () => {
      disposed = true;
      clearTileLayer();
      map.stop();
      map.off();
      map.remove();
      host.remove();
    },
  };
}
