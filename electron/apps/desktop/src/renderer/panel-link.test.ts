import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PanelTab } from '@brigadir/core';

/**
 * The hook runs without a DOM: React's hooks are stand-ins that run the effect once at the first call and keep the state
 * the effect sets, which is all `usePanelWindows` needs.
 */
const hooks = vi.hoisted(() => ({
	state: undefined as unknown,
	cleanups: [] as (() => void)[],
}));
vi.mock('react', () => ({
	useState: (initial: unknown) => {
		if (hooks.state === undefined) hooks.state = initial;
		return [hooks.state, (value: unknown) => (hooks.state = value)];
	},
	useRef: (value: unknown) => ({ current: value }),
	useEffect: (effect: () => void | (() => void)) => {
		const cleanup = effect();
		if (cleanup) hooks.cleanups.push(cleanup);
	},
}));
vi.mock('./remote-store', () => ({ remoteMachine: null }));

let listener: ((tabs: PanelTab[]) => void) | null = null;
let snapshot: (tabs: PanelTab[]) => void = () => {};
const stopped = vi.fn();
(globalThis as { window?: unknown }).window = {
	brigadir: {
		onPanelWindows: (on: (tabs: PanelTab[]) => void) => {
			listener = on;
			return stopped;
		},
		readPanelState: () =>
			new Promise<{ windows: PanelTab[] }>((resolve) => {
				snapshot = (windows) => resolve({ windows });
			}),
		setPanelPlace: async () => {},
	},
};
const { usePanelWindows } = await import('./panel-link');
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
	for (const cleanup of hooks.cleanups.splice(0)) cleanup();
	hooks.state = undefined;
	listener = null;
});

describe('spec/task-window#detached-panel «Return»: the main window hears a tab that came back', () => {
	it('reports a tab that left the list of windows, and none that went out', async () => {
		const back = vi.fn();
		usePanelWindows(back);
		snapshot(['files', 'prs']);
		await tick();
		expect(hooks.state).toEqual(['files', 'prs']);
		expect(back).not.toHaveBeenCalled();
		listener!(['prs']);
		expect(back).toHaveBeenLastCalledWith('files');
		expect(hooks.state).toEqual(['prs']);
		listener!(['prs', 'changes']);
		expect(back).toHaveBeenCalledOnce();
		listener!(['changes']);
		expect(back).toHaveBeenLastCalledWith('prs');
		listener!([]);
		expect(back).toHaveBeenLastCalledWith('changes');
		expect(back).toHaveBeenCalledTimes(3);
		listener!([]);
		expect(back).toHaveBeenCalledTimes(3);
	});
	it('a snapshot that arrives after a change neither undoes it nor reports a return', async () => {
		const back = vi.fn();
		usePanelWindows(back);
		listener!(['files']);
		snapshot([]);
		await tick();
		expect(hooks.state).toEqual(['files']);
		expect(back).not.toHaveBeenCalled();
		listener!([]);
		expect(back).toHaveBeenCalledWith('files');
	});
	it('without a listener for returns the list still follows; the subscription stops with the view', () => {
		usePanelWindows();
		listener!(['files']);
		expect(() => listener!([])).not.toThrow();
		expect(hooks.state).toEqual([]);
		stopped.mockClear();
		for (const cleanup of hooks.cleanups.splice(0)) cleanup();
		expect(stopped).toHaveBeenCalledOnce();
	});
});
