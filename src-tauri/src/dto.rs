#![allow(dead_code)]

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use ts_rs::TS;

pub use openparrot_core::{
    ClientCompatibilityStatus, LegacyImportResult, SessionSummary, UpdateStatus,
};
#[cfg(test)]
pub use openparrot_core::{LoginHint, LoginPreferencesV1, StorageStatus};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppCapabilities {
    pub secure_storage: bool,
    pub native_notifications: bool,
    pub document_picker: bool,
    pub share_sheet: bool,
    pub clipboard_image: bool,
    pub window_state: bool,
    pub admin: bool,
    pub workflow_editing: bool,
    pub skill_editing: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AppEnvironment {
    #[ts(type = "\"desktop\" | \"mobile\"")]
    pub surface: String,
    #[ts(type = "\"windows\" | \"macos\" | \"linux\" | \"ios\" | \"android\" | \"unknown\"")]
    pub os: String,
    pub architecture: String,
    pub version: String,
    pub capabilities: AppCapabilities,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct UserScopeRequest {
    pub user_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct TaskListRequest {
    pub user_id: Option<String>,
    pub agent_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ScopedMutationRequest {
    pub user_id: Option<String>,
    pub body: Value,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorkflowMutationRequest {
    pub template_id: String,
    pub body: Value,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AdminApiRequest {
    pub operation: String,
    pub id: Option<String>,
    pub secondary_id: Option<String>,
    pub query: Option<BTreeMap<String, String>>,
    pub body: Option<Value>,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LoginRequest {
    pub base_url: String,
    pub email: String,
    pub password: String,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PasswordResetRequest {
    pub base_url: String,
    pub email: String,
}

#[derive(Debug, Clone, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PasswordResetRedeemRequest {
    pub base_url: String,
    pub token: String,
    pub new_password: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MediaBlob {
    pub media_type: String,
    pub base64_data: String,
    pub file_name: Option<String>,
    pub size_bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DownloadWorkspaceNoteRequest {
    pub file_name: String,
    pub content: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct DownloadResult {
    pub file_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorkflowPlanNodeDocument {
    #[serde(alias = "NodeId")]
    pub node_id: String,
    #[serde(alias = "TargetAgentId")]
    pub target_agent_id: String,
    #[serde(default, alias = "Status")]
    pub status: String,
    #[serde(default, alias = "ChildRunId")]
    pub child_run_id: Option<String>,
    #[serde(default, alias = "FailureReason")]
    pub failure_reason: Option<String>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct WorkflowPlanDocument {
    #[serde(alias = "PlanId")]
    pub plan_id: String,
    #[serde(default, alias = "OwnerAgentId")]
    pub owner_agent_id: String,
    #[serde(default, alias = "OwnerUserId")]
    pub owner_user_id: String,
    #[serde(default, alias = "Status")]
    pub status: String,
    #[serde(default, alias = "FailureReason")]
    pub failure_reason: Option<String>,
    #[serde(default, alias = "CreatedAt")]
    pub created_at: Option<String>,
    #[serde(default, alias = "CompletedAt")]
    pub completed_at: Option<String>,
    #[serde(default, alias = "Nodes")]
    pub nodes: Vec<WorkflowPlanNodeDocument>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MessageAttachment {
    pub attachment_id: String,
    pub kind: String,
    pub media_type: String,
    pub base64_data: String,
    pub file_name: String,
    pub size_bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SendMessageRequest {
    #[serde(default)]
    pub chat_session_id: Option<String>,
    pub agent_id: String,
    pub message: String,
    pub attachments: Vec<MessageAttachment>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Agent {
    #[serde(alias = "AgentId", alias = "id")]
    pub agent_id: String,
    #[serde(default, alias = "DisplayName", alias = "name")]
    pub display_name: String,
    #[serde(default, alias = "Description")]
    pub description: String,
    #[serde(default, alias = "Kind")]
    pub kind: Option<String>,
    #[serde(default, alias = "OwnerUserId")]
    pub owner_user_id: Option<String>,
    #[serde(flatten)]
    pub extra: BTreeMap<String, Value>,
}

macro_rules! flexible_record {
    ($name:ident, $id:ident, $id_type:ty) => {
        #[derive(Debug, Clone, Serialize, Deserialize, TS)]
        #[serde(rename_all = "camelCase")]
        #[ts(export)]
        pub struct $name {
            #[serde(default)]
            pub $id: $id_type,
            #[serde(flatten)]
            pub extra: BTreeMap<String, Value>,
        }
    };
}

flexible_record!(ChatMessage, message_id, Option<String>);
flexible_record!(PendingQuestion, question_id, Option<String>);
flexible_record!(AgentTask, task_id, Option<String>);
flexible_record!(Workspace, workspace_id, Option<String>);
flexible_record!(WorkspaceEntry, path, Option<String>);
flexible_record!(WorkflowTemplate, template_id, Option<String>);
flexible_record!(WorkflowNode, node_id, Option<String>);
flexible_record!(WorkflowRun, plan_id, Option<String>);
flexible_record!(ScheduledJob, job_id, Option<String>);
flexible_record!(Skill, name, Option<String>);
flexible_record!(NotificationRecord, notification_id, Option<String>);
flexible_record!(UsageLimitStatus, state, Option<String>);

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct QuestionAnswer {
    pub question_index: usize,
    #[serde(default)]
    pub selected_labels: Vec<String>,
    pub custom_text: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct QuestionSubmission {
    pub question_id: String,
    pub run_id: String,
    #[serde(default)]
    pub answers: Vec<QuestionAnswer>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct QuestionControl {
    pub question_id: String,
    pub run_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct MutationRequest {
    pub id: Option<String>,
    pub parent_id: Option<String>,
    pub body: Value,
}

#[cfg(test)]
mod export_bindings {
    use super::{LegacyImportResult, LoginHint, LoginPreferencesV1, SessionSummary, StorageStatus};
    use ts_rs::TS;

    #[test]
    fn core_models_to_tauri_bindings_directory() {
        openparrot_core::BackendConnectionStatus::export_all()
            .expect("export BackendConnectionStatus binding");
        StorageStatus::export_all().expect("export StorageStatus binding");
        LoginHint::export_all().expect("export LoginHint binding");
        LoginPreferencesV1::export_all().expect("export LoginPreferencesV1 binding");
        SessionSummary::export_all().expect("export SessionSummary binding");
        LegacyImportResult::export_all().expect("export LegacyImportResult binding");
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct PersonalVaultPreferences {
    pub instructions_markdown: String,
    pub default_inbox_folder: Option<String>,
    pub templates_folder: Option<String>,
    pub link_style: String,
}

#[cfg(test)]
mod personal_vault_preferences_tests {
    #[test]
    fn preferences_reject_administrative_fields() {
        let body = serde_json::json!({
            "instructionsMarkdown": "Use Inbox",
            "defaultInboxFolder": "Inbox",
            "templatesFolder": null,
            "linkStyle": "markdown",
            "agentAccessMode": "readWrite"
        });
        assert!(serde_json::from_value::<super::PersonalVaultPreferences>(body).is_err());
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export)]
pub struct LocalizationPreferences {
    pub language: String,
    pub date_format: String,
    pub number_locale: String,
    pub hour_cycle: String,
    pub time_zone: String,
}
impl LocalizationPreferences {
    pub fn is_valid(&self) -> bool {
        matches!(self.language.as_str(), "en" | "de")
            && matches!(
                self.date_format.as_str(),
                "DD.MM.YYYY" | "DD/MM/YYYY" | "MM/DD/YYYY" | "YYYY-MM-DD"
            )
            && matches!(self.number_locale.as_str(), "en-US" | "de-DE")
            && matches!(self.hour_cycle.as_str(), "h12" | "h23")
            && (self.time_zone == "system"
                || serde_json::from_str::<Vec<String>>(include_str!(
                    "../../src/localization/timeZones.json"
                ))
                .map(|zones| zones.contains(&self.time_zone))
                .unwrap_or(false))
    }
}

#[cfg(test)]
mod localization_tests {
    use super::LocalizationPreferences;
    #[test]
    fn regional_preferences_validate_independently_and_reject_unpublished_values() {
        let mut prefs = LocalizationPreferences {
            language: "en".into(),
            date_format: "DD.MM.YYYY".into(),
            number_locale: "de-DE".into(),
            hour_cycle: "h23".into(),
            time_zone: "Europe/Berlin".into(),
        };
        assert!(prefs.is_valid());
        prefs.time_zone = "../../etc".into();
        assert!(!prefs.is_valid());
        prefs.time_zone = "system".into();
        prefs.language = "fr".into();
        assert!(!prefs.is_valid());
        let body = serde_json::json!({"language":"en","dateFormat":"YYYY-MM-DD","numberLocale":"de-DE","hourCycle":"h12","timeZone":"UTC","userId":"other-user"});
        assert!(serde_json::from_value::<LocalizationPreferences>(body).is_err());
    }
}
