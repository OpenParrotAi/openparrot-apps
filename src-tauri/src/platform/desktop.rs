use super::services::{
    DeviceContextService, DocumentService, FeatureAccessService, NativeNotificationService,
    SecureStorageService,
};

pub struct PlatformAdapter;

#[cfg(target_os = "macos")]
pub fn macos_menu(app: &tauri::AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, MenuBuilder, SubmenuBuilder, WINDOW_SUBMENU_ID};

    let package = app.package_info();
    let application = SubmenuBuilder::new(app, &package.name)
        .about(Some(AboutMetadata {
            name: Some(package.name.clone()),
            version: Some(package.version.to_string()),
            copyright: app.config().bundle.copyright.clone(),
            ..Default::default()
        }))
        .separator()
        .undo()
        .redo()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .separator()
        .quit()
        .build()?;
    let window = SubmenuBuilder::with_id(app, WINDOW_SUBMENU_ID, "Window")
        .minimize()
        .maximize()
        .fullscreen()
        .separator()
        .close_window()
        .build()?;
    MenuBuilder::new(app)
        .items(&[&application, &window])
        .build()
}

impl DeviceContextService for PlatformAdapter {
    fn surface(&self) -> &'static str {
        "desktop"
    }

    fn os(&self) -> &'static str {
        if cfg!(target_os = "windows") {
            "windows"
        } else if cfg!(target_os = "macos") {
            "macos"
        } else if cfg!(target_os = "linux") {
            "linux"
        } else {
            "unknown"
        }
    }

    fn authentication_device_name(&self) -> &'static str {
        if cfg!(target_os = "windows") {
            "OpenParrotAI Windows App"
        } else if cfg!(target_os = "macos") {
            "OpenParrotAI macOS App"
        } else if cfg!(target_os = "linux") {
            "OpenParrotAI Linux App"
        } else {
            "OpenParrotAI Desktop App"
        }
    }
}

impl SecureStorageService for PlatformAdapter {
    fn secure_storage_available(&self) -> bool {
        true
    }

    fn secure_storage_unavailable_message(&self) -> &'static str {
        "Unsigned macOS development builds use memory-only storage. Set OPENPARROT_DEV_NATIVE_VAULT=1 only when testing a consistently signed build."
    }
}

impl NativeNotificationService for PlatformAdapter {
    fn native_notifications_available(&self) -> bool {
        true
    }
}

impl DocumentService for PlatformAdapter {
    fn document_picker_available(&self) -> bool {
        true
    }

    fn share_sheet_available(&self) -> bool {
        false
    }
}

impl FeatureAccessService for PlatformAdapter {
    fn clipboard_image_available(&self) -> bool {
        true
    }

    fn window_state_available(&self) -> bool {
        true
    }

    fn admin_available(&self) -> bool {
        true
    }

    fn workflow_editing_available(&self) -> bool {
        true
    }

    fn skill_editing_available(&self) -> bool {
        true
    }
}
