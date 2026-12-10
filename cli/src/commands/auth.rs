use crate::api::ApiClient;
use crate::auth::login::{run_login_flow, AuthUserDto, CliSessionDto, LoginOptions};
use crate::cli::{AuthCommand, SessionsCommand};
use crate::credentials::{normalize_server_url, CredentialStore, TokenSource};
use crate::error::CliError;
use serde::{Deserialize, Serialize};
use std::io::Write;

#[derive(Debug, Deserialize)]
struct SessionsListResponse {
    sessions: Vec<CliSessionDto>,
}

#[derive(Debug, Serialize, Deserialize)]
struct RevokeResponse {
    revoked: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct LogoutResponse {
    logged_out: bool,
}

#[derive(Debug, Serialize)]
struct StatusOutput {
    server: String,
    token_source: String,
    user: AuthUserDto,
}

pub async fn run_auth_command(
    cmd: AuthCommand,
    server: &str,
    json_mode: bool,
    store: &CredentialStore,
    env_token: Option<&str>,
) -> Result<(), CliError> {
    match cmd {
        AuthCommand::Login {
            device_name,
            no_browser,
        } => {
            let api = ApiClient::new(server, None)?;
            let opts = LoginOptions {
                device_name,
                open_browser: !no_browser,
                ..LoginOptions::default()
            };
            let output = run_login_flow(&api, store, opts, |start, _cb| {
                let mut err_out = std::io::stderr();
                let _ = writeln!(err_out, "核对码 (User Code): {}", start.user_code);
                let _ = writeln!(err_out, "浏览器授权链接: {}", start.authorize_url);
                let _ = writeln!(err_out, "等待浏览器确认授权…");
            })
            .await?;

            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&output)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "已登录 SpotWay: {} <{}>",
                    output.user.display_name, output.user.email
                );
                println!("设备: {}", output.session.device_name);
                println!("凭据保存至: {}", output.credentials_path);
            }
            Ok(())
        }
        AuthCommand::Status => {
            let resolved = store.resolve_token_for_server(server, env_token)?;
            let source = match resolved.source {
                TokenSource::Env => "SPOTWAY_TOKEN".to_string(),
                TokenSource::File { display_path, .. } => display_path,
            };
            let api = ApiClient::new(server, Some(resolved.token))?;
            let user: AuthUserDto = api.get("/api/v1/auth/me").await?;
            let out = StatusOutput {
                server: api.base_url().to_string(),
                token_source: source,
                user,
            };
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&out)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "当前账号: {} <{}> ({})",
                    out.user.display_name, out.user.email, out.user.access_status
                );
                println!("服务器: {} (来源: {})", out.server, out.token_source);
            }
            Ok(())
        }
        AuthCommand::Logout => {
            let mut server_revoked = false;
            let mut delete_local_file = false;

            if let Some(env_tok) = env_token.map(str::trim).filter(|s| !s.is_empty()) {
                // Logging out an explicit SPOTWAY_TOKEN revokes only that token and never wipes disk credentials.
                let api = ApiClient::new(server, Some(env_tok.to_string()))?;
                match api.post::<(), LogoutResponse>("/api/v1/auth/logout", None).await {
                    Ok(_) => {
                        server_revoked = true;
                    }
                    Err(err) if err.is_unauthorized() => {}
                    Err(err) => return Err(err),
                }
            } else if let Some(creds) = store.load()? {
                let target = normalize_server_url(server);
                let stored = normalize_server_url(&creds.server);
                if stored != target {
                    let display_target = server.trim().trim_end_matches('/');
                    return Err(CliError::auth_required(format!(
                        "stored credentials belong to '{}' (current server is '{}'); refusing to send or delete them — pass `--server {}` to log out that session",
                        creds.server, display_target, creds.server
                    )));
                }
                let tok = creds.access_token.trim();
                if !tok.is_empty() {
                    let api = ApiClient::new(server, Some(tok.to_string()))?;
                    match api.post::<(), LogoutResponse>("/api/v1/auth/logout", None).await {
                        Ok(_) => {
                            server_revoked = true;
                        }
                        Err(err) if err.is_unauthorized() => {
                            // Already revoked or expired on matching server -> safe to remove local credentials
                        }
                        Err(err) => {
                            // Do NOT delete local credentials on 5xx / transient server errors
                            return Err(err);
                        }
                    }
                }
                delete_local_file = true;
            }

            if delete_local_file {
                store.delete()?;
            }
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&serde_json::json!({
                        "logged_out": true,
                        "server_revoked": server_revoked,
                        "local_credentials_deleted": delete_local_file,
                    }))
                    .map_err(|e| CliError::general(e.to_string()))?
                );
            } else if delete_local_file {
                println!("已退出登录并移除本地凭据。");
            } else if env_token.map(str::trim).is_some_and(|s| !s.is_empty()) {
                println!("已退出 SPOTWAY_TOKEN 会话（未修改本地凭据文件）。");
            } else {
                println!("当前未保存本地凭据。");
            }
            Ok(())
        }
        AuthCommand::Sessions { command } => {
            let token = store.resolve_token(server, env_token)?;
            let api = ApiClient::new(server, Some(token))?;
            match command {
                SessionsCommand::List => {
                    let resp: SessionsListResponse = api.get("/api/v1/auth/cli/sessions").await?;
                    if json_mode {
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&serde_json::json!({
                                "sessions": resp.sessions,
                            }))
                            .map_err(|e| CliError::general(e.to_string()))?
                        );
                    } else if resp.sessions.is_empty() {
                        println!("当前没有活跃的 CLI 设备会话。");
                    } else {
                        for s in &resp.sessions {
                            let tag = if s.is_current { " (当前设备)" } else { "" };
                            println!(
                                "{}\t{}{}\t最后活跃: {}\t过期: {}",
                                s.id, s.device_name, tag, s.last_used_at, s.expires_at
                            );
                        }
                    }
                    Ok(())
                }
                SessionsCommand::Revoke { session_id } => {
                    let id = session_id.trim();
                    if id.is_empty() {
                        return Err(CliError::invalid_args("session_id is required"));
                    }
                    let resp: RevokeResponse = api
                        .delete(&format!("/api/v1/auth/cli/sessions/{id}"))
                        .await?;
                    if json_mode {
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&serde_json::json!({
                                "session_id": id,
                                "revoked": resp.revoked,
                            }))
                            .map_err(|e| CliError::general(e.to_string()))?
                        );
                    } else {
                        println!("已吊销 CLI 会话: {id}");
                    }
                    Ok(())
                }
            }
        }
    }
}
