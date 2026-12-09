import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/motion/tooltip";
import { API_ERROR_CODES, ApiError, spotwayApi } from "@/lib/api";

// Lightweight Leaflet stub so MapPickerModalInner runs its real search/reverse/confirm flow in JSDOM
type StubHandlerMap = Map<string, Array<(ev?: unknown) => void>>;
let lastStubMap: {
  emit: (event: string, ev?: unknown) => void;
  setPinContained: (contained: boolean) => void;
} | null = null;
let lastDraggableMarker: {
  emit: (event: string, ev?: unknown) => void;
  setLatLng: (ll: [number, number]) => void;
} | null = null;

vi.mock("leaflet", () => {
  const makeStubMap = () => {
    let center = { lat: 35.008, lng: 135.762 };
    let zoom = 14;
    let pinContained = true;
    const handlers: StubHandlerMap = new Map();
    const map = {
      getCenter: () => center,
      getZoom: () => zoom,
      getMinZoom: () => 3,
      getMaxZoom: () => 18,
      getBounds: () => ({
        pad: () => ({ contains: () => pinContained }),
        contains: () => pinContained,
      }),
      setView: (latlng: [number, number], z?: number) => {
        center = { lat: latlng[0], lng: latlng[1] };
        if (typeof z === "number") zoom = z;
        handlers.get("moveend")?.forEach((fn) => fn());
        return map;
      },
      panTo: (latlng: [number, number]) => {
        center = { lat: latlng[0], lng: latlng[1] };
        handlers.get("moveend")?.forEach((fn) => fn());
        return map;
      },
      panBy: () => {
        handlers.get("moveend")?.forEach((fn) => fn());
        return map;
      },
      flyTo: (latlng: [number, number], z?: number) => {
        center = { lat: latlng[0], lng: latlng[1] };
        if (typeof z === "number") zoom = z;
        handlers.get("moveend")?.forEach((fn) => fn());
        return map;
      },
      fitBounds: () => map,
      project: () => ({ x: 0, y: 0 }),
      unproject: () => center,
      stop: () => map,
      invalidateSize: () => map,
      remove: () => undefined,
      addLayer: () => map,
      removeLayer: () => map,
      hasLayer: () => false,
      on: (event: string, fn: (ev?: unknown) => void) => {
        const list = handlers.get(event) ?? [];
        list.push(fn);
        handlers.set(event, list);
        return map;
      },
      off: () => map,
      addControl: () => map,
      removeControl: () => map,
    };
    lastStubMap = {
      emit: (event, ev) => {
        handlers.get(event)?.forEach((fn) => fn(ev));
      },
      setPinContained: (contained) => {
        pinContained = contained;
      },
    };
    return map;
  };

  const makeMarker = (latlng: [number, number], opts?: { draggable?: boolean }) => {
    let pos = { lat: latlng[0], lng: latlng[1] };
    const mHandlers: StubHandlerMap = new Map();
    const markerObj = {
      addTo: () => markerObj,
      setLatLng: (next: [number, number]) => {
        pos = { lat: next[0], lng: next[1] };
        return markerObj;
      },
      getLatLng: () => pos,
      getElement: () => null,
      setIcon: () => markerObj,
      setZIndexOffset: () => markerObj,
      on: (event: string, fn: (ev?: unknown) => void) => {
        const list = mHandlers.get(event) ?? [];
        list.push(fn);
        mHandlers.set(event, list);
        return markerObj;
      },
    };
    if (opts?.draggable) {
      lastDraggableMarker = {
        emit: (event, ev) => {
          mHandlers.get(event)?.forEach((fn) => fn(ev));
        },
        setLatLng: (next) => {
          pos = { lat: next[0], lng: next[1] };
        },
      };
    }
    return markerObj;
  };

  const polylineObj = {
    addTo: () => polylineObj,
    setLatLngs: () => polylineObj,
  };
  const tileLayerObj = {
    addTo: () => tileLayerObj,
    on: () => tileLayerObj,
    off: () => tileLayerObj,
    remove: () => undefined,
  };
  const attributionObj = {
    addTo: () => attributionObj,
    remove: () => undefined,
    setPrefix: () => attributionObj,
    addAttribution: () => attributionObj,
    _attributions: {},
  };

  const L = {
    map: vi.fn(() => makeStubMap()),
    divIcon: vi.fn((opts) => opts),
    marker: vi.fn((latlng: [number, number], opts?: { draggable?: boolean }) =>
      makeMarker(latlng, opts),
    ),
    polyline: vi.fn(() => polylineObj),
    tileLayer: vi.fn(() => tileLayerObj),
    latLngBounds: vi.fn(() => ({})),
    point: vi.fn((x: number, y: number) => ({ x, y })),
    control: { attribution: vi.fn(() => attributionObj) },
    DomEvent: { stopPropagation: vi.fn() },
  };
  return { default: L };
});

vi.mock("@/lib/mapTiles", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mapTiles")>(
    "@/lib/mapTiles",
  );
  return {
    ...actual,
    attachManagedTileLayer: vi.fn(() => ({ cleanup: vi.fn() })),
  };
});

import { MapPickerModalInner } from "./MapPickerModalInner";

describe("MapPickerModal place proxy integration & 50001 fallback (T13)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("debounces 350ms before calling /places/search and injects top-level provider_used on confirm", async () => {
    const searchSpy = vi.spyOn(spotwayApi, "searchPlaces").mockResolvedValueOnce({
      provider_used: "google",
      candidates: [
        {
          name: "Montbell 京都河原町店",
          address: "京都市中京区河原町通三条下る",
          lat: 35.0067,
          lng: 135.7689,
          place_id: "ChIJ_Montbell_Kyoto",
          timezone: "Asia/Tokyo",
        },
      ],
    });
    const onPicked = vi.fn();
    const onClose = vi.fn();

    render(
      <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
        <MapPickerModalInner
          request={{
            title: "选择主地点",
            biasLat: 35.008,
            biasLng: 135.762,
            onPicked,
          }}
          onClose={onClose}
        />
      </TooltipProvider>,
    );

    // Let map initialize (90ms timer)
    await act(async () => {
      vi.advanceTimersByTime(120);
    });

    const searchInput = screen.getByLabelText("搜索地点、店名或地址");
    fireEvent.change(searchInput, { target: { value: "Montbell" } });

    // Before 350ms debounce, searchPlaces must not have fired yet
    await act(async () => {
      vi.advanceTimersByTime(250);
    });
    expect(searchSpy).not.toHaveBeenCalled();

    // After 350ms debounce, searchPlaces fires
    await act(async () => {
      vi.advanceTimersByTime(150);
      await Promise.resolve();
    });
    expect(searchSpy).toHaveBeenCalledTimes(1);
    expect(searchSpy).toHaveBeenCalledWith(
      expect.objectContaining({ q: "Montbell" }),
    );

    // Click candidate result
    const candidateBtn = screen.getByText("Montbell 京都河原町店");
    await act(async () => {
      fireEvent.click(candidateBtn);
      vi.advanceTimersByTime(200);
    });

    // Confirm selected location
    const confirmBtn = screen.getByRole("button", { name: "确认地点" });
    await act(async () => {
      fireEvent.click(confirmBtn);
      vi.advanceTimersByTime(400);
    });

    expect(onPicked).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Montbell 京都河原町店",
        lat: 35.0067,
        lng: 135.7689,
        provider: "google",
        placeId: "ChIJ_Montbell_Kyoto",
        timezone: "Asia/Tokyo",
      }),
    );
  });

  it("degrades gracefully on 50001 upstream outage and still lets user confirm manual coordinates", async () => {
    vi.spyOn(spotwayApi, "searchPlaces").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.PLACE_UPSTREAM_DOWN, "upstream down", 502),
    );
    vi.spyOn(spotwayApi, "reverseGeocode").mockRejectedValue(
      new ApiError(API_ERROR_CODES.PLACE_UPSTREAM_DOWN, "upstream down", 502),
    );
    const onPicked = vi.fn();

    render(
      <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
        <MapPickerModalInner
          request={{
            title: "选择主地点",
            initialLoc: {
              name: "手动坐标点",
              address: "35.00800, 135.76200",
              lat: 35.008,
              lng: 135.762,
            },
            onPicked,
          }}
          onClose={vi.fn()}
        />
      </TooltipProvider>,
    );

    await act(async () => {
      vi.advanceTimersByTime(120);
    });

    // Trigger a failing search -> upstream 50001
    const searchInput = screen.getByLabelText("搜索地点、店名或地址");
    fireEvent.change(searchInput, { target: { value: "未知地点" } });
    await act(async () => {
      vi.advanceTimersByTime(400);
      await Promise.resolve();
    });

    // User is NOT blocked from confirming the existing manual pin
    const confirmBtn = screen.getByRole("button", { name: "确认地点" });
    expect(confirmBtn).not.toBeDisabled();

    await act(async () => {
      fireEvent.click(confirmBtn);
      vi.advanceTimersByTime(400);
    });

    expect(onPicked).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "手动坐标点",
        lat: 35.008,
        lng: 135.762,
      }),
    );
  });

  it("ignores intercontinental outliers during fitBounds so map stays focused locally", async () => {
    const L = (await import("leaflet")).default;
    (L.latLngBounds as ReturnType<typeof vi.fn>).mockClear();

    vi.spyOn(spotwayApi, "searchPlaces").mockResolvedValueOnce({
      provider_used: "google",
      candidates: [
        {
          name: "Montbell 京都店",
          address: "京都市中京区",
          lat: 35.0067,
          lng: 135.7689,
          place_id: "kyoto_1",
          timezone: "Asia/Tokyo",
        },
        {
          name: "Montbell Colorado",
          address: "Boulder, CO, USA",
          lat: 40.015,
          lng: -105.2705,
          place_id: "us_1",
          timezone: "America/Denver",
        },
      ],
    });

    render(
      <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
        <MapPickerModalInner
          request={{
            title: "选择主地点",
            biasLat: 35.008,
            biasLng: 135.762,
            onPicked: vi.fn(),
          }}
          onClose={vi.fn()}
        />
      </TooltipProvider>,
    );

    await act(async () => {
      vi.advanceTimersByTime(120);
    });

    const searchInput = screen.getByLabelText("搜索地点、店名或地址");
    fireEvent.change(searchInput, { target: { value: "Montbell" } });
    await act(async () => {
      vi.advanceTimersByTime(400);
      await Promise.resolve();
    });

    // Only 1 local candidate is within 150km of the anchor -> must NOT call latLngBounds across continents!
    expect(L.latLngBounds).not.toHaveBeenCalled();
  });

  it("keeps selected pin untouched when panning map, surfaces return pill when off-screen, and moves pin on click or drag", async () => {
    const revSpy = vi.spyOn(spotwayApi, "reverseGeocode").mockResolvedValue({
      provider: "google",
      name: "鸭川河畔咖啡",
      address: "京都市中京区木屋町通",
      lat: 35.012,
      lng: 135.771,
      place_id: "kamogawa_1",
      timezone: "Asia/Tokyo",
    });

    render(
      <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
        <MapPickerModalInner
          request={{
            title: "调整地点",
            initialLoc: {
              name: "面屋猪一",
              address: "下京区",
              lat: 35.001,
              lng: 135.768,
            },
            onPicked: vi.fn(),
          }}
          onClose={vi.fn()}
        />
      </TooltipProvider>,
    );

    await act(async () => {
      vi.advanceTimersByTime(120);
    });

    // Panning the map must NOT alter picked location or fire reverseGeocode
    await act(async () => {
      lastStubMap?.setPinContained(false);
      lastStubMap?.emit("dragstart");
      lastStubMap?.emit("moveend");
    });
    expect(revSpy).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "修改地点名称：面屋猪一" }),
    ).toBeInTheDocument();

    // Off-screen return pill appears when user panned away from selected pin
    const returnPill = screen.getByRole("button", { name: "回到已选点：面屋猪一" });
    expect(returnPill).toBeInTheDocument();

    // Clicking the map explicitly drops the pin there and reverse-geocodes that coordinate
    await act(async () => {
      lastStubMap?.setPinContained(true);
      lastStubMap?.emit("click", { latlng: { lat: 35.012, lng: 135.771 } });
      await Promise.resolve();
      vi.advanceTimersByTime(180);
    });
    expect(revSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText("鸭川河畔咖啡")).toBeInTheDocument();

    // Dragging the pin itself updates the location on dragend
    revSpy.mockResolvedValueOnce({
      provider: "google",
      name: "三条大桥",
      address: "京都市东山区",
      lat: 35.009,
      lng: 135.772,
      place_id: "sanjo_1",
      timezone: "Asia/Tokyo",
    });
    await act(async () => {
      lastDraggableMarker?.emit("dragstart");
      lastDraggableMarker?.setLatLng([35.009, 135.772]);
      lastDraggableMarker?.emit("drag");
    });
    expect(screen.getByText("松手以更新标点位置")).toBeInTheDocument();

    await act(async () => {
      lastDraggableMarker?.emit("dragend");
      await Promise.resolve();
      vi.advanceTimersByTime(180);
    });
    expect(revSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByText("三条大桥")).toBeInTheDocument();
  });
});
