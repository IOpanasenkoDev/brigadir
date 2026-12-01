import { useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import {
	t,
	type Locale,
	type MessageKey,
	type SlackConversationRow,
	type SlackInboxView,
} from '@brigadir/core';
import { SearchField } from './ui/PanelSearch';
import { IconButton } from './ui/Controls';
import { Avatar } from './ui/Avatar';
import { Glyph, type GlyphName } from './ui/Glyph';
import { SkeletonRows } from './ui/Loading';
import { toastError } from './ui/Toast';
import { SidebarGroup } from './SidebarGroup';
import type { SlackPlace } from './store';
import { samePlace, slackFolders, slackMonthLabel, useSlackUi } from './slack-inbox-data';
import styles from './App.module.css';
import s from './SlackInbox.module.css';

/** spec/todo-and-slack-inbox#slack-inbox-entry: a conversation's badge — amber dot Needs reply, green tick answered, none the rest. */
export const slackBadge = (row: Pick<SlackConversationRow, 'folder' | 'answered'>) =>
	row.folder === 'reply' ? 'waiting' : row.answered ? 'answered' : null;
/** The first word of a name: `Olena Kovalenko` → `Olena`. */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** spec/todo-and-slack-inbox#slack-inbox-entry: `People` — with a conversation in `Needs reply` or `Waiting on them`, and every VIP; VIPs first. */
export function slackPeople(view: SlackInboxView) {
	const open = new Map<string, SlackConversationRow[]>();
	for (const row of view.conversations)
		if (row.folder === 'reply' || row.folder === 'waiting')
			open.set(row.author, [...(open.get(row.author) ?? []), row]);
	const name = (id: string) => view.people[id] ?? id;
	return [...new Set([...view.vip, ...open.keys()])]
		.map((user) => {
			const rows = open.get(user) ?? [];
			return {
				user,
				vip: view.vip.includes(user),
				count: rows.length,
				badge: rows.some((row) => row.folder === 'reply')
					? ('waiting' as const)
					: rows.length
						? ('answered' as const)
						: null,
			};
		})
		.sort((a, b) => Number(b.vip) - Number(a.vip) || name(a.user).localeCompare(name(b.user)));
}

/**
 * spec/todo-and-slack-inbox#slack-inbox-entry: the Slack section's sidebar in the shared list look (rule 17) — `Filter conversations` and
 * `Refresh`; `All`; `Inbox` (the five folders, Needs reply's count amber, the rest quiet); `People` (avatar with its badge, the first
 * name, a star for a VIP, the open count, `Mark as VIP` in the row's menu); `In the archive` (a month a row, folded). Without the
 * person's token the folders stand dimmed, with no counts.
 */
export function SidebarSlack({
	locale,
	view,
	place,
	filterRef,
	onPlace,
}: {
	locale: Locale;
	view: SlackInboxView | null;
	place: SlackPlace;
	filterRef?: RefObject<HTMLInputElement | null>;
	onPlace(place: SlackPlace): void;
}) {
	const query = useSlackUi((state) => state.query),
		[collapsed, setCollapsed] = useState<string[]>(['In the archive']),
		[refreshing, setRefreshing] = useState(false);
	const connected = !!view?.connected,
		name = (id: string) => view?.people[id] ?? id;
	const count = (folder: SlackPlace) =>
		view ? view.conversations.filter((row) => matches(row, folder)).length : 0;
	const group = (
		title: MessageKey,
		glyph: GlyphName,
		rows: ReactNode,
		open = !collapsed.includes(title)
	) => (
		<SidebarGroup
			locale={locale}
			name={t(locale, title)}
			glyph={glyph}
			shut={!open}
			data-slack-group={title}
			onFold={() =>
				setCollapsed((list) =>
					list.includes(title) ? list.filter((item) => item !== title) : [...list, title]
				)
			}>
			{rows}
		</SidebarGroup>
	);
	const refresh = async () => {
		setRefreshing(true);
		try {
			await window.brigadir.refreshSlackInbox(null);
		} catch {
			toastError(t(locale, 'Could not read Slack.'));
		} finally {
			setRefreshing(false);
		}
	};
	const row = (
		key: string,
		target: SlackPlace,
		lead: ReactNode,
		title: ReactNode,
		tail: ReactNode,
		extra: { onContextMenu?: (event: MouseEvent) => void } = {}
	) => {
		const pressed = connected && samePlace(place, target);
		return (
			<button
				key={key}
				className={`${styles.task} ${s.folder}`}
				data-slack-place={key}
				aria-pressed={pressed}
				disabled={!connected || undefined}
				onClick={() => onPlace(target)}
				onContextMenu={extra.onContextMenu}>
				{lead}
				<span className={styles.taskCopy}>
					<span className={styles.taskTitle}>{title}</span>
				</span>
				{connected && tail}
			</button>
		);
	};
	const quiet = (value: number) =>
		value > 0 ? <span className={s.quietCount}>{value}</span> : null;
	const vipMenu = async (user: string, vip: boolean) => {
		const choice = await window.brigadir.slackInboxPersonMenu(vip).catch(() => null);
		if (!choice) return;
		await window.brigadir
			.slackInboxVip(user, choice === 'vip')
			.catch(() => toastError(t(locale, 'Could not read Slack.')));
	};
	const people = view && connected ? slackPeople(view) : [];
	return (
		<>
			<div className={styles.taskFilter} data-size="m" data-slack-off={!connected || undefined}>
				<SearchField
					className={styles.taskFilterField}
					locale={locale}
					label={t(locale, 'Filter conversations')}
					value={query}
					{...(filterRef ? { inputRef: filterRef } : {})}
					data-slack-filter
					onChange={(value) => useSlackUi.setState({ query: value })}
					onKeyDown={(event) => {
						if (event.key === 'Escape' && query) {
							event.preventDefault();
							useSlackUi.setState({ query: '' });
						}
					}}
				/>
				<IconButton
					label={t(locale, 'Refresh')}
					disabled={!connected || refreshing}
					onClick={() => void refresh()}
					data-slack-refresh>
					<Glyph name="refresh" size={14} />
				</IconButton>
			</div>
			<div
				data-sidebar-list
				data-sidebar-slack
				data-slack-off={view && !connected ? true : undefined}
				className={styles.projectList}>
				{!view ? (
					<SkeletonRows count={4} height={36} />
				) : (
					<>
						<div
							className={styles.allProjectsRow}
							data-selected={connected && place.kind === 'all'}>
							<button
								className={styles.allProjects}
								aria-pressed={connected && place.kind === 'all'}
								disabled={!connected || undefined}
								data-slack-place="all"
								onClick={() => onPlace({ kind: 'all' })}>
								<Glyph name="slack" size={14} />
								{t(locale, 'All')}
							</button>
						</div>
						{group(
							'Inbox',
							'slack',
							slackFolders.map((folder) => {
								const target: SlackPlace = { kind: 'folder', folder: folder.folder },
									value = count(target);
								return row(
									folder.folder,
									target,
									<span className={styles.noteGlyph}>
										<Glyph name={folder.glyph} size={14} />
									</span>,
									t(locale, folder.name),
									folder.folder === 'reply'
										? value > 0 && <span className={s.pill}>{value}</span>
										: folder.folder === 'done'
											? null
											: quiet(value)
								);
							})
						)}
						{group(
							'People (Slack)',
							'person',
							people.map((person) =>
								row(
									`person:${person.user}`,
									{ kind: 'person', user: person.user },
									<Avatar
										login={person.user}
										name={name(person.user)}
										size="m"
										badge={person.badge}
									/>,
									<span className={s.personName}>
										{firstName(name(person.user))}
										{person.vip && (
											<span className={s.star} title={t(locale, 'VIP')}>
												<Glyph name="star" size={10} />
											</span>
										)}
									</span>,
									quiet(person.count),
									{
										onContextMenu: (event) => {
											event.preventDefault();
											void vipMenu(person.user, person.vip);
										},
									}
								)
							),
							connected && !collapsed.includes('People (Slack)')
						)}
						{group(
							'In the archive',
							'archive-box',
							(connected ? view.archive : []).map((month) =>
								row(
									`month:${month.month}`,
									{ kind: 'month', month: month.month },
									<span className={styles.noteGlyph}>
										<Glyph name="archive-box" size={14} />
									</span>,
									slackMonthLabel(locale, month.month),
									null
								)
							)
						)}
					</>
				)}
			</div>
		</>
	);
}
function matches(row: SlackConversationRow, place: SlackPlace) {
	if (place.kind === 'folder') return row.folder === place.folder;
	return false;
}
