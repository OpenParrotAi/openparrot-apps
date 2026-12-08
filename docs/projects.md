# Projects on desktop and mobile

**Projects** connect your chats with multiple agents and selected Personal Vault knowledge. Files become searchable without being attached to every model request. Projects are personal; they do not share information with other users.

The selected agent’s chat list now offers collapsible project groups, a search across project names and all chat titles, and device-synchronized ordering within each group. See [chat navigation](chat-sessions.md#project-groups-search-and-your-chat-order).

## Documents in the project folder

In the Personal Vault, hover over a filename or focus it with the keyboard to see its complete name, including the extension. This also applies to search results.

**Link to project** moves the file into the actual project folder. Linking a file under **Knowledge** uses the same behavior. If the name is taken, a free numbered suffix is added, such as `report-2.md`. Existing files are never overwritten. Files already inside the destination project folder keep their path, including subfolders.

Previous project memberships follow the file to its new path. Automatic membership in its former project folder becomes an explicit link. Existing membership limits still apply. Free-form Markdown links inside documents are not rewritten. An open document follows the new path and keeps unsaved edits. After a connection error, save again in the open dialog: the same operation ID resumes the move.

In a project chat, new Markdown, text, JSON and canvas files, and new subfolders, are created inside the project folder. For example, `notes/report.md` becomes `projects/my-project/notes/report.md`. Paths already inside this project folder are not prefixed again. New paths targeting other project folders are rejected. Explicit replacements of existing files keep their existing path. Chats without a project retain the previous vault behavior.

Vault and agent permissions still apply. If the project folder is unavailable or not writable, no fallback file is created outside the project. Existing files are not moved retroactively. Update Workspace, Settings with the **ProjectAssignments** migration, Route and Connect before updating the app.

## Language and display

Choose German or English under **Profile → Language and region**. This applies to project navigation, overview, detail tabs, forms, the knowledge dialog and project embedding settings on desktop and mobile. Project statuses, search notices and success messages also use the selected language. Numbers and update times follow your independently selected regional formats and display time zone.

Changing language preserves open drafts, search queries and embedding prefixes. A new knowledge note receives a translated default title when opened; afterwards it remains editable content. Project names, goals, instructions, source documents, file paths and model identifiers retain their original text. LM Studio and Ollama retain their names. This localization update needs only an app update, with no additional backend migration.

## Create and use a project

1. Open **Projects**, choose **New project**, then enter a name, goal and short instructions. Instructions are limited to 2,000 characters. Use notes for longer background material.
2. Under **Chats**, choose an agent and create a chat. Use a chat’s **⋯ → Assign or change project** to assign or move it; unlink it beside its project badge. The dialog warns that the entire previous conversation stays with the chat. Active work, pending questions and history compression block reassignment.
3. Under **Knowledge**, add a note or explicitly link a vault file. Files in the displayed project folder belong automatically; ordinary Markdown links do not add sources. In Personal Vault, use the file’s **⋯ → Link to project**, choose a project and save. The action applies to that file even when another document is open.
4. On a chat message, choose **Remember in project**, edit the draft and save. You may also explicitly ask the agent to remember a decision. The saved Markdown note records its source chat/message where provided. Deleting that chat does not delete the note.
5. Use **Archive project**, **Archived** and **Restore project** to manage finished projects. Existing chats remain usable. There is no project/file deletion action in this release.

Renaming a project leaves its ID and vault folder unchanged. **Prepare vault folder** retries folder creation after a permission problem; it never overwrites existing files or grants permissions. Original linked files remain authoritative, so editing one updates all projects that link it. Note retries reuse the operation ID. Version conflicts require reloading the current content before saving again.

## Project folders in Personal Vault

New folders use `projects/{name}/`, for example `projects/website-relaunch/`. The name comes from the project name, with lowercase letters, hyphens and transliterated accents. It has at most 30 characters including a collision suffix such as `-2`. Occupied folders are skipped. Once prepared, the path remains fixed when the project is renamed.

The **Overview** tab shows the actual path and whether the folder exists, has not been created yet, or is unavailable. **Prepare vault folder** creates the folder and its parent if necessary, preserves existing files, and confirms success. Creating a project automatically attempts preparation; if it fails, the project remains available and you can retry after correcting access or connectivity.

Existing GUID folders keep their actual spelling and path. Only projects with no existing folder receive a readable name on preparation or first note save. An inaccessible folder is never treated as missing. If two distinct old folders exist under `Projects/{projectId}` and `projects/{projectId}`, preparation stops with a conflict; resolve that duplicate manually without deleting needed files. Existing folders are not moved by the migration. Deploy the updated backend with its Settings project-folder migration before the app.

Project cards open through the open-folder icon. Its tooltip and accessible label still say **Open**. German interfaces retain the name **Personal Vault**.

## Project badges and unlinking

The file or chat title stays on the left. Project badges and their unlink buttons sit on the right; the chat fill indicator and **Clear history** also appear in this right-hand group. Click a badge to open its project. Names longer than 50 characters show the first 47 followed by `...`; a tooltip and accessible label retain the full name. On narrow screens the controls can wrap onto a right-aligned second line.

A file can belong to several projects, each with its own badge. Unlinking an explicit assignment removes only the link, never the file or conversation. A file inside its own project folder belongs automatically: its badge explains that you must move the file out of that folder to unlink it. Assignments to other projects can still be removed individually. Unassigned files and chats have no project badge.

Failed changes keep the existing assignment and dialog selection so you can retry. Pending changes prevent repeated submissions. An unavailable backend blocks writes; running work, pending questions and compression also block chat reassignment and unlinking. Changing the selected file or chat does not redirect a pending request.

## Search and context

Use **Search project knowledge** to preview retrieval. Results show source files, bounded excerpts, search mode and incomplete-coverage notices. The agent uses the same knowledge on demand with `project_search` and `project_read`. General questions and simple rephrasing need no search. Global agent memory is neither loaded nor changed in project chats.

Each user request has one shared 12,000-character source budget, including source metadata and all delegates, continuations and vault reads. At most five sections are returned per search. Approximately 3,000 tokens is an **estimate**, not an exact token count. Already returned sections are omitted. Raw retrieval outputs are not automatically carried into the next user's question or history compression; user messages and completed answers remain normal history.

## Administrator setup

Under **Settings → Providers → Project embeddings**, choose **LM Studio** or **Ollama**, enter an installed embedding model and version, and set document/question prefixes if the model requires them. Configure the provider's approved connection through the existing provider settings first. Save, then test. No cloud embedding provider, automatic download or provider fallback is offered.

The embedding server must be self-hosted and reachable from the backend's Egress service. Running it only on your laptop is insufficient for a remote backend. Without a working model the project still supports labeled **Text search**. Indexing catches up after recovery; model or connection changes invalidate old vectors. Use a multilingual model and verify German/English paraphrases against your own documents.

Deploy the complete backend first, including the additive Projects migrations for Settings, Session and Route, then the app. Existing chats and files keep their histories and permissions. A backend without Projects returns an error on the Projects page; updating only the app cannot add the backend feature.

## Boundaries and support

Supported text previews are indexed; PDF/OCR and image embeddings are excluded. Sources blocked by vault permissions, removed links, deleted files and stale versions cannot produce old indexed text. Index status distinguishes pending, ready, text-only, partial and unavailable. Manual **Reindex** retries processing. Large collections are scanned across internal pages; page sizes do not cap project knowledge. Existing file preview limits and a maximum of 500 explicit links apply. Inaccessible sources are marked incomplete. The backend keeps the filtered search collection in memory, so very large projects need sufficient capacity. Lists show at most 500 projects and 1,000 chats per project.

The shared Rust command `project_request` accepts only enumerated actions and validates identifiers, paths and body size before constructing fixed API routes. Credentials remain in the existing Rust HTTP boundary. No filesystem, opener, network or WebView capabilities are expanded. Desktop and mobile share these commands and features. Backend authorization remains decisive even if a UI control is disabled.

Automated frontend tests cover draft editing/retry, explicit search, project creation, chat links and both navigation shells. Rust tests cover path validation and unassignment. Backend tests and API documentation are in `openparrot-backend/docs/guides/projects.md`.
