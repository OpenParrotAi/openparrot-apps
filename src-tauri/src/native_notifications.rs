use crate::error::AppError;
use serde::Deserialize;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use notify_rust::{Notification, NotificationResponse};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use serde::Serialize;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::{Emitter, Manager};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tokio::sync::oneshot;

#[cfg(any(target_os = "android", target_os = "ios"))]
use tauri_plugin_notification::NotificationExt;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub const NATIVE_NOTIFICATION_CLICK_EVENT: &str = "native-notification-click";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeNotificationRequest {
    pub notification_id: String,
    pub title: String,
    pub body: String,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeNotificationClick {
    notification_id: String,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
struct NotificationResponseHandler {
    app: tauri::AppHandle,
    payload: NativeNotificationClick,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
impl notify_rust::ResponseHandler for NotificationResponseHandler {
    fn call(self, response: &NotificationResponse) {
        if is_activation_response(response) {
            activate_notification(&self.app, self.payload);
        }
    }
}

fn notification_error() -> AppError {
    AppError::new(
        "native_notification_error",
        "The native notification could not be shown.",
    )
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn is_activation_response(response: &NotificationResponse) -> bool {
    matches!(
        response,
        NotificationResponse::Default
            | NotificationResponse::Action(_)
            | NotificationResponse::Reply(_)
    )
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn activate_notification(app: &tauri::AppHandle, payload: NativeNotificationClick) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit(NATIVE_NOTIFICATION_CLICK_EVENT, payload);
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
pub async fn show_native_notification(
    app: tauri::AppHandle,
    request: NativeNotificationRequest,
) -> Result<(), AppError> {
    #[cfg(target_os = "windows")]
    let identifier = app.config().identifier.clone();
    #[cfg(all(unix, not(target_os = "macos")))]
    let product_name = app
        .config()
        .product_name
        .clone()
        .unwrap_or_else(|| "OpenParrotAI".to_owned());
    let payload = NativeNotificationClick {
        notification_id: request.notification_id,
    };
    let (ready_tx, ready_rx) = oneshot::channel();

    tauri::async_runtime::spawn_blocking(move || {
        let mut notification = Notification::new();
        notification
            .summary(&request.title)
            .body(&request.body)
            .action("default", "Open");

        #[cfg(all(unix, not(target_os = "macos")))]
        notification.appname(&product_name);

        #[cfg(target_os = "windows")]
        notification.app_id(&identifier);

        let handle = match notification.show() {
            Ok(handle) => {
                let _ = ready_tx.send(Ok(()));
                handle
            }
            Err(_) => {
                let _ = ready_tx.send(Err(notification_error()));
                return;
            }
        };

        let _ = handle.wait_for_response(NotificationResponseHandler { app, payload });
    });

    ready_rx.await.unwrap_or_else(|_| Err(notification_error()))
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
pub async fn show_native_notification(
    app: tauri::AppHandle,
    request: NativeNotificationRequest,
) -> Result<(), AppError> {
    app.notification()
        .builder()
        .title(request.title)
        .body(request.body)
        .extra("notificationId", request.notification_id)
        .auto_cancel()
        .show()
        .map_err(|_| notification_error())
}

#[cfg(all(test, not(any(target_os = "android", target_os = "ios"))))]
mod tests {
    use super::*;

    #[test]
    fn recognizes_only_notification_activation_responses() {
        assert!(is_activation_response(&NotificationResponse::Default));
        assert!(is_activation_response(&NotificationResponse::Action(
            "open".to_owned()
        )));
        assert!(is_activation_response(&NotificationResponse::Reply(
            "answer".to_owned()
        )));
        assert!(!is_activation_response(&NotificationResponse::Closed(
            notify_rust::CloseReason::Dismissed
        )));
    }

    #[test]
    fn serializes_click_payload_for_the_frontend() {
        let payload = NativeNotificationClick {
            notification_id: "notice-1".to_owned(),
        };

        assert_eq!(
            serde_json::to_value(payload).unwrap(),
            serde_json::json!({ "notificationId": "notice-1" })
        );
    }
}
