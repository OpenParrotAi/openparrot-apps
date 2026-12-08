# Using OpenParrot

The app connects to your backend. Your fixed **Personal Vault**, chats and projects are available from navigation. Workflow results and administration are desktop features; phones and tablets use a separate mobile interface. Existing legacy vaults are preserved. For installation, start with the [README](../README.md).

[Projects](projects.md) · [Chats](chat-sessions.md) · [Security](security.md)

## Appearance

The desktop **Profile** page contains **Profile**, **Agent usage**, **Appearance**, and **Language and region**. At 60 rem of content width, the first two tiles sit side by side. Below them, **Appearance** takes two thirds of the width and **Language and region** takes one third. Narrower windows stack the tiles. **Language and region** contains the app language, date, number and time formats, display time zone and a preview. Settings stay available while profile data loads. On mobile, open **Profile** and scroll past the settings to find **App version**. On both surfaces, **Agent usage** shows consumption, remaining allowance, period and progress where applicable.

Open **Profile → Appearance** and choose **Parrot**, **Ocean**, or **Graphite**. Use **Light**, **Dark**, or **System** to set brightness; System follows device changes automatically. Changes take effect immediately on desktop and mobile, including sign-in, and are saved automatically. **Reset appearance** restores Parrot and Dark.

The selected accent also colors the token and cost heatmap, Monitoring chart lines, and Settings actions and tabs. The dashed line in Monitoring represents active runs.

Preferences stay on this device across sign-out and user changes; they are not synchronized with your account. They use local WebView storage, require no backend connection or additional permissions, and contain no account data. If storage is unavailable, your choice lasts for the current session. Document images keep their colors. Status meanings and provider color assignments remain consistent while their brightness adapts for readability.

App controls target WCAG AA contrast: at least 4.5:1 for normal text, including placeholders and chat actions, and 3:1 for essential icons and control outlines. Hover, selection and keyboard focus are included. Disabled controls remain distinguishable but are exempt from these minimum ratios.

## Chat messages

Use [multiple chats per agent](chat-sessions.md) to keep conversations separate. Chat bubbles on desktop and mobile show date and time using **Profile → Language and region**. The administrator resource dashboard is called **Monitoring** in navigation, alerts and settings.

Desktop chat bubbles provide message copying and confirmed deletion of complete question-and-answer pairs. While the agent works, a temporary bubble at the end of the chat shows **Thinking ...** or the active tool name.

On desktop, press **Enter** to send. For a new line, press **Command+Enter** on macOS, **Ctrl+Enter** on Windows or Linux, or **Shift+Enter**. On mobile, Enter adds a line and the send button sends the message. A chat link such as `[[inbox/plan.md]]` opens the referenced file in Personal Vault.

On macOS, the **OpenParrotAI** menu contains standard editing commands, including Copy and Paste. The **Window** menu contains window controls.

## Chat agent and project order

Use the grip beside an agent to drag it to another position with a mouse or finger. Focus the grip and press **Alt+Left** or **Alt+Right** to reorder with the keyboard. Escape cancels a drag. Tap the agent to select it; swipe the strip away from the grips to scroll it. Agent order is saved for the account on this device. A warning means the order could not be saved; the current view retains your order.

Projects in the chat list and project assignment dialog always sort naturally by name: **Project 2** before **Project 10**. Capitalization does not affect sorting; archived projects sort by their name too. **Without project** stays last. This does not change chat order within a project.

**Delete account** is at the right of the avatar card's action row, after **Sign out**; on narrow screens it may wrap to a new row. The existing confirmation explains the irreversible deletion process.

## Editing Markdown pages

Markdown files in Personal Vault, editable workflow results, agent memory (including user administration), task prompts, job messages and workflow inputs, skills, agent instructions, global agent instructions, and Personal Vault instructions open in **Document** mode. This is a formatted writing surface for headings, emphasis, links, lists, checklists, quotes, code blocks, and simple tables. Use the table menu to add or remove rows and columns. Changes remain unsaved until you select **Save**.

Use **Markdown** to edit the source. These editors offer Document and Markdown source views. Files containing document metadata, embedded HTML, footnotes, directives, or mathematical notation open in the Markdown source editor so that unsupported content is not silently rewritten. Personal Vault pictures can be uploaded and resized as described below. Hold Ctrl (Windows/Linux) or Command (macOS) while selecting a link in Document mode to open it.

## Skill cards

The four icons at the top of each skill card show its type, availability, editability, and agent approval requirement, in that order. Hover over an icon or focus it with the keyboard to read its current value and a short explanation. On a touch screen, tap to open or close the explanation. Escape or tapping elsewhere closes it too. The explanations account for ownership and read-only restrictions; icons do not change these settings.

The bottom row contains **Edit** (or **View**), **Create job**, and **Delete** as matching icon buttons. Job creation is offered for User Skills; deletion appears only when permitted and still requires confirmation. Use the labeled fields in the editor to change properties.

## Saving jobs

Every job requires a description, including message jobs, workflows, and jobs created from skills. In **Jobs**, create or edit a job and fill in **Description**, for example “Compile daily security news.” An empty description or one containing only spaces shows **Description is required.** and disables **Create job** or **Save changes** until you enter text. This applies on desktop and mobile. Descriptions are not filled in automatically; spaces at the start and end are removed when saving.

## Desktop navigation

At the bottom of the desktop sidebar, select **Notifications** (bell) to open **Activity** or your avatar to open **Profile**. Select **About OpenParrotAI** (OpenParrot logo) below your avatar to see the installed app version, update status and English release notes. The app checks for updates at startup and when you open this page. Use **Check for updates** to check again.

Move the pointer over the sidebar to reveal the toggle at its right edge. Click it to collapse the sidebar to an icon rail or expand it again. In the collapsed state, hover over an icon to see its destination name. The toggle and destinations are also accessible by keyboard. The sidebar starts expanded in regular windows. In narrow desktop windows, use the menu button in the top-left corner.

## Administrator tool management

The app shows only read-only built-ins under **Tools**. Native upload and management IPC operations are unavailable.

Configure Google/Tavily web search and MCP servers under **Settings → Integrations**. Discover MCP tools, approve selected revisions and assign their displayed names to agents. Discovery alone grants no execution rights, and revoked approvals remain blocked.

Agent selection and wildcard matching use only the available built-in/MCP catalog. Saved unresolved references remain internally preserved when other agent settings change.

On Linux, `npm run tauri -- dev` temporarily registers the development process with the desktop environment as **OpenParrotAI Desktop** so Wayland shells can resolve the same name and icon as packaged builds. The temporary desktop entry is removed when the development server exits.

## Home deployment certificate

Home deployments use a private certificate authority (CA). Before signing in to
`https://openparrot.home.arpa`, install the deployment's
`home/certs/public/openparrot-home-ca.crt` as a trusted **root CA** on every
desktop client. Copy the CA certificate from the deployment host securely; do
not install `openparrot-home.crt`, which is the server certificate.

Only trust this CA when it comes from an OpenParrot Home deployment you control.
After installing it, completely quit and reopen the app. The hostname must also
resolve to the deployment host and be reachable on HTTPS.

### macOS

Install the CA for all users with an administrator account:

```bash
sudo security add-trusted-cert -d -r trustRoot \
  -k /Library/Keychains/System.keychain \
  /path/to/openparrot-home-ca.crt
```

Fish:

```fish
sudo security add-trusted-cert -d -r trustRoot \
  -k /Library/Keychains/System.keychain \
  /path/to/openparrot-home-ca.crt
```

Alternatively, open the certificate in Keychain Access, add it to the **System**
keychain, and set its trust to **Always Trust**.

### Windows

In PowerShell, install the CA for the current Windows user:

```powershell
Import-Certificate `
  -FilePath 'C:\path\to\openparrot-home-ca.crt' `
  -CertStoreLocation 'Cert:\CurrentUser\Root'
```

To trust it for every user, run PowerShell as Administrator and use
`Cert:\LocalMachine\Root` instead.

### Linux

Install the CA in the system trust store using the command for your distribution:

```bash
# Debian/Ubuntu
sudo install -m 0644 /path/to/openparrot-home-ca.crt \
  /usr/local/share/ca-certificates/openparrot-home-ca.crt
sudo update-ca-certificates

# Fedora/RHEL
sudo install -m 0644 /path/to/openparrot-home-ca.crt \
  /etc/pki/ca-trust/source/anchors/openparrot-home-ca.crt
sudo update-ca-trust extract

# Arch Linux
sudo trust anchor --store /path/to/openparrot-home-ca.crt
```

Fish:

```fish
# Debian/Ubuntu
sudo install -m 0644 /path/to/openparrot-home-ca.crt \
  /usr/local/share/ca-certificates/openparrot-home-ca.crt
sudo update-ca-certificates

# Fedora/RHEL
sudo install -m 0644 /path/to/openparrot-home-ca.crt \
  /etc/pki/ca-trust/source/anchors/openparrot-home-ca.crt
sudo update-ca-trust extract

# Arch Linux
sudo trust anchor --store /path/to/openparrot-home-ca.crt
```

## Backend outages

The app detects backend outages, preserves loaded content and open inputs in memory, and reconnects automatically. Changes are never queued for later delivery. See [behavior and limits](backend-connection.md).

## Statistics costs

See [model prices, missing costs and historical estimates](statistics-costs.md).

## Session safety and startup recovery

Use Node 24.15.0 or newer within Node 24 for development (`.nvmrc`). See [session safety, response limits, recovery steps](client-hardening.md).

[Language, regional formats and currency](localization.md)

## Account deletion

Users can request irreversible account deletion under **Profile → Delete account**. The account is disabled immediately, cleanup starts within 14 days or earlier through an administrator, and local account caches are removed. Downloaded/exported files and device appearance remain. See [account deletion](account-deletion.md).

## Pictures and Save as in Personal Vault

Open **Personal Vault → Pictures** to browse uploaded pictures without opening a note. Search filenames, combine hashtag filters, or use the page controls. Select a thumbnail or filename for a larger preview with dimensions, file size and tags. You can also open a picture directly from the `_pictures` folder in the file list. Viewing pictures and editing their tags works on desktop and mobile; **Upload from computer** remains available on desktop.

To change tags, open the picture, choose **Edit hashtags**, add or remove tags, then choose **Save picture hashtags**. Confirm each new tag with Enter. **Cancel** discards the tag draft after confirmation if it changed. Tags apply wherever the picture is used; uploading a different picture has its own separate tag field. Opening the gallery preserves an unsaved note.

If someone changes the same picture tags, your draft stays visible and saving pauses. Choose **Reload** and confirm replacement of your draft to see the current tags, then make and save your changes again. Read-only access and connection outages disable writes. Missing or inaccessible pictures show an explanation and a retry action. This gallery reuses the existing authenticated picture API and needs no additional permissions or data migration.

On Windows, macOS and Linux, open a Markdown note and choose **Insert picture…** in either editor view. Upload a PNG, JPEG, WebP or GIF, or choose a picture already in the Vault. Set optional hashtags and an alternative description, then insert it. Uploads are limited to 20 MiB and 40 megapixels. The server stores only an optimized copy, at most 2048 pixels per edge; animation becomes a single frame and embedded metadata is removed. Your local original is unchanged.

Pictures are stored in the protected `_pictures` folder. The folder cannot be renamed, moved or deleted. Individual pictures can be deleted through picture management after a warning: existing note references may then stop working. Removing a picture from a note does not delete its file. Unused uploads remain available for reuse.

Use **Search picture filenames** and **Hashtag filter** to find pictures. All selected hashtags must match. Tags are optional and can be edited later; they belong to the shared picture, not a particular note. Enter up to 20 tags of 64 characters each using letters, numbers, hyphens or underscores. Case and an initial `#` do not distinguish tags.

Select a picture in Document mode to drag its resize handle or enter its width in pixels. **Original size** resets the display size. Resizing preserves proportions and changes only that occurrence in the note. Save the note to retain your edits. References start with `/_pictures/` and survive moving notes within the Vault. Sized pictures use a restricted HTML `img` element; other embedded HTML still requires source editing. External image URLs are not downloaded automatically.

**Save as…** replaces Download for desktop Personal Vault Markdown notes. Choose Markdown, Word or PDF, then select the destination in the native dialog. The current draft is included without saving it back to the Vault. Existing files require confirmation before replacement. Truncated previews cannot be exported. Word/PDF embed available pictures and respect their display widths; unavailable images become placeholders with a notice. Hashtags are not added to the exported text. A Markdown copy retains references and does not include the separate image files.

Limits: 10 MiB Markdown, 50 MiB of image data per document and 100 MiB output. Conversion happens on this device using bundled libraries/fonts; no conversion service or Office installation is required. Mobile and workflow-result downloads retain their existing behavior. Update Workspace and Connect before enabling picture management in the app; older backends show an availability notice.

On macOS, export uses the sandbox permission for files you explicitly select in the native save dialog. Choose **Export → Markdown, Word or PDF**, select the destination, then confirm saving. Export does not save your draft back to the Vault. If saving reports an error, your draft remains available and you can retry. If the app closes before the dialog appears, install the current rebuilt app and follow [macOS installation and verification](macos-installation.md).

When uploading user or agent avatars, animated images are saved using only the first frame (GIF becomes PNG). Previously stored animated avatars remain unchanged.

## Other files and former drawings

Excalidraw editing and creation have been removed. Existing `.excalidraw` files remain unchanged in the Personal Vault and workflow results. Select one to see its metadata, then choose **Download** to save its original bytes. You can still rename, move or delete it using the file menu. Its content is not previewed, edited, searched or supplied to project knowledge or agents. Existing Vault links still open the file view. No files are converted or deleted during the update.

Original-file downloads are limited to 10 MiB, including files with an unknown transfer length. Desktop saves use collision-safe names in Downloads; mobile uses the native save dialog. The original extension is preserved. A cancelled dialog writes no file. Markdown, Word and PDF exports keep their existing behavior. Update the backend before the app; an older backend reports that the file or download feature is unavailable. Older apps can no longer create or edit drawings after the backend update.
