use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct StorageStatus {
    pub kind: String,
    pub persistent: bool,
    pub message: Option<String>,
}

impl StorageStatus {
    pub fn native() -> Self {
        Self {
            kind: "nativeVault".into(),
            persistent: true,
            message: None,
        }
    }

    pub fn memory_only(message: impl Into<String>) -> Self {
        Self {
            kind: "memoryOnly".into(),
            persistent: false,
            message: Some(message.into()),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct LoginHint {
    pub base_url: Option<String>,
    pub email: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct LoginPreferencesV1 {
    pub version: u8,
    pub base_url: String,
    pub email: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ClientCompatibilityStatus {
    pub state: String,
    pub app_version: String,
    pub base_url: Option<String>,
    pub backend_version: Option<String>,
    pub api_contract: Option<u32>,
    pub minimum_app_version: Option<String>,
    pub message: Option<String>,
}

impl ClientCompatibilityStatus {
    pub fn unchecked() -> Self {
        Self {
            state: "unchecked".into(),
            app_version: env!("CARGO_PKG_VERSION").into(),
            base_url: None,
            backend_version: None,
            api_contract: None,
            minimum_app_version: None,
            message: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseDownload {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub state: String,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub downloads: Vec<ReleaseDownload>,
    pub message: Option<String>,
    pub compatibility_confirmed: bool,
    pub from_cache: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct SessionSummary {
    pub authenticated: bool,
    pub initializing: bool,
    pub base_url: Option<String>,
    pub email: Option<String>,
    pub display_name: Option<String>,
    pub user_id: Option<String>,
    pub role: Option<String>,
    pub session_id: Option<String>,
    pub session_policy: Option<String>,
    pub storage: StorageStatus,
    pub login_hint: LoginHint,
    pub warning: Option<String>,
    pub legacy_import_supported: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecureVaultEnvelopeV4 {
    pub version: u8,
    pub session: Option<SessionEnvelope>,
    pub login_hint: LoginHint,
    pub agent_order_by_user: BTreeMap<String, Vec<String>>,
}

impl Default for SecureVaultEnvelopeV4 {
    fn default() -> Self {
        Self {
            version: 4,
            session: None,
            login_hint: LoginHint {
                base_url: None,
                email: None,
            },
            agent_order_by_user: BTreeMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
pub struct LegacyImportResult {
    pub imported: bool,
    pub summary: SessionSummary,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionEnvelope {
    pub version: u8,
    pub base_url: String,
    pub email: String,
    #[serde(default)]
    pub display_name: Option<String>,
    pub access_token: String,
    pub refresh_token: String,
    pub access_token_expires_at: String,
    pub refresh_token_expires_at: String,
    pub session_id: String,
    pub session_policy: String,
    pub absolute_session_expires_at: String,
    pub user_id: Option<String>,
    pub role: Option<String>,
}
