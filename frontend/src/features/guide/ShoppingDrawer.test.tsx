import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import {
  API_ERROR_CODES,
  ApiError,
  spotwayApi,
  type TripAggregateDTO,
  type TripItemDTO,
} from "@/lib/api";
import { TooltipProvider } from "@/components/motion/tooltip";
import type { Day, GuideItem } from "@/domain/types";
import { WorkspaceShell } from "../shell/WorkspaceShell";
import { ShoppingDrawer } from "./ShoppingDrawer";

const FOOD_ID = "01944200-0000-7000-8000-000000000101";

function makeAggregate(): TripAggregateDTO {
  const foodItem: TripItemDTO = {
    id: FOOD_ID,
    category: "food",
    name: "面屋猪一",
    day_id: "day_1",
    checkout_day_id: null,
    main_location: {
      name: "面屋猪一 本店",
      address: "京都下京区",
      lat: 35.001,
      lng: 135.768,
      provider: "google",
      timezone: "Asia/Tokyo",
    },
    destination_location: null,
    open_slots: [{ start: "11:00", end: "14:30" }],
    closed_days: [3],
    policy_check_in_time: "",
    policy_check_out_time: "",
    planned_start_time: "12:00",
    planned_end_time: "13:00",
    suggested_duration_min: 60,
    rating: 4.5,
    per_capita: { amount: 1800, currency: "JPY" },
    estimated_spend: { amount: 3600, currency: "JPY" },
    backup_locations: [
      {
        id: "bk_1",
        name: "面屋猪一 离れ",
        address: "京都高辻通",
        lat: 35.002,
        lng: 135.762,
        provider: "google",
        open_slots: [{ start: "17:30", end: "21:00" }],
        closed_days: [1],
        rating: 4.0,
      },
    ],
    cover_media_id: null,
    content_blocks: [{ id: "b1", type: "paragraph", text: "招牌白酱油拉面" }],
    version: 2,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };

  return {
    trip: {
      id: "trip_1",
      title: "京都秋日行",
      budget_currency: "JPY",
      budget_amount: 100000,
      start_date: "2026-10-01",
      version: 1,
    },
    days: [
      { id: "day_1", day_number: 1, theme_title: "东山" },
      { id: "day_2", day_number: 2, theme_title: "岚山" },
    ],
    items: [foodItem],
    media_urls: {},
  };
}

function mockAuthenticatedShell(agg: TripAggregateDTO) {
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

describe("ShoppingDrawer persistence, queue, backup swap & media upload (T12)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("creates new item with client UUIDv7 on first save and immediately locks category", async () => {
    const agg = makeAggregate();
    mockAuthenticatedShell(agg);

    const createSpy = vi
      .spyOn(spotwayApi, "createItem")
      .mockImplementationOnce(async (payload) => ({
        id: payload.id ?? "fallback",
        category: payload.category,
        name: payload.name,
        day_id: payload.day_id ?? null,
        checkout_day_id: null,
        main_location: payload.main_location ?? null,
        destination_location: null,
        open_slots: payload.open_slots ?? [],
        closed_days: payload.closed_days ?? [],
        policy_check_in_time: "",
        policy_check_out_time: "",
        planned_start_time: "",
        planned_end_time: "",
        suggested_duration_min: null,
        rating: null,
        per_capita: null,
        estimated_spend: null,
        backup_locations: [],
        cover_media_id: null,
        content_blocks: payload.content_blocks ?? [],
        version: 1,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      }));

    const patchSpy = vi
      .spyOn(spotwayApi, "patchItem")
      .mockImplementationOnce(async (id, payload) => ({
        id,
        category: "shopping",
        name: payload.name ?? "",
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
        suggested_duration_min: null,
        rating: null,
        per_capita: null,
        estimated_spend: null,
        backup_locations: [],
        cover_media_id: null,
        content_blocks: [],
        version: 2,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      }));

    render(<WorkspaceShell initialView="guide" />);

    // Open create drawer via the magnetic "新增" button -> choose "购物"
    const addBtn = await screen.findByRole("button", { name: "新增" });
    fireEvent.click(addBtn);
    const shopOption = await screen.findByRole("menuitem", { name: /购物/ });
    fireEvent.click(shopOption);

    // Before first save, category switcher button is available
    expect(
      await screen.findByRole("button", { name: /选择分类，当前/ }),
    ).toBeInTheDocument();

    const titleInput = screen.getByPlaceholderText("无标题");
    fireEvent.change(titleInput, { target: { value: "京都手账本" } });

    // Trigger Cmd+S in-place save so drawer remains open after POST
    fireEvent.keyDown(window, { key: "s", metaKey: true });

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1);
    });
    const createdPayload = createSpy.mock.calls[0][0];
    expect(createdPayload.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(createdPayload.name).toBe("京都手账本");

    // Category switcher is now locked to static pill
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: /选择分类，当前/ }),
      ).not.toBeInTheDocument();
    });

    // Subsequent edit triggers PATCH without `category` and without `content_blocks`
    fireEvent.change(titleInput, { target: { value: "京都限定手账本" } });
    fireEvent.keyDown(window, { key: "s", metaKey: true });

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledTimes(1);
    });
    const patchBody = patchSpy.mock.calls[0][1];
    expect(patchBody).toEqual({
      version: 1,
      name: "京都限定手账本",
    });
    expect("category" in patchBody).toBe(false);
    expect("content_blocks" in patchBody).toBe(false);
  });

  it("serializes rapid double-saves with latest version and omits unchanged content_blocks", async () => {
    const agg = makeAggregate();
    mockAuthenticatedShell(agg);

    let resolveFirst!: (val: TripItemDTO) => void;
    const firstPromise = new Promise<TripItemDTO>((res) => {
      resolveFirst = res;
    });

    const patchSpy = vi
      .spyOn(spotwayApi, "patchItem")
      .mockImplementationOnce(() => firstPromise)
      .mockImplementationOnce(async (_id, payload) => ({
        ...agg.items[0],
        name: payload.name ?? agg.items[0].name,
        version: 4,
      }));

    render(<WorkspaceShell initialView="guide" />);

    fireEvent.click(await screen.findByRole("button", { name: "编辑 面屋猪一" }));
    const titleInput = await screen.findByPlaceholderText("无标题");

    // Save #1 while still in-flight
    fireEvent.change(titleInput, { target: { value: "面屋猪一 A" } });
    fireEvent.keyDown(window, { key: "s", metaKey: true });

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledTimes(1);
    });
    expect(patchSpy.mock.calls[0][1]).toEqual({ version: 2, name: "面屋猪一 A" });
    expect("content_blocks" in patchSpy.mock.calls[0][1]).toBe(false);

    // Save #2 immediately while Save #1 is still in-flight
    fireEvent.change(titleInput, { target: { value: "面屋猪一 B" } });
    fireEvent.keyDown(window, { key: "s", metaKey: true });

    // Still only 1 in-flight HTTP request
    expect(patchSpy).toHaveBeenCalledTimes(1);

    // Resolve Save #1 with version: 3 -> Save #2 fires automatically with version: 3
    resolveFirst({
      ...agg.items[0],
      name: "面屋猪一 A",
      version: 3,
    });

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledTimes(2);
    });
    expect(patchSpy.mock.calls[1][1]).toEqual({ version: 3, name: "面屋猪一 B" });
    expect("content_blocks" in patchSpy.mock.calls[1][1]).toBe(false);
  });

  it("swaps backup location to main atomically via PATCH and adopts server timezone", async () => {
    const agg = makeAggregate();
    mockAuthenticatedShell(agg);

    const patchSpy = vi
      .spyOn(spotwayApi, "patchItem")
      .mockImplementationOnce(async (_id, payload) => ({
        ...agg.items[0],
        main_location: payload.main_location
          ? { ...payload.main_location, timezone: "America/New_York" }
          : agg.items[0].main_location,
        open_slots: payload.open_slots ?? [],
        closed_days: payload.closed_days ?? [],
        rating: payload.rating ?? null,
        backup_locations: payload.backup_locations ?? [],
        version: 3,
      }));

    render(<WorkspaceShell initialView="guide" />);

    fireEvent.click(await screen.findByRole("button", { name: "编辑 面屋猪一" }));

    // Expand backup card and click merged promote action "设为主地点"
    fireEvent.click(await screen.findByRole("button", { name: /配置/ }));
    fireEvent.click(await screen.findByRole("button", { name: /设为主地点/ }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledTimes(1);
    });
    const sent = patchSpy.mock.calls[0][1];
    expect(sent.version).toBe(2);
    expect(sent.main_location?.name).toBe("面屋猪一 离れ");
    expect(sent.open_slots).toEqual([{ start: "17:30", end: "21:00" }]);
    expect(sent.closed_days).toEqual([1]);
    expect(sent.rating).toBe(4);
    expect(sent.backup_locations?.[0]?.name).toBe("面屋猪一 本店");
    expect("content_blocks" in sent).toBe(false);

    // Server-returned timezone (America/New_York -> 纽约) reconciled into time display
    await waitFor(() => {
      expect(screen.getAllByText(/纽约/).length).toBeGreaterThan(0);
    });
  });

  it("surfaces refresh prompt on cross-device 30002 version conflict", async () => {
    const agg = makeAggregate();
    mockAuthenticatedShell(agg);

    vi.spyOn(spotwayApi, "patchItem").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.VERSION_CONFLICT, "version conflict", 409),
    );

    render(<WorkspaceShell initialView="guide" />);

    fireEvent.click(await screen.findByRole("button", { name: "编辑 面屋猪一" }));
    const titleInput = await screen.findByPlaceholderText("无标题");
    fireEvent.change(titleInput, { target: { value: "面屋猪一 冲突测试" } });
    fireEvent.keyDown(window, { key: "s", metaKey: true });

    expect(
      await screen.findByText("内容已被其他设备更新"),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "刷新" })).toBeInTheDocument();
  });

  it("uploads image via POST /api/v1/media and registers URL in mediaMap immediately", async () => {
    const agg = makeAggregate();
    mockAuthenticatedShell(agg);

    const uploadSpy = vi.spyOn(spotwayApi, "uploadMedia").mockResolvedValueOnce({
      id: "media_uploaded_1",
      url: "https://s3.example.com/signed/media_uploaded_1.jpg",
      mime_type: "image/jpeg",
      size_bytes: 1234,
    });

    render(<WorkspaceShell initialView="guide" />);

    fireEvent.click(await screen.findByRole("button", { name: "编辑 面屋猪一" }));

    const fileInput = document.querySelector(
      'input[type="file"]',
    ) as HTMLInputElement;
    expect(fileInput).not.toBeNull();

    const file = new File([new Uint8Array([0xff, 0xd8, 0xff])], "ramen.jpg", {
      type: "image/jpeg",
    });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(uploadSpy).toHaveBeenCalledTimes(1);
    });

    await waitFor(() => {
      const uploadedImg = document.querySelector(
        'img[src="https://s3.example.com/signed/media_uploaded_1.jpg"]',
      );
      expect(uploadedImg).not.toBeNull();
    });
  });

  it("morphs Save button into 已保存 while keeping 保存并继续新增 visible after saving in create mode", async () => {
    const agg = makeAggregate();
    mockAuthenticatedShell(agg);

    const createSpy = vi
      .spyOn(spotwayApi, "createItem")
      .mockImplementationOnce(async (payload) => ({
        id: payload.id ?? "created-1",
        category: payload.category,
        name: payload.name,
        day_id: null,
        checkout_day_id: null,
        main_location: null,
        destination_location: null,
        open_slots: payload.open_slots ?? [],
        closed_days: [],
        policy_check_in_time: "",
        policy_check_out_time: "",
        planned_start_time: "",
        planned_end_time: "",
        suggested_duration_min: null,
        rating: null,
        per_capita: null,
        estimated_spend: null,
        backup_locations: [],
        cover_media_id: null,
        content_blocks: payload.content_blocks ?? [],
        version: 1,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
      }));

    render(<WorkspaceShell initialView="guide" />);

    fireEvent.click(await screen.findByRole("button", { name: "新增" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /美食/ }));

    // Sticker category switcher popover works before creation
    const catTrigger = await screen.findByRole("button", { name: /选择分类，当前：美食/ });
    fireEvent.click(catTrigger);
    expect(await screen.findByRole("option", { name: /购物/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: /美食/ }));

    const titleInput = screen.getByPlaceholderText("无标题");
    fireEvent.change(titleInput, { target: { value: "抹茶巴菲" } });

    // Explicit Save morph button is visible and persists in-place
    const saveBtn = screen.getByRole("button", { name: "保存" });
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledTimes(1);
    });

    // Save button morphs to 已保存, and 保存并继续新增 stays visible!
    expect(await screen.findByRole("button", { name: "已保存" })).toBeInTheDocument();
    const saveContinueBtn = screen.getByRole("button", { name: /保存并继续新增/ });
    expect(saveContinueBtn).toBeInTheDocument();

    // Clicking 保存并继续新增 while clean resets to a fresh blank draft with category switcher unlocked
    fireEvent.click(saveContinueBtn);
    await waitFor(() => {
      expect(screen.getByPlaceholderText("无标题")).toHaveValue("");
      expect(screen.getByRole("button", { name: /选择分类，当前/ })).toBeInTheDocument();
    });
  });

  it("F9: clicking 刷新 after 30002 conflict reloads open drawer draft and subsequent edit sends refreshed version", async () => {
    const agg = makeAggregate();
    mockAuthenticatedShell(agg);

    const refreshedAgg: TripAggregateDTO = {
      ...agg,
      items: [
        {
          ...agg.items[0],
          name: "面屋猪一 远端新版",
          version: 5,
        },
      ],
    };

    const getTripSpy = vi
      .spyOn(spotwayApi, "getTrip")
      .mockResolvedValueOnce(refreshedAgg);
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

    const patchSpy = vi
      .spyOn(spotwayApi, "patchItem")
      .mockRejectedValueOnce(
        new ApiError(API_ERROR_CODES.VERSION_CONFLICT, "version conflict", 409),
      )
      .mockImplementationOnce(async (_id, payload) => ({
        ...refreshedAgg.items[0],
        name: payload.name ?? refreshedAgg.items[0].name,
        version: payload.version + 1,
      }));

    render(<WorkspaceShell initialView="guide" />);

    fireEvent.click(await screen.findByRole("button", { name: "编辑 面屋猪一" }));
    const titleInput = await screen.findByPlaceholderText("无标题");
    fireEvent.change(titleInput, { target: { value: "面屋猪一 冲突测试" } });
    fireEvent.keyDown(window, { key: "s", metaKey: true });

    const refreshBtn = await screen.findByRole("button", { name: "刷新" });
    fireEvent.click(refreshBtn);

    await waitFor(() => {
      expect(getTripSpy).toHaveBeenCalledTimes(2);
      expect(titleInput).toHaveValue("面屋猪一 远端新版");
    });

    // Edit title back to previously attempted string — must NOT be dropped by stale diff and must send version: 5
    fireEvent.change(titleInput, { target: { value: "面屋猪一 冲突测试" } });
    fireEvent.keyDown(window, { key: "s", metaKey: true });

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledTimes(2);
    });
    expect(patchSpy.mock.calls[1][1]).toEqual({
      version: 5,
      name: "面屋猪一 冲突测试",
    });
  });

  it("F11: clicking 取消 on an unsaved new draft discards without calling POST createItem", async () => {
    const agg = makeAggregate();
    mockAuthenticatedShell(agg);

    const createSpy = vi.spyOn(spotwayApi, "createItem");

    render(<WorkspaceShell initialView="guide" />);

    fireEvent.click(await screen.findByRole("button", { name: "新增" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /购物/ }));

    const titleInput = await screen.findByPlaceholderText("无标题");
    fireEvent.change(titleInput, { target: { value: "误建手账本" } });

    fireEvent.click(screen.getByRole("button", { name: "取消" }));

    // Confirm discard dialog appears and does not silently POST
    expect(await screen.findByText("放弃未保存的新建草稿？")).toBeInTheDocument();
    expect(createSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "放弃草稿" }));

    await waitFor(() => {
      expect(screen.queryByPlaceholderText("无标题")).not.toBeInTheDocument();
    });
    expect(createSpy).not.toHaveBeenCalled();
  });

  it("F13: cross-day transport in ShoppingDrawer shows multi-day range in topbar & collapsed summary and preserves multi-day duration on endpoint change", async () => {
    const days: Day[] = [
      { id: "day_1", title: "出发", dayNumber: 1 },
      { id: "day_2", title: "在途", dayNumber: 2 },
      { id: "day_3", title: "抵达", dayNumber: 3 },
    ];
    const crossTransport: GuideItem = {
      id: "01944200-0000-7000-8000-000000000199",
      category: "transport",
      name: "东京至大阪长途渡轮",
      dayId: "day_1",
      checkoutDayId: "day_3",
      mainLocation: {
        mode: "coords",
        name: "东京港",
        address: "东京都",
        lat: 35.63,
        lng: 139.78,
        provider: "google",
        timezone: "Asia/Tokyo",
      },
      destinationLocation: {
        mode: "coords",
        name: "大阪港",
        address: "大阪府",
        lat: 34.65,
        lng: 135.43,
        provider: "google",
        timezone: "Asia/Tokyo",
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
      suggestedDurationMin: 3120,
      arrivalTime: "09:00",
      departureTime: "13:00",
      budget: null,
      note: "",
      imageIds: [],
      coverImageId: null,
      contentBlocks: [{ id: "b1", type: "paragraph", text: "" }],
      version: 1,
      createdAt: "2026-01-01T00:00:00Z",
      updatedAt: "2026-01-01T00:00:00Z",
    };

    const onSave = vi.fn(async (data) => ({
      ...crossTransport,
      ...data,
    }));

    render(
      <TooltipProvider delay={0} closeDelay={0} skipDelay={0}>
        <ShoppingDrawer
          isOpen={true}
          hasSubModalOpen={false}
          editingItem={crossTransport}
          defaultCurrency="JPY"
          days={days}
          startDate="2026-10-01"
          mediaMap={{}}
          onRegisterMedia={vi.fn()}
          onRequestMapPick={(opts) => {
            opts.onPicked({
              name: "神户港",
              address: "兵库县神户市",
              lat: 34.68,
              lng: 135.19,
              provider: "google",
              timezone: "Asia/Tokyo",
            });
          }}
          onClose={vi.fn()}
          onSave={onSave}
        />
      </TooltipProvider>,
    );

    // Topbar date chip shows full cross-day span (D1–D3 · +2天), not single Day 1
    expect(screen.getByText("D1–D3 · +2天")).toBeInTheDocument();

    // Collapse properties -> summary bar also shows full cross-day span (Day 1–Day 3 · +2天)
    fireEvent.click(screen.getByRole("button", { name: /收起属性/ }));
    expect(screen.getByText("Day 1–Day 3 · +2天")).toBeInTheDocument();

    // Expand properties back and replace destination endpoint
    fireEvent.click(screen.getByText("Day 1–Day 3 · +2天"));
    fireEvent.click(screen.getByRole("button", { name: "更换目的地 大阪港" }));

    // Trigger explicit save -> duration must stay 3120m (52h across +2 days), NOT overwritten to 240m (4h)
    fireEvent.keyDown(window, { key: "s", metaKey: true });

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
    });
    const savedPayload = onSave.mock.calls[0][0];
    expect(savedPayload.destinationLocation).toMatchObject({ name: "神户港" });
    expect(savedPayload.suggestedDurationMin).toBe(3120);
  });
});
