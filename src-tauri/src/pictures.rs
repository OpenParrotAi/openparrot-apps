use crate::{dto::MediaBlob, error::AppError, state::AppState};
use base64::Engine;
use reqwest::Method;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
#[cfg(desktop)]
use std::io::Read;
use tauri::State;
#[cfg(desktop)]
use tauri_plugin_dialog::DialogExt;
use ts_rs::TS;

const MAX_BYTES: usize = 20 * 1024 * 1024;
#[derive(Debug, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct PictureQuery {
    pub workspace_id: String,
    pub query: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub offset: usize,
}
fn root(workspace_id: &str) -> Result<String, AppError> {
    let id = uuid::Uuid::parse_str(workspace_id)
        .map_err(|_| AppError::validation("Invalid workspace id."))?;
    Ok(format!("/api/workspaces/{id}/pictures"))
}
fn name(raw: &str) -> Result<&str, AppError> {
    if raw.is_empty()
        || raw.len() > 180
        || raw.starts_with('.')
        || !raw
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(AppError::validation("Invalid picture filename."));
    }
    Ok(raw)
}
fn tags_valid(tags: &[String]) -> Result<(), AppError> {
    if tags.len() > 20 || tags.iter().any(|t| t.len() > 1024) {
        return Err(AppError::validation("Invalid picture hashtags."));
    }
    Ok(())
}
#[tauri::command]
pub async fn list_pictures(
    state: State<'_, AppState>,
    request: PictureQuery,
) -> Result<Value, AppError> {
    tags_valid(&request.tags)?;
    let query = request.query.unwrap_or_default();
    if query.len() > 800 {
        return Err(AppError::validation("Picture search is too long."));
    }
    let mut path = format!(
        "{}?offset={}&limit=24&query={}",
        root(&request.workspace_id)?,
        request.offset,
        urlencoding::encode(&query)
    );
    for tag in request.tags {
        path.push_str(&format!("&tag={}", urlencoding::encode(&tag)));
    }
    state.request(Method::GET, &path, None).await
}
#[tauri::command]
pub async fn picture_tags(
    state: State<'_, AppState>,
    workspace_id: String,
) -> Result<Value, AppError> {
    state
        .request(Method::GET, &format!("{}/tags", root(&workspace_id)?), None)
        .await
}
#[tauri::command]
pub async fn fetch_picture(
    state: State<'_, AppState>,
    workspace_id: String,
    file_name: String,
) -> Result<MediaBlob, AppError> {
    let path = format!("{}/{}", root(&workspace_id)?, name(&file_name)?);
    let (media_type, bytes) = state.request_bytes_bounded(&path, MAX_BYTES).await?;
    if !matches!(
        media_type.as_str(),
        "image/png" | "image/jpeg" | "image/gif" | "image/webp"
    ) {
        return Err(AppError::validation("Unsupported picture format."));
    }
    Ok(MediaBlob {
        media_type,
        size_bytes: bytes.len(),
        file_name: Some(file_name),
        base64_data: base64::engine::general_purpose::STANDARD.encode(bytes),
    })
}
#[tauri::command]
pub async fn update_picture_tags(
    state: State<'_, AppState>,
    workspace_id: String,
    file_name: String,
    tags: Vec<String>,
    expected_version: String,
) -> Result<Value, AppError> {
    tags_valid(&tags)?;
    if expected_version.len() > 64 {
        return Err(AppError::validation("Invalid picture version."));
    }
    state
        .request(
            Method::PUT,
            &format!("{}/{}/tags", root(&workspace_id)?, name(&file_name)?),
            Some(&json!({"tags":tags,"expectedVersion":expected_version})),
        )
        .await
}
#[tauri::command]
pub async fn delete_picture(
    state: State<'_, AppState>,
    workspace_id: String,
    file_name: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::DELETE,
            &format!("{}/{}", root(&workspace_id)?, name(&file_name)?),
            None,
        )
        .await
}
#[cfg(desktop)]
#[tauri::command]
pub async fn upload_picture(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    workspace_id: String,
    tags: Vec<String>,
) -> Result<Option<Value>, AppError> {
    let path = root(&workspace_id)?;
    tags_valid(&tags)?;
    let user = state.user_id().await?;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Pictures", &["png", "jpg", "jpeg", "webp", "gif"])
        .pick_file(move |file| {
            let _ = sender.send(file);
        });
    let Some(file) = receiver
        .await
        .map_err(|_| AppError::new("dialog_error", "The picture dialog could not be opened."))?
    else {
        return Ok(None);
    };
    let file = file
        .into_path()
        .map_err(|_| AppError::validation("Only local pictures are supported."))?;
    let (file_name, bytes) = tauri::async_runtime::spawn_blocking(move || {
        let opened = std::fs::File::open(&file)
            .map_err(|_| AppError::validation("The selected picture could not be read."))?;
        if !opened
            .metadata()
            .map_err(|_| AppError::validation("The selected picture could not be read."))?
            .is_file()
        {
            return Err(AppError::validation("Select a picture file."));
        }
        let mut bytes = Vec::new();
        opened
            .take((MAX_BYTES + 1) as u64)
            .read_to_end(&mut bytes)
            .map_err(|_| AppError::validation("The selected picture could not be read."))?;
        if bytes.is_empty() || bytes.len() > MAX_BYTES {
            return Err(AppError::validation("Pictures may be at most 20 MiB."));
        }
        Ok((
            file.file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("picture")
                .to_owned(),
            bytes,
        ))
    })
    .await
    .map_err(|_| AppError::validation("The selected picture could not be read."))??;
    if user != state.user_id().await? {
        return Err(AppError::unauthenticated());
    }
    state.request(Method::POST, &path, Some(&json!({"fileName":file_name,"base64Data":base64::engine::general_purpose::STANDARD.encode(bytes),"tags":tags}))).await.map(Some)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn picture_routes_cannot_escape() {
        for invalid in [
            "../secret.png",
            "x/y.png",
            "x?tag=y",
            ".metadata",
            "a\\b.png",
        ] {
            assert!(name(invalid).is_err());
        }
        assert!(root("../../admin").is_err());
        assert!(name("anlage-123.png").is_ok());
    }
}
