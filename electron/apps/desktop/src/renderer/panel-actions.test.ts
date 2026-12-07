import { describe, expect, it, vi } from 'vitest';
import type { AgentTask, PanelActionEnvelope, PanelPlace } from '@brigadir/core';
import {
	remotePanelHost,
	runPanelAction,
	type PanelHost,
	type PanelWireAction,
} from './panel-actions';
import { sharedPart, type TaskState } from './task-state';

const task = { projectId: 'p', id: 't', title: 'Task' } as AgentTask;
const place: PanelPlace = {
	generation: 7,
	target: { task, projectName: 'Project', mainTree: null },
};
const envelope = (action: PanelWireAction, generation = 7, target = { projectId: 'p', id: 't' }) =>
	({ generation, target, action }) as unknown as PanelActionEnvelope;

function local() {
	const host = Object.fromEntries(
		Object.keys(remotePanelHost(() => {})).map((name) => [name, vi.fn()])
	) as unknown as PanelHost & Record<string, ReturnType<typeof vi.fn>>;
	return {
		host,
		patch: vi.fn(),
		helper: vi.fn(),
		findTask: vi.fn((key: { projectId: string; id: string }) => (key.id === 't' ? task : null)),
		readHistoryDiff: vi.fn(),
		showFile: vi.fn(),
		editFile: vi.fn(),
		claimFile: vi.fn(() => true),
		editorFiles: vi.fn(),
		compose: vi.fn(),
		openReview: vi.fn(),
		reviewLaunch: vi.fn(),
		quickTask: vi.fn(),
	};
}

describe('actions of a panel window (spec/task-window#detached-panel)', () => {
	it('runs an action only for the place the main window shows now', () => {
		const on = local();
		expect(runPanelAction(place, envelope({ kind: 'openFile', id: 'f', path: 'a.ts' }), on)).toBe(
			true
		);
		expect(on.host.openFile).toHaveBeenCalledWith('f', 'a.ts');
	});
	it('drops an action of an older generation or another task without a side effect', () => {
		const on = local();
		expect(runPanelAction(place, envelope({ kind: 'openChanges' }, 6), on)).toBe(false);
		expect(
			runPanelAction(
				place,
				envelope({ kind: 'openChanges' }, 7, { projectId: 'p', id: 'other' }),
				on
			)
		).toBe(false);
		expect(runPanelAction(null, envelope({ kind: 'openChanges' }), on)).toBe(false);
		expect(
			runPanelAction({ generation: 7, target: null }, envelope({ kind: 'openChanges' }), on)
		).toBe(false);
		expect(on.host.openChanges).not.toHaveBeenCalled();
	});
	it('sends patches and helpers to the main window’s own handlers', () => {
		const on = local();
		runPanelAction(place, envelope({ kind: 'patch', patch: { selected: 'k' } }), on);
		runPanelAction(place, envelope({ kind: 'openCommit', scopeId: null }), on);
		expect(on.patch).toHaveBeenCalledWith({ selected: 'k' });
		expect(on.helper).toHaveBeenCalledWith({ kind: 'openCommit', scopeId: null });
	});
	it('opens a task by its key and drops a task that is gone', () => {
		const on = local();
		expect(
			runPanelAction(place, envelope({ kind: 'openTask', task: { projectId: 'p', id: 't' } }), on)
		).toBe(true);
		expect(on.host.openTask).toHaveBeenCalledWith(task);
		expect(
			runPanelAction(
				place,
				envelope({ kind: 'openTask', task: { projectId: 'p', id: 'gone' } }),
				on
			)
		).toBe(false);
	});
	it('the Files window’s editor: its files, a file shown in the main window and code for the composer', () => {
		const on = local();
		runPanelAction(place, envelope({ kind: 'editorFiles', ids: ['a', 'b'] }), on);
		runPanelAction(place, envelope({ kind: 'showFile', id: 'a', line: 4 }), on);
		runPanelAction(
			place,
			envelope({
				kind: 'compose',
				text: 'x',
				focus: true,
				immediate: false,
				name: 'a.ts',
				after: null,
			}),
			on
		);
		expect(on.editorFiles).toHaveBeenCalledWith(['a', 'b']);
		expect(on.showFile).toHaveBeenCalledWith('a', 4);
		expect(on.compose).toHaveBeenCalledWith('x', true, false, 'a.ts', undefined);
		// A Files window of a task the main window left opens nothing there.
		expect(runPanelAction(place, envelope({ kind: 'showFile', id: 'a', line: null }, 6), on)).toBe(
			false
		);
		expect(on.showFile).toHaveBeenCalledOnce();
	});
	it('a commit file is read again by the main window: no diff crosses the windows', () => {
		const sent: PanelWireAction[] = [];
		const host = remotePanelHost((action) => sent.push(action));
		const source = { kind: 'history', scopeId: 's', sha: 'abc', id: 'f' } as const;
		host.openHistoryDiff('key', { file: { path: 'a.ts' } } as never, source as never);
		expect(sent).toEqual([{ kind: 'openHistoryDiff', key: 'key', source }]);
	});
	it('a diff of a separate window opens the editor at its line; PR conflicts go to the agent or the dialog', () => {
		const sent: PanelWireAction[] = [];
		const remote = remotePanelHost((action) => sent.push(action));
		remote.openChange('f', 12);
		remote.prResolveConflicts({ scopeId: 's', number: 4 }, 'agent');
		const on = local();
		for (const action of sent) runPanelAction(place, envelope(action), on);
		expect(on.host.openChange).toHaveBeenCalledWith('f', 12);
		expect(on.host.prResolveConflicts).toHaveBeenCalledWith({ scopeId: 's', number: 4 }, 'agent');
		runPanelAction(
			place,
			envelope({ kind: 'prResolveConflicts', ref: { scopeId: 's', number: 4 } }),
			on
		);
		expect(on.host.prResolveConflicts).toHaveBeenLastCalledWith(
			{ scopeId: 's', number: 4 },
			'manual'
		);
	});
	it('a PR hand-over of a separate window waits for the main window’s answer', async () => {
		const ref = { scopeId: 's', number: 4 };
		const sent: PanelWireAction[] = [];
		let answer = false;
		const request = vi.fn(async (_action: PanelWireAction) => answer);
		const remote = remotePanelHost((action) => sent.push(action), request);
		await expect(remote.prFix(ref, true)).resolves.toBe(false);
		expect(request).toHaveBeenLastCalledWith({ kind: 'prFix', ref, sendComments: true });
		answer = true;
		await expect(remote.prFix(ref, false)).resolves.toBe(true);
		await expect(remote.prReview(ref, 'agent' as never)).resolves.toBe(true);
		expect(request).toHaveBeenLastCalledWith({ kind: 'prReview', ref, choice: 'agent' });
		const detail = { number: 4 } as never,
			threads = [] as never[];
		await expect(remote.prHandThreads(detail, ref, threads)).resolves.toBeUndefined();
		answer = false;
		await expect(remote.prHandThreads(detail, ref, threads)).rejects.toThrow();
		expect(request).toHaveBeenLastCalledWith({ kind: 'prHandThreads', ref, detail, threads });
		// Requests do not also go out as plain actions.
		expect(sent).toEqual([]);
		// Without `request` the hand-over is sent and answers «sent».
		const plain: PanelWireAction[] = [];
		await expect(remotePanelHost((action) => plain.push(action)).prFix(ref, true)).resolves.toBe(
			true
		);
		expect(plain).toEqual([{ kind: 'prFix', ref, sendComments: true }]);
	});
	it('the main window answers a PR hand-over with its outcome; a stale one with false', async () => {
		const ref = { scopeId: 's', number: 4 };
		const on = local();
		vi.mocked(on.host.prFix).mockResolvedValue(false);
		const ran = runPanelAction(place, envelope({ kind: 'prFix', ref, sendComments: true }), on);
		expect(ran).toBeInstanceOf(Promise);
		await expect(ran).resolves.toBe(false);
		vi.mocked(on.host.prFix).mockResolvedValue(true);
		await expect(
			runPanelAction(place, envelope({ kind: 'prFix', ref, sendComments: false }), on)
		).resolves.toBe(true);
		expect(on.host.prFix).toHaveBeenLastCalledWith(ref, false);
		vi.mocked(on.host.prReview).mockResolvedValue(true);
		await expect(
			runPanelAction(place, envelope({ kind: 'prReview', ref, choice: 'agent' as never }), on)
		).resolves.toBe(true);
		const hand = envelope({ kind: 'prHandThreads', ref, detail: {} as never, threads: [] });
		vi.mocked(on.host.prHandThreads).mockResolvedValue(undefined);
		await expect(runPanelAction(place, hand, on)).resolves.toBe(true);
		vi.mocked(on.host.prHandThreads).mockRejectedValue(new Error('no'));
		await expect(runPanelAction(place, hand, on)).resolves.toBe(false);
		// A stale envelope answers false at once and runs nothing.
		vi.mocked(on.host.prFix).mockClear();
		expect(runPanelAction(place, envelope({ kind: 'prFix', ref, sendComments: true }, 6), on)).toBe(
			false
		);
		expect(on.host.prFix).not.toHaveBeenCalled();
	});
});

describe('answers of the main window to a separate window (spec/task-window#detached-panel)', () => {
	it('code for the composer answers whether the composer took it, as the main window’s composer says', async () => {
		const on = local();
		const compose = envelope({
			kind: 'compose',
			text: 'x',
			focus: false,
			immediate: true,
			name: null,
			after: 'a.ts:3',
		});
		on.compose.mockReturnValue(false);
		expect(runPanelAction(place, compose, on)).toBe(false);
		on.compose.mockReturnValue(true);
		expect(runPanelAction(place, compose, on)).toBe(true);
		expect(on.compose).toHaveBeenLastCalledWith('x', false, true, undefined, 'a.ts:3');
		const waiting = Promise.resolve(false);
		on.compose.mockReturnValue(waiting);
		const ran = runPanelAction(place, compose, on);
		expect(ran).toBe(waiting);
		await expect(ran).resolves.toBe(false);
		// A stale hand-over answers false and does not reach the composer.
		on.compose.mockClear();
		expect(runPanelAction(place, { ...compose, generation: 6 }, on)).toBe(false);
		expect(on.compose).not.toHaveBeenCalled();
	});
	it('a claim of the Files window is answered at once, granted or refused', () => {
		const on = local();
		const claim = envelope({ kind: 'claimFile', id: 'f' });
		on.claimFile.mockReturnValue(true);
		expect(runPanelAction(place, claim, on)).toBe(true);
		on.claimFile.mockReturnValue(false);
		const refused = runPanelAction(place, claim, on);
		expect(refused).toBe(false);
		expect(refused).not.toBeInstanceOf(Promise);
		expect(on.claimFile).toHaveBeenCalledTimes(2);
		expect(on.claimFile).toHaveBeenLastCalledWith('f');
		// A claim made for another task grants nothing.
		on.claimFile.mockClear();
		expect(
			runPanelAction(
				place,
				envelope({ kind: 'claimFile', id: 'f' }, 7, { projectId: 'p', id: 'x' }),
				on
			)
		).toBe(false);
		expect(on.claimFile).not.toHaveBeenCalled();
	});
	it('a file for the main window’s editor opens there as its own entry points open one, not as a file shown there', () => {
		const on = local();
		expect(runPanelAction(place, envelope({ kind: 'editFile', id: 'f', line: 9 }), on)).toBe(true);
		expect(runPanelAction(place, envelope({ kind: 'editFile', id: 'g', line: null }), on)).toBe(
			true
		);
		expect(on.editFile.mock.calls).toEqual([
			['f', 9],
			['g', null],
		]);
		expect(on.showFile).not.toHaveBeenCalled();
		expect(on.host.openFile).not.toHaveBeenCalled();
	});
	it('the dialogs of a pull request and the quick task open in the main window', () => {
		const on = local();
		const ref = { scopeId: 's', number: 4 };
		expect(runPanelAction(place, envelope({ kind: 'openReview', ref }), on)).toBe(true);
		expect(
			runPanelAction(
				place,
				envelope({ kind: 'reviewLaunch', ref, title: 'Review #4', action: 'reviewSuggestions' }),
				on
			)
		).toBe(true);
		expect(
			runPanelAction(
				place,
				envelope({ kind: 'quickTask', scopeId: null, title: 'Pull', prompt: 'Resolve' }),
				on
			)
		).toBe(true);
		expect(on.openReview).toHaveBeenCalledWith(ref);
		expect(on.reviewLaunch).toHaveBeenCalledWith(ref, 'Review #4', 'reviewSuggestions');
		expect(on.quickTask).toHaveBeenCalledWith({ scopeId: null, title: 'Pull', prompt: 'Resolve' });
		expect(on.helper).not.toHaveBeenCalled();
	});
});

describe('shared fields of a panel window (spec/task-window#detached-panel «One owner»)', () => {
	const current = {
		selected: null,
		changesView: 'diff',
		commitDiffs: { a: 1 },
	} as unknown as TaskState;
	it('keeps only the fields the work area shares, and only those that changed', () => {
		expect(
			sharedPart(
				{ selected: 'k', changesView: 'history', prSearch: 'x' } as Partial<TaskState>,
				current
			)
		).toEqual({ selected: 'k' });
		expect(sharedPart({ selected: null } as Partial<TaskState>, current)).toEqual({});
	});
	it('carries only the commit tabs that changed', () => {
		const kept = current.commitDiffs.a;
		expect(
			sharedPart({ commitDiffs: { a: kept, b: 2 } } as unknown as Partial<TaskState>, current)
		).toEqual({ commitDiffs: { b: 2 } });
	});
});
