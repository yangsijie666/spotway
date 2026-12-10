use crate::domain::budget::resolve_stay_night_budget;
use crate::models::trip::{EstimatedSpend, TimeSlot, TripDayDto, TripItemDto};
use chrono::{Datelike, NaiveDate, Offset, TimeZone};
use chrono_tz::Tz;
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum StayDayRole {
    Checkin,
    Staying,
    Checkout,
    Single,
}

#[derive(Debug, Clone, Serialize)]
pub struct StayOccurrence {
    pub role: StayDayRole,
    pub check_in_day_idx: usize,
    pub check_out_day_idx: usize,
    pub nights: usize,
    pub night_number: Option<usize>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TransportDayRole {
    Depart,
    Transit,
    Arrive,
    Single,
}

#[derive(Debug, Clone, Serialize)]
pub struct TransportOccurrence {
    pub role: TransportDayRole,
    pub depart_day_idx: usize,
    pub arrive_day_idx: usize,
    pub day_diff: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct DayScheduleEntry {
    pub item_id: String,
    pub name: String,
    pub category: String,
    pub stay_role: Option<StayDayRole>,
    pub stay_meta: Option<StayOccurrence>,
    pub transport_role: Option<TransportDayRole>,
    pub transport_meta: Option<TransportOccurrence>,
    pub effective_start_time: String,
    pub effective_end_time: String,
    pub counts_budget_on_day: bool,
    pub day_budget: Option<EstimatedSpend>,
    pub day_budget_origin: Option<String>,
    #[serde(skip)]
    pub item: TripItemDto,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum IssueKind {
    ClosedDay,
    OutsideOpenHours,
    EarlyCheckin,
    LateCheckout,
    OutsideReception,
    Unlocated,
    Conflict,
}

#[derive(Debug, Clone, Serialize)]
pub struct ScheduleIssue {
    pub day_number: i32,
    pub day_id: String,
    pub item_id: String,
    pub item_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub related_item_id: Option<String>,
    pub kind: IssueKind,
    pub severity: &'static str,
    pub label: String,
    pub detail: String,
}

#[derive(Debug, Clone)]
struct StopTimeSpan {
    start_min: Option<i32>,
    start_utc_min: Option<i32>,
    end_utc_min: Option<i32>,
    is_point_anchor: bool,
    is_carry_in_arrival: bool,
}

pub fn time_to_min(hhmm: &str) -> Option<i32> {
    let s = hhmm.trim();
    if s.len() != 5 || s.as_bytes()[2] != b':' {
        return None;
    }
    let h: i32 = s[0..2].parse().ok()?;
    let m: i32 = s[3..5].parse().ok()?;
    if (0..=23).contains(&h) && (0..=59).contains(&m) {
        Some(h * 60 + m)
    } else {
        None
    }
}

pub fn get_stay_occurrence_on_day(
    item: &TripItemDto,
    days: &[TripDayDto],
    day_id: &str,
) -> Option<StayOccurrence> {
    if item.category != "stay" {
        return None;
    }
    let check_in_id = item.day_id.as_deref()?;
    let check_in_idx = days.iter().position(|d| d.id == check_in_id)?;
    let raw_out_idx = item
        .checkout_day_id
        .as_deref()
        .and_then(|cid| days.iter().position(|d| d.id == cid));
    let check_out_idx = match raw_out_idx {
        Some(idx) if idx >= check_in_idx => idx,
        _ => check_in_idx,
    };
    let target_idx = days.iter().position(|d| d.id == day_id)?;
    if target_idx < check_in_idx || target_idx > check_out_idx {
        return None;
    }
    let nights = check_out_idx - check_in_idx;
    if nights == 0 {
        return Some(StayOccurrence {
            role: StayDayRole::Single,
            check_in_day_idx: check_in_idx,
            check_out_day_idx: check_out_idx,
            nights: 0,
            night_number: Some(1),
        });
    }
    if target_idx == check_in_idx {
        return Some(StayOccurrence {
            role: StayDayRole::Checkin,
            check_in_day_idx: check_in_idx,
            check_out_day_idx: check_out_idx,
            nights,
            night_number: Some(1),
        });
    }
    if target_idx == check_out_idx {
        return Some(StayOccurrence {
            role: StayDayRole::Checkout,
            check_in_day_idx: check_in_idx,
            check_out_day_idx: check_out_idx,
            nights,
            night_number: None,
        });
    }
    Some(StayOccurrence {
        role: StayDayRole::Staying,
        check_in_day_idx: check_in_idx,
        check_out_day_idx: check_out_idx,
        nights,
        night_number: Some(target_idx - check_in_idx + 1),
    })
}

pub fn get_transport_occurrence_on_day(
    item: &TripItemDto,
    days: &[TripDayDto],
    day_id: &str,
) -> Option<TransportOccurrence> {
    if item.category != "transport" {
        return None;
    }
    let depart_id = item.day_id.as_deref()?;
    let depart_idx = days.iter().position(|d| d.id == depart_id)?;
    let raw_arr_idx = item
        .checkout_day_id
        .as_deref()
        .and_then(|cid| days.iter().position(|d| d.id == cid));
    let arrive_idx = match raw_arr_idx {
        Some(idx) if idx >= depart_idx => idx,
        _ => depart_idx,
    };
    let target_idx = days.iter().position(|d| d.id == day_id)?;
    if target_idx < depart_idx || target_idx > arrive_idx {
        return None;
    }
    let day_diff = arrive_idx - depart_idx;
    let role = if day_diff == 0 {
        TransportDayRole::Single
    } else if target_idx == depart_idx {
        TransportDayRole::Depart
    } else if target_idx == arrive_idx {
        TransportDayRole::Arrive
    } else {
        TransportDayRole::Transit
    };
    Some(TransportOccurrence {
        role,
        depart_day_idx: depart_idx,
        arrive_day_idx: arrive_idx,
        day_diff,
    })
}

pub fn project_day_entries(
    items: &[TripItemDto],
    days: &[TripDayDto],
    day_id: &str,
) -> Vec<DayScheduleEntry> {
    let mut out = Vec::new();
    for item in items {
        if item.category == "stay" {
            let Some(occ) = get_stay_occurrence_on_day(item, days, day_id) else {
                continue;
            };
            let effective_start_time = match occ.role {
                StayDayRole::Checkin | StayDayRole::Single => item.planned_start_time.clone(),
                StayDayRole::Checkout => item.planned_end_time.clone(),
                StayDayRole::Staying => String::new(),
            };
            let (day_budget, origin) = if occ.role == StayDayRole::Checkout {
                (None, None)
            } else {
                resolve_stay_night_budget(item.estimated_spend.as_ref(), occ.nights, occ.night_number)
            };
            out.push(DayScheduleEntry {
                item_id: item.id.clone(),
                name: item.name.clone(),
                category: item.category.clone(),
                stay_role: Some(occ.role),
                stay_meta: Some(occ),
                transport_role: None,
                transport_meta: None,
                effective_start_time,
                effective_end_time: String::new(),
                counts_budget_on_day: day_budget.is_some(),
                day_budget,
                day_budget_origin: origin.map(str::to_string),
                item: item.clone(),
            });
        } else if item.category == "transport" {
            let Some(occ) = get_transport_occurrence_on_day(item, days, day_id) else {
                continue;
            };
            match occ.role {
                TransportDayRole::Single => {
                    let has_spend = item.estimated_spend.is_some();
                    out.push(DayScheduleEntry {
                        item_id: item.id.clone(),
                        name: item.name.clone(),
                        category: item.category.clone(),
                        stay_role: None,
                        stay_meta: None,
                        transport_role: None,
                        transport_meta: Some(occ),
                        effective_start_time: item.planned_start_time.clone(),
                        effective_end_time: item.planned_end_time.clone(),
                        counts_budget_on_day: has_spend,
                        day_budget: item.estimated_spend.clone(),
                        day_budget_origin: has_spend.then(|| "exact".to_string()),
                        item: item.clone(),
                    });
                }
                TransportDayRole::Depart => {
                    let has_spend = item.estimated_spend.is_some();
                    out.push(DayScheduleEntry {
                        item_id: item.id.clone(),
                        name: item.name.clone(),
                        category: item.category.clone(),
                        stay_role: None,
                        stay_meta: None,
                        transport_role: Some(TransportDayRole::Depart),
                        transport_meta: Some(occ),
                        effective_start_time: item.planned_start_time.clone(),
                        effective_end_time: String::new(),
                        counts_budget_on_day: has_spend,
                        day_budget: item.estimated_spend.clone(),
                        day_budget_origin: has_spend.then(|| "exact".to_string()),
                        item: item.clone(),
                    });
                }
                TransportDayRole::Arrive => {
                    out.push(DayScheduleEntry {
                        item_id: item.id.clone(),
                        name: item.name.clone(),
                        category: item.category.clone(),
                        stay_role: None,
                        stay_meta: None,
                        transport_role: Some(TransportDayRole::Arrive),
                        transport_meta: Some(occ),
                        effective_start_time: item.planned_end_time.clone(),
                        effective_end_time: String::new(),
                        counts_budget_on_day: false,
                        day_budget: None,
                        day_budget_origin: None,
                        item: item.clone(),
                    });
                }
                TransportDayRole::Transit => {
                    out.push(DayScheduleEntry {
                        item_id: item.id.clone(),
                        name: item.name.clone(),
                        category: item.category.clone(),
                        stay_role: None,
                        stay_meta: None,
                        transport_role: Some(TransportDayRole::Transit),
                        transport_meta: Some(occ),
                        effective_start_time: String::new(),
                        effective_end_time: String::new(),
                        counts_budget_on_day: false,
                        day_budget: None,
                        day_budget_origin: None,
                        item: item.clone(),
                    });
                }
            }
        } else if item.day_id.as_deref() == Some(day_id) {
            let has_spend = item.estimated_spend.is_some();
            out.push(DayScheduleEntry {
                item_id: item.id.clone(),
                name: item.name.clone(),
                category: item.category.clone(),
                stay_role: None,
                stay_meta: None,
                transport_role: None,
                transport_meta: None,
                effective_start_time: item.planned_start_time.clone(),
                effective_end_time: item.planned_end_time.clone(),
                counts_budget_on_day: has_spend,
                day_budget: item.estimated_spend.clone(),
                day_budget_origin: has_spend.then(|| "exact".to_string()),
                item: item.clone(),
            });
        }
    }
    out
}

/// Canonically orders a day's projected entries to match the frontend Schedule timeline
/// (`frontend/src/features/schedule/SchedulePage.tsx` + `sortTimedDayEntries`):
///   1. Timed entries sorted chronologically by UTC start minute (local start, carry-in arrival,
///      point anchor, and original index as tie-breakers)
///   2. Untimed active entries (including full-day `Transit` transport)
///   3. Continuous `Staying` stay entries
pub fn sort_day_entries(
    entries: Vec<DayScheduleEntry>,
    ref_date: Option<NaiveDate>,
) -> Vec<DayScheduleEntry> {
    let fallback_off = resolve_day_fallback_offset(&entries, ref_date);
    let mut timed: Vec<(DayScheduleEntry, StopTimeSpan, usize)> = Vec::new();
    let mut untimed: Vec<DayScheduleEntry> = Vec::new();
    let mut staying: Vec<DayScheduleEntry> = Vec::new();

    for (idx, entry) in entries.into_iter().enumerate() {
        if entry.stay_role == Some(StayDayRole::Staying) {
            staying.push(entry);
        } else if entry.transport_role != Some(TransportDayRole::Transit)
            && time_to_min(&entry.effective_start_time).is_some()
        {
            let span = resolve_entry_span(&entry, ref_date, fallback_off);
            timed.push((entry, span, idx));
        } else {
            untimed.push(entry);
        }
    }

    timed.sort_by(|a, b| compare_timed_spans(&a.1, a.2, &b.1, b.2));

    let mut ordered = Vec::with_capacity(timed.len() + untimed.len() + staying.len());
    ordered.extend(timed.into_iter().map(|(e, _, _)| e));
    ordered.extend(untimed);
    ordered.extend(staying);
    ordered
}

fn compare_timed_spans(
    a_span: &StopTimeSpan,
    a_idx: usize,
    b_span: &StopTimeSpan,
    b_idx: usize,
) -> std::cmp::Ordering {
    let au = a_span.start_utc_min.unwrap_or(i32::MAX);
    let bu = b_span.start_utc_min.unwrap_or(i32::MAX);
    au.cmp(&bu)
        .then_with(|| {
            a_span
                .start_min
                .unwrap_or(i32::MAX)
                .cmp(&b_span.start_min.unwrap_or(i32::MAX))
        })
        .then_with(|| b_span.is_carry_in_arrival.cmp(&a_span.is_carry_in_arrival))
        .then_with(|| b_span.is_point_anchor.cmp(&a_span.is_point_anchor))
        .then_with(|| a_idx.cmp(&b_idx))
}

pub fn get_day_date(start_date: Option<&str>, day_index: usize) -> Option<NaiveDate> {
    let base = NaiveDate::parse_from_str(start_date?, "%Y-%m-%d").ok()?;
    base.checked_add_days(chrono::Days::new(day_index as u64))
}

fn day_of_week_sunday0(date: NaiveDate) -> i16 {
    date.weekday().num_days_from_sunday() as i16
}

fn timezone_offset_minutes(tz_name: Option<&str>, ref_date: Option<NaiveDate>) -> Option<i32> {
    let tz: Tz = tz_name?.trim().parse().ok()?;
    let date = ref_date.unwrap_or_else(|| NaiveDate::from_ymd_opt(2026, 6, 15).unwrap());
    let naive_noon = date.and_hms_opt(12, 0, 0)?;
    let dt = tz.from_utc_datetime(&naive_noon);
    Some(dt.offset().fix().local_minus_utc() / 60)
}

fn resolve_day_fallback_offset(entries: &[DayScheduleEntry], ref_date: Option<NaiveDate>) -> i32 {
    for e in entries {
        if let Some(off) = timezone_offset_minutes(
            e.item.main_location.as_ref().and_then(|l| l.timezone.as_deref()),
            ref_date,
        ) {
            return off;
        }
    }
    0
}

fn resolve_entry_span(
    entry: &DayScheduleEntry,
    ref_date: Option<NaiveDate>,
    fallback_off: i32,
) -> StopTimeSpan {
    let item = &entry.item;
    if let Some(role) = entry.stay_role {
        if role == StayDayRole::Staying {
            return StopTimeSpan {
                start_min: None,
                start_utc_min: None,
                end_utc_min: None,
                is_point_anchor: true,
                is_carry_in_arrival: false,
            };
        }
        let start_min = time_to_min(&entry.effective_start_time);
        let off = timezone_offset_minutes(
            item.main_location.as_ref().and_then(|l| l.timezone.as_deref()),
            ref_date,
        )
        .unwrap_or(fallback_off);
        let utc = start_min.map(|m| m - off);
        return StopTimeSpan {
            start_min,
            start_utc_min: utc,
            end_utc_min: utc,
            is_point_anchor: true,
            is_carry_in_arrival: false,
        };
    }

    if entry.transport_role == Some(TransportDayRole::Transit) {
        return StopTimeSpan {
            start_min: None,
            start_utc_min: None,
            end_utc_min: None,
            is_point_anchor: false,
            is_carry_in_arrival: false,
        };
    }

    if entry.transport_role == Some(TransportDayRole::Arrive) {
        let arr_min = time_to_min(&entry.effective_start_time);
        let dest_loc = item.destination_location.as_ref().or(item.main_location.as_ref());
        let off = timezone_offset_minutes(
            dest_loc.and_then(|l| l.timezone.as_deref()),
            ref_date,
        )
        .unwrap_or(fallback_off);
        return StopTimeSpan {
            start_min: arr_min.map(|_| 0),
            start_utc_min: arr_min.map(|_| -off),
            end_utc_min: arr_min.map(|m| m - off),
            is_point_anchor: false,
            is_carry_in_arrival: true,
        };
    }

    let start_min = time_to_min(&entry.effective_start_time);
    let explicit_end_min = time_to_min(&entry.effective_end_time);
    let start_off = timezone_offset_minutes(
        item.main_location.as_ref().and_then(|l| l.timezone.as_deref()),
        ref_date,
    )
    .unwrap_or(fallback_off);
    let end_loc = if item.category == "transport" {
        item.destination_location.as_ref().or(item.main_location.as_ref())
    } else {
        item.main_location.as_ref()
    };
    let end_off = timezone_offset_minutes(
        end_loc.and_then(|l| l.timezone.as_deref()),
        ref_date,
    )
    .unwrap_or(start_off);

    let start_utc = start_min.map(|m| m - start_off);

    if entry.transport_role == Some(TransportDayRole::Depart) {
        let day_diff = entry
            .transport_meta
            .as_ref()
            .map(|m| m.day_diff.max(1) as i32)
            .unwrap_or(1);
        let end_local = if let Some(dep_m) = time_to_min(&item.planned_end_time) {
            Some(dep_m + day_diff * 1440)
        } else {
            start_min.map(|_| day_diff * 1440)
        };
        return StopTimeSpan {
            start_min,
            start_utc_min: start_utc,
            end_utc_min: end_local.map(|m| m - end_off),
            is_point_anchor: false,
            is_carry_in_arrival: false,
        };
    }

    let end_utc = match (start_min, start_utc, explicit_end_min, item.suggested_duration_min) {
        (Some(_), Some(s_utc), Some(e_min), _) => {
            let mut e_utc = e_min - end_off;
            if e_utc < s_utc {
                e_utc += 1440;
            }
            Some(e_utc)
        }
        (Some(_), Some(s_utc), None, Some(dur)) if dur > 0 => Some(s_utc + dur),
        _ => None,
    };

    StopTimeSpan {
        start_min,
        start_utc_min: start_utc,
        end_utc_min: end_utc,
        is_point_anchor: false,
        is_carry_in_arrival: false,
    }
}

fn spans_overlap(a: &StopTimeSpan, b: &StopTimeSpan) -> Option<i32> {
    let a_start = a.start_utc_min?;
    let b_start = b.start_utc_min?;
    let a_has_dur = a.end_utc_min.map(|e| e > a_start).unwrap_or(false);
    let b_has_dur = b.end_utc_min.map(|e| e > b_start).unwrap_or(false);
    if !a_has_dur && !b_has_dur {
        return None;
    }
    if a_has_dur && b_has_dur {
        let a_end = a.end_utc_min?;
        let b_end = b.end_utc_min?;
        if b_start >= a_end {
            return None;
        }
        return Some((a_end.min(b_end) - b_start).max(1));
    }
    if a_has_dur && !b_has_dur {
        let a_end = a.end_utc_min?;
        if b.is_point_anchor {
            if !(a_start < b_start && b_start < a_end) {
                return None;
            }
        } else if b_start >= a_end {
            return None;
        }
        return Some((a_end - b_start).max(1));
    }
    // !a_has_dur && b_has_dur
    if a.is_point_anchor {
        return None;
    }
    if a_start == b_start {
        return Some(1);
    }
    None
}

fn is_24h_slots(slots: &[TimeSlot]) -> bool {
    slots.iter().any(|s| {
        matches!(
            (time_to_min(&s.start), time_to_min(&s.end)),
            (Some(a), Some(b)) if a == b
        )
    })
}

fn single_slot_violation(arr: Option<i32>, dep: Option<i32>, slot: &TimeSlot, is_attraction: bool) -> Option<(&'static str, String)> {
    let os = time_to_min(&slot.start);
    let oe = time_to_min(&slot.end);
    if os.is_none() && oe.is_none() {
        return None;
    }
    let outside = if is_attraction { "非开放时段" } else { "非营业时段" };
    let early = if is_attraction { "早于开放" } else { "早于开门" };
    let late = if is_attraction { "晚于闭园" } else { "晚于打烊" };

    // Overnight open hours (e.g. 18:00 - 02:00): closed during [oe, os)
    if let (Some(s), Some(e)) = (os, oe) {
        if e <= s {
            if s == e {
                return None; // 24h
            }
            if let Some(a) = arr {
                if a >= e && a < s {
                    return Some((outside, format!("{outside}（{}–次日 {}）", slot.start, slot.end)));
                }
            }
            if let Some(d) = dep {
                if d > e && d <= s {
                    return Some((late, format!("{late}（次日 {}）", slot.end)));
                }
            }
            if let (Some(a), Some(d)) = (arr, dep) {
                let dur = if d <= a { d + 1440 - a } else { d - a };
                let open_span = e + 1440 - s;
                if dur > open_span {
                    return Some((outside, format!("{outside}（{}–次日 {}）", slot.start, slot.end)));
                }
            }
            return None;
        }
    }

    // Standard daytime hours (os < oe)
    if let (Some(e), Some(a)) = (oe, arr) {
        if a >= e {
            return Some((outside, format!("{outside}（{}–{}）", slot.start, slot.end)));
        }
    }
    if let (Some(s), Some(a)) = (os, arr) {
        if a < s {
            let ends_before_open = dep.map(|d| d >= a && d <= s).unwrap_or(false);
            if ends_before_open && oe.is_some() {
                return Some((outside, format!("{outside}（{}–{}）", slot.start, slot.end)));
            }
            return Some((early, format!("{early}（{}）", slot.start)));
        }
    }
    if let (Some(e), Some(d)) = (oe, dep) {
        let eff_dep = match arr {
            Some(a) if d < a => d + 1440,
            _ => d,
        };
        if eff_dep > e {
            return Some((late, format!("{late}（{}）", slot.end)));
        }
    }
    None
}

fn check_poi_open_hours(item: &TripItemDto) -> Option<(&'static str, String)> {
    if !matches!(item.category.as_str(), "shopping" | "food" | "attraction") {
        return None;
    }
    if item.open_slots.is_empty() || is_24h_slots(&item.open_slots) {
        return None;
    }
    let arr = time_to_min(&item.planned_start_time);
    let dep = time_to_min(&item.planned_end_time);
    if arr.is_none() && dep.is_none() {
        return None;
    }
    let is_attraction = item.category == "attraction";
    if item.open_slots.len() == 1 {
        return single_slot_violation(arr, dep, &item.open_slots[0], is_attraction);
    }
    for slot in &item.open_slots {
        single_slot_violation(arr, dep, slot, is_attraction)?;
    }
    let label = if is_attraction { "非开放时段" } else { "非营业时段" };
    let summary = item
        .open_slots
        .iter()
        .map(|s| format!("{}-{}", s.start, s.end))
        .collect::<Vec<_>>()
        .join(" / ");
    Some((label, format!("{label}（{summary}）")))
}

fn check_stay_reception(item: &TripItemDto, clock: &str) -> Option<String> {
    let t = time_to_min(clock)?;
    let slot = item.open_slots.first()?;
    let os = time_to_min(&slot.start);
    let oe = time_to_min(&slot.end);
    if os.is_none() && oe.is_none() {
        return None;
    }
    if let (Some(s), Some(e)) = (os, oe) {
        if s == e {
            return None; // 24h reception
        }
        if e < s {
            if t >= e && t < s {
                return Some(format!("不在接待时段（{}–次日 {}）", slot.start, slot.end));
            }
            return None;
        }
    }
    if os.map(|s| t < s).unwrap_or(false) || oe.map(|e| t > e).unwrap_or(false) {
        return Some(format!("不在接待时段（{}–{}）", slot.start, slot.end));
    }
    None
}

pub fn check_day_issues(
    day: &TripDayDto,
    day_index: usize,
    entries: &[DayScheduleEntry],
    start_date: Option<&str>,
) -> Vec<ScheduleIssue> {
    let mut issues = Vec::new();
    let day_date = get_day_date(start_date, day_index);
    let dow = day_date.map(day_of_week_sunday0);

    for entry in entries {
        let item = &entry.item;
        // 1. Closed day (POI only)
        if matches!(item.category.as_str(), "shopping" | "food" | "attraction") {
            if let Some(w) = dow {
                if item.closed_days.contains(&w) {
                    let label = if item.category == "attraction" {
                        "当日闭馆"
                    } else {
                        "当日店休"
                    };
                    issues.push(ScheduleIssue {
                        day_number: day.day_number,
                        day_id: day.id.clone(),
                        item_id: item.id.clone(),
                        item_name: item.name.clone(),
                        related_item_id: None,
                        kind: IssueKind::ClosedDay,
                        severity: "critical",
                        label: label.to_string(),
                        detail: format!("Day {} {label}", day.day_number),
                    });
                }
            }
        }

        // 2-5. Business hours / stay reception / early check-in / late check-out
        if item.category == "stay" {
            let role = entry.stay_role.unwrap_or(StayDayRole::Checkin);
            if role != StayDayRole::Staying {
                if let Some(rec_detail) = check_stay_reception(item, &entry.effective_start_time) {
                    issues.push(ScheduleIssue {
                        day_number: day.day_number,
                        day_id: day.id.clone(),
                        item_id: item.id.clone(),
                        item_name: item.name.clone(),
                        related_item_id: None,
                        kind: IssueKind::OutsideReception,
                        severity: "warn",
                        label: "非接待时段".to_string(),
                        detail: rec_detail,
                    });
                } else if role == StayDayRole::Checkout {
                    if let (Some(t), Some(latest)) = (
                        time_to_min(&entry.effective_start_time),
                        time_to_min(&item.policy_check_out_time),
                    ) {
                        if t > latest {
                            issues.push(ScheduleIssue {
                                day_number: day.day_number,
                                day_id: day.id.clone(),
                                item_id: item.id.clone(),
                                item_name: item.name.clone(),
                                related_item_id: None,
                                kind: IssueKind::LateCheckout,
                                severity: "warn",
                                label: "晚于退房".to_string(),
                                detail: format!(
                                    "晚于酒店最晚退房时间（{}）",
                                    item.policy_check_out_time
                                ),
                            });
                        }
                    }
                } else if let (Some(t), Some(earliest)) = (
                    time_to_min(&entry.effective_start_time),
                    time_to_min(&item.policy_check_in_time),
                ) {
                    if t < earliest {
                        issues.push(ScheduleIssue {
                            day_number: day.day_number,
                            day_id: day.id.clone(),
                            item_id: item.id.clone(),
                            item_name: item.name.clone(),
                            related_item_id: None,
                            kind: IssueKind::EarlyCheckin,
                            severity: "warn",
                            label: "早于入住".to_string(),
                            detail: format!(
                                "早于酒店最早入住时间（{}）",
                                item.policy_check_in_time
                            ),
                        });
                    }
                }
            }
        } else if entry.transport_role != Some(TransportDayRole::Transit) {
            if let Some((label, detail)) = check_poi_open_hours(item) {
                issues.push(ScheduleIssue {
                    day_number: day.day_number,
                    day_id: day.id.clone(),
                    item_id: item.id.clone(),
                    item_name: item.name.clone(),
                    related_item_id: None,
                    kind: IssueKind::OutsideOpenHours,
                    severity: "warn",
                    label: label.to_string(),
                    detail,
                });
            }
        }

        // 6. Unlocated
        if item.main_location.is_none() {
            issues.push(ScheduleIssue {
                day_number: day.day_number,
                day_id: day.id.clone(),
                item_id: item.id.clone(),
                item_name: item.name.clone(),
                related_item_id: None,
                kind: IssueKind::Unlocated,
                severity: "warn",
                label: "待选地点".to_string(),
                detail: "尚未设定地图位置".to_string(),
            });
        }
    }

    // 7. Cross-timezone chronological overlap conflict detection
    let fallback_off = resolve_day_fallback_offset(entries, day_date);
    let mut timed: Vec<(&DayScheduleEntry, StopTimeSpan, usize)> = entries
        .iter()
        .enumerate()
        .filter(|(_, e)| {
            e.stay_role != Some(StayDayRole::Staying)
                && e.transport_role != Some(TransportDayRole::Transit)
                && time_to_min(&e.effective_start_time).is_some()
        })
        .map(|(idx, e)| (e, resolve_entry_span(e, day_date, fallback_off), idx))
        .collect();

    timed.sort_by(|a, b| compare_timed_spans(&a.1, a.2, &b.1, b.2));

    for i in 0..timed.len() {
        for j in (i + 1)..timed.len() {
            if let Some(overlap_min) = spans_overlap(&timed[i].1, &timed[j].1) {
                issues.push(ScheduleIssue {
                    day_number: day.day_number,
                    day_id: day.id.clone(),
                    item_id: timed[j].0.item_id.clone(),
                    item_name: format!("{} · {}", timed[i].0.name, timed[j].0.name),
                    related_item_id: Some(timed[i].0.item_id.clone()),
                    kind: IssueKind::Conflict,
                    severity: "warn",
                    label: "行程冲突".to_string(),
                    detail: format!("与「{}」重叠 {} 分钟", timed[i].0.name, overlap_min),
                });
            }
        }
    }

    issues.sort_by_key(|iss| if iss.severity == "critical" { 0 } else { 1 });
    issues
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::trip::{ConfirmedLocation, EstimatedSpend};
    use serde_json::Value;

    fn make_days() -> Vec<TripDayDto> {
        vec![
            TripDayDto { id: "d1".into(), day_number: 1, theme_title: "Day 1".into() },
            TripDayDto { id: "d2".into(), day_number: 2, theme_title: "Day 2".into() },
            TripDayDto { id: "d3".into(), day_number: 3, theme_title: "Day 3".into() },
        ]
    }

    fn base_item(id: &str, cat: &str, name: &str) -> TripItemDto {
        TripItemDto {
            id: id.into(),
            category: cat.into(),
            name: name.into(),
            day_id: Some("d1".into()),
            checkout_day_id: None,
            main_location: Some(ConfirmedLocation {
                name: name.into(),
                address: String::new(),
                lat: 35.67,
                lng: 139.70,
                provider: None,
                place_id: None,
                timezone: Some("Asia/Tokyo".into()),
            }),
            destination_location: None,
            open_slots: vec![],
            closed_days: vec![],
            policy_check_in_time: String::new(),
            policy_check_out_time: String::new(),
            planned_start_time: String::new(),
            planned_end_time: String::new(),
            suggested_duration_min: None,
            rating: None,
            per_capita: None,
            estimated_spend: None,
            backup_locations: vec![],
            cover_media_id: None,
            content_blocks: Value::Null,
            version: 1,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn multi_night_stay_projects_roles_and_excludes_checkout_budget() {
        let days = make_days();
        let mut stay = base_item("s1", "stay", "Park Hyatt");
        stay.day_id = Some("d1".into());
        stay.checkout_day_id = Some("d3".into());
        stay.planned_start_time = "14:00".into();
        stay.planned_end_time = "11:30".into();
        stay.policy_check_in_time = "15:00".into();
        stay.policy_check_out_time = "11:00".into();
        stay.estimated_spend = Some(EstimatedSpend {
            amount: 20000.0,
            currency: "JPY".into(),
            stay_mode: Some("total".into()),
            nightly_amounts: None,
        });

        let d1 = project_day_entries(&[stay.clone()], &days, "d1");
        assert_eq!(d1[0].stay_role, Some(StayDayRole::Checkin));
        assert_eq!(d1[0].day_budget.as_ref().unwrap().amount, 10000.0);
        let d1_issues = check_day_issues(&days[0], 0, &d1, Some("2026-11-01"));
        assert!(d1_issues.iter().any(|i| i.kind == IssueKind::EarlyCheckin));

        let d2 = project_day_entries(&[stay.clone()], &days, "d2");
        assert_eq!(d2[0].stay_role, Some(StayDayRole::Staying));
        assert_eq!(d2[0].day_budget.as_ref().unwrap().amount, 10000.0);

        let d3 = project_day_entries(&[stay], &days, "d3");
        assert_eq!(d3[0].stay_role, Some(StayDayRole::Checkout));
        assert!(!d3[0].counts_budget_on_day);
        assert!(d3[0].day_budget.is_none());
        let d3_issues = check_day_issues(&days[2], 2, &d3, Some("2026-11-01"));
        assert!(d3_issues.iter().any(|i| i.kind == IssueKind::LateCheckout));
    }

    #[test]
    fn detects_closed_day_overnight_open_hours_reception_unlocated_and_cross_tz_conflict() {
        let days = make_days();
        // 2026-11-01 is Sunday (dow = 0)
        let mut izakaya = base_item("f1", "food", "Late Izakaya");
        izakaya.closed_days = vec![0];
        izakaya.open_slots = vec![TimeSlot { start: "18:00".into(), end: "02:00".into() }];
        izakaya.planned_start_time = "15:00".into();
        izakaya.planned_end_time = "16:30".into();

        // Valid overnight visit: 23:00 - 01:00 inside 18:00 - 02:00
        let mut izakaya_ok = base_item("f2", "food", "Midnight Ramen");
        izakaya_ok.open_slots = vec![TimeSlot { start: "18:00".into(), end: "02:00".into() }];
        izakaya_ok.planned_start_time = "23:00".into();
        izakaya_ok.planned_end_time = "01:00".into();

        let mut unlocated = base_item("a1", "attraction", "Mystery Spot");
        unlocated.main_location = None;

        // Cross-timezone flight: Shanghai 09:00 UTC+8 (01:00 UTC) -> Tokyo 13:00 UTC+9 (04:00 UTC)
        // Conflicts with Tokyo dinner/lunch starting 12:30 UTC+9 (03:30 UTC)!
        let mut flight = base_item("t1", "transport", "PVG -> NRT");
        flight.main_location = Some(ConfirmedLocation {
            name: "PVG".into(),
            address: String::new(),
            lat: 31.14,
            lng: 121.80,
            provider: None,
            place_id: None,
            timezone: Some("Asia/Shanghai".into()),
        });
        flight.destination_location = Some(ConfirmedLocation {
            name: "NRT".into(),
            address: String::new(),
            lat: 35.77,
            lng: 140.39,
            provider: None,
            place_id: None,
            timezone: Some("Asia/Tokyo".into()),
        });
        flight.planned_start_time = "09:00".into();
        flight.planned_end_time = "13:00".into();

        let mut tokyo_lunch = base_item("f3", "food", "Narita Sushi");
        tokyo_lunch.planned_start_time = "12:30".into();
        tokyo_lunch.planned_end_time = "13:30".into();

        let entries = project_day_entries(&[izakaya, izakaya_ok, unlocated, flight, tokyo_lunch], &days, "d1");
        let issues = check_day_issues(&days[0], 0, &entries, Some("2026-11-01"));

        assert!(issues.iter().any(|i| i.item_id == "f1" && i.kind == IssueKind::ClosedDay));
        assert!(issues.iter().any(|i| i.item_id == "f1" && i.kind == IssueKind::OutsideOpenHours));
        assert!(!issues.iter().any(|i| i.item_id == "f2" && i.kind == IssueKind::OutsideOpenHours));
        assert!(issues.iter().any(|i| i.item_id == "a1" && i.kind == IssueKind::Unlocated));
        assert!(issues.iter().any(|i| i.item_id == "f3" && i.kind == IssueKind::Conflict));
    }

    #[test]
    fn sort_day_entries_orders_reverse_created_items_chronologically_with_untimed_and_staying_last() {
        let days = make_days();
        // Backend returns items in created_at DESC order (dinner -> lunch -> breakfast)
        let mut dinner = base_item("dinner", "food", "19:00 Dinner");
        dinner.day_id = Some("d2".into());
        dinner.planned_start_time = "19:00".into();

        let mut untimed = base_item("untimed", "shopping", "Flexible Shop");
        untimed.day_id = Some("d2".into());

        let mut lunch = base_item("lunch", "food", "12:00 Lunch");
        lunch.day_id = Some("d2".into());
        lunch.planned_start_time = "12:00".into();

        let mut breakfast = base_item("breakfast", "food", "09:00 Breakfast");
        breakfast.day_id = Some("d2".into());
        breakfast.planned_start_time = "09:00".into();

        // Multi-night stay covering d1 -> d3 (so on d2 its role is Staying)
        let mut stay = base_item("stay", "stay", "Hotel Kyoto");
        stay.day_id = Some("d1".into());
        stay.checkout_day_id = Some("d3".into());

        let projected = project_day_entries(
            &[stay, dinner, untimed, lunch, breakfast],
            &days,
            "d2",
        );
        let ordered = sort_day_entries(projected, get_day_date(Some("2026-11-01"), 1));
        let ids: Vec<&str> = ordered.iter().map(|e| e.item_id.as_str()).collect();
        assert_eq!(ids, vec!["breakfast", "lunch", "dinner", "untimed", "stay"]);
    }
}
