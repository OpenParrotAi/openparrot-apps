# Delete your account

1. Open **Profile** and select **Delete account**.
2. Read the confirmation: your account is disabled immediately, all sessions end, and the server will remove your data. An administrator may start cleanup earlier; otherwise it starts 14 days after confirmation. This cannot be undone. Select **Cancel** to leave the account unchanged.
3. Confirm **Delete account**. Further deletion clicks are blocked while the request is pending.
4. After HTTP 202 acceptance the app returns to sign-in and displays the accepted deletion notice. You cannot sign back into the disabled account or cancel the request. The 14 days apply to the start of cleanup, not a guaranteed completion date.

Server cleanup covers account data, chats, tasks, projects and indexes, workflows/results/shares, personal agents, preferences, uploads and managed personal vault/workspace files. Usage totals and security logs are retained only after personal references and audit details are removed. Backups expire under the installation's existing retention policy; administrators must reapply deletions before exposing restored backups.

**Files you downloaded or exported remain on your device.** This means, for example, an exported document or a file saved in your Downloads folder. It does not preserve personal vault files on the server. Device-wide appearance choices remain. Native credentials, the saved email hint, this user's ordering and browser account caches are removed. Other account preferences are kept.

If the connection breaks, the outcome is unconfirmed: the server may already have accepted the request. The app does not replay it automatically or claim successful deletion. If it reports that some local saved data could not be removed after acceptance, the server deletion still stands. Unlock secure storage and use **Retry sign out** on the login screen when offered; see [restart protection](client-hardening.md). Do not downgrade the app or manually remove restoration protection while cleanup is pending.

Administrators see deletion status, the automatic start date and failures under **Administration → Users**. Waiting accounts offer **Start data deletion now**, exhausted attempts offer **Retry data deletion**, both with confirmation. Reactivation is blocked. The last active administrator must first make another account an active administrator.

## Development and rollout

Deploy the complete backend with its additive Identity, Session and Route migrations before distributing this app. The public operation is `DELETE /api/auth/account`, authenticated exclusively by the native user token; the app sends no user ID. `delete_account` is exposed on both Tauri shells and `deleteAccount` is a write in the TypeScript operation registry. No new dependencies or filesystem capabilities are added. Session generations prevent a late deletion response from clearing a newer login; existing restore protection covers a locked credential vault. Test HTTP acceptance/refusal/ambiguous outcomes, cancellation, duplicate clicks, cache failures and concurrent session changes.
