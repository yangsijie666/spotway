use crate::error::CliError;
use serde::{Deserialize, Serialize};
use std::fs::{self, OpenOptions};
use std::io::Write;
#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt, PermissionsExt};
use std::path::PathBuf;
use url::Url;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TokenSource {
    Env,
    File { display_path: String, server: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedToken {
    pub token: String,
    pub source: TokenSource,
}

/// Normalizes a server base URL for credential-binding equality checks
/// (lowercased scheme/host, default port omitted, trailing slash trimmed).
pub fn normalize_server_url(raw: &str) -> String {
    let trimmed = raw.trim();
    if let Ok(parsed) = Url::parse(trimmed) {
        if matches!(parsed.scheme(), "http" | "https") {
            if let Some(host) = parsed.host_str() {
                let mut out = format!("{}://{host}", parsed.scheme());
                if let Some(port) = parsed.port() {
                    out.push(':');
                    out.push_str(&port.to_string());
                }
                let path = parsed.path().trim_end_matches('/');
                if !path.is_empty() {
                    out.push_str(path);
                }
                return out;
            }
        }
    }
    trimmed.trim_end_matches('/').to_ascii_lowercase()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StoredCredentials {
    pub access_token: String,
    pub server: String,
    pub session_id: String,
    pub device_name: String,
    pub user_email: String,
    pub user_display_name: String,
    pub expires_at: String,
}

#[derive(Debug, Clone)]
pub struct CredentialStore {
    config_dir: PathBuf,
}

impl CredentialStore {
    pub fn default_store() -> Result<Self, CliError> {
        if let Ok(override_dir) = std::env::var("SPOTWAY_CONFIG_DIR") {
            let trimmed = override_dir.trim();
            if !trimmed.is_empty() {
                return Ok(Self::from_dir(PathBuf::from(trimmed)));
            }
        }
        if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
            let trimmed = xdg.trim();
            if !trimmed.is_empty() {
                return Ok(Self::from_dir(PathBuf::from(trimmed).join("spotway")));
            }
        }
        let home = std::env::var("HOME")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .ok_or_else(|| CliError::general("unable to determine home directory"))?;
        Ok(Self::from_dir(
            PathBuf::from(home).join(".config").join("spotway"),
        ))
    }

    pub fn from_dir(dir: PathBuf) -> Self {
        Self { config_dir: dir }
    }

    pub fn path(&self) -> PathBuf {
        self.config_dir.join("credentials.json")
    }

    pub fn display_path(&self) -> String {
        let full = self.path();
        if let Ok(home) = std::env::var("HOME") {
            let home_path = PathBuf::from(home);
            if let Ok(rel) = full.strip_prefix(&home_path) {
                return format!("~/{}", rel.display());
            }
        }
        full.display().to_string()
    }

    pub fn save(&self, creds: &StoredCredentials) -> Result<(), CliError> {
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        builder.mode(0o700);
        builder.create(&self.config_dir).map_err(|e| {
            CliError::general(format!(
                "failed to create config directory {}: {e}",
                self.config_dir.display()
            ))
        })?;
        #[cfg(unix)]
        fs::set_permissions(&self.config_dir, fs::Permissions::from_mode(0o700)).map_err(|e| {
            CliError::general(format!(
                "failed to set permissions on {}: {e}",
                self.config_dir.display()
            ))
        })?;

        let serialized = serde_json::to_vec_pretty(creds)
            .map_err(|e| CliError::general(format!("failed to serialize credentials: {e}")))?;

        let target = self.path();
        let tmp_path = self.config_dir.join(".credentials.json.tmp");
        let mut opts = OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        opts.mode(0o600);
        let mut file = opts.open(&tmp_path).map_err(|e| {
            CliError::general(format!(
                "failed to open credentials temp file {}: {e}",
                tmp_path.display()
            ))
        })?;
        file.write_all(&serialized)
            .and_then(|_| file.write_all(b"\n"))
            .and_then(|_| file.sync_all())
            .map_err(|e| CliError::general(format!("failed to write credentials: {e}")))?;
        drop(file);

        #[cfg(unix)]
        fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600)).map_err(|e| {
            CliError::general(format!("failed to set 0600 permissions on credentials: {e}"))
        })?;

        fs::rename(&tmp_path, &target).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            CliError::general(format!(
                "failed to persist credentials to {}: {e}",
                target.display()
            ))
        })?;
        Ok(())
    }

    pub fn load(&self) -> Result<Option<StoredCredentials>, CliError> {
        let path = self.path();
        let raw = match fs::read_to_string(&path) {
            Ok(content) => content,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => {
                return Err(CliError::general(format!(
                    "failed to read credentials at {}: {e}",
                    path.display()
                )))
            }
        };
        let parsed: StoredCredentials = serde_json::from_str(&raw).map_err(|e| {
            CliError::general(format!(
                "corrupted credentials file at {}: {e} (re-run `spotway auth login`)",
                path.display()
            ))
        })?;
        Ok(Some(parsed))
    }

    pub fn delete(&self) -> Result<(), CliError> {
        let path = self.path();
        match fs::remove_file(&path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(CliError::general(format!(
                "failed to delete credentials at {}: {e}",
                path.display()
            ))),
        }
    }

    pub fn resolve_token_for_server(
        &self,
        server: &str,
        env_token: Option<&str>,
    ) -> Result<ResolvedToken, CliError> {
        if let Some(tok) = env_token.map(str::trim).filter(|s| !s.is_empty()) {
            return Ok(ResolvedToken {
                token: tok.to_string(),
                source: TokenSource::Env,
            });
        }
        if let Some(creds) = self.load()? {
            let tok = creds.access_token.trim();
            if !tok.is_empty() {
                let target = normalize_server_url(server);
                let stored = normalize_server_url(&creds.server);
                if stored != target {
                    let display_target = server.trim().trim_end_matches('/');
                    return Err(CliError::auth_required(format!(
                        "stored credentials belong to '{}' (current server is '{}'); run `spotway --server {} auth login` or set SPOTWAY_TOKEN",
                        creds.server, display_target, display_target
                    )));
                }
                return Ok(ResolvedToken {
                    token: tok.to_string(),
                    source: TokenSource::File {
                        display_path: self.display_path(),
                        server: creds.server,
                    },
                });
            }
        }
        Err(CliError::auth_required(
            "not logged in; run `spotway auth login` or set SPOTWAY_TOKEN",
        ))
    }

    pub fn resolve_token(
        &self,
        server: &str,
        env_token: Option<&str>,
    ) -> Result<String, CliError> {
        self.resolve_token_for_server(server, env_token)
            .map(|resolved| resolved.token)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use std::os::unix::fs::PermissionsExt;
    use tempfile::tempdir;

    fn sample_creds() -> StoredCredentials {
        StoredCredentials {
            access_token: "spw_secret_token_do_not_leak".into(),
            server: "https://spotway.app".into(),
            session_id: "0195a2b4-7c8d-7e9f-a012-3456789abcde".into(),
            device_name: "MacBook-Pro.local".into(),
            user_email: "linyu@spotway.app".into(),
            user_display_name: "林屿".into(),
            expires_at: "2027-03-10T10:01:00Z".into(),
        }
    }

    #[test]
    fn saves_with_0700_dir_and_0600_file_and_resolves_env_override() {
        let tmp = tempdir().unwrap();
        let cfg_dir = tmp.path().join("spotway");
        let store = CredentialStore::from_dir(cfg_dir.clone());
        let creds = sample_creds();

        store.save(&creds).expect("save should succeed");

        #[cfg(unix)]
        {
            let dir_mode = std::fs::metadata(&cfg_dir).unwrap().permissions().mode() & 0o777;
            let file_mode = std::fs::metadata(store.path()).unwrap().permissions().mode() & 0o777;
            assert_eq!(dir_mode, 0o700, "config dir must be 0700");
            assert_eq!(file_mode, 0o600, "credentials file must be 0600");
        }

        let loaded = store.load().unwrap().expect("credentials should exist");
        assert_eq!(loaded, creds);

        // SPOTWAY_TOKEN overrides regardless of target server
        assert_eq!(
            store
                .resolve_token("http://127.0.0.1:8080", Some("spw_from_env"))
                .unwrap(),
            "spw_from_env"
        );
        // Matching server (including case / default port / trailing slash normalization) resolves disk token
        assert_eq!(
            store
                .resolve_token("https://SPOTWAY.APP:443/", Some("   "))
                .unwrap(),
            "spw_secret_token_do_not_leak"
        );
        // Mismatched server MUST refuse to send stored credentials
        let mismatch = store
            .resolve_token("http://127.0.0.1:8080", None)
            .unwrap_err();
        assert_eq!(mismatch.exit_code, crate::error::ExitCode::AuthRequired);
        assert!(mismatch.message.contains("https://spotway.app"));
        assert!(!mismatch.message.contains("spw_secret_token_do_not_leak"));

        store.delete().unwrap();
        store.delete().unwrap();
        assert!(store.load().unwrap().is_none());
        let missing = store.resolve_token("https://spotway.app", None).unwrap_err();
        assert_eq!(missing.exit_code, crate::error::ExitCode::AuthRequired);
    }

    #[test]
    fn corrupt_credentials_file_returns_clear_error() {
        let tmp = tempdir().unwrap();
        let store = CredentialStore::from_dir(tmp.path().to_path_buf());
        std::fs::write(store.path(), "{not valid json").unwrap();
        let err = store.load().unwrap_err();
        assert_eq!(err.exit_code, crate::error::ExitCode::GeneralError);
        assert!(err.message.contains("corrupted credentials"));
    }
}
