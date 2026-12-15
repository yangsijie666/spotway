import { createAmapMapDriver } from './amapAdapter';
import { createGoogleMapDriver } from './googleAdapter';
import { createLeafletFallbackDriver } from './leafletFallbackAdapter';
import {
  MapEngineLoadError,
  resetAmapLoaderForRetry,
  resetGoogleLoaderForRetry,
} from './loaders';
import { projectLatLng, unprojectPoint } from './mercator';
import type {
  CreateSpotwayMapOptions,
  DriverFactory,
  FitBoundsOptions,
  LatLng,
  MapEngineKind,
  MapFallbackReason,
  MapHealth,
  MapMarkerHandle,
  MapPolylineHandle,
  MapStyleId,
  MapTileSourceId,
  MapViewportEvents,
  MapViewportHandle,
  MarkerOptions,
  NativeMapDriver,
  NativeMarkerRef,
  NativePolylineRef,
  PixelPoint,
  PolylineOptions,
  ViewTransitionOptions,
} from './types';

function providerOfSource(sourceId: MapTileSourceId): 'google' | 'amap' {
  return sourceId.startsWith('amap') ? 'amap' : 'google';
}

function styleOfSource(sourceId: MapTileSourceId): MapStyleId {
  return sourceId.endsWith('satellite') ? 'satellite' : 'standard';
}

const defaultDriverFactory: DriverFactory = async (kind, opts) => {
  if (kind === 'google') return createGoogleMapDriver(opts);
  if (kind === 'amap') return createAmapMapDriver(opts);
  return createLeafletFallbackDriver(opts);
};

interface LogicalMarker {
  id: string;
  opts: MarkerOptions;
  native: NativeMarkerRef | null;
}

interface LogicalPolyline {
  id: string;
  opts: PolylineOptions;
  native: NativePolylineRef | null;
}

/**
 * Creates a unified SpotWay map instance backed by official Google Maps JS API
 * or Amap JS API 2.0, with seamless automatic fallback to compliant Esri World Topo / Imagery
 * tiles when an official SDK is unconfigured, blocked, or hits auth/quota limits.
 *
 * Provider switches preserve viewport center/zoom and replay all markers & polylines.
 */
export function createSpotwayMap(
  options: CreateSpotwayMapOptions,
  driverFactory: DriverFactory = defaultDriverFactory,
): MapViewportHandle {
  const minZoom = options.minZoom ?? 3;
  const maxZoom = options.maxZoom ?? 19;

  let disposed = false;
  let currentCenter: LatLng = { ...options.center };
  let currentZoom = options.zoom;
  let requestedSource: MapTileSourceId = options.sourceId;
  let activeDriver: NativeMapDriver | null = null;
  let activeEngineKind: MapEngineKind = providerOfSource(options.sourceId);
  let fallbackActive = false;
  let fallbackReason: MapFallbackReason | undefined;
  let mountSeq = 0;
  let nextOverlayId = 1;

  // Pending camera fitBounds requested before async driver mount finishes
  let pendingFitBounds: { points: LatLng[]; opts?: FitBoundsOptions } | null = null;

  const markers = new Map<string, LogicalMarker>();
  const polylines = new Map<string, LogicalPolyline>();

  const listeners: {
    click: Set<(pos: LatLng) => void>;
    dragstart: Set<() => void>;
    moveend: Set<() => void>;
    zoomend: Set<() => void>;
  } = {
    click: new Set(),
    dragstart: new Set(),
    moveend: new Set(),
    zoomend: new Set(),
  };

  const emitStatus = (health: MapHealth) => {
    if (disposed) return;
    options.onStatusChange?.({
      health,
      activeEngine: activeEngineKind,
      requestedSource,
      fallbackActive,
      fallbackReason,
    });
  };

  const syncCameraFromActiveDriver = () => {
    if (!activeDriver) return;
    currentCenter = activeDriver.getCenter();
    currentZoom = activeDriver.getZoom();
  };

  const wrapMarkerOpts = (logical: LogicalMarker): MarkerOptions => ({
    ...logical.opts,
    onDragStart: logical.opts.onDragStart
      ? (pos) => {
          logical.opts.position = { ...pos };
          logical.opts.onDragStart?.(pos);
        }
      : undefined,
    onDrag: logical.opts.onDrag
      ? (pos) => {
          logical.opts.position = { ...pos };
          logical.opts.onDrag?.(pos);
        }
      : undefined,
    onDragEnd: logical.opts.onDragEnd
      ? (pos) => {
          logical.opts.position = { ...pos };
          logical.opts.onDragEnd?.(pos);
        }
      : undefined,
  });

  const replayOverlaysOnto = (driver: NativeMapDriver) => {
    polylines.forEach((logical) => {
      logical.native = driver.createPolyline({ ...logical.opts });
    });
    markers.forEach((logical) => {
      logical.native = driver.createMarker(wrapMarkerOpts(logical));
    });
  };

  const detachNativeOverlayRefs = () => {
    markers.forEach((logical) => {
      logical.native = null;
    });
    polylines.forEach((logical) => {
      logical.native = null;
    });
  };

  const mountDriver = (
    targetKind: MapEngineKind,
    style: MapStyleId,
    isFallback: boolean,
    reason?: MapFallbackReason,
  ) => {
    if (disposed) return;
    const seq = ++mountSeq;

    syncCameraFromActiveDriver();
    if (activeDriver) {
      activeDriver.destroy();
      activeDriver = null;
      detachNativeOverlayRefs();
    }

    activeEngineKind = targetKind;
    fallbackActive = isFallback;
    fallbackReason = reason;
    emitStatus('loading');

    const triggerFallback = (failReason: MapFallbackReason) => {
      if (disposed || seq !== mountSeq) return;
      if (targetKind !== 'fallback') {
        mountDriver('fallback', styleOfSource(requestedSource), true, failReason);
      } else {
        emitStatus('error');
      }
    };

    driverFactory(targetKind, {
      container: options.container,
      center: { ...currentCenter },
      zoom: currentZoom,
      minZoom,
      maxZoom,
      style,
      onHealthChange: (health, errReason) => {
        if (disposed || seq !== mountSeq) return;
        if (health === 'error') {
          triggerFallback(errReason ?? 'load_failed');
          return;
        }
        emitStatus(health);
      },
      onClick: (pos) => {
        if (disposed || seq !== mountSeq) return;
        listeners.click.forEach((fn) => fn(pos));
      },
      onDragStart: () => {
        if (disposed || seq !== mountSeq) return;
        listeners.dragstart.forEach((fn) => fn());
      },
      onMoveEnd: () => {
        if (disposed || seq !== mountSeq) return;
        syncCameraFromActiveDriver();
        listeners.moveend.forEach((fn) => fn());
      },
      onZoomEnd: () => {
        if (disposed || seq !== mountSeq) return;
        syncCameraFromActiveDriver();
        listeners.zoomend.forEach((fn) => fn());
      },
    })
      .then((driver) => {
        if (disposed || seq !== mountSeq) {
          driver.destroy();
          return;
        }
        activeDriver = driver;
        replayOverlaysOnto(driver);
        if (pendingFitBounds) {
          const pending = pendingFitBounds;
          pendingFitBounds = null;
          driver.fitBounds(pending.points, pending.opts);
          syncCameraFromActiveDriver();
        }
        listeners.zoomend.forEach((fn) => fn());
      })
      .catch((err: unknown) => {
        if (disposed || seq !== mountSeq) return;
        const failReason: MapFallbackReason =
          err instanceof MapEngineLoadError ? err.reason : 'load_failed';
        triggerFallback(failReason);
      });
  };

  // Boot initial requested official engine
  mountDriver(providerOfSource(options.sourceId), styleOfSource(options.sourceId), false);

  const handle: MapViewportHandle = {
    getCenter: () => {
      syncCameraFromActiveDriver();
      return { ...currentCenter };
    },
    getZoom: () => {
      syncCameraFromActiveDriver();
      return currentZoom;
    },
    getMinZoom: () => activeDriver?.getMinZoom() ?? minZoom,
    getMaxZoom: () => activeDriver?.getMaxZoom() ?? maxZoom,
    setView: (center: LatLng, zoom: number, opts?: ViewTransitionOptions) => {
      pendingFitBounds = null;
      currentCenter = { ...center };
      currentZoom = zoom;
      activeDriver?.setView(center, zoom, opts);
    },
    panTo: (center: LatLng, opts?: ViewTransitionOptions) => {
      pendingFitBounds = null;
      currentCenter = { ...center };
      activeDriver?.panTo(center, opts);
    },
    panBy: (dx: number, dy: number, opts?: ViewTransitionOptions) => {
      activeDriver?.panBy(dx, dy, opts);
      syncCameraFromActiveDriver();
    },
    fitBounds: (points: LatLng[], opts?: FitBoundsOptions) => {
      if (points.length === 0) return;
      if (activeDriver) {
        pendingFitBounds = null;
        activeDriver.fitBounds(points, opts);
        syncCameraFromActiveDriver();
      } else {
        pendingFitBounds = { points: points.map((p) => ({ ...p })), opts };
      }
    },
    zoomIn: () => {
      activeDriver?.zoomIn();
    },
    zoomOut: () => {
      activeDriver?.zoomOut();
    },
    stop: () => {
      activeDriver?.stop();
    },
    invalidateSize: () => {
      activeDriver?.invalidateSize();
    },
    isLatLngInBounds: (pos: LatLng, padRatio = 0) => {
      if (!activeDriver) return true;
      return activeDriver.isLatLngInBounds(pos, padRatio);
    },
    project: (pos: LatLng, zoom?: number): PixelPoint => {
      const z = zoom ?? handle.getZoom();
      return projectLatLng(pos, z);
    },
    unproject: (pt: PixelPoint, zoom?: number): LatLng => {
      const z = zoom ?? handle.getZoom();
      return unprojectPoint(pt, z);
    },
    addMarker: (markerOpts: MarkerOptions): MapMarkerHandle => {
      const id = `m_${nextOverlayId++}`;
      const logical: LogicalMarker = {
        id,
        opts: { ...markerOpts, position: { ...markerOpts.position } },
        native: null,
      };
      if (activeDriver) {
        logical.native = activeDriver.createMarker(wrapMarkerOpts(logical));
      }
      markers.set(id, logical);

      return {
        id,
        setPosition: (pos) => {
          logical.opts.position = { ...pos };
          logical.native?.setPosition(pos);
        },
        getPosition: () => ({ ...logical.opts.position }),
        setIcon: (icon) => {
          logical.opts.icon = icon;
          logical.native?.setIcon(icon);
        },
        setZIndex: (z) => {
          logical.opts.zIndex = z;
          logical.native?.setZIndex(z);
        },
        setOpacity: (op) => {
          logical.opts.opacity = op;
          logical.native?.setOpacity(op);
        },
        setTooltip: (tooltip) => {
          logical.opts.tooltip = tooltip;
          logical.native?.setTooltip(tooltip);
        },
        getElement: () => logical.native?.getElement() ?? null,
        remove: () => {
          markers.delete(id);
          logical.native?.remove();
          logical.native = null;
        },
      };
    },
    addPolyline: (polyOpts: PolylineOptions): MapPolylineHandle => {
      const id = `p_${nextOverlayId++}`;
      const logical: LogicalPolyline = {
        id,
        opts: { ...polyOpts, path: polyOpts.path.map((p) => ({ ...p })) },
        native: null,
      };
      if (activeDriver) {
        logical.native = activeDriver.createPolyline({ ...logical.opts });
      }
      polylines.set(id, logical);

      return {
        id,
        setPath: (path) => {
          logical.opts.path = path.map((p) => ({ ...p }));
          logical.native?.setPath(logical.opts.path);
        },
        remove: () => {
          polylines.delete(id);
          logical.native?.remove();
          logical.native = null;
        },
      };
    },
    clearOverlays: () => {
      markers.forEach((logical) => {
        logical.native?.remove();
        logical.native = null;
      });
      markers.clear();
      polylines.forEach((logical) => {
        logical.native?.remove();
        logical.native = null;
      });
      polylines.clear();
    },
    setSource: (nextSourceId: MapTileSourceId, opts?: { retry?: boolean }) => {
      if (disposed) return;
      const forceRetry = Boolean(opts?.retry);
      if (nextSourceId === requestedSource && !forceRetry) {
        return;
      }

      const prevProvider = providerOfSource(requestedSource);
      const nextProvider = providerOfSource(nextSourceId);
      const nextStyle = styleOfSource(nextSourceId);

      requestedSource = nextSourceId;

      if (forceRetry) {
        if (nextProvider === 'google') resetGoogleLoaderForRetry();
        else resetAmapLoaderForRetry();
        mountDriver(nextProvider, nextStyle, false);
        return;
      }

      // Same provider and already mounted (or toggling style inside active fallback):
      // switch map style in-place without destroying the map instance or burning extra API loads.
      if (prevProvider === nextProvider && activeDriver) {
        activeDriver.setStyle(nextStyle);
        if (activeEngineKind !== 'fallback') {
          emitStatus('ready');
        }
        return;
      }

      mountDriver(nextProvider, nextStyle, false);
    },
    on: <K extends keyof MapViewportEvents>(
      event: K,
      handler: MapViewportEvents[K],
    ): (() => void) => {
      const set = listeners[event] as Set<MapViewportEvents[K]>;
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    },
    destroy: () => {
      if (disposed) return;
      disposed = true;
      mountSeq += 1;
      pendingFitBounds = null;
      if (activeDriver) {
        activeDriver.destroy();
        activeDriver = null;
      }
      detachNativeOverlayRefs();
      markers.clear();
      polylines.clear();
      listeners.click.clear();
      listeners.dragstart.clear();
      listeners.moveend.clear();
      listeners.zoomend.clear();
    },
  };

  return handle;
}
