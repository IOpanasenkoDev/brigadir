import { describe, expect, it, vi } from 'vitest';
import type { AgentTask, EditorDocument, FileDiff } from '@brigadir/core';
import {
	detachTaskState,
	openTaskEditor,
	openTaskHistoryFile,
	setDetachedViewer,
} from './task-state';

const task = { projectId: 'p', id: 't', title: 'Task' } as AgentTask;
const diff = { file: { id: 'f1', path: 'src/a.ts' } } as unknown as FileDiff;

describe('spec/task-window#detached-panel «Where things open»', () => {
	it("a Changes or PR window shows the task state's diffs in its viewer and sends files to the main window", async () => {
		(globalThis as { window?: unknown }).window = {
			brigadir: {
				readHistoryCommit: vi.fn(async () => ({ files: [{ id: 'f1', path: 'src/a.ts' }] })),
				readHistoryFile: vi.fn(async () => diff),
			},
		};
		const relay = { patch: vi.fn(), action: vi.fn() };
		detachTaskState(relay as never);
		const viewer = { diff: vi.fn(), editor: vi.fn() };
		const stop = setDetachedViewer(viewer);

		const tab = await openTaskHistoryFile(task, 'root', 'a1b2c3d4e5', 'src/a.ts');
		expect(viewer.diff).toHaveBeenCalledWith(
			task,
			tab,
			expect.objectContaining({
				source: expect.objectContaining({ kind: 'history', sha: 'a1b2c3d4e5' }),
			})
		);
		// Nothing of it goes to the main window's work area.
		expect(relay.patch).not.toHaveBeenCalled();

		await openTaskEditor(
			task,
			{ id: 'doc', path: 'src/a.ts', state: 'text' } as EditorDocument,
			12
		);
		expect(viewer.editor).toHaveBeenCalledWith(task, 'doc', 12);

		stop();
		await openTaskHistoryFile(task, 'root', 'a1b2c3d4e5', 'src/a.ts');
		expect(viewer.diff).toHaveBeenCalledTimes(1);
		expect(relay.patch).toHaveBeenCalledWith(
			task,
			expect.objectContaining({ selected: tab, surface: 'diff' })
		);
	});
});
