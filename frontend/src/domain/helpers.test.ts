import { describe, expect, it } from "vitest";
import {
  analyzeDayScheduleTimings,
  buildExternalMapUrls,
  collectDayEntryIssues,
  collectDayIssues,
  computeTripBudgetAnalytics,
  convertCurrencyAmount,
  getDayScheduleEntries,
  getItemDisplayMediaEntries,
  getTransportSpanInfo,
  resolveDayStayAnchors,
  resolveTransportDurationMin,
  setFxRatesToCny,
  sumBudgetsByCurrency,
  supportsMultiDayRange,
} from "./helpers";
import { computeCrossTzElapsed } from "../lib/timezone";
import type { Day, GuideItem } from "./types";

function makeBaseItem(
  overrides: Partial<GuideItem> & Pick<GuideItem, "id" | "category" | "name">,
): GuideItem {
  return {
    dayId: null,
    mainLocation: null,
    backupLocations: [],
    openStart: "",
    openEnd: "",
    suggestedDurationMin: null,
    arrivalTime: "",
    departureTime: "",
    budget: null,
    note: "",
    imageIds: [],
    createdAt: "2026-12-08T00:00:00Z",
    updatedAt: "2026-12-08T00:00:00Z",
    ...overrides,
  };
}

describe("domain helpers", () => {
  it("converts 7 currencies and respects server-synced FX rates", () => {
    setFxRatesToCny({
      CNY: 1,
      JPY: 0.05,
      USD: 7.0,
      EUR: 8.0,
      HKD: 0.9,
      THB: 0.2,
      KRW: 0.005,
    });
    expect(convertCurrencyAmount(1000, "JPY", "CNY")).toBeCloseTo(50, 4);
    expect(convertCurrencyAmount(100, "USD", "CNY")).toBeCloseTo(700, 4);
    expect(convertCurrencyAmount(1000, "KRW", "CNY")).toBeCloseTo(5, 4);
    expect(convertCurrencyAmount(100, "EUR", "USD")).toBeCloseTo((100 * 8.0) / 7.0, 4);
  });

  it("excludes food/attraction perCapita and unscheduled items from trip & day spend totals", () => {
    setFxRatesToCny({
      CNY: 1,
      JPY: 0.05,
      USD: 7.0,
      EUR: 8.0,
      HKD: 0.9,
      THB: 0.2,
      KRW: 0.005,
    });
    const days: Day[] = [{ id: "d1", title: "Day 1" }];
    const items: GuideItem[] = [
      makeBaseItem({
        id: "f1",
        category: "food",
        name: "猪一",
        dayId: "d1",
        perCapita: { amount: 1800, currency: "JPY" },
        budget: { amount: 5000, currency: "JPY" },
      }),
      makeBaseItem({
        id: "a1",
        category: "attraction",
        name: "清水寺",
        dayId: "d1",
        perCapita: { amount: 500, currency: "JPY" },
        budget: null,
      }),
      makeBaseItem({
        id: "s1",
        category: "shopping",
        name: "未安排购物",
        dayId: null,
        budget: { amount: 99999, currency: "JPY" },
      }),
    ];

    const tripStats = computeTripBudgetAnalytics(items, "JPY", 20000, "JPY");
    expect(tripStats.totalSpent).toBeCloseTo(5000, 2);

    const dayEntries = getDayScheduleEntries(items, days, "d1");
    const daySums = sumBudgetsByCurrency(
      dayEntries
        .filter((e) => e.countsBudgetOnDay)
        .map((e) => ({ ...e.item, budget: e.dayBudget })),
    );
    expect(daySums).toEqual({ JPY: 5000 });
  });

  it("projects multi-night stay roles with 0 room spend on checkout day", () => {
    const days: Day[] = [
      { id: "d1", title: "D1" },
      { id: "d2", title: "D2" },
      { id: "d3", title: "D3" },
    ];
    const stay = makeBaseItem({
      id: "stay1",
      category: "stay",
      name: "Ace Hotel Kyoto",
      dayId: "d1",
      checkoutDayId: "d3",
      arrivalTime: "15:00",
      departureTime: "11:00",
      budget: {
        amount: 45000,
        currency: "JPY",
        stayMode: "nightly",
        nightlyAmounts: [20000, 25000],
      },
    });

    const d1Entries = getDayScheduleEntries([stay], days, "d1");
    expect(d1Entries[0].stayRole).toBe("checkin");
    expect(d1Entries[0].countsBudgetOnDay).toBe(true);
    expect(d1Entries[0].dayBudget?.amount).toBe(20000);

    const d2Entries = getDayScheduleEntries([stay], days, "d2");
    expect(d2Entries[0].stayRole).toBe("staying");
    expect(d2Entries[0].countsBudgetOnDay).toBe(true);
    expect(d2Entries[0].dayBudget?.amount).toBe(25000);

    const d3Entries = getDayScheduleEntries([stay], days, "d3");
    expect(d3Entries[0].stayRole).toBe("checkout");
    expect(d3Entries[0].countsBudgetOnDay).toBe(false);
    expect(d3Entries[0].dayBudget).toBeNull();
  });

  it("detects cross-timezone elapsed duration and overlapping schedule conflicts", () => {
    // Shanghai (UTC+8 = +480m) 09:00 -> Tokyo (UTC+9 = +540m) 13:00 = 3 hours (180 min) actual elapsed
    const elapsed = computeCrossTzElapsed({
      startMin: 9 * 60,
      endMin: 13 * 60,
      originOffsetMin: 480,
      destOffsetMin: 540,
      allowOvernight: true,
    });
    expect(elapsed.durationMin).toBe(180);
    expect(elapsed.dayOffset).toBe(0);

    const items: GuideItem[] = [
      makeBaseItem({
        id: "i1",
        category: "food",
        name: "午餐",
        dayId: "d1",
        arrivalTime: "12:00",
        departureTime: "13:30",
        mainLocation: {
          mode: "coords",
          name: "A",
          address: "",
          lat: 35.0,
          lng: 135.76,
          timezone: "Asia/Tokyo",
        },
      }),
      makeBaseItem({
        id: "i2",
        category: "attraction",
        name: "博物馆",
        dayId: "d1",
        arrivalTime: "13:00",
        departureTime: "15:00",
        mainLocation: {
          mode: "coords",
          name: "B",
          address: "",
          lat: 35.01,
          lng: 135.77,
          timezone: "Asia/Tokyo",
        },
      }),
    ];
    const issues = collectDayIssues(items, "2026-11-18", 0);
    expect(issues.some((x) => x.kind === "overlap")).toBe(true);
  });

  it("uses query_place_id for Google Maps external navigation when provider is google", () => {
    const urls = buildExternalMapUrls({
      lat: 35.00192,
      lng: 135.76695,
      name: "麺屋 猪一",
      provider: "google",
      placeId: "ChIJ_example_123",
    });
    expect(urls.google).toContain("query_place_id=ChIJ_example_123");
    expect(urls.amap).toContain("uri.amap.com");
  });

  it("preserves multiple distinct image blocks even when they share a SHA-256 deduplicated mediaId", () => {
    const mediaMap = {
      m_same: "https://s3.example.com/signed/same.jpg",
      m_cover: "https://s3.example.com/signed/cover.jpg",
    };

    // 5 blocks referencing same mediaId + same coverImageId -> 5 display entries (cover merged only with first block)
    const fiveSame = makeBaseItem({
      id: "i_five",
      category: "food",
      name: "面屋猪一",
      coverImageId: "m_same",
      imageIds: ["m_same"],
      contentBlocks: [
        { id: "b1", type: "image", imageId: "m_same", caption: "图 1" },
        { id: "b2", type: "image", imageId: "m_same", caption: "图 2" },
        { id: "b3", type: "image", imageId: "m_same", caption: "图 3" },
        { id: "b4", type: "image", imageId: "m_same", caption: "图 4" },
        { id: "b5", type: "image", imageId: "m_same", caption: "图 5" },
      ],
    });
    const res5 = getItemDisplayMediaEntries(fiveSame, mediaMap);
    expect(res5).toHaveLength(5);
    expect(res5[0]).toMatchObject({ id: "m_same", blockId: "b1", caption: "图 1", isCover: true });
    expect(res5[4]).toMatchObject({ id: "m_same", blockId: "b5", caption: "图 5", isCover: false });

    // Standalone cover + 2 body blocks -> 3 display entries
    const standaloneCover = makeBaseItem({
      id: "i_cover",
      category: "food",
      name: "猪一",
      coverImageId: "m_cover",
      imageIds: ["m_same"],
      contentBlocks: [
        { id: "b1", type: "image", imageId: "m_same", caption: "内图 1" },
        { id: "b2", type: "image", imageId: "m_same", caption: "内图 2" },
      ],
    });
    const res3 = getItemDisplayMediaEntries(standaloneCover, mediaMap);
    expect(res3).toHaveLength(3);
    expect(res3[0]).toMatchObject({ id: "m_cover", isCover: true });
    expect(res3[1]).toMatchObject({ id: "m_same", blockId: "b1", isCover: false });
  });

  it("supports multi-day ranges only for stay & transport and maps cross-day transport roles and cross-tz elapsed duration", () => {
    expect(supportsMultiDayRange("stay")).toBe(true);
    expect(supportsMultiDayRange("transport")).toBe(true);
    expect(supportsMultiDayRange("food")).toBe(false);
    expect(supportsMultiDayRange("shopping")).toBe(false);
    expect(supportsMultiDayRange("attraction")).toBe(false);

    // Red-eye Shanghai (UTC+8 = +480m) 23:30 Day 1 -> London (UTC+0 = 0m) 07:15 Day 2 (+1天) = 15h 45m (945 min)
    const redEye = computeCrossTzElapsed({
      startMin: 23 * 60 + 30,
      endMin: 7 * 60 + 15,
      originOffsetMin: 480,
      destOffsetMin: 0,
      allowOvernight: true,
      explicitDayDiff: 1,
    });
    expect(redEye).toEqual({ durationMin: 945, dayOffset: 1, invalid: false });

    const days: Day[] = [
      { id: "d1", title: "出发", dayNumber: 1 },
      { id: "d2", title: "在途", dayNumber: 2 },
      { id: "d3", title: "抵达", dayNumber: 3 },
    ];
    const train = makeBaseItem({
      id: "tr_multi",
      category: "transport",
      name: "跨日卧铺列车",
      dayId: "d1",
      checkoutDayId: "d3",
      arrivalTime: "21:00",
      departureTime: "08:30",
      budget: { amount: 18000, currency: "JPY" },
    });

    const span = getTransportSpanInfo(train, days);
    expect(span).toMatchObject({
      departIdx: 0,
      arriveIdx: 2,
      dayDiff: 2,
      isCrossDay: true,
      label: "Day 1–Day 3",
      spanBadge: "+2天",
    });

    // Day 1: departure role, counts budget
    const d1Entries = getDayScheduleEntries([train], days, "d1");
    expect(d1Entries).toHaveLength(1);
    expect(d1Entries[0]).toMatchObject({
      transportRole: "depart",
      effectiveStartTime: "21:00",
      countsBudgetOnDay: true,
    });

    // Day 2: transit role, zero budget double-count, routed to transitTransports (not 待补充信息)
    const d2Entries = getDayScheduleEntries([train], days, "d2");
    expect(d2Entries).toHaveLength(1);
    expect(d2Entries[0]).toMatchObject({
      transportRole: "transit",
      countsBudgetOnDay: false,
      dayBudget: null,
    });
    const d2Flow = resolveDayStayAnchors([], d2Entries, []);
    expect(d2Flow.transitTransports).toHaveLength(1);
    expect(d2Flow.untimedStops).toHaveLength(0);

    // Day 3: arrival role sorted by arrival clock, zero budget double-count
    const d3Entries = getDayScheduleEntries([train], days, "d3");
    expect(d3Entries).toHaveLength(1);
    expect(d3Entries[0]).toMatchObject({
      transportRole: "arrive",
      effectiveStartTime: "08:30",
      countsBudgetOnDay: false,
      dayBudget: null,
    });
  });

  it("keeps Day Header conflict issues and Left Timeline conflict connectors 100% consistent for cross-day & cross-tz transport", () => {
    const days: Day[] = [
      { id: "d1", title: "京都古刹与美食", dayNumber: 1 },
      { id: "d2", title: "岚山返程", dayNumber: 2 },
    ];
    const pvg = {
      mode: "coords" as const,
      name: "上海浦东国际机场",
      address: "上海",
      lat: 31.1443,
      lng: 121.8083,
      timezone: "Asia/Shanghai",
    };
    const kix = {
      mode: "coords" as const,
      name: "关西国际机场",
      address: "大阪",
      lat: 34.4347,
      lng: 135.2441,
      timezone: "Asia/Tokyo",
    };
    const kyoto = {
      mode: "coords" as const,
      name: "清水寺",
      address: "京都",
      lat: 34.9949,
      lng: 135.785,
      timezone: "Asia/Tokyo",
    };
    const ritz = {
      mode: "coords" as const,
      name: "The Ritz Carlton Kyoto",
      address: "京都",
      lat: 35.0116,
      lng: 135.7717,
      timezone: "Asia/Tokyo",
    };

    const haruka = makeBaseItem({
      id: "tr_haruka",
      category: "transport",
      name: "关西机场快线 Haruka",
      dayId: "d1",
      checkoutDayId: "d2",
      arrivalTime: "09:00",
      departureTime: "12:30",
      suggestedDurationMin: 150, // stale same-day duration should be superseded by cross-day math
      mainLocation: pvg,
      destinationLocation: kix,
    });
    const kiyomizu = makeBaseItem({
      id: "at_kiyomizu",
      category: "attraction",
      name: "清水寺",
      dayId: "d1",
      arrivalTime: "09:00",
      departureTime: "11:00",
      mainLocation: kyoto,
    });
    const loft = makeBaseItem({
      id: "sh_loft",
      category: "shopping",
      name: "LOFT 京都店",
      dayId: "d1",
      arrivalTime: "11:30",
      departureTime: "12:45",
      mainLocation: kyoto,
    });
    const stay = makeBaseItem({
      id: "st_ritz",
      category: "stay",
      name: "京都丽思卡尔顿",
      dayId: "d1",
      checkoutDayId: "d2",
      arrivalTime: "15:00",
      departureTime: "11:00",
      mainLocation: ritz,
    });

    // Live cross-day + cross-tz duration: 09:00 GMT+8 Day 1 -> 12:30 GMT+9 Day 2 = 26h 30m (1590 min)
    expect(resolveTransportDurationMin(haruka, days, "2026-10-06")).toBe(1590);

    // Day 1: 清水寺 (09:00 JST = UTC 00:00) sorts BEFORE Haruka (09:00 CST = UTC 01:00)
    // Every overlap reported in Day Header MUST visibly appear on the timeline
    const d1Entries = getDayScheduleEntries([haruka, kiyomizu, loft, stay], days, "d1");
    const d1Analysis = analyzeDayScheduleTimings(d1Entries, "2026-10-06");
    expect(d1Analysis.orderedTimed.map((e) => e.item.id)).toEqual([
      "at_kiyomizu",
      "tr_haruka",
      "sh_loft",
      "st_ritz",
    ]);
    // 清水寺 (09:00-11:00 JST) vs Haruka (09:00 CST = 10:00 JST) -> overlap 1 小时
    expect(d1Analysis.intervals[0]?.timeStatus).toBe("overlap");
    expect(d1Analysis.intervals[0]?.gapMinutes).toBe(-60);
    expect(d1Analysis.intervals[0]?.overlapStartClock).toBe("09:00 GMT+8");
    expect(d1Analysis.intervals[0]?.overlapEndClock).toBe("11:00 GMT+9");
    // Haruka (in transit until Day 2 12:30) vs LOFT (11:30-12:45) -> overlap 1h 15m (NOT 25h!)
    expect(d1Analysis.intervals[1]?.timeStatus).toBe("overlap");
    expect(d1Analysis.intervals[1]?.gapMinutes).toBe(-75);
    expect(d1Analysis.intervals[1]?.overlapStartClock).toBe("11:30");
    expect(d1Analysis.intervals[1]?.overlapEndClock).toBe("12:45");
    // Stay check-in 15:00 nested inside Haruka's cross-day transit
    expect(d1Analysis.nestedOverlapByIdx.has(2)).toBe(true);
    expect(d1Analysis.conflictTopIds.has("tr_haruka")).toBe(true);
    expect(d1Analysis.conflictBottomIds.has("tr_haruka")).toBe(true);

    const d1Issues = collectDayEntryIssues(d1Entries, "2026-10-06", 0);
    const d1Overlaps = d1Issues.filter((x) => x.kind === "overlap");
    expect(d1Overlaps.length).toBe(d1Analysis.overlapPairs.length);
    expect(d1Overlaps.length).toBeGreaterThanOrEqual(3);

    // Day 2: Haruka arrives at 12:30 JST (occupied 00:00 -> 12:30), checkout is 11:00 JST -> conflict 1h 30m!
    // Distance must be computed from Kansai Airport (dest), NOT Shanghai Pudong (~81km, not ~1369km)!
    const d2Entries = getDayScheduleEntries([haruka, stay], days, "d2");
    const d2Analysis = analyzeDayScheduleTimings(d2Entries, "2026-10-07");
    expect(d2Analysis.orderedTimed.map((e) => e.item.id)).toEqual(["tr_haruka", "st_ritz"]);
    expect(d2Analysis.spans[0].displayStartClock).toBe("12:30");
    expect(d2Analysis.intervals[0]?.timeStatus).toBe("overlap");
    expect(d2Analysis.intervals[0]?.gapMinutes).toBe(-90);
    expect(d2Analysis.intervals[0]?.overlapStartClock).toBe("11:00");
    expect(d2Analysis.intervals[0]?.overlapEndClock).toBe("12:30");
    expect(d2Analysis.intervals[0]?.distanceMeters).toBeLessThan(120_000);
    const d2Issues = collectDayEntryIssues(d2Entries, "2026-10-07", 1);
    expect(d2Issues.filter((x) => x.kind === "overlap")).toHaveLength(1);

    // Clean red-eye schedule (23:30 Day 1 -> 07:15 Day 2): ZERO conflicts on Day 1 or Day 2!
    const redEyeHaruka = { ...haruka, arrivalTime: "23:30", departureTime: "07:15" };
    const cleanD1 = collectDayEntryIssues(
      getDayScheduleEntries([redEyeHaruka, kiyomizu, loft, stay], days, "d1"),
      "2026-10-06",
      0,
    );
    expect(cleanD1.filter((x) => x.kind === "overlap")).toHaveLength(0);

    const cleanD2Entries = getDayScheduleEntries([redEyeHaruka, stay], days, "d2");
    const cleanD2Analysis = analyzeDayScheduleTimings(cleanD2Entries, "2026-10-07");
    expect(cleanD2Analysis.intervals[0]?.timeStatus).toBe("gap");
    expect(cleanD2Analysis.intervals[0]?.gapMinutes).toBe(225); // 07:15 -> 11:00 = 3h 45m
    expect(
      collectDayEntryIssues(cleanD2Entries, "2026-10-07", 1).filter((x) => x.kind === "overlap"),
    ).toHaveLength(0);
  });
});
