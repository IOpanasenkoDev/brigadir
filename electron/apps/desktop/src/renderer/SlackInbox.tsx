import {
	useEffect,
	useMemo,
	useRef,
	useState,
	type Dispatch,
	type KeyboardEvent,
	type MouseEvent,
	type ReactNode,
	type SetStateAction,
	type RefObject,
} from 'react';
import {
	addDays,
	dayKey,
	formatAccelerator,
	slackConversationMatches,
	slackInPeriod,
	slackInboxCount,
	slackIsAck,
	slackPlain,
	slackSorted,
	slackTextPieces,
	slackTsMs,
	t,
	weekDays,
	weekKey,
	type Locale,
	type SlackConversationRow,
	type SlackDayRow,
	type SlackFolder,
	type SlackInboxMessage,
	type SlackInboxTarget,
	type SlackInboxView,
	type SlackPeriod,
	type SlackRowMenu,
	type SlackRowMenuChoice,
	type SlackSort,
	type SlackTodoRef,
	type SlackTypeFilter,
	type SlackWeekRow,
	type WorkspaceAction,
} from '@brigadir/core';
import { Button, IconButton, Segments, SwitchMark } from './ui/Controls';
import { Avatar } from './ui/Avatar';
import { ChatCardChip } from './ui/ChatCard';
import { ComposerBar, ComposerIsland, ComposerText } from './ui/ComposerIsland';
import { DayPicker, type DayMark } from './ui/DayPicker';
import { Deck } from './ui/Deck';
import { Glyph, type GlyphName } from './ui/Glyph';
import { EmptyState } from './ui/EmptyState';
import { PanelEmpty } from './ui/PanelEmpty';
import { MenuItem, MenuPopover, MenuSeparator } from './ui/Popover';
import { Spinner, SkeletonRows, SkeletonText } from './ui/Loading';
import { Tag, type TagTone } from './ui/Tag';
import { notify, toastError } from './ui/Toast';
import { useWorkspace, type SlackPlace } from './store';
import { firstName, slackBadge } from './SidebarSlack';
import { TitlebarTools } from './ProjectBoard';
import {
	setSlackOptions,
	setSlackReply,
	slackClock,
	slackDayHeader,
	slackDayLabel,
	slackDayName,
	slackDayShort,
	slackDue,
	slackDueShort,
	slackFolderName,
	slackFolders,
	slackMonthLabel,
	slackOptions,
	slackPlaceKey,
	slackPlaceRows,
	slackRange,
	slackRowTime,
	slackSnoozeTimes,
	slackSnoozedText,
	slackTime,
	slackWeekLabel,
	useSlackUi,
	type SlackListOptions,
} from './slack-inbox-data';
import n from './BrigadirChat.module.css';
import s from './SlackInbox.module.css';

type Row = SlackConversationRow;
/** spec/todo-and-slack-inbox#slack-inbox-to-todo: `b2c › Release 1.15`; a list without a project is `No project › …`. */
const targetText = (locale: Locale, project: string | null, list: string) =>
	`${project ?? t(locale, 'No project')} › ${list}`;
const isField = (target: EventTarget | null) =>
	target instanceof HTMLElement && !!target.closest('input,textarea,select,[contenteditable=true]');
/** `Direct message`, `Group: Olena, Ihor`, `#b2c thread`, `#release`. */
export function slackWhere(locale: Locale, row: Row, name: (id: string) => string): string {
	const channel = `#${(row.channelName ?? row.channel).replace(/^#/, '')}`;
	switch (row.type) {
		case 'dm':
			return t(locale, 'Direct message (mention)');
		case 'group': {
			const others = row.authors.filter((id) => id !== row.author);
			return t(locale, 'Group: {names}').replace(
				'{names}',
				(others.length ? others : row.authors).map((id) => firstName(name(id))).join(', ')
			);
		}
		case 'thread':
			return t(locale, '{channel} thread').replace('{channel}', channel);
		default:
			return channel;
	}
}
/** A row's line: what is asked, else what it is about, else its last message before the agent answers. */
const rowLine = (row: Row) =>
	row.agent?.ask ?? row.agent?.summary ?? (slackPlain(row.text).split('\n')[0] || '');
const folderTone = (folder: SlackFolder): TagTone =>
	folder === 'reply' ? 'amber' : folder === 'done' ? 'green' : 'neutral';
const periodValue = (period: SlackPeriod) =>
	period.kind === 'day' ? `day:${period.day}` : period.kind;
/** The day card's summary: a single day, or this week for `7 days`; none for `30 days`. */
function cardTarget(period: SlackPeriod, now: number): SlackInboxTarget | null {
	const today = dayKey(now);
	if (period.kind === 'today') return { kind: 'day', day: today };
	if (period.kind === 'yesterday') return { kind: 'day', day: addDays(today, -1) };
	if (period.kind === 'day') return { kind: 'day', day: period.day };
	if (period.kind === 'week') return { kind: 'week', week: weekKey(today) };
	return null;
}
const sameTarget = (a: SlackInboxTarget | null, b: SlackInboxTarget | null) =>
	!!a && !!b && JSON.stringify(a) === JSON.stringify(b);

/** What the open conversation's reader can do — the section's keys and menu items act through it. */
type ReaderActions = {
	done(): void;
	todo(): void;
	snooze(): void;
	read(): void;
	reply(): void;
	send(): void;
};

/**
 * spec/todo-and-slack-inbox#slack-inbox-entry: the Slack section's main area — the list (400 px: the place's name and sort, the period, the type
 * chips, the day card, the rows) and the reader (a conversation, a day's or a week's summary). With no user token, `Connect your Slack account`.
 */
export function SlackInboxScreen({
	locale,
	view,
	error,
	place,
	open,
	onPlace,
	onOpen,
	onOpenSettings,
	onSearch,
}: {
	locale: Locale;
	view: SlackInboxView | null;
	error: boolean;
	place: SlackPlace;
	open: SlackInboxTarget | null;
	onPlace(place: SlackPlace, open?: SlackInboxTarget | null): void;
	onOpen(open: SlackInboxTarget | null): void;
	onOpenSettings(): void;
	onSearch(): void;
}) {
	const now = Date.now(),
		query = useSlackUi((state) => state.query),
		options = slackOptions(
			place,
			useSlackUi((state) => state.options)
		),
		name = (id: string) => view?.people[id] ?? id;
	// spec/todo-and-slack-inbox#slack-inbox-files: a month of the archive is read when it opens.
	const [month, setMonth] = useState<{ month: string; rows: Row[] | null } | null>(null);
	useEffect(() => {
		if (place.kind !== 'month') return;
		let live = true;
		setMonth({ month: place.month, rows: null });
		void window.brigadir.slackInboxMonth(place.month).then(
			(rows) => live && setMonth({ month: place.month, rows }),
			() => live && setMonth({ month: place.month, rows: [] })
		);
		return () => {
			live = false;
		};
	}, [place.kind === 'month' ? place.month : null]);
	const archived = place.kind === 'month';
	const source = archived
		? month?.month === place.month
			? month.rows
			: null
		: (view?.conversations ?? null);
	const list = useMemo(() => {
		if (!source) return null;
		const base = slackPlaceRows(source, place),
			inPeriod = archived ? base : base.filter((row) => slackInPeriod(row, options.period, now)),
			found = inPeriod.filter((row) => slackConversationMatches(row, name, query));
		const counts: Record<SlackTypeFilter, number> = {
			all: found.length,
			dm: found.filter((row) => row.type === 'dm').length,
			mention: found.filter((row) => row.type === 'mention').length,
			thread: found.filter((row) => row.type === 'thread').length,
			group: found.filter((row) => row.type === 'group').length,
		};
		const typed = options.type === 'all' ? found : found.filter((row) => row.type === options.type);
		const rows = slackSorted(typed, options.sort, name, view?.vip ?? []);
		const many = archived || options.period.kind === 'week' || options.period.kind === 'month';
		return { rows, counts, grouped: options.group && many, empty: !base.length };
	}, [source, slackPlaceKey(place), options, query, view?.vip, view?.people]);
	const rows = list?.rows ?? [];
	const openRow =
		open?.kind === 'conversation'
			? (source?.find((row) => row.key === open.key) ??
				view?.conversations.find((row) => row.key === open.key) ??
				null)
			: null;
	const actions = useRef<ReaderActions | null>(null),
		filter = () => window.brigadir.dispatchWorkspaceAction('sidebar-filter');
	const conversation = (key: string): SlackInboxTarget => ({ kind: 'conversation', key });
	// spec/todo-and-slack-inbox#slack-inbox-entry: several rows — ⌘-click, ⇧-click, ⇧↑⇧↓; `anchor` is where a range starts, `focus` the row with the
	// focus ring. It lasts while its rows are in the list; another place clears it. An archive month has none.
	const [selection, setSelection] = useState<{
		keys: string[];
		anchor: string;
		focus: string;
	} | null>(null);
	useEffect(() => setSelection(null), [slackPlaceKey(place)]);
	const pickedRows = selection ? rows.filter((row) => selection.keys.includes(row.key)) : [],
		picked = pickedRows.length >= 2 ? pickedRows : null;
	useEffect(() => {
		if (selection && !picked) setSelection(null);
	}, [selection, picked]);
	const focusRow = (key: string) =>
		requestAnimationFrame(() => {
			const button = document.querySelector<HTMLElement>(`[data-slack-row="${CSS.escape(key)}"]`);
			button?.focus({ preventScroll: true });
			button?.scrollIntoView({ block: 'nearest' });
		});
	/** The rows from one to another, in the list's order. */
	const range = (from: string, to: string) => {
		const a = rows.findIndex((row) => row.key === from),
			b = rows.findIndex((row) => row.key === to);
		if (a < 0 || b < 0) return [to];
		return rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((row) => row.key);
	};
	/** Two and more keys are a selection; one opens; none closes the reader. */
	const select = (keys: string[], anchor: string, focus: string) => {
		if (keys.length >= 2) setSelection({ keys, anchor, focus });
		else {
			setSelection(null);
			onOpen(keys[0] ? conversation(keys[0]) : null);
		}
		focusRow(focus);
	};
	/** A click opens the row; ⌘-click adds or removes it, ⇧-click selects from the open row to it. */
	const clickRow = (row: Row, event: MouseEvent<HTMLButtonElement>) => {
		const current = picked ? picked.map((item) => item.key) : openRow ? [openRow.key] : [];
		if (!archived && (event.metaKey || event.ctrlKey)) {
			const keys = current.includes(row.key)
				? current.filter((key) => key !== row.key)
				: [...current, row.key];
			return select(keys, row.key, keys.includes(row.key) ? row.key : (keys[0] ?? row.key));
		}
		if (!archived && event.shiftKey) {
			const anchor = selection?.anchor ?? openRow?.key ?? row.key;
			return select(range(anchor, row.key), anchor, row.key);
		}
		setSelection(null);
		onOpen(conversation(row.key));
		// The row keeps the focus, so the section's keys act on it (a click does not focus a button on every platform).
		event.currentTarget.focus({ preventScroll: true });
	};
	/** ↑↓: the previous and next row opens; the row takes the focus. A selection ends. */
	const step = (by: 1 | -1) => {
		if (!rows.length) return;
		const from = picked ? (selection?.focus ?? null) : (openRow?.key ?? null),
			index = from ? rows.findIndex((row) => row.key === from) : -1;
		const next =
			index < 0
				? rows[by > 0 ? 0 : rows.length - 1]!
				: rows[Math.min(rows.length - 1, Math.max(0, index + by))]!;
		setSelection(null);
		onOpen(conversation(next.key));
		focusRow(next.key);
	};
	/** ⇧↑⇧↓: the selection runs from its anchor (the open row) to the next row. */
	const extend = (by: 1 | -1) => {
		const from = picked ? selection!.focus : openRow?.key;
		if (archived || !from || !rows.some((row) => row.key === from)) return step(by);
		const anchor = picked ? selection!.anchor : from,
			index = rows.findIndex((row) => row.key === from),
			next = rows[Math.min(rows.length - 1, Math.max(0, index + by))]!;
		select(range(anchor, next.key), anchor, next.key);
	};
	/** Esc: the selection ends, its focused row opens. */
	const clear = () => {
		if (!picked || !selection) return;
		const focus = selection.focus;
		setSelection(null);
		onOpen(conversation(focus));
		focusRow(focus);
	};
	/** After Done or Snooze the row leaves its folder: the next one opens. */
	const leave = (key: string) => leaveMany([key]);
	const leaveMany = (keys: readonly string[]) => {
		setSelection(null);
		if (place.kind === 'folder' && (place.folder === 'done' || place.folder === 'snoozed')) return;
		const last = Math.max(...keys.map((key) => rows.findIndex((row) => row.key === key))),
			next =
				rows.slice(last + 1).find((row) => !keys.includes(row.key)) ??
				rows
					.slice(0, Math.max(0, last))
					.reverse()
					.find((row) => !keys.includes(row.key)) ??
				null;
		onOpen(next ? conversation(next.key) : null);
	};
	/** The row's `Done`: as `E` on it; the next row opens when it was the open one. */
	const rowDone = async (row: Row) => {
		const done = row.folder === 'done';
		if ((await markDone(locale, [row.key], !done)) && !done && openRow?.key === row.key && !picked)
			leave(row.key);
	};
	// spec/todo-and-slack-inbox#slack-inbox-entry: the row menu's `Pick a date…` opens the calendar at the row.
	const [pickFor, setPickFor] = useState<string[] | null>(null),
		pickAnchor = useRef<HTMLElement | null>(null);
	/** spec/todo-and-slack-inbox#slack-inbox-entry: a row's native menu — on a row of a selection it acts on all of them. */
	const rowMenu = async (row: Row, event: MouseEvent<HTMLElement>) => {
		event.preventDefault();
		if (!view) return;
		const target = picked?.some((item) => item.key === row.key) ? picked : [row],
			keys = target.map((item) => item.key),
			one = target.length === 1,
			canTodo = view.todo ? target.filter((item) => !item.todo) : [];
		const menu: SlackRowMenu = {
			count: target.length,
			archived,
			done: target.every((item) => item.folder === 'done'),
			snoozed: one && row.folder === 'snoozed',
			unread: target.some((item) => item.unread > 0),
			todo: canTodo.length ? 'add' : view.todo && one && row.todo ? 'open' : 'off',
			slack: one && !!row.permalink,
			person: one
				? { name: firstName(name(row.author)), vip: view.vip.includes(row.author) }
				: null,
			later: !!slackSnoozeTimes().later,
		};
		const anchor = event.currentTarget;
		const choice: SlackRowMenuChoice | null = await window.brigadir
			.slackInboxRowMenu(menu)
			.catch(() => null);
		if (!choice) return;
		const times = slackSnoozeTimes(),
			// Done and Snooze move rows out of the folder: the next one opens when the open one or the selection went.
			gone = () => {
				if (!one) leaveMany(keys);
				else if (openRow?.key === row.key && !picked) leave(row.key);
			};
		const snooze = async (until: Date) => {
			if (await snoozeTill(locale, keys, until)) gone();
		};
		switch (choice) {
			case 'done':
				if (
					await markDone(
						locale,
						target.filter((item) => item.folder !== 'done').map((item) => item.key),
						true
					)
				)
					gone();
				return;
			case 'undone':
				return void markDone(locale, keys, false);
			case 'snooze-later':
				return void (times.later && snooze(times.later));
			case 'snooze-tomorrow':
				return void snooze(times.tomorrow);
			case 'snooze-monday':
				return void snooze(times.monday);
			case 'snooze-pick':
				pickAnchor.current = anchor;
				return setPickFor(keys);
			case 'wake':
				return void snoozeTill(locale, keys, null);
			case 'read':
				return markRead(locale, keys, true);
			case 'unread':
				return markRead(locale, keys, false);
			case 'todo':
				return void addManyToTodo(locale, canTodo);
			case 'open-todo':
				return row.todo ? openTodo(row.todo) : undefined;
			case 'open-slack':
				return void (row.permalink && window.brigadir.openWebLink(row.permalink).catch(() => {}));
			case 'vip':
			case 'unvip':
				return void window.brigadir
					.slackInboxVip(row.author, choice === 'vip')
					.catch(() => toastError(t(locale, 'Could not read Slack.')));
		}
	};
	/** One handler for the keys and their menu items (rule 11). */
	const act = (action: string) => {
		if (action === 'slack-previous') return step(-1);
		if (action === 'slack-next') return step(1);
		if (action === 'slack-extend-up') return extend(-1);
		if (action === 'slack-extend-down') return extend(1);
		if (action === 'slack-clear') return clear();
		if (action === 'slack-filter') return filter();
		const reader = actions.current;
		if (!reader) return;
		if (action === 'slack-done') reader.done();
		else if (action === 'slack-todo') reader.todo();
		else if (action === 'slack-snooze') reader.snooze();
		else if (action === 'slack-read') reader.read();
		else if (action === 'slack-reply') reader.reply();
		else if (action === 'slack-send') reader.send();
	};
	const actRef = useRef(act);
	actRef.current = act;
	useEffect(
		() =>
			window.brigadir.onWorkspaceAction((action: WorkspaceAction) => {
				if (document.querySelector('dialog[open]')) return;
				if (action.startsWith('slack-')) actRef.current(action);
			}),
		[]
	);
	const keys: Record<string, string> = {
		ArrowUp: 'slack-previous',
		ArrowDown: 'slack-next',
		e: 'slack-done',
		t: 'slack-todo',
		s: 'slack-snooze',
		r: 'slack-reply',
	};
	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f' && !event.altKey) {
			event.preventDefault();
			return filter();
		}
		if (isField(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
		if (
			event.target instanceof HTMLElement &&
			event.target.closest('[role=menu],[role=tablist],[role=radiogroup],[role=grid],[popover]')
		)
			return;
		const action =
			event.key === 'Escape'
				? picked
					? 'slack-clear'
					: undefined
				: event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')
					? event.key === 'ArrowUp'
						? 'slack-extend-up'
						: 'slack-extend-down'
					: keys[event.key.length === 1 ? event.key.toLowerCase() : event.key];
		if (!action) return;
		event.preventDefault();
		act(action);
	};

	const head = (glyph: GlyphName) => (
		<header className={`${n.head} ${s.head}`} data-size="m">
			<Glyph name={glyph} size={16} />
			<strong>{t(locale, 'Slack (section)')}</strong>
			<span className={s.tools}>
				<TitlebarTools locale={locale} onSearch={onSearch} />
			</span>
		</header>
	);
	if (!view)
		return (
			<section
				className={n.screen}
				aria-label={t(locale, 'Slack (section)')}
				data-slack-screen="loading">
				{head('slack')}
				{error ? (
					<PanelEmpty title={t(locale, 'Could not read Slack.')} />
				) : (
					<div className={s.split}>
						<div className={s.list}>
							<SkeletonRows count={5} height={60} />
						</div>
					</div>
				)}
			</section>
		);
	if (!view.connected)
		// spec/todo-and-slack-inbox#slack-inbox-entry: no user token — the Slack glyph, the title, two ways to connect.
		return (
			<section
				className={n.screen}
				aria-label={t(locale, 'Slack (section)')}
				data-slack-screen="connect">
				{head('slack')}
				<EmptyState tile glyph="slack" title={t(locale, 'Connect your Slack account')}>
					<Button
						appearance="primary"
						onClick={() =>
							useWorkspace
								.getState()
								.openBrigadir(null, t(locale, 'Connect my Slack account for mentions'))
						}
						data-slack-brigadir>
						<Glyph name="helmet-chat" size={13} />
						{t(locale, 'Set up with Brigadir')}
					</Button>
					<Button onClick={onOpenSettings} data-slack-settings>
						{t(locale, 'Open Slack settings')}
					</Button>
				</EmptyState>
			</section>
		);

	const title =
		place.kind === 'all'
			? t(locale, 'All')
			: place.kind === 'folder'
				? slackFolderName(locale, place.folder)
				: place.kind === 'person'
					? name(place.user)
					: slackMonthLabel(locale, place.month);
	const card = archived ? null : cardTarget(options.period, now);
	let reader: ReactNode;
	if (picked)
		reader = (
			<SelectionReader
				locale={locale}
				view={view}
				rows={picked}
				actions={actions}
				onLeave={() => leaveMany(picked.map((row) => row.key))}
				onSearch={onSearch}
			/>
		);
	else if (openRow)
		reader = (
			<ConversationReader
				key={openRow.key}
				locale={locale}
				view={view}
				row={openRow}
				archived={archived && !view.conversations.some((row) => row.key === openRow.key)}
				actions={actions}
				onLeave={() => leave(openRow.key)}
				onOpenSettings={onOpenSettings}
				onSearch={onSearch}
			/>
		);
	else if (open?.kind === 'day' || open?.kind === 'week')
		reader = (
			<SummaryReader
				locale={locale}
				view={view}
				target={open}
				onOpen={onOpen}
				onSearch={onSearch}
			/>
		);
	else {
		const folder = place.kind === 'folder' ? place.folder : null,
			empty =
				list && !list.rows.length
					? query.trim()
						? { glyph: 'search' as const, title: t(locale, 'No matches') }
						: folder === 'reply'
							? { glyph: 'tick' as const, title: t(locale, 'Nothing to answer') }
							: folder === 'snoozed'
								? { glyph: 'clock' as const, title: t(locale, 'Nothing snoozed') }
								: {
										glyph: (slackFolders.find((item) => item.folder === folder)?.glyph ??
											'slack') as GlyphName,
										title: t(locale, 'Nothing here'),
									}
					: null;
		reader = (
			<section
				className={s.reader}
				aria-label={t(locale, 'Conversation')}
				data-slack-reader="empty">
				<header className={`${n.head} ${s.head}`} data-size="m">
					<span className={s.tools}>
						<TitlebarTools locale={locale} onSearch={onSearch} />
					</span>
				</header>
				{empty ? (
					<PanelEmpty glyph={empty.glyph} title={empty.title} />
				) : (
					<PanelEmpty title={t(locale, 'Select a conversation')} />
				)}
			</section>
		);
	}
	return (
		<section
			className={n.screen}
			aria-label={t(locale, 'Slack (section)')}
			data-slack-screen={open?.kind ?? 'list'}
			data-slack-item={(!!openRow || !!picked) && !archived ? 'true' : undefined}
			data-slack-read={
				picked
					? String(picked.every((row) => row.unread === 0))
					: openRow
						? String(openRow.unread === 0)
						: undefined
			}
			data-slack-many={picked ? 'true' : undefined}
			onKeyDown={onKeyDown}>
			<div className={s.split}>
				<SlackList
					locale={locale}
					view={view}
					place={place}
					title={title}
					options={options}
					list={list}
					open={open}
					card={card}
					now={now}
					name={name}
					picked={picked ? picked.map((row) => row.key) : null}
					onPlace={onPlace}
					onOpen={(target) => {
						setSelection(null);
						onOpen(target);
					}}
					onRow={clickRow}
					onRowMenu={(row, event) => void rowMenu(row, event)}
					onRowDone={(row) => void rowDone(row)}
				/>
				{reader}
			</div>
			<SnoozeMenu
				locale={locale}
				open={pickFor ? 'day' : null}
				onOpen={(value) => {
					if (!(typeof value === 'function' ? value('day') : value)) setPickFor(null);
				}}
				anchor={pickAnchor}
				onSnooze={(until) => {
					const keys = pickFor ?? [];
					setPickFor(null);
					void snoozeTill(locale, keys, until).then((ok) => {
						if (!ok) return;
						if (keys.length > 1) leaveMany(keys);
						else if (keys[0] && openRow?.key === keys[0] && !picked) leave(keys[0]);
					});
				}}
			/>
		</section>
	);
}

/* ——— the list ——— */
function SlackList({
	locale,
	view,
	place,
	title,
	options,
	list,
	open,
	card,
	now,
	name,
	picked,
	onPlace,
	onOpen,
	onRow,
	onRowMenu,
	onRowDone,
}: {
	locale: Locale;
	view: SlackInboxView;
	place: SlackPlace;
	title: string;
	options: SlackListOptions;
	list: { rows: Row[]; counts: Record<SlackTypeFilter, number>; grouped: boolean } | null;
	open: SlackInboxTarget | null;
	card: SlackInboxTarget | null;
	now: number;
	name(id: string): string;
	/** The rows of a selection of two and more, else null. */
	picked: readonly string[] | null;
	onPlace(place: SlackPlace, open?: SlackInboxTarget | null): void;
	onOpen(open: SlackInboxTarget | null): void;
	onRow(row: Row, event: MouseEvent<HTMLButtonElement>): void;
	onRowMenu(row: Row, event: MouseEvent<HTMLElement>): void;
	onRowDone(row: Row): void;
}) {
	const archived = place.kind === 'month',
		today = dayKey(now),
		sortButton = useRef<HTMLButtonElement>(null),
		calendarButton = useRef<HTMLButtonElement>(null),
		[menu, setMenu] = useState<'sort' | 'calendar' | null>(null);
	const sorts: { value: SlackSort; label: string }[] = [
		{ value: 'newest', label: t(locale, 'Newest') },
		{ value: 'waiting', label: t(locale, 'Longest waiting') },
		{ value: 'person', label: t(locale, 'Person (sort)') },
		{ value: 'channel', label: t(locale, 'Channel (sort)') },
	];
	const periods = [
		{ value: 'today', label: t(locale, 'Today') },
		{ value: 'yesterday', label: t(locale, 'Yesterday') },
		{ value: 'week', label: t(locale, '7 days') },
		{ value: 'month', label: t(locale, '30 days') },
		...(options.period.kind === 'day'
			? [{ value: periodValue(options.period), label: slackDayShort(locale, options.period.day) }]
			: []),
	];
	const types: { value: SlackTypeFilter; label: string }[] = [
		{ value: 'all', label: t(locale, 'All') },
		{ value: 'dm', label: t(locale, 'DMs') },
		{ value: 'mention', label: t(locale, 'Mentions') },
		{ value: 'thread', label: t(locale, 'Threads') },
		{ value: 'group', label: t(locale, 'Groups') },
	];
	// spec/todo-and-slack-inbox#slack-inbox-entry: days with conversations have a dot; days older than 30 days lead to the archive.
	const busy = useMemo(
		() => new Set(view.conversations.map((row) => dayKey(slackTsMs(row.ts)))),
		[view.conversations]
	);
	const oldest = addDays(today, -30);
	const marks = (day: string): DayMark =>
		day > today ? null : day < oldest ? 'archive' : busy.has(day) ? 'dot' : null;
	const pickDay = (day: string) => {
		setMenu(null);
		if (day < oldest) return onPlace({ kind: 'month', month: day.slice(0, 7) });
		setSlackOptions(place, {
			period:
				day === today
					? { kind: 'today' }
					: day === addDays(today, -1)
						? { kind: 'yesterday' }
						: { kind: 'day', day },
		});
	};
	const cardRow = (() => {
		if (!card) return null;
		if (card.kind === 'day') {
			const day = view.days.find((item) => item.day === card.day);
			return {
				label: slackDayLabel(locale, card.day, now),
				conversations: day?.conversations ?? 0,
				waiting: day?.waiting ?? 0,
				line: day?.file?.summary?.worth[0] ?? null,
			};
		}
		if (card.kind === 'week') {
			const week = view.weeks.find((item) => item.week === card.week);
			return {
				label: week ? slackWeekLabel(locale, week, now) : t(locale, 'This week (row)'),
				conversations: week?.conversations ?? 0,
				waiting: week?.waiting ?? 0,
				line: week?.file?.lines[0] ?? null,
			};
		}
		return null;
	})();
	const groups: { day: string | null; rows: Row[] }[] = [];
	for (const row of list?.rows ?? []) {
		const day = list?.grouped ? dayKey(slackTsMs(row.ts)) : null,
			last = groups[groups.length - 1];
		if (last && last.day === day) last.rows.push(row);
		else groups.push({ day, rows: [row] });
	}
	const sortLabel = sorts.find((item) => item.value === options.sort)?.label ?? '';
	return (
		<section className={s.list} aria-label={t(locale, 'Conversations')} data-slack-list>
			<header className={`${n.head} ${s.listHead}`} data-size="m">
				<strong>{title}</strong>
				<span className={s.gap} />
				<Button
					ref={sortButton}
					variant="ghost"
					opensPopover
					aria-haspopup="menu"
					aria-expanded={menu === 'sort'}
					onClick={() => setMenu(menu === 'sort' ? null : 'sort')}
					data-slack-sort>
					<Glyph name="filter" size={13} />
					{sortLabel}
					<Glyph name="chevron-down" size={10} />
				</Button>
				<MenuPopover
					open={menu === 'sort'}
					onClose={() => setMenu(null)}
					anchor={sortButton}
					locale={locale}
					label={t(locale, 'Sort')}
					align="end"
					size="s"
					focus="checked">
					{sorts.map((item) => (
						<MenuItem
							key={item.value}
							kind="radio"
							checked={options.sort === item.value}
							onSelect={() => setSlackOptions(place, { sort: item.value })}
							data-slack-sort-item={item.value}>
							{item.label}
						</MenuItem>
					))}
					<MenuSeparator />
					<MenuItem
						keepOpen
						tail={<SwitchMark checked={options.group} label={t(locale, 'Group by day')} />}
						onSelect={() => setSlackOptions(place, { group: !options.group })}
						data-slack-group-by-day>
						{t(locale, 'Group by day')}
					</MenuItem>
				</MenuPopover>
			</header>
			{!archived && (
				<div className={s.period} data-size="m">
					<Segments
						label={t(locale, 'Period')}
						stretch
						options={periods}
						value={periodValue(options.period)}
						optionAttribute="slack-period"
						onChange={(value) =>
							setSlackOptions(place, {
								period: value.startsWith('day:')
									? { kind: 'day', day: value.slice(4) }
									: ({ kind: value } as SlackPeriod),
							})
						}
					/>
					<IconButton
						ref={calendarButton}
						label={t(locale, 'Pick a day')}
						opensPopover
						aria-haspopup="dialog"
						aria-expanded={menu === 'calendar'}
						onClick={() => setMenu(menu === 'calendar' ? null : 'calendar')}
						data-slack-calendar>
						<Glyph name="calendar" size={15} />
					</IconButton>
					<DayPicker
						open={menu === 'calendar'}
						onClose={() => setMenu(null)}
						anchor={calendarButton}
						locale={locale}
						label={t(locale, 'Pick a day')}
						align="end"
						value={
							options.period.kind === 'today'
								? today
								: options.period.kind === 'yesterday'
									? addDays(today, -1)
									: options.period.kind === 'day'
										? options.period.day
										: null
						}
						today={today}
						marks={marks}
						disabled={(day) => day > today}
						quick={[
							{ label: t(locale, 'Today'), day: today },
							{ label: t(locale, 'Yesterday'), day: addDays(today, -1) },
						]}
						onPick={pickDay}
					/>
				</div>
			)}
			<div className={s.types} data-size="s">
				<Segments
					label={t(locale, 'Conversation types')}
					tabs
					tablist
					options={types.map((item) => ({
						value: item.value,
						label: item.label,
						...(item.value === 'all' || !list ? {} : { tail: String(list.counts[item.value]) }),
					}))}
					value={options.type}
					optionAttribute="slack-type"
					onChange={(value) => setSlackOptions(place, { type: value as SlackTypeFilter })}
				/>
			</div>
			{card && cardRow && (
				<button
					type="button"
					className={s.dayCard}
					aria-pressed={sameTarget(open, card)}
					onClick={() => onOpen(card)}
					data-slack-day-card={card.kind}>
					<span className={s.dayCardText}>
						<span className={s.dayCardHead}>
							<b>{cardRow.label}</b>
							{' · '}
							{slackInboxCount(locale, 'conversation', cardRow.conversations).text}
							{' · '}
							{cardRow.waiting ? (
								<span className={s.amber}>
									{slackInboxCount(locale, 'waiting', cardRow.waiting).text}
								</span>
							) : (
								t(locale, 'all answered')
							)}
						</span>
						{cardRow.line && <span className={s.dayCardLine}>{cardRow.line}</span>}
					</span>
					<span className={s.dayCardMore}>
						{t(locale, 'Summary')}
						<Glyph name="tree-right" size={10} />
					</span>
				</button>
			)}
			<div className={s.rows} role="list" data-slack-rows>
				{!list ? (
					<SkeletonRows count={4} height={60} />
				) : (
					groups.map((group, index) => (
						<div key={group.day ?? index} role="presentation" className={s.rowGroup}>
							{group.day && (
								<div className={s.dayHead} role="presentation">
									{slackDayHeader(locale, group.day, now)}
								</div>
							)}
							{group.rows.map((row) => (
								<ConversationRow
									key={row.key}
									locale={locale}
									view={view}
									row={row}
									now={now}
									name={name}
									selected={
										picked
											? picked.includes(row.key)
											: open?.kind === 'conversation' && open.key === row.key
									}
									picked={!!picked?.includes(row.key)}
									archived={archived}
									onClick={(event) => onRow(row, event)}
									onMenu={(event) => onRowMenu(row, event)}
									onDone={() => onRowDone(row)}
								/>
							))}
						</div>
					))
				)}
			</div>
		</section>
	);
}

/** A chip of a row or a header: `12 new` (accent), `By Fri` (amber), `In Todo · b2c › Inbox`, `Snoozed till 9:00`, `You promised`. */
function RowChip({
	glyph,
	tone,
	children,
	onClick,
}: {
	glyph?: GlyphName;
	tone?: 'accent' | 'amber';
	children: ReactNode;
	onClick?: () => void;
}) {
	const body = (
		<>
			{glyph && <Glyph name={glyph} size={12} />}
			{children}
		</>
	);
	return onClick ? (
		<button type="button" className={s.chip} data-tone={tone} onClick={onClick}>
			{body}
		</button>
	) : (
		<span className={s.chip} data-tone={tone}>
			{body}
		</span>
	);
}

/**
 * spec/todo-and-slack-inbox#slack-inbox-entry: a row — the newest author's avatar and badge, the first name and the place, the time, the line, the
 * chips. Its button covers the row (rule 15); on hover or keyboard focus `Done` (`Undo Done` in Done) stands in place of the time, raised above
 * it with its own hover; an archive month's row has none. `picked` — part of a selection of several rows.
 */
function ConversationRow({
	locale,
	view,
	row,
	now,
	name,
	selected,
	picked,
	archived,
	onClick,
	onMenu,
	onDone,
}: {
	locale: Locale;
	view: SlackInboxView;
	row: Row;
	now: number;
	name(id: string): string;
	selected: boolean;
	picked: boolean;
	archived: boolean;
	onClick(event: MouseEvent<HTMLButtonElement>): void;
	onMenu(event: MouseEvent<HTMLElement>): void;
	onDone(): void;
}) {
	const snoozed = row.folder === 'snoozed' && !!row.snoozed,
		chips: ReactNode[] = [];
	if (row.unread > 0)
		chips.push(
			<RowChip key="new" tone="accent">
				{slackInboxCount(locale, 'new', row.unread).text}
			</RowChip>
		);
	if (row.agent?.due)
		chips.push(
			<RowChip key="due" tone="amber" glyph="clock">
				{slackDueShort(locale, row.agent.due)}
			</RowChip>
		);
	if (view.todo && row.todo)
		chips.push(
			<RowChip key="todo" glyph="todo">
				{t(locale, 'In Todo · {target}').replace(
					'{target}',
					targetText(locale, row.todo.project, row.todo.listName)
				)}
			</RowChip>
		);
	if (snoozed)
		chips.push(
			<RowChip key="snoozed" glyph="clock">
				{slackSnoozedText(locale, row.snoozed!, now)}
			</RowChip>
		);
	if (row.agent?.promised && row.folder === 'waiting')
		chips.push(
			<RowChip key="promised" glyph="agent-hourglass">
				{t(locale, 'You promised')}
			</RowChip>
		);
	const done = row.folder === 'done',
		doneLabel = t(locale, done ? 'Undo Done' : 'Done');
	return (
		<div role="listitem" className={s.rowItem} onContextMenu={onMenu}>
			<button
				type="button"
				className={s.row}
				aria-current={selected || undefined}
				data-picked={picked || undefined}
				data-slack-row={row.key}
				data-unread={row.unread > 0 || undefined}
				data-snoozed={snoozed || undefined}
				onClick={onClick}>
				<Avatar login={row.author} name={name(row.author)} size="xxl" badge={slackBadge(row)} />
				<span className={s.rowBody}>
					<span className={s.rowHead}>
						<span className={s.rowName}>{firstName(name(row.author))}</span>
						<span className={s.rowWhere}>· {slackWhere(locale, row, name)}</span>
						<span className={s.rowTime}>{slackRowTime(locale, row.ts, now)}</span>
					</span>
					<span className={s.rowLine}>{rowLine(row)}</span>
					{chips.length > 0 && <span className={s.rowChips}>{chips}</span>}
				</span>
			</button>
			{!archived && (
				<span className={s.rowDone} data-size="s">
					<IconButton
						label={doneLabel}
						onClick={onDone}
						data-slack-row-done={done ? 'undo' : 'done'}>
						<Glyph name={done ? 'undo' : 'tick'} size={13} />
					</IconButton>
				</span>
			)}
		</div>
	);
}

/* ——— the reader ——— */
/** spec/todo-and-slack-inbox#slack-inbox-to-todo: `Add to Todo` — the toast `Added to b2c › Release 1.15` with `Open` and `Undo`. */
async function addToTodo(locale: Locale, row: Row) {
	let ref: SlackTodoRef;
	try {
		ref = await window.brigadir.slackInboxTodo(row.key);
	} catch {
		toastError(t(locale, 'Could not add to Todo.'));
		return;
	}
	notify(
		'success',
		t(locale, 'Added to {target}').replace(
			'{target}',
			targetText(locale, ref.project, ref.listName)
		),
		{
			key: `slack-todo:${row.key}`,
			action: { label: t(locale, 'Open'), run: () => openTodo(ref) },
			secondary: {
				label: t(locale, 'Undo (Slack)'),
				run: () =>
					void window.brigadir
						.slackInboxUndoTodo(row.key)
						.catch(() => toastError(t(locale, 'Could not change the conversation.'))),
			},
		}
	);
}
/** `Open` and the `In Todo` chip: the Todo section on that list. */
function openTodo(ref: SlackTodoRef) {
	useWorkspace.getState().openTodo(ref.listId);
}
const changeFailed = (locale: Locale) =>
	toastError(t(locale, 'Could not change the conversation.'));
const many = (locale: Locale, count: number) => ` · ${new Intl.NumberFormat(locale).format(count)}`;
/**
 * spec/todo-and-slack-inbox#slack-inbox-mention: `Done` of one conversation or several — the toast `Marked done` (`3 marked done`) with `Undo` for
 * all; `Undo Done` (`on` false) has none. False when it failed.
 */
async function markDone(locale: Locale, keys: readonly string[], on: boolean): Promise<boolean> {
	if (!keys.length) return false;
	try {
		await Promise.all(keys.map((key) => window.brigadir.slackInboxDone(key, on)));
	} catch {
		changeFailed(locale);
		return false;
	}
	if (on)
		notify(
			'success',
			keys.length > 1
				? slackInboxCount(locale, 'done', keys.length).text
				: t(locale, 'Marked done'),
			{
				key: `slack-done:${keys.join(',')}`,
				action: {
					label: t(locale, 'Undo (Slack)'),
					run: () =>
						void Promise.all(keys.map((key) => window.brigadir.slackInboxDone(key, false))).catch(
							() => changeFailed(locale)
						),
				},
			}
		);
	return true;
}
/** `Snooze` till a time (the toast with `Undo` for all), or null: `Wake up`. False when it failed. */
async function snoozeTill(
	locale: Locale,
	keys: readonly string[],
	until: Date | null
): Promise<boolean> {
	try {
		await Promise.all(
			keys.map((key) => window.brigadir.slackInboxSnooze(key, until ? until.toISOString() : null))
		);
	} catch {
		changeFailed(locale);
		return false;
	}
	if (until) {
		const text = slackSnoozedText(locale, until.toISOString());
		notify('success', keys.length > 1 ? text + many(locale, keys.length) : text, {
			key: `slack-snooze:${keys.join(',')}`,
			action: {
				label: t(locale, 'Undo (Slack)'),
				run: () =>
					void Promise.all(keys.map((key) => window.brigadir.slackInboxSnooze(key, null))).catch(
						() => changeFailed(locale)
					),
			},
		});
	}
	return true;
}
/** spec/todo-and-slack-inbox#slack-inbox-folders: `Mark as read` / `Mark as unread`, no toast. */
function markRead(locale: Locale, keys: readonly string[], read: boolean) {
	void Promise.all(keys.map((key) => window.brigadir.slackInboxSeen(key, read))).catch(() =>
		changeFailed(locale)
	);
}
/** `Add to Todo` of several conversations, each to its own list: one toast `3 added to Todo` with `Undo` for all. */
async function addManyToTodo(locale: Locale, rows: readonly Row[]) {
	if (rows.length === 1) return addToTodo(locale, rows[0]!);
	const added: string[] = [];
	// One after another: they write through the one Todo store.
	for (const row of rows)
		try {
			await window.brigadir.slackInboxTodo(row.key);
			added.push(row.key);
		} catch {
			toastError(t(locale, 'Could not add to Todo.'));
			break;
		}
	if (!added.length) return;
	notify('success', slackInboxCount(locale, 'added', added.length).text, {
		key: `slack-todo:${added.join(',')}`,
		action: {
			label: t(locale, 'Undo (Slack)'),
			run: () =>
				void Promise.all(added.map((key) => window.brigadir.slackInboxUndoTodo(key))).catch(() =>
					changeFailed(locale)
				),
		},
	});
}
type SnoozeOpen = 'menu' | 'day' | null;
/**
 * spec/todo-and-slack-inbox#slack-inbox-mention: the `Snooze` menu (`Later today · 17:00` before 16:00, `Tomorrow · 9:00`, `Monday · 9:00`,
 * `Pick a date…`) and its calendar, at an anchor: the reader's or the selection's `Snooze`, or a row (its menu's `Pick a date…`).
 */
function SnoozeMenu({
	locale,
	open,
	onOpen,
	anchor,
	onSnooze,
}: {
	locale: Locale;
	open: SnoozeOpen;
	onOpen: Dispatch<SetStateAction<SnoozeOpen>>;
	anchor: RefObject<HTMLElement | null>;
	onSnooze(until: Date): void;
}) {
	const times = slackSnoozeTimes(),
		today = dayKey(Date.now());
	return (
		<>
			<MenuPopover
				open={open === 'menu'}
				onClose={() => onOpen((value) => (value === 'menu' ? null : value))}
				anchor={anchor}
				locale={locale}
				label={t(locale, 'Snooze')}
				size="s"
				data-slack-snooze-menu>
				{times.later && (
					<MenuItem
						icon={<Glyph name="clock" size={14} />}
						tail={slackTime(locale, times.later)}
						onSelect={() => onSnooze(times.later!)}>
						{t(locale, 'Later today')}
					</MenuItem>
				)}
				<MenuItem
					icon={<Glyph name="clock" size={14} />}
					tail={slackTime(locale, times.tomorrow)}
					onSelect={() => onSnooze(times.tomorrow)}>
					{t(locale, 'Tomorrow')}
				</MenuItem>
				<MenuItem
					icon={<Glyph name="clock" size={14} />}
					tail={slackTime(locale, times.monday)}
					onSelect={() => onSnooze(times.monday)}>
					{t(locale, 'Monday (snooze)')}
				</MenuItem>
				<MenuSeparator />
				<MenuItem
					icon={<Glyph name="calendar" size={14} />}
					hands
					onSelect={() => requestAnimationFrame(() => onOpen('day'))}>
					{t(locale, 'Pick a date…')}
				</MenuItem>
			</MenuPopover>
			<DayPicker
				open={open === 'day'}
				onClose={() => onOpen(null)}
				anchor={anchor}
				locale={locale}
				label={t(locale, 'Pick a date…')}
				value={null}
				today={today}
				disabled={(value) => value <= today}
				onPick={(value) => onSnooze(times.day(value))}
			/>
		</>
	);
}
/** Sets the section's actions while this reader is on screen; another reader that took them over keeps them. */
function useReaderActions(actions: RefObject<ReaderActions | null>, mine: ReaderActions) {
	const own = useRef(mine);
	own.current = mine;
	actions.current = mine;
	useEffect(
		() => () => {
			if (actions.current === own.current) actions.current = null;
		},
		[]
	);
}

/**
 * spec/todo-and-slack-inbox#slack-inbox-entry: the reader with two or more rows selected — `3 conversations selected` with `Done` (`Undo Done` when
 * all are done), `Snooze`, `Mark as read` (`Mark as unread` when all are read) and `Add to Todo` (for those not in Todo yet) in one row.
 */
function SelectionReader({
	locale,
	view,
	rows,
	actions,
	onLeave,
	onSearch,
}: {
	locale: Locale;
	view: SlackInboxView;
	rows: readonly Row[];
	actions: RefObject<ReaderActions | null>;
	onLeave(): void;
	onSearch(): void;
}) {
	const [snooze, setSnooze] = useState<SnoozeOpen>(null),
		snoozeButton = useRef<HTMLButtonElement>(null);
	const keys = rows.map((row) => row.key),
		done = rows.every((row) => row.folder === 'done'),
		read = rows.every((row) => row.unread === 0),
		todo = view.todo ? rows.filter((row) => !row.todo) : [];
	const finish = async () => {
		const ok = done
			? await markDone(locale, keys, false)
			: await markDone(
					locale,
					rows.filter((row) => row.folder !== 'done').map((row) => row.key),
					true
				);
		if (ok && !done) onLeave();
	};
	const snoozeTo = async (until: Date) => {
		setSnooze(null);
		if (await snoozeTill(locale, keys, until)) onLeave();
	};
	useReaderActions(actions, {
		done: () => void finish(),
		todo: () => {
			if (todo.length) void addManyToTodo(locale, todo);
		},
		snooze: () => setSnooze('menu'),
		read: () => markRead(locale, keys, !read),
		reply: () => {},
		send: () => {},
	});
	return (
		<section
			className={s.reader}
			aria-label={t(locale, 'Conversations')}
			data-slack-reader="selection">
			<header className={`${n.head} ${s.head}`} data-size="m">
				<span className={s.tools}>
					<TitlebarTools locale={locale} onSearch={onSearch} />
				</span>
			</header>
			<EmptyState
				tile
				glyph="select-all"
				title={slackInboxCount(locale, 'selected', rows.length).text}>
				<Button onClick={() => void finish()} data-slack-many-done>
					<Glyph name={done ? 'undo' : 'tick'} size={13} />
					{t(locale, done ? 'Undo Done' : 'Done')}
				</Button>
				<Button
					ref={snoozeButton}
					opensPopover
					aria-haspopup="menu"
					aria-expanded={snooze !== null}
					onClick={() => setSnooze(snooze ? null : 'menu')}
					data-slack-many-snooze>
					<Glyph name="clock" size={13} />
					{t(locale, 'Snooze')}
				</Button>
				<Button onClick={() => markRead(locale, keys, !read)} data-slack-many-read>
					<Glyph name={read ? 'bubble' : 'sidebar-eye'} size={13} />
					{t(locale, read ? 'Mark as unread' : 'Mark as read')}
				</Button>
				{todo.length > 0 && (
					<Button onClick={() => void addManyToTodo(locale, todo)} data-slack-many-todo>
						<Glyph name="todo" size={12} />
						{t(locale, 'Add to Todo')}
					</Button>
				)}
			</EmptyState>
			<SnoozeMenu
				locale={locale}
				open={snooze}
				onOpen={setSnooze}
				anchor={snoozeButton}
				onSnooze={(until) => void snoozeTo(until)}
			/>
		</section>
	);
}
/** `Add to Todo`, or where it went: `In Todo · b2c › Inbox`. */
function TodoAction({
	locale,
	row,
	todo,
	primary = false,
}: {
	locale: Locale;
	row: Row;
	todo: boolean;
	primary?: boolean;
}) {
	if (!todo) return null;
	if (row.todo)
		return (
			<ChatCardChip onClick={() => openTodo(row.todo!)} data-slack-in-todo>
				<Glyph name="todo" size={12} />
				{t(locale, 'In Todo · {target}').replace(
					'{target}',
					targetText(locale, row.todo.project, row.todo.listName)
				)}
			</ChatCardChip>
		);
	return (
		<Button
			appearance={primary ? 'primary' : 'neutral'}
			onClick={() => void addToTodo(locale, row)}
			data-slack-add-todo>
			<Glyph name="todo" size={12} />
			{t(locale, 'Add to Todo')}
		</Button>
	);
}

/** One item of the thread: a message, or a fold of two or more short acknowledgements. */
type Piece =
	| { kind: 'day'; day: string }
	| { kind: 'message'; message: SlackInboxMessage }
	| { kind: 'acks'; id: string; messages: SlackInboxMessage[] };
/** spec/todo-and-slack-inbox#slack-inbox-mention: day separators when a thread spans days; runs of ≥ 2 short replies fold. */
export function threadPieces(messages: readonly SlackInboxMessage[]): Piece[] {
	const pieces: Piece[] = [],
		days = new Set(messages.map((message) => dayKey(slackTsMs(message.ts))));
	let day = '';
	for (let index = 0; index < messages.length; index++) {
		const message = messages[index]!,
			own = dayKey(slackTsMs(message.ts));
		if (days.size > 1 && own !== day) pieces.push({ kind: 'day', day: own });
		day = own;
		let end = index;
		while (
			end + 1 < messages.length &&
			slackIsAck(messages[end + 1]!.text) &&
			dayKey(slackTsMs(messages[end + 1]!.ts)) === own
		)
			end++;
		if (slackIsAck(message.text) && end > index) {
			pieces.push({ kind: 'acks', id: message.ts, messages: messages.slice(index, end + 1) });
			index = end;
		} else pieces.push({ kind: 'message', message });
	}
	return pieces;
}
/** The message that asks: the newest of others that names the person or asks a question, else their newest. */
function askingMessage(messages: readonly SlackInboxMessage[], me: string | null): string | null {
	const others = messages.filter((message) => message.user !== me);
	const asks = others.filter(
		(message) => (me && message.text.includes(`<@${me}`)) || /\?\s*$/.test(slackPlain(message.text))
	);
	return (asks[asks.length - 1] ?? others[others.length - 1])?.ts ?? null;
}

function ConversationReader({
	locale,
	view,
	row,
	archived,
	actions,
	onLeave,
	onOpenSettings,
	onSearch,
}: {
	locale: Locale;
	view: SlackInboxView;
	row: Row;
	archived: boolean;
	actions: RefObject<ReaderActions | null>;
	onLeave(): void;
	onOpenSettings(): void;
	onSearch(): void;
}) {
	const name = (id: string) => view.people[id] ?? id,
		[messages, setMessages] = useState<SlackInboxMessage[] | null>(null),
		[unfolded, setUnfolded] = useState<string[]>([]),
		[snooze, setSnooze] = useState<SnoozeOpen>(null),
		snoozeButton = useRef<HTMLButtonElement>(null),
		field = useRef<HTMLTextAreaElement>(null),
		send = useRef<() => void>(() => {});
	// spec/todo-and-slack-inbox#slack-inbox-conversation: its messages are read from Slack when it opens; opening marks them read.
	useEffect(() => {
		let live = true;
		void window.brigadir.slackInboxMessages(row.key).then(
			(list) => live && setMessages(list),
			() => live && setMessages((value) => value ?? [])
		);
		return () => {
			live = false;
		};
	}, [row.key, row.ts]);
	useEffect(() => {
		if (!archived && row.unread > 0)
			void window.brigadir.slackInboxSeen(row.key, true).catch(() => {});
	}, [row.key, row.ts]);
	const fail = () => changeFailed(locale);
	const finish = async () => {
		if (archived || row.folder === 'done') return;
		if (await markDone(locale, [row.key], true)) onLeave();
	};
	const snoozeTo = async (until: Date) => {
		setSnooze(null);
		if (await snoozeTill(locale, [row.key], until)) onLeave();
	};
	const canTodo = view.todo && !row.todo;
	useReaderActions(actions, {
		done: () => void finish(),
		todo: () => {
			if (canTodo) void addToTodo(locale, row);
		},
		snooze: () => {
			if (!archived) setSnooze('menu');
		},
		read: () => {
			if (!archived) markRead(locale, [row.key], row.unread > 0);
		},
		reply: () => field.current?.focus(),
		send: () => send.current(),
	});
	const agent = row.agent,
		want = agent
			? (agent.ask ?? t(locale, 'Nothing — for your information'))
			: row.agentState === 'pending'
				? null
				: rowLine(row);
	const suggestion =
		!archived && view.todo && agent?.todo && row.suggestion === 'open' && !row.todo
			? agent.todo
			: null;
	const where = slackWhere(locale, row, name),
		count = messages?.length ?? row.count,
		day = dayKey(slackTsMs(row.ts)),
		second =
			row.type === 'dm' || row.type === 'group'
				? day === dayKey(Date.now())
					? `${where} · ${t(locale, '{count} today').replace('{count}', slackInboxCount(locale, 'message', count).text)}`
					: `${where} · ${slackDayShort(locale, day)} · ${slackInboxCount(locale, 'message', count).text}`
				: `${where} · ${slackInboxCount(locale, 'reply', Math.max(0, count - 1)).text}`;
	const lit = agent?.ask && messages ? askingMessage(messages, view.me) : null;
	const reinstall = !archived && !view.canReply;
	return (
		<section
			className={s.reader}
			aria-label={t(locale, 'Conversation')}
			data-slack-reader="conversation"
			data-slack-conversation={row.key}>
			<header className={`${n.head} ${s.head} ${s.readerHead}`} data-size="m">
				<Avatar login={row.author} name={name(row.author)} size="l" />
				<span className={s.titles}>
					<span className={s.titleLine}>
						<strong>{name(row.author)}</strong>
						{archived ? (
							<Tag tone="quiet">{t(locale, 'Archived · read-only')}</Tag>
						) : (
							<Tag tone={folderTone(row.folder)}>{slackFolderName(locale, row.folder)}</Tag>
						)}
					</span>
					<small>{second}</small>
				</span>
				<span className={s.gap} />
				{row.permalink && (
					<IconButton
						label={t(locale, 'Open in Slack')}
						onClick={() => void window.brigadir.openWebLink(row.permalink!).catch(() => {})}
						data-slack-open>
						<Glyph name="external" size={14} />
					</IconButton>
				)}
				{!archived && (
					<>
						<Button
							ref={snoozeButton}
							variant="ghost"
							opensPopover
							aria-haspopup="menu"
							aria-expanded={snooze !== null}
							aria-label={t(locale, 'Snooze')}
							title={t(locale, 'Snooze')}
							onClick={() => setSnooze(snooze ? null : 'menu')}
							data-slack-snooze>
							<Glyph name="clock" size={13} />
							<span className={s.label}>{t(locale, 'Snooze')}</span>
						</Button>
						<Button
							variant="ghost"
							disabled={row.folder === 'done'}
							aria-label={t(locale, 'Done')}
							title={t(locale, 'Done')}
							onClick={() => void finish()}
							data-slack-done>
							<Glyph name="tick" size={13} />
							<span className={s.label}>{t(locale, 'Done')}</span>
						</Button>
					</>
				)}
				<TodoAction locale={locale} row={row} todo={view.todo} />
				<span className={s.tools}>
					<span className={s.rule} aria-hidden="true" />
					<TitlebarTools locale={locale} onSearch={onSearch} />
				</span>
				<SnoozeMenu
					locale={locale}
					open={snooze}
					onOpen={setSnooze}
					anchor={snoozeButton}
					onSnooze={(until) => void snoozeTo(until)}
				/>
			</header>
			<div className={s.readerBody}>
				<div className={s.readerColumn}>
					<div className={s.want} data-slack-want>
						<small>{t(locale, 'What they want')}</small>
						<p>
							{want ?? <SkeletonText lines={1} />}
							{agent?.due && (
								<span className={s.due}>
									<ChatCardChip>
										<Glyph name="clock" size={12} />
										{slackDue(locale, agent.due)}
									</ChatCardChip>
								</span>
							)}
						</p>
					</div>
					<div className={s.messages} data-slack-messages>
						{!messages ? (
							<SkeletonText lines={4} />
						) : (
							threadPieces(messages).map((piece) =>
								piece.kind === 'day' ? (
									<div key={`day:${piece.day}`} className={s.separator}>
										<span>{slackDayHeader(locale, piece.day)}</span>
									</div>
								) : piece.kind === 'acks' && !unfolded.includes(piece.id) ? (
									<button
										key={`acks:${piece.id}`}
										type="button"
										className={s.acks}
										aria-expanded={false}
										onClick={() => setUnfolded((list) => [...list, piece.id])}
										data-slack-acks>
										<Glyph name="tree-right" size={10} />
										<span>{slackInboxCount(locale, 'ack', piece.messages.length).text}</span>
										<span className={s.acksWords}>
											·{' '}
											{piece.messages.map((message) => slackPlain(message.text).trim()).join(', ')}
										</span>
									</button>
								) : (
									(piece.kind === 'acks' ? piece.messages : [piece.message]).map((message) => (
										<Message
											key={message.ts}
											locale={locale}
											view={view}
											message={message}
											lit={message.ts === lit}
										/>
									))
								)
							)
						)}
					</div>
					{suggestion && (
						<div className={s.suggestion} data-size="m" data-slack-suggestion>
							<Glyph name="helmet-chat" size={16} />
							<div className={s.suggestionText}>
								<small>{t(locale, 'Suggested to-do')}</small>
								<b>{suggestion.title}</b>
								{row.target && (
									<small>→ {targetText(locale, row.target.project, row.target.list)}</small>
								)}
							</div>
							<Button
								variant="ghost"
								onClick={() => void window.brigadir.slackInboxDismiss(row.key).catch(fail)}
								data-slack-dismiss>
								{t(locale, 'Dismiss')}
							</Button>
							<TodoAction locale={locale} row={row} todo={view.todo} primary />
						</div>
					)}
				</div>
			</div>
			{!archived && (
				<div className={s.composeZone}>
					<div className={s.composeColumn}>
						{reinstall ? (
							<p className={s.note} data-size="s" data-slack-no-reply>
								<Glyph name="toast-warning" size={13} />
								{t(locale, 'Replying needs the chat:write permission.')}
								<Button onClick={onOpenSettings}>{t(locale, 'Reinstall Slack app')}</Button>
							</p>
						) : (
							<ReplyBox
								locale={locale}
								view={view}
								row={row}
								field={field}
								send={send}
								onSent={(message) => setMessages((list) => (list ? [...list, message] : list))}
								onUnsent={(ts) =>
									setMessages((list) => (list ? list.filter((item) => item.ts !== ts) : list))
								}
							/>
						)}
					</div>
				</div>
			)}
		</section>
	);
}

/** A message: the person's own in the accent bubble, the one that asks lit. */
function Message({
	locale,
	view,
	message,
	lit,
}: {
	locale: Locale;
	view: SlackInboxView;
	message: SlackInboxMessage;
	lit: boolean;
}) {
	const name = (id: string) => view.people[id] ?? id;
	return (
		<div
			className={s.message}
			data-lit={lit || undefined}
			data-mine={(view.me && message.user === view.me) || undefined}>
			<Avatar login={message.user} name={name(message.user)} size="xxl" />
			<div className={s.messageBody}>
				<b>{firstName(name(message.user))}</b>
				<small>{slackClock(locale, message.ts)}</small>
				<div className={s.text}>
					{slackTextPieces(message.text, view.people, view.me).map((piece, index) =>
						piece.kind === 'me' || piece.kind === 'mention' ? (
							<span key={index} className={s.at} data-me={piece.kind === 'me' || undefined}>
								{piece.text}
							</span>
						) : piece.kind === 'link' ? (
							<a
								key={index}
								href={piece.url}
								onClick={(event) => {
									event.preventDefault();
									void window.brigadir.openWebLink(piece.url!).catch(() => {});
								}}>
								{piece.text}
							</a>
						) : (
							<span key={index}>{piece.text}</span>
						)
					)}
				</div>
			</div>
		</div>
	);
}

/**
 * spec/todo-and-slack-inbox#slack-inbox-reply: the reply field in the composer island (rule 17) — `Reply to Olena…` / `Reply in thread…`, `Send ⌘↩`;
 * above it `Draft by Brigadir` with `Use` and `Rewrite`. Sending: the field and Send disabled with a spinner; sent: the toast names the folder
 * the conversation moved to, `Undo` deletes the message; a failure keeps the text.
 */
function ReplyBox({
	locale,
	view,
	row,
	field,
	send,
	onSent,
	onUnsent,
}: {
	locale: Locale;
	view: SlackInboxView;
	row: Row;
	field: RefObject<HTMLTextAreaElement | null>;
	send: RefObject<() => void>;
	onSent(message: SlackInboxMessage): void;
	onUnsent(ts: string): void;
}) {
	const text = useSlackUi((state) => state.replies[row.key] ?? ''),
		[sending, setSending] = useState(false),
		busy = useRef(false),
		rewriting = view.building.includes(row.key),
		name = (id: string) => view.people[id] ?? id;
	const submit = async () => {
		const body = text.trim();
		// ⌘↩ reaches both the field and its menu item: one send.
		if (!body || busy.current) return;
		busy.current = true;
		setSending(true);
		let ts: string;
		try {
			({ ts } = await window.brigadir.slackInboxReply(row.key, body));
		} catch {
			busy.current = false;
			setSending(false);
			toastError(t(locale, 'Could not send to Slack.'));
			return;
		}
		setSlackReply(row.key, '');
		busy.current = false;
		setSending(false);
		onSent({ ts, user: view.me ?? '', text: body });
		// The toast names the folder the conversation is in now.
		const fresh = await window.brigadir.readSlackInbox().catch(() => null),
			folder = fresh?.conversations.find((item) => item.key === row.key)?.folder ?? row.folder;
		notify(
			'success',
			t(locale, 'Sent · moved to {folder}').replace('{folder}', slackFolderName(locale, folder)),
			{
				key: `slack-sent:${row.key}`,
				action: {
					label: t(locale, 'Undo (Slack)'),
					run: () =>
						void window.brigadir.slackInboxUnsend(row.key, ts).then(
							() => onUnsent(ts),
							() => toastError(t(locale, 'Could not change the conversation.'))
						),
				},
			}
		);
	};
	send.current = () => void submit();
	const draft = row.folder === 'reply' ? row.draft : null;
	const thread = row.type === 'thread' || row.type === 'mention';
	return (
		<>
			{draft && (
				<Deck className={s.draftDeck}>
					<div className={s.draft} data-slack-draft>
						<span className={s.draftHead} data-size="s">
							<Glyph name="helmet-chat" size={13} />
							<b>{t(locale, 'Draft by Brigadir')}</b>
							<span className={s.gap} />
							<Button
								appearance="primary"
								variant="ghost"
								disabled={sending}
								onClick={() => {
									setSlackReply(row.key, draft);
									field.current?.focus();
								}}
								data-slack-use-draft>
								{t(locale, 'Use (draft)')}
							</Button>
							<Button
								variant="ghost"
								disabled={rewriting}
								aria-busy={rewriting || undefined}
								onClick={() =>
									void window.brigadir
										.slackInboxDraft(row.key)
										.catch(() => toastError(t(locale, 'Could not write a draft.')))
								}
								data-slack-rewrite>
								{rewriting && <Spinner size={11} />}
								{t(locale, 'Rewrite')}
							</Button>
						</span>
						<span className={s.draftText}>{draft}</span>
					</div>
				</Deck>
			)}
			<ComposerIsland
				onSubmit={(event) => {
					event.preventDefault();
					void submit();
				}}>
				<ComposerText>
					<textarea
						ref={field}
						className={s.field}
						rows={2}
						value={text}
						disabled={sending}
						aria-label={t(locale, 'Reply (field)')}
						placeholder={
							thread
								? t(locale, 'Reply in thread…')
								: t(locale, 'Reply to {name}…').replace('{name}', firstName(name(row.author)))
						}
						data-slack-reply-field
						onChange={(event) => setSlackReply(row.key, event.target.value)}
						onKeyDown={(event) => {
							if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
								event.preventDefault();
								void submit();
							} else if (event.key === 'Escape') {
								event.preventDefault();
								event.currentTarget.blur();
							}
						}}
					/>
				</ComposerText>
				<ComposerBar attach={null}>
					<Button
						type="submit"
						appearance="primary"
						disabled={!text.trim() || sending}
						aria-busy={sending || undefined}
						data-slack-send>
						{sending ? (
							<>
								<Spinner size={12} />
								{t(locale, 'Sending…')}
							</>
						) : (
							<>
								{t(locale, 'Send')}
								<kbd className={s.kbd}>{formatAccelerator('CmdOrCtrl+Enter')}</kbd>
							</>
						)}
					</Button>
				</ComposerBar>
			</ComposerIsland>
		</>
	);
}

/* ——— summaries ——— */
const madeAt = (locale: Locale, at: string) =>
	t(locale, 'Made at {time}').replace(
		'{time}',
		new Intl.DateTimeFormat(locale, {
			hour: '2-digit',
			minute: '2-digit',
			hourCycle: 'h23',
		}).format(new Date(at))
	);

function SummaryReader({
	locale,
	view,
	target,
	onOpen,
	onSearch,
}: {
	locale: Locale;
	view: SlackInboxView;
	target: Extract<SlackInboxTarget, { kind: 'day' } | { kind: 'week' }>;
	onOpen(open: SlackInboxTarget | null): void;
	onSearch(): void;
}) {
	const now = Date.now(),
		[refreshing, setRefreshing] = useState(false);
	const refresh = async () => {
		setRefreshing(true);
		try {
			await window.brigadir.refreshSlackInbox(target);
		} catch {
			toastError(t(locale, 'Could not read Slack.'));
		} finally {
			setRefreshing(false);
		}
	};
	let label: string, sub: string[], body: ReactNode;
	if (target.kind === 'week') {
		const week: SlackWeekRow = view.weeks.find((item) => item.week === target.week) ?? {
			week: target.week,
			...weekDays(target.week),
			conversations: 0,
			waiting: 0,
			file: null,
		};
		label = slackWeekLabel(locale, week, now);
		sub = [
			slackRange(locale, week.from, week.to),
			...(week.file?.madeAt ? [madeAt(locale, week.file.madeAt)] : []),
		];
		body = (
			<WeekBody
				locale={locale}
				view={view}
				week={week}
				building={view.building.includes(week.week)}
				onOpen={onOpen}
				onRetry={() => void refresh()}
			/>
		);
	} else {
		const day: SlackDayRow = view.days.find((item) => item.day === target.day) ?? {
			day: target.day,
			conversations: 0,
			waiting: 0,
			answered: 0,
			wrote: 0,
			file: null,
		};
		label = slackDayLabel(locale, day.day, now);
		sub = [
			slackDayName(locale, day.day),
			...(day.file?.madeAt ? [madeAt(locale, day.file.madeAt)] : []),
		];
		body = (
			<DayBody
				locale={locale}
				view={view}
				day={day}
				building={view.building.includes(day.day)}
				onOpen={onOpen}
				onRetry={() => void refresh()}
			/>
		);
	}
	return (
		<section
			className={s.reader}
			aria-label={label}
			data-slack-reader={target.kind}
			data-slack-summary-of={target.kind === 'day' ? target.day : target.week}>
			<header className={`${n.head} ${s.head}`} data-size="m">
				<Glyph name="calendar" size={16} />
				<strong>{label}</strong>
				<small>{sub.join(' · ')}</small>
				<span className={s.gap} />
				<Button
					variant="ghost"
					disabled={refreshing}
					onClick={() => void refresh()}
					data-slack-refresh-screen>
					<Glyph name="refresh" size={13} />
					{t(locale, 'Refresh')}
				</Button>
				<span className={s.tools}>
					<span className={s.rule} aria-hidden="true" />
					<TitlebarTools locale={locale} onSearch={onSearch} />
				</span>
			</header>
			<div className={s.scroll}>{body}</div>
		</section>
	);
}

/** The state of a summary in place of its lines: making, out of quota, failed, not made yet. */
function SummaryState({
	locale,
	building,
	state,
	made,
	onRetry,
}: {
	locale: Locale;
	building: boolean;
	state: 'none' | 'ready' | 'quota' | 'failed';
	made: boolean;
	onRetry(): void;
}) {
	if (building)
		return (
			<p className={s.note} data-slack-summary="making">
				<Spinner size={12} />
				{t(locale, 'Making the summary…')}
			</p>
		);
	if (state === 'quota' || state === 'failed')
		return (
			<p className={s.note} data-slack-summary={state} data-size="s">
				<Glyph name="toast-warning" size={13} />
				{t(
					locale,
					state === 'quota'
						? 'Summary not made: the agent is out of quota.'
						: 'Could not make the summary.'
				)}
				<Button onClick={onRetry}>{t(locale, 'Retry')}</Button>
			</p>
		);
	if (!made)
		return (
			<p className={s.note} data-slack-summary="none">
				{t(locale, 'No summary yet')}
			</p>
		);
	return null;
}

/** One ask with its author's avatar and badge, the line, the place and time, and `Add to Todo`; the row opens the conversation. */
function AskRow({
	locale,
	view,
	row,
	line,
	sub,
	onOpen,
}: {
	locale: Locale;
	view: SlackInboxView;
	row: Row;
	line: string;
	sub: string;
	onOpen(): void;
}) {
	return (
		<div className={s.ask} data-size="s" data-slack-ask={row.key}>
			<Avatar
				login={row.author}
				name={view.people[row.author] ?? row.author}
				size="xl"
				badge={slackBadge(row)}
			/>
			<button type="button" className={s.askOpen} onClick={onOpen}>
				{line}
				<small>{sub}</small>
			</button>
			<TodoAction locale={locale} row={row} todo={view.todo} />
		</div>
	);
}
function Stats({
	locale,
	items,
}: {
	locale: Locale;
	items: [Parameters<typeof slackInboxCount>[1], number][];
}) {
	return (
		<div className={s.stats}>
			{items.map(([kind, count]) => {
				const value = slackInboxCount(locale, kind, count);
				return (
					<span key={kind}>
						<b data-amber={(kind === 'waiting' && count > 0) || undefined}>{value.number}</b>
						{value.word}
					</span>
				);
			})}
		</div>
	);
}

/** spec/todo-and-slack-inbox#slack-inbox-day: the day — counts, People, Asked of you, You did, Worth knowing. */
function DayBody({
	locale,
	view,
	day,
	building,
	onOpen,
	onRetry,
}: {
	locale: Locale;
	view: SlackInboxView;
	day: SlackDayRow;
	building: boolean;
	onOpen(open: SlackInboxTarget): void;
	onRetry(): void;
}) {
	const name = (id: string) => view.people[id] ?? id,
		rows = view.conversations.filter((row) => dayKey(slackTsMs(row.ts)) === day.day),
		summary = day.file?.summary ?? null;
	// Asked of you: the summary's asks (conversation keys; an old mention id resolves when it is a thread's root), else what needs a reply.
	const asks: { row: Row; line: string }[] = summary?.asks.length
		? summary.asks.flatMap((ask) => {
				const row = view.conversations.find(
					(item) => item.key === ask.id || item.mention === ask.id
				);
				return row ? [{ row, line: ask.line }] : [];
			})
		: rows.filter((row) => row.folder === 'reply').map((row) => ({ row, line: rowLine(row) }));
	// People: green — answered, amber — one still waits; the count of their conversations on hover.
	const people = new Map<string, Row[]>();
	for (const row of [...rows].reverse())
		people.set(row.author, [...(people.get(row.author) ?? []), row]);
	return (
		<div className={s.column} data-slack-day={day.day}>
			<Stats
				locale={locale}
				items={[
					['conversation', day.conversations],
					['waiting', day.waiting],
					['answered', day.answered],
					['wrote', day.wrote],
				]}
			/>
			{people.size > 0 && (
				<>
					<div className={s.section}>
						{t(locale, 'People (Slack)')}
						<small>{t(locale, 'green — answered, amber — waiting')}</small>
					</div>
					<div className={s.people}>
						{[...people].map(([id, own]) => (
							<div key={id} className={s.person}>
								<Avatar
									login={id}
									name={name(id)}
									size="xxxl"
									badge={
										own.some((row) => row.folder === 'reply')
											? 'waiting'
											: own.some((row) => row.answered)
												? 'answered'
												: null
									}
									label={`${name(id)} · ${slackInboxCount(locale, 'conversation', own.length).text}`}
								/>
								<span>{firstName(name(id))}</span>
							</div>
						))}
					</div>
				</>
			)}
			{asks.length > 0 && (
				<>
					<div className={s.section}>{t(locale, 'Asked of you')}</div>
					{asks.map(({ row, line }) => (
						<AskRow
							key={row.key}
							locale={locale}
							view={view}
							row={row}
							line={line}
							sub={`${slackWhere(locale, row, name)} · ${slackClock(locale, row.ts)}`}
							onOpen={() => onOpen({ kind: 'conversation', key: row.key })}
						/>
					))}
				</>
			)}
			{summary && summary.did.length > 0 && (
				<>
					<div className={s.section}>{t(locale, 'You did')}</div>
					<ul className={s.bullets}>
						{summary.did.map((line, index) => (
							<li key={index}>{line}</li>
						))}
					</ul>
				</>
			)}
			{summary && summary.worth.length > 0 && (
				<>
					<div className={s.section}>{t(locale, 'Worth knowing')}</div>
					<ul className={s.bullets}>
						{summary.worth.map((line, index) => (
							<li key={index}>{line}</li>
						))}
					</ul>
				</>
			)}
			{(day.conversations > 0 || day.wrote > 0 || building) && (
				<SummaryState
					locale={locale}
					building={building}
					state={day.file?.state ?? 'none'}
					made={!!summary}
					onRetry={onRetry}
				/>
			)}
			{!day.conversations && !day.wrote && !building && (
				<PanelEmpty glyph="slack" title={t(locale, 'Nothing here')} />
			)}
		</div>
	);
}

/** spec/todo-and-slack-inbox#slack-inbox-day: the week — the counts, its lines and the asks still open. */
function WeekBody({
	locale,
	view,
	week,
	building,
	onOpen,
	onRetry,
}: {
	locale: Locale;
	view: SlackInboxView;
	week: SlackWeekRow;
	building: boolean;
	onOpen(open: SlackInboxTarget): void;
	onRetry(): void;
}) {
	const name = (id: string) => view.people[id] ?? id,
		days = view.days.filter((day) => day.day >= week.from && day.day <= week.to),
		waiting = view.conversations.filter((row) => {
			const day = dayKey(slackTsMs(row.ts));
			return row.folder === 'reply' && day >= week.from && day <= week.to;
		});
	return (
		<div className={s.column} data-slack-week={week.week}>
			<Stats
				locale={locale}
				items={[
					['conversation', week.conversations],
					['waiting', week.waiting],
					['answered', days.reduce((sum, day) => sum + day.answered, 0)],
					['wrote', days.reduce((sum, day) => sum + day.wrote, 0)],
				]}
			/>
			{week.file?.lines.length ? (
				<>
					<div className={s.section}>{slackWeekLabel(locale, week)}</div>
					<ul className={s.bullets}>
						{week.file.lines.map((line, index) => (
							<li key={index}>{line}</li>
						))}
					</ul>
				</>
			) : null}
			<SummaryState
				locale={locale}
				building={building}
				state={week.file?.state ?? 'none'}
				made={!!week.file?.lines.length}
				onRetry={onRetry}
			/>
			{waiting.length > 0 && (
				<>
					<div className={s.section}>{t(locale, 'Still waiting')}</div>
					{waiting.map((row) => (
						<AskRow
							key={row.key}
							locale={locale}
							view={view}
							row={row}
							line={rowLine(row)}
							sub={`${firstName(name(row.author))} · ${slackWhere(locale, row, name)} · ${slackDayHeader(locale, dayKey(slackTsMs(row.ts)))}`}
							onOpen={() => onOpen({ kind: 'conversation', key: row.key })}
						/>
					))}
				</>
			)}
		</div>
	);
}
