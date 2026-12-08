use crate::{ClientCompatibilityStatus, compare_semver, error::AppError};
use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use std::{cmp::Ordering, path::Path};

pub const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
pub const SUPPORTED_API_CONTRACTS: &[u32] = &[2];
pub const APP_VERSION_HEADER: &str = "X-OpenParrot-App-Version";
pub const API_CONTRACTS_HEADER: &str = "X-OpenParrot-Api-Contracts";
const MAX_RESPONSE_BYTES: usize = 16 * 1024;
const MAX_PERSISTED_SERVERS: usize = 32;
const MAX_PERSISTED_BYTES: usize = 64 * 1024;

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct PersistedCompatibility {
    schema_version: u32,
    entries: Vec<ClientCompatibilityStatus>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct CompatibilityResponse {
    schema_version: u32,
    backend_version: String,
    api_contract: u32,
    minimum_app_version: String,
}

pub async fn probe(client: &Client, base_url: &str) -> ClientCompatibilityStatus {
    let response = match client
        .get(format!("{base_url}/api/client-compatibility"))
        .timeout(std::time::Duration::from_secs(8))
        .send()
        .await
    {
        Ok(response) => response,
        Err(_) => {
            return status(
                "unavailable",
                base_url,
                None,
                None,
                None,
                "Compatibility could not be checked because the server is unreachable.",
            );
        }
    };
    if response.status() == StatusCode::NOT_FOUND {
        return status(
            "legacy",
            base_url,
            None,
            None,
            None,
            "This server does not publish compatibility information. Compatibility is unverified.",
        );
    }
    if !response.status().is_success() {
        return status(
            "unavailable",
            base_url,
            None,
            None,
            None,
            "The server did not provide compatibility information. Try again later.",
        );
    }
    if response
        .content_length()
        .is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
    {
        return invalid_response(base_url);
    }
    let mut response = response;
    let mut bytes = Vec::new();
    loop {
        match response.chunk().await {
            Ok(Some(chunk)) if chunk.len() <= MAX_RESPONSE_BYTES.saturating_sub(bytes.len()) => {
                bytes.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            _ => return invalid_response(base_url),
        }
    }
    let document: CompatibilityResponse =
        match serde_json::from_slice::<CompatibilityResponse>(&bytes) {
            Ok(document) if document.schema_version == 1 => document,
            _ => return invalid_response(base_url),
        };
    if compare_semver(&document.backend_version, &document.backend_version).is_none()
        || compare_semver(&document.minimum_app_version, APP_VERSION).is_none()
    {
        return invalid_response(base_url);
    }
    if !SUPPORTED_API_CONTRACTS.contains(&document.api_contract) {
        return status(
            "incompatible",
            base_url,
            Some(document.backend_version),
            Some(document.api_contract),
            Some(document.minimum_app_version),
            "This app does not support the API contract required by the backend.",
        );
    }
    if compare_semver(APP_VERSION, &document.minimum_app_version) == Some(Ordering::Less) {
        return status(
            "incompatible",
            base_url,
            Some(document.backend_version),
            Some(document.api_contract),
            Some(document.minimum_app_version),
            "This backend requires a newer OpenParrotAI app.",
        );
    }
    status(
        "compatible",
        base_url,
        Some(document.backend_version),
        Some(document.api_contract),
        Some(document.minimum_app_version),
        "This app is compatible with the backend.",
    )
}

fn invalid_response(base_url: &str) -> ClientCompatibilityStatus {
    status(
        "unavailable",
        base_url,
        None,
        None,
        None,
        "The server returned invalid compatibility information. Try again later.",
    )
}

fn status(
    state: &str,
    base_url: &str,
    backend_version: Option<String>,
    api_contract: Option<u32>,
    minimum_app_version: Option<String>,
    message: &str,
) -> ClientCompatibilityStatus {
    ClientCompatibilityStatus {
        state: state.into(),
        app_version: APP_VERSION.into(),
        base_url: Some(base_url.into()),
        backend_version,
        api_contract,
        minimum_app_version,
        message: Some(message.into()),
    }
}

pub fn read_persisted(path: &Path, base_url: &str) -> Option<ClientCompatibilityStatus> {
    let raw = std::fs::read(path).ok()?;
    if raw.len() > MAX_PERSISTED_BYTES {
        return None;
    }
    let entries = serde_json::from_slice::<PersistedCompatibility>(&raw)
        .ok()
        .filter(|value| value.schema_version == 1)
        .map(|value| value.entries)
        .or_else(|| {
            serde_json::from_slice::<ClientCompatibilityStatus>(&raw)
                .ok()
                .map(|value| vec![value])
        })?;
    entries.into_iter().find(|value| {
        value.state == "incompatible"
            && value.app_version == APP_VERSION
            && value.base_url.as_deref() == Some(base_url)
    })
}

pub fn persist_incompatible(
    path: &Path,
    value: &ClientCompatibilityStatus,
) -> Result<(), AppError> {
    let mut entries = std::fs::read(path)
        .ok()
        .filter(|raw| raw.len() <= MAX_PERSISTED_BYTES)
        .and_then(|raw| serde_json::from_slice::<PersistedCompatibility>(&raw).ok())
        .filter(|stored| stored.schema_version == 1)
        .map(|stored| stored.entries)
        .unwrap_or_default();
    entries.retain(|stored| {
        stored.app_version == APP_VERSION
            && (stored.base_url != value.base_url || stored.app_version != value.app_version)
    });
    if value.state == "incompatible" && value.base_url.is_some() {
        entries.insert(0, value.clone());
        entries.truncate(MAX_PERSISTED_SERVERS);
    }
    if entries.is_empty() {
        if path.exists() {
            std::fs::remove_file(path).map_err(|_| storage_error())?;
        }
        return Ok(());
    }
    let parent = path.parent().ok_or_else(storage_error)?;
    std::fs::create_dir_all(parent).map_err(|_| storage_error())?;
    let raw = serde_json::to_vec(&PersistedCompatibility {
        schema_version: 1,
        entries,
    })
    .map_err(|_| storage_error())?;
    let temporary = path.with_extension("tmp");
    std::fs::write(&temporary, raw).map_err(|_| storage_error())?;
    #[cfg(windows)]
    if path.exists() {
        std::fs::remove_file(path).map_err(|_| storage_error())?;
    }
    std::fs::rename(temporary, path).map_err(|_| storage_error())
}

fn storage_error() -> AppError {
    AppError::new(
        "compatibility_status_unavailable",
        "The compatibility result could not be saved.",
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use httpmock::{Method::GET, MockServer};

    #[tokio::test]
    async fn probe_accepts_contract_and_enforces_minimum_version() {
        let server = MockServer::start_async().await;
        server
            .mock_async(|when, then| {
                when.method(GET).path("/api/client-compatibility");
                then.status(200).json_body(serde_json::json!({
                    "schemaVersion": 1,
                    "backendVersion": "3.0.0",
                    "apiContract": 2,
                    "minimumAppVersion": APP_VERSION,
                }));
            })
            .await;
        let client = Client::new();

        let result = probe(&client, &server.base_url()).await;

        assert_eq!(result.state, "compatible");
        assert_eq!(result.backend_version.as_deref(), Some("3.0.0"));
    }

    #[tokio::test]
    async fn probe_allows_legacy_endpoint_and_rejects_unknown_contract() {
        let legacy_server = MockServer::start_async().await;
        let contract_server = MockServer::start_async().await;
        contract_server
            .mock_async(|when, then| {
                when.method(GET).path("/api/client-compatibility");
                then.status(200).json_body(serde_json::json!({
                    "schemaVersion": 1,
                    "backendVersion": "3.0.0",
                    "apiContract": 99,
                    "minimumAppVersion": APP_VERSION,
                }));
            })
            .await;
        let client = Client::new();

        assert_eq!(
            probe(&client, &legacy_server.base_url()).await.state,
            "legacy"
        );
        assert_eq!(
            probe(&client, &contract_server.base_url()).await.state,
            "incompatible"
        );
    }

    #[test]
    fn persisted_incompatibility_survives_only_for_the_same_app_version() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let path = directory.path().join("compatibility.json");
        let value = ClientCompatibilityStatus {
            state: "incompatible".into(),
            app_version: APP_VERSION.into(),
            base_url: Some("https://openparrot.example".into()),
            backend_version: Some("3.0.0".into()),
            api_contract: Some(2),
            minimum_app_version: Some("3.0.0".into()),
            message: Some("Update required".into()),
        };
        persist_incompatible(&path, &value).expect("status persisted");
        assert_eq!(
            read_persisted(&path, "https://openparrot.example"),
            Some(value)
        );
        assert_eq!(read_persisted(&path, "https://other.example"), None);
    }
}
