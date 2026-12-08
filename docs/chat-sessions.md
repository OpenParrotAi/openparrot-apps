# Multiple chats with an agent

Every message bubble shows its date and time below the content, including agent questions and submitted responses, on desktop and mobile. The display follows **Profile → Language and region**: date format, 12-/24-hour time and display time zone. Changing these settings also updates existing messages. A dash (—) means the timestamp is missing or invalid.

Chat messages in every channel are retained until explicitly deleted, including after technical runs expire. Referenced managed attachments remain protected. The matching Session backend update is required; an app update alone does not stop old backends deleting messages. Usage retention defaults to 730 days. Already deleted messages are not restored.

Select an agent at the top of Chats. On desktop, its conversations appear on the left. On mobile, tap the current chat title to open the list.

Scroll upward in a conversation to load older messages automatically. The app first shows the newest page and keeps your reading position when adding older messages. A short conversation viewport loads additional pages until it is filled or the beginning is reached. If loading fails, existing messages remain visible; choose **Retry loading older messages** above the conversation. Switching chats keeps one fill indicator and closes the previous chat’s usage details. This app fix uses the existing backend pagination and requires no new migration or permissions. It makes stored older pages accessible; it does not restore deleted messages.

Use **Refresh** in the Chats header to reload the available agents and the selected agent's conversation list.

Select **Scroll to bottom** (down arrow) above the message field to return to the newest message after reading older messages.

1. Choose **New chat** to create a separate conversation immediately.
2. Send a message. Its first 60 characters, with whitespace normalized, become the title. Sending only an attachment leaves the title **New chat** until a text message arrives.
3. Use **⋯ → Rename** to enter a name of 1–120 characters. A manual name is never overwritten automatically.
4. Select another conversation to return to it. Text drafts and unsent attachments remain in memory for each chat while the page is open. They are not saved across app restarts.
5. Use **⋯ → Delete** and confirm the displayed chat title to permanently remove a conversation. Deletion is blocked while it has queued or running work, a pending agent question, or context compression.

Chats initially follow message activity, newest first; project grouping and custom order are described below. The last selected chat is remembered on this device for each backend account and agent. When storage is unavailable, selection still works for the current page lifetime.

Each chat has its own transcript, model context, questions, compression state, and drafts. The agent's long-term memory remains shared for your account and that agent. **Clear history** resets only the selected chat and keeps its name.

On desktop, each message bubble has a **Copy message** icon. It copies the message text to the clipboard. A complete turn with exactly one saved user question and one saved agent answer also has a **Delete question and answer** icon on both bubbles. Confirming it permanently removes both messages and their future model context. The icon is unavailable for unfinished or more complex runs and while the chat is busy. If the deleted question supplied the automatic chat title, the title changes to the next remaining question or **New chat**; a manually chosen title stays. These per-message icons are not shown on mobile.

While the agent works, a temporary agent bubble at the end of the chat shows an icon for **Thinking** or the current tool’s function. Unknown external and MCP tools use a general tool icon. Hover over the icon or focus it with the keyboard to see **Thinking** or the tool name in a tooltip; screen readers announce the same label. The icon disappears when the agent asks a question, sends an answer, or the run ends. The app refreshes this status only for the selected busy chat; an older backend shows the Thinking icon without tool names. The display is the same on desktop and mobile.

Deletion removes the conversation and its context. Shared agent memory, separately saved work results, and technical audit/usage records remain. Attachment retention cleanup removes files once they are unreferenced and their retention period has elapsed. There is no recycle bin. After the final chat is deleted, choose **New chat** to start again.

This app version requires the matching multi-session backend. Upgrade the backend first. Existing conversations appear as **Previous chat**. Telegram and email keep their previous separate conversations.

The change uses the existing authenticated Rust HTTP transport. It adds four chat-management IPC commands, does not introduce filesystem or network permissions, and stores only the selected opaque chat ID locally; message drafts and attachment bytes remain in memory.
The activity bubble uses one additional read-only IPC command and the existing authenticated transport. No tool arguments or results are sent to the chat UI.
Pair deletion adds one desktop-only IPC command and a scoped backend write endpoint. It needs no additional operating-system permission. Technical run, audit and usage records retain their normal retention rules; unreferenced attachments follow the existing retention cleanup.

The chat title stays on the left above the conversation. The fill indicator, **Clear history**, project badge and unlink button sit together on the right, also on mobile. **Clear history** keeps the chat and its title and still requires confirmation; deleting the entire chat remains in its ⋯ menu. Use **⋯ → Assign or change project** on a chat to change its assignment. The project badge opens the project, and its unlink button removes only the assignment. Active work, pending questions, compression and backend connection failures block assignment changes. See [Projects](projects.md) for badge naming and vault membership.

## Project groups, search and your chat order

The list groups the selected agent’s chats by project. Project names use natural ascending sorting, so **Project 2** appears before **Project 10**. **Without project** is the final group. Only groups with chats appear; archived projects are marked and remain accessible. The group header shows its chat count. Initially only the selected chat’s group opens; later visits restore your saved open/closed groups. You can keep several groups open, including on mobile. Opening a chat from a project link reveals its group.

1. Click or tap a group header to show or hide its chats. **Load more** loads another page for that group.
2. Use **Search projects and chats** to find part of a project name or chat title, regardless of capitalization. Matching project names show all their chats; otherwise matching chat titles appear. The search includes older chats that have not been loaded. It does not search message text. Matching groups open temporarily; clearing the search restores the previous open/closed state.
3. Use a chat’s **⋯ → Move up / Move down** actions to change its position. On desktop, drag its grip to the insertion line before or after another chat in the same group. To change projects, drop it on the destination group’s heading. Empty projects and **Without project** appear as destinations while dragging. The destination’s saved sort order determines where the chat lands. Press **Escape** or release the grip outside a drop target to cancel. **Assign or change project** is also available in the chat’s menu.
4. Choose a group’s **⋯ → New chat** to create a chat assigned to that project and open it immediately. Its group opens, an active search clears, and the mobile chat selection closes. In **Without project**, the same action creates an unassigned chat; the general **New chat** plus button also creates an unassigned chat. If creation succeeds but assignment fails, the empty chat remains under **Without project**, an error appears, and your previous chat stays selected. You can assign the new chat later using its own menu.
5. Chats initially follow last activity, newest first. The first move saves the order of the entire group, including older unloaded chats. Later messages keep that order; new or newly assigned chats enter at the top. Movement is unavailable while searching. The group menu no longer offers **Sort by last activity**.

Group expansion and manual order are saved per backend account, agent and project and synchronize across devices, normally within four seconds while the chat page is active. Chat selection itself remains local to this device. If another device changes a group before your update is saved, the app reloads it and asks you to repeat the action. Failed changes are rolled back. While offline you can open/close loaded groups locally; these changes are not submitted or replayed automatically after reconnecting. Sorting and other backend writes require a connection.

Deploy Session with the additive **ChatNavigation** migration, then Connect and the app. An older backend retains the flat chat list. The feature uses the existing authenticated Rust transport and adds constrained navigation/selection IPC operations without new packages, filesystem rights or external domains. Saved navigation preferences are removed by account data deletion. Chat titles and group details remain in the account-scoped in-memory cache; this feature adds no local message storage.

## Tokens and costs for a chat

1. Select a chat and click the fill circle in the header. It opens **Chat usage**, including in an empty chat. On mobile, the details open in a bottom drawer.
2. **Context fill** shows the latest reliable context measurement against the existing warning threshold. A dash means no reliable measurement is available, including immediately after compression. It does not mean zero context.
3. **Retained chat usage** shows input, output and total tokens, estimated USD cost, and the recorded period. Totals include assigned workflow, delegated-agent and compression calls. Input tokens count each provider call; they are not the number of unique tokens in the transcript.
4. Use **Compress chat history** inside the details to open the existing confirmation. Viewing usage remains possible during compression or a connection interruption; compression itself requires an available backend and reliable context measurement.

Details reload when opened and every four seconds while open and the chat page is active. Switching chats, agents or accounts closes the details. If refreshing fails, previously loaded values remain visible with an out-of-date notice; **Retry chat usage** retries the read. An older backend shows unavailable information, not zero usage.

Cost labels follow [Statistics](statistics-costs.md): **current prices** supplements missing costs using saved model prices, **partial** marks remaining gaps, and **Not available** means all costs are unknown. Known zero cost remains **$0.00**. Token totals also indicate missing provider metrics. These are estimates, not provider invoices; supplemental calculations never change saved usage or user limits.

The total covers retained, attributable records only. Records follow the configured usage retention period (shown in the details); older records that cannot be safely linked to a chat are excluded. Clearing history or deleting a question-and-answer pair does not undo incurred usage.

Deploy Session with its **ChatSessionUsage** migration and then Connect before updating the app. The migration stores chat IDs on usage records and backfills matching surviving runs. It cannot recover attribution from runs already deleted. The app adds the read-only `get_chat_usage` IPC command through the existing authenticated Rust transport. It needs no new operating-system permission, external domain, or package; usage stays in the account-scoped memory cache.
