pub trait DeviceContextService {
    fn surface(&self) -> &'static str;
    fn os(&self) -> &'static str;
    fn authentication_device_name(&self) -> &'static str;
}

pub trait SecureStorageService {
    fn secure_storage_available(&self) -> bool;
    fn secure_storage_unavailable_message(&self) -> &'static str;
}

pub trait NativeNotificationService {
    fn native_notifications_available(&self) -> bool;
}

pub trait DocumentService {
    fn document_picker_available(&self) -> bool;
    fn share_sheet_available(&self) -> bool;
}

pub trait FeatureAccessService {
    fn clipboard_image_available(&self) -> bool;
    fn window_state_available(&self) -> bool;
    fn admin_available(&self) -> bool;
    fn workflow_editing_available(&self) -> bool;
    fn skill_editing_available(&self) -> bool;
}
