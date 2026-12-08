# App security

Use a trusted HTTPS backend and verify its origin before signing in. The Rust host validates privileged requests and keeps credentials in the operating-system vault. Frontend checks and prompt text do not grant backend permissions. Keep the operating system and app updated and protect access to the device.

Signing out clears private views immediately; server revocation may fail while offline. If secure storage is locked, follow [session recovery](client-hardening.md); do not downgrade or manually remove restart protection while cleanup is pending. Closing the app can lose unsaved drafts. Check server state before repeating an interrupted write.

Providers and integrations are configured by your backend operator. App-side protections do not establish the safety of that deployment. Consult its security overview before using a shared or Internet-facing service. Exported/downloaded files remain on your device after sign-out or account deletion; protect or remove those separately.

The app rejects oversized or incomplete responses. See [response limits](client-hardening.md), [connection limits](backend-connection.md) and [account deletion](account-deletion.md). Report vulnerabilities using the private channel in [CONTRIBUTING](../CONTRIBUTING.md).

PDF export can run local Blob workers to decode PNG image data while retaining transparency. The CSP permits workers only from the app origin and `blob:` URLs; it does not permit remote worker origins. The export library rejects external resource downloads. Fonts and pictures remain local, and generated files keep the existing size limits. This adds no IPC or operating-system permissions.

## Native security boundary

- The macOS App Sandbox permits read/write access to files explicitly selected in native Open/Save dialogs through `com.apple.security.files.user-selected.read-write`. This supports local note export and does not grant general access to Downloads, Documents or the home directory. The frontend receives no additional filesystem permission.
- Access and refresh tokens, expiry metadata, session policy, user identity, service origin, login hint, and agent ordering are owned by the Rust `AppState`.
- Versioned envelopes are stored in native credential storage: Apple Protected Data on macOS/iOS, Keystore-backed encrypted preferences on Android, Credential Manager on Windows, and Secret Service on Linux. Vault failure produces an explicit memory-only session; no plaintext fallback exists.
- Service origins require HTTPS, except loopback HTTP. Credentials, paths, queries, fragments, invalid certificates, downgrades, and redirects are rejected.
- Commands map to fixed Connect endpoints. Authenticated media reads are allowlisted to user/agent avatar routes; there is no generic URL-fetch command, no token IPC command, and no broad frontend filesystem permission.
- The main bundled webview has one narrow capability and a restrictive CSP. Frames are disabled by `frame-src 'none'`. Original workspace downloads use a fixed authenticated Rust command, are limited to 10 MiB, and cannot take a destination path or arbitrary URL from the frontend.
- Attachment selection and file reads happen in Rust; Android content URIs and iOS security-scoped provider URLs never reach React. The webview receives only the selected content after a 5 MB check.
