# Task window

The task window is everything right of the sidebar while a task (or a project's main tree) is open: one 48 px title strip with the toolbar, and a body of up to three columns — the chat, the work area and the panel (`Files · Changes · PR`). All of its surface state belongs to the task, survives switching tasks and projects, and is written to disk per task. Columns never collapse or switch layout because the window got narrow; they give way to their minimums and then the body scrolls sideways.

<a id="selection"></a>
## Selection and parallel work

- Agents always run in parallel; the window shows **one task at a time**. The sidebar is the only place that shows every agent's state, so its states and the `needs-you` queue must be exact (see [Sidebar](sidebar.md)).
- The unit of selection is `Project → Task`. Everything right of the sidebar follows it: chat, work area tabs, panel, the Files tree and the search scope. There is no "focused pane" concept.
- The title block always names the task and its repo, so a person never comments on the wrong task's code after switching.
- **Focus is never stolen.** An agent that needs the person changes its state to `needs-you`, joins the queue and notifies; it never switches the selection or raises the window. Navigation is the person's: `Next agent needing you` `⌘J`, `Previous agent needing you` `⇧⌘J`.
- Per-task state of the Changes panel (scroll, expanded files, comment drafts, threads) lives with the task, so switching back and forth loses nothing. Diff details: [Diff and review](diff-and-review.md).

<a id="layout-overview"></a>
## Structure

| Part | What it is | Spec |
| --- | --- | --- |
| Title strip | 48 px: title block, Commands, Agents, Search, `…`, Tools, Layout; the [voice strip](voice.md#voice-strip) floats in its free middle while a voice session is live | [below](#toolbar) |
| Chat column | transcript and composer (GUI) or the agent's CLI terminal | [Chat](chat.md), [Composer](composer.md) |
| Work area (`Work area`) | editor groups with file, diff, terminal, browser and simulator tabs | [Task window workspace](task-window-workspace.md), [Editor](editor.md) |
| Panel | `Files · Changes · PR`, one tab visible | [below](#panel) |

- `Two columns` / `Three columns` (`appearance.taskColumns`, default `three`): in three columns the chat is its own column; in two columns there is no chat column and the chat is the pinned first tab of the work area. The main tree has no chat and ignores the choice.
- The `Layout` switch (last in the toolbar) turns the chat, the work area and the panel on and off independently: `View ▸ Layout ▸ Chat ⌘1`, `Work area ⌘2`, `Panel ⌘3`, `Show all`, `Reset column widths`. It is the only visibility control for columns; there is no separate right-side toggle or editor toggle. Details, defaults and the empty state: [Task window workspace](task-window-workspace.md).
- A task without a remembered layout opens with `defaultTaskLayout` `{ chat: true, work: true, panel: false }`; a work area without tabs is hidden, so a new task shows the chat alone. The main tree opens with the work area and the panel (`firstTaskLayout(true)`) and has only those two switches.
- While the work area is hidden its switch shows the number of open tabs, with a dot when one is unsaved. Anything that puts a document on screen (a new tab, another active tab, a diff or file chosen as the surface) shows the work area first (`opensEditor`); closing a tab does not.
- **The window width never changes the layout.** Narrowing the window does not hide a column, collapse one to zero or switch two/three columns; see [Width rules](#width-rules).

<a id="hide-controls"></a>
### Controls that hide

- A control that hides a surface looks like close (`×`, the shared `close` glyph); a chevron is used only for a surface that collapses in the direction it points.
- When a column is hidden while it holds keyboard focus, focus moves to that column's switch in `Layout`; `Space` brings it back.

<a id="title-strip"></a>
## Title strip

- One strip per window, `--strip-h` = 48 px; no repeated app or conversation headers below it. The same token sizes the sidebar header, the project screen header, the title without a task, error placeholders, the client window and sheets that sit under the strip.
- Background `--strip-bg` (= `--win`). On Windows and Linux the OS caption buttons use the same color (`apply-appearance` reads `--strip-bg`; initial `initialChromeColors` `#ffffff` / `#1e1e1e`) and the overlay height `titleStripHeight` 48 in `main/window-chrome.ts`. macOS traffic lights sit at `trafficLightPosition {14, 16}`, centred in the strip.
- The strip is the window drag region (`-webkit-app-region: drag`); buttons are `no-drag`. Padding 14 px (the task toolbar 18 / 10, [Toolbar](#toolbar)); on Windows/Linux the right padding clears the OS controls (`--os-controls-right`).
- The project screen header shortens only the current user's home directory to `~` (`homeDirectory` comes with the workspace snapshot for display only; stored paths are unchanged); the project name is bold, the full path is the hover hint; paths outside home are not shortened.

<a id="toolbar"></a>
### Toolbar

Order, left to right:

| Item | Notes |
| --- | --- |
| Title block | `h1` task title, 13 / 600, `min-width` 70, ellipsis, 12 px clear of the buttons; 2 px under it the second line, 11 / 14 ([repo line](#repo-line)). Main tree: project name, then `main tree · <repo>` |
| Commands | project commands capsule (`ui/SegmentGroup`), [Search, menus and commands](search-menus-and-commands.md) |
| `Agents in work` | 4 px further from the capsule. `activity` glyph and count, a 28 px pill in `--fg`, 13 / 500. Someone waiting: a 6 px `--amber` dot at the glyph's top-right, ringed 1.5 px in `--strip-bg`; the button stays neutral; open: `accent-soft` / `accent`. Popup: [Tasks](tasks.md) |
| rule · `Search Everywhere` (`⇧⌘K`) · rule | 1 × 16 `--line` rules, 3 px off their neighbours; the first only when Commands or Agents show. Search is a 28 px circle in `--fg2` |
| `…` | only when a button left the toolbar ([narrow toolbar](#narrow-toolbar)) |
| Tools | `Task tools` menu, `⇧⌘I`, [Task window workspace](task-window-workspace.md) |
| `Layout` | three switches and `▾`, 4 px further from Tools |

- **Look** (canvas v4): 48 high on `--strip-bg`, a half-pixel `--hair` under it (`inset 0 -0.5px`) on the line of the sidebar strip's; 18 px before the title, 10 px after the last control, 4 px between controls. The header is a pill row, `data-pill` (tokens.css): its controls take half their height as the radius, so a button is a 28 px pill (radius 14) and a ghost icon button a circle; a ghost button with a caption (Agents, Tools) is `--fg` with 8 px sides and a `--fg3` chevron, a glyph alone `--fg2`. Hover is the shared ghost hover, pressed adds the press layer and scales to .97, open is `--accent-soft` / `--accent`.
- **Capsule** (`Controls` `.capsule`; Commands' `ui/SegmentGroup` and Layout's `Switches` are its two uses): the row's height + 2 (30 at M), a pill on `--cap` with `--cap-shadow` and 2 px sides; its parts are pills of the row's height − 2 (26), at least 30 wide, hover `--segment-hover`, pressed `--segment-press` and .96, open `--segment-press`, keyboard focus `--ring-soft`. The capsule is the row's one deliberate step over M: a raised frame round M parts.
- The toolbar carries no change counts: the task's `+N −M` lives on the sidebar card and in the composer environment; turn changes live in the turn footer and turn rail; "unreviewed" is the eye on the sidebar card.
- Captions of toolbar controls (command name, counts, segment labels) are weight 500 in every state, so a selected item never changes width. Menus and popovers opened from the toolbar keep their own weights.
- All controls in the toolbar row share the row size (`data-size`, M 28), see [Appearance](appearance.md).

<a id="repo-line"></a>
### Repo line (second line of the title)

`TaskRepoLine`: one repo chip, `+N ▾` when the task has more than one repo, `· <task state>`, then the task links chip (which shrinks before the repo chip). 18 px high, 5 px gaps, 11 px `--fg2`; the state is `--fg2`, its dot `--fg3`.

- **Chips** (`ui/HeaderChip`): an 18 px pill (radius 9) drawn inside a 24 px target, `--hover` under the pointer over the whole chip, keyboard focus `--ring-soft`; a chip that gives way clips inside its pill. A counter `+N` is 10.5 / 600 on `--tint` (`--tint2` on hover); a counter whose menu stays open (`+N ▾`'s repos, the links' pinned menu) is `--accent-soft` / `--accent`.
- **Repo chip:** 2 px out to the left of the title, sides 2 / 6. Project mark (`ui/ProjectMark` monogram in the project color on a 16 % tint, or the project image), main repo name (project root, else the task's first repo) 500 `--fg`, branch (`ui/BranchName`, middle-truncated) `--fg2` after a `--fg3` glyph, `↑N` / `↓N` in mono 10.5, lock of a repo held by another task, the task's open PR with its checks state. Hover covers the whole chip.
- **Links chip:** 3 px out to the left, sides 5 / 7, the task's name 500 `--fg`.
- **Click:** where the branch is the main tree's branch (main tree, task without isolation) it opens the branch picker ([Git](git.md)); in a worktree task it opens the repo actions (`Push`, `Checks`, `Open on GitHub`, `Create PR…`, `Open first change`), because the picker would switch the project's working tree, not the worktree.
- **`+N ▾` popover:** header `k/n` (repos in the task / repos of the project); repos outside the task are grey with `+` (`Add to the task`); an external folder without git shows `—` for the branch; an unavailable folder is a pale row with `Remove from the task…` disabled. A repo's PR counter stands in the popover row and in the panel root; a repo with the task's open PR shows that PR instead.
- Hit targets are at least 24 px high even where the visual pill is smaller (negative margins keep the row height).
- State words: `Queued`, `Preparing…`, `Working`, `Needs you`, `Done`, `Error`, `Interrupted`, `Rate limited`, `{agent} sign-in needed`, `Backlog`, `Completed task`, `in the archive`.
- The main tree opens from the project's sidebar menu, `Open main tree`; its repos and branches change through the panel roots. Default repos for new tasks are what the `New task` sheet remembers (`launchSettings.save`), see [Tasks](tasks.md).

<a id="toolbar-labels"></a>
### Toolbar labels setting

- `Settings ▸ Appearance`: `Icons only` (default) or `Icons and names`, key `toolbarLabels: 'icons' | 'labels'` in `settings.json`; a document without the field means `icons`. Applies immediately.
- With `labels` and a toolbar at least `headerLabelsMinimumWidth` (860 px) wide the strip gets `data-labels=true` and the title keeps `headerLabelsTitleMinimum` (180 px): buttons leave for `…` before the title drops under 180. Below 860 the setting has no effect; the stored choice is never changed by the width.
- A caption is whole or absent, never partially clipped and never ellipsised; icon-only buttons stay 28 px. The full name is always in the tooltip and accessible name.
- Commands also fold by an older width rule: `minimal` when labels show and the toolbar is under 860 + 160, `compact` under 620, else `full` (`commandsRule`); the narrower of this and the fit step wins (`narrower`).

<a id="narrow-toolbar"></a>
### Narrow toolbar and `…`

`renderer/toolbar-overflow.ts`. Only Commands and Agents can leave; the title, Search, Tools and Layout always stay.

| Step | Commands | Out |
| --- | --- | --- |
| 1 | full | — |
| 2 | compact (no name) | — |
| 3 | compact | Agents |
| 4 | minimal (state glyph and chevron) | Agents |
| 5 | — | Agents, Commands |

- The title shrinks to its minimum (70, or 180 with labels) before any step. Buttons that are absent (module off, no agents) take no step.
- The step is the first whose measured width fits (`fitToolbar`); every shown button is measured, a button that left keeps its last measure, unmeasured ones use `defaultToolbarWidths`. Only the step depends on the width, so there is no feedback loop.
- `…` (`more` glyph, a 28 px circle) appears only when something is out. Label `More · N`; when Agents are out and an agent needs the person it carries the Agents button's sign, a 6 px `--amber` dot on the glyph's corner, and the label `More · N · Needs you` (no sign while Agents are in the toolbar).
- Menu: shared `MenuPopover`, title `More`, 250 px, section `Toolbar`, rows in toolbar order with the same glyphs and shortcuts: `Commands`, `Agents in work` with its count (opens the agents popup from `…`).
- Keyboard: `Enter` / `Space` opens with focus on the first row; `↑ ↓ Home End` move; `Enter` / `Space` runs and closes; `Esc` or a click outside closes and focus returns to `…`, except rows that open their own surface. Hover covers the whole row.

<a id="panel"></a>
## Panel: Files · Changes · PR

- One panel, three tabs, exactly one visible; task state `panel: 'files' | 'changes' | 'prs'`, default `changes`. `PR` exists only with the Pull requests module; a stored `prs` with the module off shows Changes and returns with the module.
- **Tabs:** a `Segments` tablist capsule (row M 28) stretched over the panel width, 8 px from its top and sides, no line under it; each segment has a 12 px glyph and its name, `Changes` has the changed file count as a `--fg3` tail; every segment carries `data-panel-tab`. Keys `← → Home End` as in any `Segments`.
- **Open / hide:** `Show files` `⇧⌘E`, `Show changes` `⇧⌘D`, `Pull requests` `⇧⌘P` open the panel on that tab; the same key while the panel shows that tab hides it (`panelShortcut`). `Panel ⌘3` in `Layout` toggles it. `Esc` inside the panel hides it unless a nested control (search, popup, field) consumed it; focus then goes to the Panel switch.
- Background is the window color `--content`; a half-pixel `--line` is drawn over its left edge (no layout pixels). Every list of the panel (tree, changed files, commits, turns) runs its rows edge to edge: hover `--hover` over the whole row, the chosen row `--sel` under `--fg`, the keyboard ring `--ring-soft-in` inside the row.
- **Width:** `changesWidth`, 200–500, default 400; handle `Resize files panel`. On `Changes` the panel never goes narrower than its header on one line (`useHeaderMinimum`, measured while the panel is ≤ 360 px; past it the header scrolls sideways). On a narrow panel (< 300 px) the PR header uses short captions; accessible names stay full.
- **Refresh:** `Create snapshot and refresh changes` (refresh glyph) stands in the filter rows of Files and Changes and sends the `checkpoint` command; it is not in the toolbar.
- The Changes tab (Diff / History / Turns modes, base chip, roots, commit strip) is specified in [Diff and review](diff-and-review.md) and [Git](git.md); the PR tab in [Pull requests and CI](pull-requests-and-ci.md).
- Diffs open as work-area tabs, not inside the panel; opening the file from a diff opens a neighbouring tab instead of replacing the diff. The same tab engine serves both column choices.

<a id="detached-panel"></a>
### Panel tab in a separate window

Each panel tab can move to a window of its own, so Files, Changes and PR can sit beside the task window or on another display.

- **Button.** The last control of each tab's header row is `Open in a separate window` (glyph `window-out`, an S icon button of the row): in Files after `Show ignored files`, in Changes after the mode's last control (in every mode, not while the header is the search field), in PR after `Open on GitHub` of the list and of an open pull request. The same row in the separate window has `Return to the main window` in its place. The remote window and the phone have neither (`remote: 'forbidden'`).
- **One window per tab,** up to three. A tab is in its window or in the panel, never both. `Open in a separate window` on a tab that is already out shows its window.
- **The window follows the task window.** It shows the task (or the main tree) the main window shows; choosing another task switches it too. With no task on screen (project screen, notes, Todo, …) it shows `No task is open`. It never shows another task than the main window.
- **The window.** Title `{tab} — {task}`; a 48 px title strip with the task's title block (title and repo, [title strip](#title-strip)) and nothing else; the body is the tab's content as in the panel. Minimum 320 × 360. The same frame per platform as the main window ([window frame](architecture-and-platform.md#window-frame)), the same theme, accent and language.
- **What stays in the panel.** The tab's segment stays; its content is a placeholder (`ui/PanelEmpty`): `Opened in a separate window`, buttons `Show window` (raises and focuses it) and `Return here`. With every tab out the panel still opens and shows the placeholder of its tab.
- **Where things open.** What a tab shows opens in its own window, beside its list: Files opens a file in its editor, Changes a diff or a commit file, PR a PR file or the PR overview. This holds for whatever inside the window opens a diff: a list row, `View changes` of a quick question, a file of a History commit. What belongs to the main window opens there without raising it, and the focus stays in the separate window: a turn (the chat), and a file for the editor — `Open in editor` from a diff, a file link in a PR description or comment (the main window's editor, or the Files window when the file is open there). An action that opens a dialog (commit, conflicts, editor settings, `Start review` and `Review with an agent…` of a pull request, the quick task of a main tree's conflict after a stopped pull) raises the main window, since the dialog is there. Code handed to the agent from the window's editor or a diff (`Ask the agent`, a review comment) goes to the main window's composer; the draft in the separate window is cleared only when the main window answers that the composer took it, and stays after a dropped or failed hand-over.
- **Viewer of the Changes and PR windows.** The list is a 280 px column on the left (all of the window while nothing is open), wider when the Changes header row needs it, as the panel's [narrow minimum](diff-and-review.md#changes-header) does, so `Return to the main window` is never cut; with something open beside it its edge drags ([resize handle](#resize-handles), `Resize the list`) from 200 px to the window less 360 px, and the width stays in the window's memory, as in the Files window and the viewer on the right, under a strip of its tabs (`ui/TabStrip` look: `±` for a diff, the file icon with `#421` for a PR file or `@a1b2c3d` for a commit file, the PR glyph for `Overview · #421`). The viewer is the work area's own: the diff with its modes, review comments, `Why did this change?` and revert; the PR file with its threads, drafts and the way back (to the overview from a summary link, to the file and line a definition was opened from); the PR overview, whose `Hand to the agent` goes to the PR's task, as in the main window. A PR file clicked while another is still opening replaces that one's tab, as in the main window. The row of the shown file is pressed in the list. A tab closes with its × or a middle click. The tabs live in the window's memory for each task, as the Files window's do; a commit or PR file tab keeps only what it shows, its diff sits in the work area's cache of four and is read again when the tab is shown after it left. The main window's diff tabs stay as they are: the same diff may be open in both.
- **Editor of the Files window.** Files opens a file in its own window, so the editor gets the room of that window (every separate window first opens at 1000 × 760): the tree is a 280 px column on the left (all of the window while no file is open) and the editor on the right, under a strip of its file tabs (`ui/TabStrip` look: file icon, name, the unsaved dot in the ×'s place). It is the task window's editor ([editor](editor.md)) with its keys, find, code intelligence and saving; the editor groups, the Chat tab and tool tabs stay in the main window. A tab closes with its × or a middle click; closing one with unsaved changes asks `Discard changes` / `Keep editing`. The tabs live in the window's memory for each task: switching the task in the main window and back finds them again, a restart does not.
- **One file, one window.** A file is edited in one window at a time. A file the main window has open opens there, and the main window comes to the front; a file the Files window has open, opened from the main window by any way into the editor (tree, `Open in editor`, search, a file link, `Go to Definition`), shows the Files window and its tab. The Files window opens a file only after the main window granted it: the main window answers whether the file is open there and, when not, counts it as the Files window's at once. The grants and the main window's own opens are ordered in the main window, so two opens at the same moment never give a file an editor in both windows.
- **Unsaved changes on close.** Closing the Files window, `Return to the main window` or `Return here` with unsaved files asks `Discard changes` / `Keep editing` over that window, listing them. Closing the main window asks once for the files of every window, as its own close does; quitting asks over the Files window too. `Keep editing` keeps the window, and the app when it was quitting; the separate windows that closed on the quit's way open again. `Show window` of a tab that is out without a window opens it. However the Files window closes, the files open in it close with it, those without changes and those of other tasks included, so another task on the same checkout can edit them.
- **One owner.** The main window owns the task's state: its changes, timeline and session reads, `surface.json`, the chosen file and change range. The separate window receives them from the main window through main and sends its actions back; it reads only what its own tab shows (file tree, pull requests, history, turns — the session records only while the Turns mode is shown), which the main window then does not read. The PR threads already handed to the agent come from the main window too, so the separate window does not pick them again. The tab's own view state (folded roots, filter, scroll, PR list filters) lives in the separate window's memory and is not written to `surface.json`.
- **Stale actions.** Every action of the separate window names the task and the generation of the main window's place it was made for — the place shown when the person acted, not when the action left: an answer that comes after the place changed (a row menu, a read) is dropped in the separate window. The main window drops an action made for a task it no longer shows. The place is the task and the main tree: a renamed task (by the person or the agent's title) is the same place under the same generation, so the window keeps its state and the actions sent meanwhile. On a new place the separate window drops its reads in flight for the previous task. Handing a PR to the agent (`Fix with the agent`, a review, threads) waits for the main window's answer (`reply`): the review closes only when it went, and a dropped or failed hand-over says so in the separate window.
- **Start.** A new or restored window subscribes first, then reads main's last place and data snapshot, so it never waits for a change to show the task.
- **Return.** `Return to the main window`, `Return here` or closing the window puts the tab back in the panel and shows it there.
- **Kept.** Which tabs are out and each window's size and place are stored as `panels` in `surface-layout.json`. Closing the main window closes the separate windows; they open again with it and after a restart. A window off every connected display goes to the primary one.
- **Menus and keys.** While a separate window has focus, the Edit menu and Find act in it, and with the focus in its editor so do the Editor menu's commands (Save, Format, Go to Definition, …); other commands go to the main window. `Esc` in the separate window does not hide anything.
- **Remote control.** A separate window is this machine's window, as the main one is: while a paired device controls the machine, it is under the same cover as the main window ([remote access](remote-access-and-mobile.md#architecture)), with `Take back` and `Disconnect <device>`, and nothing in it can be used. Someone working in a separate window counts as present at this machine, as in the main window.

<a id="files-tree"></a>
## Files tree

The project tree is not a plain folder tree: a project is several git roots (root, submodules, ignored nested repos, worktrees, external folders), see [Projects](projects-and-board.md).

<a id="files-roots"></a>
### Roots

- Each repo of the task is a **root row** of the same list (`PanelRepoRoot`), scrolling with the files; its children are read under `root` (the project root) or `scope:<id>` (`repoFolder`). A nested repo is shown only as its own root, never also as a folder inside its parent. An external folder is a root too.
- A task whose folder is no repo gets a plain root first: the project name and `—` for the branch, no actions.
- Roots collapse with their chevron, a click or `← / →`; the collapsed state is remembered in the task state, separately for Files and Changes.
- `Add folder…` is the last row (tasks only, not the main tree).
- A root row (`ui/RepoRoot`) runs across the panel, 7 / 12 / 7 / 10 px, 4 px under the row above: a 16 px `--fg3` chevron (pointing right when folded), the name 13 / 600 and `+N −M` mono 11 at the end; `…` stands after the counts on hover, focus or while open and takes no room at rest. The second line, 16 px and 22 px in, is the branch 11 `--fg3` and its marks at the end. A repo outside the task has its name 500 `--fg2` and `+`.
- A row that is a scope boundary shows its kind (`sub` submodule, `⑂` worktree, `⧉` separate repo) and its branch with the branch glyph as 16 px `--tint` tags, mono 10 `--fg2`, radius 5, the branch at most 150 px.

<a id="files-visibility"></a>
### Listing and visibility

- Lazy: children are read on expand and cached; expanded folders are re-listed every 3 s; an unchanged listing keeps the old rows. Heavy folders are never scanned until opened.
- `.gitignore` of the nearest repository is honoured (`check-ignore` once per repository per level), but **known scopes and their ancestors are always visible**, even when the parent repo ignores them.
- `Show ignored files` / `Hide ignored files` (eye button, `aria-pressed`) and the footer `Ignored files are hidden · Show` (`Ignored files are shown · Hide`) list the rest of ignored entries; `.git` and `.brigadir` are never listed.
- A folder lists at most 5000 children; past it the tree says `Not all files are shown.` on an `--amber-soft` band (radius 9, 12 `--fg`, a warning triangle in `--amber`). `No results` of the filter is a 40 px line, 12.5 `--fg3`.
- The foot is 36 px under a half-pixel `--hair`, 11.5 `--fg3`, 14 px in, `Show` / `Hide` an S accent ghost button.
- Git status is read with `GIT_OPTIONAL_LOCKS=0` and never touches the index. Domain row type `FileEntry` (`id`, `name`, `path`, `kind: 'directory' | 'file' | 'unavailable'`, `ignored`, `status`, `scopeName`, `scopeKind`); all tree IPC arguments are typed and checked in main.
- A task whose worktree was removed shows `Worktree removed` with a note that the files return when the task continues (`ui/PanelEmpty`: a 16 px `--fg3` glyph, the title 13 / 600 `--fg2`, the note 12 / 17 `--fg3`, centred).

<a id="files-look"></a>
### Row look

- Row 26 px (`--control-h-s` + 2) across the panel, text 13 / 400, no radius, 16 px per level, 14 px inset, a 12 px disclosure column with a 10 px `--fg3` chevron, 16 px icon, 12 px from the right edge. Hover `--hover` over the whole row; selection `--sel` under `--fg` (the icon keeps its colours); keyboard focus a 2 px soft accent ring inside the row.
- Indent guides: a half-pixel `--line` under every open folder, 1 px `--fg3` for the folder holding the selection; drawn over the rows, no layout space.
- **Icons by name** (`core/file-kinds.ts`, names win over extensions): `ts mts cts` TS badge; `js mjs cjs` JS badge; `tsx jsx` React; `json jsonc json5` `{}`; `md mdx` `M↓`; `Dockerfile*`, `.dockerignore` whale; `.git*`; `.env*`; `*rc`, `.editorconfig`, `.buckconfig`; `yml yaml toml`; images (`png jpg jpeg gif webp svg ico icns`); `sh bash zsh` `>_`; `*.lock`, `pnpm-lock.yaml`, `package-lock.json`, `bun.lockb` lock; everything else grey lines. Folders: outline in `--fg2`, the same open or closed; `node_modules` in `--ft-lib`. Colors are semantic `--ft-*` tokens with light and dark values, independent of the accent; a selected row inverts the badge.
- **Git status colors the name:** modified `--amber`, renamed `--accent`, added and untracked `--green`, deleted `--red` and struck through, conflict `--red`; a folder takes the color of changed descendants; ignored names `--tree-ignored`. A changed file also ends with its letter `M A D R U C` (`fileStatusLetters`, `ui/StatusLetter`: mono 10 / 700 in the same colour, a 14 px column), the state name in its tooltip; the state is in the row's `aria-description`.
- The filter row is the panel's 44 px header (8 px in on the left, 6 on the right, a half-pixel `--hair` under it, controls of size S): magnifier inside the `--tint` field (8 px in), the Find key hint 11 `--fg3` inside on the right, then refresh and the eye 2 px after the field.

<a id="files-interaction"></a>
### Interaction

- Click selects; double-click or `Enter` opens the file in the work area; `↑ ↓ Home End` move; `→` opens a folder or steps in, `←` closes or steps out; typing letters jumps by name (750 ms typeahead). Keyboard moves in the virtual list restore focus once the target row mounts.
- The editor's Find key focuses the filter while the tree has focus. The filter searches the bounded project index (`searchFiles`), not only expanded folders; results show paths with the same icons; `Esc` clears it; a skeleton shows while searching, then `No results`.
- Selection, filter, show-ignored, expanded folders and scroll position are parked per task.
- **Drag** a file or folder into the GUI composer or the CLI terminal: it adds the same immutable text attachment with an explicit file/directory reference as `To composer`; the drag carries only an opaque id and the task's own `TaskKey`; main resolves the path; an unsaved buffer is never passed off as the saved file. In the CLI the reference goes through the hook context queue.
- **Context menu** (native, `files:menu`): `Open in editor` (files only), `New file…`, `To composer`, `Open terminal here`, `Copy relative path`, `Copy absolute path`, `Reveal in Finder` (`Show in file manager` off macOS), —, `Delete…` ([Delete](#files-delete)). Main resolves the registered id and checks `safePath` on every action; the terminal starts through the task host in the file's folder (or the selected folder), the host re-checks the project-relative cwd and refuses symlinks and service folders; no shell `cd` interpolation; the agent's cwd is unchanged.

<a id="files-delete"></a>
### Delete

- **Entry points:** `Delete…` in the tree's context menu; `File ▸ Delete…` with `⌘⌫` on macOS and `Delete` on Windows and Linux, active while the focus is on a file or folder row of the tree; `Delete` (forward delete) on a selected row on macOS too. Repo roots and unavailable rows have neither.
- **Confirmation** (`files:delete`, a native warning dialog): `Delete {name}?`, detail `The file goes to the Trash.` or `The folder and everything in it go to the Trash.`, buttons `Cancel` (default) and `Delete`.
- The file or folder goes to the system Trash (`shell.trashItem`), never `rm`. Main resolves the registered id and checks `safePath`; it refuses the task root, a repo root (a folder with its own `.git`), anything inside `.git` or `.brigadir`, and a read-only file outside the project.
- A checkpoint follows, so the tree and Changes show the deletion at once; the deleted file is an ordinary Git deletion. A failure shows the toast `Could not delete «{name}».`
- Selection moves to the next row (or the previous one at the end of a folder) and the tree keeps focus.

<a id="surface-state"></a>
## Surface state belongs to the task

**Rule.** What a task shows is the task's: returning to a task shows it exactly as it was left; a new task starts clean and inherits nothing.

| Belongs to the task (`TaskState`) | App-wide |
| --- | --- |
| editor groups, tabs and active tab; tool tabs | `taskColumns` (two / three columns) |
| `chatShown`, `workShown`, `panelShown`; `panel` tab and Changes mode | `sidebarWidth`, `browserWidth`, `simulatorWidth` |
| transcript scroll, Files tree state, Changes scroll and drafts | review modal widths, `composerCapsuleCompact`, `sidebarSection` |
| `widths` override of `chatWidth`, `changesWidth`, `consoleHeight` | defaults for those three widths |

- **Parking, not rebuilding.** Each task's store lives in memory keyed `projectId/id`; returning reuses the same instance, so editor buffers, pages and terminals never die. The 5 most recently opened tasks are kept; a task with a composer draft, attachments, a review or comment draft, or an unsaved or saving buffer is never evicted. An evicted task first writes its surface, then its browser views are discarded, its consoles closed and its editor files released.
- On return the transcript is re-read from the journal, which stays the single source of truth (no "already applied" counter).
- **On disk:** each task's `surface.json` (written 500 ms after a change to a persisted field, and at once before the window closes): `editorGroups`, `documents`, `activeDocument`, `chatShown`, `workShown`, `panelShown`, `panel`, `changesView`, `toolPlace`, `bottomUnderChat`, `chatTab`, `widths`, `changeRange`, `terminalRestored`, `commitDiffs`. Reopening and hot exit: [Task window workspace](task-window-workspace.md).
- Dragging a width sets both the task's override and the default in `surface-layout.json`; `Reset column widths` restores the defaults and clears the task's overrides.

<a id="width-rules"></a>
## Width rules

| Key (`layoutLimits`, `core/layout.ts`) | Range | Default |
| --- | --- | --- |
| `chatWidth` | 380–8000 | 420 |
| `changesWidth` | 200–500 | 400 |
| `consoleHeight` (bottom group) | 120–600 | 260 |
| `sidebarWidth` | 220–480 | 280 |
| `browserWidth` | 420–8000 | 460 |
| `simulatorWidth` | 360–800 | 460 |
| `reviewFilesWidth` / `reviewColumnWidth` | 180–480 / 280–600 | 220 / 340 |
| `noteChatWidth` ([note chat](notifications-slack-notes-and-schedules.md#note-chat)) | 300–8000 | 352 |

8000 only rejects a broken file; the real ceiling is the window. `isSurfaceLayout` validates the file; an unreadable one falls back to `defaultSurfaceLayout`.

- **Minimums:** chat 380 (`chatMinimum`), work area 400 (`workAreaMinimum`), panel 200 or its Changes header (above). Hidden columns weigh nothing.
- **Chat ceiling** (`chatCeiling`): task body width − (400 + 1) − (open panel at its wished width, at least its header minimum, + 1), never below 380. The panel counts at its wish, not as drawn, so dragging the chat narrows only the work area and stops at its 400.
- **A saved width is a wish.** It is drawn clamped to the space available and stays unchanged on disk; when room returns, the width returns.
- **Handles work from the drawn width:** drag start, `aria-valuenow`, `aria-valuemax`, `End` and arrows start from what is visible, so there is no dead zone past the ceiling.
- **Narrow window, three columns:** the chat and the panel give way proportionally to their widths, each down to its minimum, before anything scrolls; the work area keeps its 400. Only when even the minimums do not fit does the task body scroll horizontally (`.body[data-columns='3']`, `overflow-x: auto`). No column collapses to zero and the layout never switches.

<a id="resize-handles"></a>
### Resize handles and column borders

- `ui/ResizeHandle` is the one accessible separator for every column and the bottom group: pointer drag plus arrows, `Home` (minimum) and `End` (maximum). The width is saved when the drag or key change ends (`onCommit`), not on every pointer move; main writes only the bounded numbers to `surface-layout.json`.
- The handle has **zero width in the layout**. Between columns only the column's own line shows — a half-pixel `--line` drawn over its left edge, taking no layout pixels; every column to the right of a neighbour carries it (in three columns the work area beside the chat too), and the bottom group under the chat carries the same line over its top edge.
- Its grab zone lies over both neighbours, 4 px each side, cursor `col-resize` / `row-resize`. Over the native browser view only the DOM side catches events.
- A 2 px `--accent` line shows exactly on the border on hover and keyboard focus only.
- **Rule for new chrome:** a service element (handle, divider, drop zone, scrollbar) takes no layout pixels and has no background; if it must be visible, it is drawn over the content and only while interacting.

<a id="tab-strips"></a>
### Tab strips

- Tab strips (work-area groups, PR files, console tabs) have no visible scrollbar (`scrollbar-width: none`, `::-webkit-scrollbar { display: none }`): Chromium cannot make the overlay scrollbar click-through, and it covered the close buttons.
- Scrolling stays: trackpad horizontally; a vertical mouse wheel over an overflowing strip scrolls it sideways (`useTabStrip`); a non-overflowing strip does not capture the wheel.
- The active tab (new, clicked, or chosen with `⌥⌘← / →`) slides into view at the nearest edge; only the strip scrolls, never its ancestors. With `fade` the strip marks hidden edges (`data-fade="start" | "end" | "both"`) with a gradient.

<a id="window-menu"></a>
## Window and File menu

- `File ▸ Open a project…` `⌘O`, `Recent projects`, `Close task` `⇧⌘W` are always available, so a project can be switched at any time.
- `Recent projects` keeps up to 20 canonical paths in `recent-projects.json`. Reopening a known path returns the existing project id (no duplicate project). A missing folder keeps its history entry; the person can pick another folder in the native picker. `Clear recent projects` clears only the history. The menu is rebuilt through Electron's public API.
- On macOS the menu lives on without a window: after the window closes, a global command opens a new window and is delivered once the renderer subscribes; task-context commands of the previous task are unavailable.

<a id="later"></a>
## Later

- Toolbar indicator `N ✎` of unsent review comments beside the Layout switch (hidden at zero).
- Rename and delete in the Files tree context menu (destructive operations over a working agent need their own conflict rules).
- Icons for formats beyond the current set (css, html, swift, kotlin, python…).
- Files tree marker "touched by this task's agent", separate from git status, from attribution.
- An explicit separate "Working tree" view of changes that predate the task.
- A draggable width of the tree column in the Files window; diffs of Changes and PR opened in their own window.

<a id="non-goals"></a>
## Non-goals

- Automatic layout changes on resize (hiding the panel or work area, switching two/three columns, collapsing a column to zero).
- Several tasks visible side by side; one task window shows one task.
- Change counts or other state-driven variable-width items in the toolbar: the toolbar's geometry changes only from the person's explicit settings.
- An eager scan of the whole project to list one folder; `git status` that updates the index.
