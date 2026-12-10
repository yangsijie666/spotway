use crate::api::ApiClient;
use crate::callback_page::{
    render_failure_page, render_success_page, CallbackFailureData, CallbackSuccessData,
};
use crate::credentials::{CredentialStore, StoredCredentials};
use crate::error::CliError;
use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::time::Duration;
use subtle::ConstantTimeEq;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

const LOGIN_TIMEOUT: Duration = Duration::from_secs(600);

#[derive(Debug, Clone, Serialize)]
struct StartRequest {
    device_name: String,
    callback_url: String,
    state: String,
    code_challenge: String,
    code_challenge_method: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct StartResponse {
    pub request_id: String,
    pub user_code: String,
    pub authorize_url: String,
    pub expires_at: String,
}

#[derive(Debug, Clone, Serialize)]
struct TokenExchangeRequest {
    request_id: String,
    code: String,
    code_verifier: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CliSessionDto {
    pub id: String,
    pub device_name: String,
    pub created_at: String,
    pub last_used_at: String,
    pub expires_at: String,
    pub is_current: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AuthUserDto {
    pub id: String,
    pub display_name: String,
    pub email: String,
    #[serde(default)]
    pub avatar_url: String,
    pub access_status: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct TokenExchangeResponse {
    pub access_token: String,
    pub session: CliSessionDto,
    pub user: AuthUserDto,
}

#[derive(Debug, Clone, Serialize)]
pub struct LoginOutput {
    pub server: String,
    pub credentials_path: String,
    pub session: CliSessionDto,
    pub user: AuthUserDto,
}

pub struct LoginOptions {
    pub device_name: Option<String>,
    pub open_browser: bool,
    pub timeout: Duration,
}

impl Default for LoginOptions {
    fn default() -> Self {
        Self {
            device_name: None,
            open_browser: true,
            timeout: LOGIN_TIMEOUT,
        }
    }
}

pub fn generate_pkce() -> (String, String) {
    let mut verifier_bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut verifier_bytes);
    let verifier = URL_SAFE_NO_PAD.encode(verifier_bytes);
    let challenge = compute_pkce_challenge(&verifier);
    (verifier, challenge)
}

pub fn compute_pkce_challenge(verifier: &str) -> String {
    let digest = Sha256::digest(verifier.as_bytes());
    URL_SAFE_NO_PAD.encode(digest)
}

pub fn generate_state() -> String {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    URL_SAFE_NO_PAD.encode(bytes)
}

pub fn default_device_name() -> String {
    let raw = gethostname::gethostname().to_string_lossy().into_owned();
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        "spotway-cli".to_string()
    } else {
        trimmed.chars().take(64).collect()
    }
}

pub async fn run_login_flow<F>(
    api: &ApiClient,
    store: &CredentialStore,
    opts: LoginOptions,
    mut on_started: F,
) -> Result<LoginOutput, CliError>
where
    F: FnMut(&StartResponse, &str),
{
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| CliError::general(format!("failed to bind loopback callback port: {e}")))?;
    let local_addr = listener
        .local_addr()
        .map_err(|e| CliError::general(format!("failed to inspect loopback addr: {e}")))?;
    let endpoint = format!("127.0.0.1:{}", local_addr.port());
    let callback_url = format!("http://{endpoint}/callback");

    let device_name = opts
        .device_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(64).collect::<String>())
        .unwrap_or_else(default_device_name);

    let (code_verifier, code_challenge) = generate_pkce();
    let expected_state = generate_state();

    let start_resp: StartResponse = api
        .post(
            "/api/v1/auth/cli/start",
            Some(&StartRequest {
                device_name: device_name.clone(),
                callback_url: callback_url.clone(),
                state: expected_state.clone(),
                code_challenge,
                code_challenge_method: "S256".to_string(),
            }),
        )
        .await?;

    let home_url = derive_home_url(&start_resp.authorize_url, api.base_url());

    on_started(&start_resp, &callback_url);

    if opts.open_browser {
        let _ = open::that_detached(&start_resp.authorize_url);
    }

    let (mut stream, query) = wait_for_callback(&listener, opts.timeout).await?;

    let recv_state = query.get("state").map(String::as_str).unwrap_or("");
    let recv_code = query.get("code").map(String::as_str).unwrap_or("");
    let state_matches = recv_state.len() == expected_state.len()
        && bool::from(recv_state.as_bytes().ct_eq(expected_state.as_bytes()));

    if !state_matches || recv_code.is_empty() {
        let html = render_failure_page(&CallbackFailureData {
            endpoint: &endpoint,
            server_url: &home_url,
        });
        let _ = write_http_response(&mut stream, "400 Bad Request", "text/html; charset=utf-8", &html).await;
        return Err(CliError::general(
            "callback state verification failed or authorization code missing",
        ));
    }

    let exchanged: TokenExchangeResponse = match api
        .post(
            "/api/v1/auth/cli/token",
            Some(&TokenExchangeRequest {
                request_id: start_resp.request_id.clone(),
                code: recv_code.to_string(),
                code_verifier,
            }),
        )
        .await
    {
        Ok(res) => res,
        Err(err) => {
            let html = render_failure_page(&CallbackFailureData {
                endpoint: &endpoint,
                server_url: &home_url,
            });
            let _ = write_http_response(&mut stream, "400 Bad Request", "text/html; charset=utf-8", &html).await;
            return Err(err);
        }
    };

    let stored = StoredCredentials {
        access_token: exchanged.access_token,
        server: api.base_url().to_string(),
        session_id: exchanged.session.id.clone(),
        device_name: exchanged.session.device_name.clone(),
        user_email: exchanged.user.email.clone(),
        user_display_name: exchanged.user.display_name.clone(),
        expires_at: exchanged.session.expires_at.clone(),
    };
    if let Err(err) = store.save(&stored) {
        let html = render_failure_page(&CallbackFailureData {
            endpoint: &endpoint,
            server_url: &home_url,
        });
        let _ = write_http_response(&mut stream, "500 Internal Server Error", "text/html; charset=utf-8", &html).await;
        return Err(err);
    }

    let display_path = store.display_path();
    let html = render_success_page(&CallbackSuccessData {
        endpoint: &endpoint,
        display_name: &exchanged.user.display_name,
        email: &exchanged.user.email,
        device_name: &exchanged.session.device_name,
        credentials_path: &display_path,
        server_url: &home_url,
    });
    let _ = write_http_response(&mut stream, "200 OK", "text/html; charset=utf-8", &html).await;

    Ok(LoginOutput {
        server: api.base_url().to_string(),
        credentials_path: display_path,
        session: exchanged.session,
        user: exchanged.user,
    })
}

fn derive_home_url(authorize_url: &str, fallback: &str) -> String {
    if let Ok(parsed) = Url::parse(authorize_url) {
        if matches!(parsed.scheme(), "http" | "https") {
            if let Some(host) = parsed.host_str() {
                return match parsed.port() {
                    Some(port) => format!("{}://{}:{}", parsed.scheme(), host, port),
                    None => format!("{}://{}", parsed.scheme(), host),
                };
            }
        }
    }
    fallback.to_string()
}

async fn wait_for_callback(
    listener: &TcpListener,
    timeout: Duration,
) -> Result<(tokio::net::TcpStream, HashMap<String, String>), CliError> {
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        let remaining = deadline.saturating_duration_since(tokio::time::Instant::now());
        if remaining.is_zero() {
            return Err(CliError::general(
                "login timed out waiting for browser authorization",
            ));
        }

        let accept_res = tokio::select! {
            res = tokio::time::timeout(remaining, listener.accept()) => res,
            _ = tokio::signal::ctrl_c() => {
                return Err(CliError::general("login cancelled by user"));
            }
        };

        let (mut stream, _) = accept_res
            .map_err(|_| CliError::general("login timed out waiting for browser authorization"))?
            .map_err(|e| CliError::general(format!("loopback accept failed: {e}")))?;

        let mut buf = [0u8; 8192];
        let n = match stream.read(&mut buf).await {
            Ok(n) if n > 0 => n,
            _ => continue,
        };
        let req_text = String::from_utf8_lossy(&buf[..n]);
        let first_line = req_text.lines().next().unwrap_or("");
        let mut parts = first_line.split_whitespace();
        let method = parts.next().unwrap_or("");
        let target = parts.next().unwrap_or("");

        if method != "GET" {
            let _ = write_http_response(&mut stream, "405 Method Not Allowed", "text/plain", "Method Not Allowed").await;
            continue;
        }

        let parsed = Url::parse(&format!("http://127.0.0.1{target}"));
        let Ok(url) = parsed else {
            let _ = write_http_response(&mut stream, "400 Bad Request", "text/plain", "Bad Request").await;
            continue;
        };

        if url.path() != "/callback" {
            let _ = write_http_response(&mut stream, "404 Not Found", "text/plain", "Not Found").await;
            continue;
        }

        let query: HashMap<String, String> = url
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        return Ok((stream, query));
    }
}

async fn write_http_response(
    stream: &mut tokio::net::TcpStream,
    status: &str,
    content_type: &str,
    body: &str,
) -> std::io::Result<()> {
    let resp = format!(
        "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    stream.write_all(resp.as_bytes()).await?;
    stream.flush().await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pkce_challenge_matches_rfc7636_test_vector() {
        let verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let expected = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
        assert_eq!(compute_pkce_challenge(verifier), expected);

        let (v, c) = generate_pkce();
        assert_eq!(v.len(), 43);
        assert_eq!(c.len(), 43);
        assert_eq!(compute_pkce_challenge(&v), c);
    }
}
