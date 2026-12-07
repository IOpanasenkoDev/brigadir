import { isAgentTask, isId, isRecord, type AgentTask } from './workspace';
import type { TaskKey } from './session';
import { isWindowBounds, type WindowBounds } from './surface';
/**
 * spec/task-window#detached-panel: a panel tab in a window of its own. The main window owns the task's state and publishes
 * its place and data through main; the separate window shows them and sends its actions back.
 */

export const panelTabs = ['files', 'changes', 'prs'] as const;
export type PanelTab = (typeof panelTabs)[number];
export const isPanelTab = (value: unknown): value is PanelTab =>
	panelTabs.includes(value as PanelTab);

/** spec/task-window#detached-panel: the separate window's minimum size. */
export const panelWindowMinimum = { width: 320, height: 360 } as const;

/** What the main window shows: the task (or the main tree, `mainTree`) with its project's name; null — no task on screen. */
export type PanelTarget = {
	task: AgentTask;
	projectName: string;
	/** spec/tasks#quick-tasks: the repo's main tree; its scope, null for the first one. */
	mainTree: { scopeId: string | null } | null;
};
/**
 * `generation` grows in the main window on every change of the place (another task, another main tree, no task); an action or
 * a data snapshot of an older generation is stale.
 */
export type PanelPlace = { generation: number; target: PanelTarget | null };

/**
 * The main window's data for the tabs, of the place's generation. The renderer gives the fields their types (`ChangesSnapshot`,
 * `TimelineEntry`, …); main keeps the last one and passes it on as is.
 */
export type PanelFeed = { generation: number } & Record<string, unknown>;

/** spec/task-window#detached-panel «Where things open»: what a separate window asks the main window to do. */
export const panelActionKinds = [
	'openFile',
	'openChanges',
	'selectChange',
	'openChange',
	'whyChange',
	'reload',
	'changeRange',
	'editorSettings',
	'openHistoryDiff',
	'openHistoryFile',
	'patch',
	'openTask',
	'openPROverview',
	'openPRFile',
	'prFix',
	'prReview',
	'prResolveConflicts',
	'prHandThreads',
	'ciFix',
	'attachFile',
	'openTerminal',
	'openCommit',
	'openConflicts',
	'openInBrowser',
	/** spec/task-window#detached-panel «One file, one window»: a file the main window has open, shown there. */
	'showFile',
	/** The files the Files window has open in its editor, so the main window shows them there. */
	'editorFiles',
	/** Code of the Files window's editor, handed to the task's composer (spec/editor#ask-agent). */
	'compose',
] as const;
export type PanelActionKind = (typeof panelActionKinds)[number];
/** Actions that raise the main window: a dialog opens there, the file asked for is open there, or its composer takes the code. */
export const panelDialogActions: readonly PanelActionKind[] = [
	'editorSettings',
	'openConflicts',
	'openCommit',
	'prResolveConflicts',
	'showFile',
	'compose',
];
/** The action of `kind` with its arguments; the renderer narrows them (`renderer/panel-actions.ts`). */
export type PanelAction = { kind: PanelActionKind } & Record<string, unknown>;
export type PanelActionEnvelope = {
	generation: number;
	/** The task the action was made for. */
	target: TaskKey;
	action: PanelAction;
	/** An action whose outcome the separate window waits for (handing a PR to the agent): the main window answers with this id. */
	reply?: string;
};
/** spec/task-window#detached-panel «Stale actions»: how an action with `reply` ended — false when it was dropped or failed. */
export type PanelActionResult = { reply: string; ok: boolean };
const isReply = (value: unknown): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= 64;
export function isPanelActionResult(value: unknown): value is PanelActionResult {
	return isRecord(value) && isReply(value.reply) && typeof value.ok === 'boolean';
}

/** spec/task-window#detached-panel: the tabs that are out now, main's last place and data — what a new window starts from. */
export type PanelState = {
	windows: PanelTab[];
	place: PanelPlace | null;
	feed: PanelFeed | null;
};

/** spec/task-window#detached-panel «Kept»: `panels` of `surface-layout.json`. */
export type PanelWindowsLayout = {
	detached: PanelTab[];
	bounds: Partial<Record<PanelTab, WindowBounds>>;
};
export const emptyPanelWindows: PanelWindowsLayout = { detached: [], bounds: {} };

const isGeneration = (value: unknown): value is number =>
	Number.isSafeInteger(value) && Number(value) >= 0;

export function isPanelPlace(value: unknown): value is PanelPlace {
	if (!isRecord(value) || !isGeneration(value.generation)) return false;
	const target = value.target;
	if (target === null) return true;
	return (
		isRecord(target) &&
		isAgentTask(target.task) &&
		typeof target.projectName === 'string' &&
		target.projectName.length <= 1000 &&
		(target.mainTree === null ||
			(isRecord(target.mainTree) &&
				(target.mainTree.scopeId === null || typeof target.mainTree.scopeId === 'string')))
	);
}
export const isPanelFeed = (value: unknown): value is PanelFeed =>
	isRecord(value) && isGeneration(value.generation);
export function isPanelActionEnvelope(value: unknown): value is PanelActionEnvelope {
	return (
		isRecord(value) &&
		isGeneration(value.generation) &&
		isRecord(value.target) &&
		isId(value.target.projectId) &&
		isId(value.target.id) &&
		isRecord(value.action) &&
		panelActionKinds.includes(value.action.kind as PanelActionKind) &&
		(value.reply === undefined || isReply(value.reply))
	);
}
/** A stored `panels` block back: unknown tabs and broken bounds are dropped, each tab once. */
export function readPanelWindowsLayout(value: unknown): PanelWindowsLayout {
	if (!isRecord(value)) return { detached: [], bounds: {} };
	const detached = Array.isArray(value.detached)
		? panelTabs.filter((tab) => (value.detached as unknown[]).includes(tab))
		: [];
	const bounds: PanelWindowsLayout['bounds'] = {};
	if (isRecord(value.bounds))
		for (const tab of panelTabs)
			if (isWindowBounds(value.bounds[tab])) bounds[tab] = value.bounds[tab] as WindowBounds;
	return { detached, bounds };
}
/** Whether an action or a snapshot belongs to the place the main window shows now. */
export const panelPlaceMatches = (
	place: PanelPlace | null,
	generation: number,
	target: TaskKey
): boolean =>
	!!place?.target &&
	place.generation === generation &&
	place.target.task.projectId === target.projectId &&
	place.target.task.id === target.id;
