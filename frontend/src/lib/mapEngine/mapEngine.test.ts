import { describe, expect, it, vi } from "vitest";
import {
  gcj02ToWgs84Mainland,
  isInMainlandChinaGcj02,
  wgs84ToGcj02Mainland,
} from "../../domain/helpers";
import {
  FALLBACK_TILE_SPECS,
  MapEngineLoadError,
  createSpotwayMap,
  projectLatLng,
  resolveAmapSecurityConfig,
  unprojectPoint,
  type DriverFactory,
  type MapEngineKind,
  type MapEngineStatus,
  type MapStyleId,
  type NativeDriverMountOptions,
  type NativeMapDriver,
} from "./index";

interface FakeDriverRecord {
  kind: MapEngineKind;
  mountOpts: NativeDriverMountOptions;
  styleChanges: MapStyleId[];
  createdMarkers: number;
  createdPolylines: number;
  destroyed: boolean;
  driver: NativeMapDriver;
}

function makeFakeDriver(
  kind: MapEngineKind,
  mountOpts: NativeDriverMountOptions,
): FakeDriverRecord {
  let center = { ...mountOpts.center };
  let zoom = mountOpts.zoom;
  const rec: FakeDriverRecord = {
    kind,
    mountOpts,
    styleChanges: [],
    createdMarkers: 0,
    createdPolylines: 0,
    destroyed: false,
    driver: null as unknown as NativeMapDriver,
  };

  rec.driver = {
    kind,
    getCenter: () => ({ ...center }),
    getZoom: () => zoom,
    getMinZoom: () => mountOpts.minZoom,
    getMaxZoom: () => mountOpts.maxZoom,
    setStyle: (style) => {
      rec.styleChanges.push(style);
    },
    setView: (nextCenter, nextZoom) => {
      center = { ...nextCenter };
      zoom = nextZoom;
    },
    panTo: (nextCenter) => {
      center = { ...nextCenter };
    },
    panBy: () => undefined,
    fitBounds: () => undefined,
    zoomIn: () => {
      zoom += 1;
    },
    zoomOut: () => {
      zoom -= 1;
    },
    stop: () => undefined,
    invalidateSize: () => undefined,
    isLatLngInBounds: () => true,
    createMarker: () => {
      rec.createdMarkers += 1;
      return {
        setPosition: () => undefined,
        setIcon: () => undefined,
        setZIndex: () => undefined,
        setOpacity: () => undefined,
        setTooltip: () => undefined,
        getElement: () => null,
        remove: () => undefined,
      };
    },
    createPolyline: () => {
      rec.createdPolylines += 1;
      return {
        setPath: () => undefined,
        remove: () => undefined,
      };
    },
    destroy: () => {
      rec.destroyed = true;
    },
  };

  return rec;
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

describe("Mainland GCJ-02 <-> WGS-84 coordinate transform parity", () => {
  it("round-trips Mainland China coordinates within 1e-6 degrees and leaves overseas/HK/Taiwan unchanged", () => {
    // Hangzhou West Lake (WGS-84)
    const wgs = { lat: 30.242785, lng: 120.148732 };
    const gcj = wgs84ToGcj02Mainland(wgs.lat, wgs.lng);
    expect(Math.abs(gcj.lat - wgs.lat) + Math.abs(gcj.lng - wgs.lng)).toBeGreaterThan(0.001);

    const back = gcj02ToWgs84Mainland(gcj.lat, gcj.lng);
    expect(Math.abs(back.lat - wgs.lat)).toBeLessThan(1e-6);
    expect(Math.abs(back.lng - wgs.lng)).toBeLessThan(1e-6);

    expect(isInMainlandChinaGcj02(39.9042, 116.4074)).toBe(true); // Beijing
    expect(isInMainlandChinaGcj02(35.6812, 139.7671)).toBe(false); // Tokyo
    expect(isInMainlandChinaGcj02(22.3193, 114.1694)).toBe(false); // Hong Kong
    expect(isInMainlandChinaGcj02(25.033, 121.5654)).toBe(false); // Taipei

    const tokyo = wgs84ToGcj02Mainland(35.6812, 139.7671);
    expect(tokyo).toEqual({ lat: 35.6812, lng: 139.7671 });
  });
});

describe("Web Mercator projection & Amap security config", () => {
  it("round-trips projectLatLng / unprojectPoint accurately across zoom levels", () => {
    for (const z of [4, 11, 16, 18]) {
      const origin = { lat: 35.681236, lng: 139.767125 };
      const px = projectLatLng(origin, z);
      const back = unprojectPoint(px, z);
      expect(Math.abs(back.lat - origin.lat)).toBeLessThan(1e-8);
      expect(Math.abs(back.lng - origin.lng)).toBeLessThan(1e-8);
    }
  });

  it("prioritizes explicit serviceHost over securityJsCode and defaults to same-origin /_AMapService", () => {
    expect(
      resolveAmapSecurityConfig({
        googleApiKey: "",
        googleMapId: "",
        amapWebJsKey: "k",
        amapSecurityJsCode: "sec",
        amapServiceHost: "https://spotway.app/_AMapService/",
      }),
    ).toEqual({ serviceHost: "https://spotway.app/_AMapService" });

    expect(
      resolveAmapSecurityConfig({
        googleApiKey: "",
        googleMapId: "",
        amapWebJsKey: "k",
        amapSecurityJsCode: "local-dev-jscode",
        amapServiceHost: "",
      }),
    ).toEqual({ securityJsCode: "local-dev-jscode" });

    const defaultCfg = resolveAmapSecurityConfig({
      googleApiKey: "",
      googleMapId: "",
      amapWebJsKey: "k",
      amapSecurityJsCode: "",
      amapServiceHost: "",
    });
    expect(defaultCfg.serviceHost).toMatch(/\/_AMapService$/);
    expect(defaultCfg.securityJsCode).toBeUndefined();
  });

  it("uses only compliant Esri fallback tiles with zero unofficial Google/Amap URLs", () => {
    const urls = Object.values(FALLBACK_TILE_SPECS).map((s) => s.url);
    expect(urls.every((u) => !u.includes("mt") && !u.includes("google.com") && !u.includes("autonavi.com"))).toBe(true);
    expect(FALLBACK_TILE_SPECS.standard.url).toContain("arcgisonline.com");
    expect(FALLBACK_TILE_SPECS.satellite.url).toContain("arcgisonline.com");
  });
});

describe("createSpotwayMap engine controller", () => {
  it("switches style in-place without recreating the driver and treats duplicate setSource as no-op", async () => {
    const mounted: FakeDriverRecord[] = [];
    const factory: DriverFactory = async (kind, opts) => {
      const rec = makeFakeDriver(kind, opts);
      mounted.push(rec);
      opts.onHealthChange("ready");
      return rec.driver;
    };

    const statuses: MapEngineStatus[] = [];
    const container = document.createElement("div");
    const map = createSpotwayMap(
      {
        container,
        center: { lat: 35.68, lng: 139.76 },
        zoom: 14,
        sourceId: "google_standard",
        onStatusChange: (s) => statuses.push(s),
      },
      factory,
    );
    await flushMicrotasks();

    expect(mounted).toHaveLength(1);
    expect(mounted[0].kind).toBe("google");

    // Duplicate source without retry is a strict no-op
    map.setSource("google_standard");
    await flushMicrotasks();
    expect(mounted).toHaveLength(1);
    expect(mounted[0].styleChanges).toEqual([]);

    // Same-provider style change mutates style in-place without burning another SDK init
    map.setSource("google_satellite");
    await flushMicrotasks();
    expect(mounted).toHaveLength(1);
    expect(mounted[0].styleChanges).toEqual(["satellite"]);
    expect(mounted[0].destroyed).toBe(false);

    map.destroy();
    expect(mounted[0].destroyed).toBe(true);
  });

  it("preserves viewport and replays all markers & polylines when switching Google <-> Amap", async () => {
    const mounted: FakeDriverRecord[] = [];
    const factory: DriverFactory = async (kind, opts) => {
      const rec = makeFakeDriver(kind, opts);
      mounted.push(rec);
      opts.onHealthChange("ready");
      return rec.driver;
    };

    const container = document.createElement("div");
    const map = createSpotwayMap(
      {
        container,
        center: { lat: 35.68, lng: 139.76 },
        zoom: 14,
        sourceId: "google_standard",
      },
      factory,
    );
    await flushMicrotasks();

    map.addMarker({
      position: { lat: 35.681, lng: 139.767 },
      icon: { html: "<div>1</div>" },
    });
    map.addPolyline({
      path: [
        { lat: 35.681, lng: 139.767 },
        { lat: 35.69, lng: 139.77 },
      ],
      color: "#171717",
      weight: 2,
    });
    map.setView({ lat: 31.23, lng: 121.47 }, 15);

    expect(mounted[0].createdMarkers).toBe(1);
    expect(mounted[0].createdPolylines).toBe(1);

    map.setSource("amap_standard");
    await flushMicrotasks();

    expect(mounted).toHaveLength(2);
    expect(mounted[0].destroyed).toBe(true);
    expect(mounted[1].kind).toBe("amap");
    expect(mounted[1].mountOpts.center).toEqual({ lat: 31.23, lng: 121.47 });
    expect(mounted[1].mountOpts.zoom).toBe(15);
    expect(mounted[1].createdMarkers).toBe(1);
    expect(mounted[1].createdPolylines).toBe(1);

    map.destroy();
  });

  it("automatically falls back to compliant Esri engine on missing key, auth failure, or tile timeout, and supports retry", async () => {
    const mounted: FakeDriverRecord[] = [];
    let shouldFailGoogle = true;
    const factory: DriverFactory = async (kind, opts) => {
      if (kind === "google" && shouldFailGoogle) {
        throw new MapEngineLoadError("auth_failed", "gm_authFailure");
      }
      const rec = makeFakeDriver(kind, opts);
      mounted.push(rec);
      opts.onHealthChange("ready");
      return rec.driver;
    };

    const statuses: MapEngineStatus[] = [];
    const container = document.createElement("div");
    const map = createSpotwayMap(
      {
        container,
        center: { lat: 35.68, lng: 139.76 },
        zoom: 14,
        sourceId: "google_standard",
        onStatusChange: (s) => statuses.push(s),
      },
      factory,
    );
    map.addMarker({
      position: { lat: 35.68, lng: 139.76 },
      icon: { html: "<div>pin</div>" },
    });

    await flushMicrotasks();

    expect(mounted).toHaveLength(1);
    expect(mounted[0].kind).toBe("fallback");
    expect(mounted[0].createdMarkers).toBe(1);
    expect(statuses.at(-1)).toEqual({
      health: "ready",
      activeEngine: "fallback",
      requestedSource: "google_standard",
      fallbackActive: true,
      fallbackReason: "auth_failed",
    });

    // Retry re-attempts official Google engine cleanly
    shouldFailGoogle = false;
    map.setSource("google_standard", { retry: true });
    await flushMicrotasks();

    expect(mounted).toHaveLength(2);
    expect(mounted[0].destroyed).toBe(true);
    expect(mounted[1].kind).toBe("google");
    expect(mounted[1].createdMarkers).toBe(1);
    expect(statuses.at(-1)).toEqual({
      health: "ready",
      activeEngine: "google",
      requestedSource: "google_standard",
      fallbackActive: false,
      fallbackReason: undefined,
    });

    // Async runtime auth failure after mount also falls back seamlessly
    mounted[1].mountOpts.onHealthChange("error", "timeout");
    await flushMicrotasks();

    expect(mounted).toHaveLength(3);
    expect(mounted[1].destroyed).toBe(true);
    expect(mounted[2].kind).toBe("fallback");
    expect(statuses.at(-1)?.fallbackActive).toBe(true);
    expect(statuses.at(-1)?.fallbackReason).toBe("timeout");

    // If even the fallback engine fails, emit terminal error
    mounted[2].mountOpts.onHealthChange("error", "load_failed");
    expect(statuses.at(-1)?.health).toBe("error");

    map.destroy();
  });

  it("destroys stale drivers if map is unmounted before an async SDK mount resolves", async () => {
    let resolveGoogle!: (d: NativeMapDriver) => void;
    let fakeRec!: FakeDriverRecord;

    const factory: DriverFactory = (kind, opts) => {
      fakeRec = makeFakeDriver(kind, opts);
      return new Promise<NativeMapDriver>((res) => {
        resolveGoogle = res;
      });
    };

    const map = createSpotwayMap(
      {
        container: document.createElement("div"),
        center: { lat: 35.68, lng: 139.76 },
        zoom: 14,
        sourceId: "google_standard",
      },
      factory,
    );

    map.destroy();
    resolveGoogle(fakeRec.driver);
    await flushMicrotasks();

    expect(fakeRec.destroyed).toBe(true);
    expect(vi.isMockFunction(factory)).toBe(false);
  });
});
