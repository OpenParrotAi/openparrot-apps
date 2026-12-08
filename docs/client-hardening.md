# Session safety and startup recovery

These protections apply to Windows, macOS, Linux, Android and iOS. They require only an app update, with no backend migration or additional operating-system permissions. The public IPC request and response shapes remain compatible.

## Signing out and changing accounts

Signing out immediately removes private views and cached account data and prevents new authenticated requests in Rust. The app then attempts to revoke the refresh token on the server, with a ten-second timeout. Network failure does not restore the local session. A notice explains when server revocation could not be confirmed.

Do not manually remove restart protection or downgrade while credential cleanup is pending. Rejected writes are not repeated automatically; check server state before retrying.

### If secure storage is locked

1. Sign out normally. Private views disappear immediately.
2. Read any **Session storage** notice on the login screen. If the stored credentials could not be removed, restart protection normally prevents them from being restored.
3. Unlock the operating-system credential vault and choose **Retry sign out**. Alternatively, sign in again; a successfully saved new session replaces the previous credential.
4. If the app reports that both credential cleanup and restart protection failed, keep the app open and retry after making storage available. In this exceptional case, the previous credential may still be restored after restarting.

Existing sessions and non-secret preferences retain their formats. No new secret is stored outside the operating-system vault. A failed credential write is reported as a memory-only session. Restart protection cannot guarantee recovery from hardware failure or failure of both storage mechanisms.

## If the app cannot start

Choose **Try again** on **Could not start OpenParrotAI**. The button works with the keyboard and is inside an announced error panel. A failed session initialization can be retried without restarting the app. A failed native platform query does not select a desktop preview or enable desktop controls on a mobile device. Browser development previews continue to use their explicit fixtures.

Background compatibility and update failures become recoverable status messages instead of unhandled rejections. A previously confirmed incompatibility continues to block the app when another check fails.

## Response limits

Rust checks advertised sizes and actual bytes while receiving the response, including chunked responses and responses without a content length. An oversized or interrupted response is not processed as partial data.

| Response | Maximum body size |
| --- | ---: |
| Ordinary API JSON | 64 MiB |
| Authentication and password reset | 64 KiB |
| Backend errors | 64 KiB |
| Avatar images | 5 MiB |

The JSON allowance accommodates existing document sizes and JSON escaping. Existing stricter health, compatibility and update-catalog limits remain in place. The new `response_too_large` error asks the user to narrow the request. `session_refreshed` asks for an explicit retry after checking current server state; `stale_session` discards results from an earlier session. These errors do not introduce an offline write queue.

## Account deletion

Users can request irreversible account deletion under **Profile → Delete account**. The account is disabled immediately, cleanup starts within 14 days or earlier through an administrator, and local account caches are removed. Downloaded/exported files and device appearance remain. See [account deletion](account-deletion.md).

## Personal Vault pictures and local document copies

The desktop commands `listPictures`, `pictureTags`, `fetchPicture`, `uploadPicture`, `updatePictureTags` and `deletePicture` use the existing authenticated connection and own-workspace endpoints. Upload paths come only from the native picture picker. Picture responses are restricted to supported image MIME types and 20 MiB. Preview/editor URLs are temporary and revoked; notes retain Vault paths. External note images are not loaded automatically. No additional filesystem permissions or CSP exceptions are introduced.

When creating or renaming a file in Personal Vault, the app automatically adjusts the name to the existing server rules: lowercase letters and digits, single hyphens between words, German umlauts as ae/oe/ue, ß as ss and accents removed. For example, `Über Café.MARKDOWN` becomes `ueber-cafe.md` when creating a Markdown file. The file type is preserved and its extension is added when missing. Empty names and path separators are rejected. If the adjusted name already exists, the action fails without replacing that file; choose another name. Saving edits to an existing file keeps its name and path. The server still validates every operation.

On desktop, open a Markdown note and choose the download icon with the **Export** tooltip, then **Markdown (.md)**, **Word (.docx)** or **PDF (.pdf)**. The tooltip is **Export** in both English and German. The export uses the current draft, including unsaved edits; choose the destination in the native save dialog. Cancelling leaves the draft unchanged. Truncated previews cannot be exported.

`saveWorkspaceNoteAs` accepts a suggested filename, format, base64 content and optional interface language. Its result is `saved` with a filename, or `cancelled`. Rust checks the format and byte limit, obtains the destination only from the native save dialog, confirms replacement, rejects symlink destinations and writes via a temporary file in the same directory. This local operation does not require a Vault write permission and does not save the editor draft to the server.
