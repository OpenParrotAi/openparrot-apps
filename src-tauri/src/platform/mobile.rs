use super::services::{
    DeviceContextService, DocumentService, FeatureAccessService, NativeNotificationService,
    SecureStorageService,
};

pub struct PlatformAdapter;

#[cfg(target_os = "ios")]
pub fn configure_webview(_app: &tauri::App<tauri::Wry>) -> tauri::Result<()> {
    // Keep the WKWebView's native gesture recognizers untouched. Page scaling is
    // controlled by the viewport declaration; mutating UIScrollView gestures or
    // zoom scales here can prevent WebKit from forwarding taps to page content.
    Ok(())
}

#[cfg(target_os = "android")]
pub fn configure_webview(_app: &tauri::App<tauri::Wry>) -> tauri::Result<()> {
    Ok(())
}

impl DeviceContextService for PlatformAdapter {
    fn surface(&self) -> &'static str {
        "mobile"
    }

    fn os(&self) -> &'static str {
        if cfg!(target_os = "ios") {
            "ios"
        } else if cfg!(target_os = "android") {
            "android"
        } else {
            "unknown"
        }
    }

    fn authentication_device_name(&self) -> &'static str {
        if cfg!(target_os = "ios") {
            "OpenParrotAI iOS App"
        } else if cfg!(target_os = "android") {
            "OpenParrotAI Android App"
        } else {
            "OpenParrotAI Mobile App"
        }
    }
}

impl SecureStorageService for PlatformAdapter {
    fn secure_storage_available(&self) -> bool {
        true
    }

    fn secure_storage_unavailable_message(&self) -> &'static str {
        "The mobile operating-system credential vault is unavailable. The session will remain in memory only until the app process exits."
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
        false
    }

    fn window_state_available(&self) -> bool {
        false
    }

    fn admin_available(&self) -> bool {
        false
    }

    fn workflow_editing_available(&self) -> bool {
        false
    }

    fn skill_editing_available(&self) -> bool {
        false
    }
}

/// Initializes the process-wide Android context used by the native credential vault.
///
/// Tauri's generated activity loads the Rust library before invoking this method from
/// `MainActivity.onCreate`, so the exported JNI symbol is available at that point.
#[cfg(target_os = "android")]
#[allow(non_snake_case)]
#[unsafe(no_mangle)]
pub extern "system" fn Java_ai_openparrot_mobile_MainActivity_initNdkContext(
    env: jni::JNIEnv,
    _class: jni::objects::JObject,
    context: jni::objects::JObject,
) {
    use jni::objects::GlobalRef;
    use std::{ffi::c_void, sync::OnceLock};

    static CONTEXT: OnceLock<Option<GlobalRef>> = OnceLock::new();
    CONTEXT.get_or_init(|| {
        let context = env.new_global_ref(&context).ok()?;
        let java_vm = env.get_java_vm().ok()?;
        unsafe {
            ndk_context::initialize_android_context(
                java_vm.get_java_vm_pointer() as *mut c_void,
                context.as_obj().as_raw() as *mut c_void,
            );
        }
        Some(context)
    });
}
