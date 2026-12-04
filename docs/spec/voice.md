# Voice

The person talks to Brigadir from anywhere in the app, and from any other app with a system-wide shortcut. Voice is a layer over the whole product, not a screen: a strip in the window's title strip, or on the screen when another app is in front, shows that the microphone is on and what Brigadir does, and the window stays where it was. The voice is the [Brigadir chat](settings-modules-and-onboarding.md#brigadir-chat) agent with the same tools; a full-duplex voice model carries the conversation and hands the work to it. This file covers the module, the ways in, the strip, the session and its log, the agent, the transport to Codex, the microphone and the problems.

Related: the agent, its tools and its chats in [Settings, modules and onboarding](settings-modules-and-onboarding.md#brigadir-chat); the transport seam and provider terms in [Agents and providers](agents-and-providers.md); the keymap in [Search, menus and commands](search-menus-and-commands.md#keymap).

<a id="voice-scope"></a>
## What voice is for

- **Questions and work for Brigadir**, in the person's own words and language: «what is the status of the ATT task?», «add a note: check the consent flow on Android», «make a task in b2c from master: …», «tell the socket task to also fix the timeout», «three columns instead of two».
- **Not dictation.** Voice never types into a task's composer, an editor or a field. A message for a task goes through the agent's `send_to_task` tool, in the agent's words or the person's as the person asks.
- **The app does not navigate.** A voice request never switches the section, the task or the focus. What it made or changed shows as a [result card](#voice-cards) with one action.

<a id="voice-module"></a>
## Module

`voice` is a [module](settings-modules-and-onboarding.md#modules), **off** by default: it opens the microphone and sends sound to the voice provider.

- Row in `Settings ▸ Modules`: `Voice`, second line `Talk to Brigadir by voice from any screen.`
- Off removes the rail tile, the `View` menu item with its key (also the system-wide registration), the strip, the voice window and the voice transport. The chats that voice sessions made stay in the Brigadir section.
- Its settings popup:

  | Row | Control | Stored as |
  | --- | --- | --- |
  | `Voice` | a list of the voices the provider reports for this account; the first is the provider's default and stands chosen while nothing else is | `voice.voice` (a name, or null for the default) |
  | `System-wide shortcut` | the key of `Talk to Brigadir` with the keymap's key field, caption `Works when Brigadir is in the background.`; `Taken by another app` in amber when the system refuses the registration; a key another command or the system holds is not taken, and the caption says in amber who has it | the keymap override of `voice` |
  | `Microphone` | `System default` and the input devices | `voice.microphone` (a device id, or null) |

<a id="voice-start"></a>
## Ways in

One command, `voice` (`Talk to Brigadir`), starts a session; the same command ends a live one.

| Way | Detail |
| --- | --- |
| Rail foot tile | glyph `mic`, above `Notifications`; hint `Talk to Brigadir · <key>`. While a session is live the glyph is `--accent` and the tile has an accent dot; with the microphone muted the glyph is `mic-muted` on the pressed fill, without the dot. See [rail foot](sidebar.md#rail-foot). |
| Menu | `View ▸ Talk to Brigadir`, after `Brigadir` ([rule 11](../../AGENTS.md)). Search Everywhere lists it in `Actions` like any command. |
| System-wide shortcut | the command's keymap key, registered with the operating system while the module is on, so it works when another app is in front. Default `⌃⌥⌘Space` · `Ctrl+Alt+Shift+Space`. Changing the key in the keymap changes the registration. |

- From another app the shortcut does not raise Brigadir's window and does not take the keyboard focus: the strip appears [on the screen](#voice-strip-background).
- A system key that another app already holds is not taken by force: the command keeps its menu item and works inside Brigadir, and the module's popup says `Taken by another app`.
- The first start asks for the [microphone](#voice-microphone).

<a id="voice-strip"></a>
## The strip

One component, `ui/VoiceStrip`, in two places: in Brigadir's window it is a capsule in the 48 px [title strip](task-window.md); [on the screen](#voice-strip-background) it is a larger capsule over other apps.

- **In the window** the capsule is 30 px high (the strip's control size, `data-size` of the strip's row), 340 px wide whenever that much is free (the width does not follow the line), centred in the free space between the title block and the toolbar. Every section has the same strip, so the capsule stands there in Tasks, the project board, Notes, Slack and the Brigadir chat alike.
- It takes no space in the layout: the title block and the toolbar keep their places and sizes.
- **A narrow strip.** With less than 340 px free the line goes first: the helmet, the bars, the state, the microphone button and `End` stay (about 200 px). With less than that free, the capsule lies over the right part of the title block, against the toolbar, on an opaque fill; the task's title is still in its sidebar row. The state word is never cut.
- A modal surface of ours (Settings, Search Everywhere, a sheet, a dialog) does not cover the capsule or its cards, so the microphone button and `End` stay in reach.

From the left: the helmet glyph, the level bars, the state, the line, the microphone button, `End`.

| State | Shows |
| --- | --- |
| `Connecting…` | a spinner by the state word, the helmet stays; flat bars; the microphone button inactive; no line |
| `Listening` | level bars follow the microphone; the line is empty, or what the person says as it is heard |
| `Working` | a spinner by the state word; the line names the running tool as the chat's tool row does (`Asking «Fix socket path»`, `Creating a task`) |
| `Speaking` | level bars follow the voice; the line is what Brigadir says |
| `Muted` | the microphone button is pressed with glyph `mic-muted`, bars still, the line dimmed. Brigadir still speaks and works. |
| `Needs you` (amber) | a consent card is open ([below](#voice-cards)); the voice waits and does nothing further |

- The line is one line with an ellipsis; the whole conversation is in the [chat](#voice-session).
- The microphone button is an icon button (`Mute microphone` / `Unmute microphone`; `--accent` glyph while the microphone listens, inactive while connecting) and `End` a pill button, both of the strip's control size ([rule 16](../../AGENTS.md)) with hover, pressed and focus states. The strip is not modal, so it has `End` and no `Esc` ([rule 14](../../AGENTS.md)); `Esc` keeps its meaning for whatever has the focus.
- The person can speak while Brigadir speaks: the voice stops and listens.
- Motion: the strip and its cards appear and leave with the shared motion tokens (a short fade and 4 px of travel from the strip); the level bars are the only thing that moves continuously, and they stand still under `prefers-reduced-motion`.

<a id="voice-cards"></a>
### Result cards

A card stands by the strip for 8 s or until its action: under the capsule in the window, above it on the screen, of the capsule's width (340 px in the window whatever the capsule's own width), 6 px apart. A newer card stands nearer the strip and older ones move away from it; hovering a card keeps it. The cards are the strip's own compact card in `ui/VoiceStrip` — a glyph, a bold title over one muted line, the action at the right end, on the popover fill with a 16-px radius — with the texts of the [chat's cards](settings-modules-and-onboarding.md#brigadir-chat); a card that waits for the person shows its whole text, an amber ring and its two actions on a row of their own.

| Card | Action |
| --- | --- |
| `Task created` · title · project | `Open` (the task) |
| `Note saved` · the note's title | `Open` (the note) |
| `Sent to the task` · the task's title | `Open` (the task) |
| `Setting changed` · label and new value | `Undo` |
| Consent: `New task` · title · project · base | `Decline` · `Start`, as the [agent-created task](tasks.md#agent-created-tasks) card |
| Consent: Confirm · `<label>` · `<old> → <new>` and the consequence | `Cancel` · `Apply` |

- A spoken answer (a status, an explanation) has no card.
- `Open` raises Brigadir's window when it is in the background.
- A consent card has an amber ring and stays until answered; the strip reads `Needs you`. It shows its text in full, with the two actions on a row of their own.
- Consent is never given by voice: the card is answered with the pointer or the keyboard.

<a id="voice-strip-background"></a>
### Brigadir in the background

When Brigadir's window is not the front window, the strip and its cards show in a panel on the screen that has the pointer: a glass capsule 44 px high and up to 460 px wide, centred 24 px over the bottom of the screen's work area, with the cards above it, over other windows and on every Space. The panel never takes the focus and is not in the window list or the app switcher. Clicks on the microphone button, `End` and the cards work without activating the app; only `Open` activates it. When Brigadir's window comes to the front the panel closes and the strip is in the window's title strip.

<a id="voice-session"></a>
## The session

- **A session is a Brigadir chat.** Each start opens a new chat in the Brigadir section's `Chats`, named and kept like any other; the person can go on in it by typing. Starting voice while a voice-made chat is open in the Brigadir section continues that chat.
- **The log** holds what the chat needs and nothing else: each phrase of the person as their message once it is heard to the end, the agent's tool rows, and the agent's answer in Markdown. What the voice says between them («one moment») is not logged.
- **Where the person is.** The agent's prompt names the open project and task at the start, and again when the person opens another one during the session, so «this task» and «here» mean what is on screen. Brigadir's window tells main what it shows (project, task, Brigadir chat) while a session is live.
- **End**: `End`, the command again, 2 min without speech while nothing runs, the module switched off, or quitting the app. The strip closes at once; a turn of the agent that is running goes on to its end, and the chat's row has the result.
- **One session at a time**, on this machine only: the remote window and the phone have no voice ([Later](#later)).
- Sound is never written to disk. `voice.started` and `voice.closed` (`reason`, `audioMs`) bound the session in the chat's `events.jsonl`; the strip's states are not journaled.

<a id="voice-agent"></a>
## The agent

- The [Brigadir chat agent](settings-modules-and-onboarding.md#brigadir-chat-session): the same prompt, the same read-only access to every project and the same tools (`create_task`, `send_to_task`, `ask_task`, `open_task`, `note`, `watch`, `settings_set`, `todo_add`, …), filtered by modules as there.
- **It always runs on Codex**, whatever agent `Brigadir chat` has in Customize per action: the voice model hands work only to the Codex thread it is attached to. A chat that voice made stays on Codex when the person types in it.
- The voice model's instructions (English, [rule 12](../../AGENTS.md)): speak briefly, in the person's language; hand anything about tasks, projects, notes or settings to the agent; while a consent card is open, say that it waits and do not report a failure.
- Brigadir's tools never show the agent's own permission card, as in the chat: Codex's approval request for a `brigadir` tool is answered at once, and the tools that need the person's word (`create_task`, a setting with consequences) ask with Brigadir's own card.

<a id="voice-transport"></a>
## Transport

Voice reaches Codex through its own `codex app-server` (newline JSON-RPC on stdio), not through `codex-acp`: ACP carries no sound. `packages/transport` has a second client, `CodexAppServer`, with the same contract as `AgentTransport` (`onEvent(AgentEvent)`, `requestPermission`, `preapprove`, `send`), so the chat code does not know which one it holds and the UI sees only domain events ([rule 1](../../AGENTS.md)).

- **One thread per chat.** `thread/start` (`thread/resume` later) with the session folder, read-only sandbox, `approvalPolicy: "on-request"` and the chat's MCP server in the thread's `config` (`mcp_servers`, the same entry as `CODEX_CONFIG` carries for [ACP](agents-and-providers.md#transport)). Typed messages are `turn/start`; voice is `thread/realtime/*` on the same thread. The `codex` binary is the one the quota reader uses ([quota sources](agents-and-providers.md#quota-sources)).
- **Capability, not a table** ([rule 7](../../AGENTS.md)): `initialize` with `experimentalApi: true`, then `thread/realtime/listVoices`. Voice is available when it answers with `v3` voices and the account is a ChatGPT sign-in. Brigadir keeps no list of versions or plans.
- **Sound does not pass through main.** A hidden window, the voice window, holds the microphone and one `RTCPeerConnection` to the provider. It sends its SDP offer to main, main calls `thread/realtime/start` (`version: "v3"`, `outputModality: "audio"`, `transport: {type: "webrtc", sdp}`, `voice`, the instructions), and the `thread/realtime/sdp` answer goes back. The voice window has its own page and preload; main takes its calls (its signals and its offer) only from that page. What the provider's data channel (`oai-events`) says — the words heard and spoken, whose turn it is, the audio used and the limit — reaches main as the window's signals; the sound stays in the window. The strip in the window and the panel on the screen only show the state main publishes.
- **Mapping.** `thread/realtime/transcript/done` of role `user` → the person's `message.delta`; `item/*` of the thread → `tool.changed` and the assistant's `message.delta` as `mapper.ts` does for ACP (an MCP call titled `mcp.<server>.<tool>`); `account/rateLimits/updated` → `quota.observed`; `mcpServer/elicitation/request` → `permission.requested`, answered at once for a preapproved tool; `thread/realtime/started` / `closed` / `error` → `voice.started` / `voice.closed`; a turn the voice handed over opens as an [agent-started turn](chat-turns-plans-and-questions.md#agent-started-turns); sound, the voice's own words and startup noise map to nothing; anything else → `unhandled`.

<a id="voice-verified"></a>
### Verified behaviour

Measured with Codex 0.173.0 on a ChatGPT sign-in.

| Fact | Detail |
| --- | --- |
| Sign-in | `transport: webrtc` with `version: v3` starts on the subscription. `websocket`, and any transport with `v2`, answer `realtime conversation requires API key auth`. |
| Output | `v3` accepts `outputModality: "audio"` only. |
| Text into the session | `thread/realtime/appendText` adds context and starts no turn. |
| Silence | a session that receives no sound closes with `session.closed`, reason `expired`, after 30 s. |
| Hand-over | the voice model sends `handoff_request`; the thread gets the phrase as a user message in a `<realtime_delegation>` block and runs a normal turn. About 1 s from the end of a phrase to the hand-over, 7 s more to an MCP call, 16 s to the spoken result. |
| Consent | with `approvalPolicy: "never"` every MCP call fails (`MCP tool call requires approval`); with `on-request` the client gets `mcpServer/elicitation/request` (`_meta.codex_approval_kind: "mcp_tool_call"`, tool name and parameters) and answers `{action: "accept"}`. |
| Languages | Ukrainian speech is heard, handed over and answered in Ukrainian. |
| Usage | the data channel sends `session.usage.updated` with `audio_duration_ms` and `usage_limit {status, reset_seconds}`; the thread's turns count in the Codex window as any turn. |

<a id="voice-microphone"></a>
## Microphone and privacy

- The microphone opens only in the voice window and only while a session is live. The permission handler of that window's session allows `media` with audio; every other window still answers no.
- macOS asks once (`NSMicrophoneUsageDescription`: `Brigadir hears you only while voice is on.`); the package has the `com.apple.security.device.audio-input` entitlement ([packaging](architecture-and-platform.md#macos-package)).
- Sound goes from this machine straight to the voice provider (OpenAI) and nowhere else. Brigadir keeps the text of the chat, never the sound.
- A live microphone is always visible: the strip (in the window or on the screen) and the rail tile, besides the system's own indicator.

<a id="voice-problems"></a>
## Problems

A problem ends the session, and the strip becomes a toast-like row in its place (the title strip, or the screen panel when Brigadir is in the background): the problem's glyph (amber warning for the microphone, the sign-in and an account without voice; an hourglass for the limit; a red error for a lost connection), the text, one action and `Esc` (no microphone button, no `End`). The row is as wide as its text, so it can be wider than the capsule. The chat, if one began, stays.

| Problem | Text | Action |
| --- | --- | --- |
| The system denies the microphone | `Microphone access is off` | `Open System Settings` |
| Codex is not signed in, or the sign-in expired | `Codex sign-in needed` | `Sign in to Codex…` ([the same flow](agents-and-providers.md#sign-in-recovery)) |
| Codex has no voice for this account or version | `Voice is not available for this Codex account` | none |
| The provider's voice limit | `Voice limit reached · resets in {time}` | none |
| The connection drops | `Connection lost. Voice ended.` | `Retry` |

<a id="later"></a>
## Later

- Voice in the remote window and on the phone.
- A session attached to one task (talking to the task's own agent).
- Voice minutes in the quota popover.
- A menu-bar item of the operating system.
- Checks that are still owed: interrupting a long spoken answer, a session of an hour, the provider's limit card.

<a id="non-goals"></a>
## Non-goals

- Dictation into fields.
- Consent given by voice.
- A wake word, or a microphone that listens with no session.
- Recording or replaying sound.
- A voice provider reached with an API key Brigadir stores.
