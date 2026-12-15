import type { MapFallbackReason } from './types';

export class MapEngineLoadError extends Error {
  readonly reason: MapFallbackReason;

  constructor(reason: MapFallbackReason, message: string) {
    super(message);
    this.name = 'MapEngineLoadError';
    this.reason = reason;
  }
}

export interface MapRuntimeConfig {
  googleApiKey: string;
  googleMapId: string;
  amapWebJsKey: string;
  amapSecurityJsCode: string;
  amapServiceHost: string;
}

/**
 * Reads static Next.js build-time `NEXT_PUBLIC_*` map configuration.
 * Literal property access is required for Next.js static export replacement.
 */
export function getMapRuntimeConfig(): MapRuntimeConfig {
  return {
    googleApiKey: (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ?? '').trim(),
    googleMapId: (process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID ?? '').trim(),
    amapWebJsKey: (process.env.NEXT_PUBLIC_AMAP_WEB_JS_KEY ?? '').trim(),
    amapSecurityJsCode: (process.env.NEXT_PUBLIC_AMAP_SECURITY_JS_CODE ?? '').trim(),
    amapServiceHost: (process.env.NEXT_PUBLIC_AMAP_SERVICE_HOST ?? '').trim(),
  };
}

export function resolveAmapSecurityConfig(cfg: MapRuntimeConfig): {
  serviceHost?: string;
  securityJsCode?: string;
} {
  if (cfg.amapServiceHost) {
    const host = cfg.amapServiceHost.startsWith('/')
      ? `${typeof window !== 'undefined' ? window.location.origin : ''}${cfg.amapServiceHost}`
      : cfg.amapServiceHost;
    return { serviceHost: host.replace(/\/+$/, '') };
  }
  if (cfg.amapSecurityJsCode) {
    return { securityJsCode: cfg.amapSecurityJsCode };
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    return { serviceHost: `${window.location.origin}/_AMapService` };
  }
  return {};
}

const SCRIPT_LOAD_TIMEOUT_MS = 8500;
const GOOGLE_SCRIPT_ID = 'spotway-google-maps-sdk';
const AMAP_SCRIPT_ID = 'spotway-amap-sdk';

type AnyRecord = Record<string, unknown>;

let googleLoadPromise: Promise<AnyRecord> | null = null;
let googleAuthFailed = false;
const googleAuthFailureListeners = new Set<() => void>();

let amapLoadPromise: Promise<AnyRecord> | null = null;

function installGoogleAuthFailureHook(): void {
  if (typeof window === 'undefined') return;
  const win = window as unknown as AnyRecord;
  if (win.__spotwayGmAuthHookInstalled) return;
  const prev = typeof win.gm_authFailure === 'function' ? (win.gm_authFailure as () => void) : null;
  win.gm_authFailure = () => {
    googleAuthFailed = true;
    googleLoadPromise = null;
    googleAuthFailureListeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore listener errors
      }
    });
    prev?.();
  };
  win.__spotwayGmAuthHookInstalled = true;
}

export function subscribeGoogleAuthFailure(listener: () => void): () => void {
  installGoogleAuthFailureHook();
  googleAuthFailureListeners.add(listener);
  return () => {
    googleAuthFailureListeners.delete(listener);
  };
}

export function resetGoogleLoaderForRetry(): void {
  googleAuthFailed = false;
  googleLoadPromise = null;
  if (typeof document !== 'undefined') {
    document.getElementById(GOOGLE_SCRIPT_ID)?.remove();
  }
}

export function resetAmapLoaderForRetry(): void {
  amapLoadPromise = null;
  if (typeof document !== 'undefined') {
    document.getElementById(AMAP_SCRIPT_ID)?.remove();
  }
}

function getReadyGoogleMaps(): AnyRecord | null {
  if (typeof window === 'undefined') return null;
  const g = (window as unknown as { google?: { maps?: AnyRecord } }).google;
  if (g?.maps && typeof g.maps.Map === 'function' && typeof g.maps.OverlayView === 'function') {
    return g.maps;
  }
  return null;
}

function getReadyAmap(): AnyRecord | null {
  if (typeof window === 'undefined') return null;
  const amap = (window as unknown as { AMap?: AnyRecord }).AMap;
  if (amap && typeof amap.Map === 'function') {
    return amap;
  }
  return null;
}

export async function loadGoogleMapsSdk(): Promise<AnyRecord> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new MapEngineLoadError('load_failed', 'Google Maps SDK requires a browser environment');
  }
  const cfg = getMapRuntimeConfig();
  if (!cfg.googleApiKey) {
    throw new MapEngineLoadError('missing_key', 'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is not configured');
  }
  installGoogleAuthFailureHook();
  if (googleAuthFailed) {
    throw new MapEngineLoadError('auth_failed', 'Google Maps API authentication failed');
  }

  const ready = getReadyGoogleMaps();
  if (ready) return ready;

  if (googleLoadPromise) return googleLoadPromise;

  googleLoadPromise = new Promise<AnyRecord>((resolve, reject) => {
    const win = window as unknown as AnyRecord;
    const cbName = '__spotwayGoogleMapsInit';
    let settled = false;

    const cleanup = (removeScript: boolean) => {
      window.clearTimeout(timer);
      delete win[cbName];
      if (removeScript) {
        document.getElementById(GOOGLE_SCRIPT_ID)?.remove();
        googleLoadPromise = null;
      }
    };

    const fail = (reason: MapFallbackReason, message: string) => {
      if (settled) return;
      settled = true;
      cleanup(true);
      reject(new MapEngineLoadError(reason, message));
    };

    const timer = window.setTimeout(() => {
      fail('timeout', 'Google Maps SDK load timed out');
    }, SCRIPT_LOAD_TIMEOUT_MS);

    win[cbName] = () => {
      if (settled) return;
      if (googleAuthFailed) {
        fail('auth_failed', 'Google Maps API authentication failed');
        return;
      }
      const maps = getReadyGoogleMaps();
      if (!maps) {
        fail('load_failed', 'Google Maps SDK initialized without Map constructor');
        return;
      }
      settled = true;
      cleanup(false);
      resolve(maps);
    };

    document.getElementById(GOOGLE_SCRIPT_ID)?.remove();
    const script = document.createElement('script');
    script.id = GOOGLE_SCRIPT_ID;
    script.async = true;
    script.defer = true;
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(cfg.googleApiKey)}&language=zh-CN&v=quarterly&loading=async&callback=${cbName}`;
    script.onerror = () => {
      fail('load_failed', 'Failed to load Google Maps JavaScript API script');
    };
    document.head.appendChild(script);
  });

  return googleLoadPromise;
}

export async function loadAmapSdk(): Promise<AnyRecord> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new MapEngineLoadError('load_failed', 'Amap SDK requires a browser environment');
  }
  const cfg = getMapRuntimeConfig();
  if (!cfg.amapWebJsKey) {
    throw new MapEngineLoadError('missing_key', 'NEXT_PUBLIC_AMAP_WEB_JS_KEY is not configured');
  }

  const ready = getReadyAmap();
  if (ready) return ready;

  if (amapLoadPromise) return amapLoadPromise;

  const win = window as unknown as AnyRecord;
  // Must be set before loading AMap JS API 2.0 script
  win._AMapSecurityConfig = resolveAmapSecurityConfig(cfg);

  amapLoadPromise = new Promise<AnyRecord>((resolve, reject) => {
    const cbName = '__spotwayAmapInit';
    let settled = false;

    const cleanup = (removeScript: boolean) => {
      window.clearTimeout(timer);
      delete win[cbName];
      if (removeScript) {
        document.getElementById(AMAP_SCRIPT_ID)?.remove();
        amapLoadPromise = null;
      }
    };

    const succeed = () => {
      if (settled) return;
      const amap = getReadyAmap();
      if (!amap) {
        fail('load_failed', 'Amap SDK initialized without Map constructor');
        return;
      }
      settled = true;
      cleanup(false);
      resolve(amap);
    };

    const fail = (reason: MapFallbackReason, message: string) => {
      if (settled) return;
      settled = true;
      cleanup(true);
      reject(new MapEngineLoadError(reason, message));
    };

    const timer = window.setTimeout(() => {
      fail('timeout', 'Amap JS API 2.0 load timed out');
    }, SCRIPT_LOAD_TIMEOUT_MS);

    win[cbName] = succeed;

    document.getElementById(AMAP_SCRIPT_ID)?.remove();
    const script = document.createElement('script');
    script.id = AMAP_SCRIPT_ID;
    script.async = true;
    script.defer = true;
    script.src = `https://webapi.amap.com/maps?v=2.0&key=${encodeURIComponent(cfg.amapWebJsKey)}&callback=${cbName}`;
    script.onload = () => {
      if (getReadyAmap()) {
        succeed();
      }
    };
    script.onerror = () => {
      fail('load_failed', 'Failed to load Amap JS API 2.0 script');
    };
    document.head.appendChild(script);
  });

  return amapLoadPromise;
}
