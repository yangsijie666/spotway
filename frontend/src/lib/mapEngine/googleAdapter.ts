import { getMapRuntimeConfig, loadGoogleMapsSdk, subscribeGoogleAuthFailure } from './loaders';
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

const TILE_READY_TIMEOUT_MS = 8500;

function toGoogleMapTypeId(style: MapStyleId): string {
  return style === 'satellite' ? 'hybrid' : 'roadmap';
}

function clampZoom(zoom: number, minZoom: number, maxZoom: number): number {
  return Math.max(minZoom, Math.min(maxZoom, zoom));
}

function buildGooglePolylineOptions(
  gmaps: any,
  opts: PolylineOptions,
): Record<string, any> {
  const path = opts.path.map((p) => ({ lat: p.lat, lng: p.lng }));
  const opacity = opts.opacity ?? 0.85;
  const dash = parseDashArray(opts.dashArray);

  if (!dash) {
    return {
      path,
      strokeColor: opts.color,
      strokeWeight: opts.weight,
      strokeOpacity: opacity,
      clickable: false,
      geodesic: false,
    };
  }

  const dashLen = dash[0] ?? 4;
  const gapLen = dash[1] ?? dashLen;
  const isDot = dashLen <= 2 && opts.lineCap === 'round';
  const symbol = isDot
    ? {
        path: gmaps.SymbolPath?.CIRCLE ?? 0,
        fillColor: opts.color,
        fillOpacity: opacity,
        strokeColor: opts.color,
        strokeOpacity: 0,
        strokeWeight: 0,
        scale: Math.max(1.5, opts.weight * 0.52),
      }
    : {
        path: 'M 0,-1 0,1',
        strokeColor: opts.color,
        strokeOpacity: opacity,
        strokeWeight: opts.weight,
        scale: Math.max(1.5, dashLen / 2.2),
      };

  return {
    path,
    strokeOpacity: 0,
    clickable: false,
    geodesic: false,
    icons: [
      {
        icon: symbol,
        offset: '0',
        repeat: `${Math.max(8, Math.round(dashLen + gapLen + 2))}px`,
      },
    ],
  };
}

export async function createGoogleMapDriver(
  opts: NativeDriverMountOptions,
): Promise<NativeMapDriver> {
  const gmaps = (await loadGoogleMapsSdk()) as any;
  const cfg = getMapRuntimeConfig();
  const minZoom = opts.minZoom;
  const maxZoom = Math.min(opts.maxZoom, 21);

  opts.container.innerHTML = '';
  const host = document.createElement('div');
  host.className = 'sw-map-native-host sw-map-native-host--google';
  opts.container.appendChild(host);

  const mapOptions: Record<string, any> = {
    center: { lat: opts.center.lat, lng: opts.center.lng },
    zoom: clampZoom(opts.zoom, minZoom, maxZoom),
    minZoom,
    maxZoom,
    mapTypeId: toGoogleMapTypeId(opts.style),
    disableDefaultUI: true,
    clickableIcons: false,
    gestureHandling: 'greedy',
    keyboardShortcuts: false,
    fullscreenControl: false,
    streetViewControl: false,
    mapTypeControl: false,
    zoomControl: false,
    scaleControl: false,
    rotateControl: false,
  };
  if (cfg.googleMapId) {
    mapOptions.mapId = cfg.googleMapId;
  }

  const map = new gmaps.Map(host, mapOptions);

  let disposed = false;
  let lastCenter: LatLng = { ...opts.center };
  let lastZoom = clampZoom(opts.zoom, minZoom, maxZoom);
  let readyEmitted = false;
  let lastMarkerInteractionAt = 0;
  let fitBoundsClampListener: any = null;

  const markMarkerInteraction = () => {
    lastMarkerInteractionAt = performance.now();
  };

  opts.onHealthChange('loading');

  const tileTimeout = window.setTimeout(() => {
    if (!disposed && !readyEmitted) {
      opts.onHealthChange('error', 'timeout');
    }
  }, TILE_READY_TIMEOUT_MS);

  const unsubAuth = subscribeGoogleAuthFailure(() => {
    if (disposed) return;
    window.clearTimeout(tileTimeout);
    opts.onHealthChange('error', 'auth_failed');
  });

  // Google Maps JS API emits BillingNotEnabledMapError / OverQuotaMapError by injecting
  // `.gm-err-container` or `.dismissButton` without always invoking `window.gm_authFailure`.
  // When a user's proxy/VPN IP is blocked on `maps.googleapis.com/maps/vt` (HTTP 403),
  // Google also silently renders "抱歉，此处无图像。" / "Sorry, we have no imagery here." tiles
  // with zero loaded `/maps/vt` or `khms` tile images while still firing `tilesloaded`.
  let errorDetected = false;
  let hasEverLoadedRealTile = false;

  const countLoadedRealTiles = (): number => {
    let count = 0;
    const imgs = host.querySelectorAll('img');
    imgs.forEach((img) => {
      const src = img.getAttribute('src') ?? '';
      if (
        img.complete &&
        img.naturalWidth > 0 &&
        /\/maps\/vt|khms\d*\.google/i.test(src)
      ) {
        count += 1;
      }
    });
    return count;
  };

  const countNoImageryTiles = (): number => {
    let count = 0;
    const nodes = host.querySelectorAll('div, span');
    nodes.forEach((el) => {
      if (el.children.length !== 0) return;
      const text = el.textContent ?? '';
      if (/抱歉，此处无图像|Sorry,\s*we have no imagery here/i.test(text)) {
        count += 1;
      }
    });
    return count;
  };

  const detectGoogleErrorDom = () => {
    if (disposed || errorDetected) return;
    if (host.querySelector('.gm-err-container, .dismissButton')) {
      errorDetected = true;
      window.clearTimeout(tileTimeout);
      opts.onHealthChange('error', 'auth_failed');
      return;
    }
    const loadedTiles = countLoadedRealTiles();
    if (loadedTiles > 0) {
      hasEverLoadedRealTile = true;
      return;
    }
    if (!hasEverLoadedRealTile && countNoImageryTiles() >= 4) {
      errorDetected = true;
      window.clearTimeout(tileTimeout);
      opts.onHealthChange('error', 'load_failed');
    }
  };
  const domErrorObserver =
    typeof MutationObserver !== 'undefined'
      ? new MutationObserver(detectGoogleErrorDom)
      : null;
  domErrorObserver?.observe(host, { childList: true, subtree: true });

  const listeners: any[] = [];
  const activeOverlays = new Set<any>();
  const activePolylines = new Set<any>();

  const tilesListener = gmaps.event.addListenerOnce(map, 'tilesloaded', () => {
    if (disposed || errorDetected) return;
    detectGoogleErrorDom();
    if (errorDetected) return;
    readyEmitted = true;
    window.clearTimeout(tileTimeout);
    opts.onHealthChange('ready');
  });
  listeners.push(tilesListener);

  const syncCenterZoom = () => {
    const c = map.getCenter?.();
    if (c && typeof c.lat === 'function' && typeof c.lng === 'function') {
      lastCenter = { lat: c.lat(), lng: c.lng() };
    }
    const z = map.getZoom?.();
    if (typeof z === 'number' && Number.isFinite(z)) {
      lastZoom = z;
    }
  };

  listeners.push(
    gmaps.event.addListener(map, 'click', (ev: any) => {
      if (disposed) return;
      if (performance.now() - lastMarkerInteractionAt < 80) return;
      const ll = ev?.latLng;
      if (ll && typeof ll.lat === 'function' && typeof ll.lng === 'function') {
        opts.onClick({ lat: ll.lat(), lng: ll.lng() });
      }
    }),
  );

  listeners.push(
    gmaps.event.addListener(map, 'dragstart', () => {
      if (!disposed) opts.onDragStart();
    }),
  );

  listeners.push(
    gmaps.event.addListener(map, 'zoom_changed', () => {
      if (disposed) return;
      syncCenterZoom();
      opts.onZoomEnd();
    }),
  );

  listeners.push(
    gmaps.event.addListener(map, 'idle', () => {
      if (disposed) return;
      syncCenterZoom();
      opts.onMoveEnd();
    }),
  );

  const clearFitBoundsClamp = () => {
    if (fitBoundsClampListener) {
      gmaps.event.removeListener(fitBoundsClampListener);
      fitBoundsClampListener = null;
    }
  };

  const OverlayBase = gmaps.OverlayView;

  class SpotwayGoogleOverlayMarker extends OverlayBase {
    private pos: LatLng;
    private iconSpec: MarkerIconSpec;
    private zIndex: number;
    private opacity: number;
    private interactive: boolean;
    private draggable: boolean;
    private dom: ReturnType<typeof buildMarkerDomContainer> | null = null;
    private dragging = false;
    private movedDuringDrag = false;
    private startClientX = 0;
    private startClientY = 0;
    private activePointerId: number | null = null;
    private markerOpts: MarkerOptions;

    constructor(markerOpts: MarkerOptions) {
      super();
      this.markerOpts = markerOpts;
      this.pos = { ...markerOpts.position };
      this.iconSpec = markerOpts.icon;
      this.zIndex = markerOpts.zIndex ?? 0;
      this.opacity = markerOpts.opacity ?? 1;
      this.interactive = markerOpts.interactive !== false;
      this.draggable = Boolean(markerOpts.draggable);
    }

    onAdd(): void {
      const dom = buildMarkerDomContainer({
        icon: this.iconSpec,
        tooltip: this.markerOpts.tooltip,
        title: this.markerOpts.title,
        alt: this.markerOpts.alt,
        interactive: this.interactive,
        draggable: this.draggable,
        opacity: this.opacity,
      });
      dom.root.style.position = 'absolute';
      dom.root.style.zIndex = String(this.zIndex);

      if (this.interactive) {
        dom.root.addEventListener('click', this.handleClick);
        dom.root.addEventListener('mouseenter', this.handleMouseEnter);
        dom.root.addEventListener('mouseleave', this.handleMouseLeave);
      }
      if (this.draggable) {
        dom.root.addEventListener('pointerdown', this.handlePointerDown);
      }

      this.dom = dom;
      const panes = this.getPanes?.();
      const targetPane = this.interactive
        ? panes?.overlayMouseTarget ?? panes?.floatPane ?? panes?.overlayLayer
        : panes?.overlayLayer;
      targetPane?.appendChild(dom.root);
    }

    draw(): void {
      if (!this.dom) return;
      const projection = this.getProjection?.();
      if (!projection) return;
      const px = projection.fromLatLngToDivPixel(
        new gmaps.LatLng(this.pos.lat, this.pos.lng),
      );
      if (!px) return;
      const [ax, ay] = this.iconSpec.anchor ?? [0, 0];
      this.dom.root.style.left = `${Math.round(px.x - ax)}px`;
      this.dom.root.style.top = `${Math.round(px.y - ay)}px`;
      this.dom.root.style.zIndex = String(this.zIndex);
      this.dom.root.style.opacity = String(this.opacity);
    }

    onRemove(): void {
      this.cleanupDragListeners();
      if (this.dom) {
        this.dom.root.removeEventListener('click', this.handleClick);
        this.dom.root.removeEventListener('mouseenter', this.handleMouseEnter);
        this.dom.root.removeEventListener('mouseleave', this.handleMouseLeave);
        this.dom.root.removeEventListener('pointerdown', this.handlePointerDown);
        this.dom.root.remove();
        this.dom = null;
      }
    }

    setPosition(next: LatLng): void {
      this.pos = { ...next };
      this.draw();
    }

    setIcon(next: MarkerIconSpec): void {
      this.iconSpec = next;
      this.dom?.applyIcon(next);
      this.draw();
    }

    setZIndex(next: number): void {
      this.zIndex = next;
      if (this.dom) {
        this.dom.root.style.zIndex = String(next);
      }
    }

    setOpacity(next: number): void {
      this.opacity = next;
      if (this.dom) {
        this.dom.root.style.opacity = String(next);
      }
    }

    setTooltip(next?: string): void {
      this.dom?.applyTooltip(next);
    }

    getElement(): HTMLElement | null {
      return this.dom?.root ?? null;
    }

    private handleClick = (e: MouseEvent) => {
      e.stopPropagation();
      markMarkerInteraction();
      if (this.movedDuringDrag) {
        this.movedDuringDrag = false;
        return;
      }
      this.markerOpts.onClick?.();
    };

    private handleMouseEnter = () => {
      this.markerOpts.onMouseEnter?.();
    };

    private handleMouseLeave = () => {
      this.markerOpts.onMouseLeave?.();
    };

    private handlePointerDown = (e: PointerEvent) => {
      if (e.button !== 0 || !this.dom) return;
      e.preventDefault();
      e.stopPropagation();
      markMarkerInteraction();

      this.dragging = true;
      this.movedDuringDrag = false;
      this.startClientX = e.clientX;
      this.startClientY = e.clientY;
      this.activePointerId = e.pointerId;
      try {
        this.dom.root.setPointerCapture(e.pointerId);
      } catch {
        // ignore pointer capture failure in synthetic environments
      }
      this.dom.root.style.cursor = 'grabbing';
      map.setOptions({ draggable: false });

      window.addEventListener('pointermove', this.handlePointerMove);
      window.addEventListener('pointerup', this.handlePointerUp);
      window.addEventListener('pointercancel', this.handlePointerUp);
    };

    private handlePointerMove = (e: PointerEvent) => {
      if (!this.dragging) return;
      const dx = e.clientX - this.startClientX;
      const dy = e.clientY - this.startClientY;
      if (!this.movedDuringDrag) {
        if (Math.hypot(dx, dy) < 2) return;
        this.movedDuringDrag = true;
        this.markerOpts.onDragStart?.({ ...this.pos });
      }
      this.startClientX = e.clientX;
      this.startClientY = e.clientY;

      const projection = this.getProjection?.();
      if (!projection) return;
      const curPx = projection.fromLatLngToDivPixel(
        new gmaps.LatLng(this.pos.lat, this.pos.lng),
      );
      if (!curPx) return;
      const nextLl = projection.fromDivPixelToLatLng(
        new gmaps.Point(curPx.x + dx, curPx.y + dy),
      );
      if (!nextLl) return;
      this.pos = { lat: nextLl.lat(), lng: nextLl.lng() };
      this.draw();
      this.markerOpts.onDrag?.({ ...this.pos });
    };

    private handlePointerUp = () => {
      if (!this.dragging) return;
      const wasDragged = this.movedDuringDrag;
      this.cleanupDragListeners();
      markMarkerInteraction();
      if (wasDragged) {
        this.markerOpts.onDragEnd?.({ ...this.pos });
      }
    };

    private cleanupDragListeners(): void {
      if (this.dom && this.activePointerId !== null) {
        try {
          this.dom.root.releasePointerCapture(this.activePointerId);
        } catch {
          // ignore
        }
        this.dom.root.style.cursor = this.draggable ? 'grab' : 'pointer';
      }
      this.activePointerId = null;
      if (this.dragging) {
        this.dragging = false;
        if (!disposed) {
          map.setOptions({ draggable: true });
        }
      }
      window.removeEventListener('pointermove', this.handlePointerMove);
      window.removeEventListener('pointerup', this.handlePointerUp);
      window.removeEventListener('pointercancel', this.handlePointerUp);
    }
  }

  return {
    kind: 'google',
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
      map.setMapTypeId(toGoogleMapTypeId(style));
    },
    setView: (center: LatLng, zoom: number, viewOpts?: ViewTransitionOptions) => {
      if (disposed) return;
      clearFitBoundsClamp();
      const targetZoom = clampZoom(zoom, minZoom, maxZoom);
      lastCenter = { ...center };
      lastZoom = targetZoom;
      const animate = viewOpts?.animate !== false;
      if (animate) {
        map.panTo({ lat: center.lat, lng: center.lng });
      } else {
        map.setCenter({ lat: center.lat, lng: center.lng });
      }
      if (map.getZoom() !== targetZoom) {
        map.setZoom(targetZoom);
      }
    },
    panTo: (center: LatLng, viewOpts?: ViewTransitionOptions) => {
      if (disposed) return;
      lastCenter = { ...center };
      if (viewOpts?.animate === false) {
        map.setCenter({ lat: center.lat, lng: center.lng });
      } else {
        map.panTo({ lat: center.lat, lng: center.lng });
      }
    },
    panBy: (dx: number, dy: number) => {
      if (disposed) return;
      map.panBy(dx, dy);
    },
    fitBounds: (points: LatLng[], fitOpts?: FitBoundsOptions) => {
      if (disposed || points.length === 0) return;
      clearFitBoundsClamp();
      const b = computeLatLngBounds(points);
      const capZoom = Math.min(fitOpts?.maxZoom ?? 16, maxZoom);
      if (b.isSinglePoint) {
        const target = { lat: b.south, lng: b.west };
        lastCenter = target;
        lastZoom = clampZoom(capZoom, minZoom, maxZoom);
        if (fitOpts?.animate === false) {
          map.setCenter(target);
        } else {
          map.panTo(target);
        }
        map.setZoom(lastZoom);
        return;
      }

      const pad = normalizeFitPadding(fitOpts);
      fitBoundsClampListener = gmaps.event.addListenerOnce(map, 'bounds_changed', () => {
        fitBoundsClampListener = null;
        if (disposed) return;
        const curZ = map.getZoom?.();
        if (typeof curZ === 'number' && curZ > capZoom) {
          map.setZoom(capZoom);
        }
      });
      map.fitBounds(
        { south: b.south, west: b.west, north: b.north, east: b.east },
        { top: pad.top, right: pad.right, bottom: pad.bottom, left: pad.left },
      );
    },
    zoomIn: () => {
      if (disposed) return;
      const cur = map.getZoom?.() ?? lastZoom;
      map.setZoom(clampZoom(cur + 1, minZoom, maxZoom));
    },
    zoomOut: () => {
      if (disposed) return;
      const cur = map.getZoom?.() ?? lastZoom;
      map.setZoom(clampZoom(cur - 1, minZoom, maxZoom));
    },
    stop: () => {
      clearFitBoundsClamp();
    },
    invalidateSize: () => {
      if (disposed) return;
      gmaps.event.trigger(map, 'resize');
    },
    isLatLngInBounds: (pos: LatLng, padRatio = 0): boolean => {
      const b = map.getBounds?.();
      if (!b) return true;
      const sw = b.getSouthWest?.();
      const ne = b.getNorthEast?.();
      if (!sw || !ne) return true;
      return isPointInsideBounds(
        pos,
        { south: sw.lat(), west: sw.lng(), north: ne.lat(), east: ne.lng() },
        padRatio,
      );
    },
    createMarker: (markerOpts: MarkerOptions): NativeMarkerRef => {
      const overlay = new SpotwayGoogleOverlayMarker(markerOpts);
      overlay.setMap(map);
      activeOverlays.add(overlay);
      return {
        setPosition: (pos) => overlay.setPosition(pos),
        setIcon: (icon) => overlay.setIcon(icon),
        setZIndex: (z) => overlay.setZIndex(z),
        setOpacity: (op) => overlay.setOpacity(op),
        setTooltip: (t) => overlay.setTooltip(t),
        getElement: () => overlay.getElement(),
        remove: () => {
          activeOverlays.delete(overlay);
          overlay.setMap(null);
        },
      };
    },
    createPolyline: (polyOpts: PolylineOptions): NativePolylineRef => {
      const poly = new gmaps.Polyline(buildGooglePolylineOptions(gmaps, polyOpts));
      poly.setMap(map);
      activePolylines.add(poly);
      return {
        setPath: (path) => {
          poly.setPath(path.map((p) => ({ lat: p.lat, lng: p.lng })));
        },
        remove: () => {
          activePolylines.delete(poly);
          poly.setMap(null);
        },
      };
    },
    destroy: () => {
      disposed = true;
      window.clearTimeout(tileTimeout);
      domErrorObserver?.disconnect();
      unsubAuth();
      clearFitBoundsClamp();
      listeners.forEach((l) => {
        try {
          gmaps.event.removeListener(l);
        } catch {
          // ignore
        }
      });
      activeOverlays.forEach((ov) => ov.setMap(null));
      activeOverlays.clear();
      activePolylines.forEach((p) => p.setMap(null));
      activePolylines.clear();
      host.remove();
    },
  };
}
