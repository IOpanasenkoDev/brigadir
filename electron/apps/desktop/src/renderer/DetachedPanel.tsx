import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
	t,
	type AgentTask,
	type ChangesSnapshot,
	type EventRecord,
	type Locale,
	type PanelFeed,
	type PanelPlace,
	type PanelTab,
	type TimelineEntry,
} from '@brigadir/core';
import { useWorkspace } from './store';
import { useApplyAppearance } from './apply-appearance';
import { ForgeProvider } from './Forge';
import { PullRequestsProvider } from './PullRequests';
import { ReposProvider, useReposState } from './Repos';
import { deliverPrompt } from './pr-agent';
import { onSessionEvent } from './session-events';
import { mergeRecords, sessionReads } from './session-read';
import { useScopeLocks } from './use-scope-locks';
import { useHeaderMinimum } from './header-minimum';
import { applyPanelShared, detachTaskState, useTaskState, type PanelFedState } from './task-state';
import { remotePanelHost, type PanelHost, type PanelWireAction } from './panel-actions';
import { setReviewElsewhere } from './pr-review';
import { setReviewLaunchElsewhere } from './ReviewLaunch';
import { TaskPanelBody, lockViews, type TaskPanelData } from './TaskPanel';
import { DetachedFiles } from './DetachedFiles';
import { DetachedDiffs } from './DetachedDiffs';
import { useMenuContext } from './menu-context';
import { ToastHost, showToast, toastError } from './ui/Toast';
import { IconButton } from './ui/Controls';
import { Glyph } from './ui/Glyph';
import { PanelEmpty } from './ui/PanelEmpty';
import { AppMenuButton } from './ui/AppMenuButton';
import { SurfaceBoundary } from './ui/ErrorBoundary';
import styles from './DetachedPanel.module.css';
import taskStyles from './TaskView.module.css';

/**
 * spec/task-window#detached-panel: a panel tab in a window of its own. It shows the place the main window publishes and sends its
 * clicks back as actions for that place; the task state here lives in memory only.
 */
let currentPlace: PanelPlace | null = null;
/**
 * spec/task-window#detached-panel «Stale actions»: an action of `place` goes out only while this window still shows that place;
 * one that comes later (a menu's answer, a read) is dropped here. Null: dropped.
 */
function deliver(place: PanelPlace, action: PanelWireAction, reply?: string) {
	const now = currentPlace;
	if (
		!place.target ||
		!now?.target ||
		now.generation !== place.generation ||
		now.target.task.projectId !== place.target.task.projectId ||
		now.target.task.id !== place.target.task.id
	)
		return null;
	const { projectId, id } = place.target.task;
	return window.brigadir.panelAction({
		generation: place.generation,
		target: { projectId, id },
		action: action as unknown as Parameters<typeof window.brigadir.panelAction>[0]['action'],
		...(reply ? { reply } : {}),
	});
}
/** Actions waiting for the main window's answer, by reply id; one that hears nothing in a minute counts as not done. */
const waiting = new Map<string, (ok: boolean) => void>();
let listening = false;
/** What one place's clicks send: `send` without an answer, `request` waiting for the main window's (`reply`). */
type PlaceSender = {
	send(action: PanelWireAction): void;
	request(action: PanelWireAction): Promise<boolean>;
};
function placeSender(place: PanelPlace): PlaceSender {
	return {
		send: (action) => void deliver(place, action)?.catch(() => {}),
		request: (action) => {
			if (!listening) {
				listening = true;
				window.brigadir.onPanelResult(({ reply, ok }) => {
					waiting.get(reply)?.(ok);
					waiting.delete(reply);
				});
			}
			const reply = crypto.randomUUID();
			return new Promise<boolean>((resolve) => {
				const timer = setTimeout(() => {
					waiting.delete(reply);
					resolve(false);
				}, 60_000);
				const done = (ok: boolean) => {
					waiting.delete(reply);
					clearTimeout(timer);
					resolve(ok);
				};
				waiting.set(reply, done);
				const sent = deliver(place, action, reply);
				if (!sent) done(false);
				else sent.catch(() => done(false));
			});
		},
	};
}
/**
 * Called before the first render: every task state of this window relays its shared fields and helpers to the main window, for
 * the place that shows its task now.
 */
export function startDetachedPanel() {
	const relay = (task: AgentTask, action: PanelWireAction) => {
		const place = currentPlace;
		if (place?.target?.task.projectId === task.projectId && place.target.task.id === task.id)
			void deliver(place, action)?.catch(() => {});
	};
	detachTaskState({
		patch: (task, patch) => relay(task, { kind: 'patch', patch }),
		action: relay,
	});
}
/** A hand-over the main window dropped or could not make says so here, where the person pressed it. */
const failed = (text: Parameters<typeof t>[1]) => (ok: boolean) => {
	if (!ok) toastError(t(useWorkspace.getState().appearance.locale, text));
	return ok;
};
const placeHost = (sender: PlaceSender) =>
	remotePanelHost(sender.send, (action) =>
		sender
			.request(action)
			.then(
				failed(
					action.kind === 'prFix'
						? 'Could not hand the fixes to the agent.'
						: action.kind === 'prHandThreads'
							? 'Could not hand the threads to the agent.'
							: 'Could not hand the review to the agent.'
				)
			)
	);

const tabName = (locale: Locale, tab: PanelTab) =>
	tab === 'files' ? t(locale, 'Files') : tab === 'changes' ? t(locale, 'Changes') : 'PR';

/** The place and the data from main: events first, the snapshot after; nothing older replaces what came. */
function usePanelLink() {
	const [place, setPlace] = useState<PanelPlace | null>(null),
		[feed, setFeed] = useState<PanelFeed | null>(null);
	useEffect(() => {
		let live = true;
		const takePlace = (next: PanelPlace) =>
			setPlace((held) => (held && held.generation > next.generation ? held : next));
		const takeFeed = (next: PanelFeed) =>
			setFeed((held) => (held && held.generation > next.generation ? held : next));
		const stopPlace = window.brigadir.onPanelPlace(takePlace),
			stopFeed = window.brigadir.onPanelFeed(takeFeed);
		void window.brigadir.readPanelState().then(
			(state) => {
				if (!live) return;
				if (state.place) takePlace(state.place);
				if (state.feed) takeFeed(state.feed);
			},
			() => {}
		);
		return () => {
			live = false;
			stopPlace();
			stopFeed();
		};
	}, []);
	currentPlace = place;
	return { place, feed: feed && place && feed.generation === place.generation ? feed : null };
}

/** The session records for the Turns mode, read here: the main window shows the placeholder instead of this tab. */
function useTaskRecords(task: AgentTask, enabled: boolean) {
	const [records, setRecords] = useState<EventRecord[]>([]);
	useEffect(() => {
		setRecords([]);
		if (!enabled) return;
		const reads = sessionReads(task, (snapshot) =>
			setRecords((current) => mergeRecords(current, snapshot.records))
		);
		reads.refresh();
		const stop = onSessionEvent(({ key, record }) => {
			if (key.id !== task.id || key.projectId !== task.projectId) return;
			if (record)
				setRecords((current) =>
					current.some((item) => item.seq === record.seq) ? current : [...current, record]
				);
			else reads.refresh();
		});
		return () => {
			reads.stop();
			stop();
		};
	}, [task.projectId, task.id, enabled]);
	return records;
}

function PanelOfTask({
	tab,
	place,
	task,
	locale,
	projectName,
	mainTree,
	feed,
}: {
	tab: PanelTab;
	place: PanelPlace;
	task: AgentTask;
	locale: Locale;
	projectName: string;
	mainTree: { scopeId: string | null } | null;
	feed: PanelFeed | null;
}) {
	// spec/task-window#detached-panel «Stale actions»: every click of this render belongs to its place, however late it is sent.
	const sender = useMemo(() => placeSender(place), [place.generation]);
	const host = useMemo(() => placeHost(sender), [sender]);
	// spec/task-window#detached-panel «Where things open»: the review modal and the launch dialog are the main window's.
	useEffect(() => setReviewElsewhere((ref) => sender.send({ kind: 'openReview', ref })), [sender]);
	useEffect(
		() =>
			setReviewLaunchElsewhere((request) =>
				sender.send({
					kind: 'reviewLaunch',
					ref: { scopeId: request.scopeId, number: request.number },
					title: request.title,
					action: request.action,
				})
			),
		[sender]
	);
	const project = useWorkspace((state) =>
		state.workspace?.projects.find((item) => item.id === task.projectId)
	);
	const reposState = useReposState(
		project,
		task,
		Boolean(mainTree),
		locale,
		mainTree?.scopeId ?? null,
		// spec/git#pull-agent: a stopped rebase goes to the task's agent; a main tree's quick task starts from the main window.
		(request) => {
			if (mainTree)
				return sender.send({
					kind: 'quickTask',
					scopeId: request.scopeId,
					title: request.title,
					prompt: request.prompt,
				});
			void deliverPrompt(task, request.prompt).then(
				() => showToast(t(locale, 'The conflict is with the agent.')),
				() => toastError(t(locale, 'Could not hand the conflict to the agent.'))
			);
		}
	);
	const { locks } = useScopeLocks(task),
		{ contended, heldByOthers } = useMemo(() => lockViews(locks, task), [locks, task]);
	const [{ changesView }, setTask] = useTaskState(task);
	// The session records only once the Turns mode is shown; then they stay read while the window shows the task.
	const turnsShown = tab === 'changes' && changesView === 'turns';
	const [readTurns, setReadTurns] = useState(false);
	// spec/task-window#detached-panel «Viewer of the Changes and PR windows»: the list column never cuts its header row.
	const [changesHeader, setChangesHeader] = useState<HTMLElement | null>(null);
	const headerMinimum = useHeaderMinimum(changesHeader, 280, locale);
	// spec/task-window#detached-panel «Viewer of the Changes and PR windows»: the dragged width, in this window's memory.
	const [columnWidth, setColumnWidth] = useState(280);
	const column = {
		width: columnWidth,
		minimum: Math.max(200, tab === 'changes' ? (headerMinimum ?? 0) : 0),
		onResize: setColumnWidth,
	};
	useEffect(() => {
		if (turnsShown) setReadTurns(true);
	}, [turnsShown]);
	const records = useTaskRecords(task, turnsShown || readTurns);
	// The main window's values of the shared fields (what its work area shows, the range, the commit tabs) and the handed threads.
	const shared = feed?.shared as PanelFedState | undefined;
	useEffect(() => {
		if (shared) applyPanelShared(task, shared);
	}, [shared, task]);
	// ⌘F in this window: the search of the tab (spec/pull-requests-and-ci#pr-panel); the file tree answers on its own.
	useEffect(
		() =>
			window.brigadir.onEditorAction((action) => {
				if (action !== 'find') return;
				if (tab === 'changes') setTask({ changesSearch: true });
				if (tab === 'prs')
					setTask((state) => (state.prOpen ? {} : { prSearch: state.prSearch ?? '' }));
			}),
		[tab]
	);
	const data: TaskPanelData = {
		changes: (feed?.changes as ChangesSnapshot | null | undefined) ?? null,
		timeline: (feed?.timeline as TimelineEntry[] | undefined) ?? [],
		records,
		agentBusy: Boolean(feed?.agentBusy),
		connected: Boolean(feed?.connected),
		needsPreparation: Boolean(feed?.needsPreparation),
		diffBase: (feed?.diffBase as TaskPanelData['diffBase'] | undefined) ?? 'head',
		activeChange: (feed?.activeChange as string | null | undefined) ?? null,
		prActive: (feed?.prActive as TaskPanelData['prActive'] | undefined) ?? null,
		prOpening: (feed?.prOpening as TaskPanelData['prOpening'] | undefined) ?? null,
		contended,
		heldByOthers,
	};
	const body = (panelHost: PanelHost, shown?: Partial<TaskPanelData>) => (
		<TaskPanelBody
			tab={tab}
			task={task}
			locale={locale}
			projectName={projectName}
			data={shown ? { ...data, ...shown } : data}
			host={panelHost}
			onChangesHeader={setChangesHeader}
			headerEnd={
				<IconButton
					label={t(locale, 'Return to the main window')}
					data-testid="panel-attach"
					onClick={() => void window.brigadir.attachPanel(tab)}>
					<Glyph name="window-in" size={14} />
				</IconButton>
			}
		/>
	);
	return (
		<ReposProvider value={reposState}>
			{tab === 'files' ? (
				// spec/task-window#detached-panel «Editor of the Files window»: files open here, beside the tree.
				<DetachedFiles
					task={task}
					locale={locale}
					feed={feed}
					send={sender.send}
					request={sender.request}
					column={column}
					tree={(open) => body({ ...host, openFile: open })}
				/>
			) : (
				// spec/task-window#detached-panel «Viewer of the Changes and PR windows»: diffs open here, beside the list.
				<DetachedDiffs
					task={task}
					locale={locale}
					projectName={projectName}
					feed={feed}
					send={sender.send}
					request={sender.request}
					column={column}
					list={(openers, shown) => body({ ...host, ...openers }, shown)}
				/>
			)}
		</ReposProvider>
	);
}
/** The panel's own frame from the task window (its header, list and foot rules), at the window's width. */
function PanelFrame({
	tab,
	locale,
	children,
}: {
	tab: PanelTab;
	locale: Locale;
	children: ReactNode;
}) {
	return (
		<section className={`${taskStyles.changes} ${styles.panel}`} aria-label={tabName(locale, tab)}>
			{children}
		</section>
	);
}

export function DetachedPanel({ tab }: { tab: PanelTab }) {
	const appearance = useWorkspace((state) => state.appearance),
		setAppearance = useWorkspace((state) => state.setAppearance),
		load = useWorkspace((state) => state.load);
	useEffect(() => {
		const stop = window.brigadir.onAppearanceChanged(setAppearance);
		void load();
		return stop;
	}, [load, setAppearance]);
	useApplyAppearance(appearance);
	const locale = appearance.locale;
	const { place, feed } = usePanelLink();
	// spec/task-window#detached-panel «Menus and keys»: main reads this window's context for the Editor menu.
	useMenuContext(Boolean(place?.target), Boolean(place?.target), false);
	const target = place?.target ?? null;
	// A new place: the workspace may know a task the window has not read yet (a new task, a renamed one).
	const generation = place?.generation;
	const loaded = useRef<number | undefined>(undefined);
	useEffect(() => {
		if (generation === undefined || loaded.current === generation) return;
		loaded.current = generation;
		void load();
	}, [generation, load]);
	const title = target
		? t(locale, '{tab} — {task}')
				.replace('{tab}', tabName(locale, tab))
				.replace('{task}', target.task.title)
		: tabName(locale, tab);
	useEffect(() => {
		document.title = title;
	}, [title]);
	return (
		<div className={styles.window} data-panel-window={tab}>
			<header className={styles.strip}>
				{window.brigadir.chromePlatform !== 'darwin' && <AppMenuButton locale={locale} />}
				<span className={styles.title} title={title}>
					{target ? target.task.title : tabName(locale, tab)}
				</span>
				{target && <span className={styles.project}>{target.projectName}</span>}
			</header>
			<main className={styles.body}>
				{target ? (
					<ForgeProvider
						key={`${target.task.projectId}/${target.task.id}/${target.mainTree ? (target.mainTree.scopeId ?? '') : '-'}`}
						task={target.task}
						locale={locale}>
						<PullRequestsProvider projectId={target.task.projectId} taskId={target.task.id}>
							<SurfaceBoundary surface="panel" locale={locale} resetKey={tab}>
								<PanelOfTask
									tab={tab}
									place={place!}
									task={target.task}
									locale={locale}
									projectName={target.projectName}
									mainTree={target.mainTree}
									feed={feed}
								/>
							</SurfaceBoundary>
						</PullRequestsProvider>
					</ForgeProvider>
				) : (
					<PanelFrame tab={tab} locale={locale}>
						<PanelEmpty glyph="window-out" title={t(locale, 'No task is open')} />
					</PanelFrame>
				)}
			</main>
			<ToastHost locale={locale} />
		</div>
	);
}
