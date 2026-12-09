export type CurrencyCode = 'JPY' | 'CNY' | 'USD' | 'EUR' | 'HKD' | 'THB' | 'KRW';

export type GuideCategory = 'stay' | 'attraction' | 'food' | 'shopping' | 'transport';

export interface Trip {
  id?: string;
  title: string;
  defaultCurrency: CurrencyCode;
  startDate: string; // YYYY-MM-DD or ''
  budgetCap?: number | null; // Optional trip spending ceiling in defaultCurrency
  version?: number;
  updatedAt: string;
}

export interface Day {
  id: string;
  title: string;
  dayNumber?: number;
}

export type MapProviderId = 'google' | 'amap';

export interface ConfirmedLocation {
  mode: 'coords';
  name: string;
  address: string;
  lat: number;
  lng: number;
  provider?: MapProviderId;
  placeId?: string;
  /** Auto-derived IANA timezone from (lat, lng), e.g. 'Asia/Tokyo' */
  timezone?: string;
}

export type MainLocation = ConfirmedLocation | null;

export interface TimeSlot {
  start: string; // HH:mm or ''
  end: string;   // HH:mm or ''
}

export interface BackupLocation {
  id: string;
  name: string;
  address: string;
  lat: number;
  lng: number;
  provider?: MapProviderId;
  placeId?: string;
  /** Optional per-backup business hours (independent from main location) */
  openStart?: string;
  openEnd?: string;
  /** Optional multi-segment business hours (e.g. lunch + dinner) */
  openSlots?: TimeSlot[];
  /** Optional per-backup weekly closed days (0 = Sun ... 6 = Sat) */
  closedDays?: number[];
  /** Optional per-backup rating (0.5–5.0, applicable when category supports rating e.g. 'food') */
  rating?: number | null;
}

export type StayBudgetMode = 'total' | 'nightly';

export interface PerCapitaCost {
  amount: number | null;
  currency: CurrencyCode;
}

export interface Budget {
  amount: number | null;
  currency: CurrencyCode;
  /** Stay-only pricing mode: 'total' splits evenly across stay nights; 'nightly' specifies per-night room rates */
  stayMode?: StayBudgetMode;
  /** Stay-only per-night amounts (indexed 0..nights-1, or [singleRate] when unscheduled) */
  nightlyAmounts?: Array<number | null>;
}

export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

export type CalloutIconId = 'lightbulb' | 'info' | 'alert' | 'sparkles' | 'pin' | 'tag';

export interface TableCell {
  id: string;
  text: string;
  html?: string;
}

export type DocBlock =
  | {
      id: string;
      type: 'paragraph';
      text: string;
      html?: string;
      textColor?: string;
      bgColor?: string;
    }
  | {
      id: string;
      type: 'heading';
      level?: HeadingLevel;
      text: string;
      html?: string;
      textColor?: string;
      bgColor?: string;
    }
  | {
      id: string;
      type: 'bullet';
      text: string;
      html?: string;
      textColor?: string;
      bgColor?: string;
    }
  | {
      id: string;
      type: 'numbered';
      text: string;
      html?: string;
      textColor?: string;
      bgColor?: string;
    }
  | {
      id: string;
      type: 'todo';
      text: string;
      html?: string;
      checked: boolean;
      textColor?: string;
      bgColor?: string;
    }
  | {
      id: string;
      type: 'quote';
      text: string;
      html?: string;
      textColor?: string;
      bgColor?: string;
    }
  | {
      id: string;
      type: 'callout';
      icon?: CalloutIconId;
      text: string;
      html?: string;
      textColor?: string;
      bgColor?: string;
    }
  | {
      id: string;
      type: 'divider';
    }
  | {
      id: string;
      type: 'table';
      hasHeaderRow?: boolean;
      hasHeaderColumn?: boolean;
      rows: TableCell[][];
    }
  | {
      id: string;
      type: 'image';
      imageId: string;
      caption?: string;
    };

export type TextualDocBlock = Exclude<
  DocBlock,
  { type: 'image' } | { type: 'divider' } | { type: 'table' }
>;

export type StayDayRole = 'checkin' | 'staying' | 'checkout' | 'single';

export interface StayOccurrence {
  role: StayDayRole;
  checkInDayIdx: number;
  checkOutDayIdx: number;
  nights: number;
  /** 1-based night index on checkin/staying/single days; null on checkout day */
  nightNumber: number | null;
}

export type TransportDayRole = 'depart' | 'transit' | 'arrive' | 'single';

export interface TransportOccurrence {
  role: TransportDayRole;
  departDayIdx: number;
  arriveDayIdx: number;
  /** Number of calendar days crossed (0 = same-day, 1 = next day, 2+ = multi-day) */
  dayDiff: number;
}

export interface DayScheduleEntry {
  item: GuideItem;
  stayRole: StayDayRole | null;
  stayMeta: StayOccurrence | null;
  transportRole?: TransportDayRole | null;
  transportMeta?: TransportOccurrence | null;
  /** Effective clock time (HH:mm or '') for this day's timeline */
  effectiveStartTime: string;
  effectiveEndTime: string;
  /** Whether this occurrence counts spend in this day's total (true for stay checkin/staying/single & transport depart/single, false for checkout/arrive/transit) */
  countsBudgetOnDay: boolean;
  /** Day-attributed spend (for stays: that night's rate or evenly split share; null on checkout/arrival/transit day or when unset) */
  dayBudget: Budget | null;
  /** Attribution source for UI cues ('split' = total evenly split across nights, 'nightly' = explicit nightly rate) */
  dayBudgetOrigin?: 'exact' | 'split' | 'nightly' | null;
}

export interface GuideItem {
  id: string;
  category: GuideCategory;
  name: string;
  dayId: string | null;
  /** Optional end day ID for multi-day 'stay' (check-out day) and 'transport' (arrival day) items */
  checkoutDayId?: string | null;
  mainLocation: MainLocation;
  /** Destination endpoint for point-to-point transport items (origin = mainLocation) */
  destinationLocation?: ConfirmedLocation | null;
  backupLocations: BackupLocation[];
  openStart: string; // HH:mm or '' (for 'stay': reception start, '00:00'+'00:00' = 24h)
  openEnd: string;   // HH:mm or '' (for 'stay': reception end)
  /** Optional multi-segment open/business hours (e.g. lunch + dinner, daytime + night viewing) */
  openSlots?: TimeSlot[];
  /** Weekly closed days of week (0 = Sun, 1 = Mon ... 6 = Sat) */
  closedDays?: number[];
  /** Hotel policy: optional earliest check-in time (HH:mm or '', time only) for 'stay' items */
  checkInTime?: string;
  /** Hotel policy: optional latest check-out time (HH:mm or '', time only) for 'stay' items */
  checkOutTime?: string;
  /** Optional reference score (0.5–5.0, 0.1 precision) for 'stay' and 'food' items */
  rating?: number | null;
  /** Optional researched per-capita reference price for 'food' and 'attraction' items (excluded from spend totals) */
  perCapita?: PerCapitaCost | null;
  suggestedDurationMin: number | null;
  /** Planned arrival/start time (for 'stay': user's planned check-in time on dayId; for 'transport': departure) */
  arrivalTime: string;
  /** Planned departure/end time (for 'stay': user's planned check-out time on checkoutDayId; for 'transport': arrival) */
  departureTime: string;
  budget: Budget | null;
  note: string;
  imageIds: string[];
  coverImageId?: string | null;
  contentBlocks?: DocBlock[];
  version?: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoreData {
  schemaVersion: number;
  trip: Trip;
  days: Day[];
  guideItems: GuideItem[];
}

export type SaveStatus =
  | { state: 'saved'; timeLabel: string }
  | { state: 'saving' }
  | { state: 'error' };

export type TopView = 'guide' | 'schedule';
export type GuideLayout = 'table' | 'gallery';
export type ScheduleFilter = 'all' | 'unscheduled' | 'scheduled';

export interface FocusBeaconRequest {
  dayId: string;
  itemId: string;
  seq: number;
}

export interface PickedCoords {
  name: string;
  address: string;
  lat: number;
  lng: number;
  provider?: MapProviderId;
  placeId?: string;
  timezone?: string;
}
