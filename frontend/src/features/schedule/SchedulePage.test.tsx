import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { spotwayApi, type TripAggregateDTO, type TripItemDTO } from "@/lib/api";
import { getDayScheduleEntries } from "@/domain/helpers";
import type { Day, GuideItem } from "@/domain/types";
import { WorkspaceShell } from "../shell/WorkspaceShell";
import { buildPlottedStops } from "./ScheduleRouteMapInner";

vi.mock("./ScheduleRouteMap", () => ({
  ScheduleRouteMap: () => <div data-testid="schedule-route-map-stub" />,
}));

const TIMED_ITEM_ID = "01944200-0000-7000-8000-000000000201";
const STAY_ITEM_ID = "01944200-0000-7000-8000-000000000202";
const UNLOCATED_ITEM_ID = "01944200-0000-7000-8000-000000000203";

function makeScheduleAggregate(): TripAggregateDTO {
  const timedItem: TripItemDTO = {
    id: TIMED_ITEM_ID,
    category: "attraction",
    name: "清水寺",
    day_id: "day_1",
    checkout_day_id: null,
    main_location: {
      name: "清水寺",
      address: "京都市东山区清水 1-294",
      lat: 34.9949,
      lng: 135.785,
      provider: "google",
      timezone: "Asia/Tokyo",
    },
    destination_location: null,
    open_slots: [{ start: "06:00", end: "18:00" }],
    closed_days: [],
    policy_check_in_time: "",
    policy_check_out_time: "",
    planned_start_time: "09:00",
    planned_end_time: "11:00",
    suggested_duration_min: 120,
    rating: null,
    per_capita: { amount: 500, currency: "JPY" },
    estimated_spend: { amount: 1000, currency: "JPY" },
    backup_locations: [],
    cover_media_id: null,
    content_blocks: [],
    version: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };

  const stayItem: TripItemDTO = {
    id: STAY_ITEM_ID,
    category: "stay",
    name: "京都虹夕诺雅",
    day_id: "day_1",
    checkout_day_id: "day_3",
    main_location: {
      name: "岚山",
      address: "京都市西京区",
      lat: 35.012,
      lng: 135.669,
      provider: "google",
      timezone: "Asia/Tokyo",
    },
    destination_location: null,
    open_slots: [],
    closed_days: [],
    policy_check_in_time: "15:00",
    policy_check_out_time: "12:00",
    planned_start_time: "",
    planned_end_time: "",
    suggested_duration_min: null,
    rating: 5,
    per_capita: null,
    estimated_spend: {
      amount: 80000,
      currency: "JPY",
      stay_mode: "nightly",
      nightly_amounts: [40000, 40000],
    },
    backup_locations: [],
    cover_media_id: null,
    content_blocks: [],
    version: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };

  const unlocatedItem: TripItemDTO = {
    id: UNLOCATED_ITEM_ID,
    category: "food",
    name: "京都抹茶甜品待定",
    day_id: null,
    checkout_day_id: null,
    main_location: null,
    destination_location: null,
    open_slots: [],
    closed_days: [],
    policy_check_in_time: "",
    policy_check_out_time: "",
    planned_start_time: "",
    planned_end_time: "",
    suggested_duration_min: 45,
    rating: null,
    per_capita: null,
    estimated_spend: null,
    backup_locations: [],
    cover_media_id: null,
    content_blocks: [],
    version: 1,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };

  return {
    trip: {
      id: "trip_1",
      title: "京都三日行",
      budget_currency: "JPY",
      budget_amount: 150000,
      start_date: "2026-10-01",
      version: 1,
    },
    days: [
      { id: "day_1", day_number: 1, theme_title: "东山古刹" },
      { id: "day_2", day_number: 2, theme_title: "岚山竹林" },
      { id: "day_3", day_number: 3, theme_title: "宇治茶乡" },
    ],
    items: [timedItem, stayItem, unlocatedItem],
    media_urls: {},
  };
}

function mockAuthAndTrip(agg: TripAggregateDTO) {
  vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
    id: "u1",
    display_name: "林屿",
    email: "linyu@example.com",
    avatar_url: "",
    access_status: "active",
  });
  vi.spyOn(spotwayApi, "getTrip").mockResolvedValueOnce(agg);
  vi.spyOn(spotwayApi, "getFxRates").mockResolvedValueOnce({
    rates_to_cny: {
      CNY: 1,
      JPY: 0.048,
      USD: 7.25,
      EUR: 7.85,
      HKD: 0.93,
      THB: 0.21,
      KRW: 0.0053,
    },
  });
}

describe("SchedulePage, ScheduleTimeline & AddStopsModal (T13)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("adds a day via PATCH /api/v1/trip with days_count = N + 1", async () => {
    const agg = makeScheduleAggregate();
    mockAuthAndTrip(agg);

    const updateTripSpy = vi.spyOn(spotwayApi, "updateTrip").mockResolvedValueOnce({
      trip: { ...agg.trip, version: 2 },
      days: [...agg.days, { id: "day_4", day_number: 4, theme_title: "" }],
      affected_items: [],
    });

    render(<WorkspaceShell initialView="schedule" />);

    const addDayBtn = await screen.findByRole("button", { name: "加一天" });
    fireEvent.click(addDayBtn);

    await waitFor(() => {
      expect(updateTripSpy).toHaveBeenCalledWith({
        version: 1,
        days_count: 4,
      });
      expect(screen.getAllByText(/Day 4/).length).toBeGreaterThan(0);
    });
  });

  it("deletes middle day via DELETE /trip/days/{id}, narrows stay via affected_items without undo", async () => {
    const agg = makeScheduleAggregate();
    mockAuthAndTrip(agg);

    const deleteDaySpy = vi.spyOn(spotwayApi, "deleteDay").mockResolvedValueOnce({
      deleted_day_id: "day_2",
      days: [
        { id: "day_1", day_number: 1, theme_title: "东山古刹" },
        { id: "day_3", day_number: 2, theme_title: "宇治茶乡" },
      ],
      affected_items: [
        {
          id: STAY_ITEM_ID,
          day_id: "day_1",
          checkout_day_id: "day_3",
          estimated_spend: {
            amount: 40000,
            currency: "JPY",
            stay_mode: "nightly",
            nightly_amounts: [40000],
          },
          version: 2,
        },
      ],
    });

    render(<WorkspaceShell initialView="schedule" />);

    // Switch to Day 2
    const day2Tab = await screen.findByRole("tab", { name: /Day 2/ });
    fireEvent.click(day2Tab);

    // Open Day 2 more menu -> Delete day
    const moreBtn = await screen.findByRole("button", { name: "Day 2 更多操作" });
    fireEvent.click(moreBtn);
    fireEvent.click(await screen.findByText("删除这一天"));

    fireEvent.click(await screen.findByRole("button", { name: "确认删除" }));

    await waitFor(() => {
      expect(deleteDaySpy).toHaveBeenCalledWith("day_2");
      // Total days shrunk from 3 to 2 and stay nightly spend updated to 40,000 + 1,000 = 41,000
      expect(screen.getAllByText("2 天").length).toBeGreaterThan(0);
      expect(screen.getAllByText(/41,000/).length).toBeGreaterThan(0);
    });
    // Day deletion must NOT offer server Undo button
    expect(screen.queryByRole("button", { name: "撤销" })).not.toBeInTheDocument();
  });

  it("clears day via single batch-schedule(null) and restores via UndoToastBar", async () => {
    const agg = makeScheduleAggregate();
    mockAuthAndTrip(agg);

    const batchSpy = vi
      .spyOn(spotwayApi, "batchSchedule")
      .mockResolvedValueOnce({
        affected_items: [
          {
            id: TIMED_ITEM_ID,
            day_id: null,
            checkout_day_id: null,
            estimated_spend: { amount: 1000, currency: "JPY" },
            version: 2,
          },
          {
            id: STAY_ITEM_ID,
            day_id: null,
            checkout_day_id: null,
            estimated_spend: {
              amount: 80000,
              currency: "JPY",
              stay_mode: "nightly",
              nightly_amounts: [40000, 40000],
            },
            version: 2,
          },
        ],
      })
      .mockResolvedValueOnce({
        affected_items: [
          {
            id: TIMED_ITEM_ID,
            day_id: "day_1",
            checkout_day_id: null,
            estimated_spend: { amount: 1000, currency: "JPY" },
            version: 3,
          },
          {
            id: STAY_ITEM_ID,
            day_id: "day_1",
            checkout_day_id: "day_2",
            estimated_spend: {
              amount: 40000,
              currency: "JPY",
              stay_mode: "nightly",
              nightly_amounts: [40000],
            },
            version: 3,
          },
        ],
      });
    vi.spyOn(spotwayApi, "patchItem").mockResolvedValueOnce({
      ...agg.items[1],
      version: 4,
    });

    render(<WorkspaceShell initialView="schedule" />);

    const moreBtn = await screen.findByRole("button", { name: "Day 1 更多操作" });
    fireEvent.click(moreBtn);
    fireEvent.click(await screen.findByText("清空当天行程"));
    fireEvent.click(await screen.findByRole("button", { name: "确认清空" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith(null, [TIMED_ITEM_ID, STAY_ITEM_ID]);
    });

    const undoBtn = await screen.findByRole("button", { name: "撤销" });
    fireEvent.click(undoBtn);

    await waitFor(() => {
      expect(batchSpy).toHaveBeenNthCalledWith(2, "day_1", [
        TIMED_ITEM_ID,
        STAY_ITEM_ID,
      ]);
    });
  });

  it("soft-validates unlocated item via AddStopsModal into 待补充信息 section", async () => {
    const agg = makeScheduleAggregate();
    mockAuthAndTrip(agg);

    const batchSpy = vi.spyOn(spotwayApi, "batchSchedule").mockResolvedValueOnce({
      affected_items: [
        {
          id: UNLOCATED_ITEM_ID,
          day_id: "day_1",
          checkout_day_id: null,
          estimated_spend: null,
          version: 2,
        },
      ],
    });

    render(<WorkspaceShell initialView="schedule" />);

    const addStopBtn = await screen.findByRole("button", { name: /添加行程/ });
    fireEvent.click(addStopBtn);

    const checkbox = await screen.findByRole("checkbox", {
      name: "选择 京都抹茶甜品待定",
    });
    fireEvent.click(checkbox);

    fireEvent.click(screen.getByRole("button", { name: /加入 Day 1（1）/ }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith("day_1", [UNLOCATED_ITEM_ID]);
      expect(screen.getByText("待补充信息")).toBeInTheDocument();
      expect(screen.getByText("京都抹茶甜品待定")).toBeInTheDocument();
    });
  });

  it("shows single empty-state 添加行程 button and concise copy on an empty 1-day trip", async () => {
    const emptyAgg: TripAggregateDTO = {
      trip: {
        id: "trip_empty",
        title: "未命名旅行",
        budget_currency: "JPY",
        budget_amount: null,
        start_date: "",
        version: 1,
      },
      days: [{ id: "day_1", day_number: 1, theme_title: "" }],
      items: [],
      media_urls: {},
    };
    mockAuthAndTrip(emptyAgg);

    render(<WorkspaceShell initialView="schedule" />);

    expect(await screen.findByText("从清单添加，或新建当天行程")).toBeInTheDocument();
    expect(screen.queryByText(/从清单排入站点/)).not.toBeInTheDocument();
    // Only the timeline empty state (plus header bar if visible) — no duplicate button in map empty state
    const addButtons = screen.getAllByRole("button", { name: "添加行程" });
    expect(addButtons.length).toBeLessThanOrEqual(2);
    expect(screen.queryByText("从清单挑选地点，或新建站点排入当天。")).not.toBeInTheDocument();
  });

  it("renders direct on-card photo strip and Day gallery pill opening PhotoLightboxModal without opening guide sheet", async () => {
    const agg = makeScheduleAggregate();
    agg.items[0] = {
      ...agg.items[0],
      cover_media_id: "media_kiyomizu_1",
      content_blocks: [
        { id: "img_1", type: "image", imageId: "media_kiyomizu_1", caption: "清水舞台晨景" },
        { id: "img_2", type: "image", imageId: "media_kiyomizu_2", caption: "三年坂入口" },
      ],
    };
    agg.media_urls = {
      media_kiyomizu_1: "https://s3.example.com/signed/kiyomizu_1.jpg",
      media_kiyomizu_2: "https://s3.example.com/signed/kiyomizu_2.jpg",
    };
    mockAuthAndTrip(agg);

    render(<WorkspaceShell initialView="schedule" />);

    // 1. Direct photo tile on the stop card opens fullscreen lightbox at the exact clicked index
    const secondPhotoBtn = await screen.findByRole("button", {
      name: /查看 清水寺 第 2 张图片：三年坂入口/,
    });
    fireEvent.click(secondPhotoBtn);

    const lightboxImg = await waitFor(() => {
      const el = document.querySelector("img.sw-iv-img") as HTMLImageElement | null;
      expect(el).not.toBeNull();
      return el!;
    });
    expect(lightboxImg.getAttribute("src")).toBe("https://s3.example.com/signed/kiyomizu_2.jpg");

    // Close lightbox via close button
    fireEvent.click(screen.getByRole("button", { name: /关闭/ }));
    await waitFor(() => {
      expect(document.querySelector("img.sw-iv-img")).toBeNull();
    });

    // 2. Day masthead stacked gallery pill opens the day-wide gallery lightbox
    const dayGalleryBtn = screen.getByRole("button", { name: /查看 Day 1 图集（共 2 张图片）/ });
    fireEvent.click(dayGalleryBtn);

    await waitFor(() => {
      expect(screen.getByText("Day 1 图集")).toBeInTheDocument();
    });
  });

  it("F12: projects cross-day transport map pins per day role and renders +2 dayOffset in timeline time popover", async () => {
    const days: Day[] = [
      { id: "day_1", title: "出发", dayNumber: 1 },
      { id: "day_2", title: "在途", dayNumber: 2 },
      { id: "day_3", title: "抵达", dayNumber: 3 },
    ];
    const crossFlight: GuideItem = {
      id: "tr_cross",
      category: "transport",
      name: "PVG 直飞 JFK",
      dayId: "day_1",
      checkoutDayId: "day_3",
      mainLocation: {
        mode: "coords",
        name: "上海浦东机场",
        address: "上海",
        lat: 31.1443,
        lng: 121.8083,
        provider: "amap",
        timezone: "Asia/Shanghai",
      },
      destinationLocation: {
        mode: "coords",
        name: "肯尼迪国际机场",
        address: "New York",
        lat: 40.6413,
        lng: -73.7781,
        provider: "google",
        timezone: "America/New_York",
      },
      backupLocations: [],
      openStart: "",
      openEnd: "",
      openSlots: [],
      closedDays: [],
      checkInTime: "",
      checkOutTime: "",
      rating: null,
      perCapita: null,
      suggestedDurationMin: 3840,
      arrivalTime: "09:00",
      departureTime: "13:00",
      budget: null,
      note: "",
      imageIds: [],
      coverImageId: null,
      contentBlocks: [],
      version: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };

    // 1. Depart day plots ONLY origin (no cross-continent dest leg)
    const d1Plotted = buildPlottedStops(
      getDayScheduleEntries([crossFlight], days, "day_1"),
      "2026-10-01",
    );
    expect(d1Plotted).toHaveLength(1);
    expect(d1Plotted[0].transportRole).toBe("depart");
    expect(d1Plotted[0].transportMeta?.dayDiff).toBe(2);
    expect(d1Plotted[0].rawLat).toBeCloseTo(31.1443);
    expect(d1Plotted[0].plotDestLocation).toBeNull();

    // 2. Transit day skips plotting cross-continent pins altogether
    const d2Plotted = buildPlottedStops(
      getDayScheduleEntries([crossFlight], days, "day_2"),
      "2026-10-01",
    );
    expect(d2Plotted).toHaveLength(0);

    // 3. Arrive day plots ONLY destination hub (JFK) without yesterday's origin
    const d3Plotted = buildPlottedStops(
      getDayScheduleEntries([crossFlight], days, "day_3"),
      "2026-10-01",
    );
    expect(d3Plotted).toHaveLength(1);
    expect(d3Plotted[0].transportRole).toBe("arrive");
    expect(d3Plotted[0].transportMeta?.dayDiff).toBe(2);
    expect(d3Plotted[0].rawLat).toBeCloseTo(40.6413);
    expect(d3Plotted[0].plotDestLocation).toBeNull();

    // 4. Same-day transport still plots both origin and destination leg
    const sameDayTrain: GuideItem = {
      ...crossFlight,
      id: "tr_same",
      checkoutDayId: null,
    };
    const sameDayPlotted = buildPlottedStops(
      getDayScheduleEntries([sameDayTrain], days, "day_1"),
      "2026-10-01",
    );
    expect(sameDayPlotted).toHaveLength(1);
    expect(sameDayPlotted[0].transportRole).toBeNull();
    expect(sameDayPlotted[0].plotDestLocation?.name).toBe("肯尼迪国际机场");

    // 5. ScheduleTimeline inline time popover displays +2 (not hidden by dayOffset === 1)
    const agg = makeScheduleAggregate();
    const crossFlightDto: TripItemDTO = {
      id: "01944200-0000-7000-8000-000000000299",
      category: "transport",
      name: "东京至札幌长途列车",
      day_id: "day_1",
      checkout_day_id: "day_3",
      main_location: {
        name: "东京站",
        address: "东京",
        lat: 35.6812,
        lng: 139.7671,
        provider: "google",
        timezone: "Asia/Tokyo",
      },
      destination_location: {
        name: "札幌站",
        address: "札幌",
        lat: 43.0687,
        lng: 141.3508,
        provider: "google",
        timezone: "Asia/Tokyo",
      },
      open_slots: [],
      closed_days: [],
      policy_check_in_time: "",
      policy_check_out_time: "",
      planned_start_time: "09:00",
      planned_end_time: "13:00",
      suggested_duration_min: 3120,
      rating: null,
      per_capita: null,
      estimated_spend: null,
      backup_locations: [],
      cover_media_id: null,
      content_blocks: [],
      version: 1,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    agg.items = [crossFlightDto];
    mockAuthAndTrip(agg);

    render(<WorkspaceShell initialView="schedule" />);

    const timeTrigger = await screen.findByRole("button", {
      name: /调整 东京至札幌长途列车/,
    });
    fireEvent.click(timeTrigger);

    await waitFor(() => {
      const dialog = screen.getByRole("dialog", { name: "调整 东京至札幌长途列车 时间" });
      expect(dialog.textContent).toContain("+2");
    });
  });
});
