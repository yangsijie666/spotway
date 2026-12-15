import type {
  Budget,
  CurrencyCode,
  Day,
  DayScheduleEntry,
  DocBlock,
  GuideCategory,
  GuideItem,
  PickedCoords,
  StayDayRole,
  StayOccurrence,
  StoreData,
  TimeSlot,
  TransportOccurrence,
} from './types';
import {
  computeCrossTzElapsed,
  getTimezoneOffsetMinutes,
  getTransportTimezoneSummary,
  resolveLocationTimezone,
  resolveTimezoneFromCoords,
} from '../lib/timezone';
import { spotwayApi } from '../lib/api';

export const CURRENCIES: { code: CurrencyCode; symbol: string; label: string }[] = [
  { code: 'JPY', symbol: '¥', label: '日元 JPY' },
  { code: 'CNY', symbol: '¥', label: '人民币 CNY' },
  { code: 'USD', symbol: '$', label: '美元 USD' },
  { code: 'EUR', symbol: '€', label: '欧元 EUR' },
  { code: 'HKD', symbol: 'HK$', label: '港币 HKD' },
  { code: 'THB', symbol: '฿', label: '泰铢 THB' },
  { code: 'KRW', symbol: '₩', label: '韩元 KRW' },
];

/**
 * Reference mid-market exchange rates (value of 1 unit of currency in CNY).
 * Used for automatic cross-currency trip budget aggregation & view-currency switching.
 */
export const FX_TO_CNY: Record<CurrencyCode, number> = {
  CNY: 1,
  JPY: 0.0475,
  USD: 7.22,
  EUR: 7.82,
  HKD: 0.928,
  THB: 0.212,
  KRW: 0.0052,
};

export function setFxRatesToCny(rates: Partial<Record<CurrencyCode, number>>): void {
  for (const key of Object.keys(FX_TO_CNY) as CurrencyCode[]) {
    const val = rates[key];
    if (typeof val === 'number' && Number.isFinite(val) && val > 0) {
      FX_TO_CNY[key] = val;
    }
  }
}

export function getFxRate(from: CurrencyCode, to: CurrencyCode): number {
  if (from === to) return 1;
  return FX_TO_CNY[from] / FX_TO_CNY[to];
}

export function convertCurrencyAmount(
  amount: number,
  from: CurrencyCode,
  to: CurrencyCode,
): number {
  if (!Number.isFinite(amount)) return 0;
  if (from === to) return amount;
  return amount * getFxRate(from, to);
}

export function roundMoneyForCurrency(amount: number, code: CurrencyCode): number {
  if (!Number.isFinite(amount)) return 0;
  if (code === 'JPY' || code === 'KRW') return Math.round(amount);
  return Math.abs(amount) >= 100 ? Math.round(amount) : Math.round(amount * 100) / 100;
}

export function formatMoneyForCurrency(amount: number, code: CurrencyCode): string {
  const rounded = roundMoneyForCurrency(amount, code);
  const maxFrac = code === 'JPY' || code === 'KRW' || Number.isInteger(rounded) ? 0 : 2;
  return rounded.toLocaleString('zh-CN', { maximumFractionDigits: maxFrac });
}

export function formatFxRateLabel(from: CurrencyCode, to: CurrencyCode): string {
  const rate = getFxRate(from, to);
  if (rate >= 10) return `1 ${from} ≈ ${rate.toFixed(2)} ${to}`;
  if (rate >= 1) return `1 ${from} ≈ ${rate.toFixed(3)} ${to}`;
  if (rate >= 0.05) return `1 ${from} ≈ ${rate.toFixed(4)} ${to}`;
  return `100 ${from} ≈ ${(rate * 100).toFixed(2)} ${to}`;
}

export interface CategoryBudgetMeta {
  id: GuideCategory;
  label: string;
  color: string;
  tintBg: string;
  tintBorder: string;
  tintText: string;
}

export const GUIDE_CATEGORIES: CategoryBudgetMeta[] = [
  {
    id: 'shopping',
    label: '购物',
    color: '#DB2777',
    tintBg: '#FDF2F8',
    tintBorder: '#FBCFE8',
    tintText: '#BE185D',
  },
  {
    id: 'stay',
    label: '住宿',
    color: '#2563EB',
    tintBg: '#EFF6FF',
    tintBorder: '#BFDBFE',
    tintText: '#1D4ED8',
  },
  {
    id: 'food',
    label: '美食',
    color: '#D97706',
    tintBg: '#FFFBEB',
    tintBorder: '#FDE68A',
    tintText: '#B45309',
  },
  {
    id: 'attraction',
    label: '景点',
    color: '#16A34A',
    tintBg: '#F0FDF4',
    tintBorder: '#BBF7D0',
    tintText: '#15803D',
  },
  {
    id: 'transport',
    label: '交通',
    color: '#7C3AED',
    tintBg: '#F5F3FF',
    tintBorder: '#DDD6FE',
    tintText: '#6D28D9',
  },
];

export function getCategoryMeta(cat: GuideCategory | undefined): CategoryBudgetMeta {
  return GUIDE_CATEGORIES.find((c) => c.id === cat) || GUIDE_CATEGORIES[0];
}

export const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export function uid(prefix = 'id'): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function parseDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function toIsoDate(dt: Date): string {
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

export function addDaysIso(iso: string, delta: number): string {
  const dt = parseDate(iso);
  dt.setDate(dt.getDate() + delta);
  return toIsoDate(dt);
}

export function formatDayDate(startDate: string, index: number): string {
  if (!startDate) return '';
  const iso = addDaysIso(startDate, index);
  const dt = parseDate(iso);
  return `${String(dt.getMonth() + 1).padStart(2, '0')}/${String(dt.getDate()).padStart(2, '0')} ${WEEKDAYS[dt.getDay()]}`;
}

export function timeToMin(hhmm: string): number | null {
  if (!hhmm || !/^([01]?\d|2[0-3]):[0-5]\d$/.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function minToTime(totalMin: number | null | undefined): string {
  if (totalMin == null || Number.isNaN(totalMin)) return '';
  const clamped = ((Math.round(totalMin) % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function normalizeTime(raw: string): string | null {
  const s = raw.trim();
  if (!s) return '';
  let hh: number;
  let mm: number;
  const sep = s.match(/^(\d{1,2})\s*[:：.\s]\s*(\d{1,2})$/);
  if (sep) {
    hh = Number(sep[1]);
    mm = Number(sep[2]);
  } else if (/^\d{3,4}$/.test(s)) {
    const padded = s.padStart(4, '0');
    hh = Number(padded.slice(0, 2));
    mm = Number(padded.slice(2, 4));
  } else {
    return null;
  }
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatDuration(min: number | null | undefined): string {
  if (!min || min <= 0) return '';
  if (min < 60) return `${min} 分钟`;
  const h = Math.floor(min / 60);
  const r = min % 60;
  return r ? `${h}h ${r}m` : `${h} 小时`;
}

export function formatDurationCompact(min: number | null | undefined): string {
  if (!min || min <= 0) return '';
  if (min < 60) return `${min}m`;
  const h = Math.floor(min / 60);
  const r = min % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

export function formatClockNow(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/* ============================================================
   Motion & Scoped View-Transition Primitives
   - Respects prefers-reduced-motion: reduce
   - Scopes transitions via data-vt-scope so portaled overlays
     and Leaflet .leaflet-container tiles never snapshot-glitch
   ============================================================ */
export type ViewTransitionScope = 'workspace' | 'catalog';

interface ViewTransitionHandle {
  ready: Promise<void>;
  finished: Promise<void>;
}

type DocumentWithVT = Document & {
  startViewTransition?: (callback: () => void) => ViewTransitionHandle;
};

let activeVtToken = 0;

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

export function runWithViewTransition(
  update: () => void,
  scope: ViewTransitionScope = 'workspace',
  flush?: (fn: () => void) => void,
): void {
  if (
    typeof document === 'undefined' ||
    prefersReducedMotion() ||
    document.visibilityState === 'hidden'
  ) {
    update();
    return;
  }

  // Skip View Transition if a modal dialog or overlay is mounted
  if (document.querySelector('[role="dialog"]')) {
    update();
    return;
  }

  const doc = document as DocumentWithVT;
  if (typeof doc.startViewTransition !== 'function') {
    update();
    return;
  }

  const root = document.documentElement;
  const token = ++activeVtToken;
  root.setAttribute('data-vt-scope', scope);

  try {
    const vt = doc.startViewTransition(() => {
      if (flush) {
        flush(update);
      } else {
        update();
      }
    });
    vt.ready?.catch(() => {
      // Aborted or superseded transition; DOM update already committed
    });
    vt.finished?.finally(() => {
      if (activeVtToken === token) {
        root.removeAttribute('data-vt-scope');
      }
    });
  } catch {
    if (activeVtToken === token) {
      root.removeAttribute('data-vt-scope');
    }
    update();
  }
}

/**
 * Three-way automatic linkage between arrivalTime, departureTime, and suggestedDurationMin:
 * - Both arrival + departure filled (departure > arrival) -> auto-updates suggestedDurationMin
 * - Only arrival filled (and suggestedDurationMin exists) -> auto-updates departureTime
 * - Updating suggestedDurationMin while arrival exists -> auto-updates departureTime
 */
export interface LinkedTimeTzOptions {
  originOffsetMin?: number | null;
  destOffsetMin?: number | null;
  allowOvernight?: boolean;
  explicitDayDiff?: number | null;
}

export function computeLinkedTimes<
  T extends {
    arrivalTime: string;
    departureTime: string;
    suggestedDurationMin: number | null;
  },
>(
  draft: T,
  changedField: 'arrival' | 'departure' | 'duration',
  tzOpts?: LinkedTimeTzOptions,
): T {
  const next = { ...draft };
  const arrM = timeToMin(next.arrivalTime);
  const depM = timeToMin(next.departureTime);
  const dur =
    next.suggestedDurationMin && next.suggestedDurationMin > 0
      ? Number(next.suggestedDurationMin)
      : null;
  const originOff = tzOpts?.originOffsetMin ?? null;
  const destOff = tzOpts?.destOffsetMin ?? null;
  const tzDiff = originOff !== null && destOff !== null ? destOff - originOff : 0;
  const allowOvernight = Boolean(tzOpts?.allowOvernight);
  const explicitDayDiff = tzOpts?.explicitDayDiff ?? null;

  const computeEndClockFromDur = (startM: number, durationM: number): string => {
    const rawEnd = startM + durationM + tzDiff;
    if (allowOvernight || (explicitDayDiff != null && explicitDayDiff > 0)) {
      const wrapped = ((rawEnd % 1440) + 1440) % 1440;
      return minToTime(wrapped);
    }
    return minToTime(Math.max(0, Math.min(rawEnd, 1439)));
  };

  if (changedField === 'arrival') {
    if (arrM !== null && depM !== null) {
      const res = computeCrossTzElapsed({
        startMin: arrM,
        endMin: depM,
        originOffsetMin: originOff,
        destOffsetMin: destOff,
        allowOvernight,
        explicitDayDiff,
      });
      if (explicitDayDiff != null && explicitDayDiff > 0) {
        if (!res.invalid && res.durationMin !== null) {
          next.suggestedDurationMin = res.durationMin;
        }
      } else {
        const isSameDayForward = res.dayOffset === 0 && !res.invalid && res.durationMin !== null;
        const isNaturalOvernightResize =
          res.dayOffset === 1 &&
          !res.invalid &&
          res.durationMin !== null &&
          (!dur || res.durationMin <= Math.max(dur * 2, 360));
        if (isSameDayForward || isNaturalOvernightResize) {
          next.suggestedDurationMin = res.durationMin;
        } else if (dur) {
          next.departureTime = computeEndClockFromDur(arrM, dur);
        } else if (!res.invalid && res.durationMin !== null) {
          next.suggestedDurationMin = res.durationMin;
        }
      }
    } else if (arrM !== null && dur) {
      next.departureTime = computeEndClockFromDur(arrM, dur);
    }
  } else if (changedField === 'departure') {
    if (arrM !== null && depM !== null) {
      const res = computeCrossTzElapsed({
        startMin: arrM,
        endMin: depM,
        originOffsetMin: originOff,
        destOffsetMin: destOff,
        allowOvernight,
        explicitDayDiff,
      });
      if (!res.invalid && res.durationMin !== null) {
        next.suggestedDurationMin = res.durationMin;
      }
    }
  } else if (changedField === 'duration') {
    if (arrM !== null && dur) {
      next.departureTime = computeEndClockFromDur(arrM, dur);
    }
  }
  return next;
}

export function formatBudgetItem(budget: Budget | null | undefined): string {
  if (!budget || budget.amount === null || Number.isNaN(Number(budget.amount))) return '';
  const code = budget.currency || 'JPY';
  const num = Number(budget.amount).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
  return `${code} ${num}`;
}

export function sumBudgetsByCurrency(
  items: GuideItem[],
  fallbackCurrency: CurrencyCode = 'JPY',
): Record<string, number> {
  const sums: Record<string, number> = {};
  for (const item of items) {
    if (item.budget && item.budget.amount !== null && !Number.isNaN(Number(item.budget.amount))) {
      const code = item.budget.currency || fallbackCurrency;
      sums[code] = (sums[code] || 0) + Number(item.budget.amount);
    }
  }
  return sums;
}

export interface CurrencyTotalEntry {
  code: CurrencyCode;
  symbol: string;
  shortName: string;
  label: string;
  amount: number;
  count: number;
}

export function getCurrencyMeta(code: CurrencyCode) {
  const found = CURRENCIES.find((c) => c.code === code) || CURRENCIES[0];
  const shortName = found.label.split(' ')[0] || found.code;
  return { ...found, shortName };
}

export function formatCurrencyAmountNumber(amount: number): string {
  return Number(amount).toLocaleString('zh-CN', { maximumFractionDigits: 2 });
}

export function getOrderedCurrencyEntries(
  items: GuideItem[],
  defaultCurrency: CurrencyCode = 'JPY',
): CurrencyTotalEntry[] {
  const map = new Map<CurrencyCode, { amount: number; count: number }>();
  for (const item of items) {
    if (
      item.budget &&
      item.budget.amount !== null &&
      !Number.isNaN(Number(item.budget.amount))
    ) {
      const code = item.budget.currency || defaultCurrency;
      const prev = map.get(code) || { amount: 0, count: 0 };
      map.set(code, {
        amount: prev.amount + Number(item.budget.amount),
        count: prev.count + 1,
      });
    }
  }

  const canonicalOrder = CURRENCIES.map((c) => c.code);
  const codes = Array.from(map.keys()).sort((a, b) => {
    if (a === defaultCurrency) return -1;
    if (b === defaultCurrency) return 1;
    return canonicalOrder.indexOf(a) - canonicalOrder.indexOf(b);
  });

  return codes.map((code) => {
    const meta = getCurrencyMeta(code);
    const stat = map.get(code)!;
    return {
      code,
      symbol: meta.symbol,
      shortName: meta.shortName,
      label: meta.label,
      amount: stat.amount,
      count: stat.count,
    };
  });
}

export interface ConvertedCurrencyBreakdownEntry extends CurrencyTotalEntry {
  convertedAmount: number;
  rateToDisplay: number;
  isNative: boolean;
}

export interface CategoryBudgetSlice {
  id: GuideCategory;
  label: string;
  color: string;
  amount: number;
  count: number;
  spendPct: number;
}

export interface TripBudgetAnalytics {
  scheduledCount: number;
  totalCount: number;
  budgetCurrency: CurrencyCode;
  displayCurrency: CurrencyCode;
  totalSpent: number;
  budgetAmount: number | null;
  remaining: number | null;
  usedPct: number | null;
  overCapMarkerPct: number | null;
  status: 'unset' | 'normal' | 'warn' | 'over';
  hasFxConversion: boolean;
  currencyBreakdown: ConvertedCurrencyBreakdownEntry[];
  categories: CategoryBudgetSlice[];
  activeCategories: CategoryBudgetSlice[];
  inactiveCategories: CategoryBudgetSlice[];
}

export function computeTripBudgetAnalytics(
  items: GuideItem[],
  budgetCurrency: CurrencyCode = 'JPY',
  budgetCapRaw: number | null | undefined = null,
  displayCurrency: CurrencyCode = budgetCurrency,
): TripBudgetAnalytics {
  const scheduledItems = items.filter((i) => Boolean(i.dayId));
  const rawCurrencies = getOrderedCurrencyEntries(scheduledItems, budgetCurrency);

  let totalSpentExact = 0;
  let hasFxConversion = displayCurrency !== budgetCurrency;

  const currencyBreakdown: ConvertedCurrencyBreakdownEntry[] = rawCurrencies.map((entry) => {
    const rate = getFxRate(entry.code, displayCurrency);
    const converted = convertCurrencyAmount(entry.amount, entry.code, displayCurrency);
    totalSpentExact += converted;
    if (entry.code !== displayCurrency) hasFxConversion = true;
    return {
      ...entry,
      convertedAmount: roundMoneyForCurrency(converted, displayCurrency),
      rateToDisplay: rate,
      isNative: entry.code === displayCurrency,
    };
  });

  const totalSpent = roundMoneyForCurrency(totalSpentExact, displayCurrency);

  const rawCap =
    budgetCapRaw != null && Number.isFinite(Number(budgetCapRaw)) && Number(budgetCapRaw) > 0
      ? Number(budgetCapRaw)
      : null;
  const budgetAmountExact =
    rawCap !== null ? convertCurrencyAmount(rawCap, budgetCurrency, displayCurrency) : null;
  const budgetAmount =
    budgetAmountExact !== null
      ? roundMoneyForCurrency(budgetAmountExact, displayCurrency)
      : null;

  const remaining =
    budgetAmount !== null ? roundMoneyForCurrency(budgetAmount - totalSpent, displayCurrency) : null;
  const usedPct =
    budgetAmountExact !== null && budgetAmountExact > 0
      ? Math.round((totalSpentExact / budgetAmountExact) * 100)
      : null;
  const isOver = budgetAmountExact !== null && totalSpentExact > budgetAmountExact;
  const status: TripBudgetAnalytics['status'] =
    budgetAmount === null
      ? 'unset'
      : isOver
        ? 'over'
        : totalSpentExact / budgetAmountExact! >= 0.85
          ? 'warn'
          : 'normal';

  const catMap = new Map<GuideCategory, { amountExact: number; count: number }>();
  for (const item of scheduledItems) {
    if (
      item.budget &&
      item.budget.amount !== null &&
      !Number.isNaN(Number(item.budget.amount)) &&
      Number(item.budget.amount) > 0
    ) {
      const code = item.budget.currency || budgetCurrency;
      const converted = convertCurrencyAmount(Number(item.budget.amount), code, displayCurrency);
      const cat: GuideCategory = item.category || 'shopping';
      const prev = catMap.get(cat) || { amountExact: 0, count: 0 };
      catMap.set(cat, {
        amountExact: prev.amountExact + converted,
        count: prev.count + 1,
      });
    }
  }

  const overCapMarkerPct =
    isOver && budgetAmountExact !== null && totalSpentExact > 0
      ? (budgetAmountExact / totalSpentExact) * 100
      : null;

  const rawSlices: CategoryBudgetSlice[] = GUIDE_CATEGORIES.map((meta) => {
    const stat = catMap.get(meta.id) || { amountExact: 0, count: 0 };
    return {
      id: meta.id,
      label: meta.label,
      color: meta.color,
      amount: roundMoneyForCurrency(stat.amountExact, displayCurrency),
      count: stat.count,
      spendPct: totalSpentExact > 0 ? Math.round((stat.amountExact / totalSpentExact) * 100) : 0,
    };
  });

  const activeCategories = rawSlices
    .filter((s) => s.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const inactiveCategories = rawSlices.filter((s) => s.amount <= 0);

  return {
    scheduledCount: scheduledItems.length,
    totalCount: items.length,
    budgetCurrency,
    displayCurrency,
    totalSpent,
    budgetAmount,
    remaining,
    usedPct,
    overCapMarkerPct,
    status,
    hasFxConversion,
    currencyBreakdown,
    categories: [...activeCategories, ...inactiveCategories],
    activeCategories,
    inactiveCategories,
  };
}

export function formatMultiCurrency(sumsObj: Record<string, number>): string {
  const entries = Object.entries(sumsObj).filter(([, v]) => v > 0 || v === 0);
  if (!entries.length) return '';
  return entries
    .map(([code, val]) => `${code} ${val.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`)
    .join(' · ');
}

/* ============================================================
   Itinerary Spatial & Temporal Interval Facts (WGS-84 Haversine)
   Strictly mathematical derivations — zero invented transit estimates
   ============================================================ */
export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371008.8; // Mean WGS-84 Earth radius in meters
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function formatStraightDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '';
  if (meters < 5) return '同一地点';
  if (meters < 1000) {
    const rounded =
      meters < 100
        ? Math.max(5, Math.round(meters / 5) * 5)
        : Math.round(meters / 10) * 10;
    if (rounded >= 1000) return '约 1.0km';
    return `约 ${rounded}m`;
  }
  const km = meters / 1000;
  return km >= 10 ? `约 ${Math.round(km)}km` : `约 ${km.toFixed(1)}km`;
}

export function computeRouteSpanMeters(
  points: ReadonlyArray<{ lat: number; lng: number }>,
): number {
  if (points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    total += haversineMeters(
      points[i - 1].lat,
      points[i - 1].lng,
      points[i].lat,
      points[i].lng,
    );
  }
  return total;
}

export function formatRouteSpan(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '0 m';
  if (meters < 5) return '< 5 m';
  if (meters < 1000) {
    const rounded =
      meters < 100 ? Math.max(5, Math.round(meters / 5) * 5) : Math.round(meters / 10) * 10;
    if (rounded >= 1000) return '1.0 km';
    return `${rounded} m`;
  }
  const km = meters / 1000;
  return km >= 100 ? `${Math.round(km)} km` : `${km.toFixed(1)} km`;
}

export function isPoiCategory(cat: GuideCategory | undefined): boolean {
  return !cat || cat === 'shopping' || cat === 'food' || cat === 'attraction';
}

/** Only shopping and food items support backup locations (attractions, stays, and transport do not). */
export function supportsBackupLocations(cat: GuideCategory | undefined): boolean {
  return cat === 'shopping' || cat === 'food';
}

/** Only stay and food items support a playful reference rating attribute. */
export function supportsRating(cat: GuideCategory | undefined): boolean {
  return cat === 'stay' || cat === 'food';
}

/** Only food and attraction items support a researched per-capita reference price (separate from planned budget). */
export function supportsPerCapita(cat: GuideCategory | undefined): boolean {
  return cat === 'food' || cat === 'attraction';
}

export function normalizeRating(raw: number | null | undefined): number | null {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) return null;
  const clamped = Math.max(0.5, Math.min(5, Math.round(raw * 10) / 10));
  return clamped;
}

export function formatRatingScore(rating: number | null | undefined): string {
  const norm = normalizeRating(rating);
  if (norm === null) return '';
  return norm.toFixed(1);
}

export function getRatingMoodMeta(
  rating: number,
  category?: GuideCategory,
): { label: string; tone: 'gold' | 'amber' | 'neutral' | 'muted' } {
  const isStay = category === 'stay';
  if (rating >= 4.7) return { label: isStay ? '必住' : '必吃', tone: 'gold' };
  if (rating >= 4.2) return { label: isStay ? '口碑佳' : '好评', tone: 'amber' };
  if (rating >= 3.5) return { label: '还行', tone: 'neutral' };
  return { label: '慎选', tone: 'muted' };
}

export interface OpenHoursSource {
  openStart?: string;
  openEnd?: string;
  openSlots?: TimeSlot[];
}

export function getNormalizedOpenSlots(source?: OpenHoursSource | null): TimeSlot[] {
  if (!source) return [];
  if (Array.isArray(source.openSlots) && source.openSlots.length > 0) {
    return source.openSlots
      .map((s) => ({
        start: typeof s?.start === 'string' ? s.start.trim() : '',
        end: typeof s?.end === 'string' ? s.end.trim() : '',
      }))
      .filter((s) => Boolean(s.start || s.end));
  }
  const s = typeof source.openStart === 'string' ? source.openStart.trim() : '';
  const e = typeof source.openEnd === 'string' ? source.openEnd.trim() : '';
  if (s || e) return [{ start: s, end: e }];
  return [];
}

export function isOpenHours24h(source?: OpenHoursSource | null): boolean {
  const slots = getNormalizedOpenSlots(source);
  return slots.some((slot) => {
    const osM = timeToMin(slot.start);
    const oeM = timeToMin(slot.end);
    return osM !== null && oeM !== null && osM === oeM;
  });
}

export function hasAnyOpenHours(source?: OpenHoursSource | null): boolean {
  return getNormalizedOpenSlots(source).length > 0;
}

export function syncOpenHoursFields(slots: ReadonlyArray<TimeSlot>): {
  openStart: string;
  openEnd: string;
  openSlots: TimeSlot[];
} {
  const cleaned = slots
    .map((s) => ({
      start: typeof s?.start === 'string' ? s.start.trim() : '',
      end: typeof s?.end === 'string' ? s.end.trim() : '',
    }))
    .filter((s) => Boolean(s.start || s.end));
  if (cleaned.length === 0) {
    return { openStart: '', openEnd: '', openSlots: [] };
  }
  const has24h = cleaned.some((s) => {
    const a = timeToMin(s.start);
    const b = timeToMin(s.end);
    return a !== null && b !== null && a === b;
  });
  if (has24h) {
    return {
      openStart: '00:00',
      openEnd: '00:00',
      openSlots: [{ start: '00:00', end: '00:00' }],
    };
  }
  return {
    openStart: cleaned[0].start,
    openEnd: cleaned[0].end,
    openSlots: cleaned,
  };
}

export function formatOpenHoursSummary(
  source?: OpenHoursSource | null,
  category?: GuideCategory,
): string {
  const slots = getNormalizedOpenSlots(source);
  if (slots.length === 0) return '';
  if (isOpenHours24h({ openSlots: slots })) {
    if (category === 'stay') return '24h 接待';
    return category === 'attraction' ? '全天开放' : '24h 营业';
  }
  return slots
    .map((slot) => {
      const osM = timeToMin(slot.start);
      const oeM = timeToMin(slot.end);
      const overnight = osM !== null && oeM !== null && oeM < osM ? ' +1' : '';
      return `${slot.start || '--:--'}–${slot.end || '--:--'}${overnight}`;
    })
    .join(' / ');
}

export function formatLocationOpenSummary(
  openStart?: string,
  openEnd?: string,
  category?: GuideCategory,
  openSlots?: TimeSlot[],
): string {
  return formatOpenHoursSummary({ openStart, openEnd, openSlots }, category);
}

/* ============================================================
   Stay Budget Helpers (Total Even-Split vs Explicit Nightly Rates)
   ============================================================ */
export function splitAmountEvenly(
  total: number,
  nights: number,
  currency: CurrencyCode,
): number[] {
  const n = Math.max(1, Math.floor(nights));
  if (!Number.isFinite(total)) return Array.from({ length: n }, () => 0);
  if (n === 1) return [total];
  const isZeroDecimal = currency === 'JPY' || currency === 'KRW';
  const scale = isZeroDecimal ? 1 : 100;
  const totalUnits = Math.round(total * scale);
  const baseUnits = Math.floor(totalUnits / n);
  const remainder = totalUnits - baseUnits * n;
  return Array.from({ length: n }, (_, i) => (baseUnits + (i < remainder ? 1 : 0)) / scale);
}

export function computeNightlyBudgetTotal(
  nightlyAmounts: ReadonlyArray<number | null> | undefined,
  nights: number,
): number | null {
  if (!nightlyAmounts || nightlyAmounts.length === 0) return null;
  const effectiveLen = Math.max(1, nights);
  const slice = nightlyAmounts.slice(0, effectiveLen);
  let sum = 0;
  let hasAny = false;
  for (const val of slice) {
    if (val !== null && Number.isFinite(Number(val))) {
      sum += Number(val);
      hasAny = true;
    }
  }
  if (!hasAny) return null;
  return Math.round(sum * 100) / 100;
}

export function resolveStayNightlyAmounts(
  budget: Budget | null | undefined,
  nights: number,
): Array<number | null> {
  const effectiveLen = Math.max(1, nights);
  if (!budget) return Array.from({ length: effectiveLen }, () => null);
  if (budget.stayMode === 'nightly') {
    const raw = Array.isArray(budget.nightlyAmounts) ? budget.nightlyAmounts : [];
    return Array.from({ length: effectiveLen }, (_, idx) => {
      const v = raw[idx];
      return v !== undefined && v !== null && Number.isFinite(Number(v)) ? Number(v) : null;
    });
  }
  if (budget.amount === null || !Number.isFinite(Number(budget.amount))) {
    return Array.from({ length: effectiveLen }, () => null);
  }
  return splitAmountEvenly(Number(budget.amount), effectiveLen, budget.currency);
}

export function syncStayBudgetForNights(
  budget: Budget | null | undefined,
  nights: number,
): Budget | null {
  if (!budget) return null;
  if (budget.stayMode !== 'nightly') return budget;
  const effectiveLen = Math.max(1, nights);
  const existing = Array.isArray(budget.nightlyAmounts) ? [...budget.nightlyAmounts] : [];
  let fallback: number | null = null;
  for (let i = existing.length - 1; i >= 0; i--) {
    if (existing[i] !== null && Number.isFinite(Number(existing[i]))) {
      fallback = Number(existing[i]);
      break;
    }
  }
  if (fallback === null && budget.amount !== null && Number.isFinite(Number(budget.amount))) {
    fallback = Number(budget.amount);
  }
  const resized: Array<number | null> = Array.from({ length: effectiveLen }, (_, idx) => {
    if (idx < existing.length) {
      const v = existing[idx];
      return v !== undefined && v !== null && Number.isFinite(Number(v)) ? Number(v) : null;
    }
    return fallback;
  });
  const total = computeNightlyBudgetTotal(resized, effectiveLen);
  return {
    ...budget,
    stayMode: 'nightly',
    nightlyAmounts: resized,
    amount: total,
  };
}

export function resolveStayNightBudget(
  budget: Budget | null | undefined,
  nights: number,
  nightNumber: number | null,
): { budget: Budget | null; origin: 'exact' | 'split' | 'nightly' | null } {
  if (!budget || nightNumber === null) return { budget: null, origin: null };
  const effectiveNights = Math.max(1, nights);
  const idx = Math.max(0, Math.min(effectiveNights - 1, nightNumber - 1));
  if (budget.stayMode === 'nightly') {
    const arr = resolveStayNightlyAmounts(budget, effectiveNights);
    const val = arr[idx];
    if (val === null) return { budget: null, origin: null };
    return {
      budget: { amount: val, currency: budget.currency },
      origin: 'nightly',
    };
  }
  if (budget.amount === null || !Number.isFinite(Number(budget.amount))) {
    return { budget: null, origin: null };
  }
  if (effectiveNights === 1) {
    return {
      budget: { amount: Number(budget.amount), currency: budget.currency },
      origin: 'exact',
    };
  }
  const splits = splitAmountEvenly(Number(budget.amount), effectiveNights, budget.currency);
  return {
    budget: { amount: splits[idx], currency: budget.currency },
    origin: 'split',
  };
}

export function formatStayBudgetSubHint(
  budget: Budget | null | undefined,
  nights: number,
): string {
  if (!budget || budget.amount === null || !Number.isFinite(Number(budget.amount))) return '';
  const cur = getCurrencyMeta(budget.currency);
  if (nights <= 0) {
    return budget.stayMode === 'nightly' ? '/ 晚' : '';
  }
  if (budget.stayMode === 'nightly') {
    const vals = resolveStayNightlyAmounts(budget, nights).filter(
      (v): v is number => v !== null,
    );
    if (vals.length === 0) return '';
    const allSame = vals.length === nights && vals.every((v) => v === vals[0]);
    if (allSame) {
      return `${cur.symbol}${formatCurrencyAmountNumber(vals[0])}/晚`;
    }
    return `按每日 · ${nights} 晚`;
  }
  if (nights >= 2) {
    const avg = roundMoneyForCurrency(Number(budget.amount) / nights, budget.currency);
    return `均 ${cur.symbol}${formatCurrencyAmountNumber(avg)}/晚`;
  }
  return '';
}

/* ============================================================
   Multi-Day Stay & Transport Span Helpers
   ============================================================ */
export function supportsMultiDayRange(category?: GuideCategory | null): boolean {
  return category === 'stay' || category === 'transport';
}

export interface StaySpanInfo {
  checkInIdx: number;
  checkOutIdx: number;
  nights: number;
  label: string;
  shortLabel: string;
  nightsLabel: string;
}

export interface TransportSpanInfo {
  departIdx: number;
  arriveIdx: number;
  dayDiff: number;
  isCrossDay: boolean;
  label: string;
  shortLabel: string;
  spanBadge: string;
}

export function getTransportSpanInfo(
  item: Pick<GuideItem, 'category' | 'dayId' | 'checkoutDayId'>,
  days: ReadonlyArray<Pick<Day, 'id'>>,
): TransportSpanInfo | null {
  if (item.category !== 'transport' || !item.dayId) return null;
  const departIdx = days.findIndex((d) => d.id === item.dayId);
  if (departIdx < 0) return null;
  const rawArrIdx = item.checkoutDayId
    ? days.findIndex((d) => d.id === item.checkoutDayId)
    : -1;
  const arriveIdx = rawArrIdx >= departIdx ? rawArrIdx : departIdx;
  const dayDiff = Math.max(0, arriveIdx - departIdx);
  const isCrossDay = dayDiff > 0;
  const label = isCrossDay
    ? `Day ${departIdx + 1}–Day ${arriveIdx + 1}`
    : `Day ${departIdx + 1}`;
  const shortLabel = isCrossDay
    ? `D${departIdx + 1}–D${arriveIdx + 1}`
    : `D${departIdx + 1}`;
  const spanBadge = isCrossDay ? `+${dayDiff}天` : '';
  return { departIdx, arriveIdx, dayDiff, isCrossDay, label, shortLabel, spanBadge };
}

export function getTransportOccurrenceOnDay(
  item: Pick<GuideItem, 'category' | 'dayId' | 'checkoutDayId'>,
  days: ReadonlyArray<Pick<Day, 'id'>>,
  dayId: string,
): TransportOccurrence | null {
  if (item.category !== 'transport' || !item.dayId) return null;
  const span = getTransportSpanInfo(item, days);
  if (!span) return null;
  const targetIdx = days.findIndex((d) => d.id === dayId);
  if (targetIdx < span.departIdx || targetIdx > span.arriveIdx) return null;

  if (!span.isCrossDay) {
    return {
      role: 'single',
      departDayIdx: span.departIdx,
      arriveDayIdx: span.arriveIdx,
      dayDiff: 0,
    };
  }
  if (targetIdx === span.departIdx) {
    return {
      role: 'depart',
      departDayIdx: span.departIdx,
      arriveDayIdx: span.arriveIdx,
      dayDiff: span.dayDiff,
    };
  }
  if (targetIdx === span.arriveIdx) {
    return {
      role: 'arrive',
      departDayIdx: span.departIdx,
      arriveDayIdx: span.arriveIdx,
      dayDiff: span.dayDiff,
    };
  }
  return {
    role: 'transit',
    departDayIdx: span.departIdx,
    arriveDayIdx: span.arriveIdx,
    dayDiff: span.dayDiff,
  };
}

export function getStaySpanInfo(
  item: Pick<GuideItem, 'category' | 'dayId' | 'checkoutDayId'>,
  days: ReadonlyArray<Pick<Day, 'id'>>,
): StaySpanInfo | null {
  if (item.category !== 'stay' || !item.dayId) return null;
  const checkInIdx = days.findIndex((d) => d.id === item.dayId);
  if (checkInIdx < 0) return null;
  const rawOutIdx = item.checkoutDayId
    ? days.findIndex((d) => d.id === item.checkoutDayId)
    : -1;
  const checkOutIdx = rawOutIdx >= checkInIdx ? rawOutIdx : checkInIdx;
  const nights = Math.max(0, checkOutIdx - checkInIdx);
  const label =
    nights > 0
      ? `Day ${checkInIdx + 1}–Day ${checkOutIdx + 1}`
      : `Day ${checkInIdx + 1}`;
  const shortLabel =
    nights > 0
      ? `D${checkInIdx + 1}–D${checkOutIdx + 1}`
      : `D${checkInIdx + 1}`;
  const nightsLabel = nights > 0 ? `${nights} 晚` : '';
  return { checkInIdx, checkOutIdx, nights, label, shortLabel, nightsLabel };
}

export function getStayOccurrenceOnDay(
  item: Pick<GuideItem, 'category' | 'dayId' | 'checkoutDayId'>,
  days: ReadonlyArray<Pick<Day, 'id'>>,
  dayId: string,
): StayOccurrence | null {
  if (item.category !== 'stay' || !item.dayId) return null;
  const span = getStaySpanInfo(item, days);
  if (!span) return null;
  const targetIdx = days.findIndex((d) => d.id === dayId);
  if (targetIdx < span.checkInIdx || targetIdx > span.checkOutIdx) return null;

  if (span.nights === 0) {
    return {
      role: 'single',
      checkInDayIdx: span.checkInIdx,
      checkOutDayIdx: span.checkOutIdx,
      nights: 0,
      nightNumber: 1,
    };
  }
  if (targetIdx === span.checkInIdx) {
    return {
      role: 'checkin',
      checkInDayIdx: span.checkInIdx,
      checkOutDayIdx: span.checkOutIdx,
      nights: span.nights,
      nightNumber: 1,
    };
  }
  if (targetIdx === span.checkOutIdx) {
    return {
      role: 'checkout',
      checkInDayIdx: span.checkInIdx,
      checkOutDayIdx: span.checkOutIdx,
      nights: span.nights,
      nightNumber: null,
    };
  }
  return {
    role: 'staying',
    checkInDayIdx: span.checkInIdx,
    checkOutDayIdx: span.checkOutIdx,
    nights: span.nights,
    nightNumber: targetIdx - span.checkInIdx + 1,
  };
}

export function isItemActiveOnDay(
  item: Pick<GuideItem, 'category' | 'dayId' | 'checkoutDayId'>,
  days: ReadonlyArray<Pick<Day, 'id'>>,
  dayId: string,
): boolean {
  if (item.category === 'stay') {
    return getStayOccurrenceOnDay(item, days, dayId) !== null;
  }
  if (item.category === 'transport') {
    return getTransportOccurrenceOnDay(item, days, dayId) !== null;
  }
  return item.dayId === dayId;
}

export function getStayRoleLabel(role: StayDayRole, stayMeta?: StayOccurrence | null): string {
  switch (role) {
    case 'checkin':
      return '办理入住';
    case 'checkout':
      return '办理退房';
    case 'staying':
      return stayMeta?.nightNumber && stayMeta.nights > 1
        ? `连住 · 第 ${stayMeta.nightNumber}/${stayMeta.nights} 晚`
        : '连住';
    case 'single':
    default:
      return '办理入住';
  }
}

export function isStayReception24h(
  item: Pick<GuideItem, 'openStart' | 'openEnd'>,
): boolean {
  const os = timeToMin(item.openStart);
  const oe = timeToMin(item.openEnd);
  return os !== null && oe !== null && os === oe;
}

export function formatStayReceptionLabel(
  item: Pick<GuideItem, 'openStart' | 'openEnd'>,
): string {
  if (!item.openStart && !item.openEnd) return '';
  if (isStayReception24h(item)) return '24h 接待';
  const osM = timeToMin(item.openStart);
  const oeM = timeToMin(item.openEnd);
  const overnight = osM !== null && oeM !== null && oeM < osM ? ' +1' : '';
  return `接待 ${item.openStart || '--:--'}–${item.openEnd || '--:--'}${overnight}`;
}

export function checkStayReceptionHours(
  item: Pick<GuideItem, 'category' | 'openStart' | 'openEnd'>,
  clockTime: string,
  options?: { detail?: boolean; roleLabel?: string },
): string | null {
  if (item.category !== 'stay') return null;
  const t = timeToMin(clockTime);
  if (t === null) return null;
  const os = timeToMin(item.openStart);
  const oe = timeToMin(item.openEnd);
  if (os === null && oe === null) return null;
  if (os !== null && oe !== null && os === oe) return null; // 24h reception
  const detail = Boolean(options?.detail);
  const prefix = options?.roleLabel ? `${options.roleLabel}时间` : '';
  if (os !== null && oe !== null && oe < os) {
    // Overnight reception (e.g. 14:00 - 02:00): closed during [oe, os)
    if (t >= oe && t < os) {
      return detail
        ? `${prefix}不在接待时段（${item.openStart}–次日 ${item.openEnd}）`
        : '非接待时段';
    }
    return null;
  }
  if ((os !== null && t < os) || (oe !== null && t > oe)) {
    const rangeStr =
      os !== null && oe !== null
        ? `${item.openStart}–${item.openEnd}`
        : os !== null
          ? `${item.openStart} 起`
          : `最晚 ${item.openEnd}`;
    return detail ? `${prefix}不在接待时段（${rangeStr}）` : '非接待时段';
  }
  return null;
}

export interface StayTimeAdvisory {
  kind: 'reception' | 'early_checkin' | 'late_checkout';
  severity: 'warn' | 'info';
  label: string;
  detail: string;
}

export function checkStayTimeAdvisory(
  item: Pick<
    GuideItem,
    'category' | 'openStart' | 'openEnd' | 'checkInTime' | 'checkOutTime'
  >,
  clockTime: string,
  role: StayDayRole,
): StayTimeAdvisory | null {
  if (item.category !== 'stay' || role === 'staying') return null;
  const t = timeToMin(clockTime);
  if (t === null) return null;

  const isCheckout = role === 'checkout';
  const recDetail = checkStayReceptionHours(item, clockTime, {
    detail: true,
    roleLabel: isCheckout ? '退房' : '入住',
  });
  if (recDetail) {
    return {
      kind: 'reception',
      severity: 'warn',
      label: '非接待时段',
      detail: recDetail,
    };
  }

  if (isCheckout) {
    const latestOut = timeToMin(item.checkOutTime || '');
    if (latestOut !== null && t > latestOut) {
      return {
        kind: 'late_checkout',
        severity: 'warn',
        label: '晚于退房',
        detail: `晚于酒店最晚退房时间（${item.checkOutTime}）`,
      };
    }
  } else {
    const earliestIn = timeToMin(item.checkInTime || '');
    if (earliestIn !== null && t < earliestIn) {
      return {
        kind: 'early_checkin',
        severity: 'info',
        label: '早于入住',
        detail: `早于酒店最早入住时间（${item.checkInTime}），可先寄存行李`,
      };
    }
  }
  return null;
}

export function getDayScheduleEntries(
  guideItems: ReadonlyArray<GuideItem>,
  days: ReadonlyArray<Pick<Day, 'id'>>,
  dayId: string,
): DayScheduleEntry[] {
  const result: DayScheduleEntry[] = [];
  for (const item of guideItems) {
    if (item.category === 'stay') {
      const occ = getStayOccurrenceOnDay(item, days, dayId);
      if (!occ) continue;
      const effectiveStartTime =
        occ.role === 'checkin' || occ.role === 'single'
          ? item.arrivalTime || ''
          : occ.role === 'checkout'
            ? item.departureTime || ''
            : '';
      const resolved =
        occ.role === 'checkout'
          ? { budget: null, origin: null }
          : resolveStayNightBudget(item.budget, occ.nights, occ.nightNumber);
      result.push({
        item,
        stayRole: occ.role,
        stayMeta: occ,
        transportRole: null,
        transportMeta: null,
        effectiveStartTime,
        effectiveEndTime: '',
        countsBudgetOnDay: occ.role !== 'checkout' && resolved.budget !== null,
        dayBudget: resolved.budget,
        dayBudgetOrigin: resolved.origin,
      });
    } else if (item.category === 'transport') {
      const occ = getTransportOccurrenceOnDay(item, days, dayId);
      if (!occ) continue;
      if (occ.role === 'single') {
        result.push({
          item,
          stayRole: null,
          stayMeta: null,
          transportRole: null,
          transportMeta: occ,
          effectiveStartTime: item.arrivalTime,
          effectiveEndTime: item.departureTime,
          countsBudgetOnDay: true,
          dayBudget: item.budget,
          dayBudgetOrigin: item.budget && item.budget.amount !== null ? 'exact' : null,
        });
      } else if (occ.role === 'depart') {
        result.push({
          item,
          stayRole: null,
          stayMeta: null,
          transportRole: 'depart',
          transportMeta: occ,
          effectiveStartTime: item.arrivalTime || '',
          effectiveEndTime: '',
          countsBudgetOnDay: true,
          dayBudget: item.budget,
          dayBudgetOrigin: item.budget && item.budget.amount !== null ? 'exact' : null,
        });
      } else if (occ.role === 'arrive') {
        result.push({
          item,
          stayRole: null,
          stayMeta: null,
          transportRole: 'arrive',
          transportMeta: occ,
          effectiveStartTime: item.departureTime || '',
          effectiveEndTime: '',
          countsBudgetOnDay: false,
          dayBudget: null,
          dayBudgetOrigin: null,
        });
      } else {
        result.push({
          item,
          stayRole: null,
          stayMeta: null,
          transportRole: 'transit',
          transportMeta: occ,
          effectiveStartTime: '',
          effectiveEndTime: '',
          countsBudgetOnDay: false,
          dayBudget: null,
          dayBudgetOrigin: null,
        });
      }
    } else if (item.dayId === dayId) {
      result.push({
        item,
        stayRole: null,
        stayMeta: null,
        transportRole: null,
        transportMeta: null,
        effectiveStartTime: item.arrivalTime,
        effectiveEndTime: item.departureTime,
        countsBudgetOnDay: true,
        dayBudget: item.budget,
        dayBudgetOrigin: item.budget && item.budget.amount !== null ? 'exact' : null,
      });
    }
  }
  return result;
}

/**
 * Returns a day-scoped projection of a GuideItem so sorting, interval, and overlap helpers
 * treat multi-day stay occurrences (check-in / staying / check-out) and cross-day transport
 * legs (depart / transit / arrive) using that day's clock.
 */
export function projectEntryItemForDay(entry: DayScheduleEntry): GuideItem {
  if (entry.stayRole) {
    return {
      ...entry.item,
      arrivalTime: entry.effectiveStartTime,
      departureTime: entry.effectiveEndTime,
      suggestedDurationMin: null,
    };
  }
  if (entry.transportRole) {
    return {
      ...entry.item,
      arrivalTime: entry.effectiveStartTime,
      departureTime: '',
      suggestedDurationMin: null,
    };
  }
  return entry.item;
}

export interface DayStayFlow {
  /** Compact '从酒店出发' anchor(s) placed at the very top of the day's timeline */
  departAnchors: DayScheduleEntry[];
  /** Untimed checkout card(s) anchored at the top of the timeline instead of generic 待定时间 */
  topCheckouts: DayScheduleEntry[];
  /** Mid-journey cross-day transport legs passing through this entire day */
  transitTransports: DayScheduleEntry[];
  /** Chronologically ordered timed stops */
  timedStops: DayScheduleEntry[];
  /** Non-stay untimed stops */
  untimedStops: DayScheduleEntry[];
  /** Untimed check-in card(s) anchored cleanly at the end of the timeline */
  tailCheckins: DayScheduleEntry[];
  /** Compact '返回酒店' anchor(s) placed at the very bottom of the day's timeline */
  returnAnchors: DayScheduleEntry[];
  /** Continuing stays on a day with zero daytime stops (rendered as one calm card, not empty start+end) */
  loneStaying: DayScheduleEntry[];
}

/**
 * Integrates accommodation naturally into the start and end of each day's itinerary:
 * - Continuing stay day with daytime stops -> '从酒店出发' at top + '返回酒店' at bottom
 * - Continuing stay day with zero daytime stops -> single calm overnight card
 * - Check-in day with evening stops after check-in -> adds '返回酒店' at bottom
 * - Check-out day with early morning stops before check-out -> adds '从酒店出发' at top
 * - Untimed checkout anchors at day start; untimed check-in anchors at day end (never buried in 待定时间)
 * - Middle-day transit transport legs appear in transitTransports instead of 待补充信息
 */
export function resolveDayStayAnchors(
  timedEntries: ReadonlyArray<DayScheduleEntry>,
  untimedEntries: ReadonlyArray<DayScheduleEntry>,
  stayingEntries: ReadonlyArray<DayScheduleEntry>,
): DayStayFlow {
  const topCheckouts = untimedEntries.filter((e) => e.stayRole === 'checkout');
  const tailCheckins = untimedEntries.filter(
    (e) => e.stayRole === 'checkin' || e.stayRole === 'single',
  );
  const transitTransports = untimedEntries.filter((e) => e.transportRole === 'transit');
  const untimedStops = untimedEntries.filter(
    (e) => e.item.category !== 'stay' && e.transportRole !== 'transit',
  );

  const hasDaytimeStops =
    timedEntries.length > 0 || untimedStops.length > 0 || transitTransports.length > 0;
  const departAnchors: DayScheduleEntry[] = [];
  const returnAnchors: DayScheduleEntry[] = [];
  const loneStaying: DayScheduleEntry[] = [];

  if (hasDaytimeStops) {
    for (const s of stayingEntries) {
      departAnchors.push(s);
      returnAnchors.push(s);
    }
    // Morning departure anchor if a timed checkout sits AFTER earlier morning daytime stops
    // (skip when only preceded by an arriving cross-day transport from yesterday)
    timedEntries.forEach((entry, idx) => {
      if (
        entry.stayRole === 'checkout' &&
        idx > 0 &&
        timedEntries.slice(0, idx).some((prev) => prev.transportRole !== 'arrive') &&
        !departAnchors.some((d) => d.item.id === entry.item.id)
      ) {
        departAnchors.push(entry);
      }
    });
    // Evening return anchor if a timed check-in sits BEFORE later evening daytime stops
    timedEntries.forEach((entry, idx) => {
      if (
        (entry.stayRole === 'checkin' || entry.stayRole === 'single') &&
        idx < timedEntries.length - 1 &&
        timedEntries.slice(idx + 1).some((next) => next.transportRole !== 'depart') &&
        !returnAnchors.some((r) => r.item.id === entry.item.id)
      ) {
        returnAnchors.push(entry);
      }
    });
  } else {
    for (const s of stayingEntries) {
      loneStaying.push(s);
    }
  }

  return {
    departAnchors,
    topCheckouts,
    transitTransports,
    timedStops: [...timedEntries],
    untimedStops,
    tailCheckins,
    returnAnchors,
    loneStaying,
  };
}

export function isFlightLikeTransport(
  item: Pick<GuideItem, 'category' | 'name' | 'mainLocation' | 'destinationLocation'>,
  isCrossTimezone = false,
): boolean {
  if (item.category !== 'transport') return false;
  if (isCrossTimezone) return true;
  const hay = [
    item.name,
    item.mainLocation?.mode === 'coords' ? item.mainLocation.name : '',
    item.destinationLocation?.mode === 'coords' ? item.destinationLocation.name : '',
  ].join(' ');
  return /航班|飞机|直飞|机场|航站楼|Airport|\bT[123]\b|(?:^|[^A-Za-z])(?:MU|CA|CZ|FM|HO|JL|NH|ANA|CX|SQ|KE|OZ|BR|CI)\d{2,4}/i.test(
    hay,
  );
}

export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;
export const WEEKDAY_CHAR: Record<number, string> = {
  0: '日',
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
};

export function normalizeClosedDays(days?: number[] | null): number[] {
  if (!days || days.length === 0) return [];
  const valid = new Set(days.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6));
  return WEEKDAY_ORDER.filter((d) => valid.has(d));
}

export function formatClosedDaysShort(
  closedDays?: number[] | null,
  category?: GuideCategory,
): string {
  const norm = normalizeClosedDays(closedDays);
  if (norm.length === 0) return '';
  const suffix = category === 'attraction' ? '闭馆' : '休';
  if (norm.length === 7) return category === 'attraction' ? '暂停开放' : '暂不营业';
  if (norm.length === 2 && norm.includes(6) && norm.includes(0)) {
    return `周末${suffix}`;
  }
  if (norm.length === 1) {
    return `周${WEEKDAY_CHAR[norm[0]]}${suffix}`;
  }
  return `周${norm.map((d) => WEEKDAY_CHAR[d]).join('、')}${suffix}`;
}

export function getDayOfWeekForDayIndex(startDate: string, dayIndex: number): number | null {
  if (!startDate || dayIndex < 0) return null;
  const base = parseDate(startDate);
  if (Number.isNaN(base.getTime())) return null;
  base.setDate(base.getDate() + dayIndex);
  return base.getDay();
}

export function checkClosedOnScheduledDay(
  item: Pick<GuideItem, 'closedDays'> & { category?: GuideCategory },
  startDate: string,
  dayIndex: number,
  options?: { detail?: boolean; dayLabel?: string },
): string | null {
  if (!isPoiCategory(item.category)) return null;
  const norm = normalizeClosedDays(item.closedDays);
  if (norm.length === 0) return null;
  const dow = getDayOfWeekForDayIndex(startDate, dayIndex);
  if (dow === null || !norm.includes(dow)) return null;
  const wd = `周${WEEKDAY_CHAR[dow]}`;
  const isAttraction = item.category === 'attraction';
  if (options?.detail) {
    const dayPrefix = options.dayLabel ? `${options.dayLabel}（${wd}）` : '当日';
    return isAttraction ? `${dayPrefix}闭馆` : `${dayPrefix}店休`;
  }
  return isAttraction ? '当日闭馆' : '当日店休';
}

export interface DayScheduleIssue {
  itemId: string;
  itemName: string;
  kind: 'closed' | 'biz' | 'overlap' | 'unlocated';
  label: string;
  severity: 'critical' | 'warn';
}

export function collectDayEntryIssues(
  dayEntries: ReadonlyArray<DayScheduleEntry>,
  startDate: string,
  dayIndex: number,
): DayScheduleIssue[] {
  const issues: DayScheduleIssue[] = [];
  const activeTimedCandidates = dayEntries.filter(
    (e) =>
      e.stayRole !== 'staying' &&
      e.transportRole !== 'transit' &&
      timeToMin(e.effectiveStartTime) !== null,
  );
  const { overlapPairs } = analyzeDayScheduleTimings(activeTimedCandidates, startDate);

  for (const entry of dayEntries) {
    const item = entry.item;
    const closedLabel = checkClosedOnScheduledDay(item, startDate, dayIndex);
    if (closedLabel) {
      issues.push({
        itemId: item.id,
        itemName: item.name,
        kind: 'closed',
        label: closedLabel,
        severity: 'critical',
      });
    }

    let bizLabel: string | null = null;
    if (item.category === 'stay') {
      const role = entry.stayRole ?? 'checkin';
      if (role !== 'staying') {
        const adv = checkStayTimeAdvisory(item, entry.effectiveStartTime, role);
        if (adv) {
          bizLabel = adv.label;
        }
      }
    } else if (entry.transportRole !== 'transit') {
      bizLabel = checkOutsideBusinessHours(item);
    }
    if (bizLabel) {
      issues.push({
        itemId: item.id,
        itemName: item.name,
        kind: 'biz',
        label: bizLabel,
        severity: 'warn',
      });
    }

    if (item.mainLocation?.mode !== 'coords') {
      issues.push({
        itemId: item.id,
        itemName: item.name,
        kind: 'unlocated',
        label: '待选地点',
        severity: 'warn',
      });
    }
  }

  for (const { first, second } of overlapPairs) {
    issues.push({
      itemId: second.id,
      itemName: `${first.name} · ${second.name}`,
      kind: 'overlap',
      label: '行程冲突',
      severity: 'warn',
    });
  }

  // Critical blockers (closed days) surface first
  return issues.sort((a, b) => {
    if (a.severity !== b.severity) return a.severity === 'critical' ? -1 : 1;
    return 0;
  });
}

export function collectDayIssues(
  orderedDayItems: ReadonlyArray<GuideItem>,
  startDate: string,
  dayIndex: number,
  stayRoleById?: ReadonlyMap<string, StayDayRole>,
): DayScheduleIssue[] {
  const syntheticEntries: DayScheduleEntry[] = orderedDayItems.map((item) => {
    const stayRole = item.category === 'stay' ? (stayRoleById?.get(item.id) ?? 'checkin') : null;
    return {
      item,
      stayRole,
      stayMeta: null,
      transportRole: null,
      transportMeta: null,
      effectiveStartTime: stayRole === 'staying' ? '' : item.arrivalTime,
      effectiveEndTime: stayRole ? '' : item.departureTime,
      countsBudgetOnDay: true,
      dayBudget: item.budget,
      dayBudgetOrigin: item.budget && item.budget.amount !== null ? 'exact' : null,
    };
  });
  return collectDayEntryIssues(syntheticEntries, startDate, dayIndex);
}

export interface SuggestedOpenDay {
  dayId: string;
  dayIndex: number;
  label: string;
  weekdayChar: string;
}

export function findNearestOpenDay(
  days: ReadonlyArray<{ id: string }>,
  startDate: string,
  currentDayId: string | null,
  closedDays?: number[] | null,
): SuggestedOpenDay | null {
  if (!startDate || days.length === 0) return null;
  const norm = normalizeClosedDays(closedDays);
  const closedSet = new Set(norm);
  const curIdx = currentDayId ? days.findIndex((d) => d.id === currentDayId) : -1;
  let best: { idx: number; score: number; dow: number } | null = null;

  for (let i = 0; i < days.length; i++) {
    if (days[i].id === currentDayId) continue;
    const dow = getDayOfWeekForDayIndex(startDate, i);
    if (dow === null || closedSet.has(dow)) continue;
    const rawDist = curIdx >= 0 ? Math.abs(i - curIdx) : i;
    // Slight preference for forwarding into an upcoming day over going backward on equal distance
    const score = rawDist + (curIdx >= 0 && i < curIdx ? 0.25 : 0);
    if (!best || score < best.score) {
      best = { idx: i, score, dow };
    }
  }

  if (!best) return null;
  return {
    dayId: days[best.idx].id,
    dayIndex: best.idx,
    label: `Day ${best.idx + 1}`,
    weekdayChar: WEEKDAY_CHAR[best.dow],
  };
}

function checkSingleSlotViolation(
  arr: number | null,
  dep: number | null,
  slot: TimeSlot,
  labels: {
    detail: boolean;
    isAttraction: boolean;
    outsideLabel: string;
    earlyLabel: string;
    lateLabel: string;
    closeWord: string;
  },
): string | null {
  const os = timeToMin(slot.start);
  const oe = timeToMin(slot.end);
  if (os === null && oe === null) return null;

  // Overnight business hours (e.g. 18:00 – 02:00): closed only during [oe, os)
  if (os !== null && oe !== null && oe <= os) {
    if (os === oe) return null; // 24h open
    if (arr !== null && arr >= oe && arr < os) {
      return labels.detail
        ? `${labels.outsideLabel}（${slot.start}–次日 ${slot.end}）`
        : labels.outsideLabel;
    }
    if (dep !== null && dep > oe && dep <= os) {
      return labels.detail ? `晚于次日${labels.closeWord}（${slot.end}）` : labels.lateLabel;
    }
    if (arr !== null && dep !== null) {
      const dur = dep <= arr ? dep + 1440 - arr : dep - arr;
      const openSpan = oe + 1440 - os;
      if (dur > openSpan) {
        return labels.detail
          ? `超出${labels.isAttraction ? '开放' : '营业'}时段（${slot.start}–次日 ${slot.end}）`
          : labels.outsideLabel;
      }
    }
    return null;
  }

  // Standard daytime business hours (os < oe)
  if (oe !== null && arr !== null && arr >= oe) {
    return labels.detail
      ? os !== null
        ? `${labels.outsideLabel}（${slot.start}–${slot.end}）`
        : `已过${labels.closeWord}时间（${slot.end}）`
      : labels.outsideLabel;
  }
  if (os !== null && arr !== null && arr < os) {
    const endsBeforeOpen = dep !== null && dep >= arr && dep <= os;
    if (endsBeforeOpen && oe !== null) {
      return labels.detail
        ? `${labels.outsideLabel}（${slot.start}–${slot.end}）`
        : labels.outsideLabel;
    }
    return labels.detail ? `${labels.earlyLabel}（${slot.start}）` : labels.earlyLabel;
  }
  if (oe !== null && dep !== null) {
    const effectiveDep = arr !== null && dep < arr ? dep + 1440 : dep;
    if (effectiveDep > oe) {
      return labels.detail ? `${labels.lateLabel}（${slot.end}）` : labels.lateLabel;
    }
  }
  return null;
}

export function checkOutsideBusinessHours(
  item: Pick<GuideItem, 'arrivalTime' | 'departureTime' | 'openStart' | 'openEnd' | 'openSlots'> & {
    category?: GuideCategory;
  },
  options?: { detail?: boolean },
): string | null {
  if (!isPoiCategory(item.category)) return null;
  const slots = getNormalizedOpenSlots(item).filter(
    (s) => timeToMin(s.start) !== null || timeToMin(s.end) !== null,
  );
  if (slots.length === 0) return null;
  if (isOpenHours24h({ openSlots: slots })) return null;

  const arr = timeToMin(item.arrivalTime);
  const dep = timeToMin(item.departureTime);
  if (arr === null && dep === null) return null;

  const detail = Boolean(options?.detail);
  const isAttraction = item.category === 'attraction';
  const labels = {
    detail,
    isAttraction,
    outsideLabel: isAttraction ? '非开放时段' : '非营业时段',
    earlyLabel: isAttraction ? '早于开放' : '早于开门',
    lateLabel: isAttraction ? '晚于闭园' : '晚于打烊',
    closeWord: isAttraction ? '闭园' : '打烊',
  };

  if (slots.length === 1) {
    return checkSingleSlotViolation(arr, dep, slots[0], labels);
  }

  // Multi-segment: valid if the visit fits completely inside ANY single open segment
  for (const slot of slots) {
    if (checkSingleSlotViolation(arr, dep, slot, labels) === null) {
      return null;
    }
  }

  const fullSummary = formatOpenHoursSummary({ openSlots: slots }, item.category);

  // If arrival falls inside a specific segment, the visit overruns that segment's closing time
  if (arr !== null) {
    for (const slot of slots) {
      const os = timeToMin(slot.start);
      const oe = timeToMin(slot.end);
      const isOvernight = os !== null && oe !== null && oe < os;
      const arrInside = isOvernight
        ? !(arr >= oe! && arr < os!)
        : (os === null || arr >= os) && (oe === null || arr < oe);
      if (arrInside && oe !== null) {
        return detail
          ? `${labels.lateLabel}（该时段 ${slot.start || '--:--'}–${slot.end}${isOvernight ? ' +1' : ''}）`
          : labels.lateLabel;
      }
    }

    // Check if arrival is earlier than the earliest daytime opening
    const startTimes = slots
      .map((s) => ({ slot: s, min: timeToMin(s.start) }))
      .filter((x): x is { slot: TimeSlot; min: number } => x.min !== null)
      .sort((a, b) => a.min - b.min);
    if (startTimes.length > 0 && arr < startTimes[0].min) {
      const first = startTimes[0];
      const endsBeforeOpen = dep !== null && dep >= arr && dep <= first.min;
      if (!endsBeforeOpen) {
        return detail ? `${labels.earlyLabel}（首段 ${first.slot.start}）` : labels.earlyLabel;
      }
    }
  }

  return detail ? `${labels.outsideLabel}（${fullSummary}）` : labels.outsideLabel;
}

/**
 * Real-world shopping cue: leaving a store within 30 minutes of closing risks missing tax-free counters.
 * Returns remaining minutes [1..30] when the timed stop is valid (not outside business hours)
 * and `openEndMin - departureMin` (or `openEndMin - arrivalMin` when departure is unset) is in [1, 30].
 */
export function computeClosingTightnessMinutes(item: GuideItem): number | null {
  if (!isPoiCategory(item.category)) return null;
  const arrMin = timeToMin(item.arrivalTime);
  if (arrMin === null) return null;
  if (checkOutsideBusinessHours(item) !== null) return null;

  const slots = getNormalizedOpenSlots(item);
  if (slots.length === 0 || isOpenHours24h({ openSlots: slots })) return null;

  const depMin = timeToMin(item.departureTime);
  if (depMin !== null && depMin === arrMin) return null;
  const refMin = depMin !== null ? depMin : arrMin;

  let bestDiff: number | null = null;
  for (const slot of slots) {
    const openStartMin = timeToMin(slot.start);
    const openEndMin = timeToMin(slot.end);
    if (openEndMin === null) continue;
    if (openStartMin !== null && openEndMin === openStartMin) continue;

    // Only consider slots that actually cover this visit
    const violation = checkSingleSlotViolation(arrMin, depMin, slot, {
      detail: false,
      isAttraction: item.category === 'attraction',
      outsideLabel: '',
      earlyLabel: '',
      lateLabel: '',
      closeWord: '',
    });
    if (violation !== null) continue;

    let diff = openEndMin - refMin;
    if (openStartMin !== null && openEndMin < openStartMin) {
      if (refMin >= openStartMin) {
        diff = openEndMin + 1440 - refMin;
      }
    } else if (depMin !== null && depMin < arrMin) {
      continue;
    }
    if (diff >= 1 && diff <= 30 && (bestDiff === null || diff < bestDiff)) {
      bestDiff = diff;
    }
  }
  return bestDiff;
}

export interface StopTimeSpan {
  startMin: number | null;
  /** True end minute in destination/end local clock (can be >= 1440 when overnight +1 or cross-day +N) */
  endLocalMin: number | null;
  /** Chronological start/end in UTC-normalized minutes for accurate cross-TZ overlap comparison */
  startUtcMin: number | null;
  endUtcMin: number | null;
  endDayOffset: number;
  endClock: string;
  isInferredEnd: boolean;
  startOffsetMin: number | null;
  endOffsetMin: number | null;
  /** Zero-duration boundary handoff anchor (stay check-in / check-out) */
  isPointAnchor?: boolean;
  /** Cross-day transport arriving on this day (physically in transit from 00:00 until arrival clock) */
  isCarryInArrival?: boolean;
  /** Human-facing start clock for day-window summaries (e.g. arrival clock on arrive day, never '00:00') */
  displayStartClock?: string;
}

function formatGmtCompact(offsetMin: number): string {
  if (offsetMin === 0) return 'GMT+0';
  const sign = offsetMin > 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return m === 0 ? `GMT${sign}${h}` : `GMT${sign}${h}:${String(m).padStart(2, '0')}`;
}

function formatSpanEndClockLabel(span: StopTimeSpan): string {
  if (!span.endClock) {
    return span.endDayOffset > 0 ? `+${span.endDayOffset}天` : '';
  }
  const suffix = span.endDayOffset > 0 ? ` +${span.endDayOffset}` : '';
  return `${span.isInferredEnd ? '约 ' : ''}${span.endClock}${suffix}`;
}

/**
 * Computes accurate transport duration in minutes accounting for origin/dest timezones
 * AND multi-day spans (`dayId → checkoutDayId`). Falls back to `item.suggestedDurationMin`
 * when either clock endpoint is blank.
 */
export function resolveTransportDurationMin(
  item: Pick<
    GuideItem,
    | 'category'
    | 'dayId'
    | 'checkoutDayId'
    | 'arrivalTime'
    | 'departureTime'
    | 'suggestedDurationMin'
    | 'mainLocation'
    | 'destinationLocation'
  >,
  days: ReadonlyArray<Pick<Day, 'id'>>,
  refDateStr?: string,
): number | null {
  if (item.category !== 'transport') return item.suggestedDurationMin ?? null;
  const startMin = timeToMin(item.arrivalTime);
  const endMin = timeToMin(item.departureTime);
  if (startMin !== null && endMin !== null) {
    const span = getTransportSpanInfo(item, days);
    const tz = getTransportTimezoneSummary(
      item.mainLocation,
      item.destinationLocation,
      refDateStr,
    );
    const elapsed = computeCrossTzElapsed({
      startMin,
      endMin,
      originOffsetMin: tz.isCrossTimezone ? tz.originOffsetMin : null,
      destOffsetMin: tz.isCrossTimezone ? tz.destOffsetMin : null,
      allowOvernight: true,
      explicitDayDiff: span?.dayDiff ?? null,
    });
    if (elapsed.durationMin !== null && elapsed.durationMin > 0) {
      return elapsed.durationMin;
    }
  }
  return item.suggestedDurationMin ?? null;
}

/**
 * Finds the dominant timezone offset (in minutes) among a day's located entries,
 * so stops without coordinates stay anchored to the day's local timezone instead of drifting to GMT+0.
 */
export function resolveDayFallbackOffsetMin(
  entries: ReadonlyArray<DayScheduleEntry>,
  refDateStr?: string,
): number | null {
  const counts = new Map<number, number>();
  for (const entry of entries) {
    const loc =
      entry.transportRole === 'arrive' && entry.item.destinationLocation?.mode === 'coords'
        ? entry.item.destinationLocation
        : entry.item.mainLocation;
    const tz = resolveLocationTimezone(loc);
    if (!tz) continue;
    const off = getTimezoneOffsetMinutes(tz, refDateStr);
    counts.set(off, (counts.get(off) ?? 0) + 1);
  }
  let bestOff: number | null = null;
  let bestCount = 0;
  for (const [off, cnt] of counts.entries()) {
    if (cnt > bestCount) {
      bestCount = cnt;
      bestOff = off;
    }
  }
  return bestOff;
}

export function resolveStopTimeSpan(
  item: GuideItem,
  refDateStr?: string,
  fallbackOffsetMin?: number | null,
): StopTimeSpan {
  const startMin = timeToMin(item.arrivalTime);
  const explicitDepMin = timeToMin(item.departureTime);
  const startTz = resolveLocationTimezone(item.mainLocation);
  const endLoc =
    item.category === 'transport' && item.destinationLocation?.mode === 'coords'
      ? item.destinationLocation
      : item.mainLocation;
  const endTz = resolveLocationTimezone(endLoc);
  const startOffsetMin = startTz ? getTimezoneOffsetMinutes(startTz, refDateStr) : null;
  const endOffsetMin = endTz ? getTimezoneOffsetMinutes(endTz, refDateStr) : null;
  const tzDiff =
    startOffsetMin !== null && endOffsetMin !== null ? endOffsetMin - startOffsetMin : 0;

  let endLocalMin: number | null = null;
  let endDayOffset = 0;
  let endClock = '';
  let isInferredEnd = false;
  let isPointAnchor = false;

  if (explicitDepMin !== null) {
    const elapsed = computeCrossTzElapsed({
      startMin,
      endMin: explicitDepMin,
      originOffsetMin: startOffsetMin,
      destOffsetMin: endOffsetMin,
      allowOvernight: true,
    });
    endDayOffset = elapsed.dayOffset > 0 ? elapsed.dayOffset : 0;
    endLocalMin = explicitDepMin + endDayOffset * 1440;
    endClock = item.departureTime;
  } else if (startMin !== null && item.suggestedDurationMin && item.suggestedDurationMin > 0) {
    const rawDestMin = startMin + item.suggestedDurationMin + tzDiff;
    endDayOffset = rawDestMin >= 1440 ? Math.floor(rawDestMin / 1440) : 0;
    endLocalMin = rawDestMin;
    endClock = minToTime(((rawDestMin % 1440) + 1440) % 1440);
    isInferredEnd = true;
  } else if (startMin !== null && item.category === 'stay') {
    endDayOffset = 0;
    endLocalMin = startMin;
    endClock = item.arrivalTime;
    isInferredEnd = false;
    isPointAnchor = true;
  }

  const effStartOff = startOffsetMin ?? fallbackOffsetMin ?? 0;
  const effEndOff = endOffsetMin ?? startOffsetMin ?? fallbackOffsetMin ?? 0;

  const startUtcMin = startMin !== null ? startMin - effStartOff : null;
  const endUtcMin = endLocalMin !== null ? endLocalMin - effEndOff : null;

  return {
    startMin,
    endLocalMin,
    startUtcMin,
    endUtcMin,
    endDayOffset,
    endClock,
    isInferredEnd,
    startOffsetMin,
    endOffsetMin,
    isPointAnchor,
    isCarryInArrival: false,
    displayStartClock: item.arrivalTime,
  };
}

/**
 * Day-scoped time span resolver aware of stay check-in/out roles and cross-day transport legs:
 * - `depart`: runs from departure clock (origin tz) past midnight to arrival clock on `Day + dayDiff` (dest tz)
 * - `arrive`: physically in transit from `00:00` (dest tz) until arrival clock (dest tz); `displayStartClock` keeps arrival clock
 * - `stay`: zero-duration boundary anchor at check-in or check-out clock
 */
export function resolveEntryTimeSpan(
  entry: DayScheduleEntry,
  refDateStr?: string,
  fallbackOffsetMin?: number | null,
): StopTimeSpan {
  const item = entry.item;

  if (entry.stayRole) {
    if (entry.stayRole === 'staying') {
      return {
        startMin: null,
        endLocalMin: null,
        startUtcMin: null,
        endUtcMin: null,
        endDayOffset: 0,
        endClock: '',
        isInferredEnd: false,
        startOffsetMin: null,
        endOffsetMin: null,
        isPointAnchor: true,
        isCarryInArrival: false,
        displayStartClock: '',
      };
    }
    const startMin = timeToMin(entry.effectiveStartTime);
    const tz = resolveLocationTimezone(item.mainLocation);
    const offsetMin = tz ? getTimezoneOffsetMinutes(tz, refDateStr) : null;
    const effOff = offsetMin ?? fallbackOffsetMin ?? 0;
    const utc = startMin !== null ? startMin - effOff : null;
    return {
      startMin,
      endLocalMin: startMin,
      startUtcMin: utc,
      endUtcMin: utc,
      endDayOffset: 0,
      endClock: entry.effectiveStartTime,
      isInferredEnd: false,
      startOffsetMin: offsetMin,
      endOffsetMin: offsetMin,
      isPointAnchor: true,
      isCarryInArrival: false,
      displayStartClock: entry.effectiveStartTime,
    };
  }

  if (entry.transportRole === 'transit') {
    return {
      startMin: null,
      endLocalMin: null,
      startUtcMin: null,
      endUtcMin: null,
      endDayOffset: 0,
      endClock: '',
      isInferredEnd: false,
      startOffsetMin: null,
      endOffsetMin: null,
      isPointAnchor: false,
      isCarryInArrival: false,
      displayStartClock: '',
    };
  }

  if (entry.transportRole === 'depart') {
    const dayDiff = Math.max(1, entry.transportMeta?.dayDiff ?? 1);
    const startMin = timeToMin(item.arrivalTime);
    const explicitDepMin = timeToMin(item.departureTime);
    const startTz = resolveLocationTimezone(item.mainLocation);
    const endLoc =
      item.destinationLocation?.mode === 'coords' ? item.destinationLocation : item.mainLocation;
    const endTz = resolveLocationTimezone(endLoc);
    const startOffsetMin = startTz ? getTimezoneOffsetMinutes(startTz, refDateStr) : null;
    const endOffsetMin = endTz ? getTimezoneOffsetMinutes(endTz, refDateStr) : null;
    const effStartOff = startOffsetMin ?? fallbackOffsetMin ?? 0;
    const effEndOff = endOffsetMin ?? startOffsetMin ?? fallbackOffsetMin ?? 0;

    let endLocalMin: number | null = null;
    let endDayOffset = dayDiff;
    let endClock = '';
    let isInferredEnd = false;

    if (explicitDepMin !== null) {
      const elapsed = computeCrossTzElapsed({
        startMin,
        endMin: explicitDepMin,
        originOffsetMin: startOffsetMin,
        destOffsetMin: endOffsetMin,
        allowOvernight: true,
        explicitDayDiff: dayDiff,
      });
      endDayOffset = Math.max(dayDiff, elapsed.dayOffset);
      endLocalMin = explicitDepMin + endDayOffset * 1440;
      endClock = item.departureTime;
    } else if (startMin !== null && item.suggestedDurationMin && item.suggestedDurationMin > 0) {
      const tzDiff =
        startOffsetMin !== null && endOffsetMin !== null ? endOffsetMin - startOffsetMin : 0;
      const rawDestMin = startMin + item.suggestedDurationMin + tzDiff;
      endDayOffset = Math.max(dayDiff, Math.floor(rawDestMin / 1440));
      endLocalMin = Math.max(rawDestMin, dayDiff * 1440);
      endClock = minToTime(((rawDestMin % 1440) + 1440) % 1440);
      isInferredEnd = true;
    } else if (startMin !== null) {
      endDayOffset = dayDiff;
      endLocalMin = dayDiff * 1440;
      endClock = '';
      isInferredEnd = true;
    }

    return {
      startMin,
      endLocalMin,
      startUtcMin: startMin !== null ? startMin - effStartOff : null,
      endUtcMin: endLocalMin !== null ? endLocalMin - effEndOff : null,
      endDayOffset,
      endClock,
      isInferredEnd,
      startOffsetMin,
      endOffsetMin,
      isPointAnchor: false,
      isCarryInArrival: false,
      displayStartClock: item.arrivalTime,
    };
  }

  if (entry.transportRole === 'arrive') {
    const arrClock = entry.effectiveStartTime || item.departureTime;
    const arrMin = timeToMin(arrClock);
    const destLoc =
      item.destinationLocation?.mode === 'coords' ? item.destinationLocation : item.mainLocation;
    const destTz = resolveLocationTimezone(destLoc);
    const destOffsetMin = destTz ? getTimezoneOffsetMinutes(destTz, refDateStr) : null;
    const effDestOff = destOffsetMin ?? fallbackOffsetMin ?? 0;

    return {
      startMin: arrMin !== null ? 0 : null,
      endLocalMin: arrMin,
      startUtcMin: arrMin !== null ? 0 - effDestOff : null,
      endUtcMin: arrMin !== null ? arrMin - effDestOff : null,
      endDayOffset: 0,
      endClock: arrClock,
      isInferredEnd: false,
      startOffsetMin: destOffsetMin,
      endOffsetMin: destOffsetMin,
      isPointAnchor: false,
      isCarryInArrival: true,
      displayStartClock: arrClock,
    };
  }

  return resolveStopTimeSpan(item, refDateStr, fallbackOffsetMin);
}

/**
 * Canonically orders timed entries on a day by real chronological UTC timestamp
 * (using the day's dominant timezone for unlocated items) so Day Header issues and
 * the Left Timeline always share the exact same sequence.
 */
export function sortTimedDayEntries(
  entries: ReadonlyArray<DayScheduleEntry>,
  refDateStr?: string,
): DayScheduleEntry[] {
  const fallbackOffset = resolveDayFallbackOffsetMin(entries, refDateStr);
  const decorated = entries
    .filter((e) => timeToMin(e.effectiveStartTime) !== null)
    .map((entry, originalIdx) => ({
      entry,
      span: resolveEntryTimeSpan(entry, refDateStr, fallbackOffset),
      originalIdx,
    }));

  decorated.sort((a, b) => {
    const au = a.span.startUtcMin ?? Number.MAX_SAFE_INTEGER;
    const bu = b.span.startUtcMin ?? Number.MAX_SAFE_INTEGER;
    if (au !== bu) return au - bu;
    const al = a.span.startMin ?? Number.MAX_SAFE_INTEGER;
    const bl = b.span.startMin ?? Number.MAX_SAFE_INTEGER;
    if (al !== bl) return al - bl;
    // Arriving carry-in transport opens the day before same-minute events
    if (Boolean(a.span.isCarryInArrival) !== Boolean(b.span.isCarryInArrival)) {
      return a.span.isCarryInArrival ? -1 : 1;
    }
    // Zero-duration stay boundary anchors (e.g. 11:00 checkout) sit right before 11:00-13:00 activities
    if (Boolean(a.span.isPointAnchor) !== Boolean(b.span.isPointAnchor)) {
      return a.span.isPointAnchor ? -1 : 1;
    }
    return a.originalIdx - b.originalIdx;
  });

  return decorated.map((d) => d.entry);
}

export interface StopIntervalFacts {
  timeStatus: 'gap' | 'seamless' | 'overlap' | 'incomplete';
  gapMinutes: number | null;
  timeSummary: string;
  clockSpan: string;
  overlapStartClock?: string;
  overlapEndClock?: string;
  distanceMeters: number | null;
  distanceSummary: string;
}

interface EntryOverlapDetail {
  overlapMinutes: number | null;
  summaryText: string;
  startClock: string;
  endClock: string;
}

function resolveEntryEndpoints(entry: DayScheduleEntry): {
  startLoc: PickedCoords | null;
  endLoc: PickedCoords | null;
} {
  const item = entry.item;
  const mainCoords = item.mainLocation?.mode === 'coords' ? item.mainLocation : null;
  const destCoords =
    item.category === 'transport' && item.destinationLocation?.mode === 'coords'
      ? item.destinationLocation
      : null;

  if (entry.transportRole === 'arrive') {
    const hub = destCoords ?? mainCoords;
    return { startLoc: hub, endLoc: hub };
  }
  if (entry.transportRole === 'depart') {
    return { startLoc: mainCoords, endLoc: mainCoords };
  }
  if (item.category === 'transport') {
    return { startLoc: mainCoords, endLoc: destCoords ?? mainCoords };
  }
  return { startLoc: mainCoords, endLoc: mainCoords };
}

function detectOrderedSpanOverlap(
  entryA: DayScheduleEntry,
  spanA: StopTimeSpan,
  entryB: DayScheduleEntry,
  spanB: StopTimeSpan,
): EntryOverlapDetail | null {
  const aStart = spanA.startUtcMin;
  const aEnd = spanA.endUtcMin;
  const bStart = spanB.startUtcMin;
  const bEnd = spanB.endUtcMin;
  if (aStart === null || bStart === null) return null;

  const aHasDur = aEnd !== null && aEnd > aStart;
  const bHasDur = bEnd !== null && bEnd > bStart;

  if (!aHasDur && !bHasDur) return null;

  const bStartClockRaw = spanB.displayStartClock || entryB.effectiveStartTime || '';
  const aEndLabelRaw = formatSpanEndClockLabel(spanA);
  const bEndLabelRaw = formatSpanEndClockLabel(spanB);

  const annotateCrossTz = (
    clock: string,
    offsetMin: number | null,
    otherOffsetMin: number | null,
  ) => {
    if (!clock) return '';
    if (offsetMin !== null && otherOffsetMin !== null && offsetMin !== otherOffsetMin) {
      return `${clock} ${formatGmtCompact(offsetMin)}`;
    }
    return clock;
  };

  if (aHasDur && bHasDur) {
    if (bStart >= aEnd) return null;
    const overlapEndUtc = Math.min(aEnd, bEnd);
    const overlapMinutes = Math.max(1, overlapEndUtc - bStart);
    const bContained = bEnd <= aEnd;

    const endOffsetUsed = bContained ? spanB.endOffsetMin : spanA.endOffsetMin;
    const startClock = annotateCrossTz(bStartClockRaw, spanB.startOffsetMin, endOffsetUsed);
    const endClock = bContained
      ? annotateCrossTz(bEndLabelRaw, spanB.endOffsetMin, spanB.startOffsetMin)
      : annotateCrossTz(aEndLabelRaw, spanA.endOffsetMin, spanB.startOffsetMin);

    return {
      overlapMinutes,
      summaryText: `重叠 ${formatDuration(overlapMinutes)}`,
      startClock,
      endClock,
    };
  }

  if (aHasDur && !bHasDur) {
    // Stay check-in / check-out boundary anchors conflict only when strictly inside A's duration
    if (spanB.isPointAnchor) {
      if (!(aStart < bStart && bStart < aEnd)) return null;
    } else if (bStart >= aEnd) {
      return null;
    }

    if (spanA.endDayOffset > 0 && entryA.transportRole === 'depart') {
      const arriveDayNum = (entryA.transportMeta?.arriveDayIdx ?? 0) + 1;
      const arriveClock = spanA.endClock ? ` ${spanA.endClock}` : '';
      return {
        overlapMinutes: Math.max(1, aEnd - bStart),
        summaryText: `在途至 D${arriveDayNum}${arriveClock}`,
        startClock: bStartClockRaw,
        endClock: aEndLabelRaw,
      };
    }

    const overlapMinutes = Math.max(1, aEnd - bStart);
    const startClock = annotateCrossTz(bStartClockRaw, spanB.startOffsetMin, spanA.endOffsetMin);
    const endClock = annotateCrossTz(aEndLabelRaw, spanA.endOffsetMin, spanB.startOffsetMin);
    return {
      overlapMinutes,
      summaryText: `重叠 ${formatDuration(overlapMinutes)}`,
      startClock,
      endClock,
    };
  }

  // !aHasDur && bHasDur
  if (spanA.isPointAnchor) {
    // A stay handoff anchor at or before B's start is seamless, not an overlap
    return null;
  }
  if (aStart === bStart) {
    const clock = annotateCrossTz(bStartClockRaw, spanB.startOffsetMin, spanA.startOffsetMin);
    return {
      overlapMinutes: null,
      summaryText: '同时段冲突',
      startClock: clock,
      endClock: '',
    };
  }
  return null;
}

export function computeEntryInterval(
  prev: DayScheduleEntry,
  prevSpan: StopTimeSpan,
  next: DayScheduleEntry,
  nextSpan: StopTimeSpan,
): StopIntervalFacts {
  const prevDepLabel = formatSpanEndClockLabel(prevSpan);
  const nextStartClock = nextSpan.displayStartClock || next.effectiveStartTime || '';

  let timeStatus: StopIntervalFacts['timeStatus'] = 'incomplete';
  let gapMinutes: number | null = null;
  let timeSummary = prev.item.category === 'transport' ? '待定抵达时间' : '待定离开时间';
  let clockSpan = '';
  let overlapStartClock: string | undefined;
  let overlapEndClock: string | undefined;

  const overlap = detectOrderedSpanOverlap(prev, prevSpan, next, nextSpan);
  if (overlap) {
    timeStatus = 'overlap';
    gapMinutes = overlap.overlapMinutes !== null ? -overlap.overlapMinutes : -1;
    timeSummary = `行程冲突 · ${overlap.summaryText}`;
    overlapStartClock = overlap.startClock || undefined;
    overlapEndClock = overlap.endClock || undefined;
    clockSpan =
      overlapStartClock && overlapEndClock
        ? `${overlapStartClock} – ${overlapEndClock}`
        : overlapStartClock || '';
  } else if (prevSpan.endUtcMin !== null && nextSpan.startUtcMin !== null) {
    gapMinutes = nextSpan.startUtcMin - prevSpan.endUtcMin;
    if (gapMinutes > 0) {
      timeStatus = 'gap';
      timeSummary = `间隔 ${formatDuration(gapMinutes)}`;
      clockSpan = prevDepLabel && nextStartClock ? `${prevDepLabel} → ${nextStartClock}` : '';
    } else if (gapMinutes === 0) {
      timeStatus = 'seamless';
      timeSummary = '连续';
      clockSpan = prevDepLabel;
    } else {
      timeStatus = 'overlap';
      timeSummary = `行程冲突 · 重叠 ${formatDuration(Math.abs(gapMinutes))}`;
      overlapStartClock = nextStartClock || undefined;
      overlapEndClock = prevDepLabel || undefined;
      clockSpan =
        overlapStartClock && overlapEndClock ? `${overlapStartClock} – ${overlapEndClock}` : '';
    }
  }

  let distanceMeters: number | null = null;
  let distanceSummary = '';
  const { endLoc: prevEndLoc } = resolveEntryEndpoints(prev);
  const { startLoc: nextStartLoc } = resolveEntryEndpoints(next);
  if (prevEndLoc && nextStartLoc) {
    distanceMeters = haversineMeters(
      prevEndLoc.lat,
      prevEndLoc.lng,
      nextStartLoc.lat,
      nextStartLoc.lng,
    );
    distanceSummary = formatStraightDistance(distanceMeters);
  }

  return {
    timeStatus,
    gapMinutes,
    timeSummary,
    clockSpan,
    overlapStartClock,
    overlapEndClock,
    distanceMeters,
    distanceSummary,
  };
}

export interface DayTimelineAnalysis {
  orderedTimed: DayScheduleEntry[];
  spans: StopTimeSpan[];
  intervals: Array<StopIntervalFacts | null>;
  nestedOverlapByIdx: Map<number, { note: string; startClock: string; endClock: string }>;
  conflictBottomIds: Set<string>;
  conflictTopIds: Set<string>;
  overlapPairs: Array<{ first: GuideItem; second: GuideItem }>;
}

/**
 * Single source of truth shared by Day Header issue summaries (`collectDayEntryIssues`)
 * and Left Timeline connectors/card halos (`ScheduleTimeline`), guaranteeing every reported
 * conflict is visibly surfaced on the timeline.
 */
export function analyzeDayScheduleTimings(
  timedEntries: ReadonlyArray<DayScheduleEntry>,
  refDateStr?: string,
): DayTimelineAnalysis {
  const orderedTimed = sortTimedDayEntries(timedEntries, refDateStr);
  const fallbackOffset = resolveDayFallbackOffsetMin(orderedTimed, refDateStr);
  const spans = orderedTimed.map((entry) =>
    resolveEntryTimeSpan(entry, refDateStr, fallbackOffset),
  );

  const overlapPairs: Array<{ first: GuideItem; second: GuideItem }> = [];
  for (let i = 0; i < orderedTimed.length; i++) {
    for (let j = i + 1; j < orderedTimed.length; j++) {
      if (detectOrderedSpanOverlap(orderedTimed[i], spans[i], orderedTimed[j], spans[j])) {
        overlapPairs.push({ first: orderedTimed[i].item, second: orderedTimed[j].item });
      }
    }
  }

  const intervals = orderedTimed.map((entry, idx) =>
    idx < orderedTimed.length - 1
      ? computeEntryInterval(entry, spans[idx], orderedTimed[idx + 1], spans[idx + 1])
      : null,
  );

  const conflictBottomIds = new Set<string>();
  const conflictTopIds = new Set<string>();
  const nestedOverlapByIdx = new Map<
    number,
    { note: string; startClock: string; endClock: string }
  >();

  let runningMaxIdx = -1;
  let runningMaxEndUtc: number | null = null;

  for (let i = 0; i < orderedTimed.length - 1; i++) {
    const curSpan = spans[i];
    const curHasDur =
      curSpan.startUtcMin !== null &&
      curSpan.endUtcMin !== null &&
      curSpan.endUtcMin > curSpan.startUtcMin;
    if (curHasDur && (runningMaxEndUtc === null || curSpan.endUtcMin! > runningMaxEndUtc)) {
      runningMaxEndUtc = curSpan.endUtcMin!;
      runningMaxIdx = i;
    }

    const interval = intervals[i];
    const nextEntry = orderedTimed[i + 1];
    const nextSpan = spans[i + 1];

    if (interval?.timeStatus === 'overlap') {
      conflictBottomIds.add(orderedTimed[i].item.id);
      conflictTopIds.add(nextEntry.item.id);
    } else if (runningMaxIdx >= 0 && runningMaxIdx < i) {
      const runningEntry = orderedTimed[runningMaxIdx];
      const runningSpan = spans[runningMaxIdx];
      const nested = detectOrderedSpanOverlap(runningEntry, runningSpan, nextEntry, nextSpan);
      if (nested) {
        nestedOverlapByIdx.set(i, {
          note: `与「${runningEntry.item.name}」${nested.summaryText}`,
          startClock: nested.startClock,
          endClock: nested.endClock,
        });
        conflictBottomIds.add(runningEntry.item.id);
        conflictBottomIds.add(orderedTimed[i].item.id);
        conflictTopIds.add(nextEntry.item.id);
      }
    }
  }

  return {
    orderedTimed,
    spans,
    intervals,
    nestedOverlapByIdx,
    conflictBottomIds,
    conflictTopIds,
    overlapPairs,
  };
}

export function computeStopInterval(
  prev: GuideItem,
  next: GuideItem,
  refDateStr?: string,
): StopIntervalFacts {
  const mkEntry = (item: GuideItem): DayScheduleEntry => ({
    item,
    stayRole: item.category === 'stay' ? 'checkin' : null,
    stayMeta: null,
    transportRole: null,
    transportMeta: null,
    effectiveStartTime: item.arrivalTime,
    effectiveEndTime: item.category === 'stay' ? '' : item.departureTime,
    countsBudgetOnDay: true,
    dayBudget: item.budget,
    dayBudgetOrigin: item.budget && item.budget.amount !== null ? 'exact' : null,
  });
  const ePrev = mkEntry(prev);
  const eNext = mkEntry(next);
  const fallbackOffset = resolveDayFallbackOffsetMin([ePrev, eNext], refDateStr);
  return computeEntryInterval(
    ePrev,
    resolveEntryTimeSpan(ePrev, refDateStr, fallbackOffset),
    eNext,
    resolveEntryTimeSpan(eNext, refDateStr, fallbackOffset),
  );
}

/* ============================================================
   Coordinate Conversion: WGS-84 <-> GCJ-02 <-> BD-09
   Accurate deep-links for 高德 / 百度 / 谷歌 on Desktop & Mobile
   ============================================================ */
const PI = Math.PI;
const A_AXIS = 6378245.0;
const EE = 0.00669342162296594323;

export function escapeHtml(str: string | undefined | null): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function isInMainlandChinaOrMacauHK(lat: number, lng: number): boolean {
  // Coarse outer bounding box of China
  if (lng < 73.5 || lng > 135.09 || lat < 18.15 || lat > 53.56) return false;
  // Exclude Japan (Kyushu, Honshu, Shikoku, Hokkaido, Okinawa/Ryukyu)
  if (lng >= 129.4 && lat >= 30.0 && lat <= 46.0) return false;
  if (lng >= 122.9 && lat >= 24.0 && lat <= 30.2) return false;
  // Exclude Korean Peninsula & Jeju
  if (lng >= 124.5 && lng <= 131.2 && lat >= 33.0 && lat <= 40.2) return false;
  // Exclude Taiwan (uses WGS-84, no GCJ-02 offset)
  if (lng >= 119.9 && lng <= 122.2 && lat >= 21.8 && lat <= 25.4) return false;
  // Exclude East China Sea / Pacific east of Zhejiang-Jiangsu-Shandong coastline
  if (lat < 37.0 && lng > 123.2) return false;
  return true;
}

function transformLat(x: number, y: number): number {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(y * PI) + 40.0 * Math.sin((y / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((160.0 * Math.sin((y / 12.0) * PI) + 320 * Math.sin((y * PI) / 30.0)) * 2.0) / 3.0;
  return ret;
}

function transformLng(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
  ret += ((20.0 * Math.sin(6.0 * x * PI) + 20.0 * Math.sin(2.0 * x * PI)) * 2.0) / 3.0;
  ret += ((20.0 * Math.sin(x * PI) + 40.0 * Math.sin((x / 3.0) * PI)) * 2.0) / 3.0;
  ret += ((150.0 * Math.sin((x / 12.0) * PI) + 300.0 * Math.sin((x / 30.0) * PI)) * 2.0) / 3.0;
  return ret;
}

/**
 * Exact Mainland China GCJ-02 polygon check synced with backend
 * `backend/internal/infrastructure/place/coord_transform.go` (`IsInMainlandChina`).
 * Excludes Taiwan, Hong Kong, Macau, Japan, Korea, East China Sea, and neighboring SEA/South Asia.
 */
export function isInMainlandChinaGcj02(lat: number, lng: number): boolean {
  if (lng < 73.5 || lng > 135.1 || lat < 18.1 || lat > 53.6) return false;
  // Exclude Taiwan
  if (lat >= 21.8 && lat <= 25.4 && lng >= 119.3 && lng <= 122.2) return false;
  // Exclude Hong Kong & Macau
  if (lat >= 22.1 && lat <= 22.56 && lng >= 113.5 && lng <= 114.5) return false;
  // Exclude Japan west of 135.1°E & Okinawa/Ryukyu
  if (lng >= 129.4 && lat >= 30.0 && lat <= 38.0) return false;
  if (lng >= 122.9 && lat >= 24.0 && lat <= 30.2) return false;
  // Exclude Korean Peninsula & Jeju
  if (lng >= 124.5 && lng <= 131.2 && lat >= 33.0 && lat <= 40.2) return false;
  // Exclude East China Sea / Pacific east of Zhejiang-Jiangsu-Shandong coastline
  if (lat < 37.0 && lng > 123.2) return false;
  // Exclude northern Southeast Asia
  if (lat < 21.12 && lng < 108.5) return false;
  // Exclude Myanmar / Bangladesh / Eastern India west of Yunnan & south of Tibet
  if (lat < 27.0 && lng < 97.4) return false;
  return true;
}

function gcj02Delta(lat: number, lng: number): { dLat: number; dLng: number } {
  let dLat = transformLat(lng - 105.0, lat - 35.0);
  let dLng = transformLng(lng - 105.0, lat - 35.0);
  const radLat = (lat / 180.0) * PI;
  let magic = Math.sin(radLat);
  magic = 1 - EE * magic * magic;
  const sqrtMagic = Math.sqrt(magic);
  dLat = (dLat * 180.0) / (((A_AXIS * (1 - EE)) / (magic * sqrtMagic)) * PI);
  dLng = (dLng * 180.0) / ((A_AXIS / sqrtMagic) * Math.cos(radLat) * PI);
  return { dLat, dLng };
}

export function wgs84ToGcj02(lat: number, lng: number): { lat: number; lng: number } {
  if (!isInMainlandChinaOrMacauHK(lat, lng)) return { lat, lng };
  const { dLat, dLng } = gcj02Delta(lat, lng);
  return { lat: lat + dLat, lng: lng + dLng };
}

/**
 * WGS-84 -> GCJ-02 conversion aligned with backend `WGS84ToGCJ02` for Amap JS API display.
 */
export function wgs84ToGcj02Mainland(lat: number, lng: number): { lat: number; lng: number } {
  if (!isInMainlandChinaGcj02(lat, lng)) return { lat, lng };
  const { dLat, dLng } = gcj02Delta(lat, lng);
  return { lat: lat + dLat, lng: lng + dLng };
}

/**
 * Exact iterative GCJ-02 -> WGS-84 inverse aligned with backend `GCJ02ToWGS84` (<1e-7 deg error).
 */
export function gcj02ToWgs84Mainland(gcjLat: number, gcjLng: number): { lat: number; lng: number } {
  if (!isInMainlandChinaGcj02(gcjLat, gcjLng)) return { lat: gcjLat, lng: gcjLng };
  let wgsLat = gcjLat;
  let wgsLng = gcjLng;
  for (let i = 0; i < 4; i += 1) {
    const est = wgs84ToGcj02Mainland(wgsLat, wgsLng);
    wgsLat += gcjLat - est.lat;
    wgsLng += gcjLng - est.lng;
  }
  return { lat: wgsLat, lng: wgsLng };
}

export function gcj02ToBd09(lat: number, lng: number): { lat: number; lng: number } {
  const z = Math.sqrt(lng * lng + lat * lat) + 0.00002 * Math.sin((lat * PI * 3000.0) / 180.0);
  const theta = Math.atan2(lat, lng) + 0.000003 * Math.cos((lng * PI * 3000.0) / 180.0);
  return { lat: z * Math.sin(theta) + 0.006, lng: z * Math.cos(theta) + 0.0065 };
}

export function buildExternalMapUrls(loc: {
  name?: string;
  address?: string;
  lat: number;
  lng: number;
  provider?: 'google' | 'amap';
  placeId?: string;
}): { amap: string; baidu: string; apple: string; google: string } {
  const lat = Number(loc.lat);
  const lng = Number(loc.lng);
  const name = encodeURIComponent(loc.name || '地点');
  const addr = encodeURIComponent(loc.address || loc.name || '');
  // Backend normalizes all persisted coordinates (including Amap) to WGS-84;
  // convert WGS-84 -> GCJ-02 for Amap & Apple China navigation.
  const gcj = wgs84ToGcj02(lat, lng);
  const baiduCoordType = 'wgs84';
  const googleUrl =
    loc.provider === 'google' && loc.placeId
      ? `https://www.google.com/maps/search/?api=1&query=${name}&query_place_id=${encodeURIComponent(loc.placeId)}`
      : loc.name
        ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(loc.address ? `${loc.name} ${loc.address}` : loc.name)}`
        : `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lng.toFixed(6)}`;
  return {
    amap: `https://uri.amap.com/marker?position=${gcj.lng.toFixed(6)},${gcj.lat.toFixed(6)}&name=${name}&coordinate=gaode&callnative=1`,
    baidu: `https://api.map.baidu.com/marker?location=${lat.toFixed(6)},${lng.toFixed(6)}&title=${name}&content=${addr}&output=html&coord_type=${baiduCoordType}&src=webapp.spotway`,
    apple: `https://maps.apple.com/?ll=${gcj.lat.toFixed(6)},${gcj.lng.toFixed(6)}&q=${name}`,
    google: googleUrl,
  };
}

export function buildExternalRouteUrl(
  from: { name?: string; lat: number; lng: number; provider?: 'google' | 'amap' },
  to: { name?: string; lat: number; lng: number; provider?: 'google' | 'amap' },
): string {
  const bothChina =
    isInMainlandChinaOrMacauHK(from.lat, from.lng) &&
    isInMainlandChinaOrMacauHK(to.lat, to.lng);
  if (bothChina) {
    const fGcj = wgs84ToGcj02(from.lat, from.lng);
    const tGcj = wgs84ToGcj02(to.lat, to.lng);
    const fName = encodeURIComponent(from.name || '起点');
    const tName = encodeURIComponent(to.name || '终点');
    return `https://uri.amap.com/navigation?from=${fGcj.lng.toFixed(6)},${fGcj.lat.toFixed(6)},${fName}&to=${tGcj.lng.toFixed(6)},${tGcj.lat.toFixed(6)},${tName}&mode=transit&callnative=1`;
  }
  return `https://www.google.com/maps/dir/?api=1&origin=${from.lat.toFixed(6)},${from.lng.toFixed(6)}&destination=${to.lat.toFixed(6)},${to.lng.toFixed(6)}&travelmode=transit`;
}

export function parsePastedCoord(raw: string): { lat: number; lng: number } | null {
  const text = (raw || '').trim();
  const isValid = (lat: number, lng: number) =>
    Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

  // 1. Google Maps exact place pin coordinate (!3dLAT!4dLNG) takes priority over viewport @LAT,LNG
  const googlePin = text.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (googlePin) {
    const lat = Number(googlePin[1]);
    const lng = Number(googlePin[2]);
    return isValid(lat, lng) ? { lat, lng } : null;
  }

  // 2. Apple Maps / Google Maps query params (?ll=LAT,LNG or ?q=LAT,LNG)
  const queryCoord = text.match(/[?&](?:ll|q|query|center)=(-?\d+(?:\.\d+)?)(?:,|%2C)(-?\d+(?:\.\d+)?)/i);
  if (queryCoord) {
    const lat = Number(queryCoord[1]);
    const lng = Number(queryCoord[2]);
    return isValid(lat, lng) ? { lat, lng } : null;
  }

  // 3. Google Maps viewport (@LAT,LNG)
  const googleAt = text.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (googleAt) {
    const lat = Number(googleAt[1]);
    const lng = Number(googleAt[2]);
    return isValid(lat, lng) ? { lat, lng } : null;
  }

  // 4. Raw pasted lat, lng pair
  const pair = text.match(/^(-?\d+(?:\.\d+)?)\s*[,，\s]\s*(-?\d+(?:\.\d+)?)$/) ||
    text.match(/(-?\d+\.\d+)\s*[,，\s]\s*(-?\d+\.\d+)/);
  if (pair) {
    const n1 = Number(pair[1]);
    const n2 = Number(pair[2]);
    if (Math.abs(n1) > 90 && isValid(n2, n1)) return { lat: n2, lng: n1 };
    if (isValid(n1, n2)) return { lat: n1, lng: n2 };
  }
  return null;
}

export interface MapSearchOutcome {
  status: 'ok' | 'error';
  results: PickedCoords[];
  providerUsed?: 'amap' | 'google';
}

export async function searchMapPlacesWithStatus(
  query: string,
  biasLat = 35.008,
  biasLng = 135.762,
  provider: 'auto' | 'amap' | 'google' = 'auto',
): Promise<MapSearchOutcome> {
  const q = query.trim();
  if (!q) return { status: 'ok', results: [] };
  const controller = new AbortController();
  const timer = typeof window !== 'undefined' ? window.setTimeout(() => controller.abort(), 2600) : null;
  try {
    const res = await spotwayApi.searchPlaces({
      q,
      lat: biasLat,
      lng: biasLng,
      provider,
      signal: controller.signal,
    });
    const providerUsed = res.provider_used;
    const results: PickedCoords[] = (res.candidates ?? []).map((c) => ({
      name: c.name,
      address: c.address,
      lat: c.lat,
      lng: c.lng,
      provider: providerUsed,
      placeId: c.place_id || undefined,
      timezone: c.timezone || undefined,
    }));
    return { status: 'ok', results, providerUsed };
  } catch {
    return { status: 'error', results: [] };
  } finally {
    if (timer !== null && typeof window !== 'undefined') window.clearTimeout(timer);
  }
}

export async function searchMapPlaces(
  query: string,
  biasLat = 35.008,
  biasLng = 135.762,
  provider: 'auto' | 'amap' | 'google' = 'auto',
): Promise<PickedCoords[]> {
  const outcome = await searchMapPlacesWithStatus(query, biasLat, biasLng, provider);
  return outcome.results;
}

export async function reverseGeocode(
  lat: number,
  lng: number,
  provider: 'auto' | 'amap' | 'google' = 'auto',
): Promise<{ name?: string; address?: string; provider?: 'amap' | 'google'; placeId?: string; timezone?: string } | null> {
  const controller = new AbortController();
  const timer = typeof window !== 'undefined' ? window.setTimeout(() => controller.abort(), 2600) : null;
  try {
    const res = await spotwayApi.reverseGeocode({
      lat,
      lng,
      provider,
      signal: controller.signal,
    });
    return {
      name: res.name,
      address: res.address,
      provider: res.provider,
      placeId: res.place_id || undefined,
      timezone: res.timezone || undefined,
    };
  } catch {
    return null;
  } finally {
    if (timer !== null && typeof window !== 'undefined') window.clearTimeout(timer);
  }
}

/* ============================================================
   Decoupled Cover & Reference Media Helpers
   Cover image stays independent even if the body image block is deleted
   ============================================================ */
export function resolveItemCoverImageId(
  item: Pick<GuideItem, 'coverImageId' | 'imageIds'> | null | undefined,
): string | null {
  if (!item) return null;
  if (item.coverImageId !== undefined) {
    return item.coverImageId || null;
  }
  return item.imageIds?.[0] ?? null;
}

export function getItemDisplayMediaIds(
  item: Pick<GuideItem, 'coverImageId' | 'imageIds'> | null | undefined,
): string[] {
  if (!item) return [];
  const coverId = resolveItemCoverImageId(item);
  const bodyIds = item.imageIds || [];
  if (!coverId) return [...bodyIds];
  return [coverId, ...bodyIds.filter((id) => id !== coverId)];
}

export interface DisplayMediaEntry {
  id: string;
  blockId?: string;
  url: string;
  caption?: string;
  isCover: boolean;
}

/**
 * Returns every displayable image for a GuideItem in canonical order:
 * Cover image first (when present), followed by every body image block in document order.
 * Only deduplicates the cover against its first matching body block so distinct image blocks
 * that share a SHA-256 deduplicated media asset ID are all preserved.
 */
export function getItemDisplayMediaEntries(
  item: Pick<GuideItem, 'coverImageId' | 'imageIds' | 'contentBlocks'> | null | undefined,
  mediaMap: Record<string, string>,
): DisplayMediaEntry[] {
  if (!item) return [];
  const coverId = resolveItemCoverImageId(item);

  const bodyImageBlocks = (item.contentBlocks || []).filter(
    (blk): blk is Extract<DocBlock, { type: 'image' }> =>
      blk.type === 'image' && Boolean(blk.imageId && mediaMap[blk.imageId]),
  );

  if (bodyImageBlocks.length > 0) {
    const entries: DisplayMediaEntry[] = [];
    let coverMatchedBlockIdx = -1;

    if (coverId && mediaMap[coverId]) {
      coverMatchedBlockIdx = bodyImageBlocks.findIndex((blk) => blk.imageId === coverId);
      const matchedCaption =
        coverMatchedBlockIdx >= 0
          ? bodyImageBlocks[coverMatchedBlockIdx].caption?.trim() || undefined
          : undefined;
      entries.push({
        id: coverId,
        blockId:
          coverMatchedBlockIdx >= 0 ? bodyImageBlocks[coverMatchedBlockIdx].id : `cover_${coverId}`,
        url: mediaMap[coverId],
        caption: matchedCaption,
        isCover: true,
      });
    }

    bodyImageBlocks.forEach((blk, idx) => {
      if (idx === coverMatchedBlockIdx) return;
      entries.push({
        id: blk.imageId,
        blockId: blk.id,
        url: mediaMap[blk.imageId],
        caption: blk.caption?.trim() || undefined,
        isCover: false,
      });
    });

    return entries;
  }

  // Fallback for legacy items without contentBlocks
  const orderedIds = getItemDisplayMediaIds(item);
  const entries: DisplayMediaEntry[] = [];
  for (const id of orderedIds) {
    const url = mediaMap[id];
    if (!url) continue;
    entries.push({
      id,
      url,
      isCover: Boolean(coverId && id === coverId),
    });
  }
  return entries;
}

/* ============================================================
   Notion-Style Rich Document Block Sync Helpers
   Single source of truth between full-page doc editor & table/gallery
   ============================================================ */
export function hydrateDocBlocks(
  item: Pick<GuideItem, 'note' | 'imageIds' | 'contentBlocks'> | null | undefined,
): DocBlock[] {
  if (!item) {
    return [{ id: uid('blk'), type: 'paragraph', text: '' }];
  }

  const validImageSet = new Set(item.imageIds || []);

  if (Array.isArray(item.contentBlocks) && item.contentBlocks.length > 0) {
    const blocks: DocBlock[] = item.contentBlocks
      .filter((b) => b.type !== 'image' || validImageSet.has(b.imageId))
      .map((b) => {
        if (b.type === 'heading') {
          return { ...b, level: b.level ?? 2 };
        }
        if (b.type === 'table') {
          return {
            ...b,
            hasHeaderRow: b.hasHeaderRow ?? true,
            hasHeaderColumn: Boolean(b.hasHeaderColumn),
            rows: (b.rows || []).map((row) => row.map((cell) => ({ ...cell }))),
          };
        }
        return { ...b };
      });

    const seenImages = new Set(
      blocks.filter((b): b is Extract<DocBlock, { type: 'image' }> => b.type === 'image').map((b) => b.imageId),
    );
    for (const imgId of item.imageIds || []) {
      if (!seenImages.has(imgId)) {
        blocks.push({ id: uid('blk'), type: 'image', imageId: imgId, caption: '' });
        seenImages.add(imgId);
      }
    }

    if (!blocks.some((b) => b.type !== 'image' && b.type !== 'divider')) {
      blocks.unshift({ id: uid('blk'), type: 'paragraph', text: item.note || '' });
    }
    return blocks;
  }

  const blocks: DocBlock[] = [];
  const lines = (item.note || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length > 0) {
    for (const line of lines) {
      blocks.push({ id: uid('blk'), type: 'paragraph', text: line });
    }
  } else {
    blocks.push({ id: uid('blk'), type: 'paragraph', text: '' });
  }

  for (const imgId of item.imageIds || []) {
    blocks.push({ id: uid('blk'), type: 'image', imageId: imgId, caption: '' });
  }

  return blocks;
}

export function deriveItemContentFromBlocks(
  blocks: DocBlock[],
): { note: string; imageIds: string[]; contentBlocks: DocBlock[] } {
  const cleanedBlocks: DocBlock[] = [];
  for (const b of blocks) {
    if (b.type === 'image') {
      cleanedBlocks.push({ ...b, caption: b.caption?.trim() || '' });
    } else if (b.type === 'divider') {
      cleanedBlocks.push({ id: b.id, type: 'divider' });
    } else if (b.type === 'table') {
      cleanedBlocks.push({
        id: b.id,
        type: 'table',
        hasHeaderRow: b.hasHeaderRow ?? true,
        hasHeaderColumn: Boolean(b.hasHeaderColumn),
        rows: b.rows.map((row) =>
          row.map((cell) => ({
            id: cell.id,
            text: cell.text,
            ...(cell.html ? { html: cell.html } : {}),
          })),
        ),
      });
    } else {
      cleanedBlocks.push({ ...b, text: b.text });
    }
  }

  // Trim trailing empty paragraph blocks unless it's the only block
  while (
    cleanedBlocks.length > 1 &&
    cleanedBlocks[cleanedBlocks.length - 1].type === 'paragraph' &&
    !(cleanedBlocks[cleanedBlocks.length - 1] as { text: string }).text.trim()
  ) {
    cleanedBlocks.pop();
  }

  // Derive plain readable summary text for Table, Gallery & Schedule cards
  const textParts: string[] = [];
  for (const b of cleanedBlocks) {
    if (b.type === 'image' || b.type === 'divider') continue;
    if (b.type === 'table') {
      const firstBody = b.rows
        .slice(b.hasHeaderRow ? 1 : 0)
        .map((r) => r.map((c) => c.text.trim()).filter(Boolean).join(' '))
        .filter(Boolean)
        .slice(0, 2)
        .join('；');
      if (firstBody) textParts.push(firstBody);
      continue;
    }
    const t = b.text.trim();
    if (!t) continue;
    textParts.push(t);
  }
  const note = textParts.join(' · ');

  // Preserve body imageIds strictly in document order (independent from coverImageId)
  const imageIds: string[] = [];
  for (const b of cleanedBlocks) {
    if (b.type === 'image' && b.imageId && !imageIds.includes(b.imageId)) {
      imageIds.push(b.imageId);
    }
  }

  return {
    note,
    imageIds,
    contentBlocks: cleanedBlocks,
  };
}

export function createInitialStore(): StoreData {
  const now = new Date().toISOString();
  return {
    schemaVersion: 12,
    trip: {
      title: '京都秋日采买志',
      defaultCurrency: 'JPY',
      startDate: '2026-11-18',
      budgetCap: 200000,
      updatedAt: now,
    },
    days: [
      { id: 'day_1', title: '乌丸御池手帐与户外线' },
      { id: 'day_2', title: '四条河原町与锦市场' },
      { id: 'day_3', title: '返程伴手礼补货' },
    ],
    guideItems: [
      {
        id: 'gi_tf',
        category: 'shopping',
        name: "TRAVELER'S FACTORY 京都",
        dayId: 'day_1',
        mainLocation: {
          mode: 'coords',
          name: "新风馆 1F（TRAVELER'S FACTORY）",
          address: '京都市中京区乌丸通姐小路下场之町 586-2',
          lat: 35.00955,
          lng: 135.76019,
        },
        backupLocations: [
          {
            id: 'bk_1',
            name: '京都 Loft（四条河原町）',
            address: '京都市中京区河原町通三条下大黑町 58',
            lat: 35.00679,
            lng: 135.76895,
            openStart: '11:00',
            openEnd: '21:00',
            closedDays: [],
          },
          {
            id: 'bk_2',
            name: '伊东屋 京都高岛屋店',
            address: '京都市下京区四条通河原町西入真町 52',
            lat: 35.00368,
            lng: 135.76865,
            openStart: '10:00',
            openEnd: '20:00',
            closedDays: [],
          },
        ],
        openStart: '11:00',
        openEnd: '20:00',
        suggestedDurationMin: 90,
        arrivalTime: '11:00',
        departureTime: '12:30',
        budget: { amount: 22000, currency: 'JPY' },
        note: '买京都限定茶香封皮、黄铜夹与门店纪念印章。',
        imageIds: [
          'img_sample_tf',
          'img_sample_tf_brass',
          'img_sample_tf_stamp',
          'img_sample_tf_bag',
          'img_sample_tf_courtyard',
        ],
        coverImageId: 'img_sample_tf',
        contentBlocks: [
          {
            id: 'blk_tf_1',
            type: 'paragraph',
            text: '买京都限定茶香封皮、黄铜夹与门店纪念印章。',
            html: '买<strong>京都限定茶香封皮</strong>、黄铜夹与<span style="color:#C44225">门店纪念印章</span>。',
          },
          {
            id: 'blk_tf_tip',
            type: 'callout',
            icon: 'lightbulb',
            text: '新风馆 1F 入口右侧可免费盖京都限定章，建议上午 11:00 开门即进避开排队。',
            html: '新风馆 1F 入口右侧可免费盖<strong>京都限定章</strong>，建议上午 <strong>11:00</strong> 开门即进避开排队。',
          },
          { id: 'blk_tf_h2', type: 'heading', level: 2, text: '必买清单与比价' },
          { id: 'blk_tf_2', type: 'todo', text: '京都限定茶香封皮（Regular 尺寸）', checked: false },
          { id: 'blk_tf_3', type: 'todo', text: '黄铜钢笔 & 门店纪念章盖印', checked: false },
          {
            id: 'blk_tf_tbl',
            type: 'table',
            hasHeaderRow: true,
            rows: [
              [
                { id: 'c_1', text: '单品' },
                { id: 'c_2', text: '规格 / 颜色' },
                { id: 'c_3', text: '参考预算' },
              ],
              [
                { id: 'c_4', text: '京都限定茶香封皮', html: '<strong>京都限定茶香封皮</strong>' },
                { id: 'c_5', text: 'Regular · 抹茶褐' },
                { id: 'c_6', text: '¥5,720', html: '<span style="color:#C44225">¥5,720</span>' },
              ],
              [
                { id: 'c_7', text: '黄铜钢笔 & 替芯' },
                { id: 'c_8', text: 'F 尖 · 原色黄铜' },
                { id: 'c_9', text: '¥7,260' },
              ],
            ],
          },
          { id: 'blk_tf_h3', type: 'heading', level: 2, text: '退税与盖章动线' },
          {
            id: 'blk_tf_tax_1',
            type: 'paragraph',
            text: '满 ¥5,500 可在收银台直接办理免税（需出示护照原件），注意免税封袋的消耗品（如替换内芯、胶带）离境前不可拆封，但限定皮革封皮与黄铜文具属于一般物品，可以直接拆开在店门口印台盖章。',
          },
          {
            id: 'blk_tf_tax_2',
            type: 'bullet',
            text: '印台位于入口右侧木桌，常驻 6 枚京都店专属章（抹茶、舞伎、大文字等），自带小本或现场买空白内芯即可免费盖印。',
          },
          {
            id: 'blk_tf_tax_3',
            type: 'bullet',
            text: '热门限定款（尤其是京都茶香封皮和黄铜书签夹）下午容易断货，尽量安排在上午第一站或开门后半小时内入店。',
          },
          { id: 'blk_tf_h4', type: 'heading', level: 2, text: '新风馆内顺路补给' },
          {
            id: 'blk_tf_around_1',
            type: 'paragraph',
            text: '逛完文具店可以直接穿到中庭喝一杯 Stumptown Coffee Roasters（Ace Hotel Kyoto 1F），或者去二楼逛隈研吾设计的木构回廊，避开中午晒太阳的时段。地铁乌丸御池站南改札口地下通道直连新风馆 B1，下雨天完全不用打伞。',
          },
          { id: 'blk_tf_img', type: 'image', imageId: 'img_sample_tf', caption: '新风馆 1F 手帐陈列区' },
          { id: 'blk_tf_img_2', type: 'image', imageId: 'img_sample_tf_brass', caption: '原色黄铜钢笔与黄铜书签夹' },
          { id: 'blk_tf_img_3', type: 'image', imageId: 'img_sample_tf_stamp', caption: '京都限定纪念章印台' },
          { id: 'blk_tf_img_4', type: 'image', imageId: 'img_sample_tf_bag', caption: '茶香封皮与棉布束口袋套装' },
          { id: 'blk_tf_img_5', type: 'image', imageId: 'img_sample_tf_courtyard', caption: '新风馆庭院木格门头' },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'gi_patagonia',
        category: 'shopping',
        name: 'Patagonia 京都店',
        dayId: 'day_1',
        mainLocation: {
          mode: 'coords',
          name: 'Patagonia Kyoto',
          address: '京都市中京区四条通高仓东入立卖中之町',
          lat: 35.00412,
          lng: 135.76342,
        },
        backupLocations: [
          {
            id: 'bk_3',
            name: 'Patagonia 大阪心斋桥店',
            address: '大阪市中央区南船场 3-4-22',
            lat: 34.6754,
            lng: 135.5023,
            openStart: '11:00',
            openEnd: '20:00',
            closedDays: [],
          },
        ],
        openStart: '11:00',
        openEnd: '19:00',
        suggestedDurationMin: 90,
        arrivalTime: '14:00',
        departureTime: '15:30',
        budget: { amount: 26000, currency: 'JPY' },
        note: '试穿 Retro-X 抓绒外套与 Torrentshell 3L 尺码，可退税。',
        imageIds: [
          'img_sample_patagonia',
          'img_sample_patagonia_shell',
          'img_sample_patagonia_interior',
        ],
        coverImageId: 'img_sample_patagonia',
        contentBlocks: [
          { id: 'blk_pt_1', type: 'paragraph', text: '试穿 Retro-X 抓绒外套与 Torrentshell 3L 尺码，可退税。' },
          { id: 'blk_pt_2', type: 'bullet', text: '记得带护照办理现场免税' },
          { id: 'blk_pt_img', type: 'image', imageId: 'img_sample_patagonia', caption: '秋冬季抓绒配色参考' },
          { id: 'blk_pt_img_2', type: 'image', imageId: 'img_sample_patagonia_shell', caption: 'Torrentshell 3L 冲锋衣配色' },
          { id: 'blk_pt_img_3', type: 'image', imageId: 'img_sample_patagonia_interior', caption: '京都店木质陈列与庭院窗景' },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'gi_shinpuhkan',
        category: 'shopping',
        name: '新风馆精选器物店',
        dayId: 'day_1',
        mainLocation: {
          mode: 'coords',
          name: '新风馆中庭精选区',
          address: '京都市中京区场之町 586-2 新风馆 1F',
          lat: 35.00948,
          lng: 135.76035,
        },
        backupLocations: [
          {
            id: 'bk_4',
            name: '藤井大丸 器物生活馆',
            address: '京都市下京区寺町通四条下贞安前之町 605',
            lat: 35.00315,
            lng: 135.76705,
            openStart: '10:30',
            openEnd: '20:00',
            closedDays: [],
          },
        ],
        openStart: '11:00',
        openEnd: '20:00',
        closedDays: [2],
        suggestedDurationMin: 45,
        arrivalTime: '16:00',
        departureTime: '16:45',
        budget: { amount: 10000, currency: 'JPY' },
        note: '看手作陶瓷咖啡杯与京都限定香氛小礼。',
        imageIds: ['img_sample_shinpuhkan', 'img_sample_shinpuhkan_cup'],
        coverImageId: 'img_sample_shinpuhkan',
        contentBlocks: [
          { id: 'blk_sp_1', type: 'paragraph', text: '看手作陶瓷咖啡杯与京都限定香氛小礼。' },
          { id: 'blk_sp_img', type: 'image', imageId: 'img_sample_shinpuhkan', caption: '手作器物陈列' },
          { id: 'blk_sp_img_2', type: 'image', imageId: 'img_sample_shinpuhkan_cup', caption: '粗陶手冲杯与桧木室内香氛' },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'gi_montbell',
        category: 'shopping',
        name: 'Montbell',
        dayId: null,
        mainLocation: null,
        backupLocations: [],
        openStart: '',
        openEnd: '',
        suggestedDurationMin: 45,
        arrivalTime: '',
        departureTime: '',
        budget: { amount: 1200, currency: 'CNY' },
        note: '超轻防风软壳、折叠雨伞。',
        imageIds: ['img_sample_montbell'],
        contentBlocks: [
          { id: 'blk_mb_1', type: 'paragraph', text: '超轻防风软壳、折叠雨伞。' },
          { id: 'blk_mb_img', type: 'image', imageId: 'img_sample_montbell', caption: '软壳面料与颜色参考' },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'gi_ace_hotel',
        category: 'stay',
        name: 'Ace Hotel Kyoto',
        dayId: 'day_1',
        checkoutDayId: 'day_3',
        mainLocation: {
          mode: 'coords',
          name: '新风馆 2F–7F（Ace Hotel Kyoto）',
          address: '京都市中京区乌丸通姐小路下场之町 245-2',
          lat: 35.00962,
          lng: 135.75998,
        },
        backupLocations: [],
        openStart: '00:00',
        openEnd: '00:00',
        checkInTime: '15:00',
        checkOutTime: '11:00',
        rating: 4.7,
        suggestedDurationMin: null,
        arrivalTime: '17:00',
        departureTime: '10:30',
        budget: {
          amount: 64000,
          currency: 'JPY',
          stayMode: 'nightly',
          nightlyAmounts: [29000, 35000],
        },
        note: '隈研吾改造的红砖中庭酒店，楼下直通新风馆，连住 2 晚。',
        imageIds: [],
        contentBlocks: [
          { id: 'blk_ace_1', type: 'paragraph', text: '隈研吾改造的红砖中庭酒店，楼下直通新风馆，连住 2 晚。' },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'gi_inoichi',
        category: 'food',
        name: '麺屋 猪一',
        dayId: 'day_2',
        mainLocation: {
          mode: 'coords',
          name: '麺屋 猪一（寺町通本店）',
          address: '京都市下京区惠美须之町 542',
          lat: 35.00192,
          lng: 135.76695,
        },
        backupLocations: [
          {
            id: 'bk_inoichi_hanare',
            name: '麺屋 猪一 离れ（高仓通分店）',
            address: '京都市下京区泉正寺町 463',
            lat: 35.00295,
            lng: 135.76235,
            openStart: '11:00',
            openEnd: '14:30',
            openSlots: [
              { start: '11:00', end: '14:30' },
              { start: '17:30', end: '21:00' },
            ],
            closedDays: [3],
            rating: 4.6,
          },
        ],
        openStart: '11:00',
        openEnd: '14:30',
        openSlots: [
          { start: '11:00', end: '14:30' },
          { start: '17:30', end: '21:00' },
        ],
        closedDays: [1],
        rating: 4.8,
        perCapita: { amount: 1800, currency: 'JPY' },
        suggestedDurationMin: 60,
        arrivalTime: '12:00',
        departureTime: '13:00',
        budget: { amount: 14000, currency: 'JPY' },
        note: '米其林必比登白酱油拉面与烧卖，含晚间居酒屋餐费预算。',
        imageIds: [],
        contentBlocks: [
          { id: 'blk_ino_1', type: 'paragraph', text: '米其林必比登白酱油拉面与烧卖，含晚间居酒屋餐费预算。' },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'gi_eikando',
        category: 'attraction',
        name: '永观堂禅林寺',
        dayId: 'day_2',
        mainLocation: {
          mode: 'coords',
          name: '永观堂 禅林寺',
          address: '京都市左京区永观堂町 48',
          lat: 35.01451,
          lng: 135.79558,
        },
        backupLocations: [],
        openStart: '09:00',
        openEnd: '16:00',
        openSlots: [
          { start: '09:00', end: '16:00' },
          { start: '17:30', end: '20:30' },
        ],
        suggestedDurationMin: 90,
        perCapita: { amount: 1000, currency: 'JPY' },
        arrivalTime: '17:30',
        departureTime: '19:00',
        budget: { amount: 8600, currency: 'JPY' },
        note: '京都秋日赏枫名所，含日间拜观与夜间红叶点灯门票。',
        imageIds: [],
        contentBlocks: [
          { id: 'blk_eik_1', type: 'paragraph', text: '京都秋日赏枫名所，含日间拜观与夜间红叶点灯门票。' },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'gi_haruka',
        category: 'transport',
        name: '关西空港 Haruka 特急',
        dayId: 'day_3',
        mainLocation: {
          mode: 'coords',
          name: 'JR 京都站 30 号站台',
          address: '京都市下京区乌丸通盐小路下东盐小路町',
          lat: 34.98585,
          lng: 135.75877,
          timezone: resolveTimezoneFromCoords(34.98585, 135.75877),
        },
        destinationLocation: {
          mode: 'coords',
          name: '关西空港站（JR Haruka）',
          address: '大阪府泉南郡田尻町泉州空港中 1',
          lat: 34.43667,
          lng: 135.24444,
          timezone: resolveTimezoneFromCoords(34.43667, 135.24444),
        },
        backupLocations: [],
        openStart: '',
        openEnd: '',
        suggestedDurationMin: 75,
        arrivalTime: '14:15',
        departureTime: '15:30',
        budget: { amount: 7400, currency: 'JPY' },
        note: '京都站直达关西空港站特急车票及交通卡。',
        imageIds: [],
        contentBlocks: [
          { id: 'blk_har_1', type: 'paragraph', text: '京都站直达关西空港站特急车票及交通卡。' },
        ],
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'gi_flight_kix_pvg',
        category: 'transport',
        name: '大阪关西 → 上海浦东（MU730）',
        dayId: 'day_3',
        mainLocation: {
          mode: 'coords',
          name: '大阪关西国际机场 T1',
          address: '大阪府泉佐野市泉州空港北 1',
          lat: 34.43200,
          lng: 135.23039,
          timezone: 'Asia/Tokyo',
        },
        destinationLocation: {
          mode: 'coords',
          name: '上海浦东国际机场 T1',
          address: '上海市浦东新区迎宾大道 6000 号',
          lat: 31.14434,
          lng: 121.80827,
          timezone: 'Asia/Shanghai',
        },
        backupLocations: [],
        openStart: '',
        openEnd: '',
        suggestedDurationMin: 150,
        arrivalTime: '16:30',
        departureTime: '18:00',
        budget: { amount: 24000, currency: 'JPY' },
        note: '返程直飞上海浦东 T1，跨时区实飞 2 小时 30 分钟。',
        imageIds: [],
        contentBlocks: [
          { id: 'blk_flt_1', type: 'paragraph', text: '返程直飞上海浦东 T1，跨时区实飞 2 小时 30 分钟。' },
        ],
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
}
