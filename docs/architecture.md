# App architecture

OpenParrotAI uses a shared React frontend and a Tauri/Rust host for desktop and mobile. The frontend presents views; typed native commands perform privileged operations, backend communication and credential storage using the operating-system vault.

The platform-independent Rust boundary is the `src-tauri/crates/openparrot-core` workspace crate. Tauri command adapters and native secure-storage, notification, document and lifecycle integrations stay in the host crate.

The configured backend owns accounts, permissions, agent execution and durable content. The app connects through its HTTPS API. Account or backend changes discard old account results; drafts and cached views are temporary and do not form a persistent offline database. Writes are not queued or automatically replayed after a connection failure.

Releases bundle the user-facing English release notes. Backend compatibility checks can block incompatible clients. Installation, signing and platform validation remain in [development guide](development.md), [mobile builds](../MOBILE.md) and the [release guide](../DOWNLOADS.md).

See [security](security.md), [connection recovery](backend-connection.md) and [session recovery](client-hardening.md).
