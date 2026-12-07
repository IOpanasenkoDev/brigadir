import { describe, expect, it } from 'vitest';
import {
	isPanelAction,
	isPanelActionEnvelope,
	isPanelActionResult,
	isPanelFeed,
	isPanelPlace,
	panelActionKinds,
	panelDialogActions,
	panelPlaceMatches,
	readPanelWindowsLayout,
	type PanelPlace,
} from './panel-window';
import type { AgentTask } from './workspace';
import { ipcTable } from './ipc-channels';

const task: AgentTask = { projectId: 'p1', id: 't1', title: 'Task', status: 'done' };
const place: PanelPlace = {
	generation: 3,
	target: { task, projectName: 'Project', mainTree: null },
};

describe('panel window contract', () => {
	it('accepts a place with a task, a main tree or none', () => {
		expect(isPanelPlace(place)).toBe(true);
		expect(isPanelPlace({ generation: 0, target: null })).toBe(true);
		expect(
			isPanelPlace({ generation: 1, target: { ...place.target, mainTree: { scopeId: null } } })
		).toBe(true);
		expect(isPanelPlace({ generation: -1, target: null })).toBe(false);
		expect(isPanelPlace({ generation: 1.5, target: null })).toBe(false);
		expect(isPanelPlace({ generation: 1, target: { task: { projectId: '../x' } } })).toBe(false);
		// The target carries a whole task, not only its key: a key alone is not a task.
		expect(
			isPanelPlace({
				generation: 1,
				target: { task: { projectId: 'p1', id: 't1' }, projectName: 'Project', mainTree: null },
			})
		).toBe(false);
	});
	it('accepts a feed only with its generation', () => {
		expect(isPanelFeed({ generation: 2, changes: null })).toBe(true);
		expect(isPanelFeed({ changes: null })).toBe(false);
	});
	it('accepts an action of a known kind for a task', () => {
		const envelope = {
			generation: 3,
			target: { projectId: 'p1', id: 't1' },
			action: { kind: 'openFile', id: 'f', path: 'a.ts' },
		};
		expect(isPanelActionEnvelope(envelope)).toBe(true);
		expect(isPanelActionEnvelope({ ...envelope, action: { kind: 'runShell' } })).toBe(false);
		expect(isPanelActionEnvelope({ ...envelope, target: { projectId: 'p1' } })).toBe(false);
		// An action the separate window waits for carries a short reply id.
		expect(isPanelActionEnvelope({ ...envelope, reply: 'r1' })).toBe(true);
		expect(isPanelActionEnvelope({ ...envelope, reply: 'x'.repeat(64) })).toBe(true);
		expect(isPanelActionEnvelope({ ...envelope, reply: 'x'.repeat(65) })).toBe(false);
		expect(isPanelActionEnvelope({ ...envelope, reply: '' })).toBe(false);
		expect(isPanelActionEnvelope({ ...envelope, reply: 42 })).toBe(false);
		expect(isPanelActionEnvelope({ ...envelope, reply: null })).toBe(false);
	});
	it('accepts an action result with its reply id and outcome', () => {
		expect(isPanelActionResult({ reply: 'r1', ok: true })).toBe(true);
		expect(isPanelActionResult({ reply: 'r1', ok: false })).toBe(true);
		expect(isPanelActionResult({ reply: 'r1', ok: 'yes' })).toBe(false);
		expect(isPanelActionResult({ reply: 'r1' })).toBe(false);
		expect(isPanelActionResult({ ok: true })).toBe(false);
		expect(isPanelActionResult({ reply: '', ok: true })).toBe(false);
		expect(isPanelActionResult({ reply: 'x'.repeat(65), ok: true })).toBe(false);
		expect(isPanelActionResult(null)).toBe(false);
	});
	it('matches an action only to the same generation and task', () => {
		expect(panelPlaceMatches(place, 3, { projectId: 'p1', id: 't1' })).toBe(true);
		expect(panelPlaceMatches(place, 2, { projectId: 'p1', id: 't1' })).toBe(false);
		expect(panelPlaceMatches(place, 3, { projectId: 'p1', id: 't2' })).toBe(false);
		expect(
			panelPlaceMatches({ generation: 3, target: null }, 3, { projectId: 'p1', id: 't1' })
		).toBe(false);
	});
	it('reads a stored panels block, dropping what is broken', () => {
		const bounds = { x: 10, y: 20, width: 400, height: 500, maximized: false };
		expect(
			readPanelWindowsLayout({
				detached: ['prs', 'files', 'nope', 'files'],
				bounds: { files: bounds, prs: { x: 'a' }, other: bounds },
			})
		).toEqual({ detached: ['files', 'prs'], bounds: { files: bounds } });
		expect(readPanelWindowsLayout(null)).toEqual({ detached: [], bounds: {} });
	});
	it('keeps every panel channel away from remote clients', () => {
		const invokes = [
			'detachPanel',
			'attachPanel',
			'showPanelWindow',
			'setPanelPlace',
			'setPanelFeed',
			'panelAction',
			'readPanelState',
		] as const;
		for (const name of invokes)
			expect(ipcTable[name]).toMatchObject({
				kind: 'invoke',
				class: 'client',
				remote: 'forbidden',
			});
	});
});

describe('arguments of a panel window action (spec/task-window#detached-panel «Where things open»)', () => {
	const ref = { scopeId: 'root', number: 421 };
	/** One action with well-formed arguments for every kind. */
	const valid: Record<string, Record<string, unknown>> = {
		openFile: { id: 'f', path: 'a.ts' },
		openChanges: {},
		selectChange: { key: 'k' },
		openChange: { fileId: 'f', line: 3 },
		whyChange: { fileId: 'f', key: 'k' },
		reload: {},
		changeRange: { range: { base: 1, current: 2 } },
		editorSettings: {},
		openHistoryDiff: { key: 'k', source: { kind: 'history', id: 'f', scopeId: 's', sha: 'abc' } },
		openHistoryFile: { scopeId: 's', path: 'a.ts' },
		patch: { patch: { selected: 'k', surface: 'diff' } },
		openTask: { task: { projectId: 'p1', id: 't1' } },
		openPROverview: { ref },
		openPRFile: { ref, path: 'a.ts', line: null },
		prFix: { ref, sendComments: true },
		prReview: { ref, choice: { where: 'quick', agent: null, crew: null, notes: '' } },
		prResolveConflicts: { ref },
		prHandThreads: { ref, detail: { summary: {} }, threads: [{ id: 'th', comments: [] }] },
		ciFix: { scopeId: 's', detail: {}, job: {}, step: null, pr: null },
		attachFile: { id: 'f' },
		openTerminal: { id: 'd' },
		openCommit: { scopeId: null },
		openConflicts: { scopeId: 's', file: null, abort: false },
		openInBrowser: { url: 'https://example.com' },
		showFile: { id: 'f', line: null },
		editFile: { id: 'f', line: 4 },
		claimFile: { id: 'f' },
		editorFiles: { ids: ['a', 'b'] },
		compose: { text: 'x', focus: true, immediate: false, name: null, after: null },
		openReview: { ref },
		reviewLaunch: { ref, title: 'Review #421', action: 'review' },
		quickTask: { scopeId: null, title: 'Pull', prompt: 'Resolve the pull' },
	};
	const action = (kind: string, fields: Record<string, unknown> = valid[kind]!) => ({
		kind,
		...fields,
	});
	it('accepts every kind with well-formed arguments', () => {
		expect(Object.keys(valid).sort()).toEqual([...panelActionKinds].sort());
		for (const kind of panelActionKinds) expect(isPanelAction(action(kind)), kind).toBe(true);
	});
	it('refuses every kind when any of its arguments has a foreign type', () => {
		for (const kind of panelActionKinds)
			for (const field of Object.keys(valid[kind]!))
				expect(
					isPanelAction(action(kind, { ...valid[kind], [field]: 12n })),
					`${kind}.${field}`
				).toBe(false);
	});
	it('refuses what is not an action of a known kind', () => {
		expect(isPanelAction(null)).toBe(false);
		expect(isPanelAction('openChanges')).toBe(false);
		expect(isPanelAction({})).toBe(false);
		expect(isPanelAction({ kind: 3 })).toBe(false);
		expect(isPanelAction({ kind: 'runShell' })).toBe(false);
		// Names inherited by every object are no kinds.
		for (const kind of ['toString', 'constructor', '__proto__', 'hasOwnProperty'])
			expect(isPanelAction({ kind }), kind).toBe(false);
	});
	it('the Files window’s list of its files is an array of ids', () => {
		expect(isPanelAction({ kind: 'editorFiles', ids: [] })).toBe(true);
		expect(isPanelAction({ kind: 'editorFiles' })).toBe(false);
		expect(isPanelAction({ kind: 'editorFiles', ids: 'a' })).toBe(false);
		expect(isPanelAction({ kind: 'editorFiles', ids: ['a', 3] })).toBe(false);
		expect(isPanelAction({ kind: 'editorFiles', ids: ['a', ''] })).toBe(false);
		expect(isPanelAction({ kind: 'editorFiles', ids: ['x'.repeat(4097)] })).toBe(false);
		expect(isPanelAction({ kind: 'editorFiles', ids: { 0: 'a', length: 1 } })).toBe(false);
	});
	it('a patch sets only the shared fields of the work area, each with its own shape', () => {
		const patch = (value: unknown) => isPanelAction({ kind: 'patch', patch: value });
		expect(patch({})).toBe(true);
		expect(
			patch({
				selected: null,
				surface: 'editor',
				focusTurn: 0,
				changeRange: { base: 0, current: 3 },
				commitDiffs: { 'history:abc:f': { title: 'a.ts' } },
			})
		).toBe(true);
		expect(patch({ selected: 'k', changesView: 'history' })).toBe(false);
		expect(patch({ prHanded: [] })).toBe(false);
		expect(patch({ selected: 3 })).toBe(false);
		expect(patch({ selected: '' })).toBe(false);
		expect(patch({ surface: 'terminal' })).toBe(false);
		expect(patch({ focusTurn: -1 })).toBe(false);
		expect(patch({ focusTurn: 1.5 })).toBe(false);
		expect(patch({ changeRange: { base: 1 } })).toBe(false);
		expect(patch({ commitDiffs: { a: 1 } })).toBe(false);
		expect(patch({ commitDiffs: null })).toBe(false);
		expect(patch(null)).toBe(false);
		expect(patch('selected')).toBe(false);
		expect(patch([])).toBe(false);
	});
	it('a file for the editor: an id and a line, or no line', () => {
		expect(isPanelAction({ kind: 'editFile', id: 'f', line: null })).toBe(true);
		expect(isPanelAction({ kind: 'editFile', id: 'f', line: 0 })).toBe(true);
		expect(isPanelAction({ kind: 'editFile', id: 'f' })).toBe(false);
		expect(isPanelAction({ kind: 'editFile', id: 'f', line: -1 })).toBe(false);
		expect(isPanelAction({ kind: 'editFile', id: 'f', line: 1.5 })).toBe(false);
		expect(isPanelAction({ kind: 'editFile', id: 'f', line: '3' })).toBe(false);
		expect(isPanelAction({ kind: 'editFile', id: '', line: null })).toBe(false);
		expect(isPanelAction({ kind: 'claimFile', id: 'f' })).toBe(true);
		expect(isPanelAction({ kind: 'claimFile' })).toBe(false);
		expect(isPanelAction({ kind: 'claimFile', id: '' })).toBe(false);
		expect(isPanelAction({ kind: 'claimFile', id: 7 })).toBe(false);
		// A line of a diff may be left out; a broken one is refused.
		expect(isPanelAction({ kind: 'openChange', fileId: 'f' })).toBe(true);
		expect(isPanelAction({ kind: 'openChange', fileId: 'f', line: null })).toBe(true);
		expect(isPanelAction({ kind: 'openChange', fileId: 'f', line: 'x' })).toBe(false);
	});
	it('the dialogs of a pull request and the quick task carry their own arguments', () => {
		expect(isPanelAction({ kind: 'openReview', ref: { ...ref, extra: 1 } })).toBe(false);
		expect(isPanelAction({ kind: 'openReview', ref: { scopeId: 'root', number: 0 } })).toBe(false);
		expect(isPanelAction({ kind: 'openReview' })).toBe(false);
		expect(
			isPanelAction({ kind: 'reviewLaunch', ref, title: 'R', action: 'reviewSuggestions' })
		).toBe(true);
		expect(isPanelAction({ kind: 'reviewLaunch', ref, title: 'R', action: 'merge' })).toBe(false);
		expect(isPanelAction({ kind: 'reviewLaunch', ref, title: 3, action: 'review' })).toBe(false);
		expect(isPanelAction({ kind: 'quickTask', scopeId: 's', title: 'T', prompt: 'P' })).toBe(true);
		expect(isPanelAction({ kind: 'quickTask', scopeId: '', title: 'T', prompt: 'P' })).toBe(false);
		expect(isPanelAction({ kind: 'quickTask', scopeId: null, title: 'T' })).toBe(false);
		expect(isPanelAction({ kind: 'compose', ...valid.compose, text: 3 })).toBe(false);
		expect(isPanelAction({ kind: 'compose', ...valid.compose, focus: 'yes' })).toBe(false);
		expect(isPanelAction({ kind: 'compose', ...valid.compose, name: 'a.ts', after: 'x' })).toBe(
			true
		);
		expect(isPanelAction({ kind: 'compose', ...valid.compose, text: 'x'.repeat(2_000_001) })).toBe(
			false
		);
	});
	it('an envelope with arguments that do not fit is refused at main’s door', () => {
		const envelope = (value: Record<string, unknown>) => ({
			generation: 1,
			target: { projectId: 'p1', id: 't1' },
			action: value,
		});
		for (const kind of ['editFile', 'claimFile', 'openReview', 'reviewLaunch', 'quickTask'])
			expect(isPanelActionEnvelope(envelope(action(kind))), kind).toBe(true);
		expect(isPanelActionEnvelope(envelope({ kind: 'editorFiles', ids: 'a' }))).toBe(false);
		expect(isPanelActionEnvelope(envelope({ kind: 'patch', patch: { changesView: 'x' } }))).toBe(
			false
		);
		expect(isPanelActionEnvelope(envelope({ kind: 'claimFile' }))).toBe(false);
	});
	it('raises the main window for its dialogs, not for a file sent to its editor', () => {
		for (const kind of ['openReview', 'reviewLaunch', 'quickTask'] as const)
			expect(panelDialogActions).toContain(kind);
		for (const kind of ['editFile', 'claimFile', 'editorFiles'] as const)
			expect(panelDialogActions).not.toContain(kind);
		for (const kind of panelDialogActions) expect(panelActionKinds).toContain(kind);
	});
});
