use crate::api::ApiClient;
use crate::cli::BudgetCommand;
use crate::domain::budget::{compute_trip_budget_summary, default_fx_rates_to_cny};
use crate::error::CliError;
use crate::models::trip::{normalize_currency, TripAggregateDto};
use serde::Deserialize;
use std::collections::HashMap;

#[derive(Debug, Deserialize)]
struct FxRatesResponse {
    #[serde(default)]
    rates_to_cny: HashMap<String, f64>,
}

pub async fn run_budget_command(
    cmd: BudgetCommand,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    match cmd {
        BudgetCommand::Summary { currency } => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let display_cur = match currency {
                Some(ref c) => normalize_currency(c)?,
                None => agg.trip.budget_currency.clone(),
            };

            let rates = match api.get::<FxRatesResponse>("/api/v1/fx-rates").await {
                Ok(resp) if !resp.rates_to_cny.is_empty() => resp.rates_to_cny,
                _ => default_fx_rates_to_cny(),
            };

            let summary = compute_trip_budget_summary(&agg, &rates, &display_cur);
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&summary)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "预计花费 ({}): {:.2} (仅计已安排 {} / 共 {} 项)",
                    summary.display_currency,
                    summary.total_spent,
                    summary.scheduled_items_count,
                    summary.total_items_count
                );
                if let Some(budget) = summary.budget_amount {
                    println!(
                        "预算目标: {:.2} {} | 剩余: {:.2} ({}% · {})",
                        budget,
                        summary.display_currency,
                        summary.remaining.unwrap_or(0.0),
                        summary.used_pct.unwrap_or(0),
                        summary.status
                    );
                }
                if !summary.currency_breakdown.is_empty() {
                    println!("币种明细 (参考汇率):");
                    for c in &summary.currency_breakdown {
                        println!(
                            "  {}: {:.2} -> {:.2} {}",
                            c.currency, c.native_amount, c.converted_amount, summary.display_currency
                        );
                    }
                }
                println!("按日程日分摊:");
                for d in &summary.by_day {
                    println!(
                        "  Day {}: {:.2} {}",
                        d.day_number, d.amount, summary.display_currency
                    );
                }
            }
            Ok(())
        }
    }
}
