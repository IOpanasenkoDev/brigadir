import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { t, type AgentTask, type Locale, type PanelFeed } from '@brigadir/core';
import { useTaskState, withBuffer } from './task-state';
import type { EditorModel } from './editor-model';
import type { PanelWireAction } from './panel-actions';
import { CodeEditor } from './CodeEditor';
import { ClosingNotice } from './ClosingNotice';
import { tabStripStyles } from './ui/TabStrip';
import { useTabStrip } from './ui/use-tab-strip';
import { FileIcon } from './ui/FileIcon';
import { Glyph } from './ui/Glyph';
import { showToast, toastError } from './ui/Toast';
import { SurfaceBoundary } from './ui/ErrorBoundary';
import styles from './DetachedPanel.module.css';
import taskStyles from './TaskView.module.css';

const fileName = (path: string) => path.split('/').at(-1) || path;
/** The last file the main window showed here, by its place's generation and count: a remount does not show it again. */
let lastReveal = '';

/**
 * spec/task-window#detached-panel «Editor of the Files window»: the tree in a 280 px column and the task window's editor beside it,
 * under a strip of this window's file tabs. The tabs live in this window's task state (memory only); a file the main window has
 * open opens there instead («One file, one window»).
 */
export function DetachedFiles({
	task,
	locale,
	feed,
	send,
	tree,
}: {
	task: AgentTask;
	locale: Locale;
	feed: PanelFeed | null;
	send(action: PanelWireAction): void;
	/** The Files tab, with its clicks opening files here. */
	tree(open: (id: string, path?: string) => void): ReactNode;
}) {
	const [{ editorTabs, activeEditor }, setTask] = useTaskState(task);
	const [closing, setClosing] = useState<EditorModel[]>([]);
	const mainFiles = useRef<string[]>([]);
	mainFiles.current = (feed?.editorFiles as string[] | undefined) ?? [];
	const agentBusy = Boolean(feed?.agentBusy);
	const active = editorTabs.find((tab) => tab.document.id === activeEditor) ?? editorTabs.at(-1);
	const strip = useTabStrip(active?.document.id);
	const failOpen = (path: string) =>
		toastError(t(locale, 'Could not open {file}.').replace('{file}', fileName(path)));

	async function open(id: string, path?: string, line?: number) {
		const showThere = (fileId: string) =>
			send({ kind: 'showFile', id: fileId, line: line ?? null });
		if (mainFiles.current.includes(id)) return showThere(id);
		try {
			const document = await window.brigadir.readEditorFile(task, id);
			if (document.state !== 'text') {
				showToast(
					t(
						locale,
						document.state === 'binary'
							? 'The binary file {file} does not open in the editor.'
							: '{file} is too large for the editor.'
					).replace('{file}', fileName(document.path))
				);
				return;
			}
			if (mainFiles.current.includes(document.id)) return showThere(document.id);
			setTask((state) => ({
				editorTabs: withBuffer(state, document),
				activeEditor: document.id,
				...(line !== undefined ? { editorTarget: { id: document.id, line, focus: true } } : {}),
			}));
		} catch {
			failOpen(path ?? id);
		}
	}
	async function close(model: EditorModel) {
		try {
			await window.brigadir.releaseEditorFile(task, model.document.id);
			setClosing((list) => list.filter((item) => item !== model));
			setTask((state) => {
				const index = state.editorTabs.indexOf(model),
					rest = state.editorTabs.filter((tab) => tab !== model),
					next = rest[Math.min(Math.max(index, 0), rest.length - 1)];
				return {
					editorTabs: rest,
					...(state.activeEditor === model.document.id
						? { activeEditor: next?.document.id ?? null }
						: {}),
				};
			});
		} catch {
			toastError(
				t(locale, 'Could not close {file}.').replace('{file}', fileName(model.document.path))
			);
		}
	}
	// spec/editor#closing-tabs: a dirty buffer asks first.
	const closeTab = (model: EditorModel) => (model.dirty ? setClosing([model]) : void close(model));

	// The main window learns which files are open here, so it shows them here («One file, one window»).
	const ids = editorTabs.map((tab) => tab.document.id).join('\n');
	useEffect(() => {
		send({ kind: 'editorFiles', ids: ids ? ids.split('\n') : [] });
	}, [ids, send]);
	// A file of this window opened from the main window: its tab comes forward, at the line asked for.
	const reveal = feed?.revealFile as
		{ id: string; line: number | null; n: number } | null | undefined;
	useEffect(() => {
		if (!reveal || !feed) return;
		const key = `${task.projectId}/${task.id}/${feed.generation}/${reveal.n}`;
		if (key === lastReveal) return;
		lastReveal = key;
		void open(reveal.id, undefined, reveal.line ?? undefined);
	}, [reveal?.n, feed?.generation]);

	const stripKeys = (event: KeyboardEvent<HTMLElement>) => {
		if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
		const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
		const index = tabs.indexOf(event.target as HTMLButtonElement);
		if (index < 0) return;
		event.preventDefault();
		const next =
			event.key === 'Home'
				? 0
				: event.key === 'End'
					? tabs.length - 1
					: (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
		tabs[next]?.click();
		tabs[next]?.focus();
	};

	return (
		<div className={styles.files}>
			<section
				className={`${taskStyles.changes} ${styles.panel}`}
				data-files-tree={active ? 'beside' : undefined}
				aria-label={t(locale, 'Files')}>
				{tree((id, path) => void open(id, path))}
			</section>
			{active && (
				<div className={styles.editor}>
					<div
						ref={strip}
						className={`${tabStripStyles.tabs} ${tabStripStyles.documents}`}
						data-size="s"
						data-group-focused
						role="tablist"
						aria-label={t(locale, 'Documents')}
						onKeyDown={stripKeys}>
						{editorTabs.map((model) => {
							const { id, path } = model.document,
								selected = model === active;
							return (
								<div
									key={id}
									className={tabStripStyles.tab}
									data-document-tab
									data-active={selected}
									data-dirty={model.dirty && !model.saving}
									onMouseDown={(event) => {
										if (event.button === 1) event.preventDefault();
									}}
									onAuxClick={(event) => {
										if (event.button !== 1) return;
										event.preventDefault();
										if (!model.saving) closeTab(model);
									}}>
									<button
										role="tab"
										aria-selected={selected}
										tabIndex={selected ? 0 : -1}
										aria-label={path}
										title={path}
										onClick={() => setTask({ activeEditor: id })}>
										<FileIcon name={fileName(path)} />
										<span className={tabStripStyles.label}>
											<span className={tabStripStyles.name}>{fileName(path)}</span>
										</span>
										{/* Unsaved: a dot in the ×'s place (the × comes back under the pointer). */}
										{model.dirty && !model.saving && (
											<span
												className={tabStripStyles.dirty}
												role="img"
												aria-label={t(locale, 'Unsaved')}
											/>
										)}
									</button>
									<button
										className={tabStripStyles.close}
										disabled={model.saving}
										aria-label={`${t(locale, 'Close file')} · ${path}`}
										onClick={() => closeTab(model)}>
										<Glyph name="close" size={9} />
									</button>
								</div>
							);
						})}
					</div>
					<ClosingNotice
						locale={locale}
						closing={closing}
						onKeep={() => setClosing([])}
						onDiscard={() => {
							for (const model of closing) void close(model);
						}}
					/>
					<div className={styles.editorBody}>
						<SurfaceBoundary surface="documents" locale={locale} resetKey={active.document.id}>
							<CodeEditor
								key={active.document.id}
								model={active}
								task={task}
								locale={locale}
								agentBusy={agentBusy}
								changed={() => setTask((state) => ({ editorTabs: [...state.editorTabs] }))}
								onReviewChanged={async () => send({ kind: 'reload' })}
								onCompose={async (text, focus = true, immediate = false, name, after) => {
									send({
										kind: 'compose',
										text,
										focus,
										immediate,
										name: name ?? null,
										after: after ?? null,
									});
									return true;
								}}
							/>
						</SurfaceBoundary>
					</div>
				</div>
			)}
		</div>
	);
}
