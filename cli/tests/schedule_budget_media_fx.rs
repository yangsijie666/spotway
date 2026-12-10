use serde_json::{json, Value};
use spotway_cli::error::ExitCode;
use std::collections::HashMap;
use std::process::Command;
use std::sync::{Arc, Mutex};
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Clone, Debug)]
struct RecordedReq {
    method: String,
    path: String,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

struct MockReply {
    status: u16,
    reason: &'static str,
    headers: Vec<(&'static str, String)>,
    body: Vec<u8>,
}

type MockHandler = Arc<dyn Fn(&RecordedReq) -> MockReply + Send + Sync + 'static>;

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
                    let reply = handler(&req);
                    let mut head = format!(
                        "HTTP/1.1 {} {}\r\nContent-Length: {}\r\nConnection: close\r\n",
                        reply.status,
                        reply.reason,
                        reply.body.len()
                    );
                    for (k, v) in &reply.headers {
                        head.push_str(&format!("{k}: {v}\r\n"));
                    }
                    head.push_str("\r\n");
                    let _ = stream.write_all(head.as_bytes()).await;
                    let _ = stream.write_all(&reply.body).await;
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
    let body = raw[header_end..header_end + content_len].to_vec();

    Some(RecordedReq {
        method,
        path,
        headers,
        body,
    })
}

fn json_reply(status: u16, reason: &'static str, body: Value) -> MockReply {
    MockReply {
        status,
        reason,
        headers: vec![("Content-Type", "application/json".to_string())],
        body: body.to_string().into_bytes(),
    }
}

fn spotway_bin() -> Command {
    Command::new(env!("CARGO_BIN_EXE_spotway"))
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn schedule_budget_media_and_fx_commands_pass_and_media_download_strips_auth() {
    let day1_id = "11111111-1111-1111-1111-111111111111";
    let day2_id = "22222222-2222-2222-2222-222222222222";
    let day3_id = "33333333-3333-3333-3333-333333333333";
    let stay_id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    let food_id = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
    let media_id = "cccccccc-cccc-cccc-cccc-cccccccccccc";
    let png_bytes = b"\x89PNG\r\n\x1a\nMOCK_IMAGE_PAYLOAD".to_vec();

    // Independent S3/R2 object-storage mock server: MUST NEVER receive Authorization header!
    let s3_bytes = png_bytes.clone();
    let s3_server = MockServer::start(Arc::new(move |req| {
        assert!(
            !req.headers.contains_key("authorization"),
            "SECURITY VIOLATION: Authorization header leaked to presigned object storage!"
        );
        assert_eq!(req.path, "/spotway-media/photo.png?sig=ok");
        MockReply {
            status: 200,
            reason: "OK",
            headers: vec![("Content-Type", "image/png".to_string())],
            body: s3_bytes.clone(),
        }
    }))
    .await;

    let presigned_url = format!("{}/spotway-media/photo.png?sig=ok", s3_server.base_url);

    let agg_data = json!({
        "trip": {
            "id": "00000000-0000-0000-0000-000000000001",
            "title": "Osaka",
            "budget_currency": "CNY",
            "budget_amount": 4000.0,
            "start_date": "2026-11-01",
            "version": 2
        },
        "days": [
            { "id": day1_id, "day_number": 1, "theme_title": "Arrive" },
            { "id": day2_id, "day_number": 2, "theme_title": "Namba" },
            { "id": day3_id, "day_number": 3, "theme_title": "Depart" }
        ],
        "items": [
            {
                "id": stay_id,
                "category": "stay",
                "name": "Swissotel",
                "day_id": day1_id,
                "checkout_day_id": day3_id,
                "main_location": { "name": "Swissotel", "address": "Namba", "lat": 34.664, "lng": 135.501, "timezone": "Asia/Tokyo" },
                "open_slots": [],
                "closed_days": [],
                "policy_check_in_time": "15:00",
                "policy_check_out_time": "11:00",
                "planned_start_time": "14:00",
                "planned_end_time": "10:00",
                "estimated_spend": { "amount": 20000.0, "currency": "JPY", "stay_mode": "total" },
                "backup_locations": [],
                "cover_media_id": media_id,
                "content_blocks": [],
                "version": 4
            },
            {
                "id": food_id,
                "category": "food",
                "name": "Takoyaki Stand",
                "day_id": day1_id,
                "main_location": null,
                "open_slots": [],
                "closed_days": [0],
                "planned_start_time": "18:00",
                "planned_end_time": "19:00",
                "per_capita": { "amount": 50000.0, "currency": "JPY" },
                "estimated_spend": { "amount": 200.0, "currency": "CNY" },
                "backup_locations": [],
                "content_blocks": [],
                "version": 2
            }
        ],
        "media_urls": {
            media_id: presigned_url.clone()
        }
    });

    let api_server = MockServer::start(Arc::new(move |req| {
        assert_eq!(
            req.headers.get("authorization").map(String::as_str),
            Some("Bearer spw_secret_bearer")
        );
        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/api/v1/trip") => {
                json_reply(200, "OK", json!({ "code": 0, "msg": "", "data": agg_data }))
            }
            ("GET", "/api/v1/fx-rates") => json_reply(
                200,
                "OK",
                json!({
                    "code": 0,
                    "msg": "",
                    "data": { "rates_to_cny": { "CNY": 1.0, "JPY": 0.05, "USD": 7.2 } }
                }),
            ),
            ("POST", "/api/v1/trip/items/batch-schedule") => {
                let body: Value = serde_json::from_slice(&req.body).unwrap();
                let ids = body["item_ids"].as_array().unwrap();
                let affected: Vec<Value> = ids
                    .iter()
                    .map(|id| {
                        json!({
                            "id": id,
                            "day_id": body["target_day_id"],
                            "version": 9
                        })
                    })
                    .collect();
                json_reply(
                    200,
                    "OK",
                    json!({ "code": 0, "msg": "", "data": { "affected_items": affected } }),
                )
            }
            ("POST", "/api/v1/media") => {
                let ct = req.headers.get("content-type").cloned().unwrap_or_default();
                assert!(ct.starts_with("multipart/form-data"));
                assert!(req.body.windows(4).any(|w| w == b"\x89PNG"));
                json_reply(
                    201,
                    "Created",
                    json!({
                        "code": 0,
                        "msg": "",
                        "data": {
                            "id": media_id,
                            "url": presigned_url,
                            "mime_type": "image/png",
                            "size_bytes": 26
                        }
                    }),
                )
            }
            ("GET", p) if p == format!("/api/v1/media/{media_id}") => MockReply {
                status: 302,
                reason: "Found",
                headers: vec![("Location", presigned_url.clone())],
                body: Vec::new(),
            },
            _ => json_reply(
                404,
                "Not Found",
                json!({ "code": 30001, "msg": "not found" }),
            ),
        }
    }))
    .await;

    // 1. schedule show --json
    let out = spotway_bin()
        .args(["--server", &api_server.base_url, "--json", "schedule", "show"])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let sched: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(sched["days"].as_array().unwrap().len(), 3);
    assert_eq!(sched["days"][2]["entries"][0]["stay_role"], "checkout");
    assert_eq!(sched["days"][2]["entries"][0]["counts_budget_on_day"], false);

    // 2. schedule check --json (early_checkin + closed_day + unlocated)
    let out = spotway_bin()
        .args(["--server", &api_server.base_url, "--json", "schedule", "check"])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success());
    let chk: Value = serde_json::from_slice(&out.stdout).unwrap();
    let kinds: Vec<&str> = chk["issues"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["kind"].as_str().unwrap())
        .collect();
    assert!(kinds.contains(&"early_checkin"));
    assert!(kinds.contains(&"closed_day"));
    assert!(kinds.contains(&"unlocated"));

    // 3. schedule assign & unassign via batch-schedule
    let out = spotway_bin()
        .args([
            "--server",
            &api_server.base_url,
            "--json",
            "schedule",
            "assign",
            "Day 2",
            food_id,
        ])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success());
    let assigned: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(assigned["affected_items"][0]["day_id"], day2_id);

    let out = spotway_bin()
        .args([
            "--server",
            &api_server.base_url,
            "--json",
            "schedule",
            "unassign",
            food_id,
        ])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success());

    // 4. budget summary --currency CNY --json (20000*0.05 + 200 = 1200; checkout day = 0)
    let out = spotway_bin()
        .args([
            "--server",
            &api_server.base_url,
            "--json",
            "budget",
            "summary",
            "--currency",
            "CNY",
        ])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success());
    let b: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(b["total_spent"], 1200.0);
    assert_eq!(b["by_day"][0]["amount"], 700.0);
    assert_eq!(b["by_day"][1]["amount"], 500.0);
    assert_eq!(b["by_day"][2]["amount"], 0.0);

    // 5. media upload: 10 MiB pre-check rejects oversized file BEFORE network request
    let tmp = TempDir::new().unwrap();
    let huge_path = tmp.path().join("huge.png");
    std::fs::write(&huge_path, vec![0u8; 10 * 1024 * 1024 + 1]).unwrap();
    let out = spotway_bin()
        .args([
            "--server",
            &api_server.base_url,
            "media",
            "upload",
            huge_path.to_str().unwrap(),
        ])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(ExitCode::InvalidArgs as i32));
    assert!(!api_server.requests().iter().any(|r| r.path == "/api/v1/media"));

    // Valid media upload
    let img_path = tmp.path().join("sample.png");
    std::fs::write(&img_path, &png_bytes).unwrap();
    let out = spotway_bin()
        .args([
            "--server",
            &api_server.base_url,
            "--json",
            "media",
            "upload",
            img_path.to_str().unwrap(),
        ])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let up: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(up["id"], media_id);

    // 6. media list, media url, media download (asserts S3 got NO Authorization!)
    let out = spotway_bin()
        .args(["--server", &api_server.base_url, "--json", "media", "list"])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success());

    let out = spotway_bin()
        .args(["--server", &api_server.base_url, "--json", "media", "url", media_id])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success());

    let dl_path = tmp.path().join("downloaded.png");
    let out = spotway_bin()
        .args([
            "--server",
            &api_server.base_url,
            "--json",
            "media",
            "download",
            media_id,
            "--output",
            dl_path.to_str().unwrap(),
        ])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    assert_eq!(std::fs::read(&dl_path).unwrap(), png_bytes);
    assert_eq!(s3_server.requests().len(), 1);
    assert!(!s3_server.requests()[0].headers.contains_key("authorization"));

    // 7. fx rates & fx convert
    let out = spotway_bin()
        .args(["--server", &api_server.base_url, "--json", "fx", "rates"])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success());

    let out = spotway_bin()
        .args([
            "--server",
            &api_server.base_url,
            "--json",
            "fx",
            "convert",
            "10000",
            "--from",
            "JPY",
            "--to",
            "CNY",
        ])
        .env("SPOTWAY_TOKEN", "spw_secret_bearer")
        .output()
        .unwrap();
    assert!(out.status.success());
    let fx: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(fx["converted_amount"], 500.0);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn schedule_show_orders_created_at_desc_items_chronologically() {
    let day1_id = "11111111-1111-1111-1111-111111111111";
    let agg_data = json!({
        "trip": {
            "id": "00000000-0000-0000-0000-000000000001",
            "title": "Tokyo",
            "budget_currency": "JPY",
            "budget_amount": 50000.0,
            "start_date": "2026-11-01",
            "version": 1
        },
        "days": [
            { "id": day1_id, "day_number": 1, "theme_title": "Day 1" }
        ],
        // Simulate real Go backend ORDER BY created_at DESC (dinner created last -> returned first)
        "items": [
            {
                "id": "33333333-3333-3333-3333-333333333333",
                "category": "food",
                "name": "Dinner",
                "day_id": day1_id,
                "planned_start_time": "19:00",
                "planned_end_time": "20:30",
                "main_location": { "name": "Dinner", "address": "", "lat": 35.67, "lng": 139.70, "timezone": "Asia/Tokyo" },
                "open_slots": [], "closed_days": [], "backup_locations": [], "content_blocks": [], "version": 1
            },
            {
                "id": "44444444-4444-4444-4444-444444444444",
                "category": "shopping",
                "name": "Untimed Shop",
                "day_id": day1_id,
                "planned_start_time": "",
                "planned_end_time": "",
                "main_location": { "name": "Shop", "address": "", "lat": 35.67, "lng": 139.70, "timezone": "Asia/Tokyo" },
                "open_slots": [], "closed_days": [], "backup_locations": [], "content_blocks": [], "version": 1
            },
            {
                "id": "22222222-2222-2222-2222-222222222222",
                "category": "attraction",
                "name": "Lunch Spot",
                "day_id": day1_id,
                "planned_start_time": "12:00",
                "planned_end_time": "13:30",
                "main_location": { "name": "Lunch", "address": "", "lat": 35.67, "lng": 139.70, "timezone": "Asia/Tokyo" },
                "open_slots": [], "closed_days": [], "backup_locations": [], "content_blocks": [], "version": 1
            },
            {
                "id": "11111111-2222-3333-4444-555555555555",
                "category": "food",
                "name": "Breakfast",
                "day_id": day1_id,
                "planned_start_time": "09:00",
                "planned_end_time": "10:00",
                "main_location": { "name": "Breakfast", "address": "", "lat": 35.67, "lng": 139.70, "timezone": "Asia/Tokyo" },
                "open_slots": [], "closed_days": [], "backup_locations": [], "content_blocks": [], "version": 1
            }
        ],
        "media_urls": {}
    });

    let api_server = MockServer::start(Arc::new(move |_req| {
        json_reply(200, "OK", json!({ "code": 0, "msg": "", "data": agg_data }))
    }))
    .await;

    let out = spotway_bin()
        .args(["--server", &api_server.base_url, "--json", "schedule", "show"])
        .env("SPOTWAY_TOKEN", "spw_tok")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let sched: Value = serde_json::from_slice(&out.stdout).unwrap();
    let names: Vec<&str> = sched["days"][0]["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, vec!["Breakfast", "Lunch Spot", "Dinner", "Untimed Shop"]);
}
