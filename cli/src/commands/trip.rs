use crate::api::ApiClient;
use crate::cli::TripCommand;
use crate::error::CliError;
use crate::models::trip::{normalize_currency, TripAggregateDto, UpdateTripResultDto};
use serde_json::{json, Map, Value};

pub async fn run_trip_command(
    cmd: TripCommand,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    match cmd {
        TripCommand::Show => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            if json_mode {
                let out = json!({
                    "trip": agg.trip,
                    "days_count": agg.days.len(),
                    "items_count": agg.items.len(),
                    "scheduled_count": agg.items.iter().filter(|i| i.day_id.is_some()).count(),
                    "days": agg.days,
                });
                println!(
                    "{}",
                    serde_json::to_string_pretty(&out)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!("旅行名称: {}", agg.trip.title);
                println!("行程天数: {} 天", agg.days.len());
                if let Some(date) = &agg.trip.start_date {
                    println!("出发日期: {date}");
                } else {
                    println!("出发日期: 未设置");
                }
                match agg.trip.budget_amount {
                    Some(amt) => println!("预算目标: {:.2} {}", amt, agg.trip.budget_currency),
                    None => println!("预算目标: 未设置 (预算币种: {})", agg.trip.budget_currency),
                }
                let scheduled = agg.items.iter().filter(|i| i.day_id.is_some()).count();
                println!(
                    "清单总数: {} 项 (已安排 {}, 待安排 {})",
                    agg.items.len(),
                    scheduled,
                    agg.items.len().saturating_sub(scheduled)
                );
            }
            Ok(())
        }
        TripCommand::Update {
            title,
            budget_currency,
            budget_amount,
            clear_budget,
            start_date,
            clear_start_date,
            days_count,
        } => {
            if budget_amount.is_some() && clear_budget {
                return Err(CliError::invalid_args(
                    "--budget-amount and --clear-budget cannot be used together",
                ));
            }
            if start_date.is_some() && clear_start_date {
                return Err(CliError::invalid_args(
                    "--start-date and --clear-start-date cannot be used together",
                ));
            }

            let mut patch = Map::new();
            if let Some(t) = title {
                patch.insert("title".to_string(), Value::String(t));
            }
            if let Some(cur) = budget_currency {
                let normalized = normalize_currency(&cur)?;
                patch.insert("budget_currency".to_string(), Value::String(normalized));
            }
            if clear_budget {
                patch.insert("budget_amount".to_string(), Value::Null);
            } else if let Some(amt) = budget_amount {
                if !amt.is_finite() || amt < 0.0 {
                    return Err(CliError::invalid_args(
                        "budget_amount must be a non-negative number",
                    ));
                }
                patch.insert("budget_amount".to_string(), json!(amt));
            }
            if clear_start_date {
                patch.insert("start_date".to_string(), Value::Null);
            } else if let Some(d) = start_date {
                patch.insert("start_date".to_string(), Value::String(d));
            }
            if let Some(cnt) = days_count {
                if !(1..=30).contains(&cnt) {
                    return Err(CliError::invalid_args("days_count must be between 1 and 30"));
                }
                patch.insert("days_count".to_string(), json!(cnt));
            }

            if patch.is_empty() {
                return Err(CliError::invalid_args(
                    "at least one field must be specified to update the trip",
                ));
            }

            // Silently fetch current optimistic lock version before PATCH
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            patch.insert("version".to_string(), json!(agg.trip.version));

            let res: UpdateTripResultDto = api.patch("/api/v1/trip", &Value::Object(patch)).await?;
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&res)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!("已更新旅行: {} ({} 天)", res.trip.title, res.days.len());
                if !res.affected_items.is_empty() {
                    println!("受影响的清单项: {} 项", res.affected_items.len());
                }
            }
            Ok(())
        }
    }
}
