import {
	panelPlaceMatches,
	type AgentTask,
	type ChangeRange,
	type CIJob,
	type CIRunDetail,
	type CIStep,
	type FileDiff,
	type PanelActionEnvelope,
	type PanelPlace,
	type PRThread,
	type PullRequestDetail,
	type TaskKey,
} from '@brigadir/core';
import type { CommitDiffSource } from './commit-diffs';
import type { ReviewChoice } from './ReviewLaunch';
import type { DetachedHelperAction, PanelSharedPatch } from './task-state';

type Ref = { scopeId: string; number: number };
/**
 * spec/task-window#detached-panel «Where things open»: what a panel tab asks of the task window. In the main window the
 * methods are TaskView's own functions; in a tab's own window each one is an action sent to the main window.
 */
export type PanelHost = {
	/** Read the changes again (after a snapshot or a revert). */
	reload(): void;
	openFile(id: string, path?: string): void;
	openChanges(): void;
	selectChange(key: string): void;
	openChange(fileId: string, line?: number): void;
	whyChange(fileId: string, key: string): void;
	changeRange(range: ChangeRange | null): void;
	editorSettings(): void;
	openHistoryDiff(key: string, diff: FileDiff, source: CommitDiffSource): void;
	openHistoryFile(scopeId: string, path: string): void;
	openTask(task: AgentTask): void;
	openPROverview(ref: Ref): void;
	openPRFile(ref: Ref, path: string, line: number | null): void;
	prFix(ref: Ref, sendComments: boolean): Promise<boolean>;
	prReview(ref: Ref, choice: ReviewChoice): Promise<boolean>;
	/** spec/pull-requests-and-ci#resolve-conflicts: by hand (the Conflicts dialog) unless `how` hands it to the agent. */
	prResolveConflicts(ref: Ref, how?: 'agent' | 'manual'): void;
	prHandThreads(detail: PullRequestDetail, ref: Ref, threads: PRThread[]): Promise<void>;
	ciFix(scopeId: string, detail: CIRunDetail, job: CIJob, step: CIStep | null, pr?: number): void;
};
/** The actions on the wire, one per host method plus the shared fields and the task-state helpers. */
export type PanelWireAction =
	| { kind: 'reload' }
	| { kind: 'openFile'; id: string; path: string | null }
	| { kind: 'openChanges' }
	| { kind: 'selectChange'; key: string }
	| { kind: 'openChange'; fileId: string; line?: number | null }
	| { kind: 'whyChange'; fileId: string; key: string }
	| { kind: 'changeRange'; range: ChangeRange | null }
	| { kind: 'editorSettings' }
	| { kind: 'openHistoryDiff'; key: string; source: CommitDiffSource }
	| { kind: 'openHistoryFile'; scopeId: string; path: string }
	| { kind: 'openTask'; task: TaskKey }
	| { kind: 'openPROverview'; ref: Ref }
	| { kind: 'openPRFile'; ref: Ref; path: string; line: number | null }
	| { kind: 'prFix'; ref: Ref; sendComments: boolean }
	| { kind: 'prReview'; ref: Ref; choice: ReviewChoice }
	| { kind: 'prResolveConflicts'; ref: Ref; how?: 'agent' | 'manual' }
	| { kind: 'prHandThreads'; ref: Ref; detail: PullRequestDetail; threads: PRThread[] }
	| {
			kind: 'ciFix';
			scopeId: string;
			detail: CIRunDetail;
			job: CIJob;
			step: CIStep | null;
			pr: number | null;
	  }
	| { kind: 'patch'; patch: PanelSharedPatch }
	| { kind: 'showFile'; id: string; line: number | null }
	| { kind: 'editFile'; id: string; line: number | null }
	| { kind: 'claimFile'; id: string }
	| { kind: 'editorFiles'; ids: string[] }
	| {
			kind: 'compose';
			text: string;
			focus: boolean;
			immediate: boolean;
			name: string | null;
			after: string | null;
	  }
	| { kind: 'openReview'; ref: Ref }
	| { kind: 'reviewLaunch'; ref: Ref; title: string; action: 'review' | 'reviewSuggestions' }
	| { kind: 'quickTask'; scopeId: string | null; title: string; prompt: string }
	| DetachedHelperAction;

/**
 * A tab's own window: every host method becomes an action for the main window's place. `request` sends one whose outcome the
 * caller waits for (handing a PR to the agent closes the review only when it went); without it the answer is «sent».
 */
export function remotePanelHost(
	send: (action: PanelWireAction) => void,
	request: (action: PanelWireAction) => Promise<boolean> = (action) => (
		send(action),
		Promise.resolve(true)
	)
): PanelHost {
	return {
		reload: () => send({ kind: 'reload' }),
		openFile: (id, path) => send({ kind: 'openFile', id, path: path ?? null }),
		openChanges: () => send({ kind: 'openChanges' }),
		selectChange: (key) => send({ kind: 'selectChange', key }),
		openChange: (fileId, line) =>
			send({ kind: 'openChange', fileId, ...(line !== undefined ? { line } : {}) }),
		whyChange: (fileId, key) => send({ kind: 'whyChange', fileId, key }),
		changeRange: (range) => send({ kind: 'changeRange', range }),
		editorSettings: () => send({ kind: 'editorSettings' }),
		// The main window reads the diff again from its source: no diff crosses the windows.
		openHistoryDiff: (key, _diff, source) => send({ kind: 'openHistoryDiff', key, source }),
		openHistoryFile: (scopeId, path) => send({ kind: 'openHistoryFile', scopeId, path }),
		openTask: (task) =>
			send({ kind: 'openTask', task: { projectId: task.projectId, id: task.id } }),
		openPROverview: (ref) => send({ kind: 'openPROverview', ref }),
		openPRFile: (ref, path, line) => send({ kind: 'openPRFile', ref, path, line }),
		prFix: (ref, sendComments) => request({ kind: 'prFix', ref, sendComments }),
		prReview: (ref, choice) => request({ kind: 'prReview', ref, choice }),
		prResolveConflicts: (ref, how) =>
			send({ kind: 'prResolveConflicts', ref, ...(how ? { how } : {}) }),
		prHandThreads: async (detail, ref, threads) => {
			if (!(await request({ kind: 'prHandThreads', ref, detail, threads })))
				throw new Error('The main window did not hand the threads over.');
		},
		ciFix: (scopeId, detail, job, step, pr) =>
			send({ kind: 'ciFix', scopeId, detail, job, step, pr: pr ?? null }),
	};
}

/** What the main window does with the actions that are not host methods. */
export type PanelLocalActions = {
	host: PanelHost;
	/** The shared fields, merged into the task state (`commitDiffs` entry by entry). */
	patch(patch: PanelSharedPatch): void;
	helper(action: DetachedHelperAction): void;
	/** A task of the workspace by key; null when it is gone. */
	findTask(key: TaskKey): AgentTask | null;
	/** Reads a commit file again and opens it as `openHistoryDiff` does. */
	readHistoryDiff(key: string, source: CommitDiffSource): void;
	/** spec/task-window#detached-panel «One file, one window»: a file open here, shown here at `line`. */
	showFile(id: string, line: number | null): void;
	/** A file for this window's editor, opened as its own entry points open one (the Files window when it has the file). */
	editFile(id: string, line: number | null): void;
	/** The Files window may open `id` (true) unless this window has it open; a granted file counts as the Files window's at once. */
	claimFile(id: string): boolean;
	/** The files the Files window has open now. */
	editorFiles(ids: string[]): void;
	/** Code of a separate window's editor or diff for the composer, as the main window's own editor hands it; whether it went. */
	compose(
		text: string,
		focus: boolean,
		immediate: boolean,
		name?: string,
		after?: string
	): boolean | Promise<boolean>;
	/** spec/pull-requests-and-ci#review-modal: the review modal of a pull request. */
	openReview(ref: Ref): void;
	/** spec/pull-requests-and-ci#review-launch: the launch dialog of a pull request's review by an agent. */
	reviewLaunch(ref: Ref, title: string, action: 'review' | 'reviewSuggestions'): void;
	/** spec/git#pull-agent: a main tree's stopped pull, handed to a quick task. */
	quickTask(request: { scopeId: string | null; title: string; prompt: string }): void;
};
/**
 * spec/task-window#detached-panel «Stale actions»: the main window runs an action only for the place it shows now — the
 * same generation and the same task; anything else is dropped without a side effect. Answers whether it ran; for the PR
 * hand-overs, whether they went.
 */
export function runPanelAction(
	place: PanelPlace | null,
	envelope: PanelActionEnvelope,
	on: PanelLocalActions
): boolean | Promise<boolean> {
	if (!panelPlaceMatches(place, envelope.generation, envelope.target)) return false;
	const action = envelope.action as unknown as PanelWireAction,
		host = on.host;
	switch (action.kind) {
		case 'reload':
			return (host.reload(), true);
		case 'openFile':
			return (host.openFile(action.id, action.path ?? undefined), true);
		case 'openChanges':
			return (host.openChanges(), true);
		case 'selectChange':
			return (host.selectChange(action.key), true);
		case 'openChange':
			return (
				host.openChange(action.fileId, typeof action.line === 'number' ? action.line : undefined),
				true
			);
		case 'whyChange':
			return (host.whyChange(action.fileId, action.key), true);
		case 'changeRange':
			return (host.changeRange(action.range), true);
		case 'editorSettings':
			return (host.editorSettings(), true);
		case 'openHistoryDiff':
			return (on.readHistoryDiff(action.key, action.source), true);
		case 'openHistoryFile':
			return (host.openHistoryFile(action.scopeId, action.path), true);
		case 'openTask': {
			const task = on.findTask(action.task);
			if (task) host.openTask(task);
			return !!task;
		}
		case 'openPROverview':
			return (host.openPROverview(action.ref), true);
		case 'openPRFile':
			return (host.openPRFile(action.ref, action.path, action.line), true);
		case 'prFix':
			return host.prFix(action.ref, action.sendComments);
		case 'prReview':
			return host.prReview(action.ref, action.choice);
		case 'prResolveConflicts':
			return (
				host.prResolveConflicts(action.ref, action.how === 'agent' ? 'agent' : 'manual'),
				true
			);
		case 'prHandThreads':
			return host.prHandThreads(action.detail, action.ref, action.threads).then(
				() => true,
				() => false
			);
		case 'ciFix':
			return (
				host.ciFix(action.scopeId, action.detail, action.job, action.step, action.pr ?? undefined),
				true
			);
		case 'patch':
			return (on.patch(action.patch), true);
		case 'showFile':
			return (on.showFile(action.id, action.line), true);
		case 'editFile':
			return (on.editFile(action.id, action.line), true);
		case 'claimFile':
			return on.claimFile(action.id);
		case 'editorFiles':
			return (on.editorFiles(action.ids), true);
		case 'compose':
			return on.compose(
				action.text,
				action.focus,
				action.immediate,
				action.name ?? undefined,
				action.after ?? undefined
			);
		case 'openReview':
			return (on.openReview(action.ref), true);
		case 'reviewLaunch':
			return (on.reviewLaunch(action.ref, action.title, action.action), true);
		case 'quickTask':
			return (
				on.quickTask({ scopeId: action.scopeId, title: action.title, prompt: action.prompt }),
				true
			);
		case 'attachFile':
		case 'openTerminal':
		case 'openCommit':
		case 'openConflicts':
		case 'openInBrowser':
			return (on.helper(action), true);
	}
	return false;
}
