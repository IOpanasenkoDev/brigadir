import { describe, expect, it } from 'vitest';
import {
	isPanelActionEnvelope,
	isPanelActionResult,
	isPanelFeed,
	isPanelPlace,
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
