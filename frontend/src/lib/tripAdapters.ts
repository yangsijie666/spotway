import type {
  AffectedItemDTO,
  ApiEstimatedSpendDTO,
  CreateItemPayload,
  PatchItemPayload,
  TripAggregateDTO,
  TripDayDTO,
  TripDTO,
  TripItemDTO,
} from "./api";
import {
  apiBackupsToDomain,
  apiLocToConfirmed,
  apiPerCapitaToDomain,
  confirmedToApiLoc,
  domainBackupsToApi,
  domainPerCapitaToApi,
} from "./api";
import {
  deriveItemContentFromBlocks,
  getNormalizedOpenSlots,
  supportsBackupLocations,
  supportsPerCapita,
  supportsRating,
} from "@/domain/helpers";
import type {
  Budget,
  Day,
  DocBlock,
  GuideItem,
  StoreData,
  Trip,
} from "@/domain/types";

export function apiSpendToBudget(sp: ApiEstimatedSpendDTO | null | undefined): Budget | null {
  if (!sp) return null;
  return {
    amount: sp.amount,
    currency: sp.currency,
    ...(sp.stay_mode ? { stayMode: sp.stay_mode } : {}),
    ...(Array.isArray(sp.nightly_amounts) ? { nightlyAmounts: sp.nightly_amounts } : {}),
  };
}

export function budgetToApiSpend(
  budget: Budget | null | undefined,
  isStay: boolean,
): ApiEstimatedSpendDTO | null {
  if (!budget) return null;
  if (isStay && budget.stayMode === "nightly") {
    const arr = Array.isArray(budget.nightlyAmounts) ? budget.nightlyAmounts : [];
    const sum = arr.reduce<number>(
      (acc, v) => acc + (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0),
      0,
    );
    const hasAnyNumber = arr.some((v) => typeof v === "number" && Number.isFinite(v));
    if (!hasAnyNumber && (budget.amount === null || budget.amount === undefined)) {
      return null;
    }
    return {
      amount: Math.round(sum * 100) / 100,
      currency: budget.currency,
      stay_mode: "nightly",
      nightly_amounts: arr,
    };
  }
  if (budget.amount === null || budget.amount === undefined || !Number.isFinite(budget.amount)) {
    return null;
  }
  return {
    amount: Math.max(0, Math.round(budget.amount * 100) / 100),
    currency: budget.currency,
    ...(isStay ? { stay_mode: "total" as const } : {}),
  };
}

export function extractBodyImageIds(blocks: DocBlock[] | undefined): string[] {
  if (!Array.isArray(blocks)) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const b of blocks) {
    if (b.type === "image" && b.imageId && !seen.has(b.imageId)) {
      seen.add(b.imageId);
      ids.push(b.imageId);
    }
  }
  return ids;
}

export function apiTripToDomain(t: TripDTO): Trip {
  return {
    id: t.id,
    title: t.title,
    defaultCurrency: t.budget_currency,
    startDate: t.start_date ?? "",
    budgetCap: t.budget_amount ?? null,
    version: t.version,
    updatedAt: new Date().toISOString(),
  };
}

export function apiDayToDomain(d: TripDayDTO): Day {
  return {
    id: d.id,
    title: d.theme_title ?? "",
    dayNumber: d.day_number,
  };
}

export function apiItemToGuideItem(dto: TripItemDTO): GuideItem {
  const blocks = Array.isArray(dto.content_blocks) ? dto.content_blocks : [];
  const slots = Array.isArray(dto.open_slots) ? dto.open_slots : [];
  const firstSlot = slots[0];
  const derived = deriveItemContentFromBlocks(blocks);
  return {
    id: dto.id,
    category: dto.category,
    name: dto.name,
    dayId: dto.day_id ?? null,
    checkoutDayId: dto.checkout_day_id ?? null,
    mainLocation: apiLocToConfirmed(dto.main_location),
    destinationLocation: apiLocToConfirmed(dto.destination_location),
    backupLocations: apiBackupsToDomain(dto.backup_locations),
    openStart: firstSlot?.start ?? "",
    openEnd: firstSlot?.end ?? "",
    openSlots: slots,
    closedDays: Array.isArray(dto.closed_days) ? dto.closed_days : [],
    checkInTime: dto.policy_check_in_time ?? "",
    checkOutTime: dto.policy_check_out_time ?? "",
    rating: dto.rating ?? null,
    perCapita: apiPerCapitaToDomain(dto.per_capita),
    suggestedDurationMin: dto.suggested_duration_min ?? null,
    arrivalTime: dto.planned_start_time ?? "",
    departureTime: dto.planned_end_time ?? "",
    budget: apiSpendToBudget(dto.estimated_spend),
    note: derived.note,
    imageIds: derived.imageIds.length ? derived.imageIds : extractBodyImageIds(blocks),
    coverImageId: dto.cover_media_id ?? null,
    contentBlocks: blocks,
    version: dto.version,
    createdAt: dto.created_at,
    updatedAt: dto.updated_at,
  };
}

export function tripAggregateToStore(agg: TripAggregateDTO): {
  store: StoreData;
  mediaMap: Record<string, string>;
} {
  return {
    store: {
      schemaVersion: 5,
      trip: apiTripToDomain(agg.trip),
      days: [...agg.days]
        .sort((a, b) => a.day_number - b.day_number)
        .map(apiDayToDomain),
      guideItems: agg.items.map(apiItemToGuideItem),
    },
    mediaMap: { ...(agg.media_urls ?? {}) },
  };
}

export function applyAffectedItems(
  items: GuideItem[],
  affected: AffectedItemDTO[],
): GuideItem[] {
  if (!affected.length) return items;
  const byId = new Map(affected.map((a) => [a.id, a]));
  const now = new Date().toISOString();
  return items.map((it) => {
    const patch = byId.get(it.id);
    if (!patch) return it;
    return {
      ...it,
      dayId: patch.day_id,
      checkoutDayId: patch.checkout_day_id,
      budget: apiSpendToBudget(patch.estimated_spend),
      version: patch.version,
      updatedAt: now,
    };
  });
}

function getCompleteOpenSlots(
  source?: Parameters<typeof getNormalizedOpenSlots>[0],
) {
  return getNormalizedOpenSlots(source).filter((s) => Boolean(s.start && s.end));
}

export function guideItemToCreatePayload(
  item: Omit<GuideItem, "id" | "createdAt" | "updatedAt"> & { id?: string },
): CreateItemPayload {
  const cat = item.category;
  const isStay = cat === "stay";
  const isTransport = cat === "transport";
  const slots = getCompleteOpenSlots(item);

  return {
    ...(item.id ? { id: item.id } : {}),
    category: cat,
    name: item.name,
    day_id: item.dayId ?? null,
    ...(isStay || isTransport ? { checkout_day_id: item.checkoutDayId ?? null } : {}),
    main_location: confirmedToApiLoc(item.mainLocation),
    ...(isTransport
      ? { destination_location: confirmedToApiLoc(item.destinationLocation) }
      : {}),
    open_slots: slots,
    ...(cat === "shopping" || cat === "food" || cat === "attraction"
      ? { closed_days: item.closedDays ?? [] }
      : {}),
    ...(isStay
      ? {
          policy_check_in_time: item.checkInTime ?? "",
          policy_check_out_time: item.checkOutTime ?? "",
        }
      : {}),
    planned_start_time: item.arrivalTime ?? "",
    planned_end_time: item.departureTime ?? "",
    ...(!isStay ? { suggested_duration_min: item.suggestedDurationMin ?? null } : {}),
    ...(supportsRating(cat) ? { rating: item.rating ?? null } : {}),
    ...(supportsPerCapita(cat)
      ? { per_capita: domainPerCapitaToApi(item.perCapita) }
      : {}),
    estimated_spend: budgetToApiSpend(item.budget, isStay),
    ...(supportsBackupLocations(cat)
      ? {
          backup_locations: domainBackupsToApi(
            item.backupLocations,
            supportsRating(cat),
          ),
        }
      : {}),
    cover_media_id: item.coverImageId ?? null,
    content_blocks: item.contentBlocks ?? [],
  };
}

/**
 * Computes a minimal three-state PATCH payload containing ONLY changed keys.
 * Guarantees omitted `content_blocks` is never sent to prevent PG TOAST write amplification.
 */
export function diffGuideItemToPatchPayload(
  prev: GuideItem,
  next: Omit<GuideItem, "id" | "createdAt" | "updatedAt">,
  version: number,
): PatchItemPayload | null {
  const cat = prev.category;
  const isStay = cat === "stay";
  const isTransport = cat === "transport";
  const patch: PatchItemPayload = { version };
  let changed = false;

  const eq = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

  if (prev.name !== next.name) {
    patch.name = next.name;
    changed = true;
  }
  if ((prev.dayId ?? null) !== (next.dayId ?? null)) {
    patch.day_id = next.dayId ?? null;
    changed = true;
  }
  if ((isStay || isTransport) && (prev.checkoutDayId ?? null) !== (next.checkoutDayId ?? null)) {
    patch.checkout_day_id = next.checkoutDayId ?? null;
    changed = true;
  }

  const prevMain = confirmedToApiLoc(prev.mainLocation);
  const nextMain = confirmedToApiLoc(next.mainLocation);
  if (!eq(prevMain, nextMain)) {
    patch.main_location = nextMain;
    changed = true;
  }

  if (isTransport) {
    const prevDest = confirmedToApiLoc(prev.destinationLocation);
    const nextDest = confirmedToApiLoc(next.destinationLocation);
    if (!eq(prevDest, nextDest)) {
      patch.destination_location = nextDest;
      changed = true;
    }
  }

  const prevSlots = getCompleteOpenSlots(prev);
  const nextSlots = getCompleteOpenSlots(next);
  if (!eq(prevSlots, nextSlots)) {
    patch.open_slots = nextSlots;
    changed = true;
  }

  if (cat === "shopping" || cat === "food" || cat === "attraction") {
    const prevClosed = prev.closedDays ?? [];
    const nextClosed = next.closedDays ?? [];
    if (!eq(prevClosed, nextClosed)) {
      patch.closed_days = nextClosed;
      changed = true;
    }
  }

  if (isStay) {
    if ((prev.checkInTime ?? "") !== (next.checkInTime ?? "")) {
      patch.policy_check_in_time = next.checkInTime ?? "";
      changed = true;
    }
    if ((prev.checkOutTime ?? "") !== (next.checkOutTime ?? "")) {
      patch.policy_check_out_time = next.checkOutTime ?? "";
      changed = true;
    }
  }

  if ((prev.arrivalTime ?? "") !== (next.arrivalTime ?? "")) {
    patch.planned_start_time = next.arrivalTime ?? "";
    changed = true;
  }
  if ((prev.departureTime ?? "") !== (next.departureTime ?? "")) {
    patch.planned_end_time = next.departureTime ?? "";
    changed = true;
  }

  if (!isStay && (prev.suggestedDurationMin ?? null) !== (next.suggestedDurationMin ?? null)) {
    patch.suggested_duration_min = next.suggestedDurationMin ?? null;
    changed = true;
  }

  if (supportsRating(cat) && (prev.rating ?? null) !== (next.rating ?? null)) {
    patch.rating = next.rating ?? null;
    changed = true;
  }

  if (supportsPerCapita(cat)) {
    const prevPC = domainPerCapitaToApi(prev.perCapita);
    const nextPC = domainPerCapitaToApi(next.perCapita);
    if (!eq(prevPC, nextPC)) {
      patch.per_capita = nextPC;
      changed = true;
    }
  }

  const prevSpend = budgetToApiSpend(prev.budget, isStay);
  const nextSpend = budgetToApiSpend(next.budget, isStay);
  if (!eq(prevSpend, nextSpend)) {
    patch.estimated_spend = nextSpend;
    changed = true;
  }

  if (supportsBackupLocations(cat)) {
    const prevBks = domainBackupsToApi(prev.backupLocations, supportsRating(cat));
    const nextBks = domainBackupsToApi(next.backupLocations, supportsRating(cat));
    if (!eq(prevBks, nextBks)) {
      patch.backup_locations = nextBks;
      changed = true;
    }
  }

  if ((prev.coverImageId ?? null) !== (next.coverImageId ?? null)) {
    patch.cover_media_id = next.coverImageId ?? null;
    changed = true;
  }

  const prevBlocks = prev.contentBlocks ?? [];
  const nextBlocks = next.contentBlocks ?? [];
  if (!eq(prevBlocks, nextBlocks)) {
    patch.content_blocks = nextBlocks;
    changed = true;
  }

  return changed ? patch : null;
}
