use crate::error::AppError;
use openparrot_core::SecureVault;
use std::{collections::HashMap, sync::Mutex};

const CURRENT_SERVICE: &str = "ai.openparrot.app.secure.v1";
#[cfg(target_os = "macos")]
const LEGACY_SERVICE: &str = "ai.openparrot.auth.v1";

pub struct SecureStore {
    memory: Mutex<HashMap<String, String>>,
    native_enabled: bool,
}

impl Default for SecureStore {
    fn default() -> Self {
        Self {
            memory: Mutex::new(HashMap::new()),
            native_enabled: native_store_enabled(),
        }
    }
}

fn native_store_enabled() -> bool {
    #[cfg(all(target_os = "macos", debug_assertions))]
    {
        std::env::var("OPENPARROT_DEV_NATIVE_VAULT")
            .is_ok_and(|value| value == "1" || value.eq_ignore_ascii_case("true"))
    }
    #[cfg(not(all(target_os = "macos", debug_assertions)))]
    true
}

impl SecureStore {
    pub fn native_enabled(&self) -> bool {
        self.native_enabled
    }

    #[cfg(any(target_os = "macos", target_os = "ios"))]
    fn current_entry(&self, key: &str) -> Result<keyring_core::Entry, AppError> {
        use keyring_core::api::CredentialStoreApi;
        let store = apple_native_keyring_store::protected::Store::new().map_err(|_| {
            AppError::storage("The operating-system credential vault is unavailable.")
        })?;
        let modifiers = HashMap::from([("access-policy", "when-unlocked-this-device-only")]);
        store
            .build(CURRENT_SERVICE, key, Some(&modifiers))
            .map_err(|_| AppError::storage("The operating-system credential vault is unavailable."))
    }

    #[cfg(target_os = "android")]
    fn current_entry(&self, key: &str) -> Result<keyring_core::Entry, AppError> {
        use keyring_core::api::CredentialStoreApi;
        android_native_keyring_store::Store::new()
            .map_err(|_| {
                AppError::storage("The Android encrypted credential vault is unavailable.")
            })?
            .build(CURRENT_SERVICE, key, None)
            .map_err(|_| {
                AppError::storage("The Android encrypted credential vault is unavailable.")
            })
    }

    #[cfg(target_os = "macos")]
    fn legacy_entry(&self, key: &str) -> Result<keyring_core::Entry, AppError> {
        use keyring_core::api::CredentialStoreApi;
        let store = apple_native_keyring_store::keychain::Store::new()
            .map_err(|_| AppError::storage("The legacy macOS Keychain is unavailable."))?;
        store
            .build(LEGACY_SERVICE, key, None)
            .map_err(|_| AppError::storage("The legacy macOS Keychain is unavailable."))
    }

    pub fn read(&self, key: &str) -> Result<Option<String>, AppError> {
        if !self.native_enabled {
            return Ok(self
                .memory
                .lock()
                .expect("secure memory lock")
                .get(key)
                .cloned());
        }
        let value = self.read_native(key)?;
        if let Some(value) = value {
            self.memory
                .lock()
                .expect("secure memory lock")
                .insert(key.into(), value.clone());
            Ok(Some(value))
        } else {
            Ok(self
                .memory
                .lock()
                .expect("secure memory lock")
                .get(key)
                .cloned())
        }
    }

    pub fn write(&self, key: &str, value: &str) -> Result<(), AppError> {
        self.memory
            .lock()
            .expect("secure memory lock")
            .insert(key.into(), value.into());
        if !self.native_enabled {
            return Ok(());
        }
        self.write_native(key, value)
    }

    pub fn delete(&self, key: &str) -> Result<(), AppError> {
        self.memory.lock().expect("secure memory lock").remove(key);
        if !self.native_enabled {
            return Ok(());
        }
        self.delete_native(key)
    }

    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
    fn read_native(&self, key: &str) -> Result<Option<String>, AppError> {
        match self.current_entry(key)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(_) => Err(AppError::storage(
                "The operating-system credential vault is locked or unavailable.",
            )),
        }
    }

    #[cfg(all(
        not(target_os = "macos"),
        not(target_os = "android"),
        not(target_os = "ios")
    ))]
    fn read_native(&self, key: &str) -> Result<Option<String>, AppError> {
        let entry = keyring::Entry::new(CURRENT_SERVICE, key).map_err(|_| {
            AppError::storage("The operating-system credential vault is unavailable.")
        })?;
        match entry.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(AppError::storage(
                "The operating-system credential vault is locked or unavailable.",
            )),
        }
    }

    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
    fn write_native(&self, key: &str, value: &str) -> Result<(), AppError> {
        self.current_entry(key)?.set_password(value).map_err(|_| {
            AppError::storage(
                "The session could not be saved in the operating-system credential vault.",
            )
        })
    }

    #[cfg(all(
        not(target_os = "macos"),
        not(target_os = "android"),
        not(target_os = "ios")
    ))]
    fn write_native(&self, key: &str, value: &str) -> Result<(), AppError> {
        keyring::Entry::new(CURRENT_SERVICE, key)
            .map_err(|_| {
                AppError::storage("The operating-system credential vault is unavailable.")
            })?
            .set_password(value)
            .map_err(|_| {
                AppError::storage(
                    "The session could not be saved in the operating-system credential vault.",
                )
            })
    }

    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
    fn delete_native(&self, key: &str) -> Result<(), AppError> {
        match self.current_entry(key)?.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(_) => Err(AppError::storage(
                "The saved credential could not be removed from the operating-system vault.",
            )),
        }
    }

    #[cfg(all(
        not(target_os = "macos"),
        not(target_os = "android"),
        not(target_os = "ios")
    ))]
    fn delete_native(&self, key: &str) -> Result<(), AppError> {
        let result = keyring::Entry::new(CURRENT_SERVICE, key)
            .map_err(|_| {
                AppError::storage("The operating-system credential vault is unavailable.")
            })?
            .delete_credential();
        match result {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(AppError::storage(
                "The saved credential could not be removed from the operating-system vault.",
            )),
        }
    }

    #[cfg(target_os = "macos")]
    pub fn read_legacy(&self, key: &str) -> Result<Option<String>, AppError> {
        match self.legacy_entry(key)?.get_password() {
            Ok(value) => Ok(Some(value)),
            Err(keyring_core::Error::NoEntry) => Ok(None),
            Err(_) => Err(AppError::storage(
                "Access to the previous Flutter session was not allowed.",
            )),
        }
    }

    #[cfg(target_os = "macos")]
    pub fn delete_legacy(&self, key: &str) -> Result<(), AppError> {
        match self.legacy_entry(key)?.delete_credential() {
            Ok(()) | Err(keyring_core::Error::NoEntry) => Ok(()),
            Err(_) => Err(AppError::storage(
                "The previous Flutter credential could not be removed.",
            )),
        }
    }
}

impl SecureVault for SecureStore {
    fn native_enabled(&self) -> bool {
        SecureStore::native_enabled(self)
    }

    fn read(&self, key: &str) -> Result<Option<String>, AppError> {
        SecureStore::read(self, key)
    }

    fn write(&self, key: &str, value: &str) -> Result<(), AppError> {
        SecureStore::write(self, key, value)
    }

    fn delete(&self, key: &str) -> Result<(), AppError> {
        SecureStore::delete(self, key)
    }

    #[cfg(target_os = "macos")]
    fn read_legacy(&self, key: &str) -> Result<Option<String>, AppError> {
        SecureStore::read_legacy(self, key)
    }

    #[cfg(target_os = "macos")]
    fn delete_legacy(&self, key: &str) -> Result<(), AppError> {
        SecureStore::delete_legacy(self, key)
    }
}
