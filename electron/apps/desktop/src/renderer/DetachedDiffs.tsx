import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
	t,
	type AgentTask,
	type ChangedFile,
	type ChangesSnapshot,
	type FileDiff,
	type Locale,
	type PanelFeed,
	type ReviewSnapshot,
} from '@brigadir/core';
import { setDetachedViewer, useTaskState } from './task-state';
import { useWorkspace } from './store';
import {
	forgetCommitDiff,
	keepCommitDiff,
	readCommitDiff,
	type CommitDiffEntry,
	type CommitDiffSource,
} from './commit-diffs';
import type { PanelHost, PanelWireAction } from './panel-actions';
import type { TaskPanelData } from './TaskPanel';
import { DiffView } from './DiffView';
import { PRDiffView, PRFileOpening, type PRCrumb, type PROpening } from './PRDiffView';
import { PROverview } from './PROverview';
import { deliverPrompt } from './pr-agent';
import { DocumentStrip, type DocumentStripTab } from './ui/DocumentStrip';
import { tabStripStyles } from './ui/TabStrip';
import { FileIcon } from './ui/FileIcon';
import { Glyph } from './ui/Glyph';
import { SkeletonText } from './ui/Loading';
import { showToast, toastError } from './ui/Toast';
import { SurfaceBoundary } from './ui/ErrorBoundary';
import styles from './DetachedPanel.module.css';
import taskStyles from './TaskView.module.css';
import editorStyles from './CodeEditor.module.css';

type Ref = { scopeId: string; number: number };
/**
 * A tab of the viewer: a task change (by its scope and path, so a new snapshot keeps it), a commit file, a PR file, a PR overview.
 * Commit and PR files keep only their entry; the diff itself lives in the work area's cache (`commit-diffs`) and is read
 * again when an evicted one is shown. A PR file has no entry until its first diff comes.
 */
type DiffTab =
	| { kind: 'change'; key: string }
	| { kind: 'commit'; key: string; entry: CommitDiffEntry }
	| {
			kind: 'pr';
			key: string;
			ref: Ref;
			path: string;
			entry: CommitDiffEntry | null;
			/** `overview`: the tab `Back` returns to — the Overview for a summary link, the file a definition was opened from. */
			crumb: (PRCrumb & { overview: string }) | null;
	  }
	| { kind: 'overview'; key: string; ref: Ref };
type Viewer = { tabs: DiffTab[]; active: string | null };

const fileName = (path: string) => path.split('/').at(-1) || path;
const overviewKey = (ref: Ref) => `overview:${ref.number}:${ref.scopeId}/overview`;
const prKey = (ref: Ref, path: string) => `pr:${ref.number}:${ref.scopeId}/${path}`;
/** The viewer of each task, kept while the window lives (spec/task-window#detached-panel «Viewer of the Changes and PR windows»). */
const viewers = new Map<string, Viewer>();
/**
 * spec/pull-requests-and-ci#hand-to-agent: the task that owns the PR (`task.pullRequests`), as the work area's Overview finds it;
 * the shown task when none does. The same lookup as the Overview in `TaskView.tsx`.
 */
const prOwner = (task: AgentTask, ref: Ref) =>
	useWorkspace
		.getState()
		.workspace?.tasks.find(
			(item) =>
				item.projectId === task.projectId && item.pullRequests?.[ref.scopeId]?.number === ref.number
		) ?? task;

/** The host methods that open what the tab shows; the viewer takes them in its own window. */
export type DiffOpeners = Pick<
	PanelHost,
	'selectChange' | 'whyChange' | 'openHistoryDiff' | 'openPROverview' | 'openPRFile'
>;

/**
 * spec/task-window#detached-panel «Viewer of the Changes and PR windows»: the tab's list in a 280 px column and the work area's
 * diff viewer beside it, under a strip of its tabs.
 */
export function DetachedDiffs({
	task,
	locale,
	projectName,
	feed,
	send,
	request,
	columnMinimum,
	list,
}: {
	task: AgentTask;
	locale: Locale;
	projectName: string;
	feed: PanelFeed | null;
	send(action: PanelWireAction): void;
	/** An action whose outcome the main window answers: code for the composer. */
	request(action: PanelWireAction): Promise<boolean>;
	/** The width the list's one-row header needs, when it needs more than the column's 280 px. */
	columnMinimum?: number | null;
	/** The tab's list, with its clicks opening here and its rows pressed for what is shown here. */
	list(
		openers: DiffOpeners,
		shown: Pick<TaskPanelData, 'activeChange' | 'prActive' | 'prOpening'>
	): ReactNode;
}) {
	const taskKey = `${task.projectId}/${task.id}`;
	const [viewer, setViewerState] = useState<Viewer>(
		() => viewers.get(taskKey) ?? { tabs: [], active: null }
	);
	const setViewer = (change: (current: Viewer) => Viewer) =>
		setViewerState((current) => {
			const next = change(current);
			viewers.set(taskKey, next);
			return next;
		});
	const [, setTask] = useTaskState(task);
	const changes = (feed?.changes as ChangesSnapshot | null | undefined) ?? null;
	const agentBusy = Boolean(feed?.agentBusy);
	const active = viewer.tabs.find((tab) => tab.key === viewer.active) ?? null;
	const changeFile = (key: string) =>
		changes?.files.find((file) => `${file.scopeId}/${file.path}` === key);

	const show = (tab: DiffTab) =>
		setViewer((current) => ({
			tabs: current.tabs.some((item) => item.key === tab.key)
				? current.tabs.map((item) => (item.key === tab.key ? { ...item, ...tab } : item))
				: [...current.tabs, tab],
			active: tab.key,
		}));
	const close = (key: string) =>
		setViewer((current) => {
			const index = current.tabs.findIndex((tab) => tab.key === key),
				rest = current.tabs.filter((tab) => tab.key !== key),
				closed = current.tabs[index];
			// A closed commit or PR file drops its cached diff, as in the work area.
			if ((closed?.kind === 'commit' || closed?.kind === 'pr') && closed.entry)
				forgetCommitDiff(task, key, closed.entry);
			return {
				tabs: rest,
				active:
					current.active === key
						? (rest[Math.min(Math.max(index, 0), rest.length - 1)]?.key ?? null)
						: current.active,
			};
		});

	/** The diff of the shown commit or PR file, read through the cache; `diff` null — it could not be read. */
	const [loaded, setLoaded] = useState<{
		key: string;
		entry: CommitDiffEntry;
		diff: FileDiff | null;
	} | null>(null);
	const activeEntry = active?.kind === 'commit' || active?.kind === 'pr' ? active.entry : null;
	const activeDiff =
		loaded && activeEntry && loaded.key === active?.key && loaded.entry === activeEntry
			? loaded
			: null;
	useEffect(() => {
		if (!active || !activeEntry || activeDiff) return;
		const key = active.key;
		let live = true;
		readCommitDiff(task, key, activeEntry).then(
			(diff) => {
				if (live) setLoaded({ key, entry: activeEntry, diff });
			},
			() => {
				if (live) setLoaded({ key, entry: activeEntry, diff: null });
			}
		);
		return () => {
			live = false;
		};
	}, [active?.key, activeEntry]);
	const showCommit = (key: string, diff: FileDiff, source: CommitDiffSource) => {
		const entry = keepCommitDiff(task, key, diff, source);
		setLoaded({ key, entry, diff });
		show({ kind: 'commit', key, entry });
	};

	/**
	 * spec/pull-requests-and-ci#pr-files: a PR file shows that it is opening (the branch fetch, then the file) until its diff comes.
	 * A click on another file replaces a tab that never got its diff, so only the file clicked last opens, as in the work area.
	 */
	const [opening, setOpening] = useState<PROpening | null>(null);
	const prRequest = useRef('');
	const openingNow = useRef<PROpening | null>(null);
	const showOpening = (value: PROpening | null) => {
		openingNow.current = value;
		setOpening(value);
	};
	async function openPRFile(
		ref: Ref,
		path: string,
		line: number | null,
		crumb?: PRCrumb,
		back?: string
	) {
		const key = prKey(ref, path),
			tabCrumb = crumb ? { ...crumb, overview: back ?? overviewKey(ref) } : null,
			superseded = openingNow.current?.key !== key ? openingNow.current?.key : undefined;
		setViewer((current) => {
			const tabs = current.tabs.filter(
				(tab) => !(tab.key === superseded && tab.kind === 'pr' && !tab.entry)
			);
			return {
				tabs: tabs.some((tab) => tab.key === key)
					? tabs.map((tab) =>
							tab.key === key && tab.kind === 'pr' ? { ...tab, crumb: tabCrumb } : tab
						)
					: [...tabs, { kind: 'pr', key, ref, path, entry: null, crumb: tabCrumb }],
				active: key,
			};
		});
		if (line) setTask({ diffLineTarget: line });
		if (prRequest.current === key) return;
		prRequest.current = key;
		const current = () => prRequest.current === key;
		const state: PROpening = {
			...ref,
			path,
			key,
			phase: 'file',
			placeholder: !viewer.tabs.some((tab) => tab.key === key && tab.kind === 'pr' && tab.entry),
			retry: () => void openPRFile(ref, path, line, crumb, back),
		};
		showOpening(state);
		try {
			const trees = window.brigadir.preparePullRequestTrees(task, ref);
			let ready = false;
			void trees.then(
				() => (ready = true),
				() => (ready = true)
			);
			const slow = setTimeout(() => {
				if (!ready && current()) showOpening({ ...state, phase: 'branch' });
			}, 150);
			await trees.catch(() => {});
			clearTimeout(slow);
			if (current()) showOpening(state);
			const diff = await window.brigadir.readPullRequestFileDiff(task, ref, path),
				entry = keepCommitDiff(task, key, diff, {
					kind: 'pr',
					ref,
					path,
					revision: diff.afterLabel ?? '',
					id: diff.file.id,
				});
			if (!current()) {
				forgetCommitDiff(task, key, entry);
				return;
			}
			setLoaded({ key, entry, diff });
			setViewer((viewer) => ({
				...viewer,
				tabs: viewer.tabs.map((item) =>
					item.key === key && item.kind === 'pr' ? { ...item, entry } : item
				),
			}));
			showOpening(null);
		} catch {
			if (current()) showOpening({ ...state, phase: 'failed' });
		} finally {
			if (current()) prRequest.current = '';
		}
	}
	const openers: DiffOpeners = {
		selectChange: (key) => show({ kind: 'change', key }),
		whyChange: (fileId, key) => {
			show({ kind: 'change', key });
			setTask({ whyFile: fileId });
		},
		openHistoryDiff: showCommit,
		openPROverview: (ref) => show({ kind: 'overview', key: overviewKey(ref), ref }),
		openPRFile: (ref, path, line) => void openPRFile(ref, path, line),
	};
	// A PR file tab without its diff and not opening (the window went to another task while it loaded) opens again when shown.
	useEffect(() => {
		if (
			active?.kind === 'pr' &&
			!active.entry &&
			!prRequest.current &&
			openingNow.current?.key !== active.key
		)
			void openPRFile(
				active.ref,
				active.path,
				null,
				active.crumb ?? undefined,
				active.crumb?.overview
			);
	}, [active?.key]);
	// A diff or a file the task state is asked to show (a quick question, a History file, a link) comes here, not to the main window.
	const latest = useRef({ show, showCommit, send, locale });
	latest.current = { show, showCommit, send, locale };
	useEffect(
		() =>
			setDetachedViewer({
				diff: (target, key, entry) => {
					if (`${target.projectId}/${target.id}` !== taskKey) return;
					if (!entry) return latest.current.show({ kind: 'change', key });
					readCommitDiff(target, key, entry).then(
						(diff) => latest.current.showCommit(key, diff, entry.source),
						() =>
							toastError(
								t(latest.current.locale, 'Could not open {file}.').replace(
									'{file}',
									fileName(entry.file.path)
								)
							)
					);
				},
				// A file link or `Go to Definition`: the main window's editor (or the Files window) without raising it.
				editor: (target, id, line) => {
					if (`${target.projectId}/${target.id}` === taskKey)
						latest.current.send({ kind: 'editFile', id, line });
				},
			}),
		[taskKey]
	);
	const activeFile = active?.kind === 'change' ? changeFile(active.key) : undefined;
	const shown = {
		activeChange: activeFile?.id ?? null,
		prActive:
			active?.kind === 'pr' && active.entry
				? { scopeId: active.ref.scopeId, number: active.ref.number, path: active.entry.file.path }
				: null,
		prOpening:
			opening && opening.phase !== 'failed'
				? { scopeId: opening.scopeId, number: opening.number, path: opening.path }
				: null,
	};
	// The review draft here clears only when the main window's composer took the code.
	const compose = (text: string, focus = true, immediate = false, name?: string, after?: string) =>
		request({ kind: 'compose', text, focus, immediate, name: name ?? null, after: after ?? null });

	const stripTab = (tab: DiffTab): DocumentStripTab => {
		if (tab.kind === 'overview')
			return {
				id: tab.key,
				name: t(locale, 'Overview'),
				title: `${t(locale, 'Overview')} · #${tab.ref.number}`,
				label: `${t(locale, 'Overview')} · #${tab.ref.number}`,
				icon: (
					<span className={tabStripStyles.glyph}>
						<Glyph name="pr-branch" size={14} />
					</span>
				),
				mark: `#${tab.ref.number}`,
			};
		const path = tab.key.slice(tab.key.indexOf('/') + 1);
		const opening = tab.kind === 'pr' && !tab.entry;
		return {
			id: tab.key,
			name: fileName(path),
			title: path,
			label: `${t(locale, 'Diff')} · ${path}`,
			icon: opening ? (
				<span
					className={tabStripStyles.opening}
					data-opening
					role="img"
					aria-label={t(locale, 'Opening…')}>
					<Glyph name="check-run" size={12} />
				</span>
			) : tab.kind === 'change' ? (
				<span className={tabStripStyles.diffSign}>±</span>
			) : (
				<FileIcon name={fileName(path)} />
			),
			mark:
				tab.kind === 'pr'
					? `#${tab.ref.number}`
					: tab.kind === 'commit' && tab.entry.source.kind === 'history'
						? `@${tab.entry.source.sha.slice(0, 7)}`
						: undefined,
		};
	};

	return (
		<div className={styles.files}>
			<section
				className={`${taskStyles.changes} ${styles.panel}`}
				data-files-tree={active ? 'beside' : undefined}
				data-header-column=""
				style={columnMinimum ? { minWidth: columnMinimum } : undefined}>
				{list(openers, shown)}
			</section>
			{active && (
				<div className={styles.editor}>
					<DocumentStrip
						locale={locale}
						closeLabel={t(locale, 'Close tab')}
						active={active.key}
						tabs={viewer.tabs.map(stripTab)}
						onSelect={(key) => setViewer((current) => ({ ...current, active: key }))}
						onClose={close}
					/>
					<div className={styles.editorBody}>
						<SurfaceBoundary surface="documents" locale={locale} resetKey={active.key}>
							{active.kind === 'change' ? (
								activeFile ? (
									<ChangeDiff
										key={activeFile.id}
										task={task}
										file={activeFile}
										locale={locale}
										send={send}
										compose={compose}
									/>
								) : (
									<p className={editorStyles.empty}>
										{t(locale, '{file} is not among the task changes.').replace(
											'{file}',
											fileName(active.key)
										)}
									</p>
								)
							) : active.kind === 'commit' && activeDiff?.diff ? (
								<DiffView
									key={active.key}
									diff={activeDiff.diff}
									locale={locale}
									task={task}
									canOpenEditor={false}
									onOpenEditor={() => {}}
									onRevert={() => {}}
									comments={[]}
									onReviewChanged={async () => {}}
									onCompose={compose}
								/>
							) : active.kind === 'overview' ? (
								<PROverview
									key={active.key}
									task={task}
									target={active.ref}
									locale={locale}
									projectName={projectName}
									links={{
										openFile: (path, line, crumb) => void openPRFile(active.ref, path, line, crumb),
										openCommitFile: (sha, value, fileId) =>
											openers.openHistoryDiff(
												`history:${sha.slice(0, 7)}:${active.ref.scopeId}/${value.file.path}`,
												value,
												{ kind: 'history', scopeId: active.ref.scopeId, sha, id: fileId }
											),
										// The result shows in the main window: its dialog, its toast, the task it opens.
										resolveConflicts: async (how) => {
											send({ kind: 'prResolveConflicts', ref: active.ref, how });
											return null;
										},
										handToAgent: async (text) => {
											const owner = prOwner(task, active.ref);
											try {
												await deliverPrompt(owner, text);
												showToast(
													t(locale, 'Handed to the agent'),
													owner.projectId === task.projectId && owner.id === task.id
														? undefined
														: {
																label: t(locale, 'Open'),
																run: () =>
																	send({
																		kind: 'openTask',
																		task: { projectId: owner.projectId, id: owner.id },
																	}),
															}
												);
												return true;
											} catch {
												toastError(t(locale, 'Could not send the text to the agent.'));
												return false;
											}
										},
									}}
								/>
							) : activeDiff && !activeDiff.diff ? (
								<p className={editorStyles.empty}>
									{t(locale, 'Could not open {file}.').replace(
										'{file}',
										fileName(activeDiff.entry.file.path)
									)}
								</p>
							) : active.kind === 'pr' && activeDiff?.diff ? (
								<PRDiffView
									key={activeDiff.diff.file.id}
									task={task}
									target={active.ref}
									diff={activeDiff.diff}
									locale={locale}
									onCompose={compose}
									onDeliver={(text, to) => deliverPrompt(to, text)}
									crumb={active.crumb}
									onBack={() => {
										const crumb = active.crumb;
										if (!crumb) return;
										if (!crumb.from)
											return show({ kind: 'overview', key: crumb.overview, ref: active.ref });
										// «Back to {file}»: the file the definition was opened from, at the click line; opened again if its tab was closed.
										if (!viewer.tabs.some((tab) => tab.key === crumb.overview))
											return void openPRFile(active.ref, crumb.from.path, crumb.from.line);
										setViewer((current) => ({ ...current, active: crumb.overview }));
										setTask({ diffLineTarget: crumb.from.line });
									}}
									onGoTo={(place, word, from) =>
										void openPRFile(
											active.ref,
											place.path,
											place.line,
											{
												text: word,
												start: place.line,
												end: place.line,
												from: { path: activeDiff.diff!.file.path, line: from },
											},
											active.key
										)
									}
								/>
							) : active.kind === 'pr' && !active.entry && opening?.key === active.key ? (
								<PRFileOpening opening={opening} locale={locale} />
							) : (
								<SkeletonText lines={12} />
							)}
						</SurfaceBoundary>
					</div>
				</div>
			)}
		</div>
	);
}

/** A change of the task: its diff with syntax and review comments, read here as the work area reads it. */
function ChangeDiff({
	task,
	file,
	locale,
	send,
	compose,
}: {
	task: AgentTask;
	file: ChangedFile;
	locale: Locale;
	send(action: PanelWireAction): void;
	compose(
		text: string,
		focus?: boolean,
		immediate?: boolean,
		name?: string,
		after?: string
	): Promise<boolean>;
}) {
	const [diff, setDiff] = useState<FileDiff | null>(null);
	const [review, setReview] = useState<ReviewSnapshot>({ comments: [] });
	const reviewRequest = useRef(0);
	const reloadReview = async () => {
		const request = ++reviewRequest.current;
		try {
			const value = await window.brigadir.readReview(task, file.id);
			if (request === reviewRequest.current) setReview(value);
		} catch {
			if (request === reviewRequest.current)
				toastError(t(locale, 'Could not read the review comments.'));
		}
	};
	useEffect(() => {
		let live = true;
		void window.brigadir.readFileDiff(task, file.id).then(
			(value) => {
				if (!live) return;
				setDiff(value);
				if (!value.binary && !value.tooLarge && !value.file.gitlink)
					void window.brigadir.readFileSyntax(task, value.file.id).then(
						(syntax) => {
							if (live)
								setDiff((current) => (current === value ? { ...value, ...syntax } : current));
						},
						() => {}
					);
			},
			() => {
				if (live)
					toastError(
						t(locale, 'Could not read the changes in {file}.').replace(
							'{file}',
							fileName(file.path)
						)
					);
			}
		);
		void reloadReview();
		const stop = window.brigadir.onReviewChanged((key) => {
			if (key.projectId === task.projectId && key.id === task.id) void reloadReview();
		});
		return () => {
			live = false;
			reviewRequest.current++;
			stop();
		};
	}, [task.projectId, task.id, file.id]);
	if (!diff) return <SkeletonText lines={12} />;
	return (
		<DiffView
			diff={diff}
			locale={locale}
			task={task}
			onOpenEditor={(line) =>
				send({ kind: 'openChange', fileId: diff.file.id, line: line ?? null })
			}
			onRevert={() => {
				void window.brigadir.revertFile(task, diff.file.id).then(
					() => send({ kind: 'reload' }),
					() =>
						toastError(
							t(locale, 'Could not revert {file}.').replace('{file}', fileName(diff.file.path))
						)
				);
			}}
			comments={review.comments}
			onReviewChanged={reloadReview}
			onCompose={compose}
		/>
	);
}
