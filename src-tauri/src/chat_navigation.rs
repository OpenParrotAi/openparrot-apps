use crate::{error::AppError, state::AppState};
use reqwest::Method;
use serde::{Deserialize, Serialize};
use tauri::State;

const MAX_REVISION: u64 = 9_007_199_254_740_991;

pub fn valid_resource(value: &str, max_length: usize) -> bool {
    !value.trim().is_empty()
        && value.encode_utf16().count() <= max_length
        && value != "."
        && value != ".."
        && !value.chars().any(char::is_control)
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChatSessionListOptions {
    pub group_key: String,
    pub search: Option<String>,
    pub revision: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatNavigationGroup {
    group_key: String,
    project_id: Option<String>,
    total_count: u32,
    matching_count: u32,
    collapsed: Option<bool>,
    manual_order: bool,
    revision: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChatNavigationGroupUpdate {
    revision: u64,
    collapsed: Option<bool>,
    #[serde(default)]
    reset_order: bool,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChatMovePlacement {
    Up,
    Down,
    Before,
    After,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChatNavigationMove {
    revision: u64,
    chat_session_id: String,
    placement: ChatMovePlacement,
    target_chat_session_id: Option<String>,
}

pub fn validate_group(group: &str) -> Result<(), AppError> {
    if group == "unassigned"
        || (group.len() == 32 && group.bytes().all(|byte| byte.is_ascii_hexdigit()))
    {
        Ok(())
    } else {
        Err(AppError::validation("Invalid chat group."))
    }
}

pub fn validate_search(search: Option<&str>) -> Result<(), AppError> {
    if search.is_some_and(|term| term.encode_utf16().count() > 120) {
        return Err(AppError::validation(
            "Search must not exceed 120 characters.",
        ));
    }
    Ok(())
}

fn validate_revision(revision: u64) -> Result<(), AppError> {
    if revision > MAX_REVISION {
        return Err(AppError::validation("Invalid revision."));
    }
    Ok(())
}

impl ChatSessionListOptions {
    pub fn query(&self) -> Result<String, AppError> {
        validate_group(&self.group_key)?;
        validate_search(self.search.as_deref())?;
        validate_revision(self.revision)?;
        Ok(format!(
            "&groupKey={}&search={}&revision={}",
            urlencoding::encode(&self.group_key),
            urlencoding::encode(self.search.as_deref().unwrap_or("")),
            self.revision
        ))
    }
}

impl ChatNavigationMove {
    fn validate(&self) -> Result<(), AppError> {
        validate_revision(self.revision)?;
        let valid_id = |id: &str| valid_resource(id, 64);
        let needs_target = matches!(
            self.placement,
            ChatMovePlacement::Before | ChatMovePlacement::After
        );
        if !valid_id(&self.chat_session_id)
            || if needs_target {
                !self.target_chat_session_id.as_deref().is_some_and(valid_id)
            } else {
                self.target_chat_session_id.is_some()
            }
        {
            return Err(AppError::validation("Invalid chat move."));
        }
        Ok(())
    }
}

fn navigation_path(agent_id: &str, group_key: Option<&str>) -> Result<String, AppError> {
    if !valid_resource(agent_id, 128) {
        return Err(AppError::validation("Invalid agent."));
    }
    let mut path = format!(
        "/api/agents/{}/chat-navigation",
        urlencoding::encode(agent_id)
    );
    if let Some(group) = group_key {
        validate_group(group)?;
        path.push_str(&format!("/groups/{}", urlencoding::encode(group)));
    }
    Ok(path)
}

#[tauri::command]
pub async fn list_chat_navigation(
    state: State<'_, AppState>,
    agent_id: String,
    search: Option<String>,
) -> Result<Vec<ChatNavigationGroup>, AppError> {
    validate_search(search.as_deref())?;
    let path = format!(
        "{}?search={}",
        navigation_path(&agent_id, None)?,
        urlencoding::encode(search.as_deref().unwrap_or(""))
    );
    Ok(serde_json::from_value(
        state.request(Method::GET, &path, None).await?,
    )?)
}

#[tauri::command]
pub async fn update_chat_navigation(
    state: State<'_, AppState>,
    agent_id: String,
    group_key: String,
    request: ChatNavigationGroupUpdate,
) -> Result<ChatNavigationGroup, AppError> {
    validate_revision(request.revision)?;
    if request.collapsed.is_none() && !request.reset_order {
        return Err(AppError::validation("A group change is required."));
    }
    let path = navigation_path(&agent_id, Some(&group_key))?;
    let body = serde_json::to_value(request)?;
    Ok(serde_json::from_value(
        state.request(Method::PATCH, &path, Some(&body)).await?,
    )?)
}

#[tauri::command]
pub async fn move_chat_navigation(
    state: State<'_, AppState>,
    agent_id: String,
    group_key: String,
    request: ChatNavigationMove,
) -> Result<ChatNavigationGroup, AppError> {
    request.validate()?;
    let path = format!("{}/move", navigation_path(&agent_id, Some(&group_key))?);
    let body = serde_json::to_value(request)?;
    Ok(serde_json::from_value(
        state.request(Method::POST, &path, Some(&body)).await?,
    )?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn navigation_constrains_groups_search_revision_and_move_shape() {
        assert!(validate_group("unassigned").is_ok());
        assert!(validate_group(&"a".repeat(32)).is_ok());
        for value in ["", "../other", "unassigned?userId=other", "a/b"] {
            assert!(validate_group(value).is_err());
        }
        assert!(validate_search(Some(&"😀".repeat(61))).is_err());
        assert!(validate_revision(MAX_REVISION + 1).is_err());
        for value in [".", "..", "", "agent\n"] {
            assert!(!valid_resource(value, 128));
            assert!(navigation_path(value, None).is_err());
        }
        let mut request = ChatNavigationMove {
            revision: 0,
            chat_session_id: "chat".into(),
            placement: ChatMovePlacement::Before,
            target_chat_session_id: None,
        };
        assert!(request.validate().is_err());
        request.target_chat_session_id = Some("target".into());
        assert!(request.validate().is_ok());
        request.placement = ChatMovePlacement::Up;
        assert!(request.validate().is_err());
    }

    #[test]
    fn navigation_encodes_agent_and_search_without_scope_injection() {
        assert_eq!(
            navigation_path("agent/one?userId=other", Some("unassigned")).unwrap(),
            "/api/agents/agent%2Fone%3FuserId%3Dother/chat-navigation/groups/unassigned"
        );
        let options = ChatSessionListOptions {
            group_key: "unassigned".into(),
            search: Some("A&userId=other".into()),
            revision: 3,
        };
        assert_eq!(
            options.query().unwrap(),
            "&groupKey=unassigned&search=A%26userId%3Dother&revision=3"
        );
    }
}
