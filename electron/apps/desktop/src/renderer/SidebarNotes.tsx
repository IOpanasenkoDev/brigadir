import { useEffect, useMemo, useState } from 'react';
import {
	relativeAge,
	t,
	type Locale,
	type NoteDocument,
	type NoteSummary,
	type Project,
} from '@brigadir/core';
import { useNotes } from './NotesScreen';
import { SearchField } from './ui/PanelSearch';
import { IconButton } from './ui/Controls';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { Glyph } from './ui/Glyph';
import { ProjectIcon, projectToneStyle } from './ui/ProjectIcon';
import { SidebarGroup } from './SidebarGroup';
import { toastError } from './ui/Toast';
import { SkeletonRows } from './ui/Loading';
import styles from './App.module.css';

/**
 * spec/sidebar#section-rail: the sidebar of the Notes section — the filter field and New note,
 * then the notes in `SidebarGroup`s as the tasks are drawn (rule 17): `No project` first, then each project with notes, its header ending
 * with `New note` in that project. A row is the
 * task row: the note glyph, the title, «edited … · N tasks». A row opens the note on the Notes screen; its menu and the
 * delete confirmation are the screen's (spec/notifications-slack-notes-and-schedules#notes).
 */
export function SidebarNotes({
	locale,
	projects,
	colors,
	selected,
	onOpen,
	onCreateTask,
}: {
	locale: Locale;
	projects: Project[];
	colors: Map<string, number>;
	selected: string | null;
	onOpen(id: string): void;
	onCreateTask(note: NoteDocument): void;
}) {
	const notes = useNotes(),
		[query, setQuery] = useState(''),
		[found, setFound] = useState<{ query: string; ids: ReadonlySet<string> } | null>(null),
		[collapsed, setCollapsed] = useState<string[]>([]),
		[deleting, setDeleting] = useState<NoteSummary | null>(null);
	const needle = query.trim().toLowerCase();
	// spec/notifications-slack-notes-and-schedules#notes-entry: titles match at once; main reads the texts and adds the notes they match.
	useEffect(() => {
		if (!needle) return setFound(null);
		let active = true;
		const timer = setTimeout(
			() =>
				void window.brigadir.searchNotes(needle).then(
					(ids) => active && setFound({ query: needle, ids: new Set(ids) }),
					() => {}
				),
			120
		);
		return () => {
			active = false;
			clearTimeout(timer);
		};
	}, [needle, notes]);
	const shown = useMemo(
		() =>
			(notes ?? []).filter(
				(note) =>
					!needle ||
					note.title.toLowerCase().includes(needle) ||
					(found?.query === needle && found.ids.has(note.id))
			),
		[notes, needle, found]
	);
	const groups = useMemo(() => {
		// spec/notifications-slack-notes-and-schedules#notes-entry: a note whose project is not in the workspace is listed under «No project».
		const known = new Set(projects.map((project) => project.id));
		const group = (note: NoteSummary) =>
			note.project && known.has(note.project) ? note.project : '';
		return [
			{ id: '', project: undefined as Project | undefined },
			...projects.map((project) => ({ id: project.id, project })),
		]
			.map((item) => ({ ...item, rows: shown.filter((note) => group(note) === item.id) }))
			.filter((item) => item.rows.length);
	}, [projects, shown]);
	const create = (project: string | null) =>
		void window.brigadir
			.createNote(project, '')
			.then(onOpen)
			.catch(() => toastError(t(locale, 'Could not create the note.')));
	const menu = async (note: NoteSummary) => {
		const action = await window.brigadir.noteMenu(note.id);
		if (action === 'delete') setDeleting(note);
		else if (action === 'task') onCreateTask(await window.brigadir.readNote(note.id));
		else if (action) onOpen(note.id);
	};
	const fold = (id: string) =>
		setCollapsed((list) =>
			list.includes(id) ? list.filter((item) => item !== id) : [...list, id]
		);
	return (
		<>
			<div className={styles.taskFilter} data-size="m">
				<SearchField
					className={styles.taskFilterField}
					locale={locale}
					label={t(locale, 'Filter notes')}
					value={query}
					onChange={setQuery}
					onKeyDown={(event) => {
						if (event.key === 'Escape' && query) {
							event.preventDefault();
							setQuery('');
						}
					}}
				/>
				<IconButton label={t(locale, 'New note')} onClick={() => create(null)}>
					<Glyph name="plus" size={14} />
				</IconButton>
			</div>
			<div data-sidebar-list data-sidebar-notes className={styles.projectList}>
				{!notes ? (
					<SkeletonRows count={4} height={46} />
				) : !groups.length ? (
					<p className={styles.muted}>{t(locale, needle ? 'No matches' : 'No notes yet')}</p>
				) : (
					groups.map(({ id, project, rows }) => {
						const name = project?.name ?? t(locale, 'No project');
						return (
							<SidebarGroup
								key={id || '-'}
								locale={locale}
								name={name}
								glyph="note"
								icon={
									project && (
										<ProjectIcon project={project} slot={colors.get(project.id) ?? 0} size={22} />
									)
								}
								tone={project && projectToneStyle(project, colors.get(project.id) ?? 0)}
								title={project?.path}
								count={rows.length}
								action={
									project && (
										<IconButton
											size="s"
											hint={t(locale, 'New note')}
											label={`${t(locale, 'New note')} · ${project.name}`}
											data-note-new={project.id}
											onClick={() => create(project.id)}>
											<Glyph name="plus" size={14} />
										</IconButton>
									)
								}
								shut={collapsed.includes(id)}
								onFold={() => fold(id)}
								data-notes-group={id || 'none'}>
								{rows.map((note) => (
									<button
										key={note.id}
										className={styles.task}
										data-sidebar-note={note.id}
										aria-pressed={note.id === selected}
										title={note.title || t(locale, 'Untitled note')}
										onClick={() => onOpen(note.id)}
										onContextMenu={(event) => {
											event.preventDefault();
											void menu(note);
										}}>
										<span className={styles.noteGlyph}>
											<Glyph name="note" size={15} />
										</span>
										<span className={styles.taskCopy}>
											<span className={styles.taskHead}>
												<span className={styles.taskTitle}>
													{note.title || t(locale, 'Untitled note')}
												</span>
											</span>
											<small className={styles.prLine}>
												<time dateTime={note.updatedAt}>{relativeAge(locale, note.updatedAt)}</time>
												{note.tasks > 0 && (
													<span title={t(locale, 'Tasks from this note')}>
														{' · '}
														<Glyph name="task-new" size={11} />
														{note.tasks}
													</span>
												)}
											</small>
										</span>
									</button>
								))}
							</SidebarGroup>
						);
					})
				)}
			</div>
			{deleting && (
				<ConfirmDialog
					title={t(locale, 'Delete the note?')}
					locale={locale}
					action={t(locale, 'Delete')}
					danger
					error={t(locale, 'Could not delete the note.')}
					cancel={() => setDeleting(null)}
					confirm={async () => {
						await window.brigadir.deleteNote(deleting.id);
						setDeleting(null);
					}}>
					<p>
						<b>{deleting.title || t(locale, 'Untitled note')}</b>
					</p>
					<p>{t(locale, 'The note and its chat will be deleted. Tasks from it stay.')}</p>
				</ConfirmDialog>
			)}
		</>
	);
}
