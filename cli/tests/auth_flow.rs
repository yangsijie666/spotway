use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use clap::Parser;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use spotway_cli::api::ApiClient;
use spotway_cli::auth::login::{run_login_flow, LoginOptions};
use spotway_cli::cli::Cli;
use spotway_cli::credentials::{CredentialStore, StoredCredentials};
use spotway_cli::error::ExitCode;
use std::collections::HashMap;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

#[derive(Clone, Debug)]
struct RecordedReq {
    method: String,
    path: String,
    headers: HashMap<String, String>,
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
                    let req = match read_http_request(&mut stream).await {
                        Some(r) => r,
                        None => return,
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

    Some(RecordedReq {
        method,
        path,
        headers,
        body,
    })
}

fn spotway_bin() -> Command {
    Command::new(env!("CARGO_BIN_EXE_spotway"))
}

#[test]
fn cli_rejects_removed_auth_redeem_command() {
    let parsed = Cli::try_parse_from(["spotway", "auth", "redeem", "ABCD-1234"]);
    assert!(
        parsed.is_err(),
        "auth redeem must not exist in spotway CLI"
    );
}

#[tokio::test]
async fn login_flow_completes_pkce_s256_ignores_favicon_and_writes_0600_credentials() {
    let saved_challenge: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let saved_state: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

    let sc = Arc::clone(&saved_challenge);
    let ss = Arc::clone(&saved_state);

    let server = MockServer::start(Arc::new(move |req| match (req.method.as_str(), req.path.as_str()) {
        ("POST", "/api/v1/auth/cli/start") => {
            let payload: Value = serde_json::from_str(&req.body).unwrap();
            assert_eq!(payload["code_challenge_method"], "S256");
            assert_eq!(payload["device_name"], "Alice's <Mac>");
            *sc.lock().unwrap() = Some(payload["code_challenge"].as_str().unwrap().to_string());
            *ss.lock().unwrap() = Some(payload["state"].as_str().unwrap().to_string());
            (
                201,
                "Created",
                json!({
                    "code": 0,
                    "message": "ok",
                    "data": {
                        "request_id": "req_live_123",
                        "user_code": "K7P4-M9Q2",
                        "authorize_url": "https://spotway.app/cli-auth?req=req_live_123",
                        "expires_at": "2026-12-10T20:25:00Z"
                    }
                })
                .to_string(),
            )
        }
        ("POST", "/api/v1/auth/cli/token") => {
            let payload: Value = serde_json::from_str(&req.body).unwrap();
            assert_eq!(payload["request_id"], "req_live_123");
            assert_eq!(payload["code"], "auth_code_xyz");
            let verifier = payload["code_verifier"].as_str().unwrap();
            let computed = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
            assert_eq!(
                Some(computed),
                *sc.lock().unwrap(),
                "PKCE S256 verifier must match stored challenge"
            );
            (
                200,
                "OK",
                json!({
                    "code": 0,
                    "message": "ok",
                    "data": {
                        "access_token": "spw_secret_token_never_echo",
                        "session": {
                            "id": "11111111-2222-3333-4444-555555555555",
                            "device_name": "Alice's <Mac>",
                            "created_at": "2026-12-10T20:15:00Z",
                            "last_used_at": "2026-12-10T20:15:00Z",
                            "expires_at": "2027-03-10T20:15:00Z",
                            "is_current": true
                        },
                        "user": {
                            "id": "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
                            "display_name": "Lin <Traveler>",
                            "email": "lin@spotway.dev",
                            "avatar_url": "",
                            "access_status": "active"
                        }
                    }
                })
                .to_string(),
            )
        }
        _ => (404, "Not Found", json!({"code": 30001, "message": "not found"}).to_string()),
    }))
    .await;

    let tmp = TempDir::new().unwrap();
    let store = CredentialStore::from_dir(tmp.path().to_path_buf());
    let api = ApiClient::new(&server.base_url, None).unwrap();

    let (cb_tx, cb_rx) = tokio::sync::oneshot::channel::<String>();
    let cb_tx = Arc::new(Mutex::new(Some(cb_tx)));

    let login_task = tokio::spawn({
        let store_dir = tmp.path().to_path_buf();
        let base_url = server.base_url.clone();
        async move {
            let api = ApiClient::new(&base_url, None).unwrap();
            let store = CredentialStore::from_dir(store_dir);
            run_login_flow(
                &api,
                &store,
                LoginOptions {
                    device_name: Some("Alice's <Mac>".to_string()),
                    open_browser: false,
                    timeout: Duration::from_secs(5),
                },
                |start, cb_url| {
                    assert_eq!(start.user_code, "K7P4-M9Q2");
                    if let Some(tx) = cb_tx.lock().unwrap().take() {
                        let _ = tx.send(cb_url.to_string());
                    }
                },
            )
            .await
        }
    });

    let callback_url = cb_rx.await.unwrap();
    let http_client = reqwest::Client::new();

    // 1. Browser probing /favicon.ico must be ignored with 404 without terminating login
    let favicon_url = callback_url.replace("/callback", "/favicon.ico");
    let fav_resp = http_client.get(&favicon_url).send().await.unwrap();
    assert_eq!(fav_resp.status(), 404);

    // 2. Real callback with matching state & code
    let state = saved_state.lock().unwrap().clone().unwrap();
    let ok_resp = http_client
        .get(format!("{callback_url}?code=auth_code_xyz&state={state}"))
        .send()
        .await
        .unwrap();
    assert_eq!(ok_resp.status(), 200);
    let html = ok_resp.text().await.unwrap();
    assert!(html.contains("SpotWay CLI 已登录"));
    assert!(html.contains("Lin &lt;Traveler&gt;"));
    assert!(html.contains("Alice&#39;s &lt;Mac&gt;"));
    assert!(!html.contains("<Traveler>"));
    assert!(!html.contains("spw_secret_token_never_echo"));

    let out = login_task.await.unwrap().expect("login succeeds");
    assert_eq!(out.user.email, "lin@spotway.dev");
    assert_eq!(
        store.resolve_token(&server.base_url, None).unwrap(),
        "spw_secret_token_never_echo"
    );

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(store.path())
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600);
    }

    let _ = api;
}

#[tokio::test]
async fn login_flow_rejects_tampered_state_with_failure_receipt_and_no_credentials() {
    let server = MockServer::start(Arc::new(move |req| match (req.method.as_str(), req.path.as_str()) {
        ("POST", "/api/v1/auth/cli/start") => (
            201,
            "Created",
            json!({
                "code": 0,
                "message": "ok",
                "data": {
                    "request_id": "req_tamper",
                    "user_code": "A1B2-C3D4",
                    "authorize_url": "https://spotway.app/cli-auth?req=req_tamper",
                    "expires_at": "2026-12-10T20:25:00Z"
                }
            })
            .to_string(),
        ),
        _ => panic!("unexpected call: {} {}", req.method, req.path),
    }))
    .await;

    let tmp = TempDir::new().unwrap();
    let (cb_tx, cb_rx) = tokio::sync::oneshot::channel::<String>();
    let cb_tx = Arc::new(Mutex::new(Some(cb_tx)));

    let login_task = tokio::spawn({
        let store_dir = tmp.path().to_path_buf();
        let base_url = server.base_url.clone();
        async move {
            let api = ApiClient::new(&base_url, None).unwrap();
            let store = CredentialStore::from_dir(store_dir);
            run_login_flow(
                &api,
                &store,
                LoginOptions {
                    device_name: None,
                    open_browser: false,
                    timeout: Duration::from_secs(5),
                },
                |_start, cb_url| {
                    if let Some(tx) = cb_tx.lock().unwrap().take() {
                        let _ = tx.send(cb_url.to_string());
                    }
                },
            )
            .await
        }
    });

    let callback_url = cb_rx.await.unwrap();
    let resp = reqwest::Client::new()
        .get(format!("{callback_url}?code=stolen&state=tampered_state"))
        .send()
        .await
        .unwrap();
    assert_eq!(resp.status(), 400);
    let html = resp.text().await.unwrap();
    assert!(html.contains("本地授权未完成"));
    assert!(html.contains("spotway auth login"));

    let err = login_task.await.unwrap().expect_err("must reject tampered state");
    assert_eq!(err.exit_code, ExitCode::GeneralError);
    let store = CredentialStore::from_dir(tmp.path().to_path_buf());
    assert!(!store.path().exists());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn auth_status_me_sessions_and_logout_preserve_creds_on_5xx() {
    let mode = Arc::new(Mutex::new("ok"));
    let mode_clone = Arc::clone(&mode);

    let server = MockServer::start(Arc::new(move |req| {
        let cur_mode = *mode_clone.lock().unwrap();
        if cur_mode == "500" {
            return (
                500,
                "Internal Server Error",
                json!({"code": 50001, "message": "temporary database outage"}).to_string(),
            );
        }
        if cur_mode == "401" {
            return (
                401,
                "Unauthorized",
                json!({"code": 20001, "message": "unauthorized"}).to_string(),
            );
        }

        assert_eq!(
            req.headers.get("authorization").map(String::as_str),
            Some("Bearer spw_test_token_abc")
        );

        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/api/v1/auth/me") => (
                200,
                "OK",
                json!({
                    "code": 0,
                    "message": "ok",
                    "data": {
                        "id": "user-1",
                        "display_name": "Lin",
                        "email": "lin@spotway.dev",
                        "avatar_url": "",
                        "access_status": "active"
                    }
                })
                .to_string(),
            ),
            ("GET", "/api/v1/auth/cli/sessions") => (
                200,
                "OK",
                json!({
                    "code": 0,
                    "message": "ok",
                    "data": {
                        "sessions": [{
                            "id": "sess-1",
                            "device_name": "MacBook-Pro",
                            "created_at": "2026-12-01T00:00:00Z",
                            "last_used_at": "2026-12-10T00:00:00Z",
                            "expires_at": "2027-03-01T00:00:00Z",
                            "is_current": true
                        }]
                    }
                })
                .to_string(),
            ),
            ("DELETE", "/api/v1/auth/cli/sessions/sess-2") => (
                200,
                "OK",
                json!({
                    "code": 0,
                    "message": "ok",
                    "data": { "revoked": true }
                })
                .to_string(),
            ),
            ("POST", "/api/v1/auth/logout") => (
                200,
                "OK",
                json!({
                    "code": 0,
                    "message": "ok",
                    "data": { "logged_out": true }
                })
                .to_string(),
            ),
            _ => (404, "Not Found", json!({"code": 30001, "message": "not found"}).to_string()),
        }
    }))
    .await;

    let tmp = TempDir::new().unwrap();
    let store = CredentialStore::from_dir(tmp.path().to_path_buf());
    store
        .save(&StoredCredentials {
            access_token: "spw_test_token_abc".to_string(),
            server: server.base_url.clone(),
            session_id: "sess-1".to_string(),
            device_name: "MacBook-Pro".to_string(),
            user_email: "lin@spotway.dev".to_string(),
            user_display_name: "Lin".to_string(),
            expires_at: "2027-03-01T00:00:00Z".to_string(),
        })
        .unwrap();

    // 1. `auth me --json`
    let out = spotway_bin()
        .args(["--server", &server.base_url, "--json", "auth", "me"])
        .env("SPOTWAY_CONFIG_DIR", tmp.path())
        .env_remove("SPOTWAY_TOKEN")
        .output()
        .unwrap();
    assert!(out.status.success(), "stderr={}", String::from_utf8_lossy(&out.stderr));
    let stdout = String::from_utf8(out.stdout).unwrap();
    assert!(!stdout.contains("spw_test_token_abc"), "token must never be echoed");
    let parsed: Value = serde_json::from_str(&stdout).unwrap();
    assert_eq!(parsed["user"]["email"], "lin@spotway.dev");

    // 2. `auth sessions list --json`
    let out = spotway_bin()
        .args(["--server", &server.base_url, "--json", "auth", "sessions", "list"])
        .env("SPOTWAY_CONFIG_DIR", tmp.path())
        .env_remove("SPOTWAY_TOKEN")
        .output()
        .unwrap();
    assert!(out.status.success());
    let parsed: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(parsed["sessions"][0]["id"], "sess-1");
    assert_eq!(parsed["sessions"][0]["is_current"], true);

    // 3. `auth sessions revoke sess-2 --json`
    let out = spotway_bin()
        .args([
            "--server",
            &server.base_url,
            "--json",
            "auth",
            "sessions",
            "revoke",
            "sess-2",
        ])
        .env("SPOTWAY_CONFIG_DIR", tmp.path())
        .env_remove("SPOTWAY_TOKEN")
        .output()
        .unwrap();
    assert!(out.status.success());
    let parsed: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(parsed["revoked"], true);

    // 4. 401 -> exit code 3, credentials still intact (not wiped silently on status)
    *mode.lock().unwrap() = "401";
    let out = spotway_bin()
        .args(["--server", &server.base_url, "auth", "status"])
        .env("SPOTWAY_CONFIG_DIR", tmp.path())
        .env_remove("SPOTWAY_TOKEN")
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(ExitCode::AuthRequired as i32));
    assert!(store.path().exists());

    // 5. 5xx on logout -> exit code 1 AND preserves local credentials
    *mode.lock().unwrap() = "500";
    let out = spotway_bin()
        .args(["--server", &server.base_url, "auth", "logout"])
        .env("SPOTWAY_CONFIG_DIR", tmp.path())
        .env_remove("SPOTWAY_TOKEN")
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(ExitCode::GeneralError as i32));
    assert!(
        store.path().exists(),
        "5xx must NEVER delete local credentials"
    );

    // 5b. Switching --server MUST NOT leak stored token or delete local credentials on status/logout
    let other_server = MockServer::start(Arc::new(move |_req| {
        (
            200,
            "OK",
            json!({"code": 0, "data": {"logged_out": true}}).to_string(),
        )
    }))
    .await;

    let out = spotway_bin()
        .args(["--server", &other_server.base_url, "auth", "status"])
        .env("SPOTWAY_CONFIG_DIR", tmp.path())
        .env_remove("SPOTWAY_TOKEN")
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(ExitCode::AuthRequired as i32));
    assert!(
        other_server.requests().is_empty(),
        "must never send credentials belonging to another server"
    );
    assert!(store.path().exists());

    let out = spotway_bin()
        .args(["--server", &other_server.base_url, "auth", "logout"])
        .env("SPOTWAY_CONFIG_DIR", tmp.path())
        .env_remove("SPOTWAY_TOKEN")
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(ExitCode::AuthRequired as i32));
    assert!(
        other_server.requests().is_empty(),
        "cross-server logout must not send stored token to mismatched server"
    );
    assert!(
        store.path().exists(),
        "cross-server logout must preserve local credentials"
    );

    // 5c. Logout with SPOTWAY_TOKEN revokes only the env token and preserves disk credentials
    let out = spotway_bin()
        .args(["--server", &other_server.base_url, "--json", "auth", "logout"])
        .env("SPOTWAY_CONFIG_DIR", tmp.path())
        .env("SPOTWAY_TOKEN", "spw_env_override_token")
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "stderr={}",
        String::from_utf8_lossy(&out.stderr)
    );
    let parsed: Value = serde_json::from_slice(&out.stdout).unwrap();
    assert_eq!(parsed["server_revoked"], true);
    assert_eq!(parsed["local_credentials_deleted"], false);
    assert_eq!(other_server.requests().len(), 1);
    assert_eq!(
        other_server.requests()[0]
            .headers
            .get("authorization")
            .map(String::as_str),
        Some("Bearer spw_env_override_token")
    );
    assert!(
        store.path().exists(),
        "SPOTWAY_TOKEN logout must NOT delete disk credentials.json"
    );

    // 6. 200 on matching-server logout -> deletes local credentials
    *mode.lock().unwrap() = "ok";
    let out = spotway_bin()
        .args(["--server", &server.base_url, "--json", "auth", "logout"])
        .env("SPOTWAY_CONFIG_DIR", tmp.path())
        .env_remove("SPOTWAY_TOKEN")
        .output()
        .unwrap();
    assert!(out.status.success());
    assert!(!store.path().exists());
    assert!(server.requests().iter().any(|r| r.path == "/api/v1/auth/logout"));
}
