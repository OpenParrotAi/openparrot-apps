use crate::AppError;

pub(crate) const VAULT_KEY: &str = "secure_vault_v4";
#[cfg(target_os = "macos")]
pub(crate) const LEGACY_SESSION_KEY: &str = "auth_session_v2";

pub trait SecureVault: Send + Sync + 'static {
    fn native_enabled(&self) -> bool;
    fn read(&self, key: &str) -> Result<Option<String>, AppError>;
    fn write(&self, key: &str, value: &str) -> Result<(), AppError>;
    fn delete(&self, key: &str) -> Result<(), AppError>;

    #[cfg(target_os = "macos")]
    fn read_legacy(&self, key: &str) -> Result<Option<String>, AppError>;

    #[cfg(target_os = "macos")]
    fn delete_legacy(&self, key: &str) -> Result<(), AppError>;
}
