use crate::api::ApiClient;
use crate::cli::ScheduleCommand;
use crate::domain::schedule::{
    check_day_issues, get_day_date, project_day_entries, sort_day_entries, ScheduleIssue,
    StayDayRole, TransportDayRole,
};
use crate::error::CliError;
use crate::models::trip::{
    parse_hhmm, resolve_day, resolve_item, BatchScheduleResultDto, TripAggregateDto, TripDayDto,
    TripItemDto,
};
use serde_json::{json, Map, Value};

pub async fn run_schedule_command(
    cmd: ScheduleCommand,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    match cmd {
        ScheduleCommand::Show { day } => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let target_days: Vec<(usize, &TripDayDto)> = match day {
                Some(ref sel) => {
                    let found = resolve_day(&agg.days, sel)?;
                    let idx = agg
                        .days
                        .iter()
                        .position(|d| d.id == found.id)
                        .unwrap_or(0);
                    vec![(idx, found)]
                }
                None => agg.days.iter().enumerate().collect(),
            };

            let mut day_views = Vec::new();
            for (idx, d) in &target_days {
                let day_date = get_day_date(agg.trip.start_date.as_deref(), *idx);
                let entries = sort_day_entries(
                    project_day_entries(&agg.items, &agg.days, &d.id),
                    day_date,
                );
                let issues = check_day_issues(d, *idx, &entries, agg.trip.start_date.as_deref());
                let date = day_date.map(|dt| dt.format("%Y-%m-%d").to_string());
                day_views.push((d, date, entries, issues));
            }

            if json_mode {
                let serialized: Vec<Value> = day_views
                    .iter()
                    .map(|(d, date, entries, issues)| {
                        json!({
                            "day_id": d.id,
                            "day_number": d.day_number,
                            "theme_title": d.theme_title,
                            "date": date,
                            "entries": entries,
                            "issues": issues,
                        })
                    })
                    .collect();
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({ "days": serialized }))
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                for (d, date, entries, issues) in &day_views {
                    let date_part = date
                        .as_deref()
                        .map(|s| format!(" ({s})"))
                        .unwrap_or_default();
                    let theme_part = if d.theme_title.trim().is_empty() {
                        String::new()
                    } else {
                        format!(" · {}", d.theme_title)
                    };
                    println!("=== Day {}{}{} ===", d.day_number, date_part, theme_part);
                    if entries.is_empty() {
                        println!("  （暂无安排）");
                    } else {
                        for e in entries {
                            let role_tag = match (e.stay_role, e.transport_role) {
                                (Some(StayDayRole::Checkin), _) => " [办理入住]",
                                (Some(StayDayRole::Staying), _) => " [连住]",
                                (Some(StayDayRole::Checkout), _) => " [办理退房]",
                                (Some(StayDayRole::Single), _) => " [住宿]",
                                (_, Some(TransportDayRole::Depart)) => " [出发]",
                                (_, Some(TransportDayRole::Transit)) => " [在途]",
                                (_, Some(TransportDayRole::Arrive)) => " [抵达]",
                                _ => "",
                            };
                            let time_part = match (
                                e.effective_start_time.is_empty(),
                                e.effective_end_time.is_empty(),
                            ) {
                                (false, false) => {
                                    format!("{}–{}", e.effective_start_time, e.effective_end_time)
                                }
                                (false, true) => e.effective_start_time.clone(),
                                _ => "--:--".to_string(),
                            };
                            let spend_part = e
                                .day_budget
                                .as_ref()
                                .map(|b| format!(" | {:.0} {}", b.amount, b.currency))
                                .unwrap_or_default();
                            println!(
                                "  {}  [{}] {}{}{} ({})",
                                time_part, e.category, e.name, role_tag, spend_part, e.item_id
                            );
                        }
                    }
                    if !issues.is_empty() {
                        for iss in issues {
                            println!("  ! [{}] {}: {}", iss.label, iss.item_name, iss.detail);
                        }
                    }
                }
            }
            Ok(())
        }
        ScheduleCommand::Assign {
            day,
            item_ids,
            checkout_day,
            planned_start,
            planned_end,
        } => {
            if item_ids.is_empty() {
                return Err(CliError::invalid_args(
                    "at least one item_id must be provided",
                ));
            }
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let target_day = resolve_day(&agg.days, &day)?;
            let resolved_items: Vec<&TripItemDto> = item_ids
                .iter()
                .map(|sel| resolve_item(&agg.items, sel))
                .collect::<Result<Vec<_>, _>>()?;

            let has_single_item_extras =
                checkout_day.is_some() || planned_start.is_some() || planned_end.is_some();
            if has_single_item_extras {
                if resolved_items.len() != 1 {
                    return Err(CliError::invalid_args(
                        "--checkout-day, --planned-start, and --planned-end can only be used when assigning a single item",
                    ));
                }
                let item = resolved_items[0];
                let mut patch = Map::new();
                patch.insert("version".into(), json!(item.version));
                patch.insert("day_id".into(), Value::String(target_day.id.clone()));
                if let Some(ref co_sel) = checkout_day {
                    let co_day = resolve_day(&agg.days, co_sel)?;
                    patch.insert("checkout_day_id".into(), Value::String(co_day.id.clone()));
                }
                if let Some(ref st) = planned_start {
                    patch.insert("planned_start_time".into(), Value::String(parse_hhmm(st)?));
                }
                if let Some(ref en) = planned_end {
                    patch.insert("planned_end_time".into(), Value::String(parse_hhmm(en)?));
                }
                let updated: TripItemDto = api
                    .patch(
                        &format!("/api/v1/trip/items/{}", item.id),
                        &Value::Object(patch),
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
                        "已安排「{}」至 Day {} ({})",
                        updated.name, target_day.day_number, updated.id
                    );
                }
                return Ok(());
            }

            let uuids: Vec<String> = resolved_items.iter().map(|i| i.id.clone()).collect();
            let res: BatchScheduleResultDto = api
                .post(
                    "/api/v1/trip/items/batch-schedule",
                    Some(&json!({
                        "target_day_id": target_day.id,
                        "item_ids": uuids,
                    })),
                )
                .await?;
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&res)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "已将 {} 个清单项安排至 Day {}。",
                    res.affected_items.len(),
                    target_day.day_number
                );
            }
            Ok(())
        }
        ScheduleCommand::Unassign { item_ids } => {
            if item_ids.is_empty() {
                return Err(CliError::invalid_args(
                    "at least one item_id must be provided",
                ));
            }
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let uuids: Vec<String> = item_ids
                .iter()
                .map(|sel| resolve_item(&agg.items, sel).map(|i| i.id.clone()))
                .collect::<Result<Vec<_>, _>>()?;

            let res: BatchScheduleResultDto = api
                .post(
                    "/api/v1/trip/items/batch-schedule",
                    Some(&json!({
                        "target_day_id": Value::Null,
                        "item_ids": uuids,
                    })),
                )
                .await?;
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&res)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!("已将 {} 个清单项移回待安排。", res.affected_items.len());
            }
            Ok(())
        }
        ScheduleCommand::Check { day } => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let target_days: Vec<(usize, &TripDayDto)> = match day {
                Some(ref sel) => {
                    let found = resolve_day(&agg.days, sel)?;
                    let idx = agg
                        .days
                        .iter()
                        .position(|d| d.id == found.id)
                        .unwrap_or(0);
                    vec![(idx, found)]
                }
                None => agg.days.iter().enumerate().collect(),
            };

            let mut all_issues: Vec<ScheduleIssue> = Vec::new();
            for (idx, d) in target_days {
                let entries = project_day_entries(&agg.items, &agg.days, &d.id);
                all_issues.extend(check_day_issues(
                    d,
                    idx,
                    &entries,
                    agg.trip.start_date.as_deref(),
                ));
            }

            if json_mode {
                let critical = all_issues.iter().filter(|i| i.severity == "critical").count();
                let warnings = all_issues.len() - critical;
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({
                        "total": all_issues.len(),
                        "critical": critical,
                        "warnings": warnings,
                        "issues": all_issues,
                    }))
                    .map_err(|e| CliError::general(e.to_string()))?
                );
            } else if all_issues.is_empty() {
                println!("行程核对通过，未发现异常或冲突。");
            } else {
                println!("共检出 {} 项行程提醒:", all_issues.len());
                for iss in &all_issues {
                    println!(
                        "  Day {} [{}] {}: {}",
                        iss.day_number, iss.label, iss.item_name, iss.detail
                    );
                }
            }
            Ok(())
        }
    }
}
