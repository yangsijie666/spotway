/**
 * Offline Coordinate -> IANA Timezone Resolver & Cross-Timezone Time Math
 *
 * Production architecture note:
 * In the SpotWay Go backend, coordinate -> IANA resolution runs offline via `tzf`
 * (zero third-party API calls, sub-millisecond). This client module provides the
 * same offline contract for the standalone prototype bundle.
 */

export interface TimezoneHint {
  /** Short city/region name, e.g. '东京', '上海', '洛杉矶' */
  city?: string;
  /** GMT offset string matching OS/calendar format, e.g. 'GMT+9:00' or 'GMT' */
  gmt?: string;
  /** Combined plain label, e.g. '东京 GMT+9:00' or '当地时间' */
  label: string;
  /** Optional hover tooltip (used only when unlocated) */
  tooltip?: string;
}

interface GeoTzRegion {
  iana: string;
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

// Ordered from specific to broader regions so overlapping boxes resolve accurately.
const GEO_TZ_REGIONS: GeoTzRegion[] = [
  // Japan (incl. Okinawa / Hokkaido)
  { iana: 'Asia/Tokyo', minLat: 24.0, maxLat: 46.0, minLng: 122.9, maxLng: 146.5 },
  // South Korea
  { iana: 'Asia/Seoul', minLat: 33.0, maxLat: 38.7, minLng: 124.5, maxLng: 131.0 },
  // Taiwan
  { iana: 'Asia/Taipei', minLat: 21.8, maxLat: 25.4, minLng: 119.5, maxLng: 122.1 },
  // Hong Kong & Macau
  { iana: 'Asia/Hong_Kong', minLat: 22.1, maxLat: 22.6, minLng: 113.4, maxLng: 114.5 },
  // Mainland China (single national standard time Asia/Shanghai)
  { iana: 'Asia/Shanghai', minLat: 18.0, maxLat: 53.6, minLng: 73.5, maxLng: 135.1 },
  // Singapore & Peninsular Malaysia
  { iana: 'Asia/Singapore', minLat: 1.0, maxLat: 6.8, minLng: 99.6, maxLng: 104.6 },
  // Thailand / Vietnam / Cambodia / Laos
  { iana: 'Asia/Bangkok', minLat: 5.5, maxLat: 23.4, minLng: 97.3, maxLng: 109.5 },
  // UK & Ireland
  { iana: 'Europe/London', minLat: 49.8, maxLat: 60.9, minLng: -8.6, maxLng: 1.8 },
  // Western & Central Europe (France, Germany, Italy, Switzerland, Spain, Netherlands...)
  { iana: 'Europe/Paris', minLat: 36.0, maxLat: 55.5, minLng: -9.5, maxLng: 19.0 },
  // US Hawaii
  { iana: 'Pacific/Honolulu', minLat: 18.8, maxLat: 22.5, minLng: -160.5, maxLng: -154.5 },
  // US Pacific (CA, WA, OR, NV)
  { iana: 'America/Los_Angeles', minLat: 32.0, maxLat: 49.0, minLng: -125.0, maxLng: -114.1 },
  // US Mountain
  { iana: 'America/Denver', minLat: 31.0, maxLat: 49.0, minLng: -114.1, maxLng: -102.0 },
  // US Central
  { iana: 'America/Chicago', minLat: 25.5, maxLat: 49.0, minLng: -102.0, maxLng: -84.8 },
  // US Eastern
  { iana: 'America/New_York', minLat: 24.4, maxLat: 47.5, minLng: -84.8, maxLng: -66.9 },
  // Australia Eastern (Sydney / Melbourne / Brisbane)
  { iana: 'Australia/Sydney', minLat: -39.5, maxLat: -10.0, minLng: 141.0, maxLng: 154.0 },
  // New Zealand
  { iana: 'Pacific/Auckland', minLat: -47.5, maxLat: -34.0, minLng: 166.0, maxLng: 179.0 },
];

const TZ_CITY_NAMES: Record<string, string> = {
  'Asia/Tokyo': '东京',
  'Asia/Seoul': '首尔',
  'Asia/Shanghai': '上海',
  'Asia/Hong_Kong': '香港',
  'Asia/Taipei': '台北',
  'Asia/Singapore': '新加坡',
  'Asia/Bangkok': '曼谷',
  'Europe/London': '伦敦',
  'Europe/Paris': '巴黎',
  'America/Los_Angeles': '洛杉矶',
  'America/Denver': '丹佛',
  'America/Chicago': '芝加哥',
  'America/New_York': '纽约',
  'Pacific/Honolulu': '檀香山',
  'Australia/Sydney': '悉尼',
  'Pacific/Auckland': '奥克兰',
};

const FALLBACK_OFFSETS_MIN: Record<string, number> = {
  'Asia/Tokyo': 540,
  'Asia/Seoul': 540,
  'Asia/Shanghai': 480,
  'Asia/Hong_Kong': 480,
  'Asia/Taipei': 480,
  'Asia/Singapore': 480,
  'Asia/Bangkok': 420,
  'Europe/London': 0,
  'Europe/Paris': 60,
  'America/Los_Angeles': -480,
  'America/Denver': -420,
  'America/Chicago': -360,
  'America/New_York': -300,
  'Pacific/Honolulu': -600,
  'Australia/Sydney': 600,
  'Pacific/Auckland': 780,
};

export function resolveTimezoneFromCoords(lat: number, lng: number): string {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return 'UTC';
  for (const r of GEO_TZ_REGIONS) {
    if (lat >= r.minLat && lat <= r.maxLat && lng >= r.minLng && lng <= r.maxLng) {
      return r.iana;
    }
  }
  // Longitude band fallback: Etc/GMT signs are inverted per IANA spec
  const hours = Math.max(-12, Math.min(14, Math.round(lng / 15)));
  if (hours === 0) return 'Etc/GMT';
  return hours > 0 ? `Etc/GMT-${hours}` : `Etc/GMT+${Math.abs(hours)}`;
}

export function getDeviceTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz) return tz;
  } catch {
    // ignore
  }
  return 'Asia/Shanghai';
}

function parseReferenceDate(refDateStr?: string): Date {
  if (refDateStr && /^\d{4}-\d{2}-\d{2}$/.test(refDateStr)) {
    const [y, m, d] = refDateStr.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  }
  return new Date();
}

/**
 * Returns timezone UTC offset in minutes (e.g. Asia/Tokyo -> +540, America/Los_Angeles -> -480)
 * evaluated on the trip's reference date so DST transitions are reflected accurately.
 */
export function getTimezoneOffsetMinutes(ianaTz: string, refDateStr?: string): number {
  if (!ianaTz) return 0;
  const etcMatch = /^Etc\/GMT([+-])(\d+)$/.exec(ianaTz);
  if (etcMatch) {
    const sign = etcMatch[1] === '-' ? 1 : -1;
    return sign * Number(etcMatch[2]) * 60;
  }

  const refDate = parseReferenceDate(refDateStr);
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: ianaTz,
      timeZoneName: 'shortOffset',
    });
    const tzPart = fmt.formatToParts(refDate).find((p) => p.type === 'timeZoneName')?.value || '';
    if (tzPart === 'GMT' || tzPart === 'UTC') return 0;
    const m = /(?:GMT|UTC)([+-])(\d{1,2})(?::(\d{2}))?/.exec(tzPart);
    if (m) {
      const sign = m[1] === '+' ? 1 : -1;
      const hrs = Number(m[2]);
      const mins = m[3] ? Number(m[3]) : 0;
      return sign * (hrs * 60 + mins);
    }
  } catch {
    // Fallback below
  }

  if (ianaTz in FALLBACK_OFFSETS_MIN) {
    return FALLBACK_OFFSETS_MIN[ianaTz];
  }
  return -refDate.getTimezoneOffset();
}

/** Formats offset in Apple/Google style: 0 -> 'GMT', +540 -> 'GMT+9:00', -480 -> 'GMT-8:00' */
export function formatGmtOffset(offsetMin: number): string {
  if (offsetMin === 0) return 'GMT';
  const sign = offsetMin > 0 ? '+' : '-';
  const abs = Math.abs(offsetMin);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `GMT${sign}${h}:${String(m).padStart(2, '0')}`;
}

export function getTimezoneCityName(ianaTz: string): string {
  return TZ_CITY_NAMES[ianaTz] || '';
}

export function formatTimezoneDisplay(ianaTz: string, refDateStr?: string): string {
  const gmt = formatGmtOffset(getTimezoneOffsetMinutes(ianaTz, refDateStr));
  const city = getTimezoneCityName(ianaTz);
  return city ? `${city} ${gmt}` : gmt;
}

export function formatOffsetDiffShort(fromOffsetMin: number, toOffsetMin: number): string {
  const diffMin = toOffsetMin - fromOffsetMin;
  if (diffMin === 0) return '';
  const sign = diffMin > 0 ? '+' : '-';
  const absH = Math.abs(diffMin) / 60;
  const num = Number.isInteger(absH) ? String(absH) : absH.toFixed(1).replace(/\.0$/, '');
  return `${sign}${num}h`;
}

export function resolveLocationTimezone(
  loc: { lat: number; lng: number; timezone?: string } | null | undefined,
): string | null {
  if (!loc) return null;
  if (loc.timezone) return loc.timezone;
  if (Number.isFinite(loc.lat) && Number.isFinite(loc.lng)) {
    return resolveTimezoneFromCoords(loc.lat, loc.lng);
  }
  return null;
}

/**
 * Builds the restrained time picker footer cue:
 * - Unlocated item (no coordinates) -> `{ label: '当地时间', tooltip: '选定地点后自动匹配时区' }`
 * - Located item, same timezone as device (and not forced) -> `null` (0 visual noise)
 * - Located item, different timezone from device (or forced for cross-tz transport leg) ->
 *   `{ city: '东京', gmt: 'GMT+9:00', label: '东京 GMT+9:00' }`
 */
export function buildTimePickerTimezoneHint(
  locTz: string | null,
  refDateStr?: string,
  forceShow = false,
): TimezoneHint | null {
  if (!locTz) {
    return {
      label: '当地时间',
      tooltip: '选定地点后自动匹配时区',
    };
  }
  const locOffset = getTimezoneOffsetMinutes(locTz, refDateStr);
  const devOffset = getTimezoneOffsetMinutes(getDeviceTimezone(), refDateStr);
  if (locOffset === devOffset && !forceShow) {
    return null;
  }
  const gmt = formatGmtOffset(locOffset);
  const city = getTimezoneCityName(locTz) || undefined;
  return {
    city,
    gmt,
    label: city ? `${city} ${gmt}` : gmt,
  };
}

export interface TransportTimezoneSummary {
  originTz: string | null;
  destTz: string | null;
  originOffsetMin: number | null;
  destOffsetMin: number | null;
  originCity: string;
  destCity: string;
  originGmt: string;
  destGmt: string;
  originDisplay: string;
  destDisplay: string;
  isCrossTimezone: boolean;
  /** e.g. '+1h' or '-1h' (dest - origin) for compact table/card superscript */
  diffShort: string;
}

export function getTransportTimezoneSummary(
  originLoc: { lat: number; lng: number; timezone?: string } | null | undefined,
  destLoc: { lat: number; lng: number; timezone?: string } | null | undefined,
  refDateStr?: string,
): TransportTimezoneSummary {
  const originTz = resolveLocationTimezone(originLoc);
  const destTz = resolveLocationTimezone(destLoc);
  const originOffsetMin = originTz ? getTimezoneOffsetMinutes(originTz, refDateStr) : null;
  const destOffsetMin = destTz ? getTimezoneOffsetMinutes(destTz, refDateStr) : null;
  const isCrossTimezone =
    originOffsetMin !== null &&
    destOffsetMin !== null &&
    originOffsetMin !== destOffsetMin;
  const diffShort =
    isCrossTimezone && originOffsetMin !== null && destOffsetMin !== null
      ? formatOffsetDiffShort(originOffsetMin, destOffsetMin)
      : '';
  const originCity = originTz ? getTimezoneCityName(originTz) : '';
  const destCity = destTz ? getTimezoneCityName(destTz) : '';
  const originGmt = originOffsetMin !== null ? formatGmtOffset(originOffsetMin) : '';
  const destGmt = destOffsetMin !== null ? formatGmtOffset(destOffsetMin) : '';

  return {
    originTz,
    destTz,
    originOffsetMin,
    destOffsetMin,
    originCity,
    destCity,
    originGmt,
    destGmt,
    originDisplay: originCity && originGmt ? `${originCity} ${originGmt}` : originGmt,
    destDisplay: destCity && destGmt ? `${destCity} ${destGmt}` : destGmt,
    isCrossTimezone,
    diffShort,
  };
}

/**
 * Computes real elapsed duration in minutes between two local wall-clock times,
 * accounting for origin/destination UTC offsets, explicit multi-day spans (`explicitDayDiff`),
 * and optional next-day arrival (+1).
 * For transport legs:
 * - When `explicitDayDiff > 0` (e.g. Day 1 → Day 2 or Day 1 → Day 3), adds `explicitDayDiff * 1440` min directly.
 * - Otherwise, if `allowOvernight` is true and same-day elapsed <= 0, wraps +1440 min and returns dayOffset = 1.
 */
export function computeCrossTzElapsed(params: {
  startMin: number | null;
  endMin: number | null;
  originOffsetMin?: number | null;
  destOffsetMin?: number | null;
  allowOvernight?: boolean;
  explicitDayDiff?: number | null;
}): { durationMin: number | null; dayOffset: number; invalid: boolean } {
  const {
    startMin,
    endMin,
    originOffsetMin,
    destOffsetMin,
    allowOvernight = false,
    explicitDayDiff = null,
  } = params;
  if (startMin === null || endMin === null) {
    return {
      durationMin: null,
      dayOffset: explicitDayDiff && explicitDayDiff > 0 ? explicitDayDiff : 0,
      invalid: false,
    };
  }
  const tzDiff =
    originOffsetMin != null && destOffsetMin != null
      ? destOffsetMin - originOffsetMin
      : 0;
  const rawElapsed = endMin - startMin - tzDiff;

  if (explicitDayDiff != null && explicitDayDiff > 0) {
    const multiDayElapsed = rawElapsed + explicitDayDiff * 1440;
    if (multiDayElapsed > 0) {
      return { durationMin: multiDayElapsed, dayOffset: explicitDayDiff, invalid: false };
    }
    return { durationMin: null, dayOffset: explicitDayDiff, invalid: true };
  }

  if (rawElapsed > 0) {
    return { durationMin: rawElapsed, dayOffset: 0, invalid: false };
  }
  if (rawElapsed === 0) {
    return { durationMin: null, dayOffset: 0, invalid: true };
  }
  if (allowOvernight) {
    const overnightElapsed = rawElapsed + 1440;
    if (overnightElapsed > 0 && overnightElapsed < 1440) {
      return { durationMin: overnightElapsed, dayOffset: 1, invalid: false };
    }
  }
  return { durationMin: null, dayOffset: 0, invalid: true };
}
