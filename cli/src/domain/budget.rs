use crate::domain::schedule::project_day_entries;
use crate::models::trip::{EstimatedSpend, TripAggregateDto, VALID_CATEGORIES};
use serde::Serialize;
use std::collections::HashMap;

pub fn default_fx_rates_to_cny() -> HashMap<String, f64> {
    HashMap::from([
        ("CNY".to_string(), 1.0),
        ("JPY".to_string(), 0.0475),
        ("USD".to_string(), 7.22),
        ("EUR".to_string(), 7.82),
        ("HKD".to_string(), 0.928),
        ("THB".to_string(), 0.212),
        ("KRW".to_string(), 0.0052),
    ])
}

pub fn fx_rate(from: &str, to: &str, rates_to_cny: &HashMap<String, f64>) -> f64 {
    if from.eq_ignore_ascii_case(to) {
        return 1.0;
    }
    let defaults = default_fx_rates_to_cny();
    let f = rates_to_cny
        .get(&from.to_ascii_uppercase())
        .or_else(|| defaults.get(&from.to_ascii_uppercase()))
        .copied()
        .unwrap_or(1.0);
    let t = rates_to_cny
        .get(&to.to_ascii_uppercase())
        .or_else(|| defaults.get(&to.to_ascii_uppercase()))
        .copied()
        .unwrap_or(1.0);
    if t <= 0.0 {
        1.0
    } else {
        f / t
    }
}

pub fn convert_currency(
    amount: f64,
    from: &str,
    to: &str,
    rates_to_cny: &HashMap<String, f64>,
) -> f64 {
    if !amount.is_finite() {
        return 0.0;
    }
    if from.eq_ignore_ascii_case(to) {
        return amount;
    }
    amount * fx_rate(from, to, rates_to_cny)
}

pub fn round_money(amount: f64, currency: &str) -> f64 {
    if !amount.is_finite() {
        return 0.0;
    }
    if currency.eq_ignore_ascii_case("JPY") || currency.eq_ignore_ascii_case("KRW") {
        amount.round()
    } else {
        (amount * 100.0).round() / 100.0
    }
}

pub fn split_amount_evenly(total: f64, nights: usize, currency: &str) -> Vec<f64> {
    let n = nights.max(1);
    if !total.is_finite() {
        return vec![0.0; n];
    }
    if n == 1 {
        return vec![total];
    }
    let scale = if currency.eq_ignore_ascii_case("JPY") || currency.eq_ignore_ascii_case("KRW") {
        1.0
    } else {
        100.0
    };
    let total_units = (total * scale).round() as i64;
    let base_units = total_units / (n as i64);
    let remainder = total_units - base_units * (n as i64);
    (0..n)
        .map(|i| {
            let extra = if (i as i64) < remainder { 1 } else { 0 };
            ((base_units + extra) as f64) / scale
        })
        .collect()
}

pub fn resolve_stay_night_budget(
    spend: Option<&EstimatedSpend>,
    nights: usize,
    night_number: Option<usize>,
) -> (Option<EstimatedSpend>, Option<&'static str>) {
    let (Some(spend), Some(night_num)) = (spend, night_number) else {
        return (None, None);
    };
    let effective_nights = nights.max(1);
    let idx = night_num.saturating_sub(1).min(effective_nights - 1);

    if spend.stay_mode.as_deref() == Some("nightly") {
        let val = spend
            .nightly_amounts
            .as_ref()
            .and_then(|arr| arr.get(idx))
            .copied()
            .flatten();
        return match val {
            Some(v) => (
                Some(EstimatedSpend {
                    amount: v,
                    currency: spend.currency.clone(),
                    stay_mode: None,
                    nightly_amounts: None,
                }),
                Some("nightly"),
            ),
            None => (None, None),
        };
    }

    if effective_nights == 1 {
        return (
            Some(EstimatedSpend {
                amount: spend.amount,
                currency: spend.currency.clone(),
                stay_mode: None,
                nightly_amounts: None,
            }),
            Some("exact"),
        );
    }

    let splits = split_amount_evenly(spend.amount, effective_nights, &spend.currency);
    (
        Some(EstimatedSpend {
            amount: splits[idx],
            currency: spend.currency.clone(),
            stay_mode: None,
            nightly_amounts: None,
        }),
        Some("split"),
    )
}

#[derive(Debug, Clone, Serialize)]
pub struct CurrencyBreakdownItem {
    pub currency: String,
    pub native_amount: f64,
    pub converted_amount: f64,
    pub rate_to_display: f64,
}

#[derive(Debug, Clone, Serialize)]
pub struct CategoryBreakdownItem {
    pub category: String,
    pub amount: f64,
    pub item_count: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct DayBudgetItem {
    pub day_number: i32,
    pub day_id: String,
    pub theme_title: String,
    pub amount: f64,
    pub native_totals: HashMap<String, f64>,
}

#[derive(Debug, Clone, Serialize)]
pub struct TripBudgetSummary {
    pub display_currency: String,
    pub budget_currency: String,
    pub budget_amount: Option<f64>,
    pub total_spent: f64,
    pub remaining: Option<f64>,
    pub used_pct: Option<i64>,
    pub status: &'static str,
    pub scheduled_items_count: usize,
    pub total_items_count: usize,
    pub has_fx_conversion: bool,
    pub currency_breakdown: Vec<CurrencyBreakdownItem>,
    pub by_category: Vec<CategoryBreakdownItem>,
    pub by_day: Vec<DayBudgetItem>,
}

pub fn compute_trip_budget_summary(
    agg: &TripAggregateDto,
    rates_to_cny: &HashMap<String, f64>,
    display_currency: &str,
) -> TripBudgetSummary {
    let display_cur = display_currency.to_ascii_uppercase();
    let budget_cur = agg.trip.budget_currency.to_ascii_uppercase();

    // Only scheduled items participate; per_capita is NEVER included.
    let scheduled_items: Vec<_> = agg.items.iter().filter(|it| it.day_id.is_some()).collect();

    let mut native_by_cur: HashMap<String, f64> = HashMap::new();
    let mut cat_exact: HashMap<String, (f64, usize)> = HashMap::new();
    let mut total_spent_exact = 0.0;
    let mut has_fx_conversion = display_cur != budget_cur;

    for item in &scheduled_items {
        if let Some(spend) = &item.estimated_spend {
            if spend.amount.is_finite() && spend.amount > 0.0 {
                let cur = spend.currency.to_ascii_uppercase();
                *native_by_cur.entry(cur.clone()).or_insert(0.0) += spend.amount;
                let converted = convert_currency(spend.amount, &cur, &display_cur, rates_to_cny);
                total_spent_exact += converted;
                if cur != display_cur {
                    has_fx_conversion = true;
                }
                let entry = cat_exact.entry(item.category.clone()).or_insert((0.0, 0));
                entry.0 += converted;
                entry.1 += 1;
            }
        }
    }

    let mut currencies: Vec<String> = native_by_cur.keys().cloned().collect();
    currencies.sort_by(|a, b| {
        if a == &budget_cur {
            std::cmp::Ordering::Less
        } else if b == &budget_cur {
            std::cmp::Ordering::Greater
        } else {
            a.cmp(b)
        }
    });

    let currency_breakdown: Vec<CurrencyBreakdownItem> = currencies
        .into_iter()
        .map(|cur| {
            let native_amount = round_money(native_by_cur[&cur], &cur);
            let rate = fx_rate(&cur, &display_cur, rates_to_cny);
            let converted = round_money(
                convert_currency(native_by_cur[&cur], &cur, &display_cur, rates_to_cny),
                &display_cur,
            );
            CurrencyBreakdownItem {
                currency: cur,
                native_amount,
                converted_amount: converted,
                rate_to_display: rate,
            }
        })
        .collect();

    let by_category: Vec<CategoryBreakdownItem> = VALID_CATEGORIES
        .iter()
        .map(|&cat| {
            let (amt, cnt) = cat_exact.get(cat).copied().unwrap_or((0.0, 0));
            CategoryBreakdownItem {
                category: cat.to_string(),
                amount: round_money(amt, &display_cur),
                item_count: cnt,
            }
        })
        .collect();

    let by_day: Vec<DayBudgetItem> = agg
        .days
        .iter()
        .map(|day| {
            let entries = project_day_entries(&agg.items, &agg.days, &day.id);
            let mut day_exact = 0.0;
            let mut native_totals: HashMap<String, f64> = HashMap::new();
            for e in entries {
                if !e.counts_budget_on_day {
                    continue;
                }
                if let Some(sp) = e.day_budget {
                    if sp.amount.is_finite() && sp.amount > 0.0 {
                        let cur = sp.currency.to_ascii_uppercase();
                        *native_totals.entry(cur.clone()).or_insert(0.0) += sp.amount;
                        day_exact += convert_currency(sp.amount, &cur, &display_cur, rates_to_cny);
                    }
                }
            }
            for (k, v) in native_totals.iter_mut() {
                *v = round_money(*v, k);
            }
            DayBudgetItem {
                day_number: day.day_number,
                day_id: day.id.clone(),
                theme_title: day.theme_title.clone(),
                amount: round_money(day_exact, &display_cur),
                native_totals,
            }
        })
        .collect();

    let total_spent = round_money(total_spent_exact, &display_cur);
    let budget_exact = agg
        .trip
        .budget_amount
        .filter(|v| v.is_finite() && *v > 0.0)
        .map(|v| convert_currency(v, &budget_cur, &display_cur, rates_to_cny));
    let budget_amount = budget_exact.map(|v| round_money(v, &display_cur));
    let remaining = budget_amount.map(|b| round_money(b - total_spent, &display_cur));
    let used_pct = budget_exact
        .filter(|&b| b > 0.0)
        .map(|b| ((total_spent_exact / b) * 100.0).round() as i64);
    let status = match budget_exact {
        None => "unset",
        Some(b) if total_spent_exact > b => "over",
        Some(b) if total_spent_exact / b >= 0.85 => "warn",
        Some(_) => "normal",
    };

    TripBudgetSummary {
        display_currency: display_cur,
        budget_currency: budget_cur,
        budget_amount,
        total_spent,
        remaining,
        used_pct,
        status,
        scheduled_items_count: scheduled_items.len(),
        total_items_count: agg.items.len(),
        has_fx_conversion,
        currency_breakdown,
        by_category,
        by_day,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::trip::{PerCapitaCost, TripDayDto, TripDto, TripItemDto};
    use serde_json::Value;

    fn make_item(id: &str, cat: &str, day_id: Option<&str>) -> TripItemDto {
        TripItemDto {
            id: id.into(),
            category: cat.into(),
            name: id.into(),
            day_id: day_id.map(str::to_string),
            checkout_day_id: None,
            main_location: None,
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
    fn budget_counts_only_scheduled_excludes_per_capita_splits_stay_and_converts_fx() {
        let mut stay = make_item("stay1", "stay", Some("d1"));
        stay.checkout_day_id = Some("d3".into());
        stay.estimated_spend = Some(EstimatedSpend {
            amount: 30000.0,
            currency: "JPY".into(),
            stay_mode: Some("nightly".into()),
            nightly_amounts: Some(vec![Some(12000.0), Some(18000.0)]),
        });

        let mut food = make_item("food1", "food", Some("d1"));
        food.per_capita = Some(PerCapitaCost {
            amount: 99999.0, // must NEVER be included!
            currency: "JPY".into(),
        });
        food.estimated_spend = Some(EstimatedSpend {
            amount: 100.0,
            currency: "CNY".into(),
            stay_mode: None,
            nightly_amounts: None,
        });

        let mut unscheduled = make_item("shop1", "shopping", None);
        unscheduled.estimated_spend = Some(EstimatedSpend {
            amount: 50000.0,
            currency: "JPY".into(),
            stay_mode: None,
            nightly_amounts: None,
        });

        let agg = TripAggregateDto {
            trip: TripDto {
                id: "t1".into(),
                title: "Tokyo".into(),
                budget_currency: "CNY".into(),
                budget_amount: Some(5000.0),
                start_date: Some("2026-11-01".into()),
                version: 1,
            },
            days: vec![
                TripDayDto { id: "d1".into(), day_number: 1, theme_title: "D1".into() },
                TripDayDto { id: "d2".into(), day_number: 2, theme_title: "D2".into() },
                TripDayDto { id: "d3".into(), day_number: 3, theme_title: "D3".into() },
            ],
            items: vec![stay, food, unscheduled],
            media_urls: HashMap::new(),
        };

        let rates = HashMap::from([("CNY".into(), 1.0), ("JPY".into(), 0.05)]);
        let summary = compute_trip_budget_summary(&agg, &rates, "CNY");

        // 30000 JPY * 0.05 = 1500 CNY + 100 CNY = 1600 CNY (unscheduled & per_capita excluded)
        assert_eq!(summary.total_spent, 1600.0);
        assert_eq!(summary.remaining, Some(3400.0));
        assert_eq!(summary.scheduled_items_count, 2);
        assert_eq!(summary.by_day[0].amount, 700.0); // 12000*0.05 + 100
        assert_eq!(summary.by_day[1].amount, 900.0); // 18000*0.05
        assert_eq!(summary.by_day[2].amount, 0.0);   // checkout day = 0
    }
}
