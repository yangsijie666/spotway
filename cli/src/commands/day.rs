use crate::api::ApiClient;
use crate::cli::DayCommand;
use crate::error::CliError;
use crate::models::trip::{
    resolve_day, DeleteDayResultDto, TripAggregateDto, TripDayDto, UpdateTripResultDto,
};
use chrono::NaiveDate;
use serde_json::json;

pub async fn run_day_command(
    cmd: DayCommand,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    match cmd {
        DayCommand::List => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let start = agg
                .trip
                .start_date
                .as_deref()
                .and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok());

            if json_mode {
                let enriched: Vec<serde_json::Value> = agg
                    .days
                    .iter()
                    .map(|d| {
                        let date = start
                            .and_then(|s| s.checked_add_days(chrono::Days::new((d.day_number - 1).max(0) as u64)))
                            .map(|dt| dt.format("%Y-%m-%d").to_string());
                        json!({
                            "id": d.id,
                            "day_number": d.day_number,
                            "theme_title": d.theme_title,
                            "date": date,
                        })
                    })
                    .collect();
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({ "days": enriched }))
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                for d in &agg.days {
                    let date_str = start
                        .and_then(|s| s.checked_add_days(chrono::Days::new((d.day_number - 1).max(0) as u64)))
                        .map(|dt| format!(" ({})", dt.format("%Y-%m-%d")))
                        .unwrap_or_default();
                    let theme = if d.theme_title.trim().is_empty() {
                        "—"
                    } else {
                        d.theme_title.as_str()
                    };
                    println!("Day {}{}\t{}\t{}", d.day_number, date_str, theme, d.id);
                }
            }
            Ok(())
        }
        DayCommand::Add { theme } => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let next_count = (agg.days.len() as i32) + 1;
            if next_count > 30 {
                return Err(CliError::invalid_args("trip cannot exceed 30 days"));
            }
            let updated: UpdateTripResultDto = api
                .patch(
                    "/api/v1/trip",
                    &json!({
                        "version": agg.trip.version,
                        "days_count": next_count,
                    }),
                )
                .await?;

            let mut added_day = updated
                .days
                .iter()
                .max_by_key(|d| d.day_number)
                .cloned()
                .ok_or_else(|| CliError::general("server returned no days after adding day"))?;

            if let Some(theme_title) = theme {
                added_day = api
                    .patch(
                        &format!("/api/v1/trip/days/{}", added_day.id),
                        &json!({ "theme_title": theme_title }),
                    )
                    .await?;
            }

            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&added_day)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "已新增 Day {} ({}): {}",
                    added_day.day_number,
                    added_day.id,
                    if added_day.theme_title.is_empty() {
                        "无主题"
                    } else {
                        &added_day.theme_title
                    }
                );
            }
            Ok(())
        }
        DayCommand::Update { day, theme } => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let target = resolve_day(&agg.days, &day)?;
            let updated: TripDayDto = api
                .patch(
                    &format!("/api/v1/trip/days/{}", target.id),
                    &json!({ "theme_title": theme }),
                )
                .await?;

            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&updated)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "已更新 Day {} 主题: {}",
                    updated.day_number, updated.theme_title
                );
            }
            Ok(())
        }
        DayCommand::Delete { day } => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let target = resolve_day(&agg.days, &day)?;
            let res: DeleteDayResultDto = api
                .delete(&format!("/api/v1/trip/days/{}", target.id))
                .await?;

            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&res)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "已删除 Day {} ({})，剩余 {} 天，{} 项受影响。",
                    target.day_number,
                    res.deleted_day_id,
                    res.days.len(),
                    res.affected_items.len()
                );
            }
            Ok(())
        }
    }
}
