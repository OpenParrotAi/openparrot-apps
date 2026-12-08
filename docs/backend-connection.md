# Backend connection and interrupted work

The desktop and mobile app check whether the selected backend can be reached. A notice stays in the app when the backend is unavailable or some functions are failing. **Check again** runs another check.

## During an outage

- Already loaded content remains visible, but may be out of date. Pages without loaded content need the connection to return.
- Open chat drafts and form inputs remain editable. Backend actions such as sending, saving, deleting and starting work are disabled while the backend cannot be reached.
- Copying text, selecting local attachments and changing local preferences still work.
- The app does not sign you out because of a network failure. A confirmed expired session still requires a new sign-in.
- Once the connection returns, active views reload automatically. Your open inputs are not overwritten. Review the current data and explicitly submit your changes when ready.
- The app never queues changes for later delivery. If the connection fails after an action was submitted, its outcome may be unknown: it could already have completed on the server. Check the refreshed server state before repeating it. Chat keeps the previous input separately if you have already started another draft.

## Local data and limits

This is protection against temporary outages, not persistent offline storage. Content, drafts and selected attachments stay in memory only and are not guaranteed to survive closing the app or a crash. Existing rules for closing an editor still apply. Signing out or confirmed session expiry clears the account's cached content; the authenticated views and drafts are closed. No new local database or automatic synchronization is introduced.

Cached query data is temporarily retained during an outage; normal cache cleanup resumes after recovery. Newly opened pages may have no cached data. Agents, workflows and jobs run on the backend, so an app connection failure does not prove that server-side work stopped.

## Operations

Keep `/healthz` routed to Connect in the reverse proxy. A successful health check proves that Connect responds, not that every feature is working. Reload the affected view and inspect the outcome before retrying a failed action. No backend migration is needed.
