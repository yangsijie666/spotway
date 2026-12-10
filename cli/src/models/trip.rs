use crate::error::CliError;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

pub const VALID_CURRENCIES: &[&str] = &["JPY", "CNY", "USD", "EUR", "HKD", "THB", "KRW"];
pub const VALID_CATEGORIES: &[&str] = &["shopping", "food", "attraction", "stay", "transport"];

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TripDto {
    pub id: String,
    pub title: String,
    pub budget_currency: String,
    pub budget_amount: Option<f64>,
    pub start_date: Option<String>,
    /// Backend optimistic lock version: kept internal for silent PATCH submission, never serialized to user/Agent output.
    #[serde(default, skip_serializing)]
    pub version: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TripDayDto {
    pub id: String,
    pub day_number: i32,
    #[serde(default)]
    pub theme_title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ConfirmedLocation {
    pub name: String,
    #[serde(default)]
    pub address: String,
    pub lat: f64,
    pub lng: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub place_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub timezone: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TimeSlot {
    pub start: String,
    pub end: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct BackupLocation {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub address: String,
    pub lat: f64,
    pub lng: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub place_id: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub open_slots: Vec<TimeSlot>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub closed_days: Vec<i16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rating: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct PerCapitaCost {
    pub amount: f64,
    pub currency: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct EstimatedSpend {
    pub amount: f64,
    pub currency: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stay_mode: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub nightly_amounts: Option<Vec<Option<f64>>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TripItemDto {
    pub id: String,
    pub category: String,
    pub name: String,
    #[serde(default)]
    pub day_id: Option<String>,
    #[serde(default)]
    pub checkout_day_id: Option<String>,
    #[serde(default)]
    pub main_location: Option<ConfirmedLocation>,
    #[serde(default)]
    pub destination_location: Option<ConfirmedLocation>,
    #[serde(default)]
    pub open_slots: Vec<TimeSlot>,
    #[serde(default)]
    pub closed_days: Vec<i16>,
    #[serde(default)]
    pub policy_check_in_time: String,
    #[serde(default)]
    pub policy_check_out_time: String,
    #[serde(default)]
    pub planned_start_time: String,
    #[serde(default)]
    pub planned_end_time: String,
    #[serde(default)]
    pub suggested_duration_min: Option<i32>,
    #[serde(default)]
    pub rating: Option<f64>,
    #[serde(default)]
    pub per_capita: Option<PerCapitaCost>,
    #[serde(default)]
    pub estimated_spend: Option<EstimatedSpend>,
    #[serde(default)]
    pub backup_locations: Vec<BackupLocation>,
    #[serde(default)]
    pub cover_media_id: Option<String>,
    #[serde(default)]
    pub content_blocks: Value,
    #[serde(default, skip_serializing)]
    pub version: i32,
    #[serde(default)]
    pub created_at: String,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TripAggregateDto {
    pub trip: TripDto,
    #[serde(default)]
    pub days: Vec<TripDayDto>,
    #[serde(default)]
    pub items: Vec<TripItemDto>,
    #[serde(default)]
    pub media_urls: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AffectedItemDto {
    pub id: String,
    #[serde(default)]
    pub day_id: Option<String>,
    #[serde(default)]
    pub checkout_day_id: Option<String>,
    #[serde(default)]
    pub estimated_spend: Option<EstimatedSpend>,
    #[serde(default, skip_serializing)]
    pub version: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateTripResultDto {
    pub trip: TripDto,
    #[serde(default)]
    pub days: Vec<TripDayDto>,
    #[serde(default)]
    pub affected_items: Vec<AffectedItemDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeleteDayResultDto {
    pub deleted_day_id: String,
    #[serde(default)]
    pub affected_items: Vec<AffectedItemDto>,
    #[serde(default)]
    pub days: Vec<TripDayDto>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeleteItemResultDto {
    pub deleted_item_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BatchScheduleResultDto {
    #[serde(default)]
    pub affected_items: Vec<AffectedItemDto>,
}

pub fn normalize_category(raw: &str) -> Result<String, CliError> {
    let lower = raw.trim().to_ascii_lowercase();
    if VALID_CATEGORIES.contains(&lower.as_str()) {
        Ok(lower)
    } else {
        Err(CliError::invalid_args(format!(
            "invalid category '{raw}' (expected one of: {})",
            VALID_CATEGORIES.join(", ")
        )))
    }
}

pub fn normalize_currency(raw: &str) -> Result<String, CliError> {
    let upper = raw.trim().to_ascii_uppercase();
    if VALID_CURRENCIES.contains(&upper.as_str()) {
        Ok(upper)
    } else {
        Err(CliError::invalid_args(format!(
            "invalid currency '{raw}' (expected one of: {})",
            VALID_CURRENCIES.join(", ")
        )))
    }
}

pub fn supports_backup_locations(category: &str) -> bool {
    matches!(category, "shopping" | "food")
}

pub fn supports_rating(category: &str) -> bool {
    matches!(category, "food" | "stay")
}

pub fn supports_per_capita(category: &str) -> bool {
    matches!(category, "food" | "attraction")
}

pub fn supports_closed_days(category: &str) -> bool {
    matches!(category, "shopping" | "food" | "attraction")
}

/// Resolves a day selector (`Day 1`, `day1`, `D1`, `1`, or day UUID) to the matching `TripDayDto`.
pub fn resolve_day<'a>(days: &'a [TripDayDto], selector: &str) -> Result<&'a TripDayDto, CliError> {
    let trimmed = selector.trim();
    if trimmed.is_empty() {
        return Err(CliError::invalid_args("day selector must not be empty"));
    }
    if let Some(day) = days.iter().find(|d| d.id.eq_ignore_ascii_case(trimmed)) {
        return Ok(day);
    }

    let lower = trimmed.to_ascii_lowercase();
    let num_str = lower
        .strip_prefix("day")
        .or_else(|| lower.strip_prefix('d'))
        .unwrap_or(&lower)
        .trim_start_matches([' ', '-', '_']);
    if let Ok(day_num) = num_str.parse::<i32>() {
        if let Some(day) = days.iter().find(|d| d.day_number == day_num) {
            return Ok(day);
        }
        return Err(CliError::invalid_args(format!(
            "day {day_num} not found (trip has {} day(s))",
            days.len()
        )));
    }

    Err(CliError::invalid_args(format!(
        "day '{selector}' not found (use Day 1..N, 1..N, or day UUID)"
    )))
}

/// Resolves an item selector (exact UUID or unique >= 6-char prefix) to the matching `TripItemDto`.
pub fn resolve_item<'a>(items: &'a [TripItemDto], selector: &str) -> Result<&'a TripItemDto, CliError> {
    let trimmed = selector.trim();
    if trimmed.is_empty() {
        return Err(CliError::invalid_args("item_id must not be empty"));
    }
    if let Some(item) = items.iter().find(|it| it.id.eq_ignore_ascii_case(trimmed)) {
        return Ok(item);
    }
    if trimmed.len() >= 6 {
        let lower = trimmed.to_ascii_lowercase();
        let matches: Vec<&TripItemDto> = items
            .iter()
            .filter(|it| it.id.to_ascii_lowercase().starts_with(&lower))
            .collect();
        if matches.len() == 1 {
            return Ok(matches[0]);
        }
        if matches.len() > 1 {
            return Err(CliError::invalid_args(format!(
                "item id prefix '{selector}' is ambiguous ({} matches)",
                matches.len()
            )));
        }
    }
    Err(CliError::general(format!("item '{selector}' not found")))
}

pub fn parse_hhmm(raw: &str) -> Result<String, CliError> {
    let s = raw.trim();
    if s.is_empty() {
        return Ok(String::new());
    }
    let bytes = s.as_bytes();
    if bytes.len() != 5 || bytes[2] != b':' {
        return Err(CliError::invalid_args(format!(
            "invalid time '{raw}' (expected HH:MM)"
        )));
    }
    let h: u8 = s[0..2]
        .parse()
        .map_err(|_| CliError::invalid_args(format!("invalid time '{raw}'")))?;
    let m: u8 = s[3..5]
        .parse()
        .map_err(|_| CliError::invalid_args(format!("invalid time '{raw}'")))?;
    if h > 23 || m > 59 {
        return Err(CliError::invalid_args(format!(
            "invalid time '{raw}' (expected 00:00..23:59)"
        )));
    }
    Ok(s.to_string())
}

pub fn parse_open_slots(raw_slots: &[String]) -> Result<Vec<TimeSlot>, CliError> {
    let mut out = Vec::new();
    for entry in raw_slots {
        for part in entry.split(',') {
            let trimmed = part.trim();
            if trimmed.is_empty() {
                continue;
            }
            if trimmed.eq_ignore_ascii_case("24h") || trimmed == "全天" {
                out.push(TimeSlot {
                    start: "00:00".to_string(),
                    end: "00:00".to_string(),
                });
                continue;
            }
            let Some((st, en)) = trimmed.split_once('-') else {
                return Err(CliError::invalid_args(format!(
                    "invalid open-slot '{trimmed}' (expected HH:MM-HH:MM or 24h)"
                )));
            };
            let start = parse_hhmm(st)?;
            let end = parse_hhmm(en)?;
            if start.is_empty() || end.is_empty() {
                return Err(CliError::invalid_args(format!(
                    "invalid open-slot '{trimmed}' (both start and end required)"
                )));
            }
            out.push(TimeSlot { start, end });
        }
    }
    if out.len() > 6 {
        return Err(CliError::invalid_args("at most 6 open_slots are allowed"));
    }
    Ok(out)
}

pub fn parse_closed_days(raw: &str) -> Result<Vec<i16>, CliError> {
    let mut days = Vec::new();
    for token in raw.split(',') {
        let t = token.trim().to_ascii_lowercase();
        if t.is_empty() {
            continue;
        }
        let d: i16 = match t.as_str() {
            "0" | "sun" | "sunday" | "周日" | "星期日" => 0,
            "1" | "mon" | "monday" | "周一" | "星期一" => 1,
            "2" | "tue" | "tuesday" | "周二" | "星期二" => 2,
            "3" | "wed" | "wednesday" | "周三" | "星期三" => 3,
            "4" | "thu" | "thursday" | "周四" | "星期四" => 4,
            "5" | "fri" | "friday" | "周五" | "星期五" => 5,
            "6" | "sat" | "saturday" | "周六" | "星期六" => 6,
            _ => {
                return Err(CliError::invalid_args(format!(
                    "invalid weekday '{token}' (expected 0-6 or sun..sat)"
                )))
            }
        };
        if !days.contains(&d) {
            days.push(d);
        }
    }
    days.sort();
    Ok(days)
}

pub fn parse_nightly_amounts(raw: &str) -> Result<Vec<Option<f64>>, CliError> {
    let mut out = Vec::new();
    for part in raw.split(',') {
        let t = part.trim();
        if t.is_empty() || t.eq_ignore_ascii_case("null") || t == "-" {
            out.push(None);
        } else {
            let val: f64 = t.parse().map_err(|_| {
                CliError::invalid_args(format!("invalid nightly amount '{part}'"))
            })?;
            if !val.is_finite() || val < 0.0 {
                return Err(CliError::invalid_args(format!(
                    "nightly amount must be non-negative: '{part}'"
                )));
            }
            out.push(Some((val * 100.0).round() / 100.0));
        }
    }
    Ok(out)
}

pub fn content_blocks_as_array(val: &Value) -> Vec<Value> {
    match val {
        Value::Array(arr) => arr.clone(),
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_days_by_number_prefix_and_uuid() {
        let days = vec![
            TripDayDto {
                id: "11111111-1111-1111-1111-111111111111".into(),
                day_number: 1,
                theme_title: "Arrival".into(),
            },
            TripDayDto {
                id: "22222222-2222-2222-2222-222222222222".into(),
                day_number: 2,
                theme_title: "Shibuya".into(),
            },
        ];
        assert_eq!(resolve_day(&days, "Day 1").unwrap().day_number, 1);
        assert_eq!(resolve_day(&days, "day2").unwrap().day_number, 2);
        assert_eq!(resolve_day(&days, "2").unwrap().day_number, 2);
        assert_eq!(
            resolve_day(&days, "11111111-1111-1111-1111-111111111111")
                .unwrap()
                .day_number,
            1
        );
        assert!(resolve_day(&days, "Day 9").is_err());
    }

    #[test]
    fn parses_open_slots_and_closed_days() {
        let slots = parse_open_slots(&["11:30-14:00,17:30-22:00".into()]).unwrap();
        assert_eq!(slots.len(), 2);
        assert_eq!(slots[0].start, "11:30");
        assert_eq!(slots[1].end, "22:00");

        let all_day = parse_open_slots(&["24h".into()]).unwrap();
        assert_eq!(
            all_day,
            vec![TimeSlot {
                start: "00:00".into(),
                end: "00:00".into()
            }]
        );

        assert_eq!(parse_closed_days("wed,0,3,sun").unwrap(), vec![0, 3]);
    }

    #[test]
    fn version_is_deserialized_internally_but_omitted_from_json_serialization() {
        let trip: TripDto = serde_json::from_str(
            r#"{"id":"t1","title":"Tokyo","budget_currency":"JPY","budget_amount":100000,"start_date":"2026-10-01","version":7}"#,
        )
        .unwrap();
        assert_eq!(trip.version, 7);
        let serialized = serde_json::to_string(&trip).unwrap();
        assert!(!serialized.contains("version"));
    }
}
