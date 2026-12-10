use crate::api::ApiClient;
use crate::cli::{
    BackupAddArgs, DocAppendArgs, ItemBackupCommand, ItemCommand, ItemCreateArgs, ItemDocCommand,
    ItemUpdateArgs,
};
use crate::error::CliError;
use crate::geo::{normalize_to_wgs84, CoordSystem};
use crate::models::trip::{
    content_blocks_as_array, normalize_category, normalize_currency, parse_closed_days, parse_hhmm,
    parse_nightly_amounts, parse_open_slots, resolve_day, resolve_item, supports_backup_locations,
    supports_closed_days, supports_per_capita, supports_rating, BackupLocation, ConfirmedLocation,
    DeleteItemResultDto, EstimatedSpend, PerCapitaCost, TripAggregateDto, TripDayDto, TripItemDto,
};
use serde_json::{json, Map, Value};
use std::io::Read;
use uuid::Uuid;

pub async fn run_item_command(
    cmd: ItemCommand,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    match cmd {
        ItemCommand::List {
            category,
            day,
            unscheduled,
            search,
        } => {
            if day.is_some() && unscheduled {
                return Err(CliError::invalid_args(
                    "--day and --unscheduled cannot be used together",
                ));
            }
            let cat_filter = match category {
                Some(c) => Some(normalize_category(&c)?),
                None => None,
            };
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let day_filter_id = match day {
                Some(sel) => Some(resolve_day(&agg.days, &sel)?.id.clone()),
                None => None,
            };
            let search_lower = search.map(|s| s.trim().to_ascii_lowercase());

            let filtered: Vec<&TripItemDto> = agg
                .items
                .iter()
                .filter(|it| {
                    if let Some(ref c) = cat_filter {
                        if it.category != *c {
                            return false;
                        }
                    }
                    if unscheduled && it.day_id.is_some() {
                        return false;
                    }
                    if let Some(ref did) = day_filter_id {
                        if it.day_id.as_deref() != Some(did.as_str()) {
                            return false;
                        }
                    }
                    if let Some(ref q) = search_lower {
                        if !q.is_empty() {
                            let name_match = it.name.to_ascii_lowercase().contains(q);
                            let loc_match = it
                                .main_location
                                .as_ref()
                                .map(|l| {
                                    l.name.to_ascii_lowercase().contains(q)
                                        || l.address.to_ascii_lowercase().contains(q)
                                })
                                .unwrap_or(false);
                            if !name_match && !loc_match {
                                return false;
                            }
                        }
                    }
                    true
                })
                .collect();

            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({ "items": filtered }))
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else if filtered.is_empty() {
                println!("暂无匹配的清单项。");
            } else {
                for it in filtered {
                    let day_label = format_item_day_label(it, &agg.days);
                    let loc_label = it
                        .main_location
                        .as_ref()
                        .map(|l| l.name.as_str())
                        .filter(|s| !s.is_empty())
                        .unwrap_or("待选地点");
                    println!(
                        "{}\t[{}]\t{}\t{}\t{}",
                        it.id, it.category, it.name, day_label, loc_label
                    );
                }
            }
            Ok(())
        }
        ItemCommand::Show { item_id } => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let item = resolve_item(&agg.items, &item_id)?;
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(item)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                print_item_detail(item, &agg.days);
            }
            Ok(())
        }
        ItemCommand::Create(args) => handle_create(*args, api, json_mode).await,
        ItemCommand::Update(args) => handle_update(*args, api, json_mode).await,
        ItemCommand::Delete { item_id } => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let item = resolve_item(&agg.items, &item_id)?;
            let res: DeleteItemResultDto = api
                .delete(&format!("/api/v1/trip/items/{}", item.id))
                .await?;
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&res)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!("已删除清单项: {} ({})", item.name, res.deleted_item_id);
            }
            Ok(())
        }
        ItemCommand::Backup { command } => handle_backup(command, api, json_mode).await,
        ItemCommand::Doc { command } => handle_doc(command, api, json_mode).await,
    }
}

async fn handle_create(
    args: ItemCreateArgs,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
    let mut payload = if let Some(ref raw) = args.json_input {
        let mut obj = load_json_object(raw)?;
        obj.remove("version");
        convert_payload_locations_if_needed(&mut obj, args.coord_system)?;
        resolve_payload_day_selectors(&mut obj, &agg.days)?;
        obj
    } else {
        Map::new()
    };

    if let Some(ref cat) = args.category {
        payload.insert("category".into(), Value::String(normalize_category(cat)?));
    }
    if let Some(ref name) = args.name {
        payload.insert("name".into(), Value::String(name.trim().to_string()));
    }

    let category = payload
        .get("category")
        .and_then(Value::as_str)
        .map(normalize_category)
        .transpose()?
        .ok_or_else(|| CliError::invalid_args("--category is required (or provide via --json-input)"))?;
    payload.insert("category".into(), Value::String(category.clone()));

    let name_ok = payload
        .get("name")
        .and_then(Value::as_str)
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false);
    if !name_ok {
        return Err(CliError::invalid_args(
            "--name is required (or provide via --json-input)",
        ));
    }

    if let Some(ref day_sel) = args.day {
        let d = resolve_day(&agg.days, day_sel)?;
        payload.insert("day_id".into(), Value::String(d.id.clone()));
    }
    if let Some(ref checkout_sel) = args.checkout_day {
        let d = resolve_day(&agg.days, checkout_sel)?;
        payload.insert("checkout_day_id".into(), Value::String(d.id.clone()));
    }

    if let Some(loc) = build_location_from_flags(
        args.lat,
        args.lng,
        args.location_name.as_deref(),
        args.address.as_deref(),
        args.provider.as_deref(),
        args.place_id.as_deref(),
        args.coord_system,
        "main_location",
    )? {
        payload.insert(
            "main_location".into(),
            serde_json::to_value(loc).map_err(|e| CliError::general(e.to_string()))?,
        );
    }

    if let Some(dest) = build_location_from_flags(
        args.dest_lat,
        args.dest_lng,
        args.dest_name.as_deref(),
        args.dest_address.as_deref(),
        args.dest_provider.as_deref(),
        args.dest_place_id.as_deref(),
        args.coord_system,
        "destination_location",
    )? {
        payload.insert(
            "destination_location".into(),
            serde_json::to_value(dest).map_err(|e| CliError::general(e.to_string()))?,
        );
    }

    if !args.open_slot.is_empty() {
        let slots = parse_open_slots(&args.open_slot)?;
        payload.insert(
            "open_slots".into(),
            serde_json::to_value(slots).map_err(|e| CliError::general(e.to_string()))?,
        );
    }
    if let Some(ref cd) = args.closed_days {
        let days = parse_closed_days(cd)?;
        payload.insert("closed_days".into(), json!(days));
    }
    if let Some(ref t) = args.policy_check_in {
        payload.insert("policy_check_in_time".into(), Value::String(parse_hhmm(t)?));
    }
    if let Some(ref t) = args.policy_check_out {
        payload.insert(
            "policy_check_out_time".into(),
            Value::String(parse_hhmm(t)?),
        );
    }
    if let Some(ref t) = args.planned_start {
        payload.insert("planned_start_time".into(), Value::String(parse_hhmm(t)?));
    }
    if let Some(ref t) = args.planned_end {
        payload.insert("planned_end_time".into(), Value::String(parse_hhmm(t)?));
    }
    if let Some(dur) = args.duration_min {
        payload.insert("suggested_duration_min".into(), json!(dur));
    }
    if let Some(rating) = args.rating {
        payload.insert("rating".into(), json!(rating));
    }

    if let Some(spend) = build_spend_from_flags(
        &category,
        &agg.trip.budget_currency,
        None,
        args.spend_amount,
        args.spend_currency.as_deref(),
        args.stay_mode.as_deref(),
        args.nightly_amounts.as_deref(),
    )? {
        payload.insert(
            "estimated_spend".into(),
            serde_json::to_value(spend).map_err(|e| CliError::general(e.to_string()))?,
        );
    }

    if args.per_capita_amount.is_some() || args.per_capita_currency.is_some() {
        if !supports_per_capita(&category) {
            return Err(CliError::invalid_args(format!(
                "category '{category}' does not support per_capita"
            )));
        }
        let pc_amt = args.per_capita_amount.ok_or_else(|| {
            CliError::invalid_args("--per-capita-currency requires --per-capita-amount")
        })?;
        let cur = match args.per_capita_currency.as_deref() {
            Some(c) => normalize_currency(c)?,
            None => agg.trip.budget_currency.clone(),
        };
        payload.insert(
            "per_capita".into(),
            serde_json::to_value(PerCapitaCost {
                amount: pc_amt,
                currency: cur,
            })
            .map_err(|e| CliError::general(e.to_string()))?,
        );
    }

    if let Some(ref cover) = args.cover_media_id {
        payload.insert("cover_media_id".into(), Value::String(cover.clone()));
    }

    let created: TripItemDto = api
        .post("/api/v1/trip/items", Some(&Value::Object(payload)))
        .await?;

    if json_mode {
        println!(
            "{}",
            serde_json::to_string_pretty(&created)
                .map_err(|e| CliError::general(e.to_string()))?
        );
    } else {
        println!(
            "已创建清单项: [{}] {} ({})",
            created.category, created.name, created.id
        );
    }
    Ok(())
}

async fn handle_update(
    args: ItemUpdateArgs,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
    let existing = resolve_item(&agg.items, &args.item_id)?;

    let mut patch = if let Some(ref raw) = args.json_input {
        let mut obj = load_json_object(raw)?;
        obj.remove("version");
        convert_payload_locations_if_needed(&mut obj, args.coord_system)?;
        resolve_payload_day_selectors(&mut obj, &agg.days)?;
        obj
    } else {
        Map::new()
    };

    if let Some(ref name) = args.name {
        patch.insert("name".into(), Value::String(name.trim().to_string()));
    }
    if args.unschedule {
        patch.insert("day_id".into(), Value::Null);
        patch.insert("checkout_day_id".into(), Value::Null);
    } else {
        if let Some(ref day_sel) = args.day {
            let d = resolve_day(&agg.days, day_sel)?;
            patch.insert("day_id".into(), Value::String(d.id.clone()));
        }
        if let Some(ref checkout_sel) = args.checkout_day {
            let d = resolve_day(&agg.days, checkout_sel)?;
            patch.insert("checkout_day_id".into(), Value::String(d.id.clone()));
        }
    }

    if args.clear_location {
        patch.insert("main_location".into(), Value::Null);
    } else if let Some(loc) = build_location_from_flags(
        args.lat,
        args.lng,
        args.location_name.as_deref(),
        args.address.as_deref(),
        args.provider.as_deref(),
        args.place_id.as_deref(),
        args.coord_system,
        "main_location",
    )? {
        patch.insert(
            "main_location".into(),
            serde_json::to_value(loc).map_err(|e| CliError::general(e.to_string()))?,
        );
    }

    if args.clear_dest_location {
        patch.insert("destination_location".into(), Value::Null);
    } else if let Some(dest) = build_location_from_flags(
        args.dest_lat,
        args.dest_lng,
        args.dest_name.as_deref(),
        args.dest_address.as_deref(),
        args.dest_provider.as_deref(),
        args.dest_place_id.as_deref(),
        args.coord_system,
        "destination_location",
    )? {
        patch.insert(
            "destination_location".into(),
            serde_json::to_value(dest).map_err(|e| CliError::general(e.to_string()))?,
        );
    }

    if !args.open_slot.is_empty() {
        let slots = parse_open_slots(&args.open_slot)?;
        patch.insert(
            "open_slots".into(),
            serde_json::to_value(slots).map_err(|e| CliError::general(e.to_string()))?,
        );
    }
    if let Some(ref cd) = args.closed_days {
        let days = parse_closed_days(cd)?;
        patch.insert("closed_days".into(), json!(days));
    }
    if let Some(ref t) = args.policy_check_in {
        patch.insert("policy_check_in_time".into(), Value::String(parse_hhmm(t)?));
    }
    if let Some(ref t) = args.policy_check_out {
        patch.insert(
            "policy_check_out_time".into(),
            Value::String(parse_hhmm(t)?),
        );
    }
    if let Some(ref t) = args.planned_start {
        patch.insert("planned_start_time".into(), Value::String(parse_hhmm(t)?));
    }
    if let Some(ref t) = args.planned_end {
        patch.insert("planned_end_time".into(), Value::String(parse_hhmm(t)?));
    }
    if let Some(dur) = args.duration_min {
        patch.insert("suggested_duration_min".into(), json!(dur));
    }
    if args.clear_rating {
        patch.insert("rating".into(), Value::Null);
    } else if let Some(rating) = args.rating {
        patch.insert("rating".into(), json!(rating));
    }

    if args.clear_spend {
        patch.insert("estimated_spend".into(), Value::Null);
    } else if let Some(spend) = build_spend_from_flags(
        &existing.category,
        &agg.trip.budget_currency,
        existing.estimated_spend.as_ref(),
        args.spend_amount,
        args.spend_currency.as_deref(),
        args.stay_mode.as_deref(),
        args.nightly_amounts.as_deref(),
    )? {
        patch.insert(
            "estimated_spend".into(),
            serde_json::to_value(spend).map_err(|e| CliError::general(e.to_string()))?,
        );
    }

    if args.clear_per_capita {
        patch.insert("per_capita".into(), Value::Null);
    } else if args.per_capita_amount.is_some() || args.per_capita_currency.is_some() {
        if !supports_per_capita(&existing.category) {
            return Err(CliError::invalid_args(format!(
                "category '{}' does not support per_capita",
                existing.category
            )));
        }
        let pc_amt = args
            .per_capita_amount
            .or_else(|| existing.per_capita.as_ref().map(|p| p.amount))
            .ok_or_else(|| {
                CliError::invalid_args("--per-capita-amount is required when setting per_capita")
            })?;
        let cur = match args.per_capita_currency.as_deref() {
            Some(c) => normalize_currency(c)?,
            None => existing
                .per_capita
                .as_ref()
                .map(|p| p.currency.clone())
                .unwrap_or_else(|| agg.trip.budget_currency.clone()),
        };
        patch.insert(
            "per_capita".into(),
            serde_json::to_value(PerCapitaCost {
                amount: pc_amt,
                currency: cur,
            })
            .map_err(|e| CliError::general(e.to_string()))?,
        );
    }

    if args.clear_cover {
        patch.insert("cover_media_id".into(), Value::Null);
    } else if let Some(ref cover) = args.cover_media_id {
        patch.insert("cover_media_id".into(), Value::String(cover.clone()));
    }

    if patch.is_empty() {
        return Err(CliError::invalid_args(
            "at least one field must be specified to update the item",
        ));
    }

    // Silently inject current item optimistic lock version
    patch.insert("version".into(), json!(existing.version));

    let updated: TripItemDto = api
        .patch(
            &format!("/api/v1/trip/items/{}", existing.id),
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
            "已更新清单项: [{}] {} ({})",
            updated.category, updated.name, updated.id
        );
    }
    Ok(())
}

async fn handle_backup(
    cmd: ItemBackupCommand,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    let agg: TripAggregateDto = api.get("/api/v1/trip").await?;

    match cmd {
        ItemBackupCommand::Add(args) => handle_backup_add(args, &agg, api, json_mode).await,
        ItemBackupCommand::Remove { item_id, backup_id } => {
            let item = resolve_item(&agg.items, &item_id)?;
            if !supports_backup_locations(&item.category) {
                return Err(CliError::invalid_args(format!(
                    "category '{}' does not support backup locations",
                    item.category
                )));
            }
            let idx = find_backup_index(&item.backup_locations, &backup_id)?;
            let mut backups = item.backup_locations.clone();
            let removed = backups.remove(idx);

            let updated: TripItemDto = api
                .patch(
                    &format!("/api/v1/trip/items/{}", item.id),
                    &json!({
                        "version": item.version,
                        "backup_locations": backups,
                    }),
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
                    "已移除备用地点: {} ({})，剩余 {} 处。",
                    removed.name,
                    removed.id,
                    updated.backup_locations.len()
                );
            }
            Ok(())
        }
        ItemBackupCommand::Swap { item_id, backup_id } => {
            let item = resolve_item(&agg.items, &item_id)?;
            if !supports_backup_locations(&item.category) {
                return Err(CliError::invalid_args(format!(
                    "category '{}' does not support backup locations",
                    item.category
                )));
            }
            let idx = find_backup_index(&item.backup_locations, &backup_id)?;
            let target = item.backup_locations[idx].clone();

            let mut next_backups: Vec<BackupLocation> = Vec::with_capacity(item.backup_locations.len());
            if let Some(prev_main) = &item.main_location {
                let demoted = BackupLocation {
                    id: format!("bk_{}", &Uuid::now_v7().simple().to_string()[..8]),
                    name: prev_main.name.clone(),
                    address: prev_main.address.clone(),
                    lat: prev_main.lat,
                    lng: prev_main.lng,
                    provider: prev_main.provider.clone(),
                    place_id: prev_main.place_id.clone(),
                    open_slots: item.open_slots.clone(),
                    closed_days: if supports_closed_days(&item.category) {
                        item.closed_days.clone()
                    } else {
                        Vec::new()
                    },
                    rating: if supports_rating(&item.category) {
                        item.rating
                    } else {
                        None
                    },
                };
                next_backups.push(demoted);
            }
            for (i, bk) in item.backup_locations.iter().enumerate() {
                if i != idx {
                    next_backups.push(bk.clone());
                }
            }

            let next_main = ConfirmedLocation {
                name: target.name.clone(),
                address: target.address.clone(),
                lat: target.lat,
                lng: target.lng,
                provider: target.provider.clone(),
                place_id: target.place_id.clone(),
                timezone: None, // backend auto-derives timezone from (lat, lng)
            };

            let mut patch = Map::new();
            patch.insert("version".into(), json!(item.version));
            patch.insert(
                "main_location".into(),
                serde_json::to_value(&next_main).map_err(|e| CliError::general(e.to_string()))?,
            );
            patch.insert(
                "open_slots".into(),
                serde_json::to_value(&target.open_slots)
                    .map_err(|e| CliError::general(e.to_string()))?,
            );
            patch.insert("closed_days".into(), json!(target.closed_days));
            if supports_rating(&item.category) {
                patch.insert(
                    "rating".into(),
                    target.rating.map(|r| json!(r)).unwrap_or(Value::Null),
                );
            }
            patch.insert(
                "backup_locations".into(),
                serde_json::to_value(&next_backups)
                    .map_err(|e| CliError::general(e.to_string()))?,
            );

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
                    "已将备用地点「{}」与主地点整包互换。",
                    target.name
                );
            }
            Ok(())
        }
    }
}

async fn handle_backup_add(
    args: BackupAddArgs,
    agg: &TripAggregateDto,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    let item = resolve_item(&agg.items, &args.item_id)?;
    if !supports_backup_locations(&item.category) {
        return Err(CliError::invalid_args(format!(
            "category '{}' does not support backup locations (only shopping and food)",
            item.category
        )));
    }
    if item.backup_locations.len() >= 10 {
        return Err(CliError::invalid_args(
            "at most 10 backup locations are allowed per item",
        ));
    }
    if args.rating.is_some() && !supports_rating(&item.category) {
        return Err(CliError::invalid_args(format!(
            "category '{}' does not support rating on backup locations",
            item.category
        )));
    }

    let (lat, lng) = normalize_to_wgs84(args.lat, args.lng, args.coord_system)?;
    let open_slots = if args.open_slot.is_empty() {
        Vec::new()
    } else {
        parse_open_slots(&args.open_slot)?
    };
    let closed_days = match args.closed_days.as_deref() {
        Some(cd) => parse_closed_days(cd)?,
        None => Vec::new(),
    };

    let new_bk = BackupLocation {
        id: format!("bk_{}", &Uuid::now_v7().simple().to_string()[..8]),
        name: args.name.trim().to_string(),
        address: args.address.unwrap_or_default().trim().to_string(),
        lat,
        lng,
        provider: args.provider.map(|s| s.trim().to_ascii_lowercase()),
        place_id: args.place_id.map(|s| s.trim().to_string()),
        open_slots,
        closed_days,
        rating: args.rating,
    };

    let mut backups = item.backup_locations.clone();
    backups.push(new_bk.clone());

    let updated: TripItemDto = api
        .patch(
            &format!("/api/v1/trip/items/{}", item.id),
            &json!({
                "version": item.version,
                "backup_locations": backups,
            }),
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
            "已添加备用地点: {} ({})，当前共 {} 处。",
            new_bk.name,
            new_bk.id,
            updated.backup_locations.len()
        );
    }
    Ok(())
}

async fn handle_doc(
    cmd: ItemDocCommand,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    let agg: TripAggregateDto = api.get("/api/v1/trip").await?;

    match cmd {
        ItemDocCommand::Show { item_id } => {
            let item = resolve_item(&agg.items, &item_id)?;
            let blocks = content_blocks_as_array(&item.content_blocks);
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({
                        "item_id": item.id,
                        "name": item.name,
                        "content_blocks": blocks,
                    }))
                    .map_err(|e| CliError::general(e.to_string()))?
                );
            } else if blocks.is_empty() {
                println!("（暂无正文内容）");
            } else {
                for (idx, b) in blocks.iter().enumerate() {
                    print_doc_block(idx + 1, b);
                }
            }
            Ok(())
        }
        ItemDocCommand::Set {
            item_id,
            blocks_json,
            text,
        } => {
            let item = resolve_item(&agg.items, &item_id)?;
            let blocks = match (blocks_json, text) {
                (Some(raw), None) => load_json_array(&raw)?,
                (None, Some(raw_text)) => {
                    let content = load_text_input(&raw_text)?;
                    text_to_doc_blocks(&content)
                }
                (Some(_), Some(_)) => {
                    return Err(CliError::invalid_args(
                        "--blocks-json and --text cannot be used together",
                    ));
                }
                (None, None) => {
                    return Err(CliError::invalid_args(
                        "either --blocks-json or --text is required",
                    ));
                }
            };

            let updated: TripItemDto = api
                .patch(
                    &format!("/api/v1/trip/items/{}", item.id),
                    &json!({
                        "version": item.version,
                        "content_blocks": blocks,
                    }),
                )
                .await?;
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({
                        "item_id": updated.id,
                        "content_blocks": content_blocks_as_array(&updated.content_blocks),
                    }))
                    .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "已更新「{}」的正文，共 {} 个内容块。",
                    updated.name,
                    content_blocks_as_array(&updated.content_blocks).len()
                );
            }
            Ok(())
        }
        ItemDocCommand::Append(args) => handle_doc_append(args, &agg, api, json_mode).await,
        ItemDocCommand::ToggleTodo { item_id, block } => {
            let item = resolve_item(&agg.items, &item_id)?;
            let mut blocks = content_blocks_as_array(&item.content_blocks);

            let target_idx = find_todo_block_index(&blocks, &block)?;
            let current = blocks[target_idx]
                .get("checked")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            let next_checked = !current;
            if let Some(obj) = blocks[target_idx].as_object_mut() {
                obj.insert("checked".into(), Value::Bool(next_checked));
            }
            let toggled_id = blocks[target_idx]
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let toggled_text = blocks[target_idx]
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();

            let updated: TripItemDto = api
                .patch(
                    &format!("/api/v1/trip/items/{}", item.id),
                    &json!({
                        "version": item.version,
                        "content_blocks": blocks,
                    }),
                )
                .await?;

            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({
                        "item_id": updated.id,
                        "block_id": toggled_id,
                        "checked": next_checked,
                        "content_blocks": content_blocks_as_array(&updated.content_blocks),
                    }))
                    .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                let mark = if next_checked { "[x]" } else { "[ ]" };
                println!("已切换待办: {mark} {toggled_text} ({toggled_id})");
            }
            Ok(())
        }
    }
}

async fn handle_doc_append(
    args: DocAppendArgs,
    agg: &TripAggregateDto,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    let item = resolve_item(&agg.items, &args.item_id)?;
    let block_type = args.block_type.trim().to_ascii_lowercase();
    let id = format!("blk_{}", &Uuid::now_v7().simple().to_string()[..10]);

    let new_block = match block_type.as_str() {
        "paragraph" | "bullet" | "numbered" | "quote" => {
            let text = args
                .text
                .ok_or_else(|| CliError::invalid_args("--text is required for this block type"))?;
            json!({ "id": id, "type": block_type, "text": text })
        }
        "heading" => {
            let text = args
                .text
                .ok_or_else(|| CliError::invalid_args("--text is required for heading block"))?;
            let level = args.level.unwrap_or(2);
            if !(1..=6).contains(&level) {
                return Err(CliError::invalid_args("--level must be between 1 and 6"));
            }
            json!({ "id": id, "type": "heading", "level": level, "text": text })
        }
        "todo" => {
            let text = args
                .text
                .ok_or_else(|| CliError::invalid_args("--text is required for todo block"))?;
            json!({ "id": id, "type": "todo", "text": text, "checked": args.checked })
        }
        "callout" => {
            let text = args
                .text
                .ok_or_else(|| CliError::invalid_args("--text is required for callout block"))?;
            let icon = args.icon.unwrap_or_else(|| "info".to_string());
            json!({ "id": id, "type": "callout", "icon": icon, "text": text })
        }
        "divider" => json!({ "id": id, "type": "divider" }),
        "image" => {
            let image_id = args
                .image_id
                .ok_or_else(|| CliError::invalid_args("--image-id is required for image block"))?;
            let mut obj = Map::new();
            obj.insert("id".into(), Value::String(id.clone()));
            obj.insert("type".into(), Value::String("image".into()));
            obj.insert("imageId".into(), Value::String(image_id));
            if let Some(cap) = args.caption {
                obj.insert("caption".into(), Value::String(cap));
            }
            Value::Object(obj)
        }
        _ => {
            return Err(CliError::invalid_args(format!(
                "unsupported block type '{block_type}' (expected: paragraph, heading, bullet, numbered, todo, quote, callout, divider, image)"
            )));
        }
    };

    let mut blocks = content_blocks_as_array(&item.content_blocks);
    blocks.push(new_block.clone());

    let updated: TripItemDto = api
        .patch(
            &format!("/api/v1/trip/items/{}", item.id),
            &json!({
                "version": item.version,
                "content_blocks": blocks,
            }),
        )
        .await?;

    if json_mode {
        println!(
            "{}",
            serde_json::to_string_pretty(&json!({
                "item_id": updated.id,
                "appended_block": new_block,
                "content_blocks": content_blocks_as_array(&updated.content_blocks),
            }))
            .map_err(|e| CliError::general(e.to_string()))?
        );
    } else {
        println!(
            "已追加 {} 块 ({})，当前共 {} 块。",
            block_type,
            id,
            content_blocks_as_array(&updated.content_blocks).len()
        );
    }
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn build_location_from_flags(
    lat: Option<f64>,
    lng: Option<f64>,
    name: Option<&str>,
    address: Option<&str>,
    provider: Option<&str>,
    place_id: Option<&str>,
    coord_system: CoordSystem,
    field_name: &str,
) -> Result<Option<ConfirmedLocation>, CliError> {
    match (lat, lng) {
        (None, None) => {
            if name.is_some() || address.is_some() || provider.is_some() || place_id.is_some() {
                return Err(CliError::invalid_args(format!(
                    "{field_name} requires both latitude and longitude coordinates"
                )));
            }
            Ok(None)
        }
        (Some(_), None) | (None, Some(_)) => Err(CliError::invalid_args(format!(
            "{field_name} requires both lat and lng"
        ))),
        (Some(raw_lat), Some(raw_lng)) => {
            let (wgs_lat, wgs_lng) = normalize_to_wgs84(raw_lat, raw_lng, coord_system)?;
            Ok(Some(ConfirmedLocation {
                name: name.unwrap_or("").trim().to_string(),
                address: address.unwrap_or("").trim().to_string(),
                lat: wgs_lat,
                lng: wgs_lng,
                provider: provider
                    .map(|s| s.trim().to_ascii_lowercase())
                    .filter(|s| !s.is_empty()),
                place_id: place_id.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
                timezone: None,
            }))
        }
    }
}

fn build_spend_from_flags(
    category: &str,
    default_currency: &str,
    existing: Option<&EstimatedSpend>,
    spend_amount: Option<f64>,
    spend_currency: Option<&str>,
    stay_mode: Option<&str>,
    nightly_amounts: Option<&str>,
) -> Result<Option<EstimatedSpend>, CliError> {
    if spend_amount.is_none()
        && spend_currency.is_none()
        && nightly_amounts.is_none()
        && stay_mode.is_none()
    {
        return Ok(None);
    }
    let currency = match spend_currency {
        Some(c) => normalize_currency(c)?,
        None => existing
            .map(|e| e.currency.clone())
            .unwrap_or_else(|| default_currency.to_string()),
    };
    if category == "stay" {
        let mode = match stay_mode {
            Some(m) => {
                let lower = m.trim().to_ascii_lowercase();
                if lower != "total" && lower != "nightly" {
                    return Err(CliError::invalid_args(
                        "--stay-mode must be 'total' or 'nightly'",
                    ));
                }
                lower
            }
            None => {
                if nightly_amounts.is_some() {
                    "nightly".to_string()
                } else if spend_amount.is_some() {
                    "total".to_string()
                } else if let Some(ex) = existing {
                    ex.stay_mode.as_deref().unwrap_or("total").to_string()
                } else {
                    return Err(CliError::invalid_args(
                        "--spend-currency requires --spend-amount or --nightly-amounts",
                    ));
                }
            }
        };
        if mode == "nightly" {
            let arr = match nightly_amounts {
                Some(raw) => parse_nightly_amounts(raw)?,
                None => existing
                    .and_then(|e| e.nightly_amounts.clone())
                    .ok_or_else(|| {
                        CliError::invalid_args(
                            "--nightly-amounts is required when --stay-mode nightly",
                        )
                    })?,
            };
            let sum: f64 = arr.iter().filter_map(|v| *v).sum();
            return Ok(Some(EstimatedSpend {
                amount: (sum * 100.0).round() / 100.0,
                currency,
                stay_mode: Some("nightly".to_string()),
                nightly_amounts: Some(arr),
            }));
        }
        let amt = spend_amount
            .or_else(|| existing.map(|e| e.amount))
            .ok_or_else(|| {
                CliError::invalid_args("--spend-amount is required when setting estimated spend")
            })?;
        return Ok(Some(EstimatedSpend {
            amount: (amt * 100.0).round() / 100.0,
            currency,
            stay_mode: Some("total".to_string()),
            nightly_amounts: None,
        }));
    }

    if stay_mode.is_some() || nightly_amounts.is_some() {
        return Err(CliError::invalid_args(format!(
            "category '{category}' does not support --stay-mode or --nightly-amounts"
        )));
    }
    let amt = spend_amount
        .or_else(|| existing.map(|e| e.amount))
        .ok_or_else(|| {
            CliError::invalid_args("--spend-amount is required when setting estimated spend")
        })?;
    Ok(Some(EstimatedSpend {
        amount: (amt * 100.0).round() / 100.0,
        currency,
        stay_mode: None,
        nightly_amounts: None,
    }))
}

fn load_text_input(raw: &str) -> Result<String, CliError> {
    if raw == "-" {
        let mut buf = String::new();
        std::io::stdin()
            .read_to_string(&mut buf)
            .map_err(|e| CliError::general(format!("failed to read stdin: {e}")))?;
        return Ok(buf);
    }
    if let Some(path) = raw.strip_prefix('@') {
        return std::fs::read_to_string(path)
            .map_err(|e| CliError::invalid_args(format!("failed to read '{path}': {e}")));
    }
    Ok(raw.to_string())
}

fn load_json_object(raw: &str) -> Result<Map<String, Value>, CliError> {
    let text = load_text_input(raw)?;
    let val: Value = serde_json::from_str(&text)
        .map_err(|e| CliError::invalid_args(format!("invalid JSON input: {e}")))?;
    val.as_object()
        .cloned()
        .ok_or_else(|| CliError::invalid_args("JSON input must be an object"))
}

fn load_json_array(raw: &str) -> Result<Vec<Value>, CliError> {
    let text = load_text_input(raw)?;
    let val: Value = serde_json::from_str(&text)
        .map_err(|e| CliError::invalid_args(format!("invalid JSON blocks input: {e}")))?;
    val.as_array()
        .cloned()
        .ok_or_else(|| CliError::invalid_args("blocks JSON input must be an array"))
}

fn convert_payload_locations_if_needed(
    obj: &mut Map<String, Value>,
    coord_system: CoordSystem,
) -> Result<(), CliError> {
    if coord_system == CoordSystem::Wgs84 {
        return Ok(());
    }
    for key in ["main_location", "destination_location"] {
        if let Some(Value::Object(loc)) = obj.get_mut(key) {
            convert_location_object(loc, coord_system)?;
        }
    }
    if let Some(Value::Array(backups)) = obj.get_mut("backup_locations") {
        for b in backups {
            if let Some(loc) = b.as_object_mut() {
                convert_location_object(loc, coord_system)?;
            }
        }
    }
    Ok(())
}

fn convert_location_object(
    loc: &mut Map<String, Value>,
    coord_system: CoordSystem,
) -> Result<(), CliError> {
    if let (Some(lat), Some(lng)) = (
        loc.get("lat").and_then(Value::as_f64),
        loc.get("lng").and_then(Value::as_f64),
    ) {
        let (wgs_lat, wgs_lng) = normalize_to_wgs84(lat, lng, coord_system)?;
        loc.insert("lat".into(), json!(wgs_lat));
        loc.insert("lng".into(), json!(wgs_lng));
    }
    Ok(())
}

fn resolve_payload_day_selectors(
    obj: &mut Map<String, Value>,
    days: &[TripDayDto],
) -> Result<(), CliError> {
    for key in ["day_id", "checkout_day_id"] {
        if let Some(Value::String(raw)) = obj.get(key).cloned() {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                let d = resolve_day(days, trimmed)?;
                obj.insert(key.into(), Value::String(d.id.clone()));
            }
        }
    }
    Ok(())
}

fn find_backup_index(backups: &[BackupLocation], selector: &str) -> Result<usize, CliError> {
    let trimmed = selector.trim();
    if let Some(pos) = backups.iter().position(|b| b.id == trimmed) {
        return Ok(pos);
    }
    if let Ok(one_based) = trimmed.parse::<usize>() {
        if one_based >= 1 && one_based <= backups.len() {
            return Ok(one_based - 1);
        }
    }
    Err(CliError::general(format!(
        "backup location '{selector}' not found"
    )))
}

fn find_todo_block_index(blocks: &[Value], selector: &str) -> Result<usize, CliError> {
    let trimmed = selector.trim();
    if let Some(pos) = blocks.iter().position(|b| {
        b.get("type").and_then(Value::as_str) == Some("todo")
            && b.get("id").and_then(Value::as_str) == Some(trimmed)
    }) {
        return Ok(pos);
    }
    if let Ok(one_based) = trimmed.parse::<usize>() {
        let mut todo_count = 0usize;
        for (idx, b) in blocks.iter().enumerate() {
            if b.get("type").and_then(Value::as_str) == Some("todo") {
                todo_count += 1;
                if todo_count == one_based {
                    return Ok(idx);
                }
            }
        }
    }
    Err(CliError::general(format!(
        "todo block '{selector}' not found"
    )))
}

fn text_to_doc_blocks(content: &str) -> Vec<Value> {
    let mut blocks = Vec::new();
    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let id = format!("blk_{}", &Uuid::now_v7().simple().to_string()[..10]);
        if let Some(rest) = trimmed.strip_prefix("- [x] ").or_else(|| trimmed.strip_prefix("- [X] ")) {
            blocks.push(json!({ "id": id, "type": "todo", "text": rest, "checked": true }));
        } else if let Some(rest) = trimmed.strip_prefix("- [ ] ") {
            blocks.push(json!({ "id": id, "type": "todo", "text": rest, "checked": false }));
        } else if let Some(rest) = trimmed.strip_prefix("### ") {
            blocks.push(json!({ "id": id, "type": "heading", "level": 3, "text": rest }));
        } else if let Some(rest) = trimmed.strip_prefix("## ") {
            blocks.push(json!({ "id": id, "type": "heading", "level": 2, "text": rest }));
        } else if let Some(rest) = trimmed.strip_prefix("# ") {
            blocks.push(json!({ "id": id, "type": "heading", "level": 1, "text": rest }));
        } else if let Some(rest) = trimmed.strip_prefix("- ") {
            blocks.push(json!({ "id": id, "type": "bullet", "text": rest }));
        } else if let Some(rest) = trimmed.strip_prefix("> ") {
            blocks.push(json!({ "id": id, "type": "quote", "text": rest }));
        } else if trimmed == "---" {
            blocks.push(json!({ "id": id, "type": "divider" }));
        } else {
            blocks.push(json!({ "id": id, "type": "paragraph", "text": trimmed }));
        }
    }
    blocks
}

fn format_item_day_label(item: &TripItemDto, days: &[TripDayDto]) -> String {
    let find_num = |id: &str| days.iter().find(|d| d.id == id).map(|d| d.day_number);
    match (&item.day_id, &item.checkout_day_id) {
        (Some(d1), Some(d2)) if d1 != d2 => {
            let n1 = find_num(d1).map(|n| format!("Day {n}")).unwrap_or_else(|| d1.clone());
            let n2 = find_num(d2).map(|n| format!("Day {n}")).unwrap_or_else(|| d2.clone());
            format!("{n1}–{n2}")
        }
        (Some(d1), _) => find_num(d1).map(|n| format!("Day {n}")).unwrap_or_else(|| d1.clone()),
        (None, _) => "待安排".to_string(),
    }
}

fn print_item_detail(item: &TripItemDto, days: &[TripDayDto]) {
    println!("名称: {} [{}]", item.name, item.category);
    println!("ID: {}", item.id);
    println!("排期: {}", format_item_day_label(item, days));
    if !item.planned_start_time.is_empty() || !item.planned_end_time.is_empty() {
        println!(
            "计划时间: {} - {}",
            item.planned_start_time, item.planned_end_time
        );
    }
    if let Some(loc) = &item.main_location {
        let tz = loc.timezone.as_deref().unwrap_or("-");
        println!(
            "主地点: {} ({}, {:.6}, {:.6}, tz={})",
            loc.name, loc.address, loc.lat, loc.lng, tz
        );
    }
    if let Some(dest) = &item.destination_location {
        let tz = dest.timezone.as_deref().unwrap_or("-");
        println!(
            "目的地: {} ({}, {:.6}, {:.6}, tz={})",
            dest.name, dest.address, dest.lat, dest.lng, tz
        );
    }
    if let Some(spend) = &item.estimated_spend {
        println!("预计花费: {:.2} {}", spend.amount, spend.currency);
    }
    if let Some(pc) = &item.per_capita {
        println!("参考人均: {:.2} {}", pc.amount, pc.currency);
    }
    if let Some(r) = item.rating {
        println!("评分: {:.1}", r);
    }
    if !item.backup_locations.is_empty() {
        println!("备用地点 ({}):", item.backup_locations.len());
        for bk in &item.backup_locations {
            println!("  - {} ({}) {:.6}, {:.6}", bk.name, bk.id, bk.lat, bk.lng);
        }
    }
}

fn print_doc_block(index: usize, b: &Value) {
    let btype = b.get("type").and_then(Value::as_str).unwrap_or("unknown");
    let id = b.get("id").and_then(Value::as_str).unwrap_or("-");
    let text = b.get("text").and_then(Value::as_str).unwrap_or("");
    match btype {
        "heading" => {
            let lvl = b.get("level").and_then(Value::as_u64).unwrap_or(2) as usize;
            println!("{index}. ({id}) {} {text}", "#".repeat(lvl.clamp(1, 6)));
        }
        "todo" => {
            let checked = b.get("checked").and_then(Value::as_bool).unwrap_or(false);
            let box_str = if checked { "[x]" } else { "[ ]" };
            println!("{index}. ({id}) - {box_str} {text}");
        }
        "bullet" => println!("{index}. ({id}) - {text}"),
        "numbered" => println!("{index}. ({id}) 1. {text}"),
        "quote" => println!("{index}. ({id}) > {text}"),
        "callout" => {
            let icon = b.get("icon").and_then(Value::as_str).unwrap_or("info");
            println!("{index}. ({id}) [{icon}] {text}");
        }
        "divider" => println!("{index}. ({id}) ---"),
        "image" => {
            let img = b.get("imageId").and_then(Value::as_str).unwrap_or("");
            let cap = b.get("caption").and_then(Value::as_str).unwrap_or("");
            println!("{index}. ({id}) ![{cap}](media:{img})");
        }
        _ => println!("{index}. ({id}) {text}"),
    }
}
