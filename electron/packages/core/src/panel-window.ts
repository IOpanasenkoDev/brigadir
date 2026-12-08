import { isAgentTask, isId, isRecord, type AgentTask } from './workspace';
import { isTaskKey, type TaskKey } from './session';
import { isPRRefKey } from './pull-requests';
import { isHelperRun } from './settings';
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

/** A short identifier or path on the wire; code and prompts are `long`. */
const short = (value: unknown): value is string =>
	typeof value === 'string' && value.length > 0 && value.length <= 4096;
const long = (value: unknown): value is string =>
	typeof value === 'string' && value.length <= 2_000_000;
const orNull =
	<T>(check: (value: unknown) => value is T) =>
	(value: unknown): value is T | null =>
		value === null || check(value);
const line = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const bool = (value: unknown): value is boolean => typeof value === 'boolean';
const isRange = (value: unknown) =>
	isRecord(value) && Number.isSafeInteger(value.base) && Number.isSafeInteger(value.current);
const isDiffSource = (value: unknown) =>
	isRecord(value) &&
	short(value.id) &&
	((value.kind === 'history' && short(value.scopeId) && short(value.sha)) ||
		(value.kind === 'commit' && short(value.revision)) ||
		(value.kind === 'pr' && isPRRefKey(value.ref) && short(value.path) && short(value.revision)));
const isReviewChoice = (value: unknown) =>
	isRecord(value) &&
	(value.where === 'quick' || value.where === 'worktree') &&
	(value.agent === null || isHelperRun(value.agent)) &&
	(value.crew === null || short(value.crew)) &&
	long(value.notes);
const isThread = (value: unknown) =>
	isRecord(value) && short(value.id) && Array.isArray(value.comments);
/** spec/task-window#detached-panel «One owner»: the work area's fields a separate window may set in the main window. */
const sharedFields: Record<string, (value: unknown) => boolean> = {
	selected: orNull(short),
	surface: (value) => value === 'chat' || value === 'diff' || value === 'editor',
	focusTurn: orNull(line),
	changeRange: (value) => value === null || isRange(value),
	commitDiffs: (value) =>
		isRecord(value) && Object.entries(value).every(([key, entry]) => short(key) && isRecord(entry)),
};
type Payload = Record<string, (value: unknown) => boolean>;
/**
 * spec/task-window#detached-panel «Where things open»: what a separate window asks the main window to do, with the shape of
 * each action's arguments; an action whose arguments do not fit is refused at main's door.
 */
const panelActionPayloads = {
	openFile: { id: short, path: orNull(short) },
	openChanges: {},
	selectChange: { key: short },
	openChange: { fileId: short, line: (value) => value === undefined || orNull(line)(value) },
	whyChange: { fileId: short, key: short },
	reload: {},
	changeRange: { range: (value) => value === null || isRange(value) },
	editorSettings: {},
	openHistoryDiff: { key: short, source: isDiffSource },
	openHistoryFile: { scopeId: short, path: short },
	patch: {
		patch: (value) =>
			isRecord(value) &&
			Object.entries(value).every(([key, field]) => sharedFields[key]?.(field) === true),
	},
	openTask: { task: isTaskKey },
	openPROverview: { ref: isPRRefKey },
	openPRFile: { ref: isPRRefKey, path: short, line: orNull(line) },
	prFix: { ref: isPRRefKey, sendComments: bool },
	prReview: { ref: isPRRefKey, choice: isReviewChoice },
	prResolveConflicts: {
		ref: isPRRefKey,
		how: (value) => value === undefined || value === 'agent' || value === 'manual',
	},
	prHandThreads: {
		ref: isPRRefKey,
		detail: (value) => isRecord(value) && isRecord(value.summary),
		threads: (value) => Array.isArray(value) && value.length <= 1000 && value.every(isThread),
	},
	ciFix: {
		scopeId: short,
		detail: isRecord,
		job: isRecord,
		step: (value) => value === null || isRecord(value),
		pr: orNull(line),
	},
	attachFile: { id: short },
	openTerminal: { id: short },
	openCommit: { scopeId: orNull(short) },
	openConflicts: { scopeId: short, file: orNull(short), abort: bool },
	openInBrowser: { url: short },
	/** spec/task-window#detached-panel «One file, one window»: a file the main window has open, shown there (and raised). */
	showFile: { id: short, line: orNull(line) },
	/** A file for the main window's editor from a Changes or PR window: opened there without raising it. */
	editFile: { id: short, line: orNull(line) },
	/** The Files window asks to open a file; the main window answers whether it may (`reply`). */
	claimFile: { id: short },
	/** The files the Files window has open in its editor, so the main window shows them there. */
	editorFiles: {
		ids: (value) => Array.isArray(value) && value.length <= 10_000 && value.every(short),
	},
	/** Code of a separate window's editor or diff, handed to the task's composer (spec/editor#ask-agent). */
	compose: { text: long, focus: bool, immediate: bool, name: orNull(long), after: orNull(long) },
	/** `Start review` of a pull request: the review modal of the main window. */
	openReview: { ref: isPRRefKey },
	/** `Review with an agent…` of a pull request: the launch dialog of the main window. */
	reviewLaunch: {
		ref: isPRRefKey,
		title: long,
		action: (value) => value === 'review' || value === 'reviewSuggestions',
	},
	/** spec/git#pull-agent: a main tree's stopped pull handed to a quick task, started from the main window. */
	quickTask: { scopeId: orNull(short), title: long, prompt: long },
} satisfies Record<string, Payload>;
export type PanelActionKind = keyof typeof panelActionPayloads;
export const panelActionKinds = Object.keys(panelActionPayloads) as PanelActionKind[];
/** Actions that raise the main window: a dialog opens there, the file asked for is open there, or its composer takes the code. */
export const panelDialogActions: readonly PanelActionKind[] = [
	'editorSettings',
	'openConflicts',
	'openCommit',
	'prResolveConflicts',
	'showFile',
	'compose',
	'openReview',
	'reviewLaunch',
	'quickTask',
];
/** Whether `value` is an action of a known kind whose arguments have their shapes. */
export function isPanelAction(value: unknown): value is PanelAction {
	if (!isRecord(value) || typeof value.kind !== 'string') return false;
	if (!Object.hasOwn(panelActionPayloads, value.kind)) return false;
	const payload: Payload = (panelActionPayloads as Record<string, Payload>)[value.kind]!;
	return Object.entries(payload).every(([key, check]) => check(value[key]));
}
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
		isPanelAction(value.action) &&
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
