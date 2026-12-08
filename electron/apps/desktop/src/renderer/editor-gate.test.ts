import { describe, expect, it, vi } from 'vitest';
import type { AgentTask, EditorDocument } from '@brigadir/core';
import { editorElsewhere, openTaskEditor, parkedTaskState, setEditorGate } from './task-state';

const doc = (id: string) =>
	({
		id,
		path: `src/${id}.ts`,
		state: 'text',
		text: 'x\n',
		version: 'v1',
	}) as unknown as EditorDocument;
let seq = 0;
const newTask = () => ({ projectId: 'p', id: `t${++seq}`, title: 'Task' }) as AgentTask;
const opened = (task: AgentTask) =>
	parkedTaskState(task)?.editorTabs.map((tab) => tab.document.id) ?? [];

describe('spec/task-window#detached-panel «One file, one window»: the way into the editor', () => {
	it('a file another window has open is not opened here; the others are', async () => {
		const task = newTask();
		const gate = vi.fn((id: string) => id === 'theirs');
		const stop = setEditorGate(task, gate);
		await openTaskEditor(task, doc('theirs'), 12);
		expect(gate).toHaveBeenLastCalledWith('theirs', 12);
		expect(opened(task)).toEqual([]);
		await openTaskEditor(task, doc('mine'));
		expect(gate).toHaveBeenLastCalledWith('mine', null);
		expect(opened(task)).toEqual(['mine']);
		expect(parkedTaskState(task)).toMatchObject({ activeEditor: 'mine', surface: 'editor' });
		stop();
		await openTaskEditor(task, doc('theirs'));
		expect(opened(task)).toEqual(['mine', 'theirs']);
	});
	it('waits for a gate that answers later', async () => {
		const task = newTask();
		setEditorGate(task, async (id) => id === 'theirs');
		await openTaskEditor(task, doc('theirs'), 3);
		expect(opened(task)).toEqual([]);
		await openTaskEditor(task, doc('mine'), 3);
		expect(opened(task)).toEqual(['mine']);
		expect(parkedTaskState(task)?.editorTarget).toMatchObject({ id: 'mine', line: 3 });
	});
	it('a gate holds only for its task, and a replaced gate stays when the old one is removed', async () => {
		const task = newTask(),
			other = newTask();
		expect(editorElsewhere(task, 'f', null)).toBe(false);
		const first = setEditorGate(task, () => true);
		expect(editorElsewhere(task, 'f', null)).toBe(true);
		expect(editorElsewhere(other, 'f', null)).toBe(false);
		await openTaskEditor(other, doc('f'));
		expect(opened(other)).toEqual(['f']);
		const second = setEditorGate(task, () => false);
		first();
		expect(editorElsewhere(task, 'f', null)).toBe(false);
		const third = setEditorGate(task, () => true);
		second();
		expect(editorElsewhere(task, 'f', null)).toBe(true);
		third();
		expect(editorElsewhere(task, 'f', null)).toBe(false);
	});
});
