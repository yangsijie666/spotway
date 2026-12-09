import { describe, expect, it } from "vitest";
import { diffGuideItemToPatchPayload, guideItemToCreatePayload } from "./tripAdapters";
import type { GuideItem } from "@/domain/types";

describe("diffGuideItemToPatchPayload", () => {
  it("omits content_blocks when only scalar fields change", () => {
    const prev: GuideItem = {
      id: "item-1",
      category: "food",
      name: "麺屋 猪一",
      dayId: "d1",
      mainLocation: null,
      backupLocations: [],
      openStart: "",
      openEnd: "",
      openSlots: [],
      closedDays: [],
      rating: 4.8,
      perCapita: { amount: 1800, currency: "JPY" },
      suggestedDurationMin: 60,
      arrivalTime: "12:00",
      departureTime: "13:00",
      budget: { amount: 5400, currency: "JPY" },
      note: "白酱油拉面",
      imageIds: [],
      coverImageId: null,
      contentBlocks: [{ id: "b1", type: "paragraph", text: "白酱油拉面" }],
      version: 3,
      createdAt: "2026-12-08T00:00:00Z",
      updatedAt: "2026-12-08T00:00:00Z",
    };

    const patch = diffGuideItemToPatchPayload(
      prev,
      { ...prev, name: "麺屋 猪一 寺町通本店", dayId: null },
      3,
    );

    expect(patch).toEqual({
      version: 3,
      name: "麺屋 猪一 寺町通本店",
      day_id: null,
    });
    expect("content_blocks" in (patch ?? {})).toBe(false);
    expect("category" in (patch ?? {})).toBe(false);
  });

  it("strips incomplete half-filled open_slots when building create or patch payloads", () => {
    const base: GuideItem = {
      id: "item-2",
      category: "food",
      name: "猪一",
      dayId: null,
      mainLocation: null,
      backupLocations: [],
      openStart: "11:00",
      openEnd: "",
      openSlots: [{ start: "11:00", end: "" }],
      closedDays: [],
      rating: null,
      perCapita: null,
      suggestedDurationMin: null,
      arrivalTime: "",
      departureTime: "",
      budget: null,
      note: "",
      imageIds: [],
      coverImageId: null,
      contentBlocks: [],
      version: 1,
      createdAt: "2026-12-08T00:00:00Z",
      updatedAt: "2026-12-08T00:00:00Z",
    };

    const created = guideItemToCreatePayload(base);
    expect(created.open_slots).toEqual([]);

    const patchWithHalf = diffGuideItemToPatchPayload(
      { ...base, openStart: "", openEnd: "", openSlots: [] },
      base,
      1,
    );
    expect(patchWithHalf).toBeNull();

    const patchWithFull = diffGuideItemToPatchPayload(
      { ...base, openStart: "", openEnd: "", openSlots: [] },
      { ...base, openStart: "11:00", openEnd: "14:30", openSlots: [{ start: "11:00", end: "14:30" }] },
      1,
    );
    expect(patchWithFull).toEqual({
      version: 1,
      open_slots: [{ start: "11:00", end: "14:30" }],
    });
  });
});
