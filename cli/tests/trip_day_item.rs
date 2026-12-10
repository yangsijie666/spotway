use clap::Parser;
use serde_json::{json, Value};
use spotway_cli::cli::Cli;
use std::collections::HashMap;
use std::process::Command;
use std::sync::{Arc, Mutex};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Clone, Debug)]
struct RecordedReq {
    method: String,
    path: String,
    body: String,
}

type MockHandler =
    Arc<dyn Fn(&RecordedReq) -> (u16, &'static str, String) + Send + Sync + 'static>;

struct MockServer {
    base_url: String,
    recorded: Arc<Mutex<Vec<RecordedReq>>>,
    _handle: tokio::task::JoinHandle<()>,
}

impl MockServer {
    async fn start(handler: MockHandler) -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind mock");
        let port = listener.local_addr().unwrap().port();
        let recorded = Arc::new(Mutex::new(Vec::new()));
        let rec_clone = Arc::clone(&recorded);

        let handle = tokio::spawn(async move {
            loop {
                let Ok((mut stream, _)) = listener.accept().await else {
                    break;
                };
                let handler = Arc::clone(&handler);
                let rec_clone = Arc::clone(&rec_clone);
                tokio::spawn(async move {
                    let Some(req) = read_http_request(&mut stream).await else {
                        return;
                    };
                    rec_clone.lock().unwrap().push(req.clone());
                    let (status, reason, body) = handler(&req);
                    let resp = format!(
                        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = stream.write_all(resp.as_bytes()).await;
                    let _ = stream.flush().await;
                });
            }
        });

        Self {
            base_url: format!("http://127.0.0.1:{port}"),
            recorded,
            _handle: handle,
        }
    }

    fn requests(&self) -> Vec<RecordedReq> {
        self.recorded.lock().unwrap().clone()
    }
}

async fn read_http_request(stream: &mut tokio::net::TcpStream) -> Option<RecordedReq> {
    let mut raw = Vec::new();
    let mut chunk = [0u8; 4096];
    let header_end;
    loop {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            return None;
        }
        raw.extend_from_slice(&chunk[..n]);
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = pos + 4;
            break;
        }
    }

    let head_str = String::from_utf8_lossy(&raw[..header_end - 4]);
    let mut lines = head_str.lines();
    let first = lines.next()?;
    let mut parts = first.split_whitespace();
    let method = parts.next()?.to_string();
    let path = parts.next()?.to_string();

    let mut headers = HashMap::new();
    let mut content_len: usize = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim().to_string();
            if key == "content-length" {
                content_len = val.parse().unwrap_or(0);
            }
            headers.insert(key, val);
        }
    }

    while raw.len() < header_end + content_len {
        let n = stream.read(&mut chunk).await.ok()?;
        if n == 0 {
            break;
        }
        raw.extend_from_slice(&chunk[..n]);
    }
    let body = String::from_utf8_lossy(&raw[header_end..header_end + content_len]).to_string();
    let _ = headers;

    Some(RecordedReq { method, path, body })
}

fn spotway_bin() -> Command {
    Command::new(env!("CARGO_BIN_EXE_spotway"))
}

#[test]
fn cli_excludes_trip_export_place_and_version_flags() {
    assert!(Cli::try_parse_from(["spotway", "trip", "export"]).is_err());
    assert!(Cli::try_parse_from(["spotway", "place", "search", "tokyo"]).is_err());
    assert!(Cli::try_parse_from(["spotway", "trip", "update", "--version", "2", "--title", "x"]).is_err());
    assert!(Cli::try_parse_from(["spotway", "item", "update", "id1", "--version", "2", "--name", "x"]).is_err());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn trip_day_item_backup_and_doc_commands_work_with_silent_version_and_gcj02() {
    let day1_id = "11111111-1111-1111-1111-111111111111";
    let day2_id = "22222222-2222-2222-2222-222222222222";
    let day3_id = "33333333-3333-3333-3333-333333333333";
    let food_item_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";

    let aggregate = json!({
        "trip": {
            "id": "00000000-0000-0000-0000-000000000001",
            "title": "Tokyo Autumn",
            "budget_currency": "JPY",
            "budget_amount": 150000.0,
            "start_date": "2026-11-01",
            "version": 5
        },
        "days": [
            { "id": day1_id, "day_number": 1, "theme_title": "Arrive" },
            { "id": day2_id, "day_number": 2, "theme_title": "Asakusa" }
        ],
        "items": [
            {
                "id": food_item_id,
                "category": "food",
                "name": "Ichiran Main",
                "day_id": day1_id,
                "checkout_day_id": null,
                "main_location": {
                    "name": "Ichiran Shibuya",
                    "address": "Shibuya-ku",
                    "lat": 35.6612,
                    "lng": 139.7010,
                    "provider": "google",
                    "place_id": "g_main",
                    "timezone": "Asia/Tokyo"
                },
                "destination_location": null,
                "open_slots": [{ "start": "11:00", "end": "23:00" }],
                "closed_days": [2],
                "policy_check_in_time": "",
                "policy_check_out_time": "",
                "planned_start_time": "12:00",
                "planned_end_time": "13:00",
                "suggested_duration_min": 60,
                "rating": 4.2,
                "per_capita": { "amount": 1200.0, "currency": "JPY" },
                "estimated_spend": { "amount": 2400.0, "currency": "JPY" },
                "backup_locations": [
                    {
                        "id": "bk_alt12345",
                        "name": "Ichiran Shinjuku",
                        "address": "Shinjuku-ku",
                        "lat": 35.6905,
                        "lng": 139.7034,
                        "provider": "google",
                        "place_id": "g_alt",
                        "open_slots": [{ "start": "10:00", "end": "22:00" }],
                        "closed_days": [3],
                        "rating": 4.7
                    }
                ],
                "cover_media_id": null,
                "content_blocks": [
                    { "id": "blk_todo1", "type": "todo", "text": "Reserve counter seat", "checked": false }
                ],
                "version": 3,
                "created_at": "2026-10-01T00:00:00Z",
                "updated_at": "2026-10-01T00:00:00Z"
            }
        ],
        "media_urls": {}
    });

    let agg_clone = aggregate.clone();
    let server = MockServer::start(Arc::new(move |req| {
        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/api/v1/trip") => (
                200,
                "OK",
                json!({ "code": 0, "msg": "", "data": agg_clone }).to_string(),
            ),
            ("PATCH", "/api/v1/trip") => {
                let body: Value = serde_json::from_str(&req.body).unwrap();
                assert_eq!(body["version"], 5, "must silently include trip version=5");
                let days = if body.get("days_count") == Some(&json!(3)) {
                    json!([
                        { "id": day1_id, "day_number": 1, "theme_title": "Arrive" },
                        { "id": day2_id, "day_number": 2, "theme_title": "Asakusa" },
                        { "id": day3_id, "day_number": 3, "theme_title": "" }
                    ])
                } else {
                    agg_clone["days"].clone()
                };
                (
                    200,
                    "OK",
                    json!({
                        "code": 0,
                        "msg": "",
                        "data": {
                            "trip": {
                                "id": "00000000-0000-0000-0000-000000000001",
                                "title": body.get("title").and_then(Value::as_str).unwrap_or("Tokyo Autumn"),
                                "budget_currency": "JPY",
                                "budget_amount": 150000.0,
                                "start_date": "2026-11-01",
                                "version": 6
                            },
                            "days": days,
                            "affected_items": []
                        }
                    })
                    .to_string(),
                )
            }
            ("PATCH", p) if p == format!("/api/v1/trip/days/{day3_id}") => {
                let body: Value = serde_json::from_str(&req.body).unwrap();
                (
                    200,
                    "OK",
                    json!({
                        "code": 0,
                        "msg": "",
                        "data": {
                            "id": day3_id,
                            "day_number": 3,
                            "theme_title": body["theme_title"]
                        }
                    })
                    .to_string(),
                )
            }
            ("DELETE", p) if p == format!("/api/v1/trip/days/{day2_id}") => (
                200,
                "OK",
                json!({
                    "code": 0,
                    "msg": "",
                    "data": {
                        "deleted_day_id": day2_id,
                        "affected_items": [],
                        "days": [{ "id": day1_id, "day_number": 1, "theme_title": "Arrive" }]
                    }
                })
                .to_string(),
            ),
            ("POST", "/api/v1/trip/items") => {
                let mut body: Value = serde_json::from_str(&req.body).unwrap();
                let obj = body.as_object_mut().unwrap();
                obj.insert("id".into(), json!("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"));
                obj.insert("version".into(), json!(1));
                obj.insert("created_at".into(), json!("2026-12-10T00:00:00Z"));
                obj.insert("updated_at".into(), json!("2026-12-10T00:00:00Z"));
                (
                    201,
                    "Created",
                    json!({ "code": 0, "msg": "", "data": body }).to_string(),
                )
            }
            ("PATCH", p) if p == format!("/api/v1/trip/items/{food_item_id}") => {
                let body: Value = serde_json::from_str(&req.body).unwrap();
                assert_eq!(body["version"], 3, "must silently include item version=3");
                let mut merged = agg_clone["items"][0].clone();
                for (k, v) in body.as_object().unwrap() {
                    merged[k] = v.clone();
                }
                merged["version"] = json!(4);
                (
                    200,
                    "OK",
                    json!({ "code": 0, "msg": "", "data": merged }).to_string(),
                )
            }
            _ => (
                404,
                "Not Found",
                json!({ "code": 30001, "msg": "not found" }).to_string(),
            ),
        }
    }))
    .await;

    // 1. trip show --json (never exposes version)
    let out = spotway_bin()
        .args(["--server", &server.base_url, "--json", "trip", "show"])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let stdout = String::from_utf8(out.stdout).unwrap();
    assert!(!stdout.contains("\"version\""), "trip JSON must never expose version");
    let v: Value = serde_json::from_str(&stdout).unwrap();
    assert_eq!(v["trip"]["title"], "Tokyo Autumn");
    assert_eq!(v["days_count"], 2);

    // 2. trip update (silently fetches version=5)
    let out = spotway_bin()
        .args([
            "--server",
            &server.base_url,
            "--json",
            "trip",
            "update",
            "--title",
            "Kyoto Winter",
        ])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let stdout = String::from_utf8(out.stdout).unwrap();
    assert!(!stdout.contains("\"version\""));
    let v: Value = serde_json::from_str(&stdout).unwrap();
    assert_eq!(v["trip"]["title"], "Kyoto Winter");

    // 3. day add --theme "Ginza" & day delete "Day 2"
    let out = spotway_bin()
        .args(["--server", &server.base_url, "--json", "day", "add", "--theme", "Ginza"])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let v: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(v["day_number"], 3);
    assert_eq!(v["theme_title"], "Ginza");

    let out = spotway_bin()
        .args(["--server", &server.base_url, "--json", "day", "delete", "Day 2"])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success());

    // 4. item create with GCJ-02 coordinates in Shanghai -> auto-converted to WGS-84!
    let out = spotway_bin()
        .args([
            "--server",
            &server.base_url,
            "--json",
            "item",
            "create",
            "--category",
            "attraction",
            "--name",
            "Oriental Pearl",
            "--day",
            "Day 1",
            "--coord-system",
            "gcj02",
            "--lat",
            "31.239693",
            "--lng",
            "121.499755",
            "--location-name",
            "东方明珠",
        ])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let created: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(created["day_id"], day1_id);
    let sent_lat = created["main_location"]["lat"].as_f64().unwrap();
    let sent_lng = created["main_location"]["lng"].as_f64().unwrap();
    assert!(
        (sent_lat - 31.239693).abs() > 0.001 || (sent_lng - 121.499755).abs() > 0.002,
        "Mainland China GCJ-02 coords must be converted to WGS-84 before POST"
    );

    // 5. item backup swap -> whole-package swap of location + open_slots + closed_days + rating!
    let out = spotway_bin()
        .args([
            "--server",
            &server.base_url,
            "--json",
            "item",
            "backup",
            "swap",
            food_item_id,
            "bk_alt12345",
        ])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let swapped: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(swapped["main_location"]["name"], "Ichiran Shinjuku");
    assert_eq!(swapped["rating"], 4.7);
    assert_eq!(swapped["closed_days"], json!([3]));
    assert_eq!(swapped["open_slots"][0]["start"], "10:00");
    assert_eq!(swapped["backup_locations"][0]["name"], "Ichiran Shibuya");
    assert_eq!(swapped["backup_locations"][0]["rating"], 4.2);
    assert_eq!(swapped["backup_locations"][0]["closed_days"], json!([2]));

    // 6. item doc toggle-todo -> flips checked from false to true with silent version
    let out = spotway_bin()
        .args([
            "--server",
            &server.base_url,
            "--json",
            "item",
            "doc",
            "toggle-todo",
            food_item_id,
            "blk_todo1",
        ])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let doc_res: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(doc_res["checked"], true);
    assert_eq!(doc_res["content_blocks"][0]["checked"], true);

    assert!(server.requests().iter().any(|r| r.method == "POST" && r.path == "/api/v1/trip/items"));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn item_update_preserves_existing_spend_and_per_capita_currencies_and_validates_currency_flags() {
    let day1_id = "11111111-1111-1111-1111-111111111111";
    let item_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    let stay_id = "cccccccc-cccc-cccc-cccc-cccccccccccc";

    let aggregate = json!({
        "trip": {
            "id": "00000000-0000-0000-0000-000000000001",
            "title": "Japan Trip",
            "budget_currency": "JPY",
            "budget_amount": 200000.0,
            "start_date": "2026-11-01",
            "version": 1
        },
        "days": [
            { "id": day1_id, "day_number": 1, "theme_title": "Day 1" }
        ],
        "items": [
            {
                "id": item_id,
                "category": "food",
                "name": "Steak House",
                "day_id": day1_id,
                "main_location": null,
                "destination_location": null,
                "open_slots": [],
                "closed_days": [],
                "policy_check_in_time": "",
                "policy_check_out_time": "",
                "planned_start_time": "",
                "planned_end_time": "",
                "per_capita": { "amount": 50.0, "currency": "USD" },
                "estimated_spend": { "amount": 100.0, "currency": "USD" },
                "backup_locations": [],
                "cover_media_id": null,
                "content_blocks": [],
                "version": 2
            },
            {
                "id": stay_id,
                "category": "stay",
                "name": "Park Hyatt",
                "day_id": day1_id,
                "main_location": null,
                "destination_location": null,
                "open_slots": [],
                "closed_days": [],
                "policy_check_in_time": "",
                "policy_check_out_time": "",
                "planned_start_time": "",
                "planned_end_time": "",
                "estimated_spend": {
                    "amount": 350.0,
                    "currency": "USD",
                    "stay_mode": "nightly",
                    "nightly_amounts": [150.0, 200.0]
                },
                "backup_locations": [],
                "cover_media_id": null,
                "content_blocks": [],
                "version": 4
            }
        ],
        "media_urls": {}
    });

    let agg_clone = aggregate.clone();
    let server = MockServer::start(Arc::new(move |req| {
        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/api/v1/trip") => (
                200,
                "OK",
                json!({ "code": 0, "msg": "", "data": agg_clone }).to_string(),
            ),
            ("PATCH", p) if p == format!("/api/v1/trip/items/{item_id}") => {
                let body: Value = serde_json::from_str(&req.body).unwrap();
                let mut merged = agg_clone["items"][0].clone();
                for (k, v) in body.as_object().unwrap() {
                    merged[k] = v.clone();
                }
                (200, "OK", json!({ "code": 0, "msg": "", "data": merged }).to_string())
            }
            ("PATCH", p) if p == format!("/api/v1/trip/items/{stay_id}") => {
                let body: Value = serde_json::from_str(&req.body).unwrap();
                let mut merged = agg_clone["items"][1].clone();
                for (k, v) in body.as_object().unwrap() {
                    merged[k] = v.clone();
                }
                (200, "OK", json!({ "code": 0, "msg": "", "data": merged }).to_string())
            }
            _ => (404, "Not Found", json!({ "code": 30001, "msg": "not found" }).to_string()),
        }
    }))
    .await;

    // 1. Updating ONLY --spend-amount on a USD item (in a JPY trip) MUST keep USD (not JPY!)
    let out = spotway_bin()
        .args([
            "--server", &server.base_url, "--json",
            "item", "update", item_id, "--spend-amount", "120",
        ])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let updated: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(updated["estimated_spend"]["amount"], 120.0);
    assert_eq!(updated["estimated_spend"]["currency"], "USD");

    // 2. Updating ONLY --spend-currency preserves existing amount
    let out = spotway_bin()
        .args([
            "--server", &server.base_url, "--json",
            "item", "update", item_id, "--spend-currency", "EUR",
        ])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let updated: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(updated["estimated_spend"]["amount"], 100.0);
    assert_eq!(updated["estimated_spend"]["currency"], "EUR");

    // 3. Updating ONLY --per-capita-amount preserves USD; ONLY --per-capita-currency preserves 50
    let out = spotway_bin()
        .args([
            "--server", &server.base_url, "--json",
            "item", "update", item_id, "--per-capita-amount", "65",
        ])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let updated: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(updated["per_capita"]["amount"], 65.0);
    assert_eq!(updated["per_capita"]["currency"], "USD");

    let out = spotway_bin()
        .args([
            "--server", &server.base_url, "--json",
            "item", "update", item_id, "--per-capita-currency", "CNY",
        ])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let updated: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(updated["per_capita"]["amount"], 50.0);
    assert_eq!(updated["per_capita"]["currency"], "CNY");

    // 4. Updating ONLY --spend-currency on a nightly stay preserves stay_mode=nightly and nightly_amounts
    let out = spotway_bin()
        .args([
            "--server", &server.base_url, "--json",
            "item", "update", stay_id, "--spend-currency", "EUR",
        ])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let updated: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(updated["estimated_spend"]["currency"], "EUR");
    assert_eq!(updated["estimated_spend"]["stay_mode"], "nightly");
    assert_eq!(updated["estimated_spend"]["nightly_amounts"], json!([150.0, 200.0]));
    assert_eq!(updated["estimated_spend"]["amount"], 350.0);

    // 5. Creating an item with --spend-currency but no amount must fail with exit code 2 (not silently ignore)
    let out = spotway_bin()
        .args([
            "--server", &server.base_url,
            "item", "create", "--category", "food", "--name", "Orphan Cur", "--spend-currency", "USD",
        ])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(2));
}
