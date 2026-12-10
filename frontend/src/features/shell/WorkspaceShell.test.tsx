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
import { WorkspaceShell } from "./WorkspaceShell";

const ITEM_UUID = "01944200-0000-7000-8000-000000000001";
const STAY_UUID = "01944200-0000-7000-8000-000000000002";

function makeSampleAggregate(): TripAggregateDTO {
  const ramenItem: TripItemDTO = {
    id: ITEM_UUID,
    category: "food",
    name: "京都拉面小路",
    day_id: "day_1",
    checkout_day_id: null,
    main_location: {
      name: "京都站",
      address: "下京区",
      lat: 34.9858,
      lng: 135.7588,
      provider: "google",
      timezone: "Asia/Tokyo",
    },
    destination_location: null,
    open_slots: [{ start: "11:00", end: "22:00" }],
    closed_days: [],
    policy_check_in_time: "",
    policy_check_out_time: "",
    planned_start_time: "12:00",
    planned_end_time: "13:00",
    suggested_duration_min: 60,
    rating: 4.5,
    per_capita: { amount: 1800, currency: "JPY" },
    estimated_spend: { amount: 3600, currency: "JPY" },
    backup_locations: [],
    cover_media_id: null,
    content_blocks: [{ id: "b1", type: "paragraph", text: "招牌味噌拉面" }],
    version: 2,
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
  };

  const stayItem: TripItemDTO = {
    id: STAY_UUID,
    category: "stay",
    name: "京都四季酒店",
    day_id: "day_1",
    checkout_day_id: "day_3",
    main_location: {
      name: "东山区",
      address: "京都东山区",
      lat: 34.991,
      lng: 135.774,
      provider: "google",
      timezone: "Asia/Tokyo",
    },
    destination_location: null,
    open_slots: [],
    closed_days: [],
    policy_check_in_time: "15:00",
    policy_check_out_time: "11:00",
    planned_start_time: "",
    planned_end_time: "",
    suggested_duration_min: null,
    rating: null,
    per_capita: null,
    estimated_spend: {
      amount: 60000,
      currency: "JPY",
      stay_mode: "nightly",
      nightly_amounts: [30000, 30000],
    },
    backup_locations: [],
    cover_media_id: null,
    content_blocks: [],
    version: 3,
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
      { id: "day_1", day_number: 1, theme_title: "东山漫步" },
      { id: "day_2", day_number: 2, theme_title: "岚山秋叶" },
      { id: "day_3", day_number: 3, theme_title: "返程采买" },
    ],
    items: [ramenItem, stayItem],
    media_urls: {},
  };
}

describe("WorkspaceShell (T10)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("shows GitHub OAuth login gate when GET /auth/me returns 20001", async () => {
    vi.spyOn(spotwayApi, "getMe").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.UNAUTHORIZED, "unauthorized", 401),
    );
    const getTripSpy = vi.spyOn(spotwayApi, "getTrip");
    const onNavigate = vi.fn();

    render(<WorkspaceShell onNavigate={onNavigate} />);

    expect(
      await screen.findByRole("heading", { name: "登录账号" }),
    ).toBeInTheDocument();
    const loginBtn = screen.getByRole("button", { name: /使用 GitHub 登录/i });
    fireEvent.click(loginBtn);
    expect(onNavigate).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/auth/github/login"),
    );
    expect(getTripSpy).not.toHaveBeenCalled();
  });

  it("renders initial monogram avatar when avatar_url is empty and logs out cleanly", async () => {
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u1",
      display_name: "林屿",
      email: "linyu@example.com",
      avatar_url: "",
      access_status: "active",
    });
    vi.spyOn(spotwayApi, "getTrip").mockResolvedValueOnce(makeSampleAggregate());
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
    const logoutSpy = vi
      .spyOn(spotwayApi, "logout")
      .mockResolvedValueOnce({ logged_out: true });

    render(<WorkspaceShell initialView="guide" />);

    const avatarTrigger = await screen.findByRole("button", { name: "账号：林屿" });
    expect(avatarTrigger.querySelector("svg text")?.textContent).toBe("林");

    fireEvent.click(avatarTrigger);
    const signOutMenuItem = await screen.findByText("退出登录");
    fireEvent.click(signOutMenuItem);

    expect(await screen.findByText("退出登录？")).toBeInTheDocument();
    const confirmButtons = screen.getAllByRole("button", { name: "退出登录" });
    fireEvent.click(confirmButtons[confirmButtons.length - 1]);

    await waitFor(() => {
      expect(logoutSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("heading", { name: "登录账号" })).toBeInTheDocument();
    });
  });

  it("rejects budget <= 0 in TripEditModal and applies affected_items on valid save", async () => {
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u1",
      display_name: "林屿",
      email: "linyu@example.com",
      avatar_url: "",
      access_status: "active",
    });
    vi.spyOn(spotwayApi, "getTrip").mockResolvedValueOnce(makeSampleAggregate());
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
    const updateTripSpy = vi.spyOn(spotwayApi, "updateTrip").mockResolvedValueOnce({
      trip: {
        id: "trip_1",
        title: "京都精选两日",
        budget_currency: "JPY",
        budget_amount: 80000,
        start_date: "2026-10-01",
        version: 2,
      },
      days: [
        { id: "day_1", day_number: 1, theme_title: "东山漫步" },
        { id: "day_2", day_number: 2, theme_title: "岚山秋叶" },
      ],
      affected_items: [
        {
          id: STAY_UUID,
          day_id: "day_1",
          checkout_day_id: "day_2",
          estimated_spend: {
            amount: 30000,
            currency: "JPY",
            stay_mode: "nightly",
            nightly_amounts: [30000],
          },
          version: 4,
        },
      ],
    });

    render(<WorkspaceShell initialView="guide" />);

    const tripBtn = await screen.findByRole("button", {
      name: /当前旅行：京都秋日行/,
    });
    fireEvent.click(tripBtn);

    const budgetInput = await screen.findByPlaceholderText(/不设预算/);
    fireEvent.change(budgetInput, { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    expect(
      await screen.findByText("请输入大于 0 的预算金额，或留空不设预算"),
    ).toBeInTheDocument();
    expect(updateTripSpy).not.toHaveBeenCalled();

    // Now set valid title, budget, and shrink from 3 days to 2 days
    const titleInput = screen.getByLabelText(/旅行名称/);
    fireEvent.change(titleInput, { target: { value: "京都精选两日" } });
    fireEvent.change(budgetInput, { target: { value: "80000" } });
    fireEvent.click(screen.getByRole("button", { name: "减少一天" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      expect(updateTripSpy).toHaveBeenCalledWith({
        version: 1,
        title: "京都精选两日",
        budget_currency: "JPY",
        budget_amount: 80000,
        start_date: "2026-10-01",
        days_count: 2,
      });
      expect(screen.getByText("京都精选两日")).toBeInTheDocument();
      // Stay badge updated via affected_items from Day 1–Day 3 to Day 1–Day 2 and recomputed spend
      expect(screen.getByText("Day 1–Day 2")).toBeInTheDocument();
      expect(screen.getAllByText(/33,600/).length).toBeGreaterThan(0);
    });
  });

  it("deletes an item and restores it with original UUIDv7 via UndoToastBar", async () => {
    const agg = makeSampleAggregate();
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
    const deleteSpy = vi
      .spyOn(spotwayApi, "deleteItem")
      .mockResolvedValueOnce({ deleted_item_id: ITEM_UUID });
    const createSpy = vi
      .spyOn(spotwayApi, "createItem")
      .mockResolvedValueOnce({ ...agg.items[0], version: 1 });

    render(<WorkspaceShell initialView="guide" />);

    const deleteBtn = await screen.findByRole("button", { name: "删除 京都拉面小路" });
    fireEvent.click(deleteBtn);

    fireEvent.click(await screen.findByRole("button", { name: "确认删除" }));

    await waitFor(() => {
      expect(deleteSpy).toHaveBeenCalledWith(ITEM_UUID);
      expect(screen.queryByText("京都拉面小路")).not.toBeInTheDocument();
    });

    const undoBtn = await screen.findByRole("button", { name: "撤销" });
    fireEvent.click(undoBtn);

    await waitFor(() => {
      expect(createSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          id: ITEM_UUID,
          category: "food",
          name: "京都拉面小路",
        }),
      );
      expect(screen.getByText("京都拉面小路")).toBeInTheDocument();
    });
  });

  it("F8: clear-day undo passes updated post-batchSchedule version and restores multi-night stay, single-day stay (null), and cross-day transport", async () => {
    const SINGLE_STAY_UUID = "01944200-0000-7000-8000-000000000003";
    const TRANSPORT_UUID = "01944200-0000-7000-8000-000000000004";
    const base = makeSampleAggregate();
    const singleStay: TripItemDTO = {
      ...base.items[1],
      id: SINGLE_STAY_UUID,
      name: "京都单日民宿",
      day_id: "day_1",
      checkout_day_id: null,
      estimated_spend: { amount: 15000, currency: "JPY", stay_mode: "total" },
      version: 2,
    };
    const crossTransport: TripItemDTO = {
      id: TRANSPORT_UUID,
      category: "transport",
      name: "上海直飞京都夜航",
      day_id: "day_1",
      checkout_day_id: "day_3",
      main_location: {
        name: "上海浦东机场",
        address: "上海",
        lat: 31.1443,
        lng: 121.8083,
        provider: "amap",
        timezone: "Asia/Shanghai",
      },
      destination_location: {
        name: "关西国际机场",
        address: "大阪",
        lat: 34.4347,
        lng: 135.244,
        provider: "google",
        timezone: "Asia/Tokyo",
      },
      open_slots: [],
      closed_days: [],
      policy_check_in_time: "",
      policy_check_out_time: "",
      planned_start_time: "09:00",
      planned_end_time: "13:00",
      suggested_duration_min: 3060,
      rating: null,
      per_capita: null,
      estimated_spend: { amount: 2800, currency: "CNY" },
      backup_locations: [],
      cover_media_id: null,
      content_blocks: [],
      version: 5,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const agg: TripAggregateDTO = {
      ...base,
      items: [base.items[1], singleStay, crossTransport],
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
      rates_to_cny: { CNY: 1, JPY: 0.048, USD: 7.25, EUR: 7.85, HKD: 0.93, THB: 0.21, KRW: 0.0053 },
    });

    const batchSpy = vi
      .spyOn(spotwayApi, "batchSchedule")
      // 1st call: clear day_1
      .mockResolvedValueOnce({
        affected_items: [
          {
            id: STAY_UUID,
            day_id: null,
            checkout_day_id: null,
            estimated_spend: base.items[1].estimated_spend,
            version: 4,
          },
          {
            id: SINGLE_STAY_UUID,
            day_id: null,
            checkout_day_id: null,
            estimated_spend: singleStay.estimated_spend,
            version: 3,
          },
          {
            id: TRANSPORT_UUID,
            day_id: null,
            checkout_day_id: null,
            estimated_spend: crossTransport.estimated_spend,
            version: 6,
          },
        ],
      })
      // 2nd call (undo): backend re-assigns day_1 -> truncates stay to 1 night, auto-expands singleStay to day_2, leaves transport checkout null
      .mockResolvedValueOnce({
        affected_items: [
          {
            id: STAY_UUID,
            day_id: "day_1",
            checkout_day_id: "day_2",
            estimated_spend: {
              amount: 30000,
              currency: "JPY",
              stay_mode: "nightly",
              nightly_amounts: [30000],
            },
            version: 5,
          },
          {
            id: SINGLE_STAY_UUID,
            day_id: "day_1",
            checkout_day_id: "day_2",
            estimated_spend: singleStay.estimated_spend,
            version: 4,
          },
          {
            id: TRANSPORT_UUID,
            day_id: "day_1",
            checkout_day_id: null,
            estimated_spend: crossTransport.estimated_spend,
            version: 7,
          },
        ],
      });

    const patchSpy = vi
      .spyOn(spotwayApi, "patchItem")
      .mockImplementation(async (itemId, payload) => {
        const src = agg.items.find((i) => i.id === itemId)!;
        return {
          ...src,
          checkout_day_id:
            payload.checkout_day_id !== undefined
              ? payload.checkout_day_id
              : src.checkout_day_id,
          estimated_spend:
            payload.estimated_spend !== undefined
              ? payload.estimated_spend
              : src.estimated_spend,
          suggested_duration_min:
            payload.suggested_duration_min !== undefined
              ? payload.suggested_duration_min
              : src.suggested_duration_min,
          version: payload.version + 1,
        };
      });

    render(<WorkspaceShell initialView="schedule" />);

    fireEvent.click(await screen.findByRole("button", { name: "Day 1 更多操作" }));
    fireEvent.click(await screen.findByText("清空当天行程"));
    fireEvent.click(await screen.findByRole("button", { name: "确认清空" }));

    await waitFor(() => {
      expect(batchSpy).toHaveBeenCalledWith(null, [
        STAY_UUID,
        SINGLE_STAY_UUID,
        TRANSPORT_UUID,
      ]);
    });

    fireEvent.click(await screen.findByRole("button", { name: "撤销" }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledTimes(3);
    });

    expect(patchSpy).toHaveBeenCalledWith(STAY_UUID, {
      version: 5,
      checkout_day_id: "day_3",
      estimated_spend: {
        amount: 60000,
        currency: "JPY",
        stay_mode: "nightly",
        nightly_amounts: [30000, 30000],
      },
    });
    expect(patchSpy).toHaveBeenCalledWith(SINGLE_STAY_UUID, {
      version: 4,
      checkout_day_id: null,
      estimated_spend: {
        amount: 15000,
        currency: "JPY",
        stay_mode: "total",
      },
    });
    expect(patchSpy).toHaveBeenCalledWith(TRANSPORT_UUID, {
      version: 7,
      checkout_day_id: "day_3",
      suggested_duration_min: 3060,
    });
  });

  it("F9: shrinking trip days syncs affected item versions so subsequent edit sends the latest version", async () => {
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u1",
      display_name: "林屿",
      email: "linyu@example.com",
      avatar_url: "",
      access_status: "active",
    });
    vi.spyOn(spotwayApi, "getTrip").mockResolvedValueOnce(makeSampleAggregate());
    vi.spyOn(spotwayApi, "getFxRates").mockResolvedValueOnce({
      rates_to_cny: { CNY: 1, JPY: 0.048, USD: 7.25, EUR: 7.85, HKD: 0.93, THB: 0.21, KRW: 0.0053 },
    });
    vi.spyOn(spotwayApi, "updateTrip").mockResolvedValueOnce({
      trip: {
        id: "trip_1",
        title: "京都秋日行",
        budget_currency: "JPY",
        budget_amount: 100000,
        start_date: "2026-10-01",
        version: 2,
      },
      days: [
        { id: "day_1", day_number: 1, theme_title: "东山漫步" },
        { id: "day_2", day_number: 2, theme_title: "岚山秋叶" },
      ],
      affected_items: [
        {
          id: STAY_UUID,
          day_id: "day_1",
          checkout_day_id: "day_2",
          estimated_spend: {
            amount: 30000,
            currency: "JPY",
            stay_mode: "nightly",
            nightly_amounts: [30000],
          },
          version: 4,
        },
      ],
    });
    const patchSpy = vi
      .spyOn(spotwayApi, "patchItem")
      .mockImplementationOnce(async (_id, payload) => ({
        ...makeSampleAggregate().items[1],
        name: payload.name ?? "京都四季酒店",
        checkout_day_id: "day_2",
        version: payload.version + 1,
      }));

    render(<WorkspaceShell initialView="guide" />);

    // Shrink trip from 3 days -> 2 days (STAY_UUID bumps v3 -> v4)
    fireEvent.click(
      await screen.findByRole("button", { name: /当前旅行：京都秋日行/ }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "减少一天" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => {
      expect(screen.getByText("Day 1–Day 2")).toBeInTheDocument();
    });

    // Immediately open STAY_UUID and edit its name -> must send version 4 (not stale 3)
    fireEvent.click(await screen.findByRole("button", { name: "编辑 京都四季酒店" }));
    const titleInput = await screen.findByPlaceholderText("无标题");
    fireEvent.change(titleInput, { target: { value: "京都四季酒店 改名" } });
    fireEvent.keyDown(window, { key: "s", metaKey: true });

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(
        STAY_UUID,
        expect.objectContaining({
          version: 4,
          name: "京都四季酒店 改名",
        }),
      );
    });
  });

  it("F10: batch schedule undo restores transport checkout_day_id & duration, and single-item move shifts/clamps transport span with recomputed duration", async () => {
    const TRANSPORT_UUID = "01944200-0000-7000-8000-000000000005";
    const base = makeSampleAggregate();
    const transportItem: TripItemDTO = {
      id: TRANSPORT_UUID,
      category: "transport",
      name: "新干线跨日列车",
      day_id: "day_2",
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
        name: "京都站",
        address: "京都",
        lat: 34.9858,
        lng: 135.7588,
        provider: "google",
        timezone: "Asia/Tokyo",
      },
      open_slots: [],
      closed_days: [],
      policy_check_in_time: "",
      policy_check_out_time: "",
      planned_start_time: "09:00",
      planned_end_time: "13:00",
      suggested_duration_min: 1680,
      rating: null,
      per_capita: null,
      estimated_spend: null,
      backup_locations: [],
      cover_media_id: null,
      content_blocks: [],
      version: 2,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
    };
    const agg: TripAggregateDTO = {
      ...base,
      items: [base.items[0], transportItem],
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
      rates_to_cny: { CNY: 1, JPY: 0.048, USD: 7.25, EUR: 7.85, HKD: 0.93, THB: 0.21, KRW: 0.0053 },
    });

    vi.spyOn(spotwayApi, "batchSchedule").mockResolvedValueOnce({
      affected_items: [
        {
          id: TRANSPORT_UUID,
          day_id: "day_1",
          checkout_day_id: "day_2",
          estimated_spend: null,
          version: 3,
        },
      ],
    });

    const patchSpy = vi
      .spyOn(spotwayApi, "patchItem")
      .mockImplementation(async (_id, payload) => ({
        ...transportItem,
        day_id: payload.day_id !== undefined ? payload.day_id : transportItem.day_id,
        checkout_day_id:
          payload.checkout_day_id !== undefined
            ? payload.checkout_day_id
            : transportItem.checkout_day_id,
        suggested_duration_min:
          payload.suggested_duration_min !== undefined
            ? payload.suggested_duration_min
            : transportItem.suggested_duration_min,
        version: payload.version + 1,
      }));

    render(<WorkspaceShell initialView="schedule" />);

    // Part 1: Batch-move transport (D2->D3) to Day 1 via AddStopsModal, then undo
    fireEvent.click(await screen.findByRole("button", { name: /添加行程/ }));
    fireEvent.click(await screen.findByRole("checkbox", { name: "选择 新干线跨日列车" }));
    fireEvent.click(screen.getByRole("button", { name: /加入 Day 1（1）/ }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "撤销" })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(TRANSPORT_UUID, {
        version: 3,
        day_id: "day_2",
        checkout_day_id: "day_3",
        suggested_duration_min: 1680,
      });
    });

    // Part 2: Single-item "移至 Day 1" shifts D2->D3 to D1->D2 (preserving 1-day span & 1680m)
    fireEvent.click(await screen.findByRole("button", { name: /添加行程/ }));
    fireEvent.click(await screen.findByRole("button", { name: "移至 Day 1" }));

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(TRANSPORT_UUID, {
        version: 4,
        day_id: "day_1",
        checkout_day_id: "day_2",
      });
    });

    // Close modal, switch to Day 3, single-item "移至 Day 3" clamps D1->D2 to D3 single-day (checkout null) and recomputes duration to 240m (09:00->13:00)
    fireEvent.click(screen.getByRole("button", { name: "关闭" }));
    fireEvent.click(await screen.findByRole("tab", { name: /Day 3/ }));
    const day3AddBtns = await screen.findAllByRole("button", { name: /添加行程/ });
    fireEvent.click(day3AddBtns[0]);
    const moveDay3Btns = await screen.findAllByRole("button", { name: "移至 Day 3" });
    const transportMoveBtn = moveDay3Btns.find((btn) =>
      btn.closest(".sw-add-stops-row")?.textContent?.includes("新干线跨日列车"),
    );
    expect(transportMoveBtn).toBeDefined();
    fireEvent.click(transportMoveBtn!);

    await waitFor(() => {
      expect(patchSpy).toHaveBeenCalledWith(TRANSPORT_UUID, {
        version: 5,
        day_id: "day_3",
        checkout_day_id: null,
        suggested_duration_min: 240,
      });
    });
  });

  it("enters WaitlistView directly when access_status is waitlisted without calling getTrip or getFxRates", async () => {
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u_wait",
      display_name: "林屿",
      email: "wait@spotway.app",
      avatar_url: "",
      access_status: "waitlisted",
    });
    const getTripSpy = vi.spyOn(spotwayApi, "getTrip");
    const getFxSpy = vi.spyOn(spotwayApi, "getFxRates");

    render(<WorkspaceShell />);

    expect(
      await screen.findByRole("heading", { name: "你已在排队名单中" }),
    ).toBeInTheDocument();
    expect(screen.getByText("wait@spotway.app")).toBeInTheDocument();
    expect(getTripSpy).not.toHaveBeenCalled();
    expect(getFxSpy).not.toHaveBeenCalled();
  });

  it("maps invite redemption errors (20006, 20007, 10002, 10500) and unlocks workspace directly on success", async () => {
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u_wait",
      display_name: "林屿",
      email: "wait@spotway.app",
      avatar_url: "",
      access_status: "waitlisted",
    });
    const redeemSpy = vi
      .spyOn(spotwayApi, "redeemInviteCode")
      .mockRejectedValueOnce(
        new ApiError(API_ERROR_CODES.INVITE_CODE_INVALID, "invalid", 400),
      )
      .mockRejectedValueOnce(
        new ApiError(API_ERROR_CODES.INVITE_CODE_UNAVAILABLE, "expired", 400),
      )
      .mockRejectedValueOnce(
        new ApiError(API_ERROR_CODES.RATE_LIMITED, "rate limited", 429),
      )
      .mockRejectedValueOnce(
        new ApiError(API_ERROR_CODES.INTERNAL_ERROR, "db error", 500),
      )
      .mockResolvedValueOnce({ access_status: "active" });

    const getTripSpy = vi
      .spyOn(spotwayApi, "getTrip")
      .mockResolvedValueOnce(makeSampleAggregate());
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

    render(<WorkspaceShell initialView="guide" />);
    await screen.findByRole("heading", { name: "你已在排队名单中" });

    const input = screen.getByRole("textbox", { name: "邀请码" });
    const submit = screen.getByRole("button", { name: "立即解锁进入" });

    // 20006 -> invalid
    fireEvent.change(input, { target: { value: "spot-bad1" } });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "邀请码无效，请核对后重试",
    );

    // 20007 -> unavailable
    fireEvent.change(input, { target: { value: "spot-exp1" } });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "该邀请码已过期或已用完",
    );

    // 10002 -> rate limited
    fireEvent.change(input, { target: { value: "spot-lim1" } });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "尝试过于频繁，请稍后再试",
    );

    // 10500 -> server error
    fireEvent.change(input, { target: { value: "spot-err1" } });
    fireEvent.click(submit);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "服务暂时不可用，请稍后重试",
    );

    // Success -> shows verified state ("验证通过，正在进入…"), then hydrates workspace and shows success toast
    fireEvent.change(input, { target: { value: "  spot-2026-beta  " } });
    fireEvent.click(submit);

    expect(
      await screen.findByText("验证通过，正在进入…"),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(redeemSpy).toHaveBeenLastCalledWith("SPOT-2026-BETA");
      expect(getTripSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByText("邀请码验证通过，欢迎使用标点旅行")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "账号：林屿" })).toBeInTheDocument();
    });
  });

  it("signs out inline from WaitlistView back to LoginView with toast", async () => {
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u_wait",
      display_name: "林屿",
      email: "wait@spotway.app",
      avatar_url: "",
      access_status: "waitlisted",
    });
    const logoutSpy = vi
      .spyOn(spotwayApi, "logout")
      .mockResolvedValueOnce({ logged_out: true });

    render(<WorkspaceShell />);
    await screen.findByRole("heading", { name: "你已在排队名单中" });

    fireEvent.click(screen.getByRole("button", { name: "退出登录" }));

    await waitFor(() => {
      expect(logoutSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("heading", { name: "登录账号" })).toBeInTheDocument();
      expect(screen.getByText("已退出登录")).toBeInTheDocument();
    });
  });

  it("shows AuthErrorView on 500/10500 without kicking to LoginView and recovers on retry", async () => {
    vi.spyOn(spotwayApi, "getMe")
      .mockRejectedValueOnce(
        new ApiError(API_ERROR_CODES.INTERNAL_ERROR, "internal server error", 500),
      )
      .mockResolvedValueOnce({
        id: "u1",
        display_name: "林屿",
        email: "linyu@example.com",
        avatar_url: "",
        access_status: "active",
      });
    vi.spyOn(spotwayApi, "getTrip").mockResolvedValueOnce(makeSampleAggregate());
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

    render(<WorkspaceShell initialView="guide" />);

    expect(
      await screen.findByRole("heading", { name: "暂时无法连接服务" }),
    ).toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(alert.closest(".sw-stage-notice-region")).not.toBeNull();
    expect(alert).toHaveClass("sw-pill-notice--persistent");
    expect(alert.textContent).not.toMatch(/internal server error/i);
    expect(alert).toHaveTextContent("服务暂时不可用");
    expect(alert).toHaveTextContent("未能获取账号状态，请稍后重试");
    expect(screen.queryByRole("button", { name: "关闭提示" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "重新加载" }));

    expect(
      await screen.findByRole("button", { name: "账号：林屿" }),
    ).toBeInTheDocument();
  });

  it("shows floating network-error pill on offline fetch failure and branded boot loading while checking session", async () => {
    let rejectPending!: (reason?: unknown) => void;
    const pendingMe = new Promise<never>((_, reject) => {
      rejectPending = reject;
    });
    vi.spyOn(spotwayApi, "getMe").mockReturnValueOnce(pendingMe);

    render(<WorkspaceShell />);

    // While session check is pending, branded SpotWay boot loading screen is visible
    const bootStatus = screen.getByRole("status");
    expect(bootStatus).toHaveTextContent("SpotWay");
    expect(bootStatus).toHaveTextContent("标点旅行");
    expect(bootStatus).toHaveTextContent("加载中…");

    rejectPending(new TypeError("Failed to fetch"));

    expect(
      await screen.findByRole("heading", { name: "暂时无法连接服务" }),
    ).toBeInTheDocument();
    const alert = screen.getByRole("alert");
    expect(alert.closest(".sw-stage-notice-region")).not.toBeNull();
    expect(alert).toHaveTextContent("网络连接异常");
    expect(alert).toHaveTextContent("未能获取账号状态");
  });

  it("falls back to WaitlistView if a workspace API returns 403/20005", async () => {
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u1",
      display_name: "林屿",
      email: "linyu@example.com",
      avatar_url: "",
      access_status: "active",
    });
    vi.spyOn(spotwayApi, "getTrip").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.INVITE_REQUIRED, "invite required", 403),
    );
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

    render(<WorkspaceShell />);

    expect(
      await screen.findByRole("heading", { name: "你已在排队名单中" }),
    ).toBeInTheDocument();
  });

  it("navigates to Gitee OAuth login, shows Gitee submitting state, and disables GitHub button", async () => {
    vi.spyOn(spotwayApi, "getMe").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.UNAUTHORIZED, "unauthorized", 401),
    );
    const onNavigate = vi.fn();

    render(<WorkspaceShell onNavigate={onNavigate} />);

    const giteeBtn = await screen.findByRole("button", { name: "使用 Gitee 登录" });
    const githubBtn = screen.getByRole("button", { name: "使用 GitHub 登录" });
    fireEvent.click(giteeBtn);

    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/auth/gitee/login?redirect=%2F"),
    );
    expect(
      screen.getByRole("button", { name: "正在前往 Gitee 登录…" }),
    ).toHaveAttribute("aria-busy", "true");
    expect(githubBtn).toBeDisabled();
  });

  it("renders floating OAuthErrorPill for all 4 URL error keys and unknown fallback only in unauthenticated login state", async () => {
    const cases: Array<[string, string, string]> = [
      ["oauth_verified_email_required", "需要已验证邮箱", "请先完成邮箱验证后再登录"],
      ["oauth_denied", "已取消登录授权", "可重新选择登录方式"],
      ["oauth_state_invalid", "登录状态已失效", "请重新发起登录"],
      ["oauth_upstream_failed", "登录服务暂不可用", "第三方平台响应异常，请稍后重试"],
      ["unexpected_code", "登录未完成", "请尝试重新登录"],
    ];

    for (const [errorKey, title, desc] of cases) {
      window.history.replaceState(null, "", `/?error=${errorKey}`);
      vi.spyOn(spotwayApi, "getMe").mockRejectedValueOnce(
        new ApiError(API_ERROR_CODES.UNAUTHORIZED, "unauthorized", 401),
      );
      const { unmount } = render(<WorkspaceShell />);
      const alert = await screen.findByRole("alert");
      expect(alert).toHaveTextContent(title);
      expect(alert).toHaveTextContent(desc);
      expect(alert.closest(".sw-stage-notice-region")).not.toBeNull();
      unmount();
    }

    // Must NOT show OAuthErrorPill when user is waitlisted even if URL has ?error=
    window.history.replaceState(null, "", "/?error=oauth_denied");
    vi.spyOn(spotwayApi, "getMe").mockResolvedValueOnce({
      id: "u_wait",
      display_name: "林屿",
      email: "wait@spotway.app",
      avatar_url: "",
      access_status: "waitlisted",
    });
    render(<WorkspaceShell />);
    await screen.findByRole("heading", { name: "你已在排队名单中" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("strips only the error query param on dismiss (preserving other params & hash) and clears error before starting login", async () => {
    window.history.replaceState(
      null,
      "",
      "/?from=invite&error=oauth_verified_email_required#hero",
    );
    vi.spyOn(spotwayApi, "getMe").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.UNAUTHORIZED, "unauthorized", 401),
    );
    const { unmount } = render(<WorkspaceShell />);

    expect(await screen.findByRole("alert")).toHaveTextContent("需要已验证邮箱");
    fireEvent.click(screen.getByRole("button", { name: "关闭提示" }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
    expect(window.location.search).toBe("?from=invite");
    expect(window.location.hash).toBe("#hero");
    unmount();

    // Clicking either login button also clears the error pill and strips ?error= from URL
    window.history.replaceState(null, "", "/?error=oauth_upstream_failed");
    vi.spyOn(spotwayApi, "getMe").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.UNAUTHORIZED, "unauthorized", 401),
    );
    const onNavigate = vi.fn();
    render(<WorkspaceShell onNavigate={onNavigate} />);

    expect(await screen.findByRole("alert")).toHaveTextContent("登录服务暂不可用");
    fireEvent.click(screen.getByRole("button", { name: "使用 Gitee 登录" }));

    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
    expect(window.location.search).toBe("");
    expect(onNavigate).toHaveBeenCalledWith(
      expect.stringContaining("/api/v1/auth/gitee/login"),
    );
  });

  it("resets submittingProvider when browser restores login page from BFCache via pageshow", async () => {
    vi.spyOn(spotwayApi, "getMe").mockRejectedValueOnce(
      new ApiError(API_ERROR_CODES.UNAUTHORIZED, "unauthorized", 401),
    );
    const onNavigate = vi.fn();

    render(<WorkspaceShell onNavigate={onNavigate} />);

    const giteeBtn = await screen.findByRole("button", { name: "使用 Gitee 登录" });
    const githubBtn = screen.getByRole("button", { name: "使用 GitHub 登录" });
    fireEvent.click(giteeBtn);

    expect(
      screen.getByRole("button", { name: "正在前往 Gitee 登录…" }),
    ).toHaveAttribute("aria-busy", "true");
    expect(githubBtn).toBeDisabled();

    // Non-persisted pageshow must not clear an in-flight navigation click
    const nonPersisted = new Event("pageshow");
    Object.defineProperty(nonPersisted, "persisted", { value: false });
    fireEvent(window, nonPersisted);
    expect(
      screen.getByRole("button", { name: "正在前往 Gitee 登录…" }),
    ).toBeInTheDocument();
    expect(githubBtn).toBeDisabled();

    // BFCache restore (persisted === true) unlocks both login buttons so user can switch providers
    const bfcacheRestore = new Event("pageshow");
    Object.defineProperty(bfcacheRestore, "persisted", { value: true });
    fireEvent(window, bfcacheRestore);

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "使用 Gitee 登录" }),
      ).not.toBeDisabled();
      expect(
        screen.getByRole("button", { name: "使用 GitHub 登录" }),
      ).not.toBeDisabled();
    });

    fireEvent.click(screen.getByRole("button", { name: "使用 GitHub 登录" }));
    expect(onNavigate).toHaveBeenLastCalledWith(
      expect.stringContaining("/api/v1/auth/github/login?redirect=%2F"),
    );
  });
});
