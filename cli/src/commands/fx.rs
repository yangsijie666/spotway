use crate::api::ApiClient;
use crate::cli::FxCommand;
use crate::domain::budget::{convert_currency, fx_rate, round_money};
use crate::error::CliError;
use crate::models::trip::{normalize_currency, VALID_CURRENCIES};
use serde::Deserialize;
use serde_json::json;
use std::collections::HashMap;

#[derive(Debug, Deserialize)]
struct FxRatesResponse {
    rates_to_cny: HashMap<String, f64>,
}

pub async fn run_fx_command(
    cmd: FxCommand,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    match cmd {
        FxCommand::Rates => {
            let resp: FxRatesResponse = api.get("/api/v1/fx-rates").await?;
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({
                        "base": "CNY",
                        "rates_to_cny": resp.rates_to_cny,
                    }))
                    .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!("参考汇率 (1 单位外币折合 CNY):");
                for &code in VALID_CURRENCIES {
                    if let Some(rate) = resp.rates_to_cny.get(code) {
                        println!("  1 {code} ≈ {rate:.6} CNY");
                    }
                }
            }
            Ok(())
        }
        FxCommand::Convert { amount, from, to } => {
            if !amount.is_finite() || amount < 0.0 {
                return Err(CliError::invalid_args(
                    "amount must be a non-negative finite number",
                ));
            }
            let from_cur = normalize_currency(&from)?;
            let to_cur = normalize_currency(&to)?;
            let resp: FxRatesResponse = api.get("/api/v1/fx-rates").await?;
            let rate = fx_rate(&from_cur, &to_cur, &resp.rates_to_cny);
            let exact = convert_currency(amount, &from_cur, &to_cur, &resp.rates_to_cny);
            let converted = round_money(exact, &to_cur);

            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({
                        "amount": amount,
                        "from": from_cur,
                        "to": to_cur,
                        "rate": rate,
                        "converted_amount": converted,
                        "exact_amount": exact,
                    }))
                    .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "{amount:.2} {from_cur} ≈ {converted:.2} {to_cur} (参考汇率: 1 {from_cur} ≈ {rate:.6} {to_cur})"
                );
            }
            Ok(())
        }
    }
}
