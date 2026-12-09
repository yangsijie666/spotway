import { describe, expect, it } from "vitest";
import { ItemMutationQueue } from "./itemMutationQueue";
import type { PatchItemPayload } from "./api";

describe("ItemMutationQueue (single-flight serial queue)", () => {
  it("serializes rapid concurrent patches for the same item and chains latest version", async () => {
    const sentPayloads: PatchItemPayload[] = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((res) => {
      releaseFirst = res;
    });

    const queue = new ItemMutationQueue<{ id: string; version: number }>(
      async (_itemId, payload) => {
        sentPayloads.push(payload);
        if (sentPayloads.length === 1) {
          await firstGate;
        }
        return { id: "item-1", version: payload.version + 1 };
      },
    );

    const p1 = queue.enqueue("item-1", 1, { name: "First" });
    const p2 = queue.enqueue("item-1", 1, { planned_start_time: "12:00" });
    const p3 = queue.enqueue("item-1", 1, { planned_end_time: "13:00" });

    // Only the first request should be in flight while firstGate is pending
    expect(sentPayloads).toHaveLength(1);
    expect(sentPayloads[0]).toEqual({ version: 1, name: "First" });

    releaseFirst();
    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);

    // p2 and p3 coalesced into a single follow-up PATCH carrying updated version=2!
    expect(sentPayloads).toHaveLength(2);
    expect(sentPayloads[1]).toEqual({
      version: 2,
      planned_start_time: "12:00",
      planned_end_time: "13:00",
    });
    expect(r1.version).toBe(2);
    expect(r2.version).toBe(3);
    expect(r3.version).toBe(3);
  });

  it("seeds a lane via syncVersion for unseen items and resets cleanly (F8/F9)", async () => {
    const sentPayloads: PatchItemPayload[] = [];
    const queue = new ItemMutationQueue<{ id: string; version: number }>(
      async (_itemId, payload) => {
        sentPayloads.push(payload);
        return { id: "item-unseen", version: payload.version + 1 };
      },
    );

    // Syncing version for an item with no existing lane must seed the lane
    queue.syncVersion("item-unseen", 5);
    const res = await queue.enqueue("item-unseen", 2, { name: "Updated" });
    expect(sentPayloads[0]).toEqual({ version: 5, name: "Updated" });
    expect(res.version).toBe(6);

    // Reset clears cached lanes so a fresh session / reload can start at any authoritative version
    queue.reset();
    const res2 = await queue.enqueue("item-unseen", 1, { name: "Fresh" });
    expect(sentPayloads[1]).toEqual({ version: 1, name: "Fresh" });
    expect(res2.version).toBe(2);
  });
});
