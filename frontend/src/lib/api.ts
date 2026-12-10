import type {
  BackupLocation,
  ConfirmedLocation,
  CurrencyCode,
  DocBlock,
  GuideCategory,
  PerCapitaCost,
  StayBudgetMode,
  TimeSlot,
} from "@/domain/types";

export const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:8080"
).replace(/\/+$/, "");

export const API_ERROR_CODES = {
  INVALID_ARGUMENT: 10001,
  RATE_LIMITED: 10002,
  INTERNAL_ERROR: 10500,
  UNAUTHORIZED: 20001,
  INVALID_OAUTH_STATE: 20002,
  FORBIDDEN: 20003,
  VERIFIED_EMAIL_REQUIRED: 20004,
  INVITE_REQUIRED: 20005,
  INVITE_CODE_INVALID: 20006,
  INVITE_CODE_UNAVAILABLE: 20007,
  OAUTH_PROVIDER_UNAVAILABLE: 20008,
  CLI_AUTH_REQUEST_EXPIRED: 20009,
  CLI_AUTH_REQUEST_ALREADY_HANDLED: 20010,
  CLI_AUTH_GRANT_INVALID: 20011,
  NOT_FOUND: 30001,
  VERSION_CONFLICT: 30002,
  CATEGORY_IMMUTABLE: 30003,
  DOMAIN_VALIDATION: 30004,
  ITEM_ID_CONFLICT: 30005,
  MEDIA_NOT_FOUND: 40001,
  MEDIA_TOO_LARGE: 40002,
  INVALID_MEDIA_TYPE: 40003,
  PLACE_UPSTREAM_DOWN: 50001,
  INVALID_COORDINATE: 50002,
} as const;

export interface ApiEnvelope<T> {
  code: number;
  msg: string;
  data: T;
}

export class ApiError extends Error {
  readonly code: number;
  readonly httpStatus: number;

  constructor(code: number, msg: string, httpStatus: number) {
    super(msg || `API Error (${code})`);
    this.name = "ApiError";
    this.code = code;
    this.httpStatus = httpStatus;
  }

  isUnauthorized(): boolean {
    return this.code === API_ERROR_CODES.UNAUTHORIZED || this.httpStatus === 401;
  }

  isInviteRequired(): boolean {
    return this.code === API_ERROR_CODES.INVITE_REQUIRED;
  }

  isInviteCodeInvalid(): boolean {
    return this.code === API_ERROR_CODES.INVITE_CODE_INVALID;
  }

  isInviteCodeUnavailable(): boolean {
    return this.code === API_ERROR_CODES.INVITE_CODE_UNAVAILABLE;
  }

  isRateLimited(): boolean {
    return this.code === API_ERROR_CODES.RATE_LIMITED || this.httpStatus === 429;
  }

  isVersionConflict(): boolean {
    return this.code === API_ERROR_CODES.VERSION_CONFLICT;
  }

  isCategoryImmutable(): boolean {
    return this.code === API_ERROR_CODES.CATEGORY_IMMUTABLE;
  }

  isPlaceUpstreamDown(): boolean {
    return this.code === API_ERROR_CODES.PLACE_UPSTREAM_DOWN;
  }

  isNotFound(): boolean {
    return this.code === API_ERROR_CODES.NOT_FOUND || this.httpStatus === 404;
  }

  isCliAuthExpired(): boolean {
    return (
      this.code === API_ERROR_CODES.CLI_AUTH_REQUEST_EXPIRED ||
      this.httpStatus === 410
    );
  }

  isCliAuthAlreadyHandled(): boolean {
    return (
      this.code === API_ERROR_CODES.CLI_AUTH_REQUEST_ALREADY_HANDLED ||
      this.httpStatus === 409
    );
  }
}

export type AccessStatus = "waitlisted" | "active";
export type OAuthProvider = "github" | "gitee";

export interface AuthUserDTO {
  id: string;
  display_name: string;
  email: string;
  avatar_url: string;
  access_status: AccessStatus;
}

export interface RedeemInviteResponseDTO {
  access_status: "active";
}

export type CliAuthRequestStatus = "pending" | "expired" | "used";

export interface CliAuthRequestDTO {
  status: CliAuthRequestStatus;
  user_code?: string;
  device_name?: string;
  callback_host?: string;
  expires_in_seconds?: number;
}

export interface ApproveCliAuthResponseDTO {
  redirect_url: string;
}

export interface DenyCliAuthResponseDTO {
  status: "denied";
}

export interface TripDTO {
  id: string;
  title: string;
  budget_currency: CurrencyCode;
  budget_amount: number | null;
  start_date: string | null;
  version: number;
}

export interface TripDayDTO {
  id: string;
  day_number: number;
  theme_title: string;
}

export interface ApiLocationDTO {
  name: string;
  address: string;
  lat: number;
  lng: number;
  provider?: "amap" | "google";
  place_id?: string;
  timezone?: string;
}

export interface ApiBackupLocationDTO {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  provider?: "amap" | "google";
  place_id?: string;
  open_slots?: TimeSlot[];
  closed_days?: number[];
  rating?: number | null;
}

export interface ApiEstimatedSpendDTO {
  amount: number;
  currency: CurrencyCode;
  stay_mode?: StayBudgetMode;
  nightly_amounts?: Array<number | null>;
}

export interface ApiPerCapitaDTO {
  amount: number;
  currency: CurrencyCode;
}

export interface TripItemDTO {
  id: string;
  category: GuideCategory;
  name: string;
  day_id: string | null;
  checkout_day_id: string | null;
  main_location: ApiLocationDTO | null;
  destination_location: ApiLocationDTO | null;
  open_slots: TimeSlot[];
  closed_days: number[];
  policy_check_in_time: string;
  policy_check_out_time: string;
  planned_start_time: string;
  planned_end_time: string;
  suggested_duration_min: number | null;
  rating: number | null;
  per_capita: ApiPerCapitaDTO | null;
  estimated_spend: ApiEstimatedSpendDTO | null;
  backup_locations: ApiBackupLocationDTO[];
  cover_media_id: string | null;
  content_blocks: DocBlock[];
  version: number;
  created_at: string;
  updated_at: string;
}

export interface AffectedItemDTO {
  id: string;
  day_id: string | null;
  checkout_day_id: string | null;
  estimated_spend: ApiEstimatedSpendDTO | null;
  version: number;
}

export interface TripAggregateDTO {
  trip: TripDTO;
  days: TripDayDTO[];
  items: TripItemDTO[];
  media_urls: Record<string, string>;
}

export interface UpdateTripPayload {
  version: number;
  title?: string;
  budget_currency?: CurrencyCode;
  budget_amount?: number | null;
  start_date?: string | null;
  days_count?: number;
}

export interface UpdateTripResponseDTO {
  trip: TripDTO;
  days: TripDayDTO[];
  affected_items: AffectedItemDTO[];
}

export interface DeleteDayResponseDTO {
  deleted_day_id: string;
  affected_items: AffectedItemDTO[];
  days: TripDayDTO[];
}

export interface CreateItemPayload {
  id?: string;
  category: GuideCategory;
  name: string;
  day_id?: string | null;
  checkout_day_id?: string | null;
  main_location?: ApiLocationDTO | null;
  destination_location?: ApiLocationDTO | null;
  open_slots?: TimeSlot[];
  closed_days?: number[];
  policy_check_in_time?: string;
  policy_check_out_time?: string;
  planned_start_time?: string;
  planned_end_time?: string;
  suggested_duration_min?: number | null;
  rating?: number | null;
  per_capita?: ApiPerCapitaDTO | null;
  estimated_spend?: ApiEstimatedSpendDTO | null;
  backup_locations?: ApiBackupLocationDTO[];
  cover_media_id?: string | null;
  content_blocks?: DocBlock[];
}

export interface PatchItemPayload {
  version: number;
  name?: string;
  day_id?: string | null;
  checkout_day_id?: string | null;
  main_location?: ApiLocationDTO | null;
  destination_location?: ApiLocationDTO | null;
  open_slots?: TimeSlot[];
  closed_days?: number[];
  policy_check_in_time?: string;
  policy_check_out_time?: string;
  planned_start_time?: string;
  planned_end_time?: string;
  suggested_duration_min?: number | null;
  rating?: number | null;
  per_capita?: ApiPerCapitaDTO | null;
  estimated_spend?: ApiEstimatedSpendDTO | null;
  backup_locations?: ApiBackupLocationDTO[];
  cover_media_id?: string | null;
  content_blocks?: DocBlock[];
}

export interface UploadedMediaDTO {
  id: string;
  url: string;
  mime_type: string;
  size_bytes: number;
}

export interface PlaceCandidateDTO {
  name: string;
  address: string;
  lat: number;
  lng: number;
  place_id: string;
  timezone: string;
}

export interface PlaceSearchResponseDTO {
  provider_used: "amap" | "google";
  candidates: PlaceCandidateDTO[];
}

export interface PlaceReverseResponseDTO {
  name: string;
  address: string;
  lat: number;
  lng: number;
  provider: "amap" | "google";
  place_id: string;
  timezone: string;
}

export interface FxRatesResponseDTO {
  rates_to_cny: Record<CurrencyCode, number>;
}

/**
 * Generates an RFC 9562 UUIDv7 identifier using 48-bit Unix ms timestamp + crypto random bits.
 */
export function generateUUIDv7(): string {
  const bytes = new Uint8Array(16);
  const now = BigInt(Date.now());
  bytes[0] = Number((now >> BigInt(40)) & BigInt(0xff));
  bytes[1] = Number((now >> BigInt(32)) & BigInt(0xff));
  bytes[2] = Number((now >> BigInt(24)) & BigInt(0xff));
  bytes[3] = Number((now >> BigInt(16)) & BigInt(0xff));
  bytes[4] = Number((now >> BigInt(8)) & BigInt(0xff));
  bytes[5] = Number(now & BigInt(0xff));

  const rand = new Uint8Array(10);
  if (typeof globalThis.crypto !== "undefined" && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(rand);
  } else {
    for (let i = 0; i < rand.length; i++) {
      rand[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes.set(rand, 6);

  // Version 7 (0111xxxx) and RFC 4122/9562 variant (10xxxxxx)
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const isFormData = typeof FormData !== "undefined" && init?.body instanceof FormData;
  const headers = new Headers(init?.headers);
  if (!isFormData && init?.body !== undefined && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: "include",
    headers,
  });

  let envelope: ApiEnvelope<T> | null = null;
  try {
    envelope = (await res.json()) as ApiEnvelope<T>;
  } catch {
    throw new ApiError(
      API_ERROR_CODES.INTERNAL_ERROR,
      `Invalid server response (${res.status})`,
      res.status,
    );
  }

  if (!envelope || typeof envelope.code !== "number") {
    throw new ApiError(
      API_ERROR_CODES.INTERNAL_ERROR,
      `Malformed server response (${res.status})`,
      res.status,
    );
  }

  if (envelope.code !== 0 || !res.ok) {
    throw new ApiError(
      envelope.code || API_ERROR_CODES.INTERNAL_ERROR,
      envelope.msg || `Request failed (${res.status})`,
      res.status,
    );
  }

  return envelope.data;
}

export const spotwayApi = {
  getOAuthLoginUrl: (provider: OAuthProvider, redirectPath = "/"): string =>
    `${API_BASE_URL}/api/v1/auth/${provider}/login?redirect=${encodeURIComponent(redirectPath)}`,

  getGitHubLoginUrl: (redirectPath = "/"): string =>
    spotwayApi.getOAuthLoginUrl("github", redirectPath),

  getGiteeLoginUrl: (redirectPath = "/"): string =>
    spotwayApi.getOAuthLoginUrl("gitee", redirectPath),

  getMediaFallbackUrl: (mediaId: string): string =>
    `${API_BASE_URL}/api/v1/media/${encodeURIComponent(mediaId)}`,

  health: () =>
    request<{ service: string; status: string; database: string }>("/api/v1/health"),

  // Auth
  getMe: () => request<AuthUserDTO>("/api/v1/auth/me"),

  logout: () =>
    request<{ logged_out: boolean }>("/api/v1/auth/logout", {
      method: "POST",
    }),

  redeemInviteCode: (code: string) =>
    request<RedeemInviteResponseDTO>("/api/v1/auth/invite/redeem", {
      method: "POST",
      body: JSON.stringify({ code }),
    }),

  // CLI Authorization
  getCliAuthRequest: (requestId: string) =>
    request<CliAuthRequestDTO>(
      `/api/v1/auth/cli/requests/${encodeURIComponent(requestId)}`,
    ),

  approveCliAuthRequest: (requestId: string) =>
    request<ApproveCliAuthResponseDTO>(
      `/api/v1/auth/cli/requests/${encodeURIComponent(requestId)}/approve`,
      { method: "POST" },
    ),

  denyCliAuthRequest: (requestId: string) =>
    request<DenyCliAuthResponseDTO>(
      `/api/v1/auth/cli/requests/${encodeURIComponent(requestId)}/deny`,
      { method: "POST" },
    ),

  // Trip & Days
  getTrip: () => request<TripAggregateDTO>("/api/v1/trip"),

  updateTrip: (payload: UpdateTripPayload) =>
    request<UpdateTripResponseDTO>("/api/v1/trip", {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  updateDayTheme: (dayId: string, themeTitle: string) =>
    request<TripDayDTO>(`/api/v1/trip/days/${encodeURIComponent(dayId)}`, {
      method: "PATCH",
      body: JSON.stringify({ theme_title: themeTitle }),
    }),

  deleteDay: (dayId: string) =>
    request<DeleteDayResponseDTO>(`/api/v1/trip/days/${encodeURIComponent(dayId)}`, {
      method: "DELETE",
    }),

  // Trip Items
  createItem: (payload: CreateItemPayload) =>
    request<TripItemDTO>("/api/v1/trip/items", {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  patchItem: (itemId: string, payload: PatchItemPayload) =>
    request<TripItemDTO>(`/api/v1/trip/items/${encodeURIComponent(itemId)}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),

  deleteItem: (itemId: string) =>
    request<{ deleted_item_id: string }>(
      `/api/v1/trip/items/${encodeURIComponent(itemId)}`,
      { method: "DELETE" },
    ),

  batchSchedule: (targetDayId: string | null, itemIds: string[]) =>
    request<{ affected_items: AffectedItemDTO[] }>("/api/v1/trip/items/batch-schedule", {
      method: "POST",
      body: JSON.stringify({
        target_day_id: targetDayId,
        item_ids: itemIds,
      }),
    }),

  // Media
  uploadMedia: (file: Blob, filename = "upload.jpg") => {
    const form = new FormData();
    form.append("file", file, filename);
    return request<UploadedMediaDTO>("/api/v1/media", {
      method: "POST",
      body: form,
    });
  },

  // Places
  searchPlaces: (params: {
    q: string;
    lat?: number;
    lng?: number;
    provider?: "auto" | "amap" | "google";
    signal?: AbortSignal;
  }) => {
    const qs = new URLSearchParams({ q: params.q });
    if (params.lat !== undefined && params.lng !== undefined) {
      qs.set("lat", String(params.lat));
      qs.set("lng", String(params.lng));
    }
    if (params.provider) {
      qs.set("provider", params.provider);
    }
    return request<PlaceSearchResponseDTO>(`/api/v1/places/search?${qs.toString()}`, {
      signal: params.signal,
    });
  },

  reverseGeocode: (params: {
    lat: number;
    lng: number;
    provider?: "auto" | "amap" | "google";
    signal?: AbortSignal;
  }) => {
    const qs = new URLSearchParams({
      lat: String(params.lat),
      lng: String(params.lng),
    });
    if (params.provider) {
      qs.set("provider", params.provider);
    }
    return request<PlaceReverseResponseDTO>(`/api/v1/places/reverse?${qs.toString()}`, {
      signal: params.signal,
    });
  },

  // FX Rates
  getFxRates: () => request<FxRatesResponseDTO>("/api/v1/fx-rates"),
};

// --- DTO <-> Frontend Domain Adapters ---

export function apiLocToConfirmed(loc: ApiLocationDTO | null): ConfirmedLocation | null {
  if (!loc) return null;
  return {
    mode: "coords",
    name: loc.name,
    address: loc.address,
    lat: loc.lat,
    lng: loc.lng,
    provider: loc.provider,
    placeId: loc.place_id || undefined,
    timezone: loc.timezone || undefined,
  };
}

export function confirmedToApiLoc(loc: ConfirmedLocation | null | undefined): ApiLocationDTO | null {
  if (!loc) return null;
  return {
    name: loc.name,
    address: loc.address,
    lat: loc.lat,
    lng: loc.lng,
    ...(loc.provider ? { provider: loc.provider } : {}),
    ...(loc.placeId ? { place_id: loc.placeId } : {}),
    ...(loc.timezone ? { timezone: loc.timezone } : {}),
  };
}

export function apiBackupsToDomain(list: ApiBackupLocationDTO[] | null | undefined): BackupLocation[] {
  if (!Array.isArray(list)) return [];
  return list.map((b) => {
    const slots = Array.isArray(b.open_slots) ? b.open_slots : [];
    const first = slots[0];
    return {
      id: b.id,
      name: b.name,
      address: b.address,
      lat: b.lat,
      lng: b.lng,
      provider: b.provider,
      placeId: b.place_id || undefined,
      openStart: first?.start ?? "",
      openEnd: first?.end ?? "",
      openSlots: slots,
      closedDays: Array.isArray(b.closed_days) ? b.closed_days : [],
      rating: b.rating ?? null,
    };
  });
}

export function domainBackupsToApi(list: BackupLocation[] | undefined, supportsRating: boolean): ApiBackupLocationDTO[] {
  if (!Array.isArray(list)) return [];
  return list.map((b) => {
    const slots =
      Array.isArray(b.openSlots) && b.openSlots.length > 0
        ? b.openSlots.filter((s) => s.start && s.end)
        : b.openStart && b.openEnd
          ? [{ start: b.openStart, end: b.openEnd }]
          : [];
    return {
      id: b.id,
      name: b.name,
      address: b.address,
      lat: b.lat,
      lng: b.lng,
      ...(b.provider ? { provider: b.provider } : {}),
      ...(b.placeId ? { place_id: b.placeId } : {}),
      open_slots: slots,
      closed_days: Array.isArray(b.closedDays) ? b.closedDays : [],
      ...(supportsRating ? { rating: b.rating ?? null } : {}),
    };
  });
}

export function apiPerCapitaToDomain(pc: ApiPerCapitaDTO | null | undefined): PerCapitaCost | null {
  if (!pc) return null;
  return { amount: pc.amount, currency: pc.currency };
}

export function domainPerCapitaToApi(pc: PerCapitaCost | null | undefined): ApiPerCapitaDTO | null {
  if (!pc || pc.amount === null || pc.amount === undefined) return null;
  return { amount: pc.amount, currency: pc.currency };
}
