# Appearance, design system and UI text

This file covers how Brigadir looks and talks: theme, accent, fonts and text sizes, the design tokens in `renderer/tokens.css`, the shared controls in `renderer/ui/`, and the rules for interface text in English and Ukrainian. The design system is one set of tokens and one component per look. Every control takes its size from one scale, its states from one set of rules, and its colors from semantic tokens, so a new surface gets hover, focus, theme and motion without its own CSS.

Related: the Settings window and its tabs in [Settings, modules and onboarding](settings-modules-and-onboarding.md); the terminal's own theme, font weight and scroll speed in [Terminal](terminal-and-cli-agents.md); code themes and syntax font styles in [Editor code intelligence](editor-code-intelligence.md); shortcuts and native menus in [Search, shortcuts, menus and project commands](search-menus-and-commands.md); the platform layer (window frame, `nativeTheme`, data directory) in [Architecture and platform](architecture-and-platform.md).

<a id="theme"></a>
## Theme

| Setting | Values | Default | Applied |
| --- | --- | --- | --- |
| `appearance` | `system`, `light`, `dark` | `system` | at once |

- The row is `Settings ▸ Appearance ▸ Appearance ▸ Theme` (`System` / `Light` / `Dark`, a `Popup`).
- Main sets `nativeTheme.themeSource = settings.appearance`. `system` follows the OS live: `nativeTheme` `updated` republishes the appearance to every window. A published appearance is the newest: a workspace read that began before it does not put its older reading back.
- The renderer sets `data-theme="light|dark"` on `<html>` (`useApplyAppearance` in `renderer/apply-appearance.ts`). All tokens switch on that attribute. On Windows and Linux the same hook pushes the strip colour and `--fg` to the OS caption buttons after every theme or accent change.
- `appearance`, `accent` and `editor.codeTheme` are independent fields. A code theme recolours only syntax tokens of the editor and the diff, so adding a code theme never needs a settings migration.
- High contrast: `@media (prefers-contrast: more)` darkens or lightens the filled warning and danger colours and syntax comments, strengthens the half-pixel edges (`--line`, `--line2`) and makes the popover glass `--pop` opaque. Components do nothing extra.
- Every surface follows the theme: the terminal gets its palette from tokens and repaints on a theme or font change, without restarting the PTY.

<a id="design-tokens"></a>
## Design tokens

Colours exist only as semantic tokens in `renderer/tokens.css` (reference values: [design tokens](../design-tokens.md)). Features never hardcode a colour, radius or shadow. A token block is defined for `:root` (light), `:root[data-theme='dark']`, and for `[data-palette='light'|'dark']`, so the Kit can show both themes side by side.

<a id="core-palette"></a>
### Core palette

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| `--win` / `--content` / `--tb` | `#ffffff` | `#1e1e1e` | window, content surface and its toolbar |
| `--sb` / `--sb-glass` | `#f2f2f5` / `rgba(242,242,245,.96)` | `#262628` / `rgba(38,38,40,.96)` | sidebar, opaque and glass |
| `--card` / `--field` | `#ffffff` | `#2a2a2c` / `#1e1e1e` | cards, dialogs; focused field |
| `--pop` | `rgba(255,255,255,.88)` | `rgba(48,48,50,.90)` | glass of popovers, menus, toasts and confirmations |
| `--glass` / `--glass-c` | `rgba(240,240,243,.76)` / `rgba(255,255,255,.80)` | `rgba(50,50,54,.66)` / `rgba(46,46,48,.82)` | glass strips and the deck / the composer island (`-solid` without blur) |
| `--cap` | `#ffffff` | white .07 | toolbar capsule |
| `--sep` | `#dcdcde` | `#3a3a3c` | separators, card edges |
| `--hair` | black .08 | white .08 | hairline inside a surface |
| `--line` / `--line2` | black .10 / .24 | white .10 / .30 | half-pixel edge of a popover, menu separator / outline of a radio, checkbox, neutral outline button |
| `--fg` / `--fg2` / `--fg3` | black .86 / .58 / .45 | white .90 / .60 / .44 | text levels |
| `--tint` / `--tint2` | black .05 / .09 | white .07 / .12 | soft fill / pressed, counters |
| `--hover` | black .045 | white .055 | neutral hover overlay |
| `--segment-hover` / `--segment-press` | black .045 / .09 | white .055 / .12 | hover and press layers on controls (the `--hover` and `--tint2` steps) |
| `--solid-hover` | white .12 | white .12 | hover layer on a solid accent, amber or red fill |
| `--segment-on` | `#ffffff` | `rgba(255,255,255,.17)` | chosen segment and a raised `Popup` (a layer in dark, so it stays lighter than the track on any surface) |
| `--bubble` / `--hunk` | black .05 / .03 | white .08 / .035 | the person's message bubble / a diff block's ground |
| `--amber` / `--red` / `--green` | `#a35200` / `#d70015` / `#1a7f37` | `#ff9f0a` / `#ff453a` / `#32d74b` | status colours |
| `--code` | black .04 | white .05 | code block surface |
| `--term` | `#ffffff` | `#1e1e1e` | terminal and image-viewer surface — the window's own tone |
| `--tray` | `--win` 70 % | black .22 | lighter tray inside a card |
| `--knob` / `--knob-shadow` | `#ffffff`, `0 1px 2px` black .25 | the same | switch knob, on or off |
| `--shadow` | black .18 | black .45 | base of all shadows |

Other tokens:

- Filled warning and danger keep ≥ 4.5 : 1 in both themes and in high contrast:

  | Token | Light | Dark | HC light | HC dark |
  | --- | --- | --- | --- | --- |
  | `--amber-fill` | `#a35200` | `#ff9f0a` | `#8a4600` | `#ffb340` |
  | `--on-amber` | `#ffffff` | `rgba(0,0,0,.85)` | `#ffffff` | `rgba(0,0,0,.85)` |
  | `--red-fill` | `#d70015` | `#d4322a` | `#b3000f` | `#b52a22` |
  | `--on-red` | `#ffffff` | `#ffffff` | `#ffffff` | `#ffffff` |

  Soft warning and danger text is `color-mix(in srgb, var(--amber|--red) 72%, var(--fg))`.
- Shadows: `--pop-shadow` (a half-pixel rim, `0 18px 48px -12px`) lifts every surface over the window, and `--shadow-menu` (menus and popovers), `--shadow-modal` (modals and sheets) and `--shadow-float` (toasts and floating panels) all point to it. `--card-shadow` (also `--lift`) is a card in the log or a floating card; `--comp-shadow` the composer island and the find bar; `--glass-shadow` a glass strip; `--cap-shadow` the toolbar capsule.
- `--modal-scrim` is `rgba(0,0,0,.42)` in both themes.
- `--ring-soft` is a 2 px ring of `--accent` at 55 %. It is the keyboard focus of a pill, or of a row that lights up whole. `--ring-soft-in` draws it inside a row that runs edge to edge (the panel's lists), so neighbours never cover it.
- `--strip-h: 48px` is the window's top strip (sidebar header, task toolbar, project header, caption-button overlay). There is no other literal for it.
- Project dots (`--project-0…8`), project icon colours (`--icon-*`), avatars, file-type colours and diff colours are fixed palettes. They never follow the accent and never use the status red, amber or the selection blue.

<a id="accent"></a>
## Accent

`Settings ▸ Appearance ▸ Appearance ▸ Accent` sits right under `Theme`.

- `settings.accent`: `'system' | 'blue' | 'indigo' | 'purple' | 'pink' | 'teal' | 'yellow' | 'graphite'`. The default is `'system'`. A file without the field reads as `'system'`. Red, orange and green are not offered: they already mean "needs you", `+N` / Approve and failure / delete.
- Picker (`ui/AccentPicker`): eight swatches in a `radiogroup`, with one Tab stop. Arrows and Home/End change the choice. Each swatch is a 26 × 26 round button with an 18 px dot, 4 px apart. The chosen swatch has a 2 px ring in its own colour behind a 2 px gap of `--win`. `system` is a conic gradient with an `--fg2` ring. There is no caption: the colour name is the tooltip and the accessible name. A choice applies at once. Fast arrow presses queue behind the current `settings.json` write, and a failed write restores the saved colour and shows the error.
- Main sends `Appearance.accentColor` next to the OS accent `Appearance.accent` (8-hex). The renderer sets `data-accent` on `<html>`. Named accents come from `tokens.css`. Only `system` sets `--accent` inline from the OS colour.

Accent tokens:

| Token | Meaning |
| --- | --- |
| `--accent` | text, lines, borders, small marks on a surface (links, spinner, unread dot, selected border, focus ring) |
| `--accent-fill` | fills that carry `--selfg`: primary button, switch on, checked radio/checkbox, active menu item, keyboard-chosen row |
| `--selfg` | text and marks on `--accent-fill` |
| `--accent-soft` | `--accent-fill` mixed at 14 % light / 20 % dark (18 % / 20 % for yellow); always computed, never a static value |
| `--sel` | `--accent` at 13 % / 24 %: a selected row or card in a list, under `--fg` |
| `--accent-text` | small accent text on `--card`, 22 % lighter in dark |

| Accent | Light `--accent` / fill | Dark | `--selfg` |
| --- | --- | --- | --- |
| blue | `#0064e1` | `#0a84ff` | white |
| indigo | `#5856d6` | `#7d7aff` | white |
| purple | `#9a3fc8` | `#bf5af2` | white |
| pink | `#d0357a` | `#ee4f94` | white |
| teal | `#0a7d93` | `#40c8e0` | white light, `rgba(0,0,0,.85)` dark |
| yellow | `#946d00` / fill `#f5bd00` | `#f8c500` | `rgba(0,0,0,.85)` |
| graphite | `#6e6e73` | `#8a8a8f` | white |

- Yellow is the helmet colour of the app icon. In light it has two values, because yellow text on white is unreadable (1.9 : 1) while a yellow fill under dark text reads at 11 : 1.
- `system`: `--selfg` is white while white keeps ≥ 3 : 1 on the OS colour, otherwise dark (`accentFillNeedsDarkText`, `data-accent-text="dark"`).
- The switch knob stays `--knob` white on any fill. The checkbox tick and the radio dot use `--selfg`.
- A yellow selected card is told apart from the amber "needs you" card by its border and lighter fill. Light theme gives the smallest difference.

<a id="fonts"></a>
## Fonts

<a id="bundled-fonts"></a>
### Bundled Geist

- The app ships Geist and Geist Mono (variable woff2 from the `geist` npm package ≥ 1.8, SIL OFL 1.1; the licence sits next to the files in `renderer/fonts/`). It is the same font on every OS. `font-display: block`.
- The window waits for both faces before the first render (`loadBundledFonts`, 1.5 s ceiling), because the terminal and diff measure their cell on a canvas once.
- `family: null` in `interfaceFont` and in `typography.*` means Geist / Geist Mono. The OS font is its own picker entry, `System font` / `System mono`, stored as `system-ui` / `ui-monospace`. A family chosen earlier stays chosen. An installed copy of Geist is not listed twice.
- `--ui-family` is the interface font (Geist, then the system stack). `--mono-family` (Geist Mono, then `ui-monospace`) is the interface's own mono: paths, branches, hashes, counters, code in the chat. The code surfaces have their own `--terminal-family`, `--diff-family` and `--editor-family`.

<a id="font-catalog"></a>
### Installed font catalog

- macOS: a small Objective-C helper (`native/fonts.m`, CoreText/AppKit) runs with `--watch`. It lists every family with `mono` and `boxDrawing` flags and reports changes to the font registry.
- Linux: `fc-list` (spacing 100 or 90 marks mono; emoji fonts excluded), plus a box-drawing charset query.
- Windows: no catalog. The pickers offer the bundled and system fonts.
- Code surfaces list only `mono` families. The interface lists all of them. Font popups have search (`Search fonts`, `No fonts match`).
- Nothing else is bundled. Nerd Fonts and others come from the installed list.
- A family that is missing at startup falls back to the system font. The choice on disk stays, and a one-time notice names it: `Unavailable fonts: {fonts}. Using the system font.` The row also shows `This font is unavailable. Using the system font.` / `… Using system mono.`
- A mono family without full box-drawing coverage shows `This font does not include every box-drawing character.` under its card. This is a warning, not a block.

<a id="code-typography"></a>
### Code surfaces

`settings.typography`: `{terminal, diff, editor}`, each `{family: string | null, size, lineHeight, ligatures}`.

| Surface | Size | Line height | Ligatures |
| --- | --- | --- | --- |
| terminal | 13 | 1.0 (fixed) | none, no switch |
| diff | 12 | 1.6 (19 px) | on |
| editor | 12 | 1.6 (19 px) | on |

- Range: size 8–24 px (integers), line height 1.0–2.0 in steps of 0.1. Line height in px is `round(size × lineHeight)`. The terminal is validated to stay 1.0 without ligatures, because xterm draws cell by cell and its WebGL renderer cannot draw ligatures.
- Ligatures are Geist Mono's Stylistic Set 11 (`font-feature-settings: "ss11"`, `--*-features`). Other fonts ignore the set. Code blocks in the chat follow the editor's switch.
- The diff is one point smaller than the editor on purpose: side-by-side doubles the content per line.
- `View ▸ Increase font size` / `Decrease font size` / `Reset font size` (⌘+ / ⌘− / ⌘0) change only the focused surface.
- Changes apply live, without losing editor history or restarting the PTY. Old settings get the defaults on read.

<a id="interface-font"></a>
### Interface font and size

`Settings ▸ Appearance ▸ Interface`: `Font` (any family, with search; `System font` entry) and `Size` (stepper 8–24, default 13).

- `settings.interfaceFont`: `{family: string | null, size: 8…24}`, default `{family: null, size: 13}`.
- Only text scales. Every CSS font size is a token `--text-N` = `N px × --ui-scale`, with `--ui-scale` = size / 13. Icons, paddings, control and row heights do not change. A module never writes a raw `font-size` in px.
- Fixed-height rows get tight at large sizes. At 24 the task title touches the 48 px toolbar. This is a known limit.
- Window zoom (`setZoomFactor`) is not used: it would scale icons and code surfaces and break native browser bounds.

<a id="chat-text-size"></a>
### Chat text size

`Settings ▸ Appearance ▸ Chat ▸ Size` (after `Interface`, findable in Search Everywhere): a stepper with a 0.5 step and a range of 8–24.

- `settings.chatFont`: `{size: number | null}`. `null` (the default) follows the interface: 13.5 × interface size / 13. The stepper then shows that value. Changing it stores an own value, and a ghost button `Match interface` puts back `null`.
- N is the reply body size (`--text-chat`, 13.5 at design size). `--chat-scale` = N / 13.5 is set on `:root`. Under `[data-chat-text]` (the conversation in the column and in the Chat tab, Quick ask), `--ui-scale` becomes `--chat-scale`, so every `--text-*` and control font in the transcript, composer and rows above it scales. Body line heights scale with it.
- Popovers opened from the chat, the sidebar, toolbar, tabs, panel and modals keep the interface size.
- The intro's `Text size` sets the interface size and resets `chatFont.size` to `null`.

<a id="settings-form"></a>
## Settings form look

Every Settings tab except `Templates` uses the same parts (`SettingsSection`, `SettingsRow` in `renderer/SettingsForm.tsx`):

- a section title (13 / 600 `--fg`, 7 px above the card), then a `--tint` card of radius 10 whose rows are split by half-pixel `--line` separators 12 px from its sides, then an optional line under the card (12 / 16 `--fg3`, 8 px under it; amber for a warning);
- a row is 40 px or more, 8 / 12 px in, text 13 / 16 at row size S (`data-size="s"`): the label on the left, the control at the right end, a hint under the label in 11.5 / 15 `--fg3`. A row with a line beside its control (`text`: a switch's sentence, a provider's status) puts the label in a 150 px column, the line and its hint after it, the control still at the right end;
- radio options (`Task layout`, `Toolbar labels`) are rows of the same card: the 16 px radio, an optional 18 px glyph (accent when chosen), the title 13 / 18 (500 when chosen) and its description in 11.5 `--fg3`, 10 / 12 px in;
- popups are as wide as their value (at most 280), their menu never narrower than 200; numbers use the one `Stepper` at the row size, a unit after it in 12 `--fg2`; controls on the card are raised (`--segment-on` with its shadow), the agent capsule of `Helper agent` and `Customize per action` too;
- no static explanations. Under a control or a card there are only statuses, errors and warnings, and warnings are amber.

`ui/Controls` `Stepper` is the only number field: the value in a raised field (`--segment-on`, 44 px or more, 8 px in), then − and + (26 px each) in one raised capsule split by a half-pixel `--line`, 6 px apart. Typed digits stay a draft until Enter or blur, so a partial "1" of "16" is never clamped or saved. Arrow keys and the ▲▼ buttons act at once. Esc cancels the draft without closing the dialog.

<a id="i18n"></a>
## Languages

- Two UI languages: `en` and `uk`. `settings.language`: `'system' | 'en' | 'uk'`, default `system` (`settingsLocale` picks from the OS locale).
- `Settings ▸ Language ▸ Interface language` is a dropdown: `Follow system` / `Українська` / `English`. A dropdown, not radios, because more languages will come.
- The language applies after a restart, because native menus, context menus and message boxes are built in main once. After a change the tab shows `The language will change after restart.` and `Restart`. A remote device does not get the button. Restart waits for pending writes and goes through the unsaved-files guard, and a cancelled close cancels the restart. Restart is cheap: task hosts are detached and agents keep running.
- All visible text goes through the catalog in `packages/core/src/messages.ts`: `t(locale, key)`. The `uk` table is keyed by English text. The `english` table holds visible English where it differs from the key (for example `'Retry (turn)'` → `Retry`), so keys and stored fields never change for a new label.
- Ukrainian plurals always have four forms (`one`, `few`, `many`, `other`) through `Intl.PluralRules('uk')`, for example `draftCount`, `commitsAhead`. Numbers and dates go through `Intl` formatters.
- Not translated: terminal output, diff content, branch names, paths, logs. Git and CLI terms stay as they are or in their usual transliteration (`commit`/«коміт», `diff`, `hunk`, `branch`, `submodule`, `worktree`, `push`, `rebase`, `PR`, `repo`). The UI frame is localised, not the terms.
- The UI language and the agent protocol language are independent. Prompts and review framing that the app writes are always English. Text the person types is sent as is.
- Ukrainian strings run 15–30 % longer: no fixed widths on buttons, sidebar labels or segments.

<a id="ui-text-style"></a>
## UI text style

The rules live in [the UI copy guide](../ui-copy.md) (style) and [the glossary](../glossary.md) (terms in both languages). Read both before writing visible text.

- Short names and direct descriptions of what a function does, with the same meaning in UK and EN. Shared UI never ties a function to the Mac. Platform names appear only in platform actions.
- English follows applicable ASD-STE100: one word per meaning, active voice, present tense, imperative for actions, one action per sentence, no idioms, noun chains of 3 words or fewer, warnings before instructions. Git terms count as STE Technical Names. Natural short button phrases without articles are fine (`Open file`).
- Ukrainian uses a plain spoken register: no officialese, no verbal nouns, no passive. Buttons are infinitives («Надіслати» for `Send`), headings are nouns («Налаштування» for `Settings`). No exclamation marks or diminutives. One term per concept.
- Consequences, conditions and warnings are never shortened until their meaning is lost.

<a id="no-newbie-explanations"></a>
### No explanations of the obvious

- Empty states, tooltips and captions do not retell the obvious: what the agent "sees" or "can do", that Undo exists, how a visible button works, where an attachment goes. When such text goes, its markup (`<p>`, `<small>`, `title`, `footnote`, `note`) goes too, with no leftover gap.
- What stays: consequences (lost edits, GitHub, limits, rights), errors, and a next step the person really needs, cut to the point («Зміни зникнуть.» for `Changes will be lost.`, «Модель задачі не змінюється.» for `The task's model does not change.`). Setup steps for the phone stay.
- Identical texts share one key (`No matches`, `Optional`, `View only`, `Select a branch`, `Could not write the summary.`). Unused keys are deleted. `ChoiceButton` takes an optional `description`, and the intro `Section` an optional `sub`.

<a id="generate-actions"></a>
### Generate actions

- Every button that runs a one-shot agent call and puts the text into a field for editing is `ui/GenerateButton`: the `generate` glyph (a four-point spark, 12 px, `currentColor`) and the verb `Generate`. While busy, a `Spinner` replaces the glyph. A pencil means "I edit it myself" and is not used for these buttons.
- Labels: `Generate message`, `Generate the title and description` (visible EN `Generate title and description`), `Generating…`, `Generate again`, `Generate a summary`, `Generate from the drafts`, `Generate missing`. Every new agent-written text uses the same glyph and verb. A plain `Try again` / `Retry` stays for retries where the agent writes nothing (network, `gh`).
- The glyph is not accented. The helmet glyph means foreman and crew, not any agent call.

<a id="evolution-redesign"></a>
## Visual direction "Evolution"

The look builds on one system: the layout, `tokens.css`, `ui/` components and `ui/Glyph.tsx` glyphs. The direction sets details and token values on top of it. Some blocks keep their own established look: the Files tree with `ui/FileIcon`, the layout `Switches`, the diff with word marks and two number columns.

Where each part of the direction is specified:

| Part | File |
| --- | --- |
| Geist fonts, token values, `sel`, Kit | this file |
| Project icon (Lucide, picked by the agent) | [Projects](projects-and-board.md) |
| Quota rings, crew card, branch names, sidebar remote button | [Sidebar](sidebar.md) |
| Composer glass island, capsule, placeholder hints | [Composer](composer.md) |
| Chat spacing, quiet tool rows, code blocks, diff blocks in replies | [Chat](chat.md) |
| Editor tabs, change map, floating find | [Editor](editor.md) |
| Code selection, review footer | [Diff and review](diff-and-review.md) |
| Toolbar, Repos in the task header | [Task window](task-window.md) |
| Commit and conflicts dialogs | [Git](git.md) |
| PR review modal, New PR, PR row menu | [Pull requests and CI](pull-requests-and-ci.md) |
| Helper agent, per-action agents | [Agents and providers](agents-and-providers.md) |

Token values of this direction are the canvas v4 palette ([palette](#core-palette)): light `--fg` .86, `--fg2` .58, `--fg3` .45, `--hover` .045; dark `--fg` .90, `--fg2` .60, `--fg3` .44; `--sel` soft accent; `--tint2` for press and counters; glass `--pop` for everything that floats.

<a id="selection-tones"></a>
### Selection tones

- `--sel` (soft accent under `--fg`): a selected row or card in a list, such as the sidebar task or a Search Everywhere result.
- `--accent-fill` under `--selfg` (solid): the selected file in the Files tree, the selected template in `Settings ▸ Templates`, a menu item under the pointer, a row chosen by keyboard. A solid fill means "list focus / keyboard choice".

<a id="kit"></a>
### Kit

`View ▸ Kit` (⇧⌘2; `Workspace` is ⇧⌘1) opens the `#kit` route (`renderer/Kit.tsx`). It shows the real components in light and dark columns side by side (`[data-palette]`):

- hover, press and focus states are drawn by the components' own styles: in `#kit`, `:hover`, `:active`, `:focus-visible` and `:focus-within` selectors also match `[data-kit-state]`;
- menus and popovers are the real `ui/Popover` and `MenuItem` in static form (`PopoverFrame`);
- containers such as `ModalDialog` (`divided`, large), `ListCard`, `OptionCard`, `Toast`, `Banner`, `NoticeChip` and `ConfirmDialog` with a hash chip;
- every token, the radii 4/12/14, the text sizes, `--chat-scale` and the three shadows.

The Kit holds no copies of components.

<a id="control-scale"></a>
## Control size scale

One size sets the height, padding, radius, font, icon, gap, box and switch of every control: `Button`, `IconButton`, `Popup`, `select`, `TextInput`, `TextArea`, `Stepper`, `Segments`, `Switch`, `Choice`, `Chip`, `Field`.

| Size | Height | Pad X | Radius | Font | Icon | Gap | Checkbox/radio | Switch | Segment radius |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| S | 24 | 10 | 7 | `--text-12` | 14 | 6 | 14 | 30×18 | 6 |
| M (default) | 28 | 14 | 8 | `--text-13` | 16 | 6 | 16 | 34×20 | 7 |
| L | 32 | 16 | 9 | `--text-13` | 16 | 6 | 18 | 40×24 | 7 |
| XL | 40 | 18 | 10 | `--text-14` | 18 | 8 | 20 | 48×28 | 8 |

- Tokens: `--control-h-*`, `--control-px-*`, `--control-r-*`, `--control-fs-*`, `--control-icon-*`, `--control-gap-*`, `--control-box-*`, `--control-sw-w-*` / `-h-*`, `--control-seg-r-*`. `data-size="s|m|l|xl"` on a control or on a group publishes the working set `--c-h`, `--c-px`, `--c-r`, `--c-fs`, `--c-ic`, `--c-gap`, `--c-box`, `--c-sw-w`, `--c-sw-h`, `--c-seg-r`. No size means M.
- No control has a local `height`, `min-height`, `padding`, `border-radius` or `font-size` outside these tokens. There is no global `button { min-height }`.
- Where sizes go: S for actions in list rows (Files tree, tabs, sidebar, terminal, PR rows), Settings rows, counters and clickable chips. M for window, Diff and browser toolbars, the composer footer and its Send, dialogs, panel headers and sheet footers. L for text fields outside a button row (Search Everywhere, task name, commit message). XL for big intro buttons and `ChoiceButton`.
- API: `Button` `size?: 's'|'m'|'l'|'xl'`, `appearance?`, `variant?`, `disclosure?`, `opensPopover?`. `IconButton` adds `shape?: 'square'|'auto'` (square `h × h` by default; `auto` only for a chevron with caption or a glyph with counter), `hint`, `dot`, `dotAt`, `lost`. There is no `small` prop.
- A ghost `IconButton` S is a circle (`--c-ghost-r`); from M up it keeps the size radius.

<a id="touch-targets"></a>
### Minimum target

- Every clickable control, hover area included, is at least 24 × 24 (`--control-min-target`). A glyph may be 14–16 px, but the button around it is not. If a row is shorter than the target, the row grows. There is no invisible hit zone.
- Exceptions: inline links inside running text (`FileLinks`, Markdown links, `ui/WebLink`) keep the text line height and carry `data-allow-small`. The turn rail marks are a scrubber, not separate targets.
- `Controls.test.tsx` checks that each size gives its token height, that the default is M, that no height is under 24, and that `small` does not exist.

<a id="appearance-variants"></a>
### Appearance and variant

`appearance`: `primary`, `neutral` (default), `warning`, `danger`, published as `--ap`, `--ap-fg`, `--ap-text`, `--ap-soft`, `--ap-line`. `variant` defaults to `solid` for primary and `soft` for the rest.

| Variant | Rest | Hover / press |
| --- | --- | --- |
| `solid` | fill `--ap` (neutral: `--fg` on `--win`), text `--ap-fg` (`--selfg`, `--on-amber`, `--on-red`), 500 | a light `--solid-hover` layer / `--segment-press` layer |
| `soft` | soft fill (`--accent-soft`, `--amber-soft`, `--red-soft` = red 12 %, `--tint`), text in the appearance colour (`--accent`, `--amber`, `--red`, `--fg`); 500 except neutral | `--segment-hover` / `--segment-press` layers |
| `ghost` | no fill, text in the appearance colour (neutral `--fg2`) | soft fill; press adds `--segment-hover` |
| `outline` | no fill, 1 px inset edge in `--ap-line` at 45 % and text in `--ap-line`, 500; neutral: `--fg` on a `--line2` edge | becomes solid (`--ap` under `--ap-fg`); press adds `--segment-press` |

`outline` is for a destructive action that must not shout at rest (Archive's `Delete`).

<a id="control-states"></a>
### States

| State | Rule |
| --- | --- |
| Hover | a layer over the control's own fill (`background-image`), never a replacement; the fill never disappears |
| Pressed | the next step: `--segment-press` layer; no `scale` |
| Focus-visible | 2 px `--accent` outline, offset 2 (fields: 2 px `--accent` inset) |
| Disabled | `opacity: .4` (`--control-disabled`) and `pointer-events: none`; no own colours |
| Selected (`aria-pressed`, `aria-checked`, `aria-selected`, `data-selected`) | `--accent-soft` fill, `--accent` text |
| Opens a popover (`opensPopover`) | open is pressed and neutral (`--tint2` over the `--tint` hover), not selected |
| Disclosure (`disclosure`) | open keeps the rest look; only the chevron turns |

<a id="fields"></a>
### Fields

- `select`, `TextInput`, `TextArea`, `Stepper` and `Field`: a `--tint` fill without a border, and a `--segment-hover` hover layer. Focus is a 2 px `--accent` inset ring on `--field`. `data-invalid` / `aria-invalid` is a 1 px `--red` inset ring, and the error text stays text. Focus never changes the field size.
- `Popup` is a raised button: `--segment-on` with `--segment-on-shadow`, a `--fg3` chevron, the `--hover` layer under the pointer; open and keyboard focus add `--ring-soft` around it. A `chip` popup (the composer's) has no fill: hover `--hover`, open `--tint2`. A `ghost` popup has no fill: hover `--hover`, open `--accent-soft` under `--accent`.
- `Stepper`: the value in its own `--tint` field (48 wide, 100 for a text value), then − and + (24 each) in one `--tint` capsule, 6 apart; focus rings the value only.
- A composite field (composer, comment draft) lights its outer container. The inner input adds no second ring. `textarea` resize is off.
- The xterm hidden textarea, code text and web page fields in the built-in browser are not styled.

<a id="clear-field"></a>
### Clear button in search fields

`ui/ClearField`: every search or filter field shows a `×` (`Clear the field`) at its end while it has text. Clicking it clears the text and keeps focus in the field (a panel search that closes on blur stays open). Escape keeps its own meaning. An empty field has no button, and its hint (`⌘F` in the Files filter) comes back.

- Look: a 16 px circle in `--fg3` with an `×` in the field colour; hover and focus `--fg2`, press `--fg`. It sits inside the field, after the text and before any counter.
- Used in: sidebar task filter, Files filter, `ui/PanelSearch` (Changes and PR panels), Search Everywhere, text-search mask, Archive, keymap search, branch searches (branch picker, merge, searchable `Popup`), font pickers, and the in-view `⌘F` search.
- The native `::-webkit-search-cancel-button` is not used: it exists only for `type="search"` and does not follow tokens.

<a id="segments"></a>
### Segments

- `Segments`: the container has the size height and an inner padding of 2; its radius is the segment radius + 2 (9 at M). The track is `--tint`. The chosen segment, and its sliding indicator, is `--segment-on` with `--segment-on-shadow`, its text `--fg` 500. In dark, `--segment-on` is a white 17 % layer, so the choice reads on any surface. Hover of an unchosen segment is `--segment-hover`.
- Tab-style segments (`data-tabs`, accent) and underlined tabs (`data-underline`) keep their own selected look.
- Labelled panel segments in the toolbar (Files / Changes / PR) use normal segment padding, not `iconOnly`.
- The whole `Segments`, indicator and SVG children included, is `-webkit-app-region: no-drag`. `pointer-events: none` does not remove an element from Electron's native drag regions.

<a id="one-row-one-height"></a>
## One row, one height

- Controls side by side in one row (button, icon button, `Esc`, field, dropdown, segments, stepper) have one height: the row's size on the [scale](#control-scale).
- The row declares the size (`data-size` on the header, toolbar or footer). Controls in it set none. When a row grows (text became a field, a button appeared), all its controls follow.
- `PopupClose` has no size of its own. In a row with `data-size` it takes the row's size (sheet header and Search Everywhere L 32, Archive and crew editor M 28). In a header with only a title it is S 24. The composer options menu header declares M.
- The composer action row is M with Send M 28. A deliberate mixed row is marked `data-row-mixed` and its reason written in the spec.
- A pill row (`data-pill`, the task toolbar) keeps its size and takes half the control height as the radius: 28 px pills, round ghost icon buttons. Its capsule (Commands, Layout) is the row's height + 2 round parts of the row's height − 2 ([Task window](task-window.md#toolbar)).
- Text fields measure by their wrapper, not the inner `input`.

<a id="one-look-one-component"></a>
## One look, one component

- An element that looks the same everywhere (button, split button, menu with header and Esc, card, chip, list row, counter, empty state, loading state) is one component in `renderer/ui/`.
- Before writing a new control, look for an existing one in `ui/` and extend a similar one with a prop. Feature CSS sets placement only (margins, place in a row), never the control's look.
- A second copy of the same look is moved into `ui/` in the same change.
- Examples of shared components: `Controls` (`Button`, `IconButton`, `SplitButton`, `ChoiceButton`, `Popup`, `Segments`, `Switch`, `Stepper`, `Chip`, `Field`), `Input`, `Popover`, `PopupClose`, `ModalDialog`, `ConfirmDialog`, `DocumentDialog`, `ClearField`, `GenerateButton`, `Loading`, `ChangeCounts` (`+N −M` with tooltip, used everywhere), `NoticeChip`, `Banner`, `Toast`, `ListCard`, `OptionCard`, `SpotBadges`, `ReadOnlyDetails` (a collapsed read-only text with a turning chevron and `· read-only`: the rules of a role's rights and a template's instructions).
- `Popup` menus use `ui/Popover`'s look (glass `--pop`, radius 12, padding 6, `--pop-shadow`, item 0 8 with radius r − 1, a `--tint` search field 36 on top of a long list), so all menus look the same. <a id="popup-list-room"></a>A `Popup` list opens towards the side with room, flips to the other edge of its trigger when it is wider than the room, and scrolls itself. A scrolling surface around the trigger never cuts it: the list leaves the scroller and is bounded by the next box that clips without scrolling (a sheet, a dialog, the window). A pinned list does not follow its trigger: it closes when a scroll or a window resize moves the trigger. `Chip` with `warning` uses the `NoticeChip` look, so there is one amber pill.
- `ChatCard` is the log's card: `--card`, radius 14, `--card-shadow`, no frame; a 44 px head (glyph, title 13 / 600, hint 12 `--fg2`), the body 14 px in, a 48 px foot under a `--hair` line with its note in 11.5 `--fg3`; chips 24 px pills on `--tint`. A card that waits for the person rings in amber (`--card-wait-shadow`) with an `--amber-soft` head. The plan for approval and the question and permission cards wear the same frame. The crew's plan card and the hire card are `ChatCard` with a flush body (sections edge to edge under hairlines), the helmet in `--fg` and the crew at the head's right end.
- `FoldStrip` is a decided card folded in the log: a 40 px row in a 12 px `--line` frame, the glyph (green when approved), the title 12.5 / 600, 11.5 `--fg3` notes, the time 11 tabular `--fg3` and a chevron in a 16 px slot; the whole row hovers in `--hover`, its body unfolds under a hairline. The agent's plan, the crew's plan, the hire and the passed design review fold into it.
- `Popup` with `filled`: a chip on `--tint` (12 px, `--tint2` on hover, the accent's soft fill while open — the crew plan's agent chip), or a field popup on `--tint` instead of the raised fill (radius 8, 12.5, an accent ring while open — the new-task sheet's rail and the crew editor's inspector).

<a id="split-button"></a>
### Split button

`ui/SplitButton` (`Controls.tsx`) is one capsule with the size radius. The main action and the second part are split by a 1 px line (`--line`; on a fill, the text colour at 30 %). The second part is a chevron 26 wide at M (h − 2, never under 24) with `aria-haspopup="menu"`, or a square glyph for a variant of the same action. Hover and press light the whole capsule, and the focus ring goes round the capsule. An open menu keeps the chevron pressed. Without a second part it is a plain button. The menu comes in the `menu` prop, anchored to the capsule.

<a id="popover"></a>
## Popover, menus and Esc

<a id="popover-shell"></a>
### `ui/Popover`

`Popover` is the shell of every popover that hangs on a button:

- It sits in the top layer (`popover`), placed from the anchor and flipping to the side with room, 8 px from the window edge. A popover beside its anchor (`side="right"`, 12 px away) flips to the anchor's left when the window has no room on the right. It animates in and out (`usePresence`). In the DOM it sits where its button is, so it resets inherited text (`white-space`, weight, size).
- Look: glass `--pop` (blur 30, saturate 180 %; `--card` without blur under «Reduce transparency»), radius 12, padding 6 (0 6 6 under a header), `--pop-shadow` with its half-pixel rim, no border. Content sits 14 px from the edge (6 + 8), like the title and menu rows. Sizes `s`, `m`, `l`.
- Header (`PopupHeader`): 36 high, title 12/600 `--fg`, a 12 `--fg3` note, and `Esc`. Props: `title`, `note` (grey caption after the title, for example `Worktree · from main`), `heading` + `headerSize` (controls instead of the title, at the row size), `headerExtra`.
- Body: scrolls under a fixed header. `overflow="visible"` is for a body that holds its own dropdown (a `Popup`), where Esc closes only that list.
- Focus props: `initialFocus`, `focusOnOpen={false}` (a notice that opens by itself), and `returnFocus` (when the popover is placed by a wider block than its trigger).
- `closeOnScroll`: a scroll under it closes a menu, while a dialog popover follows its anchor.
- `arrow`, `closeOnFocusOut`: for hover popovers.
- `role`: `dialog` or `menu`.

`useDismiss` is the one close logic:

- Esc on `document` in the capture phase closes only the topmost open popover, before any dialog under it.
- A press outside the anchor and the popover closes it, and so does a scroll under it (see above). Reasons: `escape`, `outside`, `select`, `tab`, `scroll`, `close`.
- Focus returns to the anchor after Esc, after a choice or after the Esc button, unless the choice moved focus itself (a field, a confirm row). A click elsewhere does not take focus.

<a id="menus"></a>
### Menus

`MenuPopover`, `MenuList`, `MenuItem`, `MenuSection`, `MenuSeparator`, `MenuInfo` build menus on the shell:

- `role=menu`. ↑/↓ wrap around, Home/End jump, Tab closes. On open, focus goes to the first item, or to the chosen one in a choice menu.
- Item kinds: action, `menuitemradio` / check (a 12 px `--fg2` tick on the left; the column exists only when the menu has a choice), icon in a 16 px `--fg2` column, second line 11 `--fg2` (row XL 40), shortcut 12 `--fg3`, counter 11 `--fg3`, disabled with its 11 `--fg3` reason under it, danger in `--red`. A section is a 24 px 11/600 `--fg3` line; a separator a half-pixel `--line` 8 from the sides.
- Rows are M 28 with radius 7 (r − 1), 9 px between glyph and text. Hover and keyboard focus are one fill, `--accent-fill` under `--selfg`, never two at once. Items have no focus ring.
- A popup of rows with their own buttons (project commands) uses `Popover`, not a menu.
- Context menus on list rows stay native (`Menu.popup`); see [Menus](search-menus-and-commands.md).

<a id="hover-popovers"></a>
### Hover popovers

`useHoverPopover` (context meter, subscription limits):

- Hovering, or focusing by keyboard, opens a preview, and a click pins it.
- The pointer has 120 ms to cross to the popover, which closes 120 ms after the pointer leaves unless pinned. Focus coming back after Esc does not reopen it.
- These popovers have an `arrow` on the edge facing the button, centred on it, and close when focus moves outside (`closeOnFocusOut`). They still have a header with Esc.

<a id="popup-close"></a>
### Esc in every modal header

- Every modal surface (popover, launch sheet, confirmation dialog, settings, search) has `ui/PopupClose` in its header. It is the text `Esc`, 11/500 `--fg3`, on a transparent background, with no border or shadow at rest; hover is a `--tint` fill under `--fg`, the radius one step under the row's (6 at S, 7 at M), padding 0 6 (0 8 from M up), with the shared motion and the keyboard focus ring.
- Its accessible name is the localised `Close`, with the tooltip `Close (Esc)` and `aria-keyshortcuts="Escape"`. A click and Escape both close the surface and return focus.
- On the phone (`touch`) it is a × in a 44 px target with a 28 px tint circle.
- Footer actions with meaning (Cancel, Delete, Save) stay as they are. OS dialogs stay native.
- Every open `dialog` and `:popover-open` element is `-webkit-app-region: no-drag`, so macOS does not take clicks on an `Esc` that overlaps the toolbar's drag region.

<a id="focus-ring"></a>
## Focus ring

- The `:focus-visible` ring is drawn only on controls: buttons, `a[href]`, inputs, `textarea`, `select`, `summary`, editable regions, and roles `button`, `link`, `tab`, `option`, `radio`, `checkbox`, `switch`, `menuitem*`, `treeitem`, `row`, `gridcell`, `slider`, `separator`, `combobox`, `spinbutton`.
- Containers (scrollers, the log, lists, a popup `listbox`, panel roots) still take focus for keyboard scrolling and focus return, but draw no ring.
- The rule is global in `tokens.css` under `:where(...)` (zero specificity), so a module's own `:focus-visible` (simulator screen, project cards) wins.
- Why: Chromium makes every scroller without focusable children focusable, and a programmatic `focus()` after a key press also turns on `:focus-visible`.
- A row that lights up whole and pills use `--ring-soft`. `[data-focused-row]` is a 2 px inset accent outline on `--accent-soft`.

<a id="hover"></a>
## Hover

- Every interactive element has a hover state (and pressed and selected, where it has them). The hover covers the same area as the active or selected state: if the whole row is selected, the whole row is hovered (name, second line, empty space). Nested buttons sit on top with their own hover.
- Sections leave no empty padding under their last row: the row fill reaches the separator.
- The default button hover is `background-image: linear-gradient(var(--segment-hover), …)` on top of the button's own fill (`button:hover` in `tokens.css`), and press uses `--segment-press`. A module's own `.x:hover { background: … }` (specificity 0,2,0) replaces it whole. A plain `background` in the global rule would beat a module's single class and make filled buttons see-through, which is why the layer is a `background-image`.
- `tests/button-hover.spec.ts` checks that a visible, enabled, filled button keeps its fill under the pointer.

<a id="motion"></a>
## Motion

Motion explains a change: where something came from, that a press was heard, that a state changed. How often a person sees a thing decides whether it moves at all.

| Token | Value | Use |
| --- | --- | --- |
| `--motion-fast` | 120 ms | colour and opacity on hover and state |
| `--motion-nudge` | 120 ms | small movement: press scale, chevron turn |
| `--motion-enter-time` | 180 ms | fades in and out |
| `--motion-travel` | 240 ms | movement and height: rises, slides, disclosures |
| `--motion-flash` | 900 ms | a one-off highlight that fades out (a line jumped to, a changed mode) |
| `--motion-hold` | 2 s | hold to confirm |
| `--motion-spin` | 0.9 s | one spinner turn |
| `--motion-ease` | `cubic-bezier(0.23, 1, 0.32, 1)` | enter, exit, reveal |
| `--motion-ease-move` | `cubic-bezier(0.77, 0, 0.175, 1)` | something already on screen moves (segment indicator, switch knob, sidebar reorder) |
| `--motion-enter` / `--motion-reveal` / `--motion-fade` | rise 6 px / clip reveal / fade | entrances |

<a id="motion-frequency"></a>
- **Frequency.** What starts from the keyboard or happens many times an hour does not animate: Search Everywhere, find in a panel (`⌘F`), the `@` and `/` menu, a segment changed with arrow keys, file tree navigation, hiding the sidebar, switching tasks and projects (panels do not fade in when they remount, and selection fills snap). Pointer controls seen all day only change colour over `--motion-fast`.
- **Easing.** Enter and exit use `--motion-ease`, movement on screen `--motion-ease-move`, colour `ease`, constant progress `linear`. No `ease-in`, no curves outside the tokens, no `transition: all`. JS reads the tokens through `ui/motion.ts`.
- **Duration.** Nothing runs longer than 300 ms except toasts and the sidebar attention wave (400 ms `ease`), the needs-you ring, highlights (`--motion-flash`), hold to confirm and spinners. The intro, seen once on first run, may take longer beats, an overshoot and a stagger.
- **Nothing grows from nothing.** An entrance starts at scale 0.9–0.97 with opacity 0, never at scale 0. Popovers and menus scale from 0.97 on the side of their anchor (`transform-origin` points at the trigger) and rise 4–6 px. Dialogs stay centred.
- **Press.** `Button` and `IconButton` scale to 0.97 while pressed (`--motion-nudge`). A split button presses as a whole; a disabled button does not move.
<a id="hold-to-confirm"></a>
- **Hold to confirm.** `Button` with `hold` runs a destructive action without a dialog only after a hold: while the pointer, Space or Enter is held, a fill sweeps across the button over `--motion-hold` (`clip-path`, linear), and the action runs when it is full. Releasing early snaps the fill back over `--motion-nudge`. The accessible name starts with `Hold to`, and the tooltip says the same.
- **Interruptible.** Actions run at once and never wait for an animation. Anything that can repeat quickly (toasts, toggles, highlights) uses transitions, not keyframes, so a repeat continues from the current state.
- **Cheap properties.** Animate `transform`, `translate`, `scale`, `opacity` and `clip-path`. Height animates only in disclosures. Progress fills grow by `clip-path` (an inset from the right that keeps the round end). `width`, `top`, `left`, `inset` and margins are not animated.
- **Disclosures.** Every `<details>` opens through one rule in `tokens.css`: height and opacity over `--motion-travel` (`::details-content` with `interpolate-size`). Grid-row reveals (`grid-template-rows: 0fr → 1fr`) follow the same timing. Chevrons turn over `--motion-nudge`.
- **Dialogs.** `dialog` fades and rises 8 px with `@starting-style` and `allow-discrete` for exit. That is its only entrance; `ModalDialog` adds none.
- **Toasts** enter from 6 px below and leave the same way, and the stack closes the gap over `--motion-travel` ([toasts](notifications-slack-notes-and-schedules.md#toasts)).
- **Spinners** are one keyframe, `brigadir-spin`, at `--motion-spin`.
- **Reduced motion** (`prefers-reduced-motion: reduce`) removes movement and keeps fades and colour: `--motion-travel` and `--motion-nudge` are 0, rises and reveals become a fade, scale and translate are off. Spinners slow to 2.4 s and never stop. Hold to confirm keeps its time.
- Not animated: code, native selection, scrolling, focus, native browser bounds, virtualised rows on scroll, streamed tokens, and everything under **Frequency**.

<a id="dialogs"></a>
## Dialogs

- `ui/ModalDialog` is the one modal shell: `--card`, radius 14, `--shadow-modal`, no border. A 48 header (8 10 8 18; optional Back, title 14/600, a 12 `--fg3` note after it on the same line, `headerExtra`, `Esc`) over a `--hair` line, a 13/18 body (16 18 18), and a 56 footer of actions (0 16 0 18) under a `--hair` line, without a fill. It defaults to 460 wide, 96 from the top, and puts focus on `initialFocus` and back on close. Options: `large` (24 from the window's edges on `--win`, a 48 header of M controls), `note`, `icon`, and `divided` (the title wraps in full with `Esc` on its first line, the body scrolls alone). `RenameTask` and `ui/DocumentDialog` use the divided form. No feature ships its own `<dialog>` with copied styles.
- Footer buttons are `Button` M soft. The scrim is `--modal-scrim`, and the shadow is `--shadow-modal`.
- `ui/ConfirmDialog` is for confirmations: the popover glass `--pop`, radius 14, `--pop-shadow`, 320 wide; a 44 header (title 13/600, wraps), a 12.5/18 body (0 16 10), a 12/16 `--red` error line, and an M footer (12 14 14) under a `--hair` line. While a save or action runs, Esc does not close and Cancel is disabled (Rename behaves the same while `Saving…`). A commit hash in its text is a chip (`.body code`: mono 11.5 on `--tint`, padding 1/4, radius 4). `ConflictsDialog`'s `.sha` uses the same look. File names in confirmation text are `<strong>`.
- Native message boxes all go through `main/client-ui.ts` with `noLink: true`, so on Windows custom buttons (`Delete task`, `Discard changes`, Ukrainian labels) stay buttons and do not become command links.
- Surfaces without their own design (attachment preview, network request detail) use the shared sheet geometry: header, scrolling body, footer, scrim. Dialogs never show options that do not work yet.
- A stale answer to an earlier request (for example a range pick) never overwrites a newer choice. Renderer and main both drop completions of superseded requests.
- Content previews: the image viewer centres its counter (12 `--fg2`), has a 16 px header on the right and pixel sizes at 11 `--fg3`, and reserves 46 px OS buttons on Windows. The picture has radius 5 and `--viewer-image-shadow`; the arrows are 40 circles on the card at 88 % with `--viewer-arrow-shadow`, 22 from the edges. Tiles are 44 px, radius 9, on `--tint` under a `--line2` hairline, with a 1 px accent frame on hover and 2 px on the current one; a missing image is a dashed tile, and one that is still loading a static `--tint2` placeholder, without flicker. The missing picture is a dashed `--line2` box of radius 10 on `--tint`. The document preview's text is 12.5/18 (14 18 16 in), code and the request line mono 12/18, headings 12/600 `--fg2`; `Response body was truncated.` is muted `--fg2` text.

<a id="loading"></a>
## Loading states

- Content that is loading never shows bare text such as "Loading…" in its place. A skeleton of the same shape stands there instead (`ui/Loading`):
  - lists, sidebar sections and data menus: `SkeletonRows` at the real row height;
  - boards (Tasks, Pull requests): `SkeletonBoard`, columns with headers and 2–3 `SkeletonCard`s at real card height;
  - cards, panels, PR Overview, diffs: `Skeleton` / `SkeletonText` bars in the layout of the real block.
- Text appears only where a long wait needs a reason (GitHub, a first index): a small `Spinner` plus a short label under the skeleton (`LoadingPlaceholder`, `LoadingStatus`), not instead of it. Inline actions show a `Spinner` in the control itself (`GenerateButton busy`).
- No flashing: a skeleton appears only after `LOADING_DELAY` = 150 ms (`useDelayed`, `Delayed`), and cached data shows at once. The pulse is quiet and stops with reduced motion.
- New shapes go into `ui/Loading`, not into a feature.

<a id="tooltips"></a>
## Tooltips

Tooltips are the OS tooltip (`title`). There is no custom tooltip component. `IconButton` uses `hint` (for example a name with its shortcut) as the tooltip and keeps `label` as the accessible name.

<a id="component-details"></a>
## Shared details

<a id="hairline"></a>
- Hairline: a separator drawn as its own element (a list rule, a menu separator, a tree guide) is `--hairline` thick: half a pixel on a Retina screen, 1 px on a 1× screen, where a half-pixel box rounds to nothing.
- `Switch`: the track `--tint2` with a half-pixel `--line` rim when off, `--accent-fill` when on; the knob `--knob` with `--knob-shadow` in both states.
- `Choice` (checkbox and radio): `--card` with a 1 px `--line2` ring (radius 4 for a box), `--accent-fill` when checked; a hovered label row darkens the ring to `--fg3`.
- `Chip`: S 24, a pill (radius 12), padding 0 10 0 8, 11 px on `--tint` under `--fg2`; hover `--tint2` under `--fg`; selected `--accent-soft` under `--accent`; a `fresh` one carries `--ring-soft`.
- `Badge`: a 20 px pill, 11/600, `--accent` on `--accent-soft` (warning: `--amber` on `--amber-soft`). `Tag`: 16 high, mono 9 on `--tint`, radius 4. The state tag `ui/Tag` (findings, design review rows, Slack items) is an 18-px capsule, radius 9, 10.5/500, its tone on that tone's soft fill (`--tint` and `--fg2` when neutral, `--fg3` when quiet).
- `ChoiceButton`: at least 44 high, padding 7 14, radius 8, title 13/500, the consequence 11 `--fg2` under it; danger keeps both lines `--red`.
- `ListCard`: a `--tint` card, radius 10, no border; rows 40 high (8 12), 12 apart inside, split by a half-pixel `--line` 12 from the sides; a row that toggles whole hovers `--hover` and presses `--tint2`; the second line 11.5 `--fg2`.
- `OptionCard`: `--tint`, radius 10, padding 10 12; hover the `--hover` layer; chosen `--accent-soft`; the title 13/500, the description 11.5 `--fg3`.

- Quota tile in the rail: ghost, hover `--tint`, open `--tint2` (`opensPopover`), like the bell and Remote beside it. Its popover has an `arrow` (see [Sidebar](sidebar.md)).
- The countdown in a limit card is 11 px `--fg2` with tabular figures and does not shrink.
- `Details` in the sign-in card is a disclosure: only the chevron changes. `Sign in…` in Settings, in the intro and in the chat card share one handler and one error toast, `The sign-in could not start.`
- Agent state text is built by one function in core. An install command shows on `--code` with a `--hair` inset edge, mono 11.

<a id="later"></a>
## Later

- Code ligatures in the terminal (needs an xterm ligatures addon; the WebGL renderer ignores `font-feature-settings`).

<a id="non-goals"></a>
## Non-goals

- Whole-window zoom (`setZoomFactor`) instead of the interface text size.
- A separate font family for the chat or for headings, and percentage scales. Every size is set in px.
- Bundling fonts other than Geist and Geist Mono (Nerd Fonts and others come from the installed list). SF Pro / SF Mono cannot be bundled and do not exist off macOS.
- Red, orange or green accents. The project dots do not follow the accent.
- Live language switching without a restart. A half-translated window (native menus and dialogs left in the old language) is worse than none.
- A custom tooltip component.
- A font preview line in Settings.
- Extra hit zones around small glyphs. The row grows instead.
