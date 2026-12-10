use crate::error::CliError;
use reqwest::{Client, Method, Response, StatusCode};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::time::Duration;

pub const DEFAULT_SERVER_URL: &str = "https://spotway.app";

#[derive(Debug, Deserialize)]
struct ApiEnvelope<T> {
    code: i32,
    #[serde(default)]
    msg: String,
    data: Option<T>,
}

#[derive(Debug, Clone)]
pub struct ApiClient {
    base_url: String,
    token: Option<String>,
    http: Client,
}

impl ApiClient {
    pub fn new(base_url: impl Into<String>, token: Option<String>) -> Result<Self, CliError> {
        let base_url = base_url.into().trim().trim_end_matches('/').to_string();
        if !base_url.starts_with("http://") && !base_url.starts_with("https://") {
            return Err(CliError::invalid_args(format!(
                "invalid server URL (expected http:// or https://): {base_url}"
            )));
        }
        let http = Client::builder()
            .connect_timeout(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| CliError::general(format!("failed to build HTTP client: {e}")))?;

        Ok(Self {
            base_url,
            token,
            http,
        })
    }

    pub fn base_url(&self) -> &str {
        &self.base_url
    }

    pub fn with_token(&self, token: Option<String>) -> Self {
        Self {
            base_url: self.base_url.clone(),
            token,
            http: self.http.clone(),
        }
    }

    pub async fn get<T: DeserializeOwned>(&self, path: &str) -> Result<T, CliError> {
        self.send_json::<(), T>(Method::GET, path, None).await
    }

    pub async fn post<B: Serialize, T: DeserializeOwned>(
        &self,
        path: &str,
        body: Option<&B>,
    ) -> Result<T, CliError> {
        self.send_json(Method::POST, path, body).await
    }

    pub async fn patch<B: Serialize, T: DeserializeOwned>(
        &self,
        path: &str,
        body: &B,
    ) -> Result<T, CliError> {
        self.send_json(Method::PATCH, path, Some(body)).await
    }

    pub async fn delete<T: DeserializeOwned>(&self, path: &str) -> Result<T, CliError> {
        self.send_json::<(), T>(Method::DELETE, path, None).await
    }

    pub async fn post_multipart<T: DeserializeOwned>(
        &self,
        path: &str,
        form: reqwest::multipart::Form,
    ) -> Result<T, CliError> {
        let url = format!("{}{}", self.base_url, path);
        let mut req = self.http.post(&url).multipart(form);
        if let Some(tok) = &self.token {
            req = req.bearer_auth(tok);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| CliError::general(format!("request to {path} failed: {e}")))?;
        parse_envelope_response(resp).await
    }

    /// Requests a redirect endpoint (e.g. GET /api/v1/media/{id}) WITHOUT following redirects,
    /// returning the `Location` header value.
    pub async fn get_redirect_location(&self, path: &str) -> Result<String, CliError> {
        let url = format!("{}{}", self.base_url, path);
        let mut req = self.http.get(&url);
        if let Some(tok) = &self.token {
            req = req.bearer_auth(tok);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| CliError::general(format!("request to {path} failed: {e}")))?;
        let status = resp.status();
        if status.is_redirection() {
            let loc = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .map(str::to_string)
                .ok_or_else(|| {
                    CliError::general("server returned redirect without Location header")
                })?;
            return Ok(loc);
        }
        let _: serde_json::Value = parse_envelope_response(resp).await?;
        Err(CliError::general(format!(
            "expected redirect from {path}, got HTTP {}",
            status.as_u16()
        )))
    }

    async fn send_json<B: Serialize, T: DeserializeOwned>(
        &self,
        method: Method,
        path: &str,
        body: Option<&B>,
    ) -> Result<T, CliError> {
        let url = format!("{}{}", self.base_url, path);
        let mut req = self.http.request(method, &url);
        if let Some(tok) = &self.token {
            req = req.bearer_auth(tok);
        }
        if let Some(payload) = body {
            req = req.json(payload);
        }
        let resp = req
            .send()
            .await
            .map_err(|e| CliError::general(format!("request to {path} failed: {e}")))?;
        parse_envelope_response(resp).await
    }
}

pub fn parse_envelope_bytes<T: DeserializeOwned>(
    status: StatusCode,
    bytes: &[u8],
) -> Result<T, CliError> {
    let status_u16 = status.as_u16();
    let env: ApiEnvelope<T> = serde_json::from_slice(bytes).map_err(|_| {
        if status_u16 == 401 {
            CliError::from_api(401, 20001, "authentication required")
        } else {
            CliError {
                exit_code: crate::error::ExitCode::GeneralError,
                message: format!("invalid JSON response from server (HTTP {status_u16})"),
                api_code: None,
                http_status: Some(status_u16),
            }
        }
    })?;

    if env.code != 0 || !status.is_success() {
        let msg = if env.msg.is_empty() {
            format!("request failed (code {}, HTTP {status_u16})", env.code)
        } else {
            env.msg
        };
        return Err(CliError::from_api(status_u16, env.code, msg));
    }

    env.data
        .ok_or_else(|| CliError::general("server returned code=0 with null data"))
}

async fn parse_envelope_response<T: DeserializeOwned>(resp: Response) -> Result<T, CliError> {
    let status = resp.status();
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| CliError::general(format!("failed to read response body: {e}")))?;
    parse_envelope_bytes(status, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::ExitCode;

    #[test]
    fn unwraps_success_and_maps_error_exit_codes() {
        let ok_body = br#"{"code":0,"msg":"","data":{"logged_out":true}}"#;
        let v: serde_json::Value = parse_envelope_bytes(StatusCode::OK, ok_body).unwrap();
        assert_eq!(v["logged_out"], true);

        let unauth_body = br#"{"code":20001,"msg":"authentication required","data":null}"#;
        let err = parse_envelope_bytes::<serde_json::Value>(StatusCode::UNAUTHORIZED, unauth_body)
            .unwrap_err();
        assert_eq!(err.exit_code, ExitCode::AuthRequired);
        assert!(err.is_unauthorized());

        let srv_body = br#"{"code":10500,"msg":"internal server error","data":null}"#;
        let srv_err =
            parse_envelope_bytes::<serde_json::Value>(StatusCode::INTERNAL_SERVER_ERROR, srv_body)
                .unwrap_err();
        assert_eq!(srv_err.exit_code, ExitCode::GeneralError);
        assert!(srv_err.is_server_error());

        let bad_arg = br#"{"code":10001,"msg":"invalid request parameters","data":null}"#;
        let arg_err =
            parse_envelope_bytes::<serde_json::Value>(StatusCode::BAD_REQUEST, bad_arg)
                .unwrap_err();
        assert_eq!(arg_err.exit_code, ExitCode::InvalidArgs);
    }
}
