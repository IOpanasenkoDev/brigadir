import {
	fitWindowBounds,
	panelDialogActions,
	panelTabs,
	panelWindowMinimum,
	readPanelWindowsLayout,
	type DisplayArea,
	type IpcSubscribeChannel,
	type PanelActionEnvelope,
	type PanelActionResult,
	type PanelFeed,
	type PanelPlace,
	type PanelState,
	type PanelTab,
	type PanelWindowsLayout,
	type WindowBounds,
} from '@brigadir/core';
import type { BrowserWindow } from 'electron';
import type { Client } from './clients';
import type { ReadEvent } from './trusted-sender';

type Rect = { x: number; y: number; width: number; height: number };
/** What this module needs of a BrowserWindow; tests give a plain object. */
export interface PanelWindowHandle {
	isDestroyed(): boolean;
	isFocused(): boolean;
	isFullScreen(): boolean;
	isMinimized(): boolean;
	isMaximized(): boolean;
	getNormalBounds(): Rect;
	show(): void;
	showInactive(): void;
	focus(): void;
	maximize(): void;
	close(): void;
	on(
		event: 'close' | 'closed' | 'resize' | 'move' | 'focus' | 'blur',
		listener: (event?: { preventDefault(): void }) => void
	): void;
	once(event: 'ready-to-show', listener: () => void): void;
	webContents: { send(channel: string, value: unknown): void };
}
/** The main window as this module sees it: where a new panel window opens beside, what a dialog action raises. */
export interface MainWindowHandle {
	isDestroyed(): boolean;
	getBounds(): Rect;
	show(): void;
	focus(): void;
}
export type PanelWindowsOptions = {
	/** A new window for the tab: the main window's preload, page, frame and protections, `--brigadir-panel=<tab>`, minimum `panelWindowMinimum`. */
	create(tab: PanelTab, bounds: Rect): PanelWindowHandle;
	/** Whether an IPC call came from this window's top frame on the entry URL (spec/architecture-and-platform#ipc-boundary). */
	trusted(event: ReadEvent, window: PanelWindowHandle): boolean;
	screen: {
		displays(): DisplayArea[];
		primary(): DisplayArea;
		/** The work area of the display nearest to the rectangle. */
		nearest(bounds: Rect): DisplayArea;
	};
	mainWindow(): MainWindowHandle | null;
	/** Sends to the main window's renderer. */
	sendMain(channel: IpcSubscribeChannel, value: unknown): void;
	layout: {
		readPanels(): Promise<PanelWindowsLayout>;
		savePanels(panels: PanelWindowsLayout): Promise<unknown>;
	};
	addClient(client: Client): () => void;
	/** The app is quitting: a window that closes now stays out, to open again after the restart. */
	quitting(): boolean;
	/** A panel window took or lost the focus: the menu bar follows it. */
	focusChanged?(): void;
	/**
	 * spec/task-window#detached-panel «Unsaved changes on close»: the paths of the window's unsaved buffers, the question over it
	 * (true — discard), dropping them, and a quit stopped by «Keep editing». Without them a window closes without asking.
	 */
	unsaved?: {
		paths(client: Client): string[];
		confirmDiscard(window: PanelWindowHandle, paths: string[]): boolean;
		discard(client: Client): void;
		stopQuit(): void;
	};
	/**
	 * spec/task-window#detached-panel «Unsaved changes on close»: the window closed (by the person, a return, the main window or a quit) — what it held
	 * for its client goes: the leases of the files open in its editor, clean ones included, for every task it kept tabs of.
	 */
	released?(client: Client): void;
	/** The wait before a moved or resized window's bounds are written; 500 ms, as the main window's. */
	saveDelay?: number;
};
/**
 * The main window's own requests a panel window never takes: the main window alone writes the surfaces and their buffers, answers the
 * agents' context and changes the route (spec/task-window#detached-panel «One owner»).
 */
const mainOnly = new Set<string>(['surface:flush', 'context:request', 'navigation:route']);
/** Files opens files in its own editor (spec/task-window#detached-panel «Editor of the Files window»), so it starts wider. */
/** spec/task-window#detached-panel: each window opens wide enough for its list and its editor or viewer beside it. */
const defaultSize = (_tab: PanelTab) => ({ width: 1000, height: 760 });
const gap = 8;

type Open = { window: PanelWindowHandle; client: Client; removeClient: () => void };
/**
 * spec/task-window#detached-panel: the panel tabs in windows of their own. One window per tab; which tabs are out and each window's
 * bounds are kept as `panels` of `surface-layout.json`. The main window publishes its place and data here, the separate windows read
 * the last of each when they start and take every next one; their actions go back to the main window.
 */
export class PanelWindows {
	private readonly open = new Map<PanelTab, Open>();
	private detached: PanelTab[] = [];
	private bounds: Partial<Record<PanelTab, WindowBounds>> = {};
	private place: PanelPlace | null = null;
	private feed: PanelFeed | null = null;
	/** Windows closing with the main window: they stay out. */
	private keeping = false;
	private readonly timers = new Map<PanelTab, ReturnType<typeof setTimeout>>();
	private reading: Promise<void> | null = null;
	private saves: Promise<unknown> = Promise.resolve();
	constructor(private readonly options: PanelWindowsOptions) {}
	/** `panels` of `surface-layout.json`, read once on first use. */
	private get loaded() {
		this.reading ??= this.options.layout.readPanels().then(
			(panels) => {
				this.detached = [...panels.detached];
				this.bounds = { ...panels.bounds };
			},
			() => {}
		);
		return this.reading;
	}
	/** Resolves when every write so far has finished. */
	waitForWrites() {
		return this.saves.then(() => {});
	}
	/** Whether the client is one of the separate windows. */
	isPanel(client: Client | null | undefined): boolean {
		return !!client && [...this.open.values()].some((item) => item.client === client);
	}
	/** The main window or a separate one: who may move tabs and read the state. The remote window and a device never. */
	private may(client: Client) {
		return client.local || this.isPanel(client);
	}
	/** The separate window that has the focus, or null. */
	focused(): { tab: PanelTab; client: Client; window: PanelWindowHandle } | null {
		for (const [tab, item] of this.open)
			if (!item.window.isDestroyed() && item.window.isFocused())
				return { tab, client: item.client, window: item.window };
		return null;
	}
	/** What a new window starts from; a remote window gets nothing out. */
	state(client?: Client): PanelState {
		if (client && !this.may(client)) return { windows: [], place: null, feed: null };
		return { windows: [...this.detached], place: this.place, feed: this.feed };
	}
	/** `state` once `panels` is read: the main window asks it before any window is restored. */
	async read(client: Client): Promise<PanelState> {
		await this.loaded;
		return this.state(client);
	}
	async detach(tab: PanelTab, client: Client) {
		if (!this.may(client)) return;
		await this.loaded;
		if (this.show(tab, client)) return;
		this.openWindow(tab, true);
		if (!this.detached.includes(tab))
			this.detached = panelTabs.filter((item) => item === tab || this.detached.includes(item));
		this.persist();
		this.windowsChanged();
	}
	async attach(tab: PanelTab, client: Client) {
		if (!this.may(client)) return;
		await this.loaded;
		const item = this.open.get(tab);
		// Its own `close` puts the tab back in the panel.
		if (item && !item.window.isDestroyed()) item.window.close();
		else this.putBack(tab);
	}
	/** Raises and focuses the tab's window; false when the tab is not out. */
	show(tab: PanelTab, client: Client): boolean {
		if (!this.may(client)) return false;
		const item = this.open.get(tab);
		if (!item || item.window.isDestroyed()) {
			// A tab that is out without a window (closed by a quit that was then stopped) gets its window back.
			if (!this.detached.includes(tab) || !this.options.mainWindow()) return false;
			this.openWindow(tab, true);
			return true;
		}
		item.window.show();
		item.window.focus();
		return true;
	}
	/** spec/task-window#detached-panel «Kept»: the tabs that are out open again with the main window, without taking its focus. */
	async restore() {
		await this.loaded;
		this.keeping = false;
		if (!this.options.mainWindow()) return;
		for (const tab of this.detached) if (!this.open.has(tab)) this.openWindow(tab, false);
	}
	/** The main window closed: its separate windows close too and stay out. */
	closeAll() {
		this.keeping = true;
		for (const item of [...this.open.values()]) if (!item.window.isDestroyed()) item.window.close();
	}
	/** spec/task-window#detached-panel «Stale actions»: only the main window publishes, and an older place never replaces a newer one. */
	setPlace(place: PanelPlace, client: Client): boolean {
		if (!client.local) return false;
		if (this.place && place.generation < this.place.generation) return false;
		this.place = place;
		if (this.feed && this.feed.generation < place.generation) this.feed = null;
		this.sendPanels('panel:place-changed', place);
		return true;
	}
	setFeed(feed: PanelFeed, client: Client): boolean {
		if (!client.local) return false;
		if (this.place && feed.generation < this.place.generation) return false;
		if (this.feed && feed.generation < this.feed.generation) return false;
		this.feed = feed;
		this.sendPanels('panel:feed-changed', feed);
		return true;
	}
	/** A separate window's action goes to the main window; only one that opens a dialog raises it (the dialog is there). */
	action(envelope: PanelActionEnvelope, client: Client): boolean {
		if (!this.isPanel(client)) return false;
		this.options.sendMain('panel:act', envelope);
		if (panelDialogActions.includes(envelope.action.kind)) {
			const main = this.options.mainWindow();
			if (main && !main.isDestroyed()) {
				main.show();
				main.focus();
			}
		}
		return true;
	}
	/** The main window's answer to an action that waits for it; the separate windows match it by `reply`. */
	result(result: PanelActionResult, client: Client): boolean {
		if (!client.local) return false;
		this.sendPanels('panel:result-changed', result);
		return true;
	}
	private openWindow(tab: PanelTab, focus: boolean) {
		const saved = this.bounds[tab];
		const screen = this.options.screen;
		const fitted = saved
			? fitWindowBounds(saved, screen.displays(), screen.primary(), panelWindowMinimum)
			: null;
		const window = this.options.create(tab, fitted ?? this.besideMain(tab));
		const client: Client = {
			id: `panel:${tab}`,
			local: false,
			// The same events as the main window, so its stores (workspace, settings, appearance, sessions) stay current.
			events: 'all',
			send: (channel, value) => {
				if (window.isDestroyed() || mainOnly.has(channel)) return false;
				window.webContents.send(channel, value);
				return true;
			},
			owns: (event) => !window.isDestroyed() && this.options.trusted(event, window),
			window: () => (window.isDestroyed() ? null : (window as unknown as BrowserWindow)),
		};
		const item: Open = { window, client, removeClient: this.options.addClient(client) };
		this.open.set(tab, item);
		window.once('ready-to-show', () => {
			if (window.isDestroyed()) return;
			if (fitted?.maximized) window.maximize();
			if (focus) {
				window.show();
				window.focus();
			} else window.showInactive();
		});
		for (const event of ['resize', 'move'] as const)
			window.on(event, () => this.remember(tab, window));
		window.on('focus', () => this.options.focusChanged?.());
		window.on('blur', () => this.options.focusChanged?.());
		window.on('close', (event) => {
			if (!this.askUnsaved(item, window)) {
				event?.preventDefault();
				return;
			}
			this.remember(tab, window, true);
		});
		window.on('closed', () => {
			clearTimeout(this.timers.get(tab));
			this.timers.delete(tab);
			if (this.open.get(tab) !== item) return;
			this.open.delete(tab);
			item.removeClient();
			this.options.released?.(item.client);
			this.options.focusChanged?.();
			// Closing a window by the person returns its tab; with the main window or the app it stays out.
			if (!this.keeping && !this.options.quitting()) this.putBack(tab);
		});
	}
	/**
	 * Whether the window may close. With the main window it closes as is: the main window's own close asked about every unsaved
	 * buffer already. Otherwise unsaved buffers ask; «Keep editing» keeps the window and, during a quit, the app.
	 */
	private askUnsaved(item: Open, window: PanelWindowHandle): boolean {
		const unsaved = this.options.unsaved;
		if (!unsaved) return true;
		const paths = unsaved.paths(item.client);
		if (!paths.length) return true;
		if (!this.keeping && !unsaved.confirmDiscard(window, paths)) {
			if (this.options.quitting()) {
				unsaved.stopQuit();
				// The quit closed the other separate windows on its way; the app stays, so they open again.
				void this.restore();
			}
			return false;
		}
		unsaved.discard(item.client);
		return true;
	}
	private putBack(tab: PanelTab) {
		if (!this.detached.includes(tab)) return;
		this.detached = this.detached.filter((item) => item !== tab);
		this.persist();
		this.windowsChanged();
	}
	/** A tab's first window: beside the main window on its display, each next tab a step lower. */
	private besideMain(tab: PanelTab): Rect {
		const main = this.options.mainWindow();
		const anchor =
			main && !main.isDestroyed() ? main.getBounds() : { ...this.options.screen.primary() };
		const area = this.options.screen.nearest(anchor);
		const size = defaultSize(tab),
			width = Math.min(size.width, area.width),
			height = Math.min(size.height, area.height);
		const step = panelTabs.indexOf(tab) * 32;
		const right = anchor.x + anchor.width + gap;
		const x =
			right + width <= area.x + area.width
				? right
				: Math.max(area.x, anchor.x + anchor.width - width - gap - step);
		const y = Math.min(Math.max(area.y, anchor.y + step), area.y + area.height - height);
		return { x, y, width, height };
	}
	private remember(tab: PanelTab, window: PanelWindowHandle, now = false) {
		clearTimeout(this.timers.get(tab));
		this.timers.delete(tab);
		const save = () => {
			this.timers.delete(tab);
			if (window.isDestroyed() || window.isFullScreen() || window.isMinimized()) return;
			const bounds = { ...window.getNormalBounds(), maximized: window.isMaximized() };
			if (JSON.stringify(bounds) === JSON.stringify(this.bounds[tab])) return;
			this.bounds = { ...this.bounds, [tab]: bounds };
			this.persist();
		};
		if (now) save();
		else this.timers.set(tab, setTimeout(save, this.options.saveDelay ?? 500));
	}
	private persist() {
		const panels = readPanelWindowsLayout({ detached: this.detached, bounds: this.bounds });
		this.saves = this.saves.then(() => this.options.layout.savePanels(panels)).catch(() => {});
	}
	private windowsChanged() {
		const windows = [...this.detached];
		this.options.sendMain('panel:windows', windows);
		this.sendPanels('panel:windows', windows);
	}
	private sendPanels(channel: IpcSubscribeChannel, value: unknown) {
		for (const item of this.open.values()) item.client.send(channel, value);
	}
}
