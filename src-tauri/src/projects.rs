use crate::{error::AppError, state::AppState};
use reqwest::Method;
use serde::Deserialize;
use serde_json::{Value, json};
use tauri::State;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProjectAction {
    Membership,
    List,
    Get,
    Create,
    Update,
    Sources,
    Link,
    AssignSource,
    Unlink,
    Search,
    Chats,
    Assign,
    Note,
    Index,
    Reindex,
    Provision,
    Folder,
    Embeddings,
    SaveEmbeddings,
    TestEmbeddings,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectRequest {
    action: ProjectAction,
    project_id: Option<String>,
    agent_id: Option<String>,
    chat_session_id: Option<String>,
    path: Option<String>,
    body: Option<Value>,
}

fn id(value: Option<&str>) -> Result<String, AppError> {
    let value = value.ok_or_else(|| AppError::validation("A project id is required."))?;
    if value.len() != 32 || !value.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(AppError::validation("Invalid project id."));
    }
    Ok(value.to_owned())
}

fn required(value: Option<&str>) -> Result<String, AppError> {
    let value = value
        .filter(|s| {
            !s.trim().is_empty()
                && s.len() <= 128
                && *s != "."
                && *s != ".."
                && !s
                    .chars()
                    .any(|c| c.is_control() || matches!(c, '/' | '\\' | '?' | '#'))
        })
        .ok_or_else(|| AppError::validation("A resource id is required."))?;
    Ok(urlencoding::encode(value).into_owned())
}

fn route(request: &ProjectRequest) -> Result<(Method, String), AppError> {
    use ProjectAction::*;
    if request
        .path
        .as_ref()
        .is_some_and(|p| p.len() > 1024 || p.chars().any(char::is_control))
    {
        return Err(AppError::validation("Invalid vault path."));
    }
    let base = || id(request.project_id.as_deref()).map(|id| format!("/api/projects/{id}"));
    Ok(match request.action {
        Membership => (
            Method::GET,
            format!(
                "/api/projects/by-source?path={}",
                urlencoding::encode(request.path.as_deref().unwrap_or(""))
            ),
        ),
        List => (Method::GET, "/api/projects".into()),
        Create => (Method::POST, "/api/projects".into()),
        Get => (Method::GET, base()?),
        Update => (Method::PUT, base()?),
        Sources => (Method::GET, format!("{}/sources", base()?)),
        Link => (Method::POST, format!("{}/sources", base()?)),
        AssignSource => (Method::POST, format!("{}/sources/assign", base()?)),
        Unlink => (
            Method::DELETE,
            format!(
                "{}/sources?path={}",
                base()?,
                urlencoding::encode(request.path.as_deref().unwrap_or(""))
            ),
        ),
        Search => (Method::POST, format!("{}/search", base()?)),
        Chats => (Method::GET, format!("{}/chats", base()?)),
        Note => (Method::POST, format!("{}/notes", base()?)),
        Index => (Method::GET, format!("{}/index", base()?)),
        Reindex => (Method::POST, format!("{}/index", base()?)),
        Provision => (Method::POST, format!("{}/provision", base()?)),
        Folder => (Method::GET, format!("{}/folder", base()?)),
        Assign => {
            if request.project_id.is_some() {
                id(request.project_id.as_deref())?;
            }
            (
                Method::PUT,
                format!(
                    "/api/agents/{}/chat-sessions/{}/project",
                    required(request.agent_id.as_deref())?,
                    required(request.chat_session_id.as_deref())?
                ),
            )
        }
        Embeddings => (Method::GET, "/api/admin/project-embeddings".into()),
        SaveEmbeddings => (Method::PUT, "/api/admin/project-embeddings".into()),
        TestEmbeddings => (Method::POST, "/api/admin/project-embeddings/test".into()),
    })
}

#[tauri::command]
pub async fn project_request(
    state: State<'_, AppState>,
    request: ProjectRequest,
) -> Result<Value, AppError> {
    let (method, path) = route(&request)?;
    let body = if matches!(request.action, ProjectAction::Assign) {
        Some(json!({"projectId": request.project_id}))
    } else {
        request.body
    };
    if body.as_ref().is_some_and(|b| b.to_string().len() > 150_000) {
        return Err(AppError::validation("Project request is too large."));
    }
    state.request(method, &path, body.as_ref()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_assignment_has_a_fixed_project_route() {
        let project_id = "a".repeat(32);
        let request: ProjectRequest = serde_json::from_value(json!({
            "action": "assignSource", "projectId": project_id,
            "body": { "path": "notes/report.md", "operationId": "b".repeat(32) }
        }))
        .unwrap();
        let (method, path) = route(&request).unwrap();
        assert_eq!(method, Method::POST);
        assert_eq!(path, format!("/api/projects/{project_id}/sources/assign"));
        let invalid: ProjectRequest = serde_json::from_value(json!({
            "action": "assignSource", "projectId": "../other"
        }))
        .unwrap();
        assert!(route(&invalid).is_err());
    }
    #[test]
    fn folder_status_uses_a_fixed_read_only_route() {
        let project_id = "a".repeat(32);
        let request: ProjectRequest =
            serde_json::from_value(json!({"action":"folder", "projectId":project_id})).unwrap();
        let (method, path) = route(&request).unwrap();
        assert_eq!(method, Method::GET);
        assert_eq!(path, format!("/api/projects/{project_id}/folder"));
        let invalid: ProjectRequest =
            serde_json::from_value(json!({"action":"folder", "projectId":"../vault"})).unwrap();
        assert!(route(&invalid).is_err());
    }
    #[test]
    fn routes_reject_untrusted_paths_and_ids() {
        let request: ProjectRequest =
            serde_json::from_value(json!({"action":"get", "projectId":"../../admin"})).unwrap();
        assert!(route(&request).is_err());
        assert!(
            serde_json::from_value::<ProjectRequest>(
                json!({"action":"custom", "path":"/api/admin/users"})
            )
            .is_err()
        );
    }
    #[test]
    fn assignment_rejects_dot_segments() {
        let request: ProjectRequest = serde_json::from_value(
            json!({"action":"assign", "agentId":"..", "chatSessionId":"chat"}),
        )
        .unwrap();
        assert!(route(&request).is_err());
    }
    #[test]
    fn assignment_can_remove_a_project() {
        let request: ProjectRequest = serde_json::from_value(
            json!({"action":"assign", "agentId":"agent", "chatSessionId":"chat"}),
        )
        .unwrap();
        assert_eq!(
            route(&request).unwrap().1,
            "/api/agents/agent/chat-sessions/chat/project"
        );
    }
}
