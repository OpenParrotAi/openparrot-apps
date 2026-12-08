#![cfg_attr(any(target_os = "android", target_os = "ios"), allow(dead_code))]

#[cfg(target_os = "macos")]
use crate::vault::LEGACY_SESSION_KEY;
use crate::{
    compatibility::{self, API_CONTRACTS_HEADER, APP_VERSION, APP_VERSION_HEADER},
    error::{AppError, sanitize_message},
    models::{
        ClientCompatibilityStatus, LegacyImportResult, LoginHint, LoginPreferencesV1,
        SecureVaultEnvelopeV4, SessionEnvelope, SessionSummary, StorageStatus, UpdateStatus,
    },
    response, session_marker, updates,
    vault::{SecureVault, VAULT_KEY},
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::{
    Method, StatusCode,
    header::{HeaderMap, HeaderValue},
};
use serde_json::{Value, json};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
};
use time::{OffsetDateTime, format_description::well_known::Rfc3339};
use tokio::sync::{Mutex, OnceCell, RwLock};
use url::Url;

pub struct AppState {
    client: reqwest::Client,
    update_client: reqwest::Client,
    session: RwLock<Option<SessionEnvelope>>,
    login_hint: RwLock<LoginHint>,
    storage: RwLock<StorageStatus>,
    warning: RwLock<Option<String>>,
    refresh_lock: Mutex<()>,
    session_change: Mutex<()>,
    session_generation: AtomicU64,
    session_marker_path: PathBuf,
    secure_store: Arc<dyn SecureVault>,
    vault: RwLock<SecureVaultEnvelopeV4>,
    initialized: OnceCell<()>,
    login_preferences_path: PathBuf,
    compatibility_path: PathBuf,
    update_cache_path: PathBuf,
    compatibility: RwLock<ClientCompatibilityStatus>,
    compatibility_generation: AtomicU64,
    authentication_device_name: String,
}

pub struct AppStateOptions {
    pub login_preferences_path: PathBuf,
    pub authentication_device_name: String,
    pub secure_storage_unavailable_message: String,
    pub http_user_agent: String,
}

impl AppState {
    pub fn new(
        options: AppStateOptions,
        secure_store: Arc<dyn SecureVault>,
    ) -> Result<Self, AppError> {
        let mut default_headers = HeaderMap::new();
        default_headers.insert(APP_VERSION_HEADER, HeaderValue::from_static(APP_VERSION));
        let contracts_header = compatibility::SUPPORTED_API_CONTRACTS
            .iter()
            .map(u32::to_string)
            .collect::<Vec<_>>()
            .join(",");
        default_headers.insert(
            API_CONTRACTS_HEADER,
            HeaderValue::from_str(&contracts_header).map_err(|_| {
                AppError::new(
                    "client_initialization_failed",
                    "The API contract metadata is invalid.",
                )
            })?,
        );
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .user_agent(options.http_user_agent.as_str())
            .default_headers(default_headers)
            .timeout(std::time::Duration::from_secs(45))
            .build()
            .map_err(|_| {
                AppError::new(
                    "client_initialization_failed",
                    "The secure HTTP client could not be initialized.",
                )
            })?;
        let update_client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                let allowed = attempt.url().scheme() == "https"
                    && matches!(
                        attempt.url().host_str(),
                        Some("github.com" | "release-assets.githubusercontent.com")
                    );
                if allowed && attempt.previous().len() < 3 {
                    attempt.follow()
                } else {
                    attempt.stop()
                }
            }))
            .user_agent(options.http_user_agent.as_str())
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .map_err(|_| {
                AppError::new(
                    "client_initialization_failed",
                    "The update client could not be initialized.",
                )
            })?;

        let native_enabled = secure_store.native_enabled();
        let storage = if native_enabled {
            StorageStatus::native()
        } else {
            StorageStatus::memory_only(options.secure_storage_unavailable_message)
        };
        let warning = if native_enabled {
            None
        } else {
            Some("Secure storage is disabled for this unsigned development build; the session will not persist after the app closes.".into())
        };
        let config_directory = options
            .login_preferences_path
            .parent()
            .unwrap_or(Path::new("."));
        let compatibility_path = config_directory.join("compatibility-status.json");
        let update_cache_path = config_directory.join("app-release-cache.json");
        let session_marker_path = config_directory.join("session-restore-blocked");
        Ok(Self {
            client,
            update_client,
            session: RwLock::new(None),
            login_hint: RwLock::new(LoginHint {
                base_url: None,
                email: None,
            }),
            storage: RwLock::new(storage),
            warning: RwLock::new(warning),
            refresh_lock: Mutex::new(()),
            session_change: Mutex::new(()),
            session_generation: AtomicU64::new(0),
            session_marker_path,
            secure_store,
            vault: RwLock::new(SecureVaultEnvelopeV4::default()),
            initialized: OnceCell::new(),
            login_preferences_path: options.login_preferences_path,
            compatibility_path,
            update_cache_path,
            compatibility: RwLock::new(ClientCompatibilityStatus::unchecked()),
            compatibility_generation: AtomicU64::new(0),
            authentication_device_name: options.authentication_device_name,
        })
    }

    pub async fn initialize(&self) -> SessionSummary {
        self.initialized
            .get_or_init(|| async { self.load_vault_once().await })
            .await;
        let generation = self.session_generation.load(Ordering::SeqCst);
        let session_base_url = self
            .session
            .read()
            .await
            .as_ref()
            .map(|value| value.base_url.clone());
        let hint_base_url = self.login_hint.read().await.base_url.clone();
        if let Some(base_url) = session_base_url.or(hint_base_url) {
            let status = self.check_compatibility(&base_url).await;
            let needs_refresh = self.ensure_generation(generation).is_ok()
                && status.state != "incompatible"
                && self.session.read().await.as_ref().is_some_and(|session| {
                    parse_session_timestamp(&session.access_token_expires_at)
                        .is_none_or(|expires| expires <= OffsetDateTime::now_utc())
                });
            if needs_refresh {
                let _refresh = self.refresh_lock.lock().await;
                let result = self.refresh_locked(generation).await;
                let _change = self.session_change.lock().await;
                if result.is_err()
                    && self.ensure_generation(generation).is_ok()
                    && self.session.read().await.is_some()
                {
                    *self.warning.write().await = Some("The saved session could not be refreshed. Check the connection and try again.".into());
                }
            }
        }
        self.summary(false).await
    }

    async fn load_vault_once(&self) {
        let _change = self.session_change.lock().await;
        if self.session_generation.load(Ordering::SeqCst) != 0 {
            return;
        }
        let blocked = session_marker::present(&self.session_marker_path);
        let local_hint = read_login_preferences(&self.login_preferences_path);
        if let Some(hint) = local_hint.clone() {
            *self.login_hint.write().await = hint;
        }
        let stored = match self.secure_store.read(VAULT_KEY) {
            Ok(value) => value,
            Err(error) => {
                if let Some(hint) = local_hint.clone() {
                    *self.login_hint.write().await = hint;
                }
                self.use_memory_only(error.message).await;
                None
            }
        };
        if blocked {
            // Keep non-secret preferences, but never restore a blocked credential.
            if let Some(raw) = stored.as_deref()
                && let Ok(mut vault) = serde_json::from_str::<SecureVaultEnvelopeV4>(raw)
                && vault.version == 4
            {
                vault.session = None;
                *self.vault.write().await = vault;
            }
            self.clear_session_locked().await;
            return;
        }
        let Some(raw) = stored else {
            if let Some(hint) = local_hint {
                *self.login_hint.write().await = hint;
            }
            return;
        };
        let Ok(mut vault) = serde_json::from_str::<SecureVaultEnvelopeV4>(&raw) else {
            let _ = self.secure_store.delete(VAULT_KEY);
            return;
        };
        if vault.version != 4 {
            let _ = self.secure_store.delete(VAULT_KEY);
            return;
        }
        if vault
            .session
            .as_ref()
            .is_some_and(|session| !validate_envelope(session))
        {
            vault.session = None;
        }
        let hint = local_hint.unwrap_or_else(|| vault.login_hint.clone());
        vault.login_hint = hint.clone();
        *self.login_hint.write().await = hint;
        *self.session.write().await = vault.session.clone();
        *self.vault.write().await = vault;
    }

    pub async fn check_backend_connection(
        &self,
        base_url: &str,
    ) -> Result<crate::BackendConnectionStatus, AppError> {
        crate::connection::probe(&self.client, base_url).await
    }

    pub async fn compatibility_status(&self) -> ClientCompatibilityStatus {
        self.compatibility.read().await.clone()
    }

    pub async fn check_compatibility(&self, base_url: &str) -> ClientCompatibilityStatus {
        let base_url = match validate_base_url(base_url) {
            Ok(value) => value,
            Err(error) => {
                return ClientCompatibilityStatus {
                    state: "unavailable".into(),
                    app_version: APP_VERSION.into(),
                    base_url: None,
                    backend_version: None,
                    api_contract: None,
                    minimum_app_version: None,
                    message: Some(error.message),
                };
            }
        };
        let persisted = compatibility::read_persisted(&self.compatibility_path, &base_url);
        let generation = self.compatibility_generation.fetch_add(1, Ordering::SeqCst) + 1;
        let result = compatibility::probe(&self.client, &base_url).await;
        if self.compatibility_generation.load(Ordering::SeqCst) != generation {
            return self.compatibility.read().await.clone();
        }
        let current = self.compatibility.read().await.clone();
        let current = if current.base_url.as_deref() == Some(base_url.as_str()) {
            current
        } else {
            persisted.unwrap_or(current)
        };
        let result = if result.state == "unavailable"
            && current.state == "incompatible"
            && current.base_url.as_deref() == Some(base_url.as_str())
            && current.app_version == APP_VERSION
        {
            current
        } else {
            result
        };
        *self.compatibility.write().await = result.clone();
        if let Err(error) = compatibility::persist_incompatible(&self.compatibility_path, &result) {
            *self.warning.write().await = Some(error.message);
        }
        result
    }

    pub async fn clear_compatibility_for_server_change(&self) -> ClientCompatibilityStatus {
        self.compatibility_generation.fetch_add(1, Ordering::SeqCst);
        let status = ClientCompatibilityStatus::unchecked();
        *self.compatibility.write().await = status.clone();
        status
    }

    pub async fn check_for_updates(&self, os: &str, architecture: &str) -> UpdateStatus {
        let compatibility = self.compatibility.read().await.clone();
        updates::check(
            &self.update_client,
            &self.update_cache_path,
            &compatibility,
            os,
            architecture,
        )
        .await
    }

    async fn ensure_compatible(&self, base_url: &str) -> Result<(), AppError> {
        let current = self.compatibility.read().await.clone();
        let status =
            if current.base_url.as_deref() == Some(base_url) && current.state != "unchecked" {
                current
            } else {
                self.check_compatibility(base_url).await
            };
        if status.state == "incompatible" {
            let requirement = status
                .minimum_app_version
                .as_deref()
                .map(|version| format!(" Update to version {version} or newer."))
                .unwrap_or_default();
            return Err(AppError::new(
                "client_incompatible",
                format!("This OpenParrotAI app is incompatible with the backend.{requirement}"),
            )
            .status(409));
        }
        Ok(())
    }

    async fn parse_backend_response(
        &self,
        response: reqwest::Response,
        base_url: &str,
    ) -> Result<Value, AppError> {
        let result = response_value(response).await;
        if matches!(&result, Err(error) if error.code == "client_incompatible") {
            self.check_compatibility(base_url).await;
        }
        result
    }

    async fn backend_error(
        &self,
        response: reqwest::Response,
        fallback: &str,
        base_url: &str,
    ) -> AppError {
        let error = response_error(response, fallback).await;
        if error.code == "client_incompatible" {
            self.check_compatibility(base_url).await;
        }
        error
    }

    pub async fn summary(&self, initializing: bool) -> SessionSummary {
        let session = self.session.read().await.clone();
        let hint = self.login_hint.read().await.clone();
        SessionSummary {
            authenticated: session.is_some(),
            initializing,
            base_url: session.as_ref().map(|value| value.base_url.clone()),
            email: session.as_ref().map(|value| value.email.clone()),
            display_name: session.as_ref().and_then(|value| {
                value
                    .display_name
                    .clone()
                    .or_else(|| jwt_claim(&value.access_token, &["name"]))
            }),
            user_id: session.as_ref().and_then(|value| value.user_id.clone()),
            role: session.as_ref().and_then(|value| value.role.clone()),
            session_id: session.as_ref().map(|value| value.session_id.clone()),
            session_policy: session.as_ref().map(|value| value.session_policy.clone()),
            storage: self.storage.read().await.clone(),
            login_hint: hint,
            warning: self.warning.read().await.clone(),
            legacy_import_supported: cfg!(all(target_os = "macos", not(debug_assertions)))
                && self.secure_store.native_enabled(),
        }
    }

    pub async fn login(
        &self,
        base_url: &str,
        email: &str,
        password: &str,
    ) -> Result<SessionSummary, AppError> {
        let base_url = validate_base_url(base_url)?;
        if email.trim().is_empty() || password.is_empty() {
            return Err(AppError::validation("Email and password are required."));
        }
        if email.trim().encode_utf16().count() > 256 || password.encode_utf16().count() > 256 {
            return Err(AppError::validation(
                "Email or password exceeds the allowed length.",
            ));
        }
        let generation = {
            let _change = self.session_change.lock().await;
            self.clear_session_locked().await;
            self.session_generation.load(Ordering::SeqCst)
        };
        self.ensure_compatible(&base_url).await?;
        self.ensure_generation(generation)?;

        let response = self
            .client
            .post(format!("{base_url}/api/auth/login"))
            .json(&json!({
                "email": email.trim(),
                "password": password,
                "deviceName": self.authentication_device_name
            }))
            .timeout(std::time::Duration::from_secs(10))
            .send()
            .await
            .map_err(|_| AppError::network())?;

        if response.status() == StatusCode::UNAUTHORIZED {
            return Err(
                AppError::new("invalid_credentials", "Invalid email address or password.")
                    .status(401),
            );
        }
        if !response.status().is_success() {
            return Err(self
                .backend_error(
                    response,
                    "Connection to the OpenParrot service failed.",
                    &base_url,
                )
                .await);
        }

        let value = response::json(response, response::AUTH_LIMIT).await?;
        let envelope = parse_auth_response(value, &base_url, email.trim())?;
        let _change = self.session_change.lock().await;
        self.ensure_generation(generation)?;
        *self.session.write().await = Some(envelope.clone());
        *self.login_hint.write().await = LoginHint {
            base_url: Some(envelope.base_url.clone()),
            email: Some(envelope.email.clone()),
        };
        *self.warning.write().await = None;
        self.persist_login_preferences().await;
        self.persist_authenticated_session().await;
        Ok(self.summary(false).await)
    }

    pub async fn request_password_reset(
        &self,
        base_url: &str,
        email: &str,
    ) -> Result<String, AppError> {
        let generation = self.session_generation.load(Ordering::SeqCst);
        let base_url = validate_base_url(base_url)?;
        self.ensure_compatible(&base_url).await?;
        if email.trim().is_empty() {
            return Err(AppError::validation("Email is required."));
        }
        if email.trim().encode_utf16().count() > 256 {
            return Err(AppError::validation("Email exceeds the allowed length."));
        }
        let response = self
            .client
            .post(format!("{base_url}/api/auth/password-reset-requests"))
            .json(&json!({ "email": email.trim() }))
            .timeout(std::time::Duration::from_secs(10))
            .send()
            .await
            .map_err(|_| AppError::network())?;
        if !response.status().is_success() {
            return Err(self
                .backend_error(response, "Unable to request a password reset.", &base_url)
                .await);
        }
        let value = response::json(response, response::AUTH_LIMIT).await?;
        let _change = self.session_change.lock().await;
        self.ensure_generation(generation)?;
        *self.login_hint.write().await = LoginHint {
            base_url: Some(base_url.clone()),
            email: Some(email.trim().to_string()),
        };
        self.persist_login_preferences().await;
        self.persist_login_hint().await;

        Ok(value
            .get("message")
            .and_then(Value::as_str)
            .filter(|message| !message.trim().is_empty())
            .unwrap_or(
                "If an account exists for that email address, password reset instructions have been sent.",
            )
            .to_string())
    }

    pub async fn redeem_password_reset(
        &self,
        base_url: &str,
        token: &str,
        new_password: &str,
    ) -> Result<(), AppError> {
        let generation = self.session_generation.load(Ordering::SeqCst);
        let base_url = validate_base_url(base_url)?;
        self.ensure_compatible(&base_url).await?;
        let token = token.trim();
        if token.is_empty() {
            return Err(AppError::validation("Reset token is required."));
        }
        if token.encode_utf16().count() > 256 {
            return Err(AppError::validation(
                "Reset token exceeds the allowed length.",
            ));
        }
        let password_length = new_password.encode_utf16().count();
        if !(8..=256).contains(&password_length) {
            return Err(AppError::validation(
                "Password must be between 8 and 256 characters.",
            ));
        }

        let response = self
            .client
            .post(format!("{base_url}/api/auth/password-reset"))
            .json(&json!({ "token": token, "newPassword": new_password }))
            .timeout(std::time::Duration::from_secs(10))
            .send()
            .await
            .map_err(|_| AppError::network())?;
        if response.status() == StatusCode::UNAUTHORIZED {
            return Err(
                AppError::new("invalid_reset_token", "Reset token is invalid or expired.")
                    .status(401),
            );
        }
        if !response.status().is_success() {
            return Err(self
                .backend_error(response, "Unable to reset the password.", &base_url)
                .await);
        }

        response::read(response, response::AUTH_LIMIT).await?;
        let _change = self.session_change.lock().await;
        self.ensure_generation(generation)?;
        self.clear_session_locked().await;
        Ok(())
    }

    pub async fn import_legacy_session(&self) -> Result<LegacyImportResult, AppError> {
        #[cfg(not(target_os = "macos"))]
        {
            Err(AppError::new(
                "legacy_import_unsupported",
                "Flutter session import is available only on macOS.",
            ))
        }
        #[cfg(target_os = "macos")]
        {
            if cfg!(debug_assertions) || !self.secure_store.native_enabled() {
                return Err(AppError::new(
                    "legacy_import_unavailable",
                    "Use a signed OpenParrotAI build to import the previous Flutter session.",
                ));
            }
            let Some(raw) = self.secure_store.read_legacy(LEGACY_SESSION_KEY)? else {
                return Ok(LegacyImportResult {
                    imported: false,
                    summary: self.summary(false).await,
                });
            };
            let mut envelope: SessionEnvelope = serde_json::from_str(&raw).map_err(|_| {
                AppError::new(
                    "legacy_session_invalid",
                    "The previous Flutter session is invalid. Please sign in again.",
                )
            })?;
            if !validate_envelope(&envelope) {
                return Err(AppError::new(
                    "legacy_session_invalid",
                    "The previous Flutter session is invalid. Please sign in again.",
                ));
            }
            envelope.version = 3;
            let order_key = envelope
                .user_id
                .as_ref()
                .map(|user_id| format!("agent_order_{user_id}"));
            let imported_order = order_key
                .as_deref()
                .and_then(|key| self.secure_store.read_legacy(key).ok().flatten())
                .and_then(|raw| serde_json::from_str::<Vec<String>>(&raw).ok());
            let _refresh = self.refresh_lock.lock().await;
            let generation = {
                let _change = self.session_change.lock().await;
                self.clear_session_locked().await;
                *self.login_hint.write().await = LoginHint {
                    base_url: Some(envelope.base_url.clone()),
                    email: Some(envelope.email.clone()),
                };
                *self.session.write().await = Some(envelope);
                self.session_generation.load(Ordering::SeqCst)
            };
            self.refresh_locked(generation).await?;
            let _change = self.session_change.lock().await;
            self.ensure_generation(generation)?;
            self.persist_login_preferences().await;
            if let (Some(key), Some(order)) = (order_key.as_ref(), imported_order) {
                let user_id = self.user_id().await?;
                self.vault
                    .write()
                    .await
                    .agent_order_by_user
                    .insert(user_id, order);
                self.persist_vault().await?;
                let _ = self.secure_store.delete_legacy(key);
            }
            self.secure_store.delete_legacy(LEGACY_SESSION_KEY)?;
            Ok(LegacyImportResult {
                imported: true,
                summary: self.summary(false).await,
            })
        }
    }

    pub async fn logout(&self) -> Result<SessionSummary, AppError> {
        let (session, generation, mut summary) = {
            let _change = self.session_change.lock().await;
            let session = self.session.read().await.clone();
            self.clear_session_locked().await;
            (
                session,
                self.session_generation.load(Ordering::SeqCst),
                self.summary(false).await,
            )
        };
        if let Some(envelope) = session {
            let response = self
                .client
                .post(format!("{}/api/auth/logout", envelope.base_url))
                .json(&json!({ "refreshToken": envelope.refresh_token }))
                .timeout(std::time::Duration::from_secs(10))
                .send()
                .await;
            if !matches!(response, Ok(ref value) if value.status().is_success()) {
                let message = "Signed out locally, but server revocation could not be confirmed.";
                summary.warning = Some(match summary.warning {
                    Some(warning) => format!("{warning} {message}"),
                    None => message.into(),
                });
                let _change = self.session_change.lock().await;
                if self.ensure_generation(generation).is_ok() {
                    *self.warning.write().await = summary.warning.clone();
                }
            }
        }
        Ok(summary)
    }

    pub async fn delete_account(&self) -> Result<SessionSummary, AppError> {
        let (generation, original) = self.session_snapshot().await?;
        // Never replay a destructive request after renewal or an ambiguous response.
        let response = self
            .send_authenticated(
                generation,
                &original,
                Method::DELETE,
                "/api/auth/account",
                None,
            )
            .await?;
        if response.status() != StatusCode::ACCEPTED {
            return Err(self
                .backend_error(
                    response,
                    "Account deletion was not accepted.",
                    &original.base_url,
                )
                .await);
        }
        let _change = self.session_change.lock().await;
        // Other requests may already have noticed revocation. Do not clear a newer account.
        if self.session_generation.load(Ordering::SeqCst) != generation
            && self.session.read().await.is_some()
        {
            return Err(AppError::new(
                "stale_session",
                "This request belongs to a previous session.",
            ));
        }
        *self.login_hint.write().await = LoginHint {
            base_url: Some(original.base_url),
            email: None,
        };
        {
            let mut vault = self.vault.write().await;
            vault.login_hint.email = None;
            if let Some(user_id) = original.user_id.as_ref() {
                vault.agent_order_by_user.remove(user_id);
            }
        }
        self.clear_session_locked().await;
        if let Err(error) = std::fs::remove_file(&self.login_preferences_path)
            && error.kind() != std::io::ErrorKind::NotFound
        {
            *self.warning.write().await = Some(
                "Account deletion was accepted. Saved login preferences could not be removed."
                    .into(),
            );
        }
        #[cfg(target_os = "macos")]
        {
            if self.secure_store.delete_legacy(LEGACY_SESSION_KEY).is_err() {
                *self.warning.write().await = Some(
                    "Account deletion was accepted. Legacy credentials could not be removed."
                        .into(),
                );
            }
            if let Some(user_id) = original.user_id.as_ref() {
                let _ = self
                    .secure_store
                    .delete_legacy(&format!("agent_order_{user_id}"));
            }
        }
        Ok(self.summary(false).await)
    }

    pub async fn request(
        &self,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<Value, AppError> {
        let (generation, original) = self.session_snapshot().await?;
        let response = self
            .authenticated_response(generation, &original, method, path, body)
            .await?;
        let result = self
            .parse_backend_response(response, &original.base_url)
            .await;
        self.ensure_generation(generation)?;
        result
    }

    pub async fn request_bytes(&self, path: &str) -> Result<(String, Vec<u8>), AppError> {
        self.request_bytes_bounded(path, response::MEDIA_LIMIT)
            .await
    }

    pub async fn request_bytes_bounded(
        &self,
        path: &str,
        limit: usize,
    ) -> Result<(String, Vec<u8>), AppError> {
        let (generation, original) = self.session_snapshot().await?;
        let response = self
            .authenticated_response(generation, &original, Method::GET, path, None)
            .await?;
        if !response.status().is_success() {
            let error = self
                .backend_error(response, "Unable to load media.", &original.base_url)
                .await;
            self.ensure_generation(generation)?;
            return Err(error);
        }
        let media_type = response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .and_then(|value| value.to_str().ok())
            .unwrap_or("application/octet-stream")
            .to_string();
        let result = response::read(response, limit).await;
        self.ensure_generation(generation)?;
        Ok((media_type, result?))
    }

    async fn session_snapshot(&self) -> Result<(u64, SessionEnvelope), AppError> {
        let _change = self.session_change.lock().await;
        Ok((
            self.session_generation.load(Ordering::SeqCst),
            self.session
                .read()
                .await
                .clone()
                .ok_or_else(AppError::unauthenticated)?,
        ))
    }

    fn ensure_generation(&self, generation: u64) -> Result<(), AppError> {
        if self.session_generation.load(Ordering::SeqCst) != generation {
            Err(AppError::new(
                "stale_session",
                "This request belongs to a previous session.",
            ))
        } else {
            Ok(())
        }
    }

    async fn authenticated_response(
        &self,
        generation: u64,
        original: &SessionEnvelope,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<reqwest::Response, AppError> {
        self.ensure_generation(generation)?;
        let result = self
            .send_authenticated(generation, original, method.clone(), path, body)
            .await;
        self.ensure_generation(generation)?;
        let response = result?;
        if response.status() != StatusCode::UNAUTHORIZED {
            return Ok(response);
        }
        let _refresh = self.refresh_lock.lock().await;
        self.ensure_generation(generation)?;
        let (_, current) = self.session_snapshot().await?;
        if current.access_token == original.access_token {
            self.refresh_locked(generation).await?;
        }
        self.ensure_generation(generation)?;
        if method != Method::GET && method != Method::HEAD {
            return Err(AppError::new(
                "session_refreshed",
                "Your session was renewed. Check the current server state before trying this action again.",
            ));
        }
        let (_, refreshed) = self.session_snapshot().await?;
        let result = self
            .send_authenticated(generation, &refreshed, method, path, body)
            .await;
        self.ensure_generation(generation)?;
        let response = result?;
        if response.status() == StatusCode::UNAUTHORIZED {
            let _change = self.session_change.lock().await;
            self.ensure_generation(generation)?;
            self.clear_session_locked().await;
            return Err(
                AppError::new("session_expired", "Session expired. Please sign in again.")
                    .status(401),
            );
        }
        Ok(response)
    }

    pub async fn upload_avatar(&self, file_name: &str, bytes: Vec<u8>) -> Result<Value, AppError> {
        let (generation, original) = self.session_snapshot().await?;
        self.ensure_compatible(&original.base_url).await?;
        self.ensure_generation(generation)?;
        let url = format!("{}/api/users/me/avatar", original.base_url);
        let media_type = mime_guess::from_path(file_name)
            .first_or_octet_stream()
            .to_string();
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(file_name.to_string())
            .mime_str(&media_type)
            .map_err(|_| AppError::validation("Unsupported avatar media type."))?;
        let response = self
            .client
            .put(url)
            .bearer_auth(&original.access_token)
            .multipart(reqwest::multipart::Form::new().part("avatar", part))
            .send()
            .await
            .map_err(|_| AppError::network())?;
        self.ensure_generation(generation)?;
        let result = self
            .parse_backend_response(response, &original.base_url)
            .await;
        self.ensure_generation(generation)?;
        result
    }

    pub async fn upload_admin_user_avatar(
        &self,
        user_id: &str,
        file_name: &str,
        bytes: Vec<u8>,
        crop_x: u32,
        crop_y: u32,
        crop_size: u32,
    ) -> Result<Value, AppError> {
        self.require_admin().await?;
        let (generation, original) = self.session_snapshot().await?;
        self.ensure_compatible(&original.base_url).await?;
        self.ensure_generation(generation)?;
        let media_type = mime_guess::from_path(file_name)
            .first_or_octet_stream()
            .to_string();
        if !matches!(
            media_type.as_str(),
            "image/gif" | "image/png" | "image/jpeg"
        ) {
            return Err(AppError::validation(
                "Choose a GIF, PNG, or JPEG avatar image.",
            ));
        }
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(file_name.to_string())
            .mime_str(&media_type)
            .map_err(|_| AppError::validation("Unsupported avatar media type."))?;
        let url = format!(
            "{}/api/admin/users/{}/avatar",
            original.base_url,
            urlencoding::encode(user_id)
        );
        let response = self
            .client
            .put(url)
            .bearer_auth(&original.access_token)
            .multipart(
                reqwest::multipart::Form::new()
                    .part("avatar", part)
                    .text("cropX", crop_x.to_string())
                    .text("cropY", crop_y.to_string())
                    .text("cropSize", crop_size.to_string()),
            )
            .send()
            .await
            .map_err(|_| AppError::network())?;
        self.ensure_generation(generation)?;
        let result = self
            .parse_backend_response(response, &original.base_url)
            .await;
        self.ensure_generation(generation)?;
        result
    }

    pub async fn upload_admin_agent_avatar(
        &self,
        agent_id: &str,
        file_name: &str,
        bytes: Vec<u8>,
        crop_x: u32,
        crop_y: u32,
        crop_size: u32,
    ) -> Result<Value, AppError> {
        self.require_admin().await?;
        let (generation, original) = self.session_snapshot().await?;
        self.ensure_compatible(&original.base_url).await?;
        self.ensure_generation(generation)?;
        let media_type = mime_guess::from_path(file_name)
            .first_or_octet_stream()
            .to_string();
        if !matches!(
            media_type.as_str(),
            "image/gif" | "image/png" | "image/jpeg"
        ) {
            return Err(AppError::validation(
                "Choose a GIF, PNG, or JPEG avatar image.",
            ));
        }
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(file_name.to_string())
            .mime_str(&media_type)
            .map_err(|_| AppError::validation("Unsupported avatar media type."))?;
        let url = format!(
            "{}/api/agents/{}/avatar",
            original.base_url,
            urlencoding::encode(agent_id)
        );
        let response = self
            .client
            .put(url)
            .bearer_auth(&original.access_token)
            .multipart(
                reqwest::multipart::Form::new()
                    .part("avatar", part)
                    .text("cropX", crop_x.to_string())
                    .text("cropY", crop_y.to_string())
                    .text("cropSize", crop_size.to_string()),
            )
            .send()
            .await
            .map_err(|_| AppError::network())?;
        self.ensure_generation(generation)?;
        let result = self
            .parse_backend_response(response, &original.base_url)
            .await;
        self.ensure_generation(generation)?;
        result
    }

    pub async fn upload_tool_package(
        &self,
        file_name: &str,
        bytes: Vec<u8>,
    ) -> Result<Value, AppError> {
        self.require_admin().await?;
        if !file_name.to_ascii_lowercase().ends_with(".zip")
            || bytes.is_empty()
            || bytes.len() > 64 * 1024 * 1024
        {
            return Err(AppError::validation(
                "Choose one ZIP package of at most 64 MiB.",
            ));
        }
        let (generation, session) = self.session_snapshot().await?;
        self.ensure_compatible(&session.base_url).await?;
        self.ensure_generation(generation)?;
        let url = format!(
            "{}/api/admin/settings/tool-packages/uploads",
            session.base_url
        );
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name(file_name.to_string())
            .mime_str("application/zip")
            .map_err(|_| AppError::validation("Invalid ZIP media type."))?;
        let response = self
            .client
            .post(url)
            .bearer_auth(&session.access_token)
            .multipart(reqwest::multipart::Form::new().part("package", part))
            .send()
            .await
            .map_err(|_| AppError::network())?;
        self.ensure_generation(generation)?;
        let result = self
            .parse_backend_response(response, &session.base_url)
            .await;
        self.ensure_generation(generation)?;
        result
    }

    pub async fn user_id(&self) -> Result<String, AppError> {
        let session = self.session.read().await;
        let session = session.as_ref().ok_or_else(AppError::unauthenticated)?;
        Ok(session
            .user_id
            .clone()
            .unwrap_or_else(|| session.email.clone()))
    }

    pub async fn effective_user_id(&self, requested: Option<&str>) -> Result<String, AppError> {
        let current = self.user_id().await?;
        let requested = requested.map(str::trim).filter(|value| !value.is_empty());
        match requested {
            None => Ok(current),
            Some(value) if value == current => Ok(current),
            Some(value) => {
                self.require_admin().await?;
                Ok(value.to_string())
            }
        }
    }

    pub async fn require_admin(&self) -> Result<(), AppError> {
        let role = self
            .session
            .read()
            .await
            .as_ref()
            .and_then(|session| session.role.as_deref())
            .unwrap_or_default()
            .to_string();
        if role.eq_ignore_ascii_case("admin") {
            Ok(())
        } else {
            Err(AppError::new(
                "admin_required",
                "Administrator access is required for this operation.",
            )
            .status(403))
        }
    }

    pub async fn save_agent_order(&self, order: &[String]) -> Result<(), AppError> {
        let _change = self.session_change.lock().await;
        let user_id = self.user_id().await?;
        self.vault
            .write()
            .await
            .agent_order_by_user
            .insert(user_id, order.to_vec());
        if let Err(error) = self.persist_vault().await {
            self.use_memory_only(error.message.clone()).await;
            return Err(error);
        }
        Ok(())
    }

    pub async fn get_agent_order(&self) -> Result<Vec<String>, AppError> {
        let user_id = self.user_id().await?;
        Ok(self
            .vault
            .read()
            .await
            .agent_order_by_user
            .get(&user_id)
            .cloned()
            .unwrap_or_default())
    }

    async fn send_authenticated(
        &self,
        generation: u64,
        session: &SessionEnvelope,
        method: Method,
        path: &str,
        body: Option<&Value>,
    ) -> Result<reqwest::Response, AppError> {
        self.ensure_compatible(&session.base_url).await?;
        self.ensure_generation(generation)?;
        if !path.starts_with("/api/") {
            return Err(AppError::validation(
                "The requested OpenParrot API path is invalid.",
            ));
        }
        let mut request = self
            .client
            .request(method, format!("{}{}", session.base_url, path))
            .bearer_auth(&session.access_token)
            .header(reqwest::header::ACCEPT, "application/json");
        if let Some(body) = body {
            request = request.json(body);
        }
        request.send().await.map_err(|_| AppError::network())
    }

    #[cfg(test)]
    async fn refresh(&self) -> Result<(), AppError> {
        let generation = self.session_generation.load(Ordering::SeqCst);
        let _guard = self.refresh_lock.lock().await;
        self.refresh_locked(generation).await
    }

    async fn refresh_locked(&self, generation: u64) -> Result<(), AppError> {
        let (current_generation, current) = self.session_snapshot().await?;
        self.ensure_generation(generation)?;
        if current_generation != generation {
            return Err(AppError::new(
                "stale_session",
                "This request belongs to a previous session.",
            ));
        }
        let response = self
            .client
            .post(format!("{}/api/auth/refresh", current.base_url))
            .json(&json!({
                "refreshToken": current.refresh_token,
                "deviceName": self.authentication_device_name
            }))
            .timeout(std::time::Duration::from_secs(10))
            .send()
            .await
            .map_err(|_| {
                AppError::new(
                    "session_refresh_unreachable",
                    "The session could not be refreshed because the server is unreachable.",
                )
            })?;
        self.ensure_generation(generation)?;
        if response.status().is_success() {
            let value = response::json(response, response::AUTH_LIMIT).await?;
            let updated = parse_auth_response(value, &current.base_url, &current.email)?;
            let _change = self.session_change.lock().await;
            self.ensure_generation(generation)?;
            *self.session.write().await = Some(updated);
            self.persist_authenticated_session().await;
            return Ok(());
        }
        if matches!(
            response.status(),
            StatusCode::BAD_REQUEST | StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
        ) {
            let _change = self.session_change.lock().await;
            self.ensure_generation(generation)?;
            self.clear_session_locked().await;
            return Err(
                AppError::new("session_expired", "Session expired. Please sign in again.")
                    .status(401),
            );
        }
        Err(self
            .backend_error(
                response,
                "The saved session could not be refreshed.",
                &current.base_url,
            )
            .await)
    }

    async fn persist_session(&self) -> Result<(), AppError> {
        let session = self
            .session
            .read()
            .await
            .clone()
            .ok_or_else(AppError::unauthenticated)?;
        {
            let mut vault = self.vault.write().await;
            vault.session = Some(session);
            vault.login_hint = self.login_hint.read().await.clone();
        }
        self.persist_vault().await
    }

    // Caller holds session_change, including through credential persistence.
    async fn clear_session_locked(&self) {
        self.session_generation.fetch_add(1, Ordering::SeqCst);
        *self.session.write().await = None;
        let marker_written = session_marker::create(&self.session_marker_path).is_ok();
        self.vault.write().await.session = None;
        let warning = match self.persist_vault().await {
            Ok(()) => session_marker::remove(&self.session_marker_path).err().map(|_| {
                "Signed out. Automatic session restoration remains blocked until storage is available.".to_string()
            }),
            Err(_) if marker_written => Some("Signed out. Saved credentials could not be cleared, but automatic restoration is blocked. Unlock the operating-system credential vault and sign in again.".into()),
            Err(_) => Some("Signed out in this app only. Saved credentials could not be cleared and restart protection could not be saved. The old session may return after restarting. Unlock the operating-system credential vault and retry signing out.".into()),
        };
        *self.warning.write().await = warning;
    }

    async fn persist_authenticated_session(&self) {
        match self.persist_session().await {
            Ok(()) => {
                if session_marker::remove(&self.session_marker_path).is_err() {
                    self.use_memory_only("The session is available only until this app closes because restart protection could not be cleared.".into()).await;
                } else if self.secure_store.native_enabled() {
                    *self.storage.write().await = StorageStatus::native();
                }
            }
            Err(error) => {
                // Also block a previously persisted token after failed rotation.
                if session_marker::create(&self.session_marker_path).is_err() {
                    self.use_memory_only("The session could not be saved and restart protection is unavailable. Previously saved credentials may remain.".into()).await;
                } else {
                    self.use_memory_only(error.message).await;
                }
            }
        }
    }

    async fn persist_login_hint(&self) {
        let hint = self.login_hint.read().await.clone();
        self.vault.write().await.login_hint = hint;
        if let Some(error) = self.persist_vault().await.err() {
            self.use_memory_only(error.message).await;
        }
    }

    async fn persist_login_preferences(&self) {
        let hint = self.login_hint.read().await.clone();
        let (Some(base_url), Some(email)) = (hint.base_url, hint.email) else {
            return;
        };
        let preferences = LoginPreferencesV1 {
            version: 1,
            base_url,
            email,
        };
        if let Err(error) = write_login_preferences(&self.login_preferences_path, &preferences) {
            *self.warning.write().await = Some(error.message);
        }
    }

    async fn persist_vault(&self) -> Result<(), AppError> {
        let raw = serde_json::to_string(&*self.vault.read().await)?;
        self.secure_store.write(VAULT_KEY, &raw)
    }

    async fn use_memory_only(&self, message: String) {
        *self.storage.write().await = StorageStatus::memory_only(
            "Secure storage is unavailable. This session will not persist after the app closes.",
        );
        *self.warning.write().await = Some(message);
    }
}

fn read_login_preferences(path: &Path) -> Option<LoginHint> {
    let raw = std::fs::read_to_string(path).ok()?;
    let value: LoginPreferencesV1 = serde_json::from_str(&raw).ok()?;
    if value.version != 1 || value.email.trim().is_empty() {
        return None;
    }
    let base_url = validate_base_url(&value.base_url).ok()?;
    Some(LoginHint {
        base_url: Some(base_url),
        email: Some(value.email.trim().to_string()),
    })
}

fn write_login_preferences(path: &Path, value: &LoginPreferencesV1) -> Result<(), AppError> {
    let parent = path.parent().ok_or_else(|| {
        AppError::new(
            "login_preferences_unavailable",
            "Login preferences could not be saved.",
        )
    })?;
    std::fs::create_dir_all(parent).map_err(|_| {
        AppError::new(
            "login_preferences_unavailable",
            "Login preferences could not be saved.",
        )
    })?;
    let temporary = path.with_extension("tmp");
    let raw = serde_json::to_vec(value).map_err(|_| {
        AppError::new(
            "login_preferences_invalid",
            "Login preferences could not be saved.",
        )
    })?;
    #[cfg(unix)]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = std::fs::OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .mode(0o600)
            .open(&temporary)
            .map_err(|_| {
                AppError::new(
                    "login_preferences_unavailable",
                    "Login preferences could not be saved.",
                )
            })?;
        file.write_all(&raw)
            .and_then(|_| file.sync_all())
            .map_err(|_| {
                AppError::new(
                    "login_preferences_unavailable",
                    "Login preferences could not be saved.",
                )
            })?;
    }
    #[cfg(not(unix))]
    std::fs::write(&temporary, raw).map_err(|_| {
        AppError::new(
            "login_preferences_unavailable",
            "Login preferences could not be saved.",
        )
    })?;
    #[cfg(windows)]
    if path.exists() {
        std::fs::remove_file(path).map_err(|_| {
            AppError::new(
                "login_preferences_unavailable",
                "Login preferences could not be saved.",
            )
        })?;
    }
    std::fs::rename(&temporary, path).map_err(|_| {
        AppError::new(
            "login_preferences_unavailable",
            "Login preferences could not be saved.",
        )
    })
}

pub fn validate_base_url(input: &str) -> Result<String, AppError> {
    let value = input.trim().trim_end_matches('/');
    let url = Url::parse(value)?;
    if !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err(AppError::validation(
            "The service URL must be an origin without credentials, a path, query, or fragment.",
        ));
    }
    url.host_str()
        .ok_or_else(|| AppError::validation("The service URL must contain a host."))?;
    let local = is_loopback_host(&url);
    if url.scheme() != "https" && !(url.scheme() == "http" && local) {
        return Err(AppError::validation(
            "Use HTTPS. Cleartext HTTP is allowed only for loopback development addresses.",
        ));
    }
    Ok(value.to_string())
}

pub fn is_loopback_host(url: &Url) -> bool {
    url.host_str().is_some_and(|host| {
        host.eq_ignore_ascii_case("localhost")
            || host.to_ascii_lowercase().ends_with(".localhost")
            || host == "127.0.0.1"
            || host == "::1"
            || host == "[::1]"
    })
}

fn parse_auth_response(
    value: Value,
    base_url: &str,
    fallback_email: &str,
) -> Result<SessionEnvelope, AppError> {
    let get = |name: &str| value.get(name).and_then(Value::as_str).map(str::to_string);
    let access_token = get("accessToken").filter(|value| !value.is_empty());
    let refresh_token = get("refreshToken").filter(|value| !value.is_empty());
    let access_expires =
        get("accessTokenExpiresAt").filter(|value| parse_session_timestamp(value).is_some());
    let refresh_expires =
        get("refreshTokenExpiresAt").filter(|value| parse_session_timestamp(value).is_some());
    let absolute_expires =
        get("absoluteSessionExpiresAt").filter(|value| parse_session_timestamp(value).is_some());
    let session_id = get("sessionId").filter(|value| !value.is_empty());
    let session_policy = get("sessionPolicy").filter(|value| !value.is_empty());
    let user = value.get("user").and_then(Value::as_object);
    let email = user
        .and_then(|user| user.get("email"))
        .and_then(Value::as_str)
        .unwrap_or(fallback_email)
        .to_string();
    let display_name = user
        .and_then(|user| user.get("displayName").or_else(|| user.get("name")))
        .and_then(Value::as_str)
        .filter(|value| !value.trim().is_empty())
        .map(str::to_string)
        .or_else(|| {
            access_token
                .as_deref()
                .and_then(|token| jwt_claim(token, &["name"]))
        });
    let user_id = user
        .and_then(|user| user.get("userId").or_else(|| user.get("id")))
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| {
            access_token
                .as_deref()
                .and_then(|token| jwt_claim(token, &["sub", "userId", "id", "email"]))
        });
    let role = user
        .and_then(|user| user.get("role"))
        .and_then(Value::as_str)
        .map(str::to_string)
        .or_else(|| {
            access_token.as_deref().and_then(|token| {
                jwt_claim(
                    token,
                    &[
                        "role",
                        "http://schemas.microsoft.com/ws/2008/06/identity/claims/role",
                    ],
                )
            })
        });

    let envelope = SessionEnvelope {
        version: 3,
        base_url: validate_base_url(base_url)?,
        email,
        display_name,
        access_token: access_token.ok_or_else(invalid_session)?,
        refresh_token: refresh_token.ok_or_else(invalid_session)?,
        access_token_expires_at: access_expires.ok_or_else(invalid_session)?,
        refresh_token_expires_at: refresh_expires.ok_or_else(invalid_session)?,
        session_id: session_id.ok_or_else(invalid_session)?,
        session_policy: session_policy.ok_or_else(invalid_session)?,
        absolute_session_expires_at: absolute_expires.ok_or_else(invalid_session)?,
        user_id,
        role,
    };
    Ok(envelope)
}

fn invalid_session() -> AppError {
    AppError::new(
        "invalid_session",
        "The service returned an incomplete session.",
    )
}

fn validate_envelope(envelope: &SessionEnvelope) -> bool {
    validate_base_url(&envelope.base_url).is_ok()
        && !envelope.email.is_empty()
        && !envelope.access_token.is_empty()
        && !envelope.refresh_token.is_empty()
        && !envelope.session_id.is_empty()
        && !envelope.session_policy.is_empty()
        && parse_session_timestamp(&envelope.access_token_expires_at).is_some()
        && parse_session_timestamp(&envelope.refresh_token_expires_at).is_some()
        && parse_session_timestamp(&envelope.absolute_session_expires_at).is_some()
}

fn parse_session_timestamp(value: &str) -> Option<OffsetDateTime> {
    // Keep the separators previously accepted by Chrono.
    if !matches!(value.as_bytes().get(10), Some(b'T' | b't' | b' ')) {
        return None;
    }
    OffsetDateTime::parse(value, &Rfc3339).ok()
}

fn jwt_claim(token: &str, names: &[&str]) -> Option<String> {
    let payload = token.split('.').nth(1)?;
    let bytes = URL_SAFE_NO_PAD.decode(payload).ok()?;
    let value: Value = serde_json::from_slice(&bytes).ok()?;
    names
        .iter()
        .find_map(|name| value.get(*name).and_then(Value::as_str).map(str::to_string))
}

async fn response_value(response: reqwest::Response) -> Result<Value, AppError> {
    if !response.status().is_success() {
        return Err(response_error(response, "The OpenParrot request failed.").await);
    }
    response::json(response, response::JSON_LIMIT).await
}

async fn response_error(response: reqwest::Response, fallback: &str) -> AppError {
    let status = response.status();
    let retry_after_seconds = response
        .headers()
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse().ok());
    let bytes = match response::read(response, response::ERROR_LIMIT).await {
        Ok(bytes) => bytes,
        Err(error) => return error.status(status.as_u16()),
    };
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let message = ["detail", "message", "error", "title"]
        .into_iter()
        .find_map(|key| {
            body.get(key)
                .and_then(Value::as_str)
                .filter(|value| !value.trim().is_empty())
        })
        .unwrap_or(fallback);
    let field_errors = body.get("errors").and_then(Value::as_object).map(|errors| {
        errors
            .iter()
            .map(|(key, value)| {
                let values = value
                    .as_array()
                    .map(|items| {
                        items
                            .iter()
                            .filter_map(Value::as_str)
                            .map(sanitize_message)
                            .collect()
                    })
                    .unwrap_or_else(|| {
                        vec![sanitize_message(value.as_str().unwrap_or("Invalid value."))]
                    });
                (key.clone(), values)
            })
            .collect::<BTreeMap<_, _>>()
    });
    let response_code = body.get("code").and_then(Value::as_str).filter(|value| {
        !value.is_empty()
            && value.len() <= 64
            && value.chars().all(|character| {
                character.is_ascii_lowercase() || character.is_ascii_digit() || character == '_'
            })
    });
    AppError {
        code: response_code
            .unwrap_or(if status == StatusCode::TOO_MANY_REQUESTS {
                "rate_limited"
            } else {
                "api_error"
            })
            .into(),
        message: sanitize_message(message),
        status: Some(status.as_u16()),
        retry_after_seconds,
        field_errors,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        AppState, AppStateOptions, SessionEnvelope, parse_auth_response, parse_session_timestamp,
        read_login_preferences, validate_base_url, write_login_preferences,
    };
    use crate::{
        AppError, ClientCompatibilityStatus, LoginPreferencesV1, SecureVault, compatibility,
    };
    use httpmock::{Method::GET, Method::POST, Method::PUT, MockServer};
    use reqwest::Method;
    use serde_json::json;
    use std::{
        collections::HashMap,
        path::PathBuf,
        sync::{Arc, Mutex},
    };

    #[test]
    fn session_timestamps_compare_instants_and_validate_rfc3339() {
        let expiry = parse_session_timestamp("2026-11-22T12:00:00.1234567Z").expect("UTC expiry");
        for equivalent in [
            "2026-11-22t13:00:00.1234567+01:00",
            "2026-11-22 12:00:00.1234567z",
        ] {
            assert_eq!(parse_session_timestamp(equivalent), Some(expiry));
        }
        assert!(
            parse_session_timestamp("2026-11-22T13:00:00.1234566+01:00").expect("earlier expiry")
                < expiry
        );
        assert!(parse_session_timestamp("2016-12-31T23:59:60Z").is_some());
        for invalid in [
            "2026-11-22_12:00:00Z",
            "2026-11-22T12:00:00",
            "2026-02-30T12:00:00Z",
        ] {
            assert!(parse_session_timestamp(invalid).is_none(), "{invalid}");
        }
    }

    #[test]
    fn auth_response_retains_the_users_display_name() {
        let session = parse_auth_response(
            json!({
                "accessToken": "header.payload.signature",
                "refreshToken": "refresh-token",
                "accessTokenExpiresAt": "2099-01-01T00:00:00Z",
                "refreshTokenExpiresAt": "2099-02-01T00:00:00Z",
                "absoluteSessionExpiresAt": "2099-03-01T00:00:00Z",
                "sessionId": "session-1",
                "sessionPolicy": "EndUserApp",
                "user": {
                    "userId": "user-1",
                    "email": "user@example.test",
                    "displayName": "Test User",
                    "role": "User"
                }
            }),
            "https://openparrot.test",
            "fallback@example.test",
        )
        .expect("valid authentication response");

        assert_eq!(session.display_name.as_deref(), Some("Test User"));
    }

    #[derive(Default)]
    struct MemoryVault {
        values: Mutex<HashMap<String, String>>,
    }

    impl SecureVault for MemoryVault {
        fn native_enabled(&self) -> bool {
            false
        }

        fn read(&self, key: &str) -> Result<Option<String>, AppError> {
            Ok(self
                .values
                .lock()
                .expect("memory vault lock")
                .get(key)
                .cloned())
        }

        fn write(&self, key: &str, value: &str) -> Result<(), AppError> {
            self.values
                .lock()
                .expect("memory vault lock")
                .insert(key.to_owned(), value.to_owned());
            Ok(())
        }

        fn delete(&self, key: &str) -> Result<(), AppError> {
            self.values.lock().expect("memory vault lock").remove(key);
            Ok(())
        }

        #[cfg(target_os = "macos")]
        fn read_legacy(&self, key: &str) -> Result<Option<String>, AppError> {
            self.read(key)
        }

        #[cfg(target_os = "macos")]
        fn delete_legacy(&self, key: &str) -> Result<(), AppError> {
            self.delete(key)
        }
    }

    fn memory_state(login_preferences_path: PathBuf) -> AppState {
        AppState::new(
            AppStateOptions {
                login_preferences_path,
                authentication_device_name: "OpenParrotAI Test Client".into(),
                secure_storage_unavailable_message: "Test sessions use memory-only storage.".into(),
                http_user_agent: "OpenParrotAI-Test/1.0".into(),
            },
            Arc::new(MemoryVault::default()),
        )
        .expect("state")
    }

    #[test]
    fn url_policy_requires_https_except_loopback() {
        assert!(validate_base_url("https://openparrot.example").is_ok());
        assert!(validate_base_url("http://localhost:8080").is_ok());
        assert!(validate_base_url("http://127.0.0.1:8080").is_ok());
        assert!(validate_base_url("http://[::1]:8080").is_ok());
        assert!(validate_base_url("http://openparrot.example").is_err());
        assert!(validate_base_url("https://user:pass@example.com").is_err());
        assert!(validate_base_url("https://example.com/tenant").is_err());
        assert!(validate_base_url("http://localhost.evil.example").is_err());
    }

    #[test]
    fn login_preferences_round_trip_only_non_secret_fields() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let path = directory.path().join("login-preferences.json");
        write_login_preferences(
            &path,
            &LoginPreferencesV1 {
                version: 1,
                base_url: "https://openparrot.example".into(),
                email: " user@example.com ".into(),
            },
        )
        .expect("preferences saved");
        let raw = std::fs::read_to_string(&path).expect("preferences readable");
        assert!(raw.contains("baseUrl"));
        assert!(raw.contains("email"));
        assert!(!raw.contains("password"));
        assert!(!raw.contains("token"));
        let hint = read_login_preferences(&path).expect("preferences parsed");
        assert_eq!(hint.base_url.as_deref(), Some("https://openparrot.example"));
        assert_eq!(hint.email.as_deref(), Some("user@example.com"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(path)
                    .expect("metadata")
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
    }

    #[test]
    fn invalid_login_preferences_are_ignored() {
        let directory = tempfile::tempdir().expect("temporary directory");
        let path = directory.path().join("login-preferences.json");
        std::fs::write(
            &path,
            r#"{"version":1,"baseUrl":"http://remote.example","email":"user@example.com"}"#,
        )
        .expect("write invalid preferences");
        assert!(read_login_preferences(&path).is_none());
        std::fs::write(&path, "not-json").expect("write corrupt preferences");
        assert!(read_login_preferences(&path).is_none());
    }

    #[tokio::test]
    async fn unreachable_refresh_preserves_the_saved_session() {
        let directory = tempfile::tempdir().unwrap();
        let state = memory_state(directory.path().join("preferences.json"));
        *state.session.write().await = Some(SessionEnvelope {
            version: 3,
            base_url: "http://127.0.0.1:1".into(),
            email: "test@example.com".into(),
            display_name: Some("Test User".into()),
            access_token: "old-token".into(),
            refresh_token: "old-refresh".into(),
            access_token_expires_at: "2099-01-01T00:00:00Z".into(),
            refresh_token_expires_at: "2099-02-01T00:00:00Z".into(),
            absolute_session_expires_at: "2099-03-01T00:00:00Z".into(),
            session_id: "session-1".into(),
            session_policy: "default".into(),
            user_id: Some("user-1".into()),
            role: Some("User".into()),
        });
        state.persist_session().await.unwrap();
        assert_eq!(
            state.refresh().await.unwrap_err().code,
            "session_refresh_unreachable"
        );
        assert_eq!(
            state.session.read().await.as_ref().unwrap().session_id,
            "session-1"
        );
        assert_eq!(
            state
                .vault
                .read()
                .await
                .session
                .as_ref()
                .unwrap()
                .session_id,
            "session-1"
        );
    }

    #[tokio::test]
    async fn concurrent_unauthorized_requests_share_one_refresh() {
        let server = MockServer::start_async().await;
        let old = server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/api/test")
                    .header("authorization", "Bearer old-token")
                    .header("x-openparrot-app-version", env!("CARGO_PKG_VERSION"))
                    .header("x-openparrot-api-contracts", "2");
                then.status(401);
            })
            .await;
        let refreshed = server
            .mock_async(|when, then| {
                when.method(GET)
                    .path("/api/test")
                    .header("authorization", "Bearer new-token");
                then.status(200).json_body(json!({"ok": true}));
            })
            .await;
        let refresh = server
            .mock_async(|when, then| {
                when.method(POST).path("/api/auth/refresh");
                then.status(200).json_body(json!({
                    "accessToken": "new-token", "refreshToken": "new-refresh",
                    "accessTokenExpiresAt": "2099-01-01T00:00:00Z",
                    "refreshTokenExpiresAt": "2099-02-01T00:00:00Z",
                    "absoluteSessionExpiresAt": "2099-03-01T00:00:00Z",
                    "sessionId": "session-2", "sessionPolicy": "default",
                    "user": {"id": "user-1", "email": "test@example.com", "role": "User"}
                }));
            })
            .await;
        let state =
            memory_state(std::env::temp_dir().join("openparrot-test-login-preferences.json"));
        *state.session.write().await = Some(SessionEnvelope {
            version: 3,
            base_url: server.base_url(),
            email: "test@example.com".into(),
            display_name: Some("Test User".into()),
            access_token: "old-token".into(),
            refresh_token: "old-refresh".into(),
            access_token_expires_at: "2099-01-01T00:00:00Z".into(),
            refresh_token_expires_at: "2099-02-01T00:00:00Z".into(),
            absolute_session_expires_at: "2099-03-01T00:00:00Z".into(),
            session_id: "session-1".into(),
            session_policy: "default".into(),
            user_id: Some("user-1".into()),
            role: Some("User".into()),
        });

        let (first, second) = tokio::join!(
            state.request(Method::GET, "/api/test", None),
            state.request(Method::GET, "/api/test", None)
        );
        assert_eq!(first.expect("first request")["ok"], true);
        assert_eq!(second.expect("second request")["ok"], true);
        old.assert_calls_async(2).await;
        refreshed.assert_calls_async(2).await;
        refresh.assert_calls_async(1).await;
    }

    #[tokio::test]
    async fn a_late_compatibility_response_cannot_replace_the_new_server() {
        let slow_server = MockServer::start_async().await;
        slow_server
            .mock_async(|when, then| {
                when.method(GET).path("/api/client-compatibility");
                then.status(200)
                    .delay(std::time::Duration::from_millis(100))
                    .json_body(json!({
                        "schemaVersion": 1,
                        "backendVersion": "3.0.0",
                        "apiContract": 99,
                        "minimumAppVersion": env!("CARGO_PKG_VERSION"),
                    }));
            })
            .await;
        let current_server = MockServer::start_async().await;
        current_server
            .mock_async(|when, then| {
                when.method(GET).path("/api/client-compatibility");
                then.status(200).json_body(json!({
                    "schemaVersion": 1,
                    "backendVersion": "0.9.0",
                    "apiContract": 2,
                    "minimumAppVersion": env!("CARGO_PKG_VERSION"),
                }));
            })
            .await;
        let directory = tempfile::tempdir().expect("temporary directory");
        let state = Arc::new(memory_state(
            directory.path().join("login-preferences.json"),
        ));
        let slow_state = Arc::clone(&state);
        let slow_url = slow_server.base_url();
        let slow = tokio::spawn(async move { slow_state.check_compatibility(&slow_url).await });
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;

        let current = state.check_compatibility(&current_server.base_url()).await;
        let stale = slow.await.expect("slow check completed");

        assert_eq!(current.state, "compatible");
        assert_eq!(stale.base_url, current.base_url);
        assert_eq!(
            state.compatibility_status().await.base_url,
            current.base_url
        );
    }

    #[tokio::test]
    async fn a_network_error_does_not_clear_persisted_incompatibility() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("ephemeral port");
        let base_url = format!("http://{}", listener.local_addr().expect("local address"));
        drop(listener);
        let directory = tempfile::tempdir().expect("temporary directory");
        let state = memory_state(directory.path().join("login-preferences.json"));
        compatibility::persist_incompatible(
            &state.compatibility_path,
            &ClientCompatibilityStatus {
                state: "incompatible".into(),
                app_version: env!("CARGO_PKG_VERSION").into(),
                base_url: Some(base_url.clone()),
                backend_version: Some("3.0.0".into()),
                api_contract: Some(99),
                minimum_app_version: Some("3.0.0".into()),
                message: Some("Update required".into()),
            },
        )
        .expect("persist incompatible status");

        let result = state.check_compatibility(&base_url).await;

        assert_eq!(result.state, "incompatible");
        assert_eq!(result.base_url.as_deref(), Some(base_url.as_str()));
    }

    #[tokio::test]
    async fn password_reset_redemption_posts_manual_token_and_clears_session() {
        let server = MockServer::start_async().await;
        let reset = server
            .mock_async(|when, then| {
                when.method(POST)
                    .path("/api/auth/password-reset")
                    .json_body(json!({
                        "token": "reset-token-1",
                        "newPassword": "new-password-123"
                    }));
                then.status(204);
            })
            .await;
        let directory = tempfile::tempdir().expect("temporary directory");
        let state = memory_state(directory.path().join("login-preferences.json"));
        *state.session.write().await = Some(SessionEnvelope {
            version: 3,
            base_url: server.base_url(),
            email: "test@example.com".into(),
            display_name: Some("Test User".into()),
            access_token: "old-token".into(),
            refresh_token: "old-refresh".into(),
            access_token_expires_at: "2099-01-01T00:00:00Z".into(),
            refresh_token_expires_at: "2099-02-01T00:00:00Z".into(),
            absolute_session_expires_at: "2099-03-01T00:00:00Z".into(),
            session_id: "session-1".into(),
            session_policy: "default".into(),
            user_id: Some("user-1".into()),
            role: Some("User".into()),
        });

        state
            .redeem_password_reset(&server.base_url(), " reset-token-1 ", "new-password-123")
            .await
            .expect("password reset redeemed");

        reset.assert_calls_async(1).await;
        assert!(state.session.read().await.is_none());
    }

    #[tokio::test]
    async fn admin_agent_avatar_upload_uses_agent_multipart_route() {
        let server = MockServer::start_async().await;
        let upload = server
            .mock_async(|when, then| {
                when.method(PUT)
                    .path("/api/agents/conrad/avatar")
                    .header("authorization", "Bearer admin-token")
                    .header_exists("content-type");
                then.status(200).json_body(json!({
                    "agentId": "conrad",
                    "displayName": "Conrad",
                    "avatarUpdatedAt": "2026-08-09T12:00:00Z"
                }));
            })
            .await;
        let state = memory_state(
            std::env::temp_dir().join("openparrot-agent-avatar-test-login-preferences.json"),
        );
        *state.session.write().await = Some(SessionEnvelope {
            version: 3,
            base_url: server.base_url(),
            email: "admin@example.com".into(),
            display_name: Some("Admin User".into()),
            access_token: "admin-token".into(),
            refresh_token: "admin-refresh".into(),
            access_token_expires_at: "2099-01-01T00:00:00Z".into(),
            refresh_token_expires_at: "2099-02-01T00:00:00Z".into(),
            absolute_session_expires_at: "2099-03-01T00:00:00Z".into(),
            session_id: "session-admin".into(),
            session_policy: "default".into(),
            user_id: Some("admin-1".into()),
            role: Some("Admin".into()),
        });

        let response = state
            .upload_admin_agent_avatar("conrad", "avatar.png", vec![1, 2, 3], 0, 0, 32)
            .await
            .expect("avatar uploaded");
        assert_eq!(response["agentId"], "conrad");
        upload.assert_calls_async(1).await;
    }

    #[tokio::test]
    async fn tool_package_upload_uses_bounded_multipart_route() {
        let server = MockServer::start_async().await;
        let upload = server
            .mock_async(|when, then| {
                when.method(POST)
                    .path("/api/admin/settings/tool-packages/uploads")
                    .header("authorization", "Bearer admin-token")
                    .header_matches("content-type", "multipart/form-data.*")
                    .body_includes("name=\"package\"")
                    .body_includes("filename=\"brave.zip\"")
                    .body_includes("PK-test-payload");
                then.status(200)
                    .json_body(json!({ "uploadId": "verified" }));
            })
            .await;
        let directory = tempfile::tempdir().expect("temporary directory");
        let state = memory_state(directory.path().join("login-preferences.json"));
        *state.session.write().await = Some(SessionEnvelope {
            version: 3,
            base_url: server.base_url(),
            email: "admin@example.com".into(),
            display_name: None,
            access_token: "admin-token".into(),
            refresh_token: "admin-refresh".into(),
            access_token_expires_at: "2099-01-01T00:00:00Z".into(),
            refresh_token_expires_at: "2099-02-01T00:00:00Z".into(),
            absolute_session_expires_at: "2099-03-01T00:00:00Z".into(),
            session_id: "session-admin".into(),
            session_policy: "default".into(),
            user_id: Some("admin-1".into()),
            role: Some("Admin".into()),
        });
        let response = state
            .upload_tool_package("brave.zip", b"PK-test-payload".to_vec())
            .await
            .expect("multipart package accepted");
        assert_eq!(response["uploadId"], "verified");
        upload.assert_calls_async(1).await;
        assert!(
            state
                .upload_tool_package("too-large.zip", vec![0; 64 * 1024 * 1024 + 1])
                .await
                .is_err()
        );
        upload.assert_calls_async(1).await;
    }
}

#[cfg(test)]
#[path = "session_tests.rs"]
mod session_tests;
