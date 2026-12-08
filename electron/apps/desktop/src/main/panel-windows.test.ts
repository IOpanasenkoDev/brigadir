import { describe, expect, it, vi } from 'vitest';
import type { PanelTab, PanelWindowsLayout } from '@brigadir/core';
import { Clients, type Client } from './clients';
import { PanelWindows, type PanelWindowHandle } from './panel-windows';
import type { ReadEvent } from './trusted-sender';

type Rect = { x: number; y: number; width: number; height: number };
class FakeWindow implements PanelWindowHandle {
	destroyed = false;
	focused = false;
	visible = false;
	maximized = false;
	sent: [string, unknown][] = [];
	private listeners = new Map<string, ((event?: { preventDefault(): void }) => void)[]>();
	constructor(
		public tab: PanelTab,
		public bounds: Rect
	) {}
	readonly webContents = {
		send: (channel: string, value: unknown) => this.sent.push([channel, value]),
	};
	isDestroyed = () => this.destroyed;
	isFocused = () => this.focused;
	isFullScreen = () => false;
	isMinimized = () => false;
	isMaximized = () => this.maximized;
	getNormalBounds = () => ({ ...this.bounds });
	show = () => {
		this.visible = true;
	};
	showInactive = () => {
		this.visible = true;
	};
	focus = () => {
		this.focused = true;
	};
	maximize = () => {
		this.maximized = true;
	};
	close = () => {
		let prevented = false;
		this.emit('close', {
			preventDefault: () => {
				prevented = true;
			},
		});
		if (prevented) return;
		this.destroyed = true;
		this.emit('closed');
	};
	on(event: string, listener: (event?: { preventDefault(): void }) => void) {
		this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
	}
	once(event: string, listener: () => void) {
		this.on(event, listener);
	}
	emit(event: string, value?: { preventDefault(): void }) {
		for (const listener of this.listeners.get(event) ?? []) listener(value);
	}
	sentOn(channel: string) {
		return this.sent.filter(([name]) => name === channel).map(([, value]) => value);
	}
}
const primary = { x: 0, y: 0, width: 1920, height: 1080 };
const second = { x: 1920, y: 0, width: 1440, height: 900 };
function setup(
	options: {
		panels?: PanelWindowsLayout;
		displays?: Rect[];
		quitting?: () => boolean;
		unsaved?: ConstructorParameters<typeof PanelWindows>[0]['unsaved'];
		released?: (client: Client) => void;
	} = {}
) {
	const clients = new Clients();
	const windows: FakeWindow[] = [];
	const saved: PanelWindowsLayout[] = [];
	const toMain: [string, unknown][] = [];
	const main = {
		destroyed: false,
		raised: 0,
		isDestroyed: () => main.destroyed,
		getBounds: () => ({ x: 100, y: 100, width: 1180, height: 780 }),
		show: () => {
			main.raised++;
		},
		focus: () => {},
	};
	const local: Client = { id: 'local', local: true, send: () => true, owns: () => false };
	const remote: Client = {
		id: 'window:studio',
		local: false,
		events: 'client',
		send: () => true,
		owns: () => false,
	};
	clients.add(local);
	const panels = new PanelWindows({
		create: (tab, bounds) => {
			const window = new FakeWindow(tab, bounds);
			windows.push(window);
			return window;
		},
		trusted: (event, window) => (event as unknown as { window: unknown }).window === window,
		screen: {
			displays: () => options.displays ?? [primary, second],
			primary: () => primary,
			nearest: () => primary,
		},
		mainWindow: () => (main.destroyed ? null : main),
		sendMain: (channel, value) => toMain.push([channel, value]),
		layout: {
			readPanels: async () => options.panels ?? { detached: [], bounds: {} },
			savePanels: async (value) => {
				saved.push(value);
			},
		},
		addClient: (client) => clients.add(client),
		quitting: options.quitting ?? (() => false),
		...(options.unsaved ? { unsaved: options.unsaved } : {}),
		...(options.released ? { released: options.released } : {}),
		saveDelay: 0,
	});
	const clientOf = (window: FakeWindow) =>
		clients.from({ window } as unknown as ReadEvent) as Client;
	return { panels, clients, windows, saved, toMain, main, local, remote, clientOf };
}
const place = (generation: number, id = 'task-1') => ({
	generation,
	target: {
		task: { projectId: 'project-1', id } as never,
		projectName: 'Project',
		mainTree: null,
	},
});
const envelope = (kind: string) => ({
	generation: 1,
	target: { projectId: 'project-1', id: 'task-1' },
	action: { kind } as never,
});

describe('PanelWindows (spec/task-window#detached-panel)', () => {
	it('opens one window per tab; a second detach only shows it', async () => {
		const { panels, windows, saved, toMain, local, clientOf, clients } = setup();
		await panels.detach('changes', local);
		await panels.detach('files', local);
		await panels.waitForWrites();
		expect(windows.map((item) => item.tab)).toEqual(['changes', 'files']);
		expect(panels.state().windows).toEqual(['files', 'changes']);
		expect(saved.at(-1)?.detached).toEqual(['files', 'changes']);
		expect(toMain.filter(([channel]) => channel === 'panel:windows').at(-1)?.[1]).toEqual([
			'files',
			'changes',
		]);
		windows[0]!.focused = false;
		windows[0]!.visible = false;
		await panels.detach('changes', local);
		expect(windows).toHaveLength(2);
		expect(windows[0]!.visible && windows[0]!.focused).toBe(true);
		// A window is a client that takes every broadcast, as the main window does, but none of the main window's own requests.
		const client = clientOf(windows[0]!);
		expect(client).toMatchObject({ id: 'panel:changes', local: false, events: 'all' });
		expect(panels.isPanel(client)).toBe(true);
		clients.broadcast('appearance:changed', { theme: 'dark' });
		clients.broadcast('surface:flush', { id: 1, drafts: true });
		expect(windows[0]!.sentOn('appearance:changed')).toHaveLength(1);
		expect(windows[0]!.sentOn('surface:flush')).toHaveLength(0);
		expect(windows[1]!.sentOn('panel:windows').at(-1)).toEqual(['files', 'changes']);
	});
	it('a remote window and a device cannot open or move tabs', async () => {
		const { panels, windows, remote } = setup();
		await panels.detach('prs', remote);
		expect(windows).toHaveLength(0);
	});
	it('return and the OS close both put the tab back and persist', async () => {
		const { panels, windows, saved, local, clientOf, clients } = setup();
		await panels.detach('files', local);
		await panels.detach('prs', local);
		const filesClient = clientOf(windows[0]!);
		await panels.attach('files', filesClient);
		await panels.waitForWrites();
		expect(windows[0]!.destroyed).toBe(true);
		expect(panels.state().windows).toEqual(['prs']);
		expect(saved.at(-1)?.detached).toEqual(['prs']);
		expect(clients.list().some((client) => client.id === 'panel:files')).toBe(false);
		windows[1]!.close();
		await panels.waitForWrites();
		expect(panels.state().windows).toEqual([]);
		expect(saved.at(-1)?.detached).toEqual([]);
		// The closing window's bounds are kept for the next time.
		expect(saved.at(-1)?.bounds.prs).toMatchObject({ width: 1000, maximized: false });
	});
	it('the main window closing keeps the tabs out; restore reopens them', async () => {
		const { panels, windows, saved, local, main } = setup();
		await panels.detach('files', local);
		await panels.detach('changes', local);
		panels.closeAll();
		main.destroyed = true;
		await panels.waitForWrites();
		expect(windows.every((item) => item.destroyed)).toBe(true);
		expect(panels.state().windows).toEqual(['files', 'changes']);
		expect(saved.at(-1)?.detached).toEqual(['files', 'changes']);
		main.destroyed = false;
		await panels.restore();
		expect(windows.slice(2).map((item) => item.tab)).toEqual(['files', 'changes']);
		// Restored without taking the main window's focus.
		windows[2]!.emit('ready-to-show');
		expect(windows[2]!.visible && !windows[2]!.focused).toBe(true);
	});
	describe('unsaved files of the window (spec/task-window#detached-panel «Unsaved changes on close»)', () => {
		const unsavedSetup = (answer: boolean, quitting = () => false) => {
			let dirty = ['src/a.ts'];
			const asked: string[][] = [],
				stopQuit = vi.fn();
			const env = setup({
				quitting,
				unsaved: {
					paths: (client) => (client.id === 'panel:files' ? dirty : []),
					confirmDiscard: (_window, paths) => {
						asked.push(paths);
						return answer;
					},
					discard: () => {
						dirty = [];
					},
					stopQuit,
				},
			});
			return { ...env, asked, stopQuit, dirty: () => dirty };
		};
		it('Keep editing keeps the window and its tab out', async () => {
			const { panels, windows, local, asked, dirty } = unsavedSetup(false);
			await panels.detach('files', local);
			await panels.attach('files', local);
			expect(asked).toEqual([['src/a.ts']]);
			expect(windows[0]!.destroyed).toBe(false);
			expect(panels.state().windows).toEqual(['files']);
			expect(dirty()).toEqual(['src/a.ts']);
		});
		it('Discard changes drops the buffers and returns the tab', async () => {
			const { panels, windows, local, dirty } = unsavedSetup(true);
			await panels.detach('files', local);
			windows[0]!.close();
			expect(windows[0]!.destroyed).toBe(true);
			expect(dirty()).toEqual([]);
			expect(panels.state().windows).toEqual([]);
		});
		it('Keep editing during a quit stops the quit', async () => {
			const { panels, windows, local, stopQuit } = unsavedSetup(false, () => true);
			await panels.detach('files', local);
			windows[0]!.close();
			expect(windows[0]!.destroyed).toBe(false);
			expect(stopQuit).toHaveBeenCalledOnce();
		});
		it('Keep editing during a quit opens again the windows the quit already closed', async () => {
			let quitting = false;
			const { panels, windows, local, stopQuit } = unsavedSetup(false, () => quitting);
			await panels.detach('changes', local);
			await panels.detach('files', local);
			quitting = true;
			// The quit closes Changes first (it stays out), then Files asks and the person keeps editing.
			windows[0]!.close();
			expect(windows[0]!.destroyed).toBe(true);
			expect(panels.state().windows).toEqual(['files', 'changes']);
			windows[1]!.close();
			await panels.waitForWrites();
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(stopQuit).toHaveBeenCalledOnce();
			expect(windows[1]!.destroyed).toBe(false);
			expect(windows.map((item) => item.tab)).toEqual(['changes', 'files', 'changes']);
			expect(windows[2]!.destroyed).toBe(false);
			expect(panels.state().windows).toEqual(['files', 'changes']);
		});
		it('closing with the main window does not ask again', async () => {
			const { panels, windows, local, asked, dirty } = unsavedSetup(false);
			await panels.detach('files', local);
			panels.closeAll();
			expect(asked).toEqual([]);
			expect(windows[0]!.destroyed).toBe(true);
			expect(dirty()).toEqual([]);
		});
	});
	it('a quit keeps the tabs out', async () => {
		let quitting = false;
		const { panels, windows, local } = setup({ quitting: () => quitting });
		await panels.detach('prs', local);
		quitting = true;
		windows[0]!.close();
		expect(panels.state().windows).toEqual(['prs']);
	});
	it('showing a tab that is out without a window opens its window again; a tab that is not out shows nothing', async () => {
		let quitting = false;
		const { panels, windows, local, remote, main } = setup({ quitting: () => quitting });
		await panels.detach('changes', local);
		// A quit closed the window and was then stopped: the tab is still out, with no window.
		quitting = true;
		windows[0]!.close();
		quitting = false;
		expect(windows[0]!.destroyed).toBe(true);
		expect(panels.state().windows).toEqual(['changes']);
		expect(panels.show('changes', remote)).toBe(false);
		main.destroyed = true;
		expect(panels.show('changes', local)).toBe(false);
		main.destroyed = false;
		expect(windows).toHaveLength(1);
		expect(panels.show('changes', local)).toBe(true);
		expect(windows.map((item) => item.tab)).toEqual(['changes', 'changes']);
		windows[1]!.emit('ready-to-show');
		expect(windows[1]!.visible && windows[1]!.focused).toBe(true);
		expect(panels.show('prs', local)).toBe(false);
		expect(windows).toHaveLength(2);
	});
	it('passes the main window’s answer to an action on to the separate windows only from the main window', async () => {
		const { panels, windows, local, remote, toMain, clientOf } = setup();
		await panels.detach('changes', local);
		await panels.detach('files', local);
		const result = { reply: 'r1', ok: true };
		expect(panels.result(result, remote)).toBe(false);
		expect(panels.result(result, clientOf(windows[0]!))).toBe(false);
		expect(windows.flatMap((item) => item.sentOn('panel:result-changed'))).toEqual([]);
		expect(panels.result(result, local)).toBe(true);
		expect(windows[0]!.sentOn('panel:result-changed')).toEqual([result]);
		expect(windows[1]!.sentOn('panel:result-changed')).toEqual([result]);
		expect(toMain.filter(([channel]) => channel === 'panel:result-changed')).toEqual([]);
	});
	it('restores the saved tabs and bounds onto a connected display; a lost display sends a window to the primary', async () => {
		const { panels, windows } = setup({
			panels: {
				detached: ['files', 'prs'],
				bounds: {
					files: { x: 2000, y: 40, width: 500, height: 700, maximized: false },
					prs: { x: 5000, y: 40, width: 200, height: 300, maximized: true },
				},
			},
		});
		await panels.restore();
		expect(windows.map((item) => item.tab)).toEqual(['files', 'prs']);
		expect(windows[0]!.bounds).toEqual({
			x: 2000,
			y: 40,
			width: 500,
			height: 700,
			maximized: false,
		});
		// Off every display: centred on the primary, at least the minimum size.
		expect(windows[1]!.bounds).toEqual({
			x: (1920 - 320) / 2,
			y: (1080 - 360) / 2,
			width: 320,
			height: 360,
			maximized: true,
		});
		windows[1]!.emit('ready-to-show');
		expect(windows[1]!.maximized).toBe(true);
	});
	it('a new window opens beside the main window and saves its bounds as it moves', async () => {
		vi.useFakeTimers();
		try {
			const { panels, windows, saved, local } = setup();
			await panels.detach('files', local);
			// Files opens wide for its editor and, without room on the right, over the main window's right edge.
			expect(windows[0]!.bounds).toEqual({ x: 272, y: 100, width: 1000, height: 760 });
			windows[0]!.bounds = { x: 300, y: 200, width: 500, height: 600 };
			windows[0]!.emit('move');
			windows[0]!.emit('resize');
			await vi.runAllTimersAsync();
			await panels.waitForWrites();
			expect(saved.at(-1)?.bounds.files).toEqual({
				x: 300,
				y: 200,
				width: 500,
				height: 600,
				maximized: false,
			});
		} finally {
			vi.useRealTimers();
		}
	});
	it('takes the place and the data only from the main window and never rolls them back', async () => {
		const { panels, windows, local, remote, clientOf } = setup();
		await panels.detach('changes', local);
		const panel = clientOf(windows[0]!);
		expect(panels.setPlace(place(1), panel)).toBe(false);
		expect(panels.setPlace(place(1), remote)).toBe(false);
		expect(panels.setFeed({ generation: 1 }, panel)).toBe(false);
		expect(panels.state().place).toBeNull();
		expect(panels.setPlace(place(2), local)).toBe(true);
		expect(panels.setFeed({ generation: 2, changes: 'a' }, local)).toBe(true);
		expect(windows[0]!.sentOn('panel:place-changed')).toEqual([place(2)]);
		expect(windows[0]!.sentOn('panel:feed-changed')).toEqual([{ generation: 2, changes: 'a' }]);
		// An older place or data never replaces a newer one.
		expect(panels.setPlace(place(1, 'task-0'), local)).toBe(false);
		expect(panels.setFeed({ generation: 1 }, local)).toBe(false);
		expect(panels.state()).toMatchObject({
			place: place(2),
			feed: { generation: 2, changes: 'a' },
		});
		// A new place leaves the previous place's data behind; data of an older place is dropped.
		expect(panels.setPlace(place(3, 'task-2'), local)).toBe(true);
		expect(panels.state().feed).toBeNull();
		expect(panels.setFeed({ generation: 2 }, local)).toBe(false);
		expect(panels.setFeed({ generation: 3, changes: 'b' }, local)).toBe(true);
		expect(panels.setFeed({ generation: 3, changes: 'c' }, local)).toBe(true);
		expect(panels.state()).toMatchObject({ place: place(3, 'task-2'), feed: { changes: 'c' } });
	});
	it('takes actions only from a separate window and raises the main window only for a dialog', async () => {
		const { panels, windows, local, remote, main, toMain, clientOf } = setup();
		await panels.detach('prs', local);
		const panel = clientOf(windows[0]!);
		expect(panels.action(envelope('openPRFile'), local)).toBe(false);
		expect(panels.action(envelope('openPRFile'), remote)).toBe(false);
		expect(toMain.filter(([channel]) => channel === 'panel:act')).toHaveLength(0);
		expect(panels.action(envelope('openPRFile'), panel)).toBe(true);
		expect(toMain.filter(([channel]) => channel === 'panel:act').at(-1)?.[1]).toEqual(
			envelope('openPRFile')
		);
		expect(main.raised).toBe(0);
		expect(panels.action(envelope('prReview'), panel)).toBe(true);
		expect(main.raised).toBe(0);
		expect(panels.action(envelope('openCommit'), panel)).toBe(true);
		expect(main.raised).toBe(1);
	});
	it('names the focused separate window for the menu bar', async () => {
		const { panels, windows, local } = setup();
		await panels.detach('files', local);
		expect(panels.focused()).toBeNull();
		windows[0]!.focused = true;
		expect(panels.focused()).toMatchObject({ tab: 'files' });
		windows[0]!.focused = false;
		expect(panels.focused()).toBeNull();
	});
	describe('a closed window lets go of what it held (spec/task-window#detached-panel «Unsaved changes on close»)', () => {
		it('a window closed by the person, by Return or with the main window releases its client once', async () => {
			const released = vi.fn<(client: Client) => void>();
			const { panels, windows, local, clientOf } = setup({ released });
			await panels.detach('files', local);
			await panels.detach('changes', local);
			await panels.detach('prs', local);
			const [files, changes, prs] = windows;
			expect(released).not.toHaveBeenCalled();
			const filesClient = clientOf(files!);
			files!.close();
			expect(released).toHaveBeenCalledTimes(1);
			expect(released).toHaveBeenLastCalledWith(filesClient);
			expect(released.mock.calls[0]![0]).toMatchObject({ id: 'panel:files' });
			await panels.attach('changes', clientOf(changes!));
			expect(released).toHaveBeenCalledTimes(2);
			expect(released.mock.calls[1]![0]).toMatchObject({ id: 'panel:changes' });
			panels.closeAll();
			expect(released).toHaveBeenCalledTimes(3);
			expect(released.mock.calls[2]![0]).toMatchObject({ id: 'panel:prs' });
			expect(prs!.destroyed).toBe(true);
			// A window already gone is not released again.
			files!.emit('closed');
			expect(released).toHaveBeenCalledTimes(3);
		});
		it('a window closed by a quit releases its client too', async () => {
			let quitting = false;
			const released = vi.fn<(client: Client) => void>();
			const { panels, windows, local } = setup({ released, quitting: () => quitting });
			await panels.detach('files', local);
			quitting = true;
			windows[0]!.close();
			expect(released).toHaveBeenCalledOnce();
			expect(panels.state().windows).toEqual(['files']);
		});
		it('Keep editing releases nothing; Discard changes drops the buffers before the files go', async () => {
			const order: string[] = [];
			let answer = false;
			const { panels, windows, local } = setup({
				released: (client) => order.push(`released ${client.id}`),
				unsaved: {
					paths: () => (order.includes('discard') ? [] : ['src/a.ts']),
					confirmDiscard: () => answer,
					discard: (client) => {
						order.push('discard');
						expect(client.id).toBe('panel:files');
					},
					stopQuit: () => {},
				},
			});
			await panels.detach('files', local);
			windows[0]!.close();
			expect(windows[0]!.destroyed).toBe(false);
			expect(order).toEqual([]);
			answer = true;
			windows[0]!.close();
			expect(order).toEqual(['discard', 'released panel:files']);
		});
	});
	it('a file for the main window’s editor and a claim do not raise it; the dialogs of a pull request and the quick task do', async () => {
		const { panels, windows, local, main, clientOf } = setup();
		await panels.detach('prs', local);
		const panel = clientOf(windows[0]!);
		for (const kind of ['editFile', 'claimFile', 'editorFiles']) {
			expect(panels.action(envelope(kind), panel)).toBe(true);
			expect(main.raised, kind).toBe(0);
		}
		let raised = 0;
		for (const kind of ['openReview', 'reviewLaunch', 'quickTask']) {
			expect(panels.action(envelope(kind), panel)).toBe(true);
			expect(main.raised, kind).toBe(++raised);
		}
	});
});
