import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { TooltipProvider } from "@/components/motion/tooltip";
import { API_ERROR_CODES, ApiError, spotwayApi } from "@/lib/api";
import type {
  CreateSpotwayMapOptions,
  LatLng,
  MapMarkerHandle,
  MapViewportEvents,
  MapViewportHandle,
  MarkerOptions,
} from "@/lib/mapEngine";

// Lightweight MapViewportHandle stub so MapPickerModalInner runs its real search/reverse/confirm flow in JSDOM
let lastStubMap: {
  emit: <K extends keyof MapViewportEvents>(
    event: K,
    ...args: Parameters<MapViewportEvents[K]>
  ) => void;
  setPinContained: (contained: boolean) => void;
  fitBoundsMock: ReturnType<typeof vi.fn>;
} | null = null;

let lastDraggableMarker: {
  emitDragStart: (pos: LatLng) => void;
  emitDrag: (pos: LatLng) => void;
  emitDragEnd: (pos: LatLng) => void;
} | null = null;

vi.mock("@/lib/mapEngine", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mapEngine")>(
    "@/lib/mapEngine",
  );

  const createStubMap = (opts: CreateSpotwayMapOptions): MapViewportHandle => {
    let center: LatLng = { ...opts.center };
    let zoom = opts.zoom;
    let pinContained = true;
    let nextId = 1;
    const fitBoundsMock = vi.fn();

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

    opts.onStatusChange?.({
      health: "ready",
      activeEngine: "google",
      requestedSource: opts.sourceId,
      fallbackActive: false,
    });

    const handle: MapViewportHandle = {
      getCenter: () => ({ ...center }),
      getZoom: () => zoom,
      getMinZoom: () => opts.minZoom ?? 3,
      getMaxZoom: () => opts.maxZoom ?? 19,
      setView: (nextCenter, nextZoom) => {
        center = { ...nextCenter };
        zoom = nextZoom;
        listeners.moveend.forEach((fn) => fn());
      },
      panTo: (nextCenter) => {
        center = { ...nextCenter };
        listeners.moveend.forEach((fn) => fn());
      },
      panBy: () => {
        listeners.moveend.forEach((fn) => fn());
      },
      fitBounds: (points, fitOpts) => {
        fitBoundsMock(points, fitOpts);
      },
      zoomIn: () => {
        zoom += 1;
        listeners.zoomend.forEach((fn) => fn());
      },
      zoomOut: () => {
        zoom -= 1;
        listeners.zoomend.forEach((fn) => fn());
      },
      stop: () => undefined,
      invalidateSize: () => undefined,
      isLatLngInBounds: () => pinContained,
      project: (pos, z) => actual.projectLatLng(pos, z ?? zoom),
      unproject: (pt, z) => actual.unprojectPoint(pt, z ?? zoom),
      addMarker: (mOpts: MarkerOptions): MapMarkerHandle => {
        let pos = { ...mOpts.position };
        const id = `stub_m_${nextId++}`;
        if (mOpts.draggable) {
          lastDraggableMarker = {
            emitDragStart: (next) => {
              pos = { ...next };
              mOpts.onDragStart?.(next);
            },
            emitDrag: (next) => {
              pos = { ...next };
              mOpts.onDrag?.(next);
            },
            emitDragEnd: (next) => {
              pos = { ...next };
              mOpts.onDragEnd?.(next);
            },
          };
        }
        return {
          id,
          setPosition: (next) => {
            pos = { ...next };
          },
          getPosition: () => ({ ...pos }),
          setIcon: () => undefined,
          setZIndex: () => undefined,
          setOpacity: () => undefined,
          setTooltip: () => undefined,
          getElement: () => null,
          remove: () => undefined,
        };
      },
      addPolyline: () => ({
        id: `stub_p_${nextId++}`,
        setPath: () => undefined,
        remove: () => undefined,
      }),
      clearOverlays: () => undefined,
      setSource: () => undefined,
      on: (event, fn) => {
        const set = listeners[event] as Set<typeof fn>;
        set.add(fn);
        return () => set.delete(fn);
      },
      destroy: () => undefined,
    };

    lastStubMap = {
      emit: (event, ...args) => {
        if (event === "click") {
          listeners.click.forEach((fn) => fn(args[0] as LatLng));
        } else if (event === "dragstart") {
          listeners.dragstart.forEach((fn) => fn());
        } else if (event === "moveend") {
          listeners.moveend.forEach((fn) => fn());
        } else if (event === "zoomend") {
          listeners.zoomend.forEach((fn) => fn());
        }
      },
      setPinContained: (contained) => {
        pinContained = contained;
      },
      fitBoundsMock,
    };

    return handle;
  };

  return {
    ...actual,
    createSpotwayMap: vi.fn(createStubMap),
  };
});

import { MapPickerModalInner } from "./MapPickerModalInner";

describe("MapPickerModal place proxy integration & 50001 fallback (T13)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useFakeTimers();
    lastStubMap = null;
    lastDraggableMarker = null;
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

    // Only 1 local candidate is within 150km of the anchor -> must NOT call fitBounds across continents!
    expect(lastStubMap?.fitBoundsMock).not.toHaveBeenCalled();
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
      lastStubMap?.emit("click", { lat: 35.012, lng: 135.771 });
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
      lastDraggableMarker?.emitDragStart({ lat: 35.012, lng: 135.771 });
      lastDraggableMarker?.emitDrag({ lat: 35.009, lng: 135.772 });
    });
    expect(screen.getByText("松手以更新标点位置")).toBeInTheDocument();

    await act(async () => {
      lastDraggableMarker?.emitDragEnd({ lat: 35.009, lng: 135.772 });
      await Promise.resolve();
      vi.advanceTimersByTime(180);
    });
    expect(revSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByText("三条大桥")).toBeInTheDocument();
  });
});
