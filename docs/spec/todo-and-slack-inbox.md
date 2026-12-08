# Todo and the Slack inbox

Two sections of the rail for the person's own work outside tasks. **Todo** holds to-do lists, by project or without
one, in the spirit of notes. **Slack** sorts the person's Slack conversations into what needs a reply, what waits on others
and what is for information, with a summary of each day and week; anything there goes to Todo with one key.

<a id="todo"></a>
## Todo

Module `todo` (`Todo` · `To-do lists, by project or without one.`), on by default, no own settings. Off: removes the
rail tile, the menu items, `Add to Todo` in the Slack section and the chat tools; files in `~/.brigadir/todo/` stay and
return when it is switched on.

<a id="todo-entry"></a>
### Entry, list and screen

- **Rail tile** `Todo` under `Brigadir`, glyph `todo` (a checkbox with a tick beside two lines), `⌃⌘6` · `Alt+6`,
  `View ▸ Todo` (`section-todo`); see [Sidebar](sidebar.md#rail-sections). No count pill.
- **Its list** (the shared list look): filter row `Filter to-dos` (list names and item text) with `New list` (`+`), then
  lists grouped like notes — `No project` first, then each project with lists, each group folding by its name. Row: the
  `todo` glyph, the list name (`Untitled list` when empty), second line `3 of 8 done` (`Empty` with no items, `All done`
  when every item is done). Context menu: `Rename…`, `Move to project…`, `Delete…` (`Delete the list?`, «The list and
  its items are deleted.»). ↑↓/↩.
- **Its screen** (the main area): the open list — header with the list's name (click to rename), the project chip and
  `…`; the add field `Add a to-do` on top (a new item goes to the top of the open items); the open items in the person's
  order; `Done · N` under them, folded, the most recently done first. `Select a list` / `No lists yet` · `New list` when none is open.

<a id="todo-item"></a>
### An item

- **Row**: a checkbox, the title, and — when the item has a description — a chevron right after the title. The title
  (with its chevron) folds and unfolds the description; the chevron turns 90° with the disclosure motion. A new item
  with a description starts unfolded; the fold state is kept per item.
- **Description**: optional Markdown under the title, indented to the title. Click (or `↩` on a selected item) edits the
  title and description in place; `Esc` or a click elsewhere saves; an empty title deletes a new item.
- **Source chip** for an item that came from Slack: the Slack glyph, `#channel · <person>` (a direct message: the person's name alone in place of `#channel`) and the time of the message;
  a click opens the message in Slack (its permalink).
- **Done**: the checkbox strikes the title, the row moves to `Done · N` after 1 s (unchecking within that second keeps
  it in place). Done items keep their descriptions.
- **Context menu** (and `…` on hover): `Edit`, `Make a task` (the launch sheet with the title as the task title, the
  description as the prompt and the list's project; a list without a project asks which project, as a note does),
  `Move to list…` (to the top of that list), `Delete`.
- **Order and keys**: drag by the row (the handle appears on hover) or `⌥⌘↑` / `⌥⌘↓`; ↑↓ select, `Space` toggles done,
  `→` / `←` unfold and fold, `↩` edits, `R` sets a [reminder](#todo-reminder), `⌫` deletes (undo with `⌘Z` while the
  list is open), `⌘N` focuses `Add a to-do`.
  These are `Edit` and `View` menu items while Todo is open ([rule 11](../../AGENTS.md)).

<a id="todo-reminder"></a>
### Reminders

A to-do can carry a reminder: at its time Brigadir shows a system notification, plays the reminder's sound and, when
set up, sends a Slack message. A reminder is part of the to-do, not a separate object; there is no list of reminders
apart from the to-do lists.

- **Setting one**: the item's menu (and `…`) gets `Remind Me` ▸ `In 1 hour`, `Later today · 17:00` (before 16:00),
  `Tomorrow · 9:00`, `Monday · 9:00`, `Custom…`; an item with a reminder adds `Edit Reminder…` and `Remove Reminder`.
  `R` on a selected item opens `Custom…` (`Edit ▸ Remind Me…` while Todo is open, as the list's other keys are). The pick shows the toast
  `Reminder set · Tomorrow 9:00`.
- **`Custom…`** (shared `ui/Popover` at the row, header `Reminder` with `PopupClose`): the date (the calendar of
  Snooze) and the time (`HH:MM`, 5-minute steps, typing any minute allowed); `Repeat` — `Never`, `Every day`,
  `Weekdays`, `Every week`, `Every month`; `Sound` — the dropdown of the [installed sounds](notifications-slack-notes-and-schedules.md#sounds),
  `Default · Glass` first (the `Reminder` slot of Settings ▸ Notifications), then `None`, then the sounds by name;
  choosing a sound plays it, as in Settings. Footer: `Remove` (when it has one) and `Save`. A time in the past
  refuses `Save` with `Pick a time in the future.` under the time.
- **Chip** on the row after the title (and the source chip): the `clock` glyph (`schedule` for a repeating one) and the time — `17:00` today,
  `Tomorrow 9:00`, `Mon 9:00` within the week, `Dec 12, 9:00` later; a repeating one `Every day 9:00`, `Weekdays
  9:00`, `Every Mon 9:00`, `Every month, 12th 9:00`; a sound other than the default adds the `bell` glyph. A click
  opens `Custom…`. A reminder that has gone off and is not done is **due**: the chip turns amber and reads `Due ·
  17:00`; the list's row in the sidebar gets an amber dot, and the `Todo` rail tile gets one while any item is due.
- **When it goes off**:
  - a system banner — title the to-do's title, body `<list> · <project>` (`<list>` without a project), actions
    `Done` and `Snooze · 10 min` (shown as the [banner actions](notifications-slack-notes-and-schedules.md#delivery)
    are); a click opens Todo with the item selected and focuses the window;
  - the sound of the reminder (or the `Reminder` slot; `None` plays nothing), played by the app as every sound is;
  - a [Slack message](notifications-slack-notes-and-schedules.md#slack-events) when the `Reminder` event is on;
  - an entry of kind `reminder` in the [notification center](notifications-slack-notes-and-schedules.md#center-history).
  A reminder is set by the person on purpose, so it ignores both `When` pickers of Settings ▸ Notifications and the
  mute rule, as the CI bell does. Focus / Do Not Disturb hides the banner; the sound still plays.
- **Done and snooze**: checking a due or waiting item clears its reminder; unchecking does not bring it back. A
  repeating item does not go to `Done · N`: the check strikes it for 1 s, records `doneAt`, unchecks it and moves the
  reminder to its next time, with the toast `Next · Tomorrow 9:00` and `Undo`. `Snooze` (banner, Slack, or the item's
  menu while due: `Snooze` ▸ `10 minutes`, `1 hour`, `Tomorrow · 9:00`, `Custom…`) moves this one time only; a
  repeating reminder then keeps its rule.
- **Timer**: main keeps one `setTimeout` to the nearest reminder of all lists (capped at 1 h, ≥ 1 s), passing on
  start, on `powerMonitor` `resume` and `unlock-screen`, on any list change and when the module is switched on, as
  the [schedule timer](notifications-slack-notes-and-schedules.md#schedule-timer) does. The next time follows from
  `at`, `repeat` and the IANA zone the reminder was set in; DST follows the rule. On time within 2 min. The window
  can be closed; a quit app reminds nothing and the Mac is never woken.
- **Missed** (the app was quit or the Mac slept past the time): on the next pass every missed reminder becomes due at
  once, with one banner and one sound — the to-do itself for one, `3 reminders missed` (body: the first titles) for
  more; Slack gets one message the same way. Reminders on time each get their own banner. A repeating reminder fires
  once for all its missed times; checking it moves it to its next time from now.
- Module `todo` off: no timer, no banners, no Slack messages; reminders stay in the files and come back with the
  module, missed ones as above.

<a id="todo-file"></a>
### Files

`~/.brigadir/todo/<id>.json`, one per list ([rule 10](../../AGENTS.md)): `{schemaVersion: 1, list: {id, name, project:
<id>|null, createdAt, updatedAt, items: [{id, title, description, done, doneAt, open, createdAt, source, remind}]}}`, `source`
being `null` or `{kind: "slack", permalink, channel, author, ts, mention}`, `channel` as shown (`#b2c`, or the person of a direct message).
`remind` is optional (missing = none): `{at, timeZone, repeat, sound?, firedAt}` — `at` the next time (ISO with offset),
`timeZone` IANA, `repeat` `null` · `daily` · `weekdays` · `weekly` · `monthly` (the weekday or day of month of `at`),
`sound` a sound name or `null` for `None` (missing = the `Reminder` slot), `firedAt` set while it is due, `repeatFrom`
(optional) the time the rule counts from while `at` is off it (missing = `at`): a snoozed repeating reminder, or a monthly
one whose day the month lacks. That day falls on the month's last day, and the next month has its day again (the 31st →
28 February → 31 March). Id `todo-<base36>`. Writes are serialized
per list; a change from the Slack section or the chat while the list is open shows at once (`todo:changed`).

<a id="todo-chat-tools"></a>
### Brigadir chat tools

The [Brigadir chat](settings-modules-and-onboarding.md#brigadir-chat-tools) gets `todo_add {title, description?, project?,
list?, remind?}` (the list by name; a missing list in that project is made; `remind` is `{at, repeat?, sound?}` in the
computer's zone, so «нагадай о 17:00 подзвонити» is one call), `todo_remind {item, at?, repeat?, sound?}` (sets,
changes or, with no `at`, removes the reminder of an existing item) and `todo_lists {project?}` (names, counts, open
items with their reminders). `todo_add` leaves a card with the item, its reminder chip and `Open list`.

<a id="slack-inbox"></a>
## Slack section

A rail section of the [Slack module](notifications-slack-notes-and-schedules.md#slack): the person's Slack conversations
that need them — direct messages, threads they are in, mentions — sorted into what needs a reply, what waits on others
and what is only for information, with a summary of every day and week. Anything there goes to Todo with one key, and
a reply goes back from here. It reads Slack as the person, so it needs the person's own token besides the bot's.

<a id="slack-inbox-source"></a>
### What it reads

- **User token** (`xoxp-…`) of the person's own Slack app (the one from the [Slack setup](settings-modules-and-onboarding.md#slack-setup)),
  with the user scopes `channels:history`, `groups:history`, `im:history`, `mpim:history`, `users:read`,
  `usergroups:read`, `search:read` and `chat:write` (for [Reply](#slack-inbox-reply)). The app subscribes to the user
  events `message.channels`, `message.groups`, `message.im`, `message.mpim` over the same Socket Mode connection. The
  manifest the setup builds carries them; an app made before needs `Reinstall to Workspace`. The token is sealed like
  the bot's (`~/.brigadir/slack/user-token.json`, `KeyVault`) only after `auth.test` accepts it, and never reaches the
  renderer, a log or an agent; the user scopes its `x-oauth-scopes` lacks are named.
- **Your account**: section of the [Slack settings popup](notifications-slack-notes-and-schedules.md#slack-bot) —
  `User token` (field, `Connect`); connected: the person's name · team, `Disconnect`, `Replace token…`, the missing
  scopes or `Slack refused the token · <code>`; and the switch `Count @here and @channel` (`settings.json`
  `slack.countHere`, off). The Brigadir chat asks for the token with `secret_request {kind: "slackUserToken"}`.
  IPC: `slack:user-connect`, `slack:user-disconnect`; `SlackState.account` carries the state, never the token.
- **Socket Mode** runs while the module, the user token and the app-level token are there, also with `Create tasks from
  Slack` off; a mention of the bot is handled only with that switch on. A DM counts for the section only when Slack
  authorized the event for the person; the bot's own DM stays the bot's, and a DM of the person never reaches the bot.
- **A message that counts** is from someone else and has the person's member ID, one of the person's user groups
  (`usergroups.users.list`), is in a DM or a group DM with them, or is a reply in a thread the person wrote in.
  `@here` and `@channel` count only with `Count @here and @channel` on (off by default). A bot's or an app's message
  never counts — the bot's own, or any author `users.info` calls `is_bot` or `is_app_user` (also in a DM with an app).
- **While the app was closed**: on start, `search.messages` with `<@member> after:<last seen day>` and `to:me` fills the
  gap, then events take over. `from:me` for the same days feeds `You did` in the day summary.

<a id="slack-inbox-conversation"></a>
### Conversations

The unit of the section is a **conversation**, not a message:

- a **direct message**: the messages of one DM in one day;
- a **group**: the same for a group DM;
- a **thread**: a channel thread the person is mentioned in or wrote in, all days together;
- a **mention**: a channel message that mentions the person outside a thread, with the thread that grows under it.

Its key is `<channel>/<yyyy-mm-dd>` for a DM or group, `<channel>/<root ts>` otherwise. A conversation's time is its
newest message from someone else. Its messages (up to 60) are read from Slack when it opens: the DM's day
(`conversations.history`), or the thread (`conversations.replies`).

<a id="slack-inbox-folders"></a>
### Folders

Every conversation is in exactly one folder:

| Folder | When |
| --- | --- |
| `Needs reply` | The last word is someone else's and the agent says the next move is the person's. Before the agent's verdict, every new conversation but `@here` is here. |
| `Waiting on them` | The person wrote after the last message of others, and the agent says the next move is theirs (the person asked something) or the person promised something not yet done (`You promised`). |
| `FYI` | The last word is someone else's and nothing is asked of the person (thanks, an acknowledgement, news). |
| `Snoozed` | `Snooze` until a time that has not come; then it goes back to its folder. |
| `Done` | The person answered and nothing is open, or marked it `Done`. A new message from someone else takes it out of `Done`. |

`All` shows every folder but `Snoozed`. The rail pill (amber) is the count of `Needs reply`. A conversation is
**unread** while it has messages from others newer than its last opening: its name is bold and its row says `N new`.
`Mark as unread` makes the newest message from others unread again (`1 new`); `Mark as read` and opening it read them
all.

<a id="slack-inbox-entry"></a>
### Entry, sidebar, list and reader

- **Rail tile** `Slack` under `Todo`, glyph `slack`, `⌃⌘7` · `Alt+7`, `View ▸ Slack` (`section-slack`). Present while
  the Slack module is on.
- **Sidebar** (the shared list look): the filter row `Filter conversations` (people, channels, the agent's line and the
  messages) with `Refresh`; `All`; group `Inbox` — `Needs reply` (amber count), `Waiting on them`, `FYI`, `Snoozed`
  (quiet counts), `Done`; group `People` — people with a conversation in `Needs reply` or `Waiting on them`, and every
  VIP, avatar with its badge, the name, a star for a VIP and the count of their open conversations; context menu `Mark
  as VIP` / `Remove from VIP` (VIPs come first in `People` and in `Person` order); group `In the archive` — one row per
  month older than 30 days, folded. Opening the section shows `Needs reply`.
- **The list** (400 px beside the sidebar): its head — the folder's name (a person's,
  a month's) and the sort button; the period — `Today`, `Yesterday`, `7 days`, `30 days` and a calendar button that
  picks one day (the picked day shows as its own segment, `Thu, Nov 26`; days with conversations have a dot, days older
  than 30 days lead to the archive); the type chips `All`, `DMs`, `Mentions`, `Threads`, `Groups`, each with its count
  in the period. Under them the **day card**: for a single day `Today · 15 conversations · 4 waiting` with the first
  `Worth knowing` line and `Summary ›`; for `7 days` the same of this week. The card opens the summary in the reader.
  Then the rows, grouped under `Today`, `Yesterday`, `Sat, Nov 28` when `Group by day` is on.
- **Sort** (menu with `Esc`): `Newest`, `Longest waiting` (the oldest unanswered first), `Person`, `Channel`; the
  switch `Group by day`. `Needs reply` sorts `Longest waiting` by default, the other folders `Newest`. The period, the
  type, the sort and the switch are kept per folder in the window.
- **A row**: the avatar of the newest author with the badge (amber dot — `Needs reply`, green tick — answered, none —
  the rest), the name (first name), then quiet `Direct message`, `#b2c thread`, `#release` or `Group: Olena, Ihor`;
  the time on the right; the agent's line (what is asked, else what it is about; the last message before the agent
  answers); chips when there are: `12 new`, `By Fri`, `In Todo · b2c › Inbox`, `Snoozed till 9:00`, `You promised`.
  A snoozed row has its avatar dimmed. ↑↓ move through the rows, the selected one opens in the reader.
- **Done on the row**: on hover or keyboard focus a row shows a small icon button `Done` (glyph `tick`) in place of
  its time, raised above the row with its own hover; in `Done` it is `Undo Done` (glyph `undo`); an archive month's rows
  have none. A click is `E` on that row: the toast `Marked done` with `Undo`, and the next row opens when this one was
  open.
- **A row's menu** (native): `Done` (`Undo Done` in `Done`); `Snooze` ▸ `Later today · 17:00` (before 16:00),
  `Tomorrow · 9:00`, `Monday · 9:00`, `Pick a date…` (the calendar at the row), or `Wake up` for a snoozed row;
  `Mark as read` / `Mark as unread`; `Add to Todo` (`Open in Todo` once added; neither with the Todo module off); `Open in
  Slack`; `Mark Olena as VIP` / `Remove Olena from VIP` for its newest author. An archive month's row: `Add to Todo` and
  `Open in Slack`. The menu shows the keys `E`, `T` and `⇧⌘U` beside their items.
- **Several rows** (not in an archive month): `⌘`-click adds or removes a row, `⇧`-click selects the rows from the open
  one to it, `⇧↑` `⇧↓` extend the selection, `Esc` clears it (the focused row opens). Selected rows have the selected
  look, the focused one its focus ring. With two or more the reader shows `3 conversations selected` with `Done` (`Undo
  Done` when all are done), `Snooze`, `Mark as read` (`Mark as unread` when all are read) and `Add to Todo` (for those
  not in Todo yet); `E`, `S`, `T` and `⇧⌘U` act on all of them, and so does the menu of a selected row (`Done · 3`,
  `Snooze · 3`, `Mark as read · 3`, `Add to Todo · 3`). One toast with `Undo` for all: `3 marked done`, `Snoozed till
  tomorrow 9:00 · 3`, `3 added to Todo`; read and unread have no toast. The selection lasts while its rows are in the
  list; another folder, person or month clears it.
- **The reader**: the open conversation, or the summary of the day or week the card opened. Nothing open: `Select a
  conversation`. An empty folder: its glyph and `Nothing to answer` (`Needs reply`), `Nothing snoozed`, `Nothing here`;
  a filter with nothing: `No matches`.
- **No user token**: the reader shows the Slack glyph, `Connect your Slack account`, `Set up with Brigadir` (a new
  Brigadir chat with `Connect my Slack account for mentions`) and `Open Slack settings`; the sidebar shows its folders
  dimmed, with no counts.
- IPC: `slack-inbox:read`, `slack-inbox:changed`, `slack-inbox:opened`, `slack-inbox:refresh`,
  `slack-inbox:messages`, `slack-inbox:seen`, `slack-inbox:month`, `slack-inbox:done`, `slack-inbox:snooze`,
  `slack-inbox:dismiss`, `slack-inbox:todo`, `slack-inbox:untodo`, `slack-inbox:reply`, `slack-inbox:unsend`, `slack-inbox:draft`,
  `slack-inbox:vip`,
  `slack-inbox:person-menu` (a person's native menu), `slack-inbox:row-menu` (a row's native menu, for one row or a
  selection); `slack-inbox:seen` takes `read` (false: `Mark as unread`); with the module off they answer `Slack is off in
  Settings.`

<a id="slack-inbox-mention"></a>
### A conversation

- **Header**: the author's avatar and full name, the folder chip (`Needs reply`, `Waiting on them`, `FYI`, `Snoozed`,
  `Done`), the second line `Direct message · 12 messages today` (`#b2c thread · 4 replies`); on the right `Open in
  Slack` (icon), `Snooze`, `Done` and `Add to Todo` (`In Todo · b2c › Inbox` once added).
- `What they want` — one or two lines from the agent, or `Nothing — for your information`; a date the messages name is
  shown as `By Friday, Dec 4`.
- **The messages**: the person's own in the accent bubble; the message that asks lit; a day separator when a thread
  spans days. Two or more short acknowledgements in a row (`ок`, `дякую`, a reaction-like emoji, at most 12 characters
  each) fold into one quiet line `3 short replies · ок, дякую, 👍` that unfolds on a click.
- **Suggestion**: when something is asked, the agent proposes a to-do — `Suggested to-do`, its title, the target
  `b2c › Release 1.15` — with `Dismiss` and `Add to Todo`. A dismissed suggestion does not come back.
- **Snooze** (menu with `Esc`): `Later today · 17:00` (before 16:00), `Tomorrow · 9:00`, `Monday · 9:00`, `Pick a
  date…` (the calendar, 9:00 of that day). The toast `Snoozed till tomorrow 9:00` has `Undo`.
- **Done** moves it to `Done`; the toast `Marked done` has `Undo`.
- An archive month's conversations are read-only: the header has `Archived · read-only`, no reply, no `Snooze`.

<a id="slack-inbox-reply"></a>
### Reply

- The reader of a conversation ends with the reply field `Reply to Olena…` (`Reply in thread…` for a thread) and
  `Send` with `⌘↩`. It sends as the person (`chat.postMessage` with the user token) into the DM or the thread; the
  message shows at once in the accent bubble, and the conversation moves on as the folders say (the toast
  `Sent · moved to Waiting on them` names the folder; `Undo` deletes the message from Slack with `chat.delete` while
  the toast is up). While sending the field and `Send` are disabled with a spinner; a failed send keeps the text and
  says `Could not send to Slack.`
- **Draft by Brigadir**: for a conversation in `Needs reply` the agent's answer carries a short draft in the language of
  the conversation and the person's tone; it shows above the field with `Use` (puts it into the field) and `Rewrite`
  (a new draft). It is never sent without the person.
- **No permission**: a token without `chat:write` shows, in place of the field, `Replying needs the chat:write
  permission.` with `Reinstall Slack app` (opens the Slack settings popup).

<a id="slack-inbox-keys"></a>
### Keys

While the section's list or reader has focus: `↑` `↓` the previous and next row, `⇧↑` `⇧↓` extend the selection
(`Extend selection up` / `down`), `Esc` clears it (`Clear selection`), `E` `Done`, `T` `Add to Todo`, `S` `Snooze`, `R`
the reply field, `⇧⌘U` `Mark as read` / `Mark as unread` (the item names what it does to the open conversation or the
selection), `⌘↩` `Send`, `⌘F` the filter. `E`, `T`, `S` and `⇧⌘U` act on every selected row. They are `Edit` menu items
while the Slack section is open ([rule 11](../../AGENTS.md)); a letter key does nothing while a field has focus.

<a id="slack-inbox-day"></a>
### Day and week summaries

- **Day** (`Today`, `Sunday, Nov 29`): the counts (`15 conversations`, `4 waiting`, `9 answered`, `21 you wrote`);
  `People` — a row of avatars, each with a badge: green tick — answered, amber dot — still waiting, the count of their
  conversations on hover; `Asked of you` — each open ask with the person's avatar and badge, the line, the place and
  `Add to Todo`, a click opens the conversation; `You did` — what the person wrote that day, grouped by thread
  (`Answered Olena in #b2c`, `Posted in #release`); `Worth knowing` — 3–6 lines on decisions, releases, incidents and
  questions. Summaries are built when the day has a new message and the section is open (a minute after it), on the
  first opening of the next day (every day since the last opening, at most a week back, that grew after its summary),
  and on `Refresh`.
- **Week** (`This week`, `Nov 23–29`): the counts, five to eight short lines, and `Still waiting` — the asks still open
  with `Add to Todo`. Built on the first opening of a new week (the week before) and on `Refresh`.
- A summary is written in the interface language. Its header says when it was made (`Made at 18:40`) and has `Refresh`.

<a id="slack-inbox-agent"></a>
### The agent

- Customize per action `slackSummaries` — `Slack: summaries` (group `Slack`; inherits the Helper agent). One-shot calls
  with English prompts ([rule 12](../../AGENTS.md)):
  - **per conversation** — its messages (the person's own marked) in, `{ask, due, fyi, summary, open, promised, draft,
    todo: {title, description} | null, list}` out, `open` being `you`, `them` or `none`. Made two minutes after the
    conversation's last new message (a burst gets one call), when the person writes in it, and when it opens with
    messages the agent has not seen. On opening the section, the conversations of the last 7 days the agent has not
    seen get it, the newest first.
  - **a new draft** (`Rewrite`) — the messages in, one draft out.
  - **per day** — the day's conversations, asks and the person's own messages in, the four parts out; **per week** —
    the seven day summaries in.
- `summary`, `ask` and `todo` are written in the interface language, the draft in the conversation's language.
- The message text goes to the agent's provider; it is kept only in `~/.brigadir/slack-inbox/`.
- The quota check of Helper calls applies; with no quota the list keeps working and the summary shows
  `Summary not made: the agent is out of quota.` with `Retry` (a call that gave nothing usable: `Could not make the
  summary.`). While one is made: `Making the summary…`. `Refresh` also calls again for conversations the agent missed.

<a id="slack-inbox-to-todo"></a>
### Add to Todo

- `Add to Todo` (on a conversation, an ask in a day or week summary, a suggestion, or `T`) makes a to-do from the
  agent's `todo` (else its `ask`, else the summary line) with the conversation's newest message from others as its
  [source](#todo-item).
- **Where it goes**: the project whose Slack channel is the conversation's channel, else a project the text names, else
  `No project`; in that project the list the agent picks by name from the project's lists, else the project's most
  recently changed list, else a new list `Inbox`.
- The toast `Added to b2c › Release 1.15` has `Open` and `Undo`; the conversation shows `In Todo` with the target.
  `Open` and a click on `In Todo` open that list in the Todo section; `Undo` deletes the item and the conversation offers
  `Add to Todo` again.
- With the Todo module off, the button, the suggestion and `In Todo` are not shown; switching the module shows or hides
  them at once. The section writes through the Todo store every writer shares ([Files](#todo-file)). A change in Todo
  updates the targets the section shows.

<a id="slack-inbox-files"></a>
### Files and the archive

- `~/.brigadir/slack-inbox/`: `mentions.jsonl` (each message that counts, normalized: ts, channel, author, text, thread,
  kind, whether the person answered after it; appended, a change appends the new state; rewritten whole when old states
  are most of it), `conversations.jsonl` (per conversation key: the agent's result and the newest message it saw, `Done`
  at which message, `Snooze` until, the last opening, the suggestion, the to-do made; the same append rule),
  `days/<yyyy-mm-dd>.json` (the person's own messages of the day and its summary), `weeks/<yyyy>-W<ww>.json`,
  `people.json` (names, 24 h; avatars are initials on the palette), `state.json` (the last event, the last searched
  and opened days, the threads the person wrote in, their user groups, the VIPs).
- **A month, then the archive**: conversations, days and weeks older than 30 days leave the folders, `Days` and
  `Weeks` and go to `In the archive`, one row per month, read-only; they do not count in the pill. To-dos made from
  them stay.

<a id="later"></a>
## Later

- Due dates on to-dos (a deadline apart from a reminder); an archive of lists.
- Reminders to paired phones by Web Push.
- Mentions from other sources (GitHub reviews, Linear).
