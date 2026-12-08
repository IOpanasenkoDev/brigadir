import { useState } from 'react';
import {
	memoryFacts,
	relativeAge,
	setupInProgress,
	t,
	type BrigadirChatMeta,
	type BrigadirSetupState,
	type Locale,
	type MessageKey,
} from '@brigadir/core';
import { SearchField } from './ui/PanelSearch';
import { IconButton } from './ui/Controls';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Glyph, type GlyphName } from './ui/Glyph';
import { SkeletonRows } from './ui/Loading';
import { toastError } from './ui/Toast';
import { RenameDialog } from './RenameTask';
import { SidebarGroup } from './SidebarGroup';
import { useBrigadirList, useBrigadirMemory } from './brigadir-data';
import styles from './App.module.css';

const setupNames: Record<BrigadirSetupState['kind'], MessageKey> = {
	slack: 'Slack',
	remoteAccess: 'Remote access',
};
/** A setup's state as the list's second line, in the interface language. */
function setupStatus(locale: Locale, status: string) {
	const step = /^(\d+) of (\d+) · (.+)$/.exec(status);
	if (step)
		return t(locale, '{n} of {total} · {step}')
			.replace('{n}', step[1]!)
			.replace('{total}', step[2]!)
			.replace('{step}', step[3]!);
	return t(locale, status as MessageKey);
}
/**
 * spec/settings-modules-and-onboarding#brigadir-chat-entry: the sidebar of the Brigadir section in the shared list look (rule 17) — `Filter chats` and
 * `New chat`, the `Setups` group (each setup with its state; a click opens the chat that runs it, or starts one), the `Chats` group newest first
 * (title, time of the last message; the row menu renames, archives or deletes).
 */
export function SidebarBrigadir({
	locale,
	selected,
	projects,
	memory,
	onOpen,
	onMemory,
}: {
	locale: Locale;
	selected: string | null;
	/** spec/settings-modules-and-onboarding#memory-screen: the memory screen is open; without `onMemory` (the intro) there is no Memory row. */
	memory?: boolean;
	onMemory?(): void;
	/** spec/settings-modules-and-onboarding#project-chat: a project chat's row names its project. */
	projects: readonly { id: string; name: string }[];
	onOpen(chat: string | null, ask?: string): void;
}) {
	const list = useBrigadirList(),
		memoryDoc = useBrigadirMemory(!!onMemory),
		facts = memoryDoc ? memoryFacts(memoryDoc) : [],
		[query, setQuery] = useState(''),
		[renaming, setRenaming] = useState<BrigadirChatMeta | null>(null),
		[deleting, setDeleting] = useState<BrigadirChatMeta | null>(null),
		// The archive starts folded.
		[collapsed, setCollapsed] = useState<string[]>(['In the archive']);
	const needle = query.trim().toLowerCase();
	const matches = (chat: BrigadirChatMeta) => !needle || chat.title.toLowerCase().includes(needle);
	const running = (list?.setups ?? []).filter(setupInProgress);
	const chats = (list?.chats ?? []).filter(matches),
		archived = (list?.archived ?? []).filter(matches);
	const menu = async (chat: BrigadirChatMeta) => {
		const action = await window.brigadir.brigadirChatMenu(chat.id);
		if (action === 'rename') setRenaming(chat);
		else if (action === 'delete') setDeleting(chat);
		else if (action === 'restore')
			await window.brigadir
				.unarchiveBrigadirChat(chat.id)
				.catch(() => toastError(t(locale, 'Could not archive the chat.')));
		else if (action === 'archive') {
			await window.brigadir
				.archiveBrigadirChat(chat.id)
				.catch(() => toastError(t(locale, 'Could not archive the chat.')));
			if (chat.id === selected) onOpen(null);
		}
	};
	/** A group of the list in the project group's look; its name folds it (rule 15: the whole header). */
	const group = (title: MessageKey, glyph: GlyphName, count: number, rows: React.ReactNode) => {
		const shut = collapsed.includes(title);
		return (
			<SidebarGroup
				locale={locale}
				name={t(locale, title)}
				glyph={glyph}
				count={count}
				shut={shut}
				data-brigadir-group={title}
				onFold={() =>
					setCollapsed((list) => (shut ? list.filter((item) => item !== title) : [...list, title]))
				}>
				{rows}
			</SidebarGroup>
		);
	};
	const chatRow = (chat: BrigadirChatMeta) => (
		<button
			key={chat.id}
			className={styles.task}
			data-brigadir-row={chat.id}
			aria-pressed={chat.id === selected}
			title={chat.title || t(locale, 'New chat')}
			onClick={() => onOpen(chat.id)}
			onContextMenu={(event) => {
				event.preventDefault();
				void menu(chat);
			}}>
			<span className={styles.noteGlyph}>
				<Glyph name="bubble" size={14} />
			</span>
			<span className={styles.taskCopy}>
				<span className={styles.taskHead}>
					<span className={styles.taskTitle}>{chat.title || t(locale, 'New chat')}</span>
				</span>
				<small className={styles.prLine}>
					{(() => {
						// spec/settings-modules-and-onboarding#brigadir-chat-entry: the chat that runs an unfinished setup says where it stands.
						const setup = running.find((item) => item.chat === chat.id);
						const project = chat.project
							? projects.find((item) => item.id === chat.project)?.name
							: undefined;
						return setup ? (
							`${t(locale, setupNames[setup.kind])} · ${setupStatus(locale, setup.status)}`
						) : (
							<>
								<time dateTime={chat.updatedAt}>{relativeAge(locale, chat.updatedAt)}</time>
								{project && ` · ${project}`}
							</>
						);
					})()}
				</small>
			</span>
		</button>
	);
	return (
		<>
			<div className={styles.taskFilter} data-size="m">
				<SearchField
					className={styles.taskFilterField}
					locale={locale}
					label={t(locale, 'Filter chats')}
					value={query}
					onChange={setQuery}
					onKeyDown={(event) => {
						if (event.key === 'Escape' && query) {
							event.preventDefault();
							setQuery('');
						}
					}}
				/>
				<IconButton label={t(locale, 'New chat')} onClick={() => onOpen(null)}>
					<Glyph name="plus" size={14} />
				</IconButton>
			</div>
			<div data-sidebar-list data-sidebar-brigadir className={styles.projectList}>
				{!list ? (
					<SkeletonRows count={4} height={46} />
				) : (
					<>
						{/* spec/settings-modules-and-onboarding#memory-screen: the Memory row above Chats — its count, a dot while facts are unseen. */}
						{onMemory && (
							<button
								className={styles.task}
								data-brigadir-memory
								aria-pressed={memory}
								onClick={onMemory}>
								<span className={styles.noteGlyph}>
									<Glyph name="brain" size={14} />
								</span>
								<span className={styles.taskCopy}>
									<span className={styles.taskHead}>
										<span className={styles.taskTitle}>{t(locale, 'Memory')}</span>
										{facts.some((entry) => !entry.seen) && (
											<span className={styles.unread} role="img" aria-label={t(locale, 'New')} />
										)}
										<span className={styles.sectionGroupCount}>
											{new Intl.NumberFormat(locale).format(facts.length)}
										</span>
									</span>
								</span>
							</button>
						)}
						{chats.length > 0 && group('Chats', 'chat', chats.length, chats.map(chatRow))}
						{archived.length > 0 &&
							group('In the archive', 'archive-box', archived.length, archived.map(chatRow))}
						{needle && !chats.length && <p className={styles.muted}>{t(locale, 'No matches')}</p>}
					</>
				)}
			</div>
			{renaming && (
				<RenameDialog
					locale={locale}
					initial={renaming.title}
					title={t(locale, 'Rename the chat')}
					label={t(locale, 'Title')}
					error={t(locale, 'Could not rename the chat.')}
					close={() => setRenaming(null)}
					save={(title) => window.brigadir.renameBrigadirChat(renaming.id, title)}
				/>
			)}
			{deleting && (
				<ConfirmDialog
					title={t(locale, 'Delete the chat?')}
					locale={locale}
					action={t(locale, 'Delete')}
					danger
					error={t(locale, 'Could not delete the chat.')}
					cancel={() => setDeleting(null)}
					confirm={async () => {
						await window.brigadir.deleteBrigadirChat(deleting.id);
						if (deleting.id === selected) onOpen(null);
						setDeleting(null);
					}}>
					{t(locale, 'The chat and its history are deleted. Settings it changed stay.')}
				</ConfirmDialog>
			)}
		</>
	);
}
