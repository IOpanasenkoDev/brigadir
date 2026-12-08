import { useEffect, useMemo, useRef, useState } from 'react';
import {
	memoryActive,
	memoryCount,
	memoryGroups,
	relativeAge,
	t,
	type BrigadirChatMeta,
	type Locale,
	type MemoryEntry,
	type MemoryKind,
	type MessageKey,
	type Project,
	type AgentTask,
} from '@brigadir/core';
import { Button } from './ui/Controls';
import { EmptyState } from './ui/EmptyState';
import { FoldButton } from './ui/FoldButton';
import { Glyph } from './ui/Glyph';
import { TextInput } from './ui/Input';
import { SkeletonRows } from './ui/Loading';
import { SearchField } from './ui/PanelSearch';
import { MenuItem, MenuPopover } from './ui/Popover';
import { ProjectIcon } from './ui/ProjectIcon';
import { showToast } from './ui/Toast';
import { useBrigadirMemory } from './brigadir-data';
import { memoryError } from './MemoryNotice';
import chat from './BrigadirChat.module.css';
import s from './MemoryScreen.module.css';

/** spec/settings-modules-and-onboarding#memory-screen: a kind's name in the edit popup. */
const kindNames: Record<MemoryKind, MessageKey> = {
	person: 'Person',
	place: 'Place',
	procedure: 'Procedure',
	preference: 'Preference',
	fact: 'Fact',
};
type Editing = { id: string | null; text: string; kind: MemoryKind; project: string | null };

/**
 * spec/settings-modules-and-onboarding#memory-screen: everything Brigadir keeps, in the main area of its section — groups by kind, each fact with
 * its project, source and date; Edit and Forget on hover; Add; ↑↓ ↩ ⌫ and ⌘F. Facts not yet seen carry the accent dot until shown here.
 */
export function MemoryScreen({
	locale,
	lit,
	projects,
	chats,
	tasks,
	onOpenChat,
	onOpenTask,
}: {
	locale: Locale;
	/** The entry `Open memory` came for: lit for 1.5 s. */
	lit: string | null;
	projects: readonly Project[];
	chats: readonly BrigadirChatMeta[];
	tasks: readonly AgentTask[];
	onOpenChat(id: string): void;
	onOpenTask(task: { projectId: string; id: string }): void;
}) {
	const doc = useBrigadirMemory(),
		[query, setQuery] = useState(''),
		[folded, setFolded] = useState<MemoryKind[]>([]),
		[cursor, setCursor] = useState<string | null>(lit),
		[editing, setEditing] = useState<Editing | null>(null),
		[glow, setGlow] = useState<string | null>(lit),
		filter = useRef<HTMLInputElement>(null),
		list = useRef<HTMLDivElement>(null);
	const facts = useMemo(() => (doc?.entries ?? []).filter(memoryActive), [doc]);
	const projectOf = (id: string | undefined) =>
		id ? projects.findIndex((project) => project.id === id) : -1;
	const needle = query.trim().toLowerCase();
	const shown = facts.filter((entry) => {
		if (!needle) return true;
		const project = projects[projectOf(entry.project)]?.name ?? '';
		return `${entry.text} ${entry.person?.name ?? ''} ${project}`.toLowerCase().includes(needle);
	});
	const groups = memoryGroups
		.map((group) => ({
			...group,
			rows: shown
				.filter((entry) => entry.kind === group.kind)
				.sort((a, b) => b.updated.localeCompare(a.updated)),
		}))
		.filter(
			(group) => group.rows.length > 0 || (editing?.id === null && group.kind === editing.kind)
		);
	const order = groups.flatMap((group) =>
		folded.includes(group.kind) && !needle ? [] : group.rows.map((entry) => entry.id)
	);
	// `Open memory`: the lit fact in view, its group open, the glow gone after 1.5 s.
	useEffect(() => {
		if (!lit) return;
		setGlow(lit);
		setCursor(lit);
		const entry = facts.find((item) => item.id === lit);
		if (entry) setFolded((list) => list.filter((kind) => kind !== entry.kind));
		const timer = setTimeout(() => setGlow(null), 1500);
		requestAnimationFrame(() =>
			list.current?.querySelector(`[data-memory-row="${lit}"]`)?.scrollIntoView({ block: 'center' })
		);
		return () => clearTimeout(timer);
	}, [lit, doc !== null]);
	// The screen has shown them: the dot goes after a moment, so the person sees which were new.
	const unseen = facts.filter((entry) => !entry.seen).map((entry) => entry.id);
	useEffect(() => {
		if (!unseen.length) return;
		const timer = setTimeout(
			() => void window.brigadir.memoryAction({ kind: 'seen', ids: unseen }).catch(() => {}),
			2500
		);
		return () => clearTimeout(timer);
	}, [unseen.join(',')]);
	const act = (action: Parameters<typeof window.brigadir.memoryAction>[0]) =>
		window.brigadir.memoryAction(action).catch((error: unknown) => {
			memoryError(locale, error);
			throw error;
		});
	const forget = (entry: MemoryEntry) => {
		const next = order[order.indexOf(entry.id) + 1] ?? order[order.indexOf(entry.id) - 1] ?? null;
		void act({ kind: 'forget', id: entry.id }).then(
			() => {
				setCursor(next);
				showToast(`${t(locale, 'Forgot:')} ${entry.text}`, {
					label: t(locale, 'Undo (memory)'),
					run: () => void act({ kind: 'restore', entry }).catch(() => {}),
				});
			},
			() => {}
		);
	};
	const save = () => {
		if (!editing) return;
		const text = editing.text.trim();
		if (!text) return;
		const done = editing.id
			? act({ kind: 'edit', id: editing.id, text, fact: editing.kind, project: editing.project })
			: act({ kind: 'add', text, fact: editing.kind, project: editing.project });
		void done.then(
			() => setEditing(null),
			() => {}
		);
	};
	const source = (entry: MemoryEntry) => {
		const from = entry.source;
		if (from.kind === 'slack')
			return {
				text: `Slack${from.channel ? ` · #${from.channel.replace(/^#/, '')}` : ''}`,
				open: from.permalink ? () => void window.brigadir.openWebLink(from.permalink!) : null,
			};
		if (from.kind === 'chat') {
			const meta = chats.find((item) => item.id === from.chat);
			return {
				text: `${t(locale, 'Chat')}${meta?.title ? ` · ${meta.title}` : ''}`,
				open: meta ? () => onOpenChat(meta.id) : null,
			};
		}
		if (from.kind === 'task' && from.task) {
			const task = tasks.find(
				(item) => item.projectId === from.task!.projectId && item.id === from.task!.id
			);
			return {
				text: `${t(locale, 'Task')}${task ? ` · ${task.title}` : ''}`,
				open: task ? () => onOpenTask(from.task!) : null,
			};
		}
		return { text: t(locale, 'Added by you'), open: null };
	};
	const keys = (event: React.KeyboardEvent<HTMLDivElement>) => {
		if (editing || event.target instanceof HTMLInputElement) return;
		const at = cursor ? order.indexOf(cursor) : -1;
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault();
			const next =
				order[
					event.key === 'ArrowDown'
						? Math.min(order.length - 1, at + 1)
						: Math.max(0, at < 0 ? 0 : at - 1)
				] ?? null;
			setCursor(next);
			list.current
				?.querySelector(`[data-memory-row="${next}"]`)
				?.scrollIntoView({ block: 'nearest' });
			return;
		}
		const entry = facts.find((item) => item.id === cursor);
		if (!entry) return;
		if (event.key === 'Enter') {
			event.preventDefault();
			setEditing({
				id: entry.id,
				text: entry.text,
				kind: entry.kind,
				project: entry.project ?? null,
			});
		} else if (event.key === 'Backspace' || event.key === 'Delete') {
			event.preventDefault();
			forget(entry);
		}
	};
	const add = () => {
		setQuery('');
		setFolded((list) => list.filter((kind) => kind !== 'fact'));
		setEditing({ id: null, text: '', kind: 'fact', project: null });
	};
	return (
		<section
			className={chat.screen}
			aria-label={t(locale, 'Memory')}
			data-memory-screen
			onKeyDown={(event) => {
				if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'f') {
					event.preventDefault();
					filter.current?.focus();
				}
			}}>
			<header className={`${chat.head} ${s.head}`} data-size="m">
				<Glyph name="brain" size={16} />
				<span className={chat.titles}>
					<strong>{t(locale, 'Memory')}</strong>
					<small data-memory-count>{memoryCount(locale, facts.length)}</small>
				</span>
				<span className={s.gap} />
				<SearchField
					className={s.filter}
					locale={locale}
					label={t(locale, 'Filter memory')}
					value={query}
					inputRef={filter}
					onChange={setQuery}
					onKeyDown={(event) => {
						if (event.key === 'Escape' && query) {
							event.preventDefault();
							setQuery('');
						} else if (event.key === 'ArrowDown' && order[0]) {
							event.preventDefault();
							setCursor(order[0]);
							list.current?.focus();
						}
					}}
				/>
				<Button variant="ghost" onClick={add}>
					<Glyph name="plus" size={13} />
					{t(locale, 'Add')}
				</Button>
			</header>
			{!doc ? (
				<div className={s.scroll}>
					<div className={s.column}>
						<SkeletonRows count={6} height={44} />
					</div>
				</div>
			) : !facts.length && !editing ? (
				<EmptyState glyph="brain" title={t(locale, 'No memories yet')}>
					<Button onClick={add}>
						<Glyph name="plus" size={13} />
						{t(locale, 'Add')}
					</Button>
				</EmptyState>
			) : (
				<div className={s.scroll}>
					<div
						className={s.column}
						ref={list}
						role="listbox"
						tabIndex={0}
						aria-label={t(locale, 'Memory')}
						aria-activedescendant={cursor ? `memory-${cursor}` : undefined}
						onKeyDown={keys}>
						{groups.map((group) => {
							const shut = folded.includes(group.kind) && !needle;
							const adding = editing?.id === null && editing.kind === group.kind;
							return (
								<section key={group.kind} className={s.group} data-memory-group={group.kind}>
									<FoldButton
										className={s.fold}
										open={!shut}
										onClick={() =>
											setFolded((list) =>
												shut ? list.filter((kind) => kind !== group.kind) : [...list, group.kind]
											)
										}>
										{`${t(locale, group.name)} · ${new Intl.NumberFormat(locale).format(group.rows.length)}`}
									</FoldButton>
									{!shut && adding && (
										<Editor
											locale={locale}
											editing={editing}
											projects={projects}
											onChange={setEditing}
											onSave={save}
											onCancel={() => setEditing(null)}
										/>
									)}
									{!shut &&
										group.rows.map((entry) =>
											editing?.id === entry.id ? (
												<Editor
													key={entry.id}
													locale={locale}
													editing={editing}
													projects={projects}
													onChange={setEditing}
													onSave={save}
													onCancel={() => {
														setEditing(null);
														list.current?.focus();
													}}
												/>
											) : (
												<Row
													key={entry.id}
													entry={entry}
													locale={locale}
													project={projectOf(entry.project)}
													projects={projects}
													source={source(entry)}
													current={cursor === entry.id}
													lit={glow === entry.id}
													onSelect={() => setCursor(entry.id)}
													onEdit={() =>
														setEditing({
															id: entry.id,
															text: entry.text,
															kind: entry.kind,
															project: entry.project ?? null,
														})
													}
													onForget={() => forget(entry)}
												/>
											)
										)}
								</section>
							);
						})}
						{needle && !shown.length && <p className={s.none}>{t(locale, 'No matches')}</p>}
					</div>
				</div>
			)}
		</section>
	);
}
function Row({
	entry,
	locale,
	project,
	projects,
	source,
	current,
	lit,
	onSelect,
	onEdit,
	onForget,
}: {
	entry: MemoryEntry;
	locale: Locale;
	project: number;
	projects: readonly Project[];
	source: { text: string; open: (() => void) | null };
	current: boolean;
	lit: boolean;
	onSelect(): void;
	onEdit(): void;
	onForget(): void;
}) {
	const own = project >= 0 ? projects[project]! : null;
	return (
		<div
			id={`memory-${entry.id}`}
			role="option"
			aria-selected={current}
			className={s.row}
			data-memory-row={entry.id}
			data-new={!entry.seen || undefined}
			data-lit={lit || undefined}
			onClick={onSelect}
			onDoubleClick={onEdit}>
			<span className={s.fact}>
				<span>{entry.text}</span>
				{!entry.seen && <i className={s.dot} aria-label={t(locale, 'New')} />}
			</span>
			<span className={s.line} data-size="s">
				{own && (
					<>
						<span className={s.project}>
							<ProjectIcon project={own} slot={project} size={14} />
							{own.name}
						</span>
						<i>·</i>
					</>
				)}
				{source.open ? (
					<button
						type="button"
						className={s.source}
						onClick={(event) => {
							event.stopPropagation();
							source.open!();
						}}>
						{source.text}
					</button>
				) : (
					<span className={s.source}>{source.text}</span>
				)}
				<span className={s.gap} />
				<time className={s.date} dateTime={entry.updated}>
					{relativeAge(locale, entry.updated)}
				</time>
				<span className={s.actions}>
					<Button
						variant="ghost"
						onClick={(event) => {
							event.stopPropagation();
							onEdit();
						}}>
						{t(locale, 'Edit (memory)')}
					</Button>
					<Button
						variant="ghost"
						onClick={(event) => {
							event.stopPropagation();
							onForget();
						}}>
						{t(locale, 'Forget')}
					</Button>
				</span>
			</span>
		</div>
	);
}
/** Edit and Add: the fact as a field in place (`↩` saves, `Esc` cancels), its kind and project as popups beside it. */
function Editor({
	locale,
	editing,
	projects,
	onChange,
	onSave,
	onCancel,
}: {
	locale: Locale;
	editing: Editing;
	projects: readonly Project[];
	onChange(next: Editing): void;
	onSave(): void;
	onCancel(): void;
}) {
	const [menu, setMenu] = useState<'kind' | 'project' | null>(null),
		kindButton = useRef<HTMLButtonElement>(null),
		projectButton = useRef<HTMLButtonElement>(null);
	const project = projects.find((item) => item.id === editing.project);
	return (
		<div className={s.editor} data-size="s" data-memory-editor={editing.id ?? 'new'}>
			<TextInput
				className={s.input}
				autoFocus
				value={editing.text}
				maxLength={500}
				aria-label={t(locale, 'A fact in one line')}
				placeholder={t(locale, 'A fact in one line')}
				onChange={(event) => onChange({ ...editing, text: event.target.value })}
				onKeyDown={(event) => {
					if (event.key === 'Enter') {
						event.preventDefault();
						onSave();
					} else if (event.key === 'Escape') {
						event.preventDefault();
						event.stopPropagation();
						onCancel();
					}
				}}
			/>
			<Button
				ref={kindButton}
				disclosure
				aria-expanded={menu === 'kind'}
				aria-label={t(locale, 'Fact kind')}
				onClick={() => setMenu(menu === 'kind' ? null : 'kind')}>
				{t(locale, kindNames[editing.kind])}
				<Glyph name="chevron-down" size={9} />
			</Button>
			<Button
				ref={projectButton}
				disclosure
				aria-expanded={menu === 'project'}
				onClick={() => setMenu(menu === 'project' ? null : 'project')}>
				{project?.name ?? t(locale, 'No project')}
				<Glyph name="chevron-down" size={9} />
			</Button>
			<MenuPopover
				open={menu === 'kind'}
				onClose={() => setMenu(null)}
				anchor={kindButton}
				label={t(locale, 'Fact kind')}
				locale={locale}
				focus="checked">
				{memoryGroups.map((group) => (
					<MenuItem
						key={group.kind}
						kind="radio"
						checked={editing.kind === group.kind}
						onSelect={() => onChange({ ...editing, kind: group.kind })}>
						{t(locale, kindNames[group.kind])}
					</MenuItem>
				))}
			</MenuPopover>
			<MenuPopover
				open={menu === 'project'}
				onClose={() => setMenu(null)}
				anchor={projectButton}
				label={t(locale, 'Project')}
				locale={locale}
				focus="checked">
				<MenuItem
					kind="radio"
					checked={!editing.project}
					onSelect={() => onChange({ ...editing, project: null })}>
					{t(locale, 'No project')}
				</MenuItem>
				{projects.map((item, slot) => (
					<MenuItem
						key={item.id}
						kind="radio"
						checked={editing.project === item.id}
						icon={<ProjectIcon project={item} slot={slot} size={14} />}
						onSelect={() => onChange({ ...editing, project: item.id })}>
						{item.name}
					</MenuItem>
				))}
			</MenuPopover>
		</div>
	);
}
