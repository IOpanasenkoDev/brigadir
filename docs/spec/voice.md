# Voice

The person talks to Brigadir from anywhere in the app, and from any other app with a system-wide shortcut. Voice is a layer over the whole product, not a screen: the rail tile shows that a session is live and what is happening, its popover holds the state, the cards and `End`, and the window stays where it was. When another app is in front the same tile stands on the screen as a small glass circle. The voice is the [Brigadir chat](settings-modules-and-onboarding.md#brigadir-chat) agent with the same tools; a full-duplex voice model carries the conversation and hands the work to it. This file covers the module, the ways in, the tile and its popover, the session and its log, the agent, the transport to Codex, the microphone and the problems.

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
- Off removes the rail tile, the `View` menu item with its key (also the system-wide registration), the popover, the circle on the screen, the voice window and the voice transport. The chats that voice sessions made stay in the Brigadir section.
- Its settings popup:

  | Row | Control | Stored as |
  | --- | --- | --- |
  | `Voice` | a list of the voices the provider reports for this account; the first is the provider's default and stands chosen while nothing else is. Left of the list, a 28 px icon button with glyph `speaker` (`Play a sample`) | `voice.voice` (a name, or null for the default) |
  | `System-wide shortcut` | the key of `Talk to Brigadir` with the keymap's key field, caption `Works when Brigadir is in the background.`; `Taken by another app` in amber when the system refuses the registration; a key another command or the system holds is not taken, and the caption says in amber who has it | the keymap override of `voice` |
  | `Microphone` | `System default` and the input devices | `voice.microphone` (a device id, or null) |

<a id="voice-sample"></a>
- **A sample of the voice.** Choosing a voice in the list plays a sample at once: that voice says one short fixed sentence of Brigadir's in the interface language (`Hi, I'm Brigadir. This is how I sound.`). While it plays, the speaker button shows the level bars of the voice on its pressed fill (`Stop the sample`) and the row's caption is `Playing a sample…`; a click on the button stops it, and choosing another voice stops it and plays the new one. The button plays the chosen voice's sample again. A sample is a short session of that voice on the person's Codex account, so it counts toward the voice limit; it is not started while a voice session is live (the button is inactive then). When the sample cannot play, the caption says why in amber with the texts of [Problems](#voice-problems).

<a id="voice-start"></a>
## Ways in

One command, `voice` (`Talk to Brigadir`), starts a session; the same command ends a live one. The rail tile is different: it starts a
session and opens the [popover](#voice-strip), and while a session is live it opens the popover again instead of ending it — `End` is
in the popover.

| Way | Detail |
| --- | --- |
| Rail foot tile | above `Notifications`, hint `Talk to Brigadir · <key>`. No session: glyph `mic`; a click starts one and opens the popover. A live session: the tile shows its [state](#voice-tile); a click opens the popover, or closes it when it is open. See [rail foot](sidebar.md#rail-foot). |
| Menu | `View ▸ Talk to Brigadir`, after `Brigadir` ([rule 11](../../AGENTS.md)). Starts a session and opens the popover, or ends a live one. Search Everywhere lists it in `Actions` like any command. |
| System-wide shortcut | the command's keymap key, registered with the operating system while the module is on, so it works when another app is in front. Default `⌃⌥⌘Space` · `Ctrl+Alt+Shift+Space`. Starts or ends a session, like the menu. Changing the key in the keymap changes the registration. |

- From another app the shortcut does not raise Brigadir's window and does not take the keyboard focus: the tile appears [on the screen](#voice-strip-background).
- A system key that another app already holds is not taken by force: the command keeps its menu item and works inside Brigadir, and the module's popup says `Taken by another app`.
- The first start asks for the [microphone](#voice-microphone).

<a id="voice-tile"></a>
## The tile

While a session is live and its popover is closed, the rail tile itself shows what voice is doing: the glyph `mic` gives way to the
state, so the person sees it without opening anything. The same tile, as a circle, stands [on the screen](#voice-strip-background) when
Brigadir is in the background.

| State | Tile |
| --- | --- |
| No session | glyph `mic`, as the other foot tiles |
| Connecting, Working | a spinner (18 px, `--accent`) in the glyph's place |
| Listening | five level bars (18 px box, `--accent`) that follow the microphone |
| Speaking | the same bars in `--fg`, following Brigadir's voice |
| Needs you | the bars in `--amber` and an amber dot; the popover opens by itself. It wins over Muted: a waiting consent card is never hidden |
| A card not yet seen | the bars and an accent dot; opening the popover clears it |
| Muted | glyph `mic-muted` on the pressed fill (`--tint2`), no dot; while a consent card waits the tile shows Needs you instead |
| A problem ended the session | glyph `mic` and an amber dot until the popover is opened |

- The popover open: the tile is pressed (`--tint2`), as the other foot tiles with their popovers.
- Hint: `Talk to Brigadir · <key>`, with the state while a session is live (`Talk to Brigadir · Speaking`).
- The bars move only while someone speaks and stand still under `prefers-reduced-motion`.

<a id="voice-strip"></a>
## The popover

The tile's popover is `ui/VoiceStrip`: a 340 px glass popover from the rail foot (`Popover side="right"`, 12 px right of the tile, its
bottom on the tile's, as the [foot's popovers](sidebar.md#rail-foot)). It is not modal and moves nothing in the window. The rail stays
when the sidebar is hidden, so the tile and its popover are there in every section and layout.

From the top:

- **Header** (S): the helmet in a 22 px circle, `Voice`, and `Esc` ([rule 14](../../AGENTS.md)).
- **State row**: the level bars (24 px) and the state word, 15 / 600.
- **The line**: what the person says as it is heard, what Brigadir says, or the running tool as the chat's tool row names it (`Asking a
  task «Fix socket path»`) — up to three lines, then an ellipsis. The whole conversation is in the [chat](#voice-session).
- **Cards** of this session, newest first ([below](#voice-cards)).
- **Footer**, over a hairline: `Mute microphone` (glyph `mic`, `--accent`, and the text; pressed with `mic-muted` and `Unmute microphone`
  while muted; inactive while connecting) and `End` at the right end, hint `End · <key>`. Both are 28 px with hover, pressed and focus
  states ([rule 16](../../AGENTS.md)).

| State | State row |
| --- | --- |
| `Connecting…` | flat grey bars, a spinner by the word; no line; the microphone button inactive; `End` works |
| `Listening` | the bars follow the microphone (`--accent`); the line is empty, or what the person says as it is heard |
| `Working` | a spinner by the word; the line names the running tool |
| `Speaking` | the bars follow the voice (`--fg`); the line is what Brigadir says |
| `Muted` | flat bars, the microphone button pressed, the line dimmed. Brigadir still speaks and works. A waiting consent card shows `Needs you` instead; the microphone button stays pressed. |
| `Needs you` (amber) | a consent card waits; the voice waits and does nothing further |

- **Closing it does not end the voice.** `Esc`, a click outside it or a click on the tile closes the popover; the session goes on and the
  tile shows its state. `End`, the menu item and the key end it.
- **It opens by itself** when a consent card arrives or a problem ends the session — not for a result card, which gives the tile its dot.
  While a modal surface of ours is open (Settings, Search Everywhere, a sheet) it does not open over it; the tile is amber and the
  popover opens when the modal closes.
- The person can speak while Brigadir speaks: the voice stops and listens.
- Motion: the popover opens and closes with the shared popover motion; the level bars are the only thing that moves continuously.

<a id="voice-cards"></a>
### Cards

The cards of a session stand in the popover under the line, newest first, 6 px apart, while the session is live. A card is the
popover's own compact card in `ui/VoiceStrip`: a glyph, a bold title over one muted line, the action at the right end, on a `--tint` fill
with a 10 px radius, with the texts of the [chat's cards](settings-modules-and-onboarding.md#brigadir-chat). A card that waits for the
person is on the amber fill (`--amber-soft`), shows its whole text and has its two actions on a row of their own.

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
- A consent card stays until answered; the state reads `Needs you`.
- Consent is never given by voice: the card is answered with the pointer or the keyboard.

<a id="voice-strip-background"></a>
### Brigadir in the background

When Brigadir's window is not the front window, the tile stands on the screen as a glass circle 44 px across in a panel over other
windows and on every Space: the same glyph and [states](#voice-tile). The panel never takes the focus and is not in the window list or
the app switcher; clicks on it work without activating the app, and only `Open` in a card activates it.

- **Where.** On the display that has the pointer, by default centred 24 px over the bottom of its work area. The person can drag the
  circle anywhere inside the work area (a move under 4 px is a click; the cursor is a closed hand while dragging, and an open popover
  closes). Where it is dropped is kept per display, and the next session on that display starts there; a display with no kept place
  uses the default. Stored as `voice.places` (display id → the circle's centre in the work area, as fractions of its width and height).
- **Click** opens the same popover over the circle when there is room above it, otherwise under it, centred on the circle and kept
  inside the work area. It closes with its `Esc` button or a click on the circle; the panel never has the keyboard focus, so the Escape
  key does not reach it. A consent card opens it by itself.
- When Brigadir's window comes to the front the panel closes and the rail tile shows the state; a waiting consent card opens the tile's
  popover.

<a id="voice-session"></a>
## The session

- **A session is a Brigadir chat.** Each start opens a new chat in the Brigadir section's `Chats`, named and kept like any other; the person can go on in it by typing. Starting voice while a voice-made chat is open in the Brigadir section continues that chat.
- **The log** holds what the chat needs and nothing else: each phrase of the person as their message once it is heard to the end, the agent's tool rows, and the agent's answer in Markdown. What the voice says between them («one moment») is not logged.
- **A greeting, then listening.** Once the connection is ready, Brigadir says one short greeting in the person's language (`Hi, I'm listening.`, «Привіт, слухаю.», a few variants) and listens. Nothing else is said before the person speaks: the context sent at the start and when the place changes starts no reply. A session that continues a chat greets the same way. The greeting is not logged.
- **Where the person is.** The agent's prompt names the open project and task at the start, and again when the person opens another one during the session, so «this task» and «here» mean what is on screen. Brigadir's window tells main what it shows (project, task, Brigadir chat) while a session is live.
- **End**: `End`, the command again, 2 min without speech while nothing runs, the module switched off, or quitting the app. The popover and the circle close at once; a turn of the agent that is running goes on to its end, and the chat's row has the result.
- **One session at a time**, on this machine only: the remote window and the phone have no voice ([Later](#later)).
- Sound is never written to disk. `voice.started` and `voice.closed` (`reason`, `audioMs`) bound the session in the chat's `events.jsonl`; the states shown are not journaled.

<a id="voice-agent"></a>
## The agent

- The [Brigadir chat agent](settings-modules-and-onboarding.md#brigadir-chat-session): the same prompt, the same read-only access to every project and the same tools (`create_task`, `send_to_task`, `ask_task`, `open_task`, `note`, `watch`, `settings_set`, `todo_add`, …), filtered by modules as there.
- **It always runs on Codex**, whatever agent `Brigadir chat` has in Customize per action: the voice model hands work only to the Codex thread it is attached to. A chat that voice made stays on Codex when the person types in it.
- The voice model's instructions (English, [rule 12](../../AGENTS.md)): speak briefly, in the person's language; hand anything about tasks, projects, notes or settings to the agent; while the agent works long, say once that it is still working and never invent a reason for the wait; while a consent card is open, say that it waits and do not report a failure.
- **The voice knows when a card waits.** When the first consent card of the session's popover opens, and when the last one is answered or leaves, Brigadir tells the voice in a context message (no turn): a card waits for the person, or none does any more. Only after such a message does the voice say that something waits for the person's confirmation; it never asks for a permission on its own.
- Brigadir's tools never show the agent's own permission card, as in the chat: Codex's approval request for a `brigadir` tool is answered at once, and the tools that need the person's word (`create_task`, a setting with consequences) ask with Brigadir's own card.

<a id="voice-transport"></a>
## Transport

Voice reaches Codex through its own `codex app-server` (newline JSON-RPC on stdio), not through `codex-acp`: ACP carries no sound. `packages/transport` has a second client, `CodexAppServer`, with the same contract as `AgentTransport` (`onEvent(AgentEvent)`, `requestPermission`, `preapprove`, `send`), so the chat code does not know which one it holds and the UI sees only domain events ([rule 1](../../AGENTS.md)).

- **One thread per chat.** `thread/start` (`thread/resume` later) with the session folder, read-only sandbox, `approvalPolicy: "on-request"` and the chat's MCP server in the thread's `config` (`mcp_servers`, the same entry as `CODEX_CONFIG` carries for [ACP](agents-and-providers.md#transport)). **Only Brigadir's tools.** The thread has no tool of the person's own Codex setup, so nothing there can ask for a permission Brigadir would only decline: before `thread/start` `CodexAppServer` asks `config/read` (with the session folder) and turns off in the thread's `config` every other server of `mcp_servers` and every plugin of `plugins` (`enabled: false`), and the ChatGPT apps (`features.apps: false`). The person's own Codex config is not changed. Typed messages are `turn/start`; voice is `thread/realtime/*` on the same thread. The `codex` binary is the one the quota reader uses ([quota sources](agents-and-providers.md#quota-sources)).
- **Capability, not a table** ([rule 7](../../AGENTS.md)): `initialize` with `experimentalApi: true`, then `thread/realtime/listVoices`. Voice is available when it answers with `v3` voices and the account is a ChatGPT sign-in. Brigadir keeps no list of versions or plans.
- **Sound does not pass through main.** A hidden window, the voice window, holds the microphone and one `RTCPeerConnection` to the provider. It sends its SDP offer to main, main calls `thread/realtime/start` (`version: "v3"`, `outputModality: "audio"`, `transport: {type: "webrtc", sdp}`, `voice`, the instructions), and the `thread/realtime/sdp` answer goes back. The voice window has its own page and preload; main takes its calls (its signals and its offer) only from that page. What the provider's data channel (`oai-events`) says — the words heard and spoken, whose turn it is, the audio used and the limit — reaches main as the window's signals; the sound stays in the window. The tile, its popover and the circle on the screen only show the state main publishes.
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
- A live microphone is always visible: the rail tile, or the circle on the screen, besides the system's own indicator.

<a id="voice-problems"></a>
## Problems

A problem ends the session and opens the popover (the tile's, or the circle's when Brigadir is in the background) with the problem in place of the state: the problem's glyph (amber warning for the microphone, the sign-in and an account without voice; an hourglass for the limit; a red error for a lost connection) and the text, the action under them at the right, and no footer. `Esc` closes it; the tile keeps an amber dot until the popover has been seen. The chat, if one began, stays.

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
