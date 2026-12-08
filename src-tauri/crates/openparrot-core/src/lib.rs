mod client;
mod compatibility;
mod connection;
mod error;
mod models;
mod response;
mod session_marker;
mod updates;
mod vault;
mod version;

pub use client::{AppState, AppStateOptions, is_loopback_host, validate_base_url};
pub use connection::BackendConnectionStatus;
pub use error::{AppError, sanitize_message};
pub use models::{
    ClientCompatibilityStatus, LegacyImportResult, LoginHint, LoginPreferencesV1, ReleaseDownload,
    SecureVaultEnvelopeV4, SessionEnvelope, SessionSummary, StorageStatus, UpdateStatus,
};
pub use updates::is_allowed_download_url;
pub use vault::SecureVault;
pub use version::{compare_semver, is_valid_semver};
