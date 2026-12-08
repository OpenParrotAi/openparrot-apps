use super::*;
use httpmock::{HttpMockResponse, Method::GET, Method::POST, Mock, MockServer};
use std::{
    collections::HashMap,
    sync::{Mutex as StdMutex, atomic::AtomicBool},
    time::Duration,
};

#[derive(Default)]
struct TestVault {
    values: StdMutex<HashMap<String, String>>,
    locked: AtomicBool,
}
impl SecureVault for TestVault {
    fn native_enabled(&self) -> bool {
        true
    }
    fn read(&self, key: &str) -> Result<Option<String>, AppError> {
        if self.locked.load(Ordering::SeqCst) {
            return Err(AppError::storage("Vault locked"));
        }
        Ok(self.values.lock().unwrap().get(key).cloned())
    }
    fn write(&self, key: &str, value: &str) -> Result<(), AppError> {
        if self.locked.load(Ordering::SeqCst) {
            return Err(AppError::storage("Vault locked"));
        }
        self.values.lock().unwrap().insert(key.into(), value.into());
        Ok(())
    }
    fn delete(&self, key: &str) -> Result<(), AppError> {
        if self.locked.load(Ordering::SeqCst) {
            return Err(AppError::storage("Vault locked"));
        }
        self.values.lock().unwrap().remove(key);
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
fn state(path: &Path, vault: Arc<TestVault>) -> Arc<AppState> {
    Arc::new(
        AppState::new(
            AppStateOptions {
                login_preferences_path: path.join("preferences.json"),
                authentication_device_name: "Test".into(),
                secure_storage_unavailable_message: "Unavailable".into(),
                http_user_agent: "Test".into(),
            },
            vault,
        )
        .unwrap(),
    )
}
fn auth(user: &str) -> Value {
    json!({
        "accessToken": format!("access-{user}"), "refreshToken": format!("refresh-{user}"),
        "accessTokenExpiresAt": "2099-01-01T00:00:00Z", "refreshTokenExpiresAt": "2099-02-01T00:00:00Z",
        "absoluteSessionExpiresAt": "2099-03-01T00:00:00Z", "sessionId": user, "sessionPolicy": "default",
        "user": { "id": user, "email": format!("{user}@example.test"), "role": "User" }
    })
}
async fn seed(state: &AppState, server: &MockServer, user: &str) {
    let _change = state.session_change.lock().await;
    state.session_generation.fetch_add(1, Ordering::SeqCst);
    *state.session.write().await =
        Some(parse_auth_response(auth(user), &server.base_url(), "test@example.test").unwrap());
    state.persist_session().await.unwrap();
}
async fn started(mock: &Mock<'_>) {
    tokio::time::timeout(Duration::from_secs(3), async {
        while mock.calls_async().await == 0 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .expect("request reached server");
}

#[tokio::test]
async fn delayed_login_cannot_restore_a_logged_out_session() {
    check_login_after_logout(Duration::ZERO).await;
}

#[tokio::test]
async fn delayed_compatibility_and_login_cannot_restore_a_logged_out_session() {
    check_login_after_logout(Duration::from_secs(4)).await;
}

async fn check_login_after_logout(compatibility_delay: Duration) {
    let server = MockServer::start_async().await;
    let compatibility = server
        .mock_async(|when, then| {
            when.method(GET).path("/api/client-compatibility");
            then.status(404).delay(compatibility_delay);
        })
        .await;
    let (arrived_tx, arrived_rx) = tokio::sync::oneshot::channel();
    let arrived_tx = StdMutex::new(Some(arrived_tx));
    let (release_tx, release_rx) = std::sync::mpsc::channel();
    let release_rx = StdMutex::new(release_rx);
    let login = server
        .mock_async(|when, then| {
            when.method(POST).path("/api/auth/login");
            then.respond_with(move |_| {
                arrived_tx.lock().unwrap().take().unwrap().send(()).unwrap();
                // The server handles this callback outside the test runtime. Keep the
                // response pending until logout completes, without a timing race.
                release_rx
                    .lock()
                    .unwrap()
                    .recv_timeout(Duration::from_secs(20))
                    .expect("test released the login response after logout");
                HttpMockResponse::builder()
                    .status(200)
                    .body(auth("old").to_string())
                    .build()
            });
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestVault::default());
    let state = state(dir.path(), vault.clone());
    let pending = tokio::spawn({
        let state = state.clone();
        let url = server.base_url();
        async move { state.login(&url, "old@example.test", "password").await }
    });
    // Arrival includes the compatibility request; it is not the race being tested.
    tokio::time::timeout(Duration::from_secs(20), arrived_rx)
        .await
        .expect("login request reached server after compatibility probe")
        .expect("login request signalled arrival");
    assert!(!pending.is_finished());
    assert!(!state.logout().await.unwrap().authenticated);
    release_tx.send(()).unwrap();
    assert_eq!(pending.await.unwrap().unwrap_err().code, "stale_session");
    assert!(!state.summary(false).await.authenticated);
    let saved: SecureVaultEnvelopeV4 =
        serde_json::from_str(&vault.read(VAULT_KEY).unwrap().unwrap()).unwrap();
    assert!(saved.session.is_none());
    compatibility.assert_calls_async(1).await;
    login.assert_calls_async(1).await;
}

#[tokio::test]
async fn delayed_refresh_cannot_restore_logout_or_replace_new_login() {
    for replace in [false, true] {
        let server = MockServer::start_async().await;
        let refresh = server
            .mock_async(|when, then| {
                when.method(POST).path("/api/auth/refresh");
                then.status(200)
                    .delay(Duration::from_millis(150))
                    .json_body(auth("old-rotated"));
            })
            .await;
        let dir = tempfile::tempdir().unwrap();
        let state = state(dir.path(), Arc::new(TestVault::default()));
        seed(&state, &server, "old").await;
        let pending = tokio::spawn({
            let state = state.clone();
            async move { state.refresh().await }
        });
        started(&refresh).await;
        state.logout().await.unwrap();
        if replace {
            seed(&state, &server, "new").await;
        }
        assert_eq!(pending.await.unwrap().unwrap_err().code, "stale_session");
        assert_eq!(
            state.summary(false).await.session_id.as_deref(),
            replace.then_some("new")
        );
    }
}

#[tokio::test]
async fn old_unauthorized_response_never_replays_under_a_new_account() {
    let server = MockServer::start_async().await;
    let old = server
        .mock_async(|when, then| {
            when.method(GET)
                .path("/api/private")
                .header("authorization", "Bearer access-old");
            then.status(401).delay(Duration::from_millis(150));
        })
        .await;
    let new = server
        .mock_async(|when, then| {
            when.path("/api/private")
                .header("authorization", "Bearer access-new");
            then.status(200).json_body(json!({"private": true}));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let state = state(dir.path(), Arc::new(TestVault::default()));
    seed(&state, &server, "old").await;
    let pending = tokio::spawn({
        let state = state.clone();
        async move { state.request(Method::GET, "/api/private", None).await }
    });
    started(&old).await;
    seed(&state, &server, "new").await;
    assert_eq!(pending.await.unwrap().unwrap_err().code, "stale_session");
    new.assert_calls_async(0).await;
    assert_eq!(
        state.summary(false).await.session_id.as_deref(),
        Some("new")
    );
}

#[tokio::test]
async fn old_failed_refresh_cannot_delete_a_new_session() {
    let server = MockServer::start_async().await;
    let refresh = server
        .mock_async(|when, then| {
            when.method(POST).path("/api/auth/refresh");
            then.status(401).delay(Duration::from_millis(150));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let state = state(dir.path(), Arc::new(TestVault::default()));
    seed(&state, &server, "old").await;
    let pending = tokio::spawn({
        let state = state.clone();
        async move { state.refresh().await }
    });
    started(&refresh).await;
    seed(&state, &server, "new").await;
    assert_eq!(pending.await.unwrap().unwrap_err().code, "stale_session");
    assert_eq!(
        state.summary(false).await.session_id.as_deref(),
        Some("new")
    );
}

#[tokio::test]
async fn writes_are_not_replayed_after_token_refresh() {
    let server = MockServer::start_async().await;
    let write = server
        .mock_async(|when, then| {
            when.method(POST).path("/api/action");
            then.status(401);
        })
        .await;
    server
        .mock_async(|when, then| {
            when.method(POST).path("/api/auth/refresh");
            then.status(200).json_body(auth("renewed"));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let state = state(dir.path(), Arc::new(TestVault::default()));
    seed(&state, &server, "old").await;
    assert_eq!(
        state
            .request(Method::POST, "/api/action", Some(&json!({})))
            .await
            .unwrap_err()
            .code,
        "session_refreshed"
    );
    write.assert_calls_async(1).await;
}

#[tokio::test]
async fn logout_clears_locally_before_delayed_revocation_and_preserves_a_new_login() {
    let server = MockServer::start_async().await;
    let revoke = server
        .mock_async(|when, then| {
            when.method(POST).path("/api/auth/logout");
            then.status(503).delay(Duration::from_millis(150));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let state = state(dir.path(), Arc::new(TestVault::default()));
    seed(&state, &server, "old").await;
    let pending = tokio::spawn({
        let state = state.clone();
        async move { state.logout().await }
    });
    started(&revoke).await;
    assert!(!state.summary(false).await.authenticated);
    assert!(state.session_snapshot().await.is_err());
    seed(&state, &server, "new").await;
    let result = pending.await.unwrap().unwrap();
    assert!(!result.authenticated);
    assert!(result.warning.unwrap().contains("server revocation"));
    assert_eq!(
        state.summary(false).await.session_id.as_deref(),
        Some("new")
    );
    assert!(state.summary(false).await.warning.is_none());
}

#[tokio::test]
async fn locked_vault_logout_blocks_restart_until_cleanup_succeeds() {
    let server = MockServer::start_async().await;
    let dir = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestVault::default());
    let first = state(dir.path(), vault.clone());
    seed(&first, &server, "old").await;
    vault.locked.store(true, Ordering::SeqCst);
    let result = first.logout().await.unwrap();
    assert!(result.warning.unwrap().contains("restoration is blocked"));
    assert!(session_marker::present(&first.session_marker_path));
    let restarted = state(dir.path(), vault.clone());
    assert!(!restarted.initialize().await.authenticated);
    assert!(session_marker::present(&first.session_marker_path));
    vault.locked.store(false, Ordering::SeqCst);
    let unlocked = state(dir.path(), vault.clone());
    assert!(!unlocked.initialize().await.authenticated);
    assert!(!session_marker::present(&first.session_marker_path));
    let saved: SecureVaultEnvelopeV4 =
        serde_json::from_str(&vault.read(VAULT_KEY).unwrap().unwrap()).unwrap();
    assert!(saved.session.is_none());
}

#[tokio::test]
async fn failed_marker_and_vault_writes_report_unconfirmed_restart_protection() {
    let server = MockServer::start_async().await;
    let dir = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestVault::default());
    let state = state(dir.path(), vault.clone());
    seed(&state, &server, "old").await;
    // A regular file at the marker path cannot be used as our durable directory.
    std::fs::write(&state.session_marker_path, "unexpected").unwrap();
    vault.locked.store(true, Ordering::SeqCst);
    let result = state.logout().await.unwrap();
    assert!(!result.authenticated);
    assert!(
        result
            .warning
            .unwrap()
            .contains("restart protection could not be saved")
    );
}

#[tokio::test]
async fn a_new_persisted_login_removes_restart_protection() {
    let server = MockServer::start_async().await;
    server
        .mock_async(|when, then| {
            when.method(POST).path("/api/auth/login");
            then.status(200).json_body(auth("new"));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestVault::default());
    let state = state(dir.path(), vault);
    session_marker::create(&state.session_marker_path).unwrap();
    assert!(
        state
            .login(&server.base_url(), "new@example.test", "password")
            .await
            .unwrap()
            .authenticated
    );
    assert!(!session_marker::present(&state.session_marker_path));
}

#[tokio::test]
async fn delayed_password_reset_cannot_clear_a_new_session() {
    let server = MockServer::start_async().await;
    let reset = server
        .mock_async(|when, then| {
            when.method(POST).path("/api/auth/password-reset");
            then.status(204).delay(Duration::from_millis(150));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let state = state(dir.path(), Arc::new(TestVault::default()));
    seed(&state, &server, "old").await;
    let pending = tokio::spawn({
        let state = state.clone();
        let url = server.base_url();
        async move { state.redeem_password_reset(&url, "token", "password").await }
    });
    started(&reset).await;
    seed(&state, &server, "new").await;
    assert_eq!(pending.await.unwrap().unwrap_err().code, "stale_session");
    assert_eq!(
        state.summary(false).await.session_id.as_deref(),
        Some("new")
    );
}

#[tokio::test]
async fn authentication_and_media_routes_enforce_their_response_budgets() {
    let server = MockServer::start_async().await;
    server
        .mock_async(|when, then| {
            when.method(POST).path("/api/auth/login");
            then.status(200).body(" ".repeat(response::AUTH_LIMIT + 1));
        })
        .await;
    server
        .mock_async(|when, then| {
            when.method(GET).path("/api/avatar");
            then.status(200).body("a".repeat(response::MEDIA_LIMIT + 1));
        })
        .await;
    server
        .mock_async(|when, then| {
            when.method(GET).path("/api/error");
            then.status(503).body("a".repeat(response::ERROR_LIMIT + 1));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let state = state(dir.path(), Arc::new(TestVault::default()));
    assert_eq!(
        state
            .login(&server.base_url(), "user@example.test", "password")
            .await
            .unwrap_err()
            .code,
        "response_too_large"
    );
    assert!(!state.summary(false).await.authenticated);
    seed(&state, &server, "user").await;
    assert_eq!(
        state.request_bytes("/api/avatar").await.unwrap_err().code,
        "response_too_large"
    );
    let error = state
        .request(Method::GET, "/api/error", None)
        .await
        .unwrap_err();
    assert_eq!(error.code, "response_too_large");
    assert_eq!(error.status, Some(503));
}

#[tokio::test]
async fn old_successful_reads_and_login_results_are_discarded_after_account_change() {
    let server = MockServer::start_async().await;
    let read = server
        .mock_async(|when, then| {
            when.method(GET).path("/api/private");
            then.status(200)
                .delay(Duration::from_millis(150))
                .json_body(json!({"private": "old account"}));
        })
        .await;
    let login = server
        .mock_async(|when, then| {
            when.method(POST).path("/api/auth/login");
            then.status(200)
                .delay(Duration::from_millis(150))
                .json_body(auth("old"));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let state = state(dir.path(), Arc::new(TestVault::default()));
    seed(&state, &server, "old").await;
    let pending_read = tokio::spawn({
        let state = state.clone();
        async move { state.request(Method::GET, "/api/private", None).await }
    });
    started(&read).await;
    seed(&state, &server, "new").await;
    assert_eq!(
        pending_read.await.unwrap().unwrap_err().code,
        "stale_session"
    );
    let pending_login = tokio::spawn({
        let state = state.clone();
        let url = server.base_url();
        async move { state.login(&url, "old@example.test", "password").await }
    });
    started(&login).await;
    seed(&state, &server, "new").await;
    assert_eq!(
        pending_login.await.unwrap().unwrap_err().code,
        "stale_session"
    );
    assert_eq!(
        state.summary(false).await.session_id.as_deref(),
        Some("new")
    );
}

#[tokio::test]
async fn account_deletion_clears_credentials_preferences_and_only_its_agent_order() {
    let server = MockServer::start_async().await;
    let delete = server
        .mock_async(|when, then| {
            when.method(httpmock::Method::DELETE)
                .path("/api/auth/account")
                .header("authorization", "Bearer access-old");
            then.status(202).json_body(json!({"jobId": "job"}));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestVault::default());
    let state = state(dir.path(), vault.clone());
    seed(&state, &server, "old").await;
    state
        .vault
        .write()
        .await
        .agent_order_by_user
        .insert("old".into(), vec!["private-agent".into()]);
    state
        .vault
        .write()
        .await
        .agent_order_by_user
        .insert("other".into(), vec!["keep".into()]);
    std::fs::write(&state.login_preferences_path, "private login hint").unwrap();
    let summary = state.delete_account().await.unwrap();
    assert!(!summary.authenticated);
    assert!(summary.login_hint.email.is_none());
    assert!(!state.login_preferences_path.exists());
    let saved: SecureVaultEnvelopeV4 =
        serde_json::from_str(&vault.read(VAULT_KEY).unwrap().unwrap()).unwrap();
    assert!(saved.session.is_none());
    assert!(saved.login_hint.email.is_none());
    assert!(!saved.agent_order_by_user.contains_key("old"));
    assert!(saved.agent_order_by_user.contains_key("other"));
    delete.assert_calls_async(1).await;
}

#[tokio::test]
async fn rejected_account_deletion_preserves_session_and_never_replays() {
    let server = MockServer::start_async().await;
    let delete = server
        .mock_async(|when, then| {
            when.method(httpmock::Method::DELETE)
                .path("/api/auth/account");
            then.status(409)
                .json_body(json!({"error": "last administrator"}));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let state = state(dir.path(), Arc::new(TestVault::default()));
    seed(&state, &server, "old").await;
    assert_eq!(state.delete_account().await.unwrap_err().status, Some(409));
    assert!(state.summary(false).await.authenticated);
    delete.assert_calls_async(1).await;
}

#[tokio::test]
async fn accepted_account_deletion_with_locked_vault_blocks_restart_restoration() {
    let server = MockServer::start_async().await;
    server
        .mock_async(|when, then| {
            when.method(httpmock::Method::DELETE)
                .path("/api/auth/account");
            then.status(202);
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let vault = Arc::new(TestVault::default());
    let state = state(dir.path(), vault.clone());
    seed(&state, &server, "old").await;
    vault.locked.store(true, Ordering::SeqCst);
    let summary = state.delete_account().await.unwrap();
    assert!(!summary.authenticated);
    assert!(summary.warning.is_some());
    assert!(session_marker::present(&state.session_marker_path));
}

#[tokio::test]
async fn delayed_account_deletion_never_clears_a_newer_login() {
    let server = MockServer::start_async().await;
    let delete = server
        .mock_async(|when, then| {
            when.method(httpmock::Method::DELETE)
                .path("/api/auth/account");
            then.status(202).delay(Duration::from_millis(150));
        })
        .await;
    let dir = tempfile::tempdir().unwrap();
    let state = state(dir.path(), Arc::new(TestVault::default()));
    seed(&state, &server, "old").await;
    let pending = tokio::spawn({
        let state = state.clone();
        async move { state.delete_account().await }
    });
    started(&delete).await;
    seed(&state, &server, "new").await;
    assert_eq!(pending.await.unwrap().unwrap_err().code, "stale_session");
    assert_eq!(
        state.summary(false).await.session_id.as_deref(),
        Some("new")
    );
}
