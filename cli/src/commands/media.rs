use crate::api::ApiClient;
use crate::cli::MediaCommand;
use crate::error::CliError;
use crate::models::trip::{content_blocks_as_array, TripAggregateDto};
use reqwest::multipart::{Form, Part};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::path::Path;
use std::time::Duration;

pub const MAX_MEDIA_BYTES: u64 = 10 * 1024 * 1024; // 10 MiB

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaUploadDto {
    pub id: String,
    pub url: String,
    pub mime_type: String,
    pub size_bytes: i64,
}

pub async fn run_media_command(
    cmd: MediaCommand,
    api: &ApiClient,
    json_mode: bool,
) -> Result<(), CliError> {
    match cmd {
        MediaCommand::Upload { file } => {
            let meta = std::fs::metadata(&file).map_err(|e| {
                CliError::invalid_args(format!("cannot read file '{}': {e}", file.display()))
            })?;
            if !meta.is_file() {
                return Err(CliError::invalid_args(format!(
                    "'{}' is not a regular file",
                    file.display()
                )));
            }
            if meta.len() > MAX_MEDIA_BYTES {
                return Err(CliError::invalid_args(format!(
                    "file '{}' is {} bytes, exceeding the 10 MiB upload limit",
                    file.display(),
                    meta.len()
                )));
            }
            if meta.len() == 0 {
                return Err(CliError::invalid_args("cannot upload an empty file"));
            }

            let bytes = std::fs::read(&file).map_err(|e| {
                CliError::general(format!("failed to read '{}': {e}", file.display()))
            })?;
            let filename = file
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("upload.bin")
                .to_string();
            let mime = detect_mime(&file);

            let part = Part::bytes(bytes)
                .file_name(filename)
                .mime_str(mime)
                .map_err(|e| CliError::general(format!("failed to build multipart part: {e}")))?;
            let form = Form::new().part("file", part);

            let uploaded: MediaUploadDto = api.post_multipart("/api/v1/media", form).await?;
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&uploaded)
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "已上传图片: {} ({}, {} bytes)",
                    uploaded.id, uploaded.mime_type, uploaded.size_bytes
                );
                println!("URL: {}", uploaded.url);
            }
            Ok(())
        }
        MediaCommand::List => {
            let agg: TripAggregateDto = api.get("/api/v1/trip").await?;
            let mut usages: BTreeMap<String, Vec<String>> = BTreeMap::new();
            for id in agg.media_urls.keys() {
                usages.entry(id.clone()).or_default();
            }
            for item in &agg.items {
                if let Some(ref cid) = item.cover_media_id {
                    usages
                        .entry(cid.clone())
                        .or_default()
                        .push(format!("{}:cover", item.name));
                }
                for blk in content_blocks_as_array(&item.content_blocks) {
                    if blk.get("type").and_then(Value::as_str) == Some("image") {
                        if let Some(img_id) = blk.get("imageId").and_then(Value::as_str) {
                            usages
                                .entry(img_id.to_string())
                                .or_default()
                                .push(format!("{}:doc", item.name));
                        }
                    }
                }
            }

            let rows: Vec<Value> = usages
                .iter()
                .map(|(id, refs)| {
                    json!({
                        "id": id,
                        "url": agg.media_urls.get(id),
                        "used_by": refs,
                    })
                })
                .collect();

            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({ "media": rows }))
                        .map_err(|e| CliError::general(e.to_string()))?
                );
            } else if rows.is_empty() {
                println!("当前旅行暂无图片资源。");
            } else {
                for (id, refs) in &usages {
                    let ref_str = if refs.is_empty() {
                        "未关联".to_string()
                    } else {
                        refs.join(", ")
                    };
                    println!("{id}\t{ref_str}");
                }
            }
            Ok(())
        }
        MediaCommand::Url { media_id } => {
            let id = media_id.trim();
            if id.is_empty() {
                return Err(CliError::invalid_args("media_id is required"));
            }
            let presigned = api
                .get_redirect_location(&format!("/api/v1/media/{id}"))
                .await?;
            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({
                        "id": id,
                        "url": presigned,
                    }))
                    .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!("{presigned}");
            }
            Ok(())
        }
        MediaCommand::Download { media_id, output } => {
            let id = media_id.trim();
            if id.is_empty() {
                return Err(CliError::invalid_args("media_id is required"));
            }
            // Step 1: Authenticated call to SpotWay API with redirects DISABLED to obtain presigned URL.
            let presigned = api
                .get_redirect_location(&format!("/api/v1/media/{id}"))
                .await?;

            // Step 2: Separate clean HTTP client with ZERO Authorization header so long-lived
            // spw_ tokens are NEVER leaked to S3 / R2 / MinIO object storage.
            let clean_client = reqwest::Client::builder()
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(60))
                .build()
                .map_err(|e| CliError::general(format!("failed to build download client: {e}")))?;

            let resp = clean_client
                .get(&presigned)
                .send()
                .await
                .map_err(|e| CliError::general(format!("failed to download media object: {e}")))?;
            if !resp.status().is_success() {
                return Err(CliError::general(format!(
                    "media object download failed with HTTP {}",
                    resp.status().as_u16()
                )));
            }
            let bytes = resp
                .bytes()
                .await
                .map_err(|e| CliError::general(format!("failed to read media body: {e}")))?;

            if let Some(parent) = output.parent() {
                if !parent.as_os_str().is_empty() {
                    std::fs::create_dir_all(parent).map_err(|e| {
                        CliError::general(format!(
                            "failed to create output directory {}: {e}",
                            parent.display()
                        ))
                    })?;
                }
            }
            std::fs::write(&output, &bytes).map_err(|e| {
                CliError::general(format!("failed to write '{}': {e}", output.display()))
            })?;

            if json_mode {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&json!({
                        "id": id,
                        "output": output.display().to_string(),
                        "bytes": bytes.len(),
                    }))
                    .map_err(|e| CliError::general(e.to_string()))?
                );
            } else {
                println!(
                    "已下载图片 {} 至 {} ({} bytes)",
                    id,
                    output.display(),
                    bytes.len()
                );
            }
            Ok(())
        }
    }
}

fn detect_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("png") => "image/png",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("heic" | "heif") => "image/heic",
        _ => "application/octet-stream",
    }
}
