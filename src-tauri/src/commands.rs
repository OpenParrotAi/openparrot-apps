#![cfg_attr(any(target_os = "android", target_os = "ios"), allow(dead_code))]

use crate::{
    dto::{
        AdminApiRequest, ClientCompatibilityStatus, DownloadResult, DownloadWorkspaceNoteRequest,
        LegacyImportResult, LoginRequest, MediaBlob, MutationRequest, PasswordResetRedeemRequest,
        PasswordResetRequest, QuestionControl, QuestionSubmission, ScopedMutationRequest,
        SendMessageRequest, SessionSummary, TaskListRequest, UpdateStatus, UserScopeRequest,
        WorkflowMutationRequest, WorkflowPlanDocument,
    },
    error::AppError,
    state::AppState,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use reqwest::Method;
use serde_json::{Value, json};
use std::fs::OpenOptions;
use std::io::Write;
use std::path::Path;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::Manager;
use tauri::State;
use tauri_plugin_dialog::DialogExt;
#[cfg(any(target_os = "android", target_os = "ios"))]
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions as MobileOpenOptions};
use tauri_plugin_opener::OpenerExt;
use time::{OffsetDateTime, UtcOffset, macros::format_description};

fn segment(value: &str) -> String {
    urlencoding::encode(value).into_owned()
}
fn query(value: &str) -> String {
    urlencoding::encode(value).into_owned()
}

fn required_id(request: &AdminApiRequest) -> Result<String, AppError> {
    request
        .id
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(segment)
        .ok_or_else(|| {
            AppError::validation("The requested administrator resource is missing an id.")
        })
}

fn required_secondary_id(request: &AdminApiRequest) -> Result<String, AppError> {
    request
        .secondary_id
        .as_deref()
        .filter(|value| !value.trim().is_empty())
        .map(segment)
        .ok_or_else(|| {
            AppError::validation("The requested administrator resource is missing a secondary id.")
        })
}

fn agent_channel_path(request: &AdminApiRequest, channel: &str) -> Result<String, AppError> {
    Ok(format!(
        "/api/admin/settings/agents/{}/channels/{}",
        required_id(request)?,
        segment(channel)
    ))
}

const EMAIL_ACCOUNTS_PATH: &str = "/api/channels/email/accounts";

fn email_account_path(request: &AdminApiRequest) -> Result<String, AppError> {
    Ok(format!("{EMAIL_ACCOUNTS_PATH}/{}", required_id(request)?))
}

fn email_polling_path(request: &AdminApiRequest) -> Result<String, AppError> {
    Ok(format!("{}/polling", email_account_path(request)?))
}

fn email_rules_path(request: &AdminApiRequest) -> Result<String, AppError> {
    Ok(format!("{}/rules", email_account_path(request)?))
}

fn email_rule_path(request: &AdminApiRequest) -> Result<String, AppError> {
    Ok(format!(
        "{}/{}",
        email_rules_path(request)?,
        required_secondary_id(request)?
    ))
}

fn email_rule_reorder_path(request: &AdminApiRequest) -> Result<String, AppError> {
    Ok(format!("{}/reorder", email_rules_path(request)?))
}

fn admin_query(request: &AdminApiRequest, allowed: &[&str]) -> String {
    let values = request
        .query
        .as_ref()
        .into_iter()
        .flat_map(|values| values.iter());
    let encoded = values
        .filter(|(key, value)| allowed.contains(&key.as_str()) && !value.is_empty())
        .map(|(key, value)| format!("{}={}", query(key), query(value)))
        .collect::<Vec<_>>();
    if encoded.is_empty() {
        String::new()
    } else {
        format!("?{}", encoded.join("&"))
    }
}

fn allowed_media_path(path: &str) -> bool {
    path == "/api/users/me/avatar"
        || path
            .strip_prefix("/api/agents/")
            .and_then(|value| value.strip_suffix("/avatar"))
            .is_some_and(|agent_id| {
                !agent_id.is_empty()
                    && !agent_id.contains('/')
                    && !agent_id.contains("..")
                    && !agent_id.contains(['?', '#', '\\'])
            })
}

const ASSIGNED_AGENTS_PATH: &str = "/api/users/me/agents";

fn chat_messages_path(agent_id: &str, user_id: &str) -> String {
    format!(
        "/api/sessions/{}/messages?userId={}&channel=App",
        segment(agent_id),
        query(user_id)
    )
}

fn chat_messages_page_path(
    agent_id: &str,
    user_id: &str,
    chat_session_id: Option<&str>,
    cursor: Option<&str>,
) -> String {
    let path = scoped_chat_path(chat_messages_path(agent_id, user_id), chat_session_id);
    match cursor.filter(|value| !value.is_empty()) {
        Some(value) => format!("{path}&cursor={}", query(value)),
        None => path,
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn chat_message_pair_path(
    agent_id: &str,
    user_id: &str,
    chat_session_id: &str,
    message_id: &str,
) -> String {
    format!(
        "/api/sessions/{}/messages/{}/pair?userId={}&chatSessionId={}",
        segment(agent_id),
        segment(message_id),
        query(user_id),
        query(chat_session_id)
    )
}

fn chat_usage_path(agent_id: &str, chat_session_id: &str) -> Result<String, AppError> {
    if agent_id.trim().is_empty() || chat_session_id.trim().is_empty() {
        return Err(AppError::validation(
            "An agent and chat session are required.",
        ));
    }
    Ok(format!(
        "/api/agents/{}/chat-sessions/{}/usage",
        segment(agent_id),
        segment(chat_session_id)
    ))
}

fn chat_activity_path(agent_id: &str, chat_session_id: &str) -> String {
    format!(
        "/api/agents/{}/chat-sessions/{}/activity",
        segment(agent_id),
        segment(chat_session_id)
    )
}

fn history_compression_path(agent_id: &str, user_id: &str, current: bool) -> String {
    format!(
        "/api/sessions/{}/history-compressions{}?userId={}",
        segment(agent_id),
        if current { "/current" } else { "" },
        query(user_id)
    )
}

fn normalize_attachment_kind(media_type: &str) -> &'static str {
    if media_type.starts_with("image/") {
        "Image"
    } else if media_type.starts_with("audio/") {
        "Audio"
    } else if media_type.starts_with("video/") {
        "Video"
    } else {
        "Document"
    }
}

fn attachment_media_type(file_name: &str, bytes: &[u8]) -> String {
    let content_type = match image::guess_format(bytes) {
        Ok(image::ImageFormat::Gif) => Some("image/gif"),
        Ok(image::ImageFormat::Jpeg) => Some("image/jpeg"),
        Ok(image::ImageFormat::Png) => Some("image/png"),
        Ok(image::ImageFormat::WebP) => Some("image/webp"),
        _ if bytes.starts_with(b"%PDF-") => Some("application/pdf"),
        _ => None,
    };
    content_type.map(str::to_owned).unwrap_or_else(|| {
        mime_guess::from_path(file_name)
            .first_or_octet_stream()
            .to_string()
    })
}

fn chat_message_body(
    mut request: SendMessageRequest,
    user_id: &str,
    requested_at: OffsetDateTime,
) -> Result<Value, AppError> {
    for attachment in &mut request.attachments {
        if attachment.size_bytes > 5 * 1024 * 1024 {
            return Err(AppError::validation("Attachments may not exceed 5 MB."));
        }
        attachment.kind = normalize_attachment_kind(&attachment.media_type).to_string();
    }

    let requested_at = requested_at
        .to_offset(UtcOffset::UTC)
        .format(format_description!(
            "[year]-[month]-[day]T[hour]:[minute]:[second].[subsecond digits:3]Z"
        ))
        .map_err(|_| {
            AppError::new(
                "invalid_request_time",
                "The request time could not be formatted.",
            )
        })?;

    Ok(json!({
        "agentId": request.agent_id,
        "chatSessionId": request.chat_session_id,
        "userId": user_id,
        "message": request.message,
        "channel": "App",
        "requestedAt": requested_at,
        "attachments": request.attachments,
        "persistRequestMessageToSession": true,
        "loadConversationHistory": true,
    }))
}

#[tauri::command]
pub async fn initialize_session(state: State<'_, AppState>) -> Result<SessionSummary, AppError> {
    Ok(state.initialize().await)
}

#[tauri::command]
pub async fn session_summary(state: State<'_, AppState>) -> Result<SessionSummary, AppError> {
    Ok(state.summary(false).await)
}

#[tauri::command]
pub async fn check_backend_connection(
    state: State<'_, AppState>,
    base_url: String,
) -> Result<openparrot_core::BackendConnectionStatus, AppError> {
    state.check_backend_connection(&base_url).await
}

#[tauri::command]
pub async fn compatibility_status(
    state: State<'_, AppState>,
) -> Result<ClientCompatibilityStatus, AppError> {
    Ok(state.compatibility_status().await)
}

#[tauri::command]
pub async fn check_client_compatibility(
    state: State<'_, AppState>,
    base_url: String,
) -> Result<ClientCompatibilityStatus, AppError> {
    Ok(state.check_compatibility(&base_url).await)
}

#[tauri::command]
pub async fn clear_compatibility_for_server_change(
    state: State<'_, AppState>,
) -> Result<ClientCompatibilityStatus, AppError> {
    Ok(state.clear_compatibility_for_server_change().await)
}

#[tauri::command]
pub async fn check_for_updates(state: State<'_, AppState>) -> Result<UpdateStatus, AppError> {
    Ok(state
        .check_for_updates(std::env::consts::OS, std::env::consts::ARCH)
        .await)
}

#[tauri::command]
pub fn open_release_download(app: tauri::AppHandle, url: String) -> Result<(), AppError> {
    if !openparrot_core::is_allowed_download_url(&url) {
        return Err(AppError::validation(
            "The download URL is not an approved OpenParrotAI release URL.",
        ));
    }
    app.opener().open_url(url, None::<String>).map_err(|_| {
        AppError::new(
            "download_link_failed",
            "The download link could not be opened.",
        )
    })
}

#[tauri::command]
pub async fn import_legacy_session(
    state: State<'_, AppState>,
) -> Result<LegacyImportResult, AppError> {
    state.import_legacy_session().await
}

#[tauri::command]
pub async fn login(
    state: State<'_, AppState>,
    request: LoginRequest,
) -> Result<SessionSummary, AppError> {
    state
        .login(&request.base_url, &request.email, &request.password)
        .await
}

#[tauri::command]
pub async fn request_password_reset(
    state: State<'_, AppState>,
    request: PasswordResetRequest,
) -> Result<String, AppError> {
    state
        .request_password_reset(&request.base_url, &request.email)
        .await
}

#[tauri::command]
pub async fn redeem_password_reset(
    state: State<'_, AppState>,
    request: PasswordResetRedeemRequest,
) -> Result<(), AppError> {
    state
        .redeem_password_reset(&request.base_url, &request.token, &request.new_password)
        .await
}

#[tauri::command]
pub async fn logout(state: State<'_, AppState>) -> Result<SessionSummary, AppError> {
    state.logout().await
}

#[tauri::command]
pub async fn delete_account(state: State<'_, AppState>) -> Result<SessionSummary, AppError> {
    state.delete_account().await
}

#[tauri::command]
pub async fn list_agents(state: State<'_, AppState>) -> Result<Value, AppError> {
    state.request(Method::GET, ASSIGNED_AGENTS_PATH, None).await
}

#[tauri::command]
pub async fn get_agent(state: State<'_, AppState>, agent_id: String) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!("/api/agents/{}", segment(&agent_id)),
            None,
        )
        .await
}

#[tauri::command]
pub async fn get_agent_order(state: State<'_, AppState>) -> Result<Vec<String>, AppError> {
    state.get_agent_order().await
}

#[tauri::command]
pub async fn save_agent_order(
    state: State<'_, AppState>,
    order: Vec<String>,
) -> Result<(), AppError> {
    state.save_agent_order(&order).await
}

#[tauri::command]
pub async fn get_chat_messages(
    state: State<'_, AppState>,
    agent_id: String,
    chat_session_id: Option<String>,
    cursor: Option<String>,
) -> Result<Value, AppError> {
    let user_id = state.user_id().await?;
    state
        .request(
            Method::GET,
            &chat_messages_page_path(
                &agent_id,
                &user_id,
                chat_session_id.as_deref(),
                cursor.as_deref(),
            ),
            None,
        )
        .await
}

#[tauri::command]
pub async fn get_chat_usage(
    state: State<'_, AppState>,
    agent_id: String,
    chat_session_id: String,
) -> Result<Value, AppError> {
    let path = chat_usage_path(&agent_id, &chat_session_id)?;
    state.request(Method::GET, &path, None).await
}

#[tauri::command]
pub async fn get_chat_activity(
    state: State<'_, AppState>,
    agent_id: String,
    chat_session_id: String,
) -> Result<Value, AppError> {
    if agent_id.trim().is_empty() || chat_session_id.trim().is_empty() {
        return Err(AppError::validation(
            "An agent and chat session are required.",
        ));
    }
    state
        .request(
            Method::GET,
            &chat_activity_path(&agent_id, &chat_session_id),
            None,
        )
        .await
}

#[tauri::command]
pub async fn send_chat_message(
    state: State<'_, AppState>,
    request: SendMessageRequest,
) -> Result<Value, AppError> {
    let user_id = state.user_id().await?;
    let body = chat_message_body(request, &user_id, OffsetDateTime::now_utc())?;
    state
        .request(Method::POST, "/api/messages", Some(&body))
        .await
}

#[tauri::command]
pub async fn clear_chat_history(
    state: State<'_, AppState>,
    agent_id: String,
    chat_session_id: Option<String>,
) -> Result<Value, AppError> {
    let user_id = state.user_id().await?;
    state
        .request(
            Method::DELETE,
            &scoped_chat_path(
                chat_messages_path(&agent_id, &user_id),
                chat_session_id.as_deref(),
            ),
            None,
        )
        .await
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn delete_chat_message_pair(
    state: State<'_, AppState>,
    agent_id: String,
    chat_session_id: String,
    message_id: String,
) -> Result<Value, AppError> {
    if agent_id.trim().is_empty()
        || chat_session_id.trim().is_empty()
        || message_id.trim().is_empty()
    {
        return Err(AppError::validation(
            "An agent, chat session and message are required.",
        ));
    }
    let user_id = state.user_id().await?;
    state
        .request(
            Method::DELETE,
            &chat_message_pair_path(&agent_id, &user_id, &chat_session_id, &message_id),
            None,
        )
        .await
}

#[tauri::command]
pub async fn start_chat_history_compression(
    state: State<'_, AppState>,
    agent_id: String,
    chat_session_id: Option<String>,
) -> Result<Value, AppError> {
    let user_id = state.user_id().await?;
    state
        .request(
            Method::POST,
            &scoped_chat_path(
                history_compression_path(&agent_id, &user_id, false),
                chat_session_id.as_deref(),
            ),
            None,
        )
        .await
}

#[tauri::command]
pub async fn get_chat_history_compression(
    state: State<'_, AppState>,
    agent_id: String,
    chat_session_id: Option<String>,
) -> Result<Value, AppError> {
    let user_id = state.user_id().await?;
    state
        .request(
            Method::GET,
            &scoped_chat_path(
                history_compression_path(&agent_id, &user_id, true),
                chat_session_id.as_deref(),
            ),
            None,
        )
        .await
}

#[tauri::command]
pub async fn get_agent_memory(
    state: State<'_, AppState>,
    agent_id: String,
) -> Result<Value, AppError> {
    let user_id = state.user_id().await?;
    match state
        .request(Method::GET, &agent_memory_path(&agent_id, &user_id), None)
        .await
    {
        Ok(value) => Ok(value),
        Err(error) if error.status == Some(404) => Ok(json!({
            "agentId": agent_id,
            "userId": user_id,
            "memory": "",
        })),
        Err(error) => Err(error),
    }
}

fn agent_memory_path(agent_id: &str, user_id: &str) -> String {
    format!(
        "/api/agents/{}/memory?userId={}",
        segment(agent_id),
        query(user_id)
    )
}

fn agent_memory_body(memory: &str) -> Value {
    json!({ "content": memory, "mode": "replace" })
}

#[tauri::command]
pub async fn save_agent_memory(
    state: State<'_, AppState>,
    agent_id: String,
    memory: String,
) -> Result<Value, AppError> {
    let user_id = state.user_id().await?;
    let body = agent_memory_body(&memory);
    state
        .request(
            Method::PUT,
            &agent_memory_path(&agent_id, &user_id),
            Some(&body),
        )
        .await
}

#[tauri::command]
pub async fn list_tasks(
    state: State<'_, AppState>,
    request: TaskListRequest,
) -> Result<Value, AppError> {
    let user = state.effective_user_id(request.user_id.as_deref()).await?;
    state
        .request(
            Method::GET,
            &task_list_path(&user, request.agent_id.as_deref()),
            None,
        )
        .await
}

fn task_list_path(user_id: &str, agent_id: Option<&str>) -> String {
    let agent = agent_id
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(|value| format!("&agentId={}", query(value)))
        .unwrap_or_default();
    format!("/api/tasks?userId={}{}", query(user_id), agent)
}

fn scoped_body(mut body: Value, field: &str, value: &str) -> Result<Value, AppError> {
    let object = body
        .as_object_mut()
        .ok_or_else(|| AppError::validation("The mutation body must be a JSON object."))?;
    object.insert(field.to_owned(), Value::String(value.to_owned()));
    Ok(body)
}

fn task_delete_path(task_id: &str, user_id: &str) -> String {
    format!("/api/tasks/{}?userId={}", segment(task_id), query(user_id))
}

fn task_dispatch_path(task_id: &str) -> String {
    format!("/api/tasks/{}/dispatch", segment(task_id))
}

fn task_dispatch_body(user_id: &str) -> Value {
    json!({"userId": user_id})
}

#[tauri::command]
pub async fn create_task(
    state: State<'_, AppState>,
    request: ScopedMutationRequest,
) -> Result<Value, AppError> {
    let user = state.effective_user_id(request.user_id.as_deref()).await?;
    let body = scoped_body(request.body, "userId", &user)?;
    state.request(Method::POST, "/api/tasks", Some(&body)).await
}

#[tauri::command]
pub async fn update_task(
    state: State<'_, AppState>,
    task_id: String,
    request: ScopedMutationRequest,
) -> Result<Value, AppError> {
    let user = state.effective_user_id(request.user_id.as_deref()).await?;
    let body = scoped_body(request.body, "userId", &user)?;
    state
        .request(
            Method::PUT,
            &format!("/api/tasks/{}", segment(&task_id)),
            Some(&body),
        )
        .await
}

#[tauri::command]
pub async fn delete_task(
    state: State<'_, AppState>,
    task_id: String,
    request: UserScopeRequest,
) -> Result<Value, AppError> {
    let user = state.effective_user_id(request.user_id.as_deref()).await?;
    state
        .request(Method::DELETE, &task_delete_path(&task_id, &user), None)
        .await
}

#[tauri::command]
pub async fn dispatch_task(
    state: State<'_, AppState>,
    task_id: String,
    request: UserScopeRequest,
) -> Result<Value, AppError> {
    let user = state.effective_user_id(request.user_id.as_deref()).await?;
    state
        .request(
            Method::POST,
            &task_dispatch_path(&task_id),
            Some(&task_dispatch_body(&user)),
        )
        .await
}

#[tauri::command]
pub async fn get_personal_vault(state: State<'_, AppState>) -> Result<Value, AppError> {
    state
        .request(Method::GET, "/api/users/me/vault", None)
        .await
}

#[tauri::command]
pub async fn save_personal_vault_preferences(
    state: State<'_, AppState>,
    body: crate::dto::PersonalVaultPreferences,
) -> Result<Value, AppError> {
    state
        .request(
            Method::PUT,
            "/api/users/me/vault/preferences",
            Some(&serde_json::to_value(body)?),
        )
        .await
}

#[tauri::command]
pub async fn list_workspaces(state: State<'_, AppState>) -> Result<Value, AppError> {
    state.request(Method::GET, "/api/workspaces", None).await
}

#[tauri::command]
pub async fn list_workspace_entries(
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!(
                "/api/workspaces/{}/entries?path={}",
                segment(&workspace_id),
                query(&path)
            ),
            None,
        )
        .await
}

#[tauri::command]
pub async fn list_workspace_folders(
    state: State<'_, AppState>,
    workspace_id: String,
    search: Option<String>,
    path: Option<String>,
) -> Result<Value, AppError> {
    let search = search.unwrap_or_default();
    let path = path.unwrap_or_default();
    state
        .request(
            Method::GET,
            &workspace_folders_path(&workspace_id, &search, &path),
            None,
        )
        .await
}

fn workspace_folders_path(workspace_id: &str, search: &str, path: &str) -> String {
    format!(
        "/api/workspaces/{}/folders?query={}&path={}&maxResults=100",
        segment(workspace_id),
        query(search),
        query(path)
    )
}

#[tauri::command]
pub async fn search_workspace(
    state: State<'_, AppState>,
    workspace_id: String,
    search: String,
    path: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!(
                "/api/workspaces/{}/search?query={}&path={}&maxResults=50",
                segment(&workspace_id),
                query(&search),
                query(&path)
            ),
            None,
        )
        .await
}

#[tauri::command]
pub async fn preview_workspace_entry(
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!(
                "/api/workspaces/{}/preview?path={}",
                segment(&workspace_id),
                query(&path)
            ),
            None,
        )
        .await
}

fn workspace_download_path(workspace_id: &str, path: &str) -> Result<String, AppError> {
    let normalized = path.replace('\\', "/");
    if workspace_id.is_empty()
        || workspace_id.len() > 256
        || workspace_id
            .chars()
            .any(|c| c.is_control() || "/\\:".contains(c))
        || matches!(workspace_id, "." | "..")
        || path.is_empty()
        || path.len() > 4096
        || normalized.starts_with('/')
        || normalized.chars().any(|c| c.is_control() || c == ':')
        || normalized
            .split('/')
            .any(|part| part.is_empty() || matches!(part, "." | ".."))
    {
        return Err(AppError::validation(
            "Workspace download requires a relative file path.",
        ));
    }
    Ok(format!(
        "/api/workspaces/{}/download?path={}",
        segment(workspace_id),
        query(&normalized)
    ))
}

#[tauri::command]
pub async fn download_workspace_file(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    workspace_id: String,
    path: String,
) -> Result<DownloadResult, AppError> {
    let url = workspace_download_path(&workspace_id, &path)?;
    let (_, bytes) = state
        .request_bytes_bounded(&url, MAX_NOTE_DOWNLOAD_BYTES)
        .await
        .map_err(|error| {
            if error.status == Some(404) {
                AppError::new(
                    "download_unavailable",
                    "The file is unavailable or this backend does not support file downloads.",
                )
                .status(404)
            } else if error.code == "response_too_large" {
                AppError::new(
                    "download_too_large",
                    "Workspace file exceeds the 10 MiB download limit.",
                )
                .status(413)
            } else {
                error
            }
        })?;
    let safe_name = safe_download_file_name(&path);
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let directory = app.path().download_dir().map_err(|_| {
            AppError::new(
                "download_unavailable",
                "The Downloads folder is unavailable.",
            )
        })?;
        tauri::async_runtime::spawn_blocking(move || {
            write_file_download(&directory, &safe_name, &bytes)
        })
        .await
        .map_err(|_| {
            AppError::new(
                "download_failed",
                "The workspace file could not be downloaded.",
            )
        })?
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let (sender, receiver) = tokio::sync::oneshot::channel();
        app.dialog()
            .file()
            .set_file_name(&safe_name)
            .save_file(move |selection| {
                let _ = sender.send(selection);
            });
        let selection = receiver
            .await
            .map_err(|_| AppError::new("dialog_error", "The save dialog could not be opened."))?
            .ok_or_else(|| AppError::new("dialog_cancelled", "Saving the file was cancelled."))?;
        write_mobile_selection(&app, &selection, &bytes)?;
        Ok(DownloadResult {
            file_name: selected_file_name(&selection, &safe_name),
        })
    }
}

const MAX_NOTE_DOWNLOAD_BYTES: usize = 10 * 1024 * 1024;

fn safe_markdown_file_name(raw: &str) -> String {
    let basename = Path::new(raw.trim())
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("note.md");
    let mut safe = basename
        .chars()
        .filter(|character| {
            !character.is_control()
                && !matches!(
                    character,
                    '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'
                )
        })
        .collect::<String>();
    safe = safe.trim_matches([' ', '.']).trim().to_string();
    if safe.is_empty() {
        safe = "note.md".into();
    }
    let lower = safe.to_lowercase();
    if !lower.ends_with(".md") && !lower.ends_with(".markdown") {
        safe.push_str(".md");
    }
    safe
}

fn collision_name(file_name: &str, number: usize) -> String {
    if number == 1 {
        return file_name.to_string();
    }
    let path = Path::new(file_name);
    let stem = path
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("note");
    match path.extension().and_then(|value| value.to_str()) {
        Some(extension) => format!("{stem} ({number}).{extension}"),
        None => format!("{stem} ({number})"),
    }
}

fn write_note_download(
    directory: &Path,
    request: &DownloadWorkspaceNoteRequest,
) -> Result<DownloadResult, AppError> {
    write_file_download(
        directory,
        &safe_markdown_file_name(&request.file_name),
        request.content.as_bytes(),
    )
}

fn safe_download_file_name(raw: &str) -> String {
    let normalized = raw.replace('\\', "/");
    let name = normalized.rsplit('/').next().unwrap_or("download");
    let safe: String = name
        .chars()
        .filter(|c| !c.is_control() && !"<>:\"/\\|?*".contains(*c))
        .collect();
    let safe = safe.trim_matches([' ', '.']);
    if safe.is_empty() {
        return "download".into();
    }
    let stem = safe.split('.').next().unwrap_or("").to_ascii_uppercase();
    if matches!(
        stem.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    ) {
        format!("download-{safe}")
    } else {
        safe.into()
    }
}

fn write_file_download(
    directory: &Path,
    raw_name: &str,
    bytes: &[u8],
) -> Result<DownloadResult, AppError> {
    if bytes.len() > MAX_NOTE_DOWNLOAD_BYTES {
        return Err(AppError::validation(
            "The workspace file is too large to download.",
        ));
    }
    std::fs::create_dir_all(directory).map_err(|_| {
        AppError::new(
            "download_unavailable",
            "The Downloads folder is unavailable.",
        )
    })?;
    let safe_name = safe_download_file_name(raw_name);
    let temporary = directory.join(format!(".openparrot-{}.tmp", uuid::Uuid::new_v4()));
    let write_result = (|| -> std::io::Result<()> {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary)?;
        file.write_all(bytes)?;
        file.sync_all()
    })();
    if write_result.is_err() {
        let _ = std::fs::remove_file(&temporary);
        return Err(AppError::new(
            "download_failed",
            "The workspace file could not be downloaded.",
        ));
    }

    for number in 1..10_000 {
        let file_name = collision_name(&safe_name, number);
        let destination = directory.join(&file_name);
        match std::fs::hard_link(&temporary, &destination) {
            Ok(()) => {
                let _ = std::fs::remove_file(&temporary);
                return Ok(DownloadResult { file_name });
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => {
                let _ = std::fs::remove_file(&temporary);
                return Err(AppError::new(
                    "download_failed",
                    "The workspace file could not be downloaded.",
                ));
            }
        }
    }
    let _ = std::fs::remove_file(&temporary);
    Err(AppError::new(
        "download_failed",
        "A free download filename could not be found.",
    ))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn download_workspace_note(
    app: tauri::AppHandle,
    request: DownloadWorkspaceNoteRequest,
) -> Result<DownloadResult, AppError> {
    let directory = app.path().download_dir().map_err(|_| {
        AppError::new(
            "download_unavailable",
            "The Downloads folder is unavailable.",
        )
    })?;
    tauri::async_runtime::spawn_blocking(move || write_note_download(&directory, &request))
        .await
        .map_err(|_| {
            AppError::new(
                "download_failed",
                "The Markdown note could not be downloaded.",
            )
        })?
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn download_workspace_note(
    app: tauri::AppHandle,
    request: DownloadWorkspaceNoteRequest,
) -> Result<DownloadResult, AppError> {
    if request.content.len() > MAX_NOTE_DOWNLOAD_BYTES {
        return Err(AppError::validation(
            "The Markdown note is too large to download.",
        ));
    }
    let safe_name = safe_markdown_file_name(&request.file_name);
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter("Markdown", &["md", "markdown"])
        .set_file_name(&safe_name)
        .save_file(move |selection| {
            let _ = sender.send(selection);
        });
    let selection = receiver
        .await
        .map_err(|_| AppError::new("dialog_error", "The save dialog could not be opened."))?
        .ok_or_else(|| AppError::new("dialog_cancelled", "Saving the note was cancelled."))?;
    write_mobile_selection(&app, &selection, request.content.as_bytes())?;
    Ok(DownloadResult {
        file_name: selected_file_name(&selection, &safe_name),
    })
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn selected_file_name(selection: &FilePath, fallback: &str) -> String {
    let name = match selection {
        FilePath::Path(path) => path
            .file_name()
            .and_then(|value| value.to_str())
            .map(str::to_owned),
        FilePath::Url(url) => urlencoding::decode(url.path()).ok().and_then(|path| {
            Path::new(path.as_ref())
                .file_name()
                .and_then(|value| value.to_str())
                .map(str::to_owned)
        }),
    };
    name.filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| fallback.to_owned())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn write_mobile_selection(
    app: &tauri::AppHandle,
    selection: &FilePath,
    content: &[u8],
) -> Result<(), AppError> {
    let mut options = MobileOpenOptions::new();
    options.write(true).create(true).truncate(true);
    let result = app
        .fs()
        .open(selection.clone(), options)
        .and_then(|mut file| {
            file.write_all(content)?;
            file.flush()
        });
    stop_security_scoped_access(app, selection);
    result.map_err(|_| {
        AppError::new(
            "download_failed",
            "The Markdown note could not be saved to the selected document.",
        )
    })
}

#[cfg(target_os = "ios")]
fn stop_security_scoped_access(app: &tauri::AppHandle, selection: &FilePath) {
    if matches!(selection, FilePath::Url(url) if url.scheme() == "file") {
        let _ = app
            .fs()
            .stop_accessing_security_scoped_resource(selection.clone());
    }
}

#[cfg(target_os = "android")]
fn stop_security_scoped_access(_app: &tauri::AppHandle, _selection: &FilePath) {}

fn workflow_plan_path(plan_id: &str) -> String {
    format!("/api/admin/route/plans/{}", segment(plan_id))
}

#[tauri::command]
pub async fn admin_get_workflow_plan(
    state: State<'_, AppState>,
    plan_id: String,
) -> Result<WorkflowPlanDocument, AppError> {
    state.require_admin().await?;
    let value = state
        .request(Method::GET, &workflow_plan_path(&plan_id), None)
        .await?;
    serde_json::from_value(value).map_err(|_| {
        AppError::new(
            "invalid_response",
            "The workflow plan response could not be read.",
        )
    })
}

#[tauri::command]
pub async fn mutate_workspace_entry(
    state: State<'_, AppState>,
    workspace_id: String,
    action: String,
    body: Value,
) -> Result<Value, AppError> {
    let id = segment(&workspace_id);
    let (method, path) = match action.as_str() {
        "saveFile" => (Method::PUT, format!("/api/workspaces/{id}/files")),
        "createFile" => (Method::POST, format!("/api/workspaces/{id}/files")),
        "createFolder" => (Method::POST, format!("/api/workspaces/{id}/folders")),
        "rename" => (Method::PATCH, format!("/api/workspaces/{id}/entries")),
        "move" => (Method::POST, format!("/api/workspaces/{id}/entries/move")),
        "delete" => (Method::DELETE, format!("/api/workspaces/{id}/entries")),
        _ => return Err(AppError::validation("Unsupported workspace action.")),
    };
    state.request(method, &path, Some(&body)).await
}

#[tauri::command]
pub async fn list_workflows(state: State<'_, AppState>) -> Result<Value, AppError> {
    state.request(Method::GET, "/api/workflows", None).await
}

#[tauri::command]
pub async fn invocation_catalog(
    state: State<'_, AppState>,
    agent_id: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!("/api/invocations/catalog?agentId={}", query(&agent_id)),
            None,
        )
        .await
}

#[tauri::command]
pub async fn save_workflow(
    state: State<'_, AppState>,
    request: WorkflowMutationRequest,
) -> Result<Value, AppError> {
    let user = state.user_id().await?;
    let template_id = normalized_workflow_template_id(request.template_id)?;
    let body = scoped_body(request.body, "ownerUserId", &user)?;
    state
        .request(Method::PUT, &workflow_save_path(&template_id), Some(&body))
        .await
}

fn normalized_workflow_template_id(template_id: String) -> Result<String, AppError> {
    let template_id = template_id.trim();
    if template_id.is_empty() {
        return Err(AppError::validation(
            "The workflow template ID is required.",
        ));
    }
    Ok(template_id.to_owned())
}

fn workflow_save_path(template_id: &str) -> String {
    format!("/api/workflows/{}", segment(template_id))
}

fn workflow_delete_path(template_id: &str) -> String {
    format!("/api/workflows/{}", segment(template_id))
}

fn workflow_run_path(template_id: &str) -> String {
    format!("/api/workflows/{}/runs", segment(template_id))
}

fn workflow_cancel_path(template_id: &str, plan_id: &str) -> String {
    format!(
        "/api/workflows/{}/runs/{}/cancel",
        segment(template_id),
        segment(plan_id)
    )
}

#[tauri::command]
pub async fn delete_workflow(
    state: State<'_, AppState>,
    workflow_id: String,
) -> Result<Value, AppError> {
    state
        .request(Method::DELETE, &workflow_delete_path(&workflow_id), None)
        .await
}

#[tauri::command]
pub async fn workflow_deletion_impact(
    state: State<'_, AppState>,
    workflow_id: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!("/api/workflows/{}/deletion-impact", segment(&workflow_id)),
            None,
        )
        .await
}

#[tauri::command]
pub async fn run_workflow(
    state: State<'_, AppState>,
    workflow_id: String,
    input: Option<String>,
    execution_agent_id: Option<String>,
    workflow_result_plan_id: Option<String>,
) -> Result<Value, AppError> {
    state
        .request(
            Method::POST,
            &workflow_run_path(&workflow_id),
            Some(&json!({"channel": "App", "input": input, "executionAgentId": execution_agent_id, "workflowResultPlanId": workflow_result_plan_id})),
        )
        .await
}

#[tauri::command]
pub async fn list_workflow_runs(
    state: State<'_, AppState>,
    workflow_id: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!("/api/workflows/{}/runs", segment(&workflow_id)),
            None,
        )
        .await
}

#[tauri::command]
pub async fn stop_workflow_run(
    state: State<'_, AppState>,
    workflow_id: String,
    run_id: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::POST,
            &workflow_cancel_path(&workflow_id, &run_id),
            Some(&json!({})),
        )
        .await
}

#[tauri::command]
pub async fn list_workflow_result_shares(
    state: State<'_, AppState>,
    plan_id: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!("/api/workflow-results/{}/shares", segment(&plan_id)),
            None,
        )
        .await
}

#[tauri::command]
pub async fn share_workflow_result(
    state: State<'_, AppState>,
    plan_id: String,
    recipient_email: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::POST,
            &format!("/api/workflow-results/{}/shares", segment(&plan_id)),
            Some(&json!({"recipientEmail": recipient_email})),
        )
        .await
}

#[tauri::command]
pub async fn revoke_workflow_result_share(
    state: State<'_, AppState>,
    plan_id: String,
    grantee_user_id: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::DELETE,
            &format!(
                "/api/workflow-results/{}/shares/{}",
                segment(&plan_id),
                segment(&grantee_user_id)
            ),
            None,
        )
        .await
}

fn workflow_result_delete_path(plan_id: &str) -> String {
    format!("/api/workflow-results/{}", segment(plan_id))
}

#[tauri::command]
pub async fn delete_workflow_result(
    state: State<'_, AppState>,
    plan_id: String,
) -> Result<Value, AppError> {
    state
        .request(Method::DELETE, &workflow_result_delete_path(&plan_id), None)
        .await
}

#[tauri::command]
pub async fn delegation_targets(
    state: State<'_, AppState>,
    agent_id: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!("/api/agents/{}/delegation-targets", segment(&agent_id)),
            None,
        )
        .await
}

#[tauri::command]
pub async fn list_jobs(
    state: State<'_, AppState>,
    request: UserScopeRequest,
) -> Result<Value, AppError> {
    let current_user = state.user_id().await?;
    let effective_user = state.effective_user_id(request.user_id.as_deref()).await?;
    let path = jobs_list_path(&current_user, &effective_user);
    state.request(Method::GET, &path, None).await
}

fn jobs_list_path(current_user_id: &str, effective_user_id: &str) -> String {
    if current_user_id == effective_user_id {
        "/api/jobs".into()
    } else {
        format!(
            "/api/admin/settings/jobs?creatorUserId={}",
            query(effective_user_id)
        )
    }
}

#[tauri::command]
pub async fn save_job(
    state: State<'_, AppState>,
    user_id: Option<String>,
    agent_id: String,
    request: MutationRequest,
) -> Result<Value, AppError> {
    let user = state.effective_user_id(user_id.as_deref()).await?;
    let id = request
        .id
        .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
    let body = scoped_body(request.body, "creatorUserId", &user)?;
    state
        .request(
            Method::PUT,
            &format!("/api/agents/{}/jobs/{}", segment(&agent_id), segment(&id)),
            Some(&body),
        )
        .await
}

#[tauri::command]
pub async fn delete_job(
    state: State<'_, AppState>,
    user_id: Option<String>,
    agent_id: String,
    job_id: String,
) -> Result<Value, AppError> {
    let _user = state.effective_user_id(user_id.as_deref()).await?;
    state
        .request(
            Method::DELETE,
            &format!(
                "/api/agents/{}/jobs/{}",
                segment(&agent_id),
                segment(&job_id)
            ),
            None,
        )
        .await
}

#[tauri::command]
pub async fn job_deletion_impact(
    state: State<'_, AppState>,
    agent_id: String,
    job_id: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!(
                "/api/agents/{}/jobs/{}/deletion-impact",
                segment(&agent_id),
                segment(&job_id)
            ),
            None,
        )
        .await
}

#[tauri::command]
pub async fn list_skills(state: State<'_, AppState>) -> Result<Value, AppError> {
    state.request(Method::GET, "/api/skills", None).await
}

#[tauri::command]
pub async fn save_skill(
    state: State<'_, AppState>,
    request: MutationRequest,
) -> Result<Value, AppError> {
    let (method, path) = match request.id {
        Some(id) => (Method::PUT, format!("/api/skills/{}", segment(&id))),
        None => (Method::POST, "/api/skills".into()),
    };
    state.request(method, &path, Some(&request.body)).await
}

#[tauri::command]
pub async fn delete_skill(state: State<'_, AppState>, name: String) -> Result<Value, AppError> {
    state
        .request(
            Method::DELETE,
            &format!("/api/skills/{}", segment(&name)),
            None,
        )
        .await
}

#[tauri::command]
pub async fn skill_deletion_impact(
    state: State<'_, AppState>,
    name: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::GET,
            &format!("/api/skills/{}/deletion-impact", segment(&name)),
            None,
        )
        .await
}

/// Administrator-only, compile-time allowlisted API surface. The frontend selects a
/// semantic operation; it can never supply a URL or HTTP method.
#[tauri::command]
pub async fn admin_api(
    state: State<'_, AppState>,
    request: AdminApiRequest,
) -> Result<Value, AppError> {
    state.require_admin().await?;
    let (method, path) = admin_endpoint(&request)?;
    state.request(method, &path, request.body.as_ref()).await
}

fn admin_endpoint(request: &AdminApiRequest) -> Result<(Method, String), AppError> {
    let id = || required_id(request);
    let (method, path) = match request.operation.as_str() {
        "listAgents" => (Method::GET, "/api/agents".into()),
        "getAgent" => (Method::GET, format!("/api/agents/{}", id()?)),
        "createAgent" => (
            Method::PUT,
            format!("/api/agents/{}?createOnly=true", id()?),
        ),
        "updateAgent" => (Method::PUT, format!("/api/agents/{}", id()?)),
        "deleteAgent" => (Method::DELETE, format!("/api/agents/{}", id()?)),
        "getAgentMarkdown" => (Method::GET, format!("/api/agents/{}/markdown", id()?)),
        "saveAgentMarkdown" => (Method::PUT, format!("/api/agents/{}/markdown", id()?)),
        "getAgentTelegramBinding" => (Method::GET, agent_channel_path(request, "Telegram")?),
        "saveAgentTelegramBinding" => (Method::PUT, agent_channel_path(request, "Telegram")?),
        "deleteAgentTelegramBinding" => (Method::DELETE, agent_channel_path(request, "Telegram")?),
        "getBillingCurrency" => (Method::GET, "/api/admin/settings/billing-currency".into()),
        "changeBillingCurrency" => (Method::PUT, "/api/admin/settings/billing-currency".into()),
        "listProviders" => (Method::GET, "/api/admin/settings/providers".into()),
        "getProvider" => (
            Method::GET,
            format!("/api/admin/settings/providers/{}", id()?),
        ),
        "saveProvider" => (
            Method::PUT,
            format!("/api/admin/settings/providers/{}", id()?),
        ),
        "deleteProvider" => (
            Method::DELETE,
            format!("/api/admin/settings/providers/{}", id()?),
        ),
        "refreshProviderModels" => (
            Method::POST,
            format!("/api/admin/settings/providers/{}/refresh-models", id()?),
        ),
        "getWorkspaceSettings" => (Method::GET, "/api/admin/settings/workspace/agents".into()),
        "saveWorkspaceSettings" => (Method::PUT, "/api/admin/settings/workspace/agents".into()),
        "getChatHistorySettings" => (Method::GET, "/api/admin/settings/chat-history".into()),
        "saveChatHistorySettings" => (Method::PUT, "/api/admin/settings/chat-history".into()),
        "listTelegramChannels" => (Method::GET, "/api/admin/settings/channels/telegram".into()),
        "saveTelegramChannel" => (
            Method::PUT,
            format!("/api/admin/settings/channels/telegram/{}", id()?),
        ),
        "deleteTelegramChannel" => (
            Method::DELETE,
            format!("/api/admin/settings/channels/telegram/{}", id()?),
        ),
        "listEmailAccounts" => (Method::GET, EMAIL_ACCOUNTS_PATH.into()),
        "saveEmailAccount" => (Method::PUT, email_account_path(request)?),
        "deleteEmailAccount" => (Method::DELETE, email_account_path(request)?),
        "testEmail" => (Method::POST, "/api/channels/email/test".into()),
        "getEmailPolling" => (Method::GET, email_polling_path(request)?),
        "saveEmailPolling" => (Method::PUT, email_polling_path(request)?),
        "listEmailRules" => (Method::GET, email_rules_path(request)?),
        "createEmailRule" => (Method::POST, email_rules_path(request)?),
        "updateEmailRule" => (Method::PUT, email_rule_path(request)?),
        "deleteEmailRule" => (Method::DELETE, email_rule_path(request)?),
        "reorderEmailRules" => (Method::POST, email_rule_reorder_path(request)?),
        "getSearchSettings" => (Method::GET, "/api/admin/settings/search".into()),
        "saveSearchSettings" => (Method::PUT, "/api/admin/settings/search".into()),
        "listMcpServers" => (Method::GET, "/api/admin/settings/mcp-servers".into()),
        "listMcpTools" => (
            Method::GET,
            format!("/api/admin/settings/mcp-servers/{}/tools", id()?),
        ),
        "discoverMcpTools" => (
            Method::POST,
            format!("/api/admin/settings/mcp-servers/{}/discover", id()?),
        ),
        "approveMcpTool" => (
            Method::PUT,
            format!("/api/admin/settings/mcp-servers/{}/tools/approval", id()?),
        ),
        "saveMcpServer" => (
            Method::PUT,
            format!("/api/admin/settings/mcp-servers/{}", id()?),
        ),
        "deleteMcpServer" => (
            Method::DELETE,
            format!("/api/admin/settings/mcp-servers/{}", id()?),
        ),
        "listTools" => (Method::GET, "/api/admin/settings/tools".into()),
        "getTool" => (Method::GET, format!("/api/admin/settings/tools/{}", id()?)),
        "statisticsOverview" => (
            Method::GET,
            format!(
                "/api/admin/statistics/overview{}",
                admin_query(request, &["from", "to"])
            ),
        ),
        "statisticsProviders" => (
            Method::GET,
            format!(
                "/api/admin/statistics/usage/by-provider{}",
                admin_query(request, &["from", "to"])
            ),
        ),
        "statisticsAgents" => (
            Method::GET,
            format!(
                "/api/admin/statistics/usage/by-agent{}",
                admin_query(request, &["from", "to"])
            ),
        ),
        "statisticsUsers" => (
            Method::GET,
            format!(
                "/api/admin/statistics/usage/by-user{}",
                admin_query(request, &["from", "to"])
            ),
        ),
        "statisticsTimeseries" => (
            Method::GET,
            format!(
                "/api/admin/statistics/usage/timeseries{}",
                admin_query(request, &["from", "to", "bucket"])
            ),
        ),
        "statisticsBudgets" => (
            Method::GET,
            "/api/admin/statistics/providers/budgets".into(),
        ),
        "computeOverview" => (Method::GET, "/api/admin/compute/overview".into()),
        "computeTimeseries" => (
            Method::GET,
            format!(
                "/api/admin/compute/timeseries{}",
                admin_query(request, &["from", "to", "serviceKey"])
            ),
        ),
        "computeActivity" => (
            Method::GET,
            format!(
                "/api/admin/compute/activity{}",
                admin_query(
                    request,
                    &["from", "to", "userId", "agentId", "channel", "runId"]
                )
            ),
        ),
        "computeAlerts" => (
            Method::GET,
            format!(
                "/api/admin/compute/alerts{}",
                admin_query(request, &["unacknowledgedOnly", "limit"])
            ),
        ),
        "acknowledgeComputeAlert" => (
            Method::POST,
            format!("/api/admin/compute/alerts/{}/acknowledge", id()?),
        ),
        "getMonitoringSettings" => (Method::GET, "/api/admin/settings/monitoring".into()),
        "saveMonitoringSettings" => (Method::PUT, "/api/admin/settings/monitoring".into()),
        "listDeadLetters" => (
            Method::GET,
            format!(
                "/api/admin/route/dead-letters{}",
                admin_query(request, &["agentId", "limit"])
            ),
        ),
        "deleteDeadLetter" => (
            Method::DELETE,
            format!("/api/admin/route/dead-letters/{}", id()?),
        ),
        "replayDeadLetter" => (
            Method::POST,
            format!("/api/admin/route/dead-letters/{}/replay", id()?),
        ),
        "replayDeadLetters" => (
            Method::POST,
            format!(
                "/api/admin/route/dead-letters/replay{}",
                admin_query(request, &["agentId"])
            ),
        ),
        "deleteDeadLetters" => (
            Method::DELETE,
            format!(
                "/api/admin/route/dead-letters{}",
                admin_query(request, &["agentId"])
            ),
        ),
        "getAgentRuntime" => (
            Method::GET,
            format!("/api/admin/settings/agents/{}/runtime", id()?),
        ),
        "listAgentRuns" => (
            Method::GET,
            format!(
                "/api/agents/{}/runs{}",
                id()?,
                admin_query(request, &["limit"])
            ),
        ),
        "getRun" => (Method::GET, format!("/api/runs/{}", id()?)),
        "getRunSteps" => (Method::GET, format!("/api/runs/{}/steps", id()?)),
        "listUsers" => (Method::GET, "/api/admin/users".into()),
        "createUser" => (Method::POST, "/api/admin/users".into()),
        "updateUser" => (Method::PATCH, format!("/api/admin/users/{}", id()?)),
        "deleteUser" => (Method::DELETE, format!("/api/admin/users/{}", id()?)),
        "issuePasswordReset" => (
            Method::POST,
            format!("/api/admin/users/{}/password-resets", id()?),
        ),
        "getUserAssignments" => (Method::GET, format!("/api/admin/users/{}/agents", id()?)),
        "saveUserAssignments" => (Method::PUT, format!("/api/admin/users/{}/agents", id()?)),
        "getUserUsage" => (
            Method::GET,
            format!("/api/admin/users/{}/usage-limit", id()?),
        ),
        "saveUserUsage" => (
            Method::PUT,
            format!("/api/admin/users/{}/usage-limit", id()?),
        ),
        "resetUserUsage" => (
            Method::POST,
            format!("/api/admin/users/{}/usage-limit/reset", id()?),
        ),
        "saveVaultPreferences" => (
            Method::PUT,
            format!("/api/users/{}/vault/preferences", id()?),
        ),
        "saveVaultPolicy" => (Method::PUT, format!("/api/users/{}/vault/policy", id()?)),
        "listUserVaults" => (Method::GET, format!("/api/users/{}/vaults", id()?)),
        "probeUserVaultPath" => (Method::POST, format!("/api/users/{}/vault/probe", id()?)),
        "getUserAgentMemory" => (
            Method::GET,
            format!(
                "/api/agents/{}/memory?userId={}",
                id()?,
                query(request.secondary_id.as_deref().unwrap_or_default())
            ),
        ),
        "saveUserAgentMemory" => (
            Method::PUT,
            format!(
                "/api/agents/{}/memory?userId={}",
                id()?,
                query(request.secondary_id.as_deref().unwrap_or_default())
            ),
        ),
        "deleteUserAgentMemory" => (
            Method::DELETE,
            format!(
                "/api/agents/{}/memory?userId={}",
                id()?,
                query(request.secondary_id.as_deref().unwrap_or_default())
            ),
        ),
        _ => return Err(AppError::validation("Unsupported administrator operation.")),
    };
    Ok((method, path))
}

// Retained for a future release; not registered as an IPC command.
#[allow(dead_code)]
pub async fn upload_tool_package(
    state: State<'_, AppState>,
    file_name: String,
    base64_data: String,
) -> Result<Value, AppError> {
    state.require_admin().await?;
    if base64_data.len() > (64_usize * 1024 * 1024).div_ceil(3) * 4 + 4 {
        return Err(AppError::validation("Tool package exceeds 64 MiB."));
    }
    let bytes = STANDARD
        .decode(base64_data)
        .map_err(|_| AppError::validation("The package data is invalid."))?;
    state.upload_tool_package(&file_name, bytes).await
}

#[tauri::command]
pub async fn get_profile(state: State<'_, AppState>) -> Result<Value, AppError> {
    let session = state.summary(false).await;
    if !session.authenticated {
        return Err(AppError::unauthenticated());
    }
    Ok(profile_from_session(&session))
}

fn profile_from_session(session: &SessionSummary) -> Value {
    json!({
        "userId": session.user_id,
        "email": session.email,
        "displayName": session.display_name.clone().or(session.email.clone()),
        "role": session.role,
    })
}

#[tauri::command]
pub async fn delete_avatar(state: State<'_, AppState>) -> Result<Value, AppError> {
    state
        .request(Method::DELETE, "/api/users/me/avatar", None)
        .await
}

#[tauri::command]
pub async fn upload_avatar(
    state: State<'_, AppState>,
    file_name: String,
    base64_data: String,
) -> Result<Value, AppError> {
    let bytes = STANDARD
        .decode(base64_data)
        .map_err(|_| AppError::validation("The avatar data is invalid."))?;
    if bytes.len() > 5 * 1024 * 1024 {
        return Err(AppError::validation("Avatar images may not exceed 5 MB."));
    }
    state.upload_avatar(&file_name, bytes).await
}

#[tauri::command]
pub async fn fetch_admin_user_avatar(
    state: State<'_, AppState>,
    user_id: String,
) -> Result<MediaBlob, AppError> {
    state.require_admin().await?;
    let path = format!("/api/admin/users/{}/avatar", segment(&user_id));
    let (media_type, bytes) = state.request_bytes(&path).await?;
    Ok(MediaBlob {
        media_type,
        base64_data: STANDARD.encode(&bytes),
        file_name: Some(format!("{user_id}-avatar")),
        size_bytes: bytes.len(),
    })
}

#[tauri::command]
pub async fn upload_admin_user_avatar(
    state: State<'_, AppState>,
    user_id: String,
    file_name: String,
    base64_data: String,
    crop_x: u32,
    crop_y: u32,
    crop_size: u32,
) -> Result<Value, AppError> {
    state.require_admin().await?;
    let bytes = STANDARD
        .decode(base64_data)
        .map_err(|_| AppError::validation("The avatar data is invalid."))?;
    if bytes.len() > 5 * 1024 * 1024 {
        return Err(AppError::validation("Avatar images may not exceed 5 MB."));
    }
    if crop_size == 0 {
        return Err(AppError::validation("Choose a valid square avatar crop."));
    }
    state
        .upload_admin_user_avatar(&user_id, &file_name, bytes, crop_x, crop_y, crop_size)
        .await
}

#[tauri::command]
pub async fn delete_admin_user_avatar(
    state: State<'_, AppState>,
    user_id: String,
) -> Result<Value, AppError> {
    state.require_admin().await?;
    state
        .request(
            Method::DELETE,
            &format!("/api/admin/users/{}/avatar", segment(&user_id)),
            None,
        )
        .await
}

#[tauri::command]
pub async fn upload_admin_agent_avatar(
    state: State<'_, AppState>,
    agent_id: String,
    file_name: String,
    base64_data: String,
    crop_x: u32,
    crop_y: u32,
    crop_size: u32,
) -> Result<Value, AppError> {
    state.require_admin().await?;
    let bytes = STANDARD
        .decode(base64_data)
        .map_err(|_| AppError::validation("The avatar data is invalid."))?;
    if bytes.len() > 5 * 1024 * 1024 {
        return Err(AppError::validation("Avatar images may not exceed 5 MB."));
    }
    if crop_size == 0 {
        return Err(AppError::validation("Choose a valid square avatar crop."));
    }
    state
        .upload_admin_agent_avatar(&agent_id, &file_name, bytes, crop_x, crop_y, crop_size)
        .await
}

#[tauri::command]
pub async fn delete_admin_agent_avatar(
    state: State<'_, AppState>,
    agent_id: String,
) -> Result<Value, AppError> {
    state.require_admin().await?;
    state
        .request(
            Method::DELETE,
            &format!("/api/agents/{}/avatar", segment(&agent_id)),
            None,
        )
        .await
}

fn dropped_avatar_image(path: &Path) -> Result<MediaBlob, AppError> {
    let metadata = std::fs::metadata(path)
        .map_err(|_| AppError::validation("The dropped image could not be read."))?;
    if !metadata.is_file() {
        return Err(AppError::validation("Drop an image file."));
    }
    if metadata.len() > 5 * 1024 * 1024 {
        return Err(AppError::validation("Choose an image smaller than 5 MB."));
    }
    let bytes = std::fs::read(path)
        .map_err(|_| AppError::validation("The dropped image could not be read."))?;
    let media_type = match image::guess_format(&bytes) {
        Ok(image::ImageFormat::Gif) => "image/gif",
        Ok(image::ImageFormat::Png) => "image/png",
        Ok(image::ImageFormat::Jpeg) => "image/jpeg",
        _ => return Err(AppError::validation("Choose a GIF, PNG, or JPEG image.")),
    };
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("avatar")
        .to_string();
    Ok(MediaBlob {
        media_type: media_type.to_string(),
        base64_data: STANDARD.encode(&bytes),
        file_name: Some(file_name),
        size_bytes: bytes.len(),
    })
}

#[tauri::command]
pub async fn read_dropped_avatar_image(
    state: State<'_, AppState>,
    path: String,
) -> Result<MediaBlob, AppError> {
    state.require_admin().await?;
    dropped_avatar_image(Path::new(&path))
}

#[tauri::command]
pub async fn export_admin_markdown(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    file_name: String,
    content: String,
) -> Result<bool, AppError> {
    state.require_admin().await?;
    if content.len() > 10 * 1024 * 1024 {
        return Err(AppError::validation("The Markdown export is too large."));
    }
    let safe_name = file_name
        .chars()
        .filter(|character| {
            character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '.')
        })
        .collect::<String>();
    let safe_name = if safe_name.ends_with(".md") && !safe_name.is_empty() {
        safe_name
    } else {
        "openparrot-export.md".to_string()
    };
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(safe_name)
        .add_filter("Markdown", &["md"])
        .save_file(move |selection| {
            let _ = sender.send(selection);
        });
    let Some(file) = receiver
        .await
        .map_err(|_| AppError::new("dialog_error", "The export dialog could not be opened."))?
    else {
        return Ok(false);
    };
    let path = file
        .into_path()
        .map_err(|_| AppError::validation("Only local export paths are supported."))?;
    std::fs::write(path, content)
        .map_err(|_| AppError::new("export_failed", "The Markdown export could not be saved."))?;
    Ok(true)
}

#[tauri::command]
pub async fn fetch_media(
    state: State<'_, AppState>,
    path: String,
    file_name: Option<String>,
) -> Result<MediaBlob, AppError> {
    if !allowed_media_path(&path) {
        return Err(AppError::validation(
            "The requested media path is not allowed.",
        ));
    }
    let (media_type, bytes) = state.request_bytes(&path).await?;
    Ok(MediaBlob {
        media_type,
        base64_data: STANDARD.encode(&bytes),
        file_name,
        size_bytes: bytes.len(),
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn native_tool_operations_have_no_ipc_route() {
        for operation in [
            "getStagedToolPackage",
            "installToolPackage",
            "listToolSigners",
            "addToolSigner",
            "revokeToolSigner",
            "getToolConfiguration",
            "saveToolConfiguration",
            "getToolDependencies",
            "createTool",
            "updateTool",
            "deleteTool",
            "getToolRuntime",
            "saveToolRuntime",
        ] {
            let request = super::AdminApiRequest {
                operation: operation.into(),
                id: Some("test".into()),
                secondary_id: None,
                query: None,
                body: None,
            };
            assert!(super::admin_endpoint(&request).is_err(), "{operation}");
        }
        for operation in [
            "listTools",
            "getTool",
            "listMcpServers",
            "listMcpTools",
            "discoverMcpTools",
            "approveMcpTool",
        ] {
            let request = super::AdminApiRequest {
                operation: operation.into(),
                id: Some("test".into()),
                secondary_id: None,
                query: None,
                body: None,
            };
            assert!(super::admin_endpoint(&request).is_ok(), "{operation}");
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    use super::chat_message_pair_path;
    use super::{
        ASSIGNED_AGENTS_PATH, EMAIL_ACCOUNTS_PATH, admin_query, agent_channel_path,
        agent_memory_body, agent_memory_path, allowed_media_path, attachment_media_type,
        chat_activity_path, chat_message_body, chat_messages_page_path, chat_messages_path,
        chat_usage_path, dropped_avatar_image, email_account_path, email_polling_path,
        email_rule_path, email_rule_reorder_path, email_rules_path, history_compression_path,
        jobs_list_path, normalized_workflow_template_id, notification_list_path,
        notification_mark_all_body, notification_read_path, pending_questions_path,
        question_action_path, question_answer_body, question_control_body, safe_markdown_file_name,
        scoped_body, scoped_chat_path, task_delete_path, task_dispatch_body, task_dispatch_path,
        task_list_path, workflow_cancel_path, workflow_delete_path, workflow_plan_path,
        workflow_result_delete_path, workflow_run_path, workflow_save_path, workspace_folders_path,
        write_note_download,
    };
    use crate::dto::{
        AdminApiRequest, DownloadWorkspaceNoteRequest, LoginHint, MessageAttachment,
        QuestionAnswer, QuestionControl, QuestionSubmission, SendMessageRequest, SessionSummary,
        StorageStatus, WorkflowPlanDocument,
    };
    use serde_json::json;
    use std::collections::BTreeMap;
    use std::io::Write as _;
    use time::{OffsetDateTime, macros::datetime};

    #[test]
    fn chat_session_queries_preserve_legacy_paths_and_escape_ids() {
        let path = "/api/sessions/agent/messages?channel=App".to_owned();
        assert_eq!(scoped_chat_path(path.clone(), None), path);
        assert_eq!(
            scoped_chat_path(path, Some("chat&userId=other")),
            "/api/sessions/agent/messages?channel=App&chatSessionId=chat%26userId%3Dother"
        );
    }

    #[test]
    fn chat_message_pages_preserve_scope_and_escape_cursors() {
        let base = scoped_chat_path(
            chat_messages_path("agent/one", "user+one@example.test"),
            Some("chat&other"),
        );
        assert_eq!(
            chat_messages_page_path(
                "agent/one",
                "user+one@example.test",
                Some("chat&other"),
                None
            ),
            base
        );
        assert_eq!(
            chat_messages_page_path(
                "agent/one",
                "user+one@example.test",
                Some("chat&other"),
                Some("")
            ),
            base
        );
        assert_eq!(
            chat_messages_page_path(
                "agent/one",
                "user+one@example.test",
                Some("chat&other"),
                Some("a+/=&userId=other#")
            ),
            format!("{base}&cursor=a%2B%2F%3D%26userId%3Dother%23")
        );
        assert_eq!(
            chat_messages_page_path("agent", "user", None, None),
            chat_messages_path("agent", "user")
        );
    }

    #[test]
    fn compute_query_only_forwards_narrowly_allowlisted_keys() {
        let request = AdminApiRequest {
            operation: "computeActivity".into(),
            id: None,
            secondary_id: None,
            body: None,
            query: Some(BTreeMap::from([
                ("from".into(), "2026-08-16T00:00:00Z".into()),
                ("runId".into(), "run/one".into()),
                ("url".into(), "https://attacker.invalid".into()),
            ])),
        };

        let value = admin_query(
            &request,
            &["from", "to", "userId", "agentId", "channel", "runId"],
        );

        assert!(value.contains("from=2026-08-16T00%3A00%3A00Z"));
        assert!(value.contains("runId=run%2Fone"));
        assert!(!value.contains("url"));
        assert!(!value.contains("attacker"));
    }

    #[test]
    fn dropped_avatar_images_are_loaded_from_their_content() {
        let mut file = tempfile::Builder::new()
            .suffix(".renamed")
            .tempfile()
            .expect("temporary image");
        file.write_all(&[137, 80, 78, 71, 13, 10, 26, 10])
            .expect("PNG signature");

        let image = dropped_avatar_image(file.path()).expect("valid dropped image");

        assert_eq!(image.media_type, "image/png");
        assert_eq!(image.size_bytes, 8);
        assert_eq!(
            image.file_name.as_deref(),
            file.path().file_name().and_then(|name| name.to_str())
        );
    }

    #[test]
    fn dropped_avatar_images_reject_unsupported_content_and_oversized_files() {
        let mut unsupported = tempfile::NamedTempFile::new().expect("temporary file");
        unsupported
            .write_all(b"not an image")
            .expect("file content");
        assert_eq!(
            dropped_avatar_image(unsupported.path())
                .expect_err("unsupported image")
                .message,
            "Choose a GIF, PNG, or JPEG image."
        );

        let oversized = tempfile::NamedTempFile::new().expect("temporary file");
        oversized
            .as_file()
            .set_len(5 * 1024 * 1024 + 1)
            .expect("oversized file");
        assert_eq!(
            dropped_avatar_image(oversized.path())
                .expect_err("oversized image")
                .message,
            "Choose an image smaller than 5 MB."
        );
    }

    #[test]
    fn attachment_media_type_uses_content_when_document_providers_hide_extensions() {
        assert_eq!(
            attachment_media_type("content-item", &[137, 80, 78, 71, 13, 10, 26, 10]),
            "image/png"
        );
        assert_eq!(
            attachment_media_type("document", b"%PDF-1.7\n"),
            "application/pdf"
        );
        assert_eq!(
            attachment_media_type("notes.md", b"# Notes"),
            "text/markdown"
        );
    }

    #[test]
    fn agent_list_uses_the_current_users_assignment_scope() {
        assert_eq!(ASSIGNED_AGENTS_PATH, "/api/users/me/agents");
        assert_ne!(ASSIGNED_AGENTS_PATH, "/api/agents");
    }

    #[test]
    fn agent_channel_and_email_paths_encode_resource_ids() {
        let request = |id: &str, secondary_id: Option<&str>| AdminApiRequest {
            operation: "test".into(),
            id: Some(id.into()),
            secondary_id: secondary_id.map(Into::into),
            query: None,
            body: None,
        };
        assert_eq!(
            agent_channel_path(&request("agent alpha", None), "Telegram").expect("channel path"),
            "/api/admin/settings/agents/agent%20alpha/channels/Telegram"
        );
        let email_request = request("mail/main", Some("rule primary"));
        assert_eq!(EMAIL_ACCOUNTS_PATH, "/api/channels/email/accounts");
        assert_eq!(
            email_account_path(&email_request).expect("account path"),
            "/api/channels/email/accounts/mail%2Fmain"
        );
        assert_eq!(
            email_polling_path(&email_request).expect("polling path"),
            "/api/channels/email/accounts/mail%2Fmain/polling"
        );
        assert_eq!(
            email_rules_path(&email_request).expect("rules path"),
            "/api/channels/email/accounts/mail%2Fmain/rules"
        );
        assert_eq!(
            email_rule_path(&email_request).expect("rule path"),
            "/api/channels/email/accounts/mail%2Fmain/rules/rule%20primary"
        );
        assert_eq!(
            email_rule_reorder_path(&email_request).expect("reorder path"),
            "/api/channels/email/accounts/mail%2Fmain/rules/reorder"
        );
    }

    #[test]
    fn media_paths_are_limited_to_known_avatar_routes() {
        assert!(allowed_media_path("/api/users/me/avatar"));
        assert!(allowed_media_path("/api/agents/agent-123/avatar"));
        assert!(!allowed_media_path("/api/users"));
        assert!(!allowed_media_path("/api/agents/../avatar"));
        assert!(!allowed_media_path("https://example.com/avatar"));
        assert!(!allowed_media_path("/api/agents/a/avatar?token=secret"));
    }

    #[test]
    fn chat_history_uses_the_connect_session_route_and_user_scope() {
        let path = chat_messages_path("agent/one", "user+one@example.test");
        assert_eq!(
            path,
            "/api/sessions/agent%2Fone/messages?userId=user%2Bone%40example.test&channel=App"
        );
        assert!(!path.contains("/api/agents/"));
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    #[test]
    fn message_pair_path_escapes_all_untrusted_identifiers() {
        assert_eq!(
            chat_message_pair_path(
                "agent/one",
                "user+one@example.test",
                "chat&other",
                "message/one"
            ),
            "/api/sessions/agent%2Fone/messages/message%2Fone/pair?userId=user%2Bone%40example.test&chatSessionId=chat%26other"
        );
    }

    #[test]
    fn chat_usage_path_validates_and_escapes_scope_identifiers() {
        assert!(chat_usage_path(" ", "chat").is_err());
        assert!(chat_usage_path("agent", "").is_err());
        assert_eq!(
            chat_usage_path("agent/one", "chat?two&userId=other").unwrap(),
            "/api/agents/agent%2Fone/chat-sessions/chat%3Ftwo%26userId%3Dother/usage"
        );
    }

    #[test]
    fn chat_activity_path_escapes_both_scope_identifiers() {
        assert_eq!(
            chat_activity_path("agent/one", "chat?two"),
            "/api/agents/agent%2Fone/chat-sessions/chat%3Ftwo/activity"
        );
    }

    #[test]
    fn chat_history_compression_paths_are_agent_and_user_scoped() {
        assert_eq!(
            history_compression_path("agent/one", "user+one@example.test", false),
            "/api/sessions/agent%2Fone/history-compressions?userId=user%2Bone%40example.test"
        );
        assert_eq!(
            history_compression_path("agent/one", "user+one@example.test", true),
            "/api/sessions/agent%2Fone/history-compressions/current?userId=user%2Bone%40example.test"
        );
    }

    #[test]
    fn chat_send_adds_authenticated_request_metadata() {
        let body = chat_message_body(
            SendMessageRequest {
                chat_session_id: Some("chat-one".into()),
                agent_id: "helper".into(),
                message: "Hello".into(),
                attachments: vec![MessageAttachment {
                    attachment_id: "attachment-1".into(),
                    kind: "file".into(),
                    media_type: "text/markdown".into(),
                    base64_data: "SGVsbG8=".into(),
                    file_name: "notes.md".into(),
                    size_bytes: 5,
                }],
            },
            "user-1",
            datetime!(2026-08-08 14:00:00.123456789 +02:00),
        )
        .expect("chat body");

        assert_eq!(body["agentId"], "helper");
        assert_eq!(body["chatSessionId"], "chat-one");
        assert_eq!(body["userId"], "user-1");
        assert_eq!(body["message"], "Hello");
        assert_eq!(body["channel"], "App");
        assert_eq!(body["requestedAt"], "2026-08-08T12:00:00.123Z");
        assert_eq!(body["persistRequestMessageToSession"], true);
        assert_eq!(body["loadConversationHistory"], true);
        assert_eq!(body["attachments"][0]["kind"], "Document");
    }

    #[test]
    fn chat_send_rejects_oversized_ipc_attachments() {
        let result = chat_message_body(
            SendMessageRequest {
                chat_session_id: None,
                agent_id: "helper".into(),
                message: String::new(),
                attachments: vec![MessageAttachment {
                    attachment_id: "attachment-1".into(),
                    kind: "Binary".into(),
                    media_type: "application/octet-stream".into(),
                    base64_data: String::new(),
                    file_name: "large.bin".into(),
                    size_bytes: 5 * 1024 * 1024 + 1,
                }],
            },
            "user-1",
            OffsetDateTime::UNIX_EPOCH,
        );

        assert_eq!(
            result.expect_err("oversized attachment").code,
            "validation_error"
        );
    }

    #[test]
    fn agent_memory_is_user_scoped_and_uses_the_connect_upsert_contract() {
        assert_eq!(
            agent_memory_path("agent/one", "user+one@example.test"),
            "/api/agents/agent%2Fone/memory?userId=user%2Bone%40example.test"
        );
        assert_eq!(
            agent_memory_body("# Memory\n\nRemember this."),
            json!({
                "content": "# Memory\n\nRemember this.",
                "mode": "replace"
            })
        );
    }

    #[test]
    fn task_routes_and_bodies_use_the_selected_user_scope() {
        assert_eq!(
            task_list_path("user+one", Some("agent/one")),
            "/api/tasks?userId=user%2Bone&agentId=agent%2Fone"
        );
        assert_eq!(
            task_delete_path("task/one", "user+one"),
            "/api/tasks/task%2Fone?userId=user%2Bone"
        );
        assert_eq!(
            task_dispatch_path("task/one"),
            "/api/tasks/task%2Fone/dispatch"
        );
        assert_eq!(task_dispatch_body("user-1"), json!({"userId": "user-1"}));
        assert_eq!(
            scoped_body(json!({"title": "Task"}), "userId", "user-1").expect("object"),
            json!({"title": "Task", "userId": "user-1"})
        );
        assert_eq!(
            scoped_body(json!([]), "userId", "user-1")
                .expect_err("array is invalid")
                .code,
            "validation_error"
        );
    }

    #[test]
    fn workspace_and_job_routes_encode_identifiers_and_scopes() {
        assert_eq!(
            workspace_folders_path("vault/one", "project notes", "mine/plan one"),
            "/api/workspaces/vault%2Fone/folders?query=project%20notes&path=mine%2Fplan%20one&maxResults=100"
        );
        assert_eq!(
            jobs_list_path("user+one@example.test", "user+one@example.test"),
            "/api/jobs"
        );
        assert_eq!(
            jobs_list_path("admin@example.test", "user+one@example.test"),
            "/api/admin/settings/jobs?creatorUserId=user%2Bone%40example.test"
        );
    }

    #[test]
    fn note_downloads_sanitize_names_and_never_overwrite() {
        let directory = tempfile::tempdir().expect("temporary downloads");
        let request = DownloadWorkspaceNoteRequest {
            file_name: "../Project: Notes".into(),
            content: "# Current editor content\n".into(),
        };
        let first = write_note_download(directory.path(), &request).expect("first download");
        let second = write_note_download(directory.path(), &request).expect("second download");
        assert_eq!(first.file_name, "Project Notes.md");
        assert_eq!(second.file_name, "Project Notes (2).md");
        assert_eq!(
            std::fs::read_to_string(directory.path().join(&first.file_name))
                .expect("downloaded note"),
            request.content
        );
        assert_eq!(
            safe_markdown_file_name("report.markdown"),
            "report.markdown"
        );
    }

    #[test]
    fn file_downloads_preserve_bytes_extensions_and_existing_destinations() {
        let directory = tempfile::tempdir().expect("downloads");
        let bytes = [0xff, 0xfe, 0, 0x80, 13, 10];
        std::fs::write(directory.path().join("drawing.excalidraw"), b"existing").unwrap();
        let saved =
            super::write_file_download(directory.path(), "../drawing.excalidraw", &bytes).unwrap();
        assert_eq!(saved.file_name, "drawing (2).excalidraw");
        assert_eq!(
            std::fs::read(directory.path().join(&saved.file_name)).unwrap(),
            bytes
        );
        assert_eq!(
            std::fs::read(directory.path().join("drawing.excalidraw")).unwrap(),
            b"existing"
        );
        let file = super::write_file_download(directory.path(), "README", &bytes).unwrap();
        assert_eq!(file.file_name, "README");
        assert_eq!(
            super::write_file_download(directory.path(), "README", &bytes)
                .unwrap()
                .file_name,
            "README (2)"
        );
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 4);
        assert_eq!(
            super::safe_download_file_name("folder\\drawing.excalidraw"),
            "drawing.excalidraw"
        );
        assert_eq!(
            super::safe_download_file_name("CON.bin"),
            "download-CON.bin"
        );
        assert_eq!(super::safe_download_file_name("..."), "download");
    }

    #[cfg(unix)]
    #[test]
    fn file_downloads_do_not_follow_destination_symlinks() {
        let directory = tempfile::tempdir().unwrap();
        let outside = directory.path().join("outside");
        std::fs::write(&outside, b"private").unwrap();
        std::os::unix::fs::symlink(&outside, directory.path().join("drawing.excalidraw")).unwrap();
        let saved =
            super::write_file_download(directory.path(), "drawing.excalidraw", b"bytes").unwrap();
        assert_eq!(saved.file_name, "drawing (2).excalidraw");
        assert_eq!(std::fs::read(outside).unwrap(), b"private");
    }

    #[test]
    fn file_downloads_reject_oversized_bytes_without_partial_files() {
        let directory = tempfile::tempdir().unwrap();
        assert!(
            super::write_file_download(
                directory.path(),
                "large.bin",
                &vec![0; super::MAX_NOTE_DOWNLOAD_BYTES + 1]
            )
            .is_err()
        );
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 0);
    }

    #[test]
    fn file_download_routes_encode_paths_and_reject_unsafe_input() {
        assert_eq!(
            super::workspace_download_path("workflow-results", "mine/plan/über.excalidraw")
                .unwrap(),
            "/api/workspaces/workflow-results/download?path=mine%2Fplan%2F%C3%BCber.excalidraw"
        );
        for path in [
            "",
            "../secret",
            "folder/../secret",
            "/etc/passwd",
            "C:\\secret",
            "folder//file",
            "https://example.com/file",
            "file\0",
        ] {
            assert!(
                super::workspace_download_path("vault", path).is_err(),
                "{path:?}"
            );
        }
        for workspace in ["", "..", "../vault", "https://example.com"] {
            assert!(super::workspace_download_path(workspace, "file.bin").is_err());
        }
    }

    #[test]
    fn note_downloads_reject_oversized_content() {
        let directory = tempfile::tempdir().expect("temporary downloads");
        let request = DownloadWorkspaceNoteRequest {
            file_name: "large.md".into(),
            content: "x".repeat(super::MAX_NOTE_DOWNLOAD_BYTES + 1),
        };
        assert_eq!(
            write_note_download(directory.path(), &request)
                .expect_err("oversized note")
                .code,
            "validation_error"
        );
    }

    #[test]
    fn workflow_routes_follow_the_public_connect_contract() {
        assert_eq!(
            workflow_plan_path("plan/one"),
            "/api/admin/route/plans/plan%2Fone"
        );
        assert_eq!(
            normalized_workflow_template_id("  template/one  ".into()).expect("template id"),
            "template/one"
        );
        assert_eq!(
            normalized_workflow_template_id("  ".into())
                .expect_err("blank template id")
                .code,
            "validation_error"
        );
        assert_eq!(
            workflow_save_path("template/one"),
            "/api/workflows/template%2Fone"
        );
        assert_eq!(
            workflow_delete_path("template/one"),
            "/api/workflows/template%2Fone"
        );
        assert_eq!(
            workflow_run_path("template/one"),
            "/api/workflows/template%2Fone/runs"
        );
        assert_eq!(
            workflow_cancel_path("template/one", "plan/one"),
            "/api/workflows/template%2Fone/runs/plan%2Fone/cancel"
        );
        assert_eq!(
            workflow_result_delete_path("plan/one"),
            "/api/workflow-results/plan%2Fone"
        );
    }

    #[test]
    fn workflow_plan_dto_accepts_pascal_case_run_identifiers() {
        let plan: WorkflowPlanDocument = serde_json::from_value(json!({
            "PlanId": "plan-1",
            "OwnerAgentId": "owner",
            "Status": "Failed",
            "Nodes": [{
                "NodeId": "node-1",
                "TargetAgentId": "worker",
                "Status": "Failed",
                "ChildRunId": "run-1"
            }]
        }))
        .expect("workflow plan");
        assert_eq!(plan.plan_id, "plan-1");
        assert_eq!(plan.nodes[0].child_run_id.as_deref(), Some("run-1"));
    }

    #[test]
    fn profile_comes_from_the_authenticated_native_session() {
        let profile = super::profile_from_session(&SessionSummary {
            authenticated: true,
            initializing: false,
            base_url: Some("https://openparrot.test".into()),
            email: Some("user@example.test".into()),
            display_name: Some("Test User".into()),
            user_id: Some("user-1".into()),
            role: Some("User".into()),
            session_id: Some("session-1".into()),
            session_policy: Some("default".into()),
            storage: StorageStatus::native(),
            login_hint: LoginHint {
                base_url: None,
                email: None,
            },
            warning: None,
            legacy_import_supported: false,
        });

        assert_eq!(profile["userId"], "user-1");
        assert_eq!(profile["email"], "user@example.test");
        assert_eq!(profile["displayName"], "Test User");
        assert_eq!(profile["role"], "User");
    }

    #[test]
    fn notification_paths_are_user_scoped_and_encoded() {
        assert_eq!(
            notification_list_path("user+one@example.test"),
            "/api/notifications?userId=user%2Bone%40example.test&limit=100&unreadOnly=true"
        );
        assert_eq!(
            notification_read_path("notice/one", "user+one@example.test"),
            "/api/notifications/notice%2Fone/read?userId=user%2Bone%40example.test"
        );
    }

    #[test]
    fn notification_mark_all_body_contains_the_authenticated_user() {
        assert_eq!(
            notification_mark_all_body("user-1"),
            json!({ "userId": "user-1" })
        );
    }

    #[test]
    fn question_routes_use_the_connect_contract_and_encode_ids() {
        assert_eq!(pending_questions_path(), "/api/questions/pending?limit=100");
        assert_eq!(
            question_action_path("question/one", "answer"),
            "/api/channels/app/questions/question%2Fone/answer"
        );
        assert_eq!(
            question_action_path("question/one", "dismiss"),
            "/api/channels/app/questions/question%2Fone/dismiss"
        );
        assert_eq!(
            question_action_path("question/one", "cancel-run"),
            "/api/channels/app/questions/question%2Fone/cancel-run"
        );
        assert!(!pending_questions_path().contains("agent-questions"));
    }

    #[test]
    fn question_bodies_include_the_run_trust_anchor() {
        let submission = QuestionSubmission {
            question_id: "question-1".into(),
            run_id: "run-1".into(),
            answers: vec![QuestionAnswer {
                question_index: 0,
                selected_labels: vec!["Choice".into()],
                custom_text: None,
            }],
        };
        assert_eq!(
            question_answer_body(&submission),
            json!({
                "runId": "run-1",
                "selectedLabels": [],
                "customText": null,
                "answers": [{
                    "questionIndex": 0,
                    "selectedLabels": ["Choice"],
                    "customText": null
                }]
            })
        );
        assert_eq!(
            question_control_body(&QuestionControl {
                question_id: "question-1".into(),
                run_id: "run-1".into(),
            }),
            json!({ "runId": "run-1" })
        );
    }
}

#[tauri::command]
pub async fn usage_limit(state: State<'_, AppState>) -> Result<Value, AppError> {
    state
        .request(Method::GET, "/api/users/me/usage-limit", None)
        .await
}

#[tauri::command]
pub async fn list_notifications(state: State<'_, AppState>) -> Result<Value, AppError> {
    let user_id = state.user_id().await?;
    state
        .request(Method::GET, &notification_list_path(&user_id), None)
        .await
}

fn notification_list_path(user_id: &str) -> String {
    format!(
        "/api/notifications?userId={}&limit=100&unreadOnly=true",
        query(user_id)
    )
}

fn notification_read_path(notification_id: &str, user_id: &str) -> String {
    format!(
        "/api/notifications/{}/read?userId={}",
        segment(notification_id),
        query(user_id)
    )
}

fn notification_mark_all_body(user_id: &str) -> Value {
    json!({ "userId": user_id })
}

#[tauri::command]
pub async fn mark_notification_read(
    state: State<'_, AppState>,
    notification_id: String,
) -> Result<Value, AppError> {
    let user_id = state.user_id().await?;
    state
        .request(
            Method::POST,
            &notification_read_path(&notification_id, &user_id),
            None,
        )
        .await
}

#[tauri::command]
pub async fn mark_all_notifications_read(state: State<'_, AppState>) -> Result<Value, AppError> {
    let user_id = state.user_id().await?;
    let body = notification_mark_all_body(&user_id);
    state
        .request(Method::POST, "/api/notifications/read-all", Some(&body))
        .await
}

#[tauri::command]
pub async fn list_pending_questions(state: State<'_, AppState>) -> Result<Value, AppError> {
    state
        .request(Method::GET, pending_questions_path(), None)
        .await
}

fn pending_questions_path() -> &'static str {
    "/api/questions/pending?limit=100"
}

fn question_action_path(question_id: &str, action: &str) -> String {
    format!(
        "/api/channels/app/questions/{}/{}",
        segment(question_id),
        action
    )
}

fn question_answer_body(submission: &QuestionSubmission) -> Value {
    json!({
        "runId": submission.run_id,
        "selectedLabels": [],
        "customText": null,
        "answers": submission.answers,
    })
}

fn question_control_body(control: &QuestionControl) -> Value {
    json!({ "runId": control.run_id })
}

#[tauri::command]
pub async fn answer_question(
    state: State<'_, AppState>,
    submission: QuestionSubmission,
) -> Result<Value, AppError> {
    if submission.question_id.trim().is_empty() || submission.run_id.trim().is_empty() {
        return Err(AppError::validation("questionId and runId are required."));
    }
    let path = question_action_path(&submission.question_id, "answer");
    let body = question_answer_body(&submission);
    state.request(Method::POST, &path, Some(&body)).await
}

#[tauri::command]
pub async fn skip_question(
    state: State<'_, AppState>,
    control: QuestionControl,
) -> Result<Value, AppError> {
    if control.question_id.trim().is_empty() || control.run_id.trim().is_empty() {
        return Err(AppError::validation("questionId and runId are required."));
    }
    let path = question_action_path(&control.question_id, "dismiss");
    let body = question_control_body(&control);
    state.request(Method::POST, &path, Some(&body)).await
}

#[tauri::command]
pub async fn stop_question(
    state: State<'_, AppState>,
    control: QuestionControl,
) -> Result<Value, AppError> {
    if control.question_id.trim().is_empty() || control.run_id.trim().is_empty() {
        return Err(AppError::validation("questionId and runId are required."));
    }
    let path = question_action_path(&control.question_id, "cancel-run");
    let body = question_control_body(&control);
    state.request(Method::POST, &path, Some(&body)).await
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn select_attachments(
    app: tauri::AppHandle,
) -> Result<Vec<crate::dto::MessageAttachment>, AppError> {
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter(
            "Supported attachments",
            &[
                "png", "jpg", "jpeg", "gif", "webp", "pdf", "txt", "md", "json", "csv",
            ],
        )
        .pick_files(move |selection| {
            let _ = sender.send(selection);
        });
    let files = receiver
        .await
        .map_err(|_| AppError::new("dialog_error", "The file picker could not be opened."))?
        .unwrap_or_default();
    let mut result = Vec::with_capacity(files.len());
    for file in files {
        let path = file
            .into_path()
            .map_err(|_| AppError::validation("Only local attachment files are supported."))?;
        let metadata = std::fs::metadata(&path)
            .map_err(|_| AppError::validation("An attachment could not be read."))?;
        if !metadata.is_file() || metadata.len() > 5 * 1024 * 1024 {
            return Err(AppError::validation("Attachments may not exceed 5 MB."));
        }
        let bytes = std::fs::read(&path)
            .map_err(|_| AppError::validation("An attachment could not be read."))?;
        let file_name = path
            .file_name()
            .and_then(|name| name.to_str())
            .unwrap_or("attachment")
            .to_string();
        let media_type = attachment_media_type(&file_name, &bytes);
        result.push(crate::dto::MessageAttachment {
            attachment_id: uuid::Uuid::new_v4().to_string(),
            kind: if media_type.starts_with("image/") {
                "Image"
            } else {
                "Document"
            }
            .into(),
            media_type,
            base64_data: STANDARD.encode(&bytes),
            file_name,
            size_bytes: bytes.len(),
        });
    }
    Ok(result)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn select_attachments(
    app: tauri::AppHandle,
) -> Result<Vec<crate::dto::MessageAttachment>, AppError> {
    const MAX_ATTACHMENT_BYTES: usize = 5 * 1024 * 1024;
    let (sender, receiver) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .add_filter(
            "Supported attachments",
            &[
                "png", "jpg", "jpeg", "gif", "webp", "pdf", "txt", "md", "json", "csv",
            ],
        )
        .pick_files(move |selection| {
            let _ = sender.send(selection);
        });
    let files = receiver
        .await
        .map_err(|_| AppError::new("dialog_error", "The file picker could not be opened."))?
        .unwrap_or_default();
    let mut result = Vec::with_capacity(files.len());
    for selection in files {
        let file_name = selected_file_name(&selection, "attachment");
        let mut options = MobileOpenOptions::new();
        options.read(true);
        let read_result = app.fs().open(selection.clone(), options).and_then(|file| {
            use std::io::Read as _;
            let mut bytes = Vec::new();
            file.take((MAX_ATTACHMENT_BYTES + 1) as u64)
                .read_to_end(&mut bytes)?;
            Ok(bytes)
        });
        stop_security_scoped_access(&app, &selection);
        let bytes =
            read_result.map_err(|_| AppError::validation("An attachment could not be read."))?;
        if bytes.len() > MAX_ATTACHMENT_BYTES {
            return Err(AppError::validation("Attachments may not exceed 5 MB."));
        }
        let media_type = attachment_media_type(&file_name, &bytes);
        result.push(crate::dto::MessageAttachment {
            attachment_id: uuid::Uuid::new_v4().to_string(),
            kind: if media_type.starts_with("image/") {
                "Image"
            } else {
                "Document"
            }
            .into(),
            media_type,
            base64_data: STANDARD.encode(&bytes),
            file_name,
            size_bytes: bytes.len(),
        });
    }
    Ok(result)
}

fn scoped_chat_path(path: String, chat_session_id: Option<&str>) -> String {
    match chat_session_id {
        Some(id) => format!("{path}&chatSessionId={}", query(id)),
        None => path,
    }
}

#[tauri::command]
pub async fn list_chat_sessions(
    state: State<'_, AppState>,
    agent_id: String,
    cursor: Option<String>,
    options: Option<crate::chat_navigation::ChatSessionListOptions>,
) -> Result<Value, AppError> {
    if cursor.as_ref().is_some_and(|value| value.len() > 512) {
        return Err(AppError::validation("Invalid pagination cursor."));
    }
    let filters = options
        .map(|value| value.query())
        .transpose()?
        .unwrap_or_default();
    state
        .request(
            Method::GET,
            &format!(
                "/api/agents/{}/chat-sessions?limit=30&cursor={}{}",
                segment(&agent_id),
                query(cursor.as_deref().unwrap_or("")),
                filters
            ),
            None,
        )
        .await
}
#[tauri::command]
pub async fn get_chat_session(
    state: State<'_, AppState>,
    agent_id: String,
    chat_session_id: String,
) -> Result<Value, AppError> {
    if !crate::chat_navigation::valid_resource(&agent_id, 128)
        || !crate::chat_navigation::valid_resource(&chat_session_id, 64)
    {
        return Err(AppError::validation("Invalid chat selection."));
    }
    state
        .request(
            Method::GET,
            &format!(
                "/api/agents/{}/chat-sessions/{}",
                segment(&agent_id),
                segment(&chat_session_id)
            ),
            None,
        )
        .await
}

#[tauri::command]
pub async fn create_chat_session(
    state: State<'_, AppState>,
    agent_id: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::POST,
            &format!("/api/agents/{}/chat-sessions", segment(&agent_id)),
            None,
        )
        .await
}
#[tauri::command]
pub async fn rename_chat_session(
    state: State<'_, AppState>,
    agent_id: String,
    chat_session_id: String,
    title: String,
) -> Result<Value, AppError> {
    let title = title.trim();
    if title.is_empty() || title.encode_utf16().count() > 120 {
        return Err(AppError::validation(
            "The title must contain 1–120 characters.",
        ));
    }
    state
        .request(
            Method::PATCH,
            &format!(
                "/api/agents/{}/chat-sessions/{}",
                segment(&agent_id),
                segment(&chat_session_id)
            ),
            Some(&json!({"title": title})),
        )
        .await
}
#[tauri::command]
pub async fn delete_chat_session(
    state: State<'_, AppState>,
    agent_id: String,
    chat_session_id: String,
) -> Result<Value, AppError> {
    state
        .request(
            Method::DELETE,
            &format!(
                "/api/agents/{}/chat-sessions/{}",
                segment(&agent_id),
                segment(&chat_session_id)
            ),
            None,
        )
        .await
}

#[tauri::command]
pub async fn get_localization(
    state: State<'_, AppState>,
) -> Result<Option<crate::dto::LocalizationPreferences>, AppError> {
    let value = state
        .request(Method::GET, "/api/users/me/localization", None)
        .await?;
    let preferences: Option<crate::dto::LocalizationPreferences> = serde_json::from_value(value)?;
    if preferences.as_ref().is_some_and(|p| !p.is_valid()) {
        return Err(AppError::new(
            "invalid_localization",
            "Unsupported localization preference.",
        ));
    }
    Ok(preferences)
}

#[tauri::command]
pub async fn save_localization(
    state: State<'_, AppState>,
    body: crate::dto::LocalizationPreferences,
    initialize_only: bool,
) -> Result<crate::dto::LocalizationPreferences, AppError> {
    if !body.is_valid() {
        return Err(AppError::new(
            "invalid_localization",
            "Unsupported localization preference.",
        ));
    }
    let value = state
        .request(
            Method::PUT,
            &format!("/api/users/me/localization?initializeOnly={initialize_only}"),
            Some(&serde_json::to_value(body)?),
        )
        .await?;
    let saved: crate::dto::LocalizationPreferences = serde_json::from_value(value)?;
    if !saved.is_valid() {
        return Err(AppError::new(
            "invalid_localization",
            "Unsupported localization preference.",
        ));
    }
    Ok(saved)
}
