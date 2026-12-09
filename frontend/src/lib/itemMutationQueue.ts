import type { PatchItemPayload } from "./api";

type PatchFields = Omit<PatchItemPayload, "version">;

interface PendingBatch<T extends { version: number }> {
  fields: PatchFields;
  resolvers: Array<{
    resolve: (val: T) => void;
    reject: (err: unknown) => void;
  }>;
}

interface ItemLane<T extends { version: number }> {
  inFlight: boolean;
  latestVersion: number;
  pending: PendingBatch<T> | null;
}

/**
 * Per-item single-flight serial PATCH queue with dirty-field coalescing.
 * Ensures rapid blur auto-save and close-save calls never send overlapping
 * requests with stale optimistic lock `version` numbers (preventing same-tab 30002 conflicts).
 */
export class ItemMutationQueue<T extends { version: number }> {
  private lanes = new Map<string, ItemLane<T>>();
  private executor: (itemId: string, payload: PatchItemPayload) => Promise<T>;

  constructor(executor: (itemId: string, payload: PatchItemPayload) => Promise<T>) {
    this.executor = executor;
  }

  syncVersion(itemId: string, version: number): void {
    const lane = this.lanes.get(itemId);
    if (!lane) {
      this.lanes.set(itemId, {
        inFlight: false,
        latestVersion: version,
        pending: null,
      });
      return;
    }
    if (version > lane.latestVersion) {
      lane.latestVersion = version;
    }
  }

  clearItem(itemId: string): void {
    this.lanes.delete(itemId);
  }

  reset(): void {
    this.lanes.clear();
  }

  enqueue(itemId: string, knownVersion: number, fields: PatchFields): Promise<T> {
    let lane = this.lanes.get(itemId);
    if (!lane) {
      lane = { inFlight: false, latestVersion: knownVersion, pending: null };
      this.lanes.set(itemId, lane);
    } else if (!lane.inFlight && knownVersion > lane.latestVersion) {
      lane.latestVersion = knownVersion;
    }

    return new Promise<T>((resolve, reject) => {
      if (!lane.pending) {
        lane.pending = {
          fields: { ...fields },
          resolvers: [{ resolve, reject }],
        };
      } else {
        lane.pending.fields = { ...lane.pending.fields, ...fields };
        lane.pending.resolvers.push({ resolve, reject });
      }

      if (!lane.inFlight) {
        void this.drain(itemId, lane);
      }
    });
  }

  private async drain(itemId: string, lane: ItemLane<T>): Promise<void> {
    lane.inFlight = true;
    try {
      while (lane.pending) {
        const batch = lane.pending;
        lane.pending = null;
        const payload: PatchItemPayload = {
          version: lane.latestVersion,
          ...batch.fields,
        };
        try {
          const result = await this.executor(itemId, payload);
          lane.latestVersion = result.version;
          for (const { resolve } of batch.resolvers) {
            resolve(result);
          }
        } catch (err) {
          for (const { reject } of batch.resolvers) {
            reject(err);
          }
          // Reject any queued follow-ups so caller can surface version conflict / reload cleanly
          const abandoned = lane.pending as PendingBatch<T> | null;
          if (abandoned) {
            lane.pending = null;
            for (const { reject } of abandoned.resolvers) {
              reject(err);
            }
          }
          break;
        }
      }
    } finally {
      lane.inFlight = false;
    }
  }
}
