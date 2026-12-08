import { useEffect, useRef, useState, type ReactNode } from 'react';
import { t, type AgentTask, type Locale, type PanelFeed } from '@brigadir/core';
import { setEditorGate, useTaskState, withBuffer } from './task-state';
import type { EditorModel } from './editor-model';
import type { PanelWireAction } from './panel-actions';
import { CodeEditor } from './CodeEditor';
import { ClosingNotice } from './ClosingNotice';
import { DocumentStrip } from './ui/DocumentStrip';
import { FileIcon } from './ui/FileIcon';
import { showToast, toastError } from './ui/Toast';
import { SurfaceBoundary } from './ui/ErrorBoundary';
import styles from './DetachedPanel.module.css';
import { DetachedColumn, type ColumnSize } from './DetachedColumn';

const fileName = (path: string) => path.split('/').at(-1) || path;
/** The last file the main window showed here, by its place's generation and count: a remount does not show it again. */
let lastReveal = '';

/**
 * spec/task-window#detached-panel «Editor of the Files window»: the tree in a 280 px column and the task window's editor beside it,
 * under a strip of this window's file tabs. The tabs live in this window's task state (memory only); a file opens here only once
 * the main window granted it, and opens there when it has it open («One file, one window»).
 */
export function DetachedFiles({
	task,
	locale,
	feed,
	send,
	request,
	column,
	tree,
}: {
	task: AgentTask;
	locale: Locale;
	feed: PanelFeed | null;
	send(action: PanelWireAction): void;
	/** An action whose outcome the main window answers: a claim of a file, code for the composer. */
	request(action: PanelWireAction): Promise<boolean>;
	/** The tree column's width. */
	column: ColumnSize;
	/** The Files tab, with its clicks opening files here. */
	tree(open: (id: string, path?: string) => void): ReactNode;
}) {
	const [{ editorTabs, activeEditor }, setTask] = useTaskState(task);
	const [closing, setClosing] = useState<EditorModel[]>([]);
	const tabsNow = useRef(editorTabs);
	tabsNow.current = editorTabs;
	const agentBusy = Boolean(feed?.agentBusy);
	const active = editorTabs.find((tab) => tab.document.id === activeEditor) ?? editorTabs.at(-1);
	const failOpen = (path: string) =>
		toastError(t(locale, 'Could not open {file}.').replace('{file}', fileName(path)));

	// «One file, one window»: a file not open here yet is claimed from the main window, which answers in the order of its own
	// opens; one it has open is shown there.
	const ownHere = (id: string) => tabsNow.current.some((tab) => tab.document.id === id);
	async function claim(id: string, line: number | null) {
		if (ownHere(id) || (await request({ kind: 'claimFile', id }))) return true;
		send({ kind: 'showFile', id, line });
		return false;
	}
	// Search, file links and Go to Definition of this window's editor go through the same claim.
	const claimNow = useRef(claim);
	claimNow.current = claim;
	useEffect(
		() => setEditorGate(task, async (id, line) => !(await claimNow.current(id, line))),
		[task.projectId, task.id]
	);
	async function open(id: string, path?: string, line?: number) {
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
			if (!(await claim(document.id, line ?? null))) return;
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

	return (
		<div className={styles.files}>
			<DetachedColumn
				locale={locale}
				size={column}
				beside={Boolean(active)}
				label={t(locale, 'Files')}>
				{tree((id, path) => void open(id, path))}
			</DetachedColumn>
			{active && (
				<div className={styles.editor}>
					<DocumentStrip
						locale={locale}
						closeLabel={t(locale, 'Close file')}
						active={active.document.id}
						tabs={editorTabs.map((model) => ({
							id: model.document.id,
							name: fileName(model.document.path),
							title: model.document.path,
							label: model.document.path,
							icon: <FileIcon name={fileName(model.document.path)} />,
							dirty: model.dirty,
							busy: model.saving,
						}))}
						onSelect={(id) => setTask({ activeEditor: id })}
						onClose={(id) => {
							const model = editorTabs.find((tab) => tab.document.id === id);
							if (model) closeTab(model);
						}}
					/>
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
								// The draft here clears only when the main window's composer took the code.
								onCompose={(text, focus = true, immediate = false, name, after) =>
									request({
										kind: 'compose',
										text,
										focus,
										immediate,
										name: name ?? null,
										after: after ?? null,
									})
								}
							/>
						</SurfaceBoundary>
					</div>
				</div>
			)}
		</div>
	);
}
