import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { TooltipProvider } from "@/components/motion/tooltip";
import { computeTripBudgetAnalytics } from "@/domain/helpers";
import type { Day, GuideItem } from "@/domain/types";
import { spotwayApi, type TripAggregateDTO } from "@/lib/api";
import { WorkspaceShell } from "../shell/WorkspaceShell";
import { GuidePage } from "./GuidePage";
import { PhotoLightboxModal } from "./PhotoLightboxModal";

const DAYS: Day[] = [
  { id: "day_1", title: "东山", dayNumber: 1 },
  { id: "day_2", title: "岚山", dayNumber: 2 },
];

const FOOD_ITEM: GuideItem = {
  id: "01944200-0000-7000-8000-000000000010",
  category: "food",
  name: "面屋猪一",
  dayId: null,
  mainLocation: {
    mode: "coords",
    name: "面屋猪一 本店",
    address: "下京区惠比须之町",
    lat: 35.001,
    lng: 135.768,
    provider: "google",
    timezone: "Asia/Tokyo",
  },
  backupLocations: [],
  openStart: "11:00",
  openEnd: "14:30",
  openSlots: [{ start: "11:00", end: "14:30" }],
  closedDays: [],
  rating: 4.5,
  perCapita: { amount: 1800, currency: "JPY" },
  suggestedDurationMin: 60,
  arrivalTime: "",
  departureTime: "",
  budget: null,
  note: "清汤和牛拉面",
  imageIds: ["media_food_1"],
  coverImageId: "media_food_1",
  contentBlocks: [{ id: "cb1", type: "paragraph", text: "提前领号" }],
  version: 2,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

const SHOP_ITEM: GuideItem = {
  id: "01944200-0000-7000-8000-000000000011",
  category: "shopping",
  name: "中川政七商店",
  dayId: "day_1",
  mainLocation: {
    mode: "coords",
    name: "京都拉苦店",
    address: "中京区",
    lat: 35.004,
    lng: 135.76,
    provider: "google",
    timezone: "Asia/Tokyo",
  },
  backupLocations: [],
  openStart: "10:00",
  openEnd: "20:00",
  openSlots: [{ start: "10:00", end: "20:00" }],
  closedDays: [],
  rating: null,
  perCapita: null,
  suggestedDurationMin: 45,
  arrivalTime: "15:00",
  departureTime: "15:45",
  budget: { amount: 5000, currency: "JPY" },
  note: "麻织伴手礼",
  imageIds: [],
  coverImageId: null,
  contentBlocks: [],
  version: 1,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

describe("GuidePage, Gallery & Lightbox (T11)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("filters by category and schedule status, renders PerCapitaBadge without counting into spend", () => {
    const items = [FOOD_ITEM, SHOP_ITEM];
    const analytics = computeTripBudgetAnalytics(items, "JPY", 50000, "JPY");
    // Food has perCapita=1800 and budget=null; only Shop budget=5000 counts
    expect(analytics.totalSpent).toBe(5000);

    render(
      <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
        <GuidePage
          items={items}
          days={DAYS}
          startDate="2026-10-01"
          budgetAnalytics={analytics}
          displayCurrency="JPY"
          onChangeDisplayCurrency={vi.fn()}
          mediaMap={{ media_food_1: "https://s3.example.com/signed/media_food_1.jpg" }}
          layout="table"
          onChangeLayout={vi.fn()}
          onOpenCreate={vi.fn()}
          onOpenEdit={vi.fn()}
          onOpenBudgetCapSetting={vi.fn()}
          onDeleteItem={vi.fn()}
          onScheduleToDay={vi.fn()}
          onUnschedule={vi.fn()}
          onJumpToScheduleDay={vi.fn()}
          onOpenLightbox={vi.fn()}
          onPreviewLocation={vi.fn()}
        />
      </TooltipProvider>,
    );

    // Table column header is strictly "日程"
    expect(screen.getByRole("columnheader", { name: "日程" })).toBeInTheDocument();
    // PerCapitaBadge renders "每人"
    expect(screen.getByText("每人")).toBeInTheDocument();

    // Filter to unscheduled -> only food remains
    fireEvent.click(screen.getByRole("button", { name: /待安排/ }));
    expect(screen.getByText("面屋猪一")).toBeInTheDocument();
    expect(screen.queryByText("中川政七商店")).not.toBeInTheDocument();

    // Reset to all, then filter to shopping category
    fireEvent.click(screen.getByRole("button", { name: /全部\s*2/ }));
    fireEvent.click(screen.getByRole("button", { name: /购物\s*1/ }));
    expect(screen.getByText("中川政七商店")).toBeInTheDocument();
    expect(screen.queryByText("面屋猪一")).not.toBeInTheDocument();
  });

  it("sends minimal PATCH without content_blocks when scheduling inline from table", async () => {
    const agg: TripAggregateDTO = {
      trip: {
        id: "trip_1",
        title: "京都行",
        budget_currency: "JPY",
        budget_amount: null,
        start_date: "2026-10-01",
        version: 1,
      },
      days: [
        { id: "day_1", day_number: 1, theme_title: "东山" },
        { id: "day_2", day_number: 2, theme_title: "岚山" },
      ],
      items: [
        {
          id: FOOD_ITEM.id,
          category: "food",
          name: FOOD_ITEM.name,
          day_id: null,
          checkout_day_id: null,
          main_location: {
            name: "面屋猪一 本店",
            address: "下京区",
            lat: 35.001,
            lng: 135.768,
            provider: "google",
            timezone: "Asia/Tokyo",
          },
          destination_location: null,
          open_slots: [{ start: "11:00", end: "14:30" }],
          closed_days: [],
          policy_check_in_time: "",
          policy_check_out_time: "",
          planned_start_time: "",
          planned_end_time: "",
          suggested_duration_min: 60,
          rating: 4.5,
          per_capita: { amount: 1800, currency: "JPY" },
          estimated_spend: null,
          backup_locations: [],
          cover_media_id: "media_food_1",
          content_blocks: [{ id: "cb1", type: "paragraph", text: "提前领号" }],
          version: 2,
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      ],
      media_urls: {
        media_food_1: "https://s3.example.com/signed/media_food_1.jpg",
      },
    };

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
    const patchSpy = vi.spyOn(spotwayApi, "patchItem").mockResolvedValueOnce({
      ...agg.items[0],
      day_id: "day_2",
      version: 3,
    });

    render(<WorkspaceShell initialView="guide" />);

    const addPlanBtn = await screen.findByRole("button", {
      name: "将 面屋猪一 加入计划",
    });
    fireEvent.click(addPlanBtn);
    const day2Option = await screen.findByText(/Day 2/);
    fireEvent.click(day2Option);

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledTimes(1);
    });
    const [calledId, calledPayload] = patchSpy.mock.calls[0];
    expect(calledId).toBe(FOOD_ITEM.id);
    expect(calledPayload).toEqual({
      version: 2,
      day_id: "day_2",
    });
    expect("content_blocks" in calledPayload).toBe(false);
  });

  it("falls back to /api/v1/media/{id} on gallery and lightbox image load error", async () => {
    const items = [FOOD_ITEM];
    const analytics = computeTripBudgetAnalytics(items, "JPY", null, "JPY");

    const { container } = render(
      <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
        <GuidePage
          items={items}
          days={DAYS}
          startDate="2026-10-01"
          budgetAnalytics={analytics}
          displayCurrency="JPY"
          onChangeDisplayCurrency={vi.fn()}
          mediaMap={{ media_food_1: "https://s3.example.com/expired/media_food_1.jpg" }}
          layout="gallery"
          onChangeLayout={vi.fn()}
          onOpenCreate={vi.fn()}
          onOpenEdit={vi.fn()}
          onOpenBudgetCapSetting={vi.fn()}
          onDeleteItem={vi.fn()}
          onScheduleToDay={vi.fn()}
          onUnschedule={vi.fn()}
          onJumpToScheduleDay={vi.fn()}
          onOpenLightbox={vi.fn()}
          onPreviewLocation={vi.fn()}
        />
      </TooltipProvider>,
    );

    const galleryImg = container.querySelector("img") as HTMLImageElement;
    expect(galleryImg.getAttribute("src")).toBe(
      "https://s3.example.com/expired/media_food_1.jpg",
    );
    fireEvent.error(galleryImg);
    expect(galleryImg.getAttribute("src")).toContain("/api/v1/media/media_food_1");

    // Also verify PhotoLightboxModal 302 fallback
    render(
      <PhotoLightboxModal
        state={{
          title: "面屋猪一",
          urls: ["https://s3.example.com/expired/media_food_1.jpg"],
          mediaIds: ["media_food_1"],
          index: 0,
        }}
        onChangeIndex={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const lightboxImg = await waitFor(() => {
      const el = document.querySelector("img.sw-iv-img") as HTMLImageElement | null;
      expect(el).not.toBeNull();
      return el!;
    });
    expect(lightboxImg.getAttribute("src")).toBe(
      "https://s3.example.com/expired/media_food_1.jpg",
    );
    fireEvent.error(lightboxImg);
    await waitFor(() => {
      expect(lightboxImg.getAttribute("src")).toContain("/api/v1/media/media_food_1");
    });
  });

  it("renders uncapped unlimited budget, simplified 暂无 category empty copy, and radial add menu when list is empty", () => {
    const onOpenBudgetCapSetting = vi.fn();
    const onOpenCreate = vi.fn();
    const analytics = computeTripBudgetAnalytics([], "JPY", null, "JPY");

    const { container } = render(
      <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
        <GuidePage
          items={[]}
          days={DAYS}
          startDate="2026-10-01"
          budgetAnalytics={analytics}
          displayCurrency="JPY"
          onChangeDisplayCurrency={vi.fn()}
          mediaMap={{}}
          layout="table"
          onChangeLayout={vi.fn()}
          onOpenCreate={onOpenCreate}
          onOpenEdit={vi.fn()}
          onOpenBudgetCapSetting={onOpenBudgetCapSetting}
          onDeleteItem={vi.fn()}
          onScheduleToDay={vi.fn()}
          onUnschedule={vi.fn()}
          onJumpToScheduleDay={vi.fn()}
          onOpenLightbox={vi.fn()}
          onPreviewLocation={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByText("无上限")).toBeInTheDocument();
    expect(screen.getByText("暂无")).toBeInTheDocument();
    expect(screen.queryByText("暂无花费记录")).not.toBeInTheDocument();
    expect(screen.queryByText("+ 设置预算")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "设置上限" }));
    expect(onOpenBudgetCapSetting).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "预算无上限，点击设置预算上限" }));
    expect(onOpenBudgetCapSetting).toHaveBeenCalledTimes(2);

    const radialDock = container.querySelector('.sw-sticker-menu-dock[data-layout="radial"]');
    expect(radialDock).not.toBeNull();

    const addBtn = screen.getByRole("button", { name: "新增" });
    fireEvent.click(addBtn);
    expect(radialDock?.getAttribute("data-open")).toBe("true");
    fireEvent.click(screen.getByRole("menuitem", { name: /美食/ }));
    expect(onOpenCreate).toHaveBeenCalledWith("food");
  });

  it("debounces GuidePage search input by 450ms, flushes immediately on Enter/clear, and renders single-column category bars", () => {
    vi.useFakeTimers();
    try {
      const items = [FOOD_ITEM, SHOP_ITEM];
      const analytics = computeTripBudgetAnalytics(items, "JPY", 50000, "JPY");

      const { container } = render(
        <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
          <GuidePage
            items={items}
            days={DAYS}
            startDate="2026-10-01"
            budgetAnalytics={analytics}
            displayCurrency="JPY"
            onChangeDisplayCurrency={vi.fn()}
            mediaMap={{}}
            layout="table"
            onChangeLayout={vi.fn()}
            onOpenCreate={vi.fn()}
            onOpenEdit={vi.fn()}
            onOpenBudgetCapSetting={vi.fn()}
            onDeleteItem={vi.fn()}
            onScheduleToDay={vi.fn()}
            onUnschedule={vi.fn()}
            onJumpToScheduleDay={vi.fn()}
            onOpenLightbox={vi.fn()}
            onPreviewLocation={vi.fn()}
          />
        </TooltipProvider>,
      );

      // Single-column category row renders proportional bar + item count
      expect(container.querySelector('.sw-cat-rows[data-cols="1"] .sw-cat-row-bar')).not.toBeNull();
      expect(screen.getByText("1 项")).toBeInTheDocument();

      const searchInput = screen.getByLabelText("搜索清单");
      fireEvent.change(searchInput, { target: { value: "不存在的词" } });

      // Before 450ms debounce settles, table still displays items (no mid-typing empty flash)
      act(() => {
        vi.advanceTimersByTime(350);
      });
      expect(screen.getByText("面屋猪一")).toBeInTheDocument();
      expect(screen.queryByText("无匹配结果")).not.toBeInTheDocument();

      // After 450ms debounce settles, empty state appears
      act(() => {
        vi.advanceTimersByTime(150);
      });
      expect(screen.getByText("无匹配结果")).toBeInTheDocument();

      // Clicking "清空搜索" clears immediately without debounce lag
      fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
      expect(screen.getByText("面屋猪一")).toBeInTheDocument();

      // Pressing Enter flushes search immediately without waiting 450ms
      fireEvent.change(searchInput, { target: { value: "中川" } });
      fireEvent.keyDown(searchInput, { key: "Enter" });
      expect(screen.getByText("中川政七商店")).toBeInTheDocument();
      expect(screen.queryByText("面屋猪一")).not.toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("enables inline range scheduling for stay and transport in Table & Gallery while keeping food strictly single-day", () => {
    const threeDays: Day[] = [
      { id: "day_1", title: "东山", dayNumber: 1 },
      { id: "day_2", title: "鸭川", dayNumber: 2 },
      { id: "day_3", title: "岚山", dayNumber: 3 },
    ];
    const stayItem: GuideItem = {
      ...FOOD_ITEM,
      id: "01944200-0000-7000-8000-000000000020",
      category: "stay",
      name: "京都丽思卡尔顿",
      dayId: null,
      checkoutDayId: null,
      perCapita: null,
    };
    const transportItem: GuideItem = {
      ...FOOD_ITEM,
      id: "01944200-0000-7000-8000-000000000021",
      category: "transport",
      name: "夜班航班",
      dayId: null,
      checkoutDayId: null,
      rating: null,
      perCapita: null,
    };

    const onScheduleToDay = vi.fn();
    const onScheduleRange = vi.fn();
    const analytics = computeTripBudgetAnalytics(
      [FOOD_ITEM, stayItem, transportItem],
      "JPY",
      null,
      "JPY",
    );

    const { rerender } = render(
      <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
        <GuidePage
          items={[FOOD_ITEM, stayItem, transportItem]}
          days={threeDays}
          startDate="2026-10-01"
          budgetAnalytics={analytics}
          displayCurrency="JPY"
          onChangeDisplayCurrency={vi.fn()}
          mediaMap={{}}
          layout="table"
          onChangeLayout={vi.fn()}
          onOpenCreate={vi.fn()}
          onOpenEdit={vi.fn()}
          onOpenBudgetCapSetting={vi.fn()}
          onDeleteItem={vi.fn()}
          onScheduleToDay={onScheduleToDay}
          onScheduleRange={onScheduleRange}
          onUnschedule={vi.fn()}
          onJumpToScheduleDay={vi.fn()}
          onOpenLightbox={vi.fn()}
          onPreviewLocation={vi.fn()}
        />
      </TooltipProvider>,
    );

    // 1. Table view: food strictly uses single-day DaySelectMenu (no range grid)
    fireEvent.click(screen.getByRole("button", { name: "将 面屋猪一 加入计划" }));
    expect(screen.queryByRole("dialog", { name: /选择.*日期/ })).toBeNull();
    fireEvent.click(screen.getByText("Day 1"));
    expect(onScheduleToDay).toHaveBeenCalledWith(FOOD_ITEM, "day_1");

    // 2. Table view: stay opens 2-click range grid -> D1 to D3 commits (day_1, day_3)
    fireEvent.click(screen.getByRole("button", { name: "将 京都丽思卡尔顿 加入计划（支持区间）" }));
    const stayPop = screen.getByRole("dialog", { name: "选择入住与离店日期" });
    fireEvent.click(within(stayPop).getByRole("button", { name: /D1/ }));
    fireEvent.click(within(stayPop).getByRole("button", { name: /D3/ }));
    expect(onScheduleRange).toHaveBeenCalledWith(stayItem, "day_1", "day_3");

    // 3. Table view: transport opens 2-click range grid -> D1 to D2 commits (day_1, day_2)
    fireEvent.click(screen.getByRole("button", { name: "将 夜班航班 加入计划（支持区间）" }));
    const transportPop = screen.getByRole("dialog", { name: "选择出发与抵达日程日" });
    fireEvent.click(within(transportPop).getByRole("button", { name: /D1/ }));
    fireEvent.click(within(transportPop).getByRole("button", { name: /D2/ }));
    expect(onScheduleRange).toHaveBeenCalledWith(transportItem, "day_1", "day_2");

    // 4. Gallery view: transport also supports inline cross-day range & 1-click 当日抵达 shortcut
    onScheduleRange.mockClear();
    rerender(
      <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
        <GuidePage
          items={[FOOD_ITEM, stayItem, transportItem]}
          days={threeDays}
          startDate="2026-10-01"
          budgetAnalytics={analytics}
          displayCurrency="JPY"
          onChangeDisplayCurrency={vi.fn()}
          mediaMap={{}}
          layout="gallery"
          onChangeLayout={vi.fn()}
          onOpenCreate={vi.fn()}
          onOpenEdit={vi.fn()}
          onOpenBudgetCapSetting={vi.fn()}
          onDeleteItem={vi.fn()}
          onScheduleToDay={onScheduleToDay}
          onScheduleRange={onScheduleRange}
          onUnschedule={vi.fn()}
          onJumpToScheduleDay={vi.fn()}
          onOpenLightbox={vi.fn()}
          onPreviewLocation={vi.fn()}
        />
      </TooltipProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "将 夜班航班 加入计划（支持区间）" }));
    const galleryTransportPop = screen.getByRole("dialog", { name: "选择出发与抵达日程日" });
    fireEvent.click(within(galleryTransportPop).getByRole("button", { name: /D2/ }));
    fireEvent.click(within(galleryTransportPop).getByRole("button", { name: "当日抵达（D2）" }));
    expect(onScheduleRange).toHaveBeenCalledWith(transportItem, "day_2", null);
  });
});
