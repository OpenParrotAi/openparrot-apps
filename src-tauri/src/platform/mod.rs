mod services;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop;
#[cfg(any(target_os = "android", target_os = "ios"))]
mod mobile;

use crate::dto::{AppCapabilities, AppEnvironment};
use services::{
    DeviceContextService, DocumentService, FeatureAccessService, NativeNotificationService,
    SecureStorageService,
};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use desktop::PlatformAdapter;
#[cfg(target_os = "macos")]
pub use desktop::macos_menu;
#[cfg(any(target_os = "android", target_os = "ios"))]
use mobile::PlatformAdapter;

#[tauri::command]
pub fn app_environment() -> AppEnvironment {
    let platform = PlatformAdapter;
    AppEnvironment {
        surface: platform.surface().to_owned(),
        os: platform.os().to_owned(),
        architecture: std::env::consts::ARCH.to_owned(),
        version: env!("CARGO_PKG_VERSION").to_owned(),
        capabilities: AppCapabilities {
            secure_storage: platform.secure_storage_available(),
            native_notifications: platform.native_notifications_available(),
            document_picker: platform.document_picker_available(),
            share_sheet: platform.share_sheet_available(),
            clipboard_image: platform.clipboard_image_available(),
            window_state: platform.window_state_available(),
            admin: platform.admin_available(),
            workflow_editing: platform.workflow_editing_available(),
            skill_editing: platform.skill_editing_available(),
        },
    }
}

pub fn authentication_device_name() -> &'static str {
    PlatformAdapter.authentication_device_name()
}

pub fn secure_storage_unavailable_message() -> &'static str {
    PlatformAdapter.secure_storage_unavailable_message()
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn configure_mobile_webview(app: &tauri::App<tauri::Wry>) -> tauri::Result<()> {
    mobile::configure_webview(app)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn configure_mobile_webview(_app: &tauri::App<tauri::Wry>) -> tauri::Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn environment_contract_has_only_the_supported_surface_values() {
        let environment = app_environment();
        assert!(matches!(environment.surface.as_str(), "desktop" | "mobile"));
        assert!(matches!(
            environment.os.as_str(),
            "windows" | "macos" | "linux" | "ios" | "android" | "unknown"
        ));
    }

    #[test]
    fn desktop_environment_exposes_desktop_only_features() {
        let environment = app_environment();
        if environment.surface == "desktop" {
            assert!(environment.capabilities.window_state);
            assert!(environment.capabilities.admin);
            assert!(environment.capabilities.workflow_editing);
            assert!(environment.capabilities.skill_editing);
        }
    }

    #[test]
    fn environment_serializes_the_stable_frontend_contract() {
        let value = serde_json::to_value(app_environment()).unwrap();
        assert_eq!(value.as_object().unwrap().len(), 5);
        assert!(value.get("surface").is_some());
        assert!(value.get("os").is_some());
        assert!(value.get("architecture").is_some());
        assert!(value.get("version").is_some());
        assert_eq!(value["capabilities"].as_object().unwrap().len(), 9);
        for key in [
            "secureStorage",
            "nativeNotifications",
            "documentPicker",
            "shareSheet",
            "clipboardImage",
            "windowState",
            "admin",
            "workflowEditing",
            "skillEditing",
        ] {
            assert!(value["capabilities"].get(key).is_some(), "missing {key}");
        }
    }
}
