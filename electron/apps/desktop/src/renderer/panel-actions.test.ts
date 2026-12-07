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
		editorFiles: vi.fn(),
		compose: vi.fn(),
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
