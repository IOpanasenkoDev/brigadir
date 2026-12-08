import { BrowserWindow, screen } from 'electron';
import type { VoicePanelDrag, VoicePanelLayout, VoiceScreenPlace } from '@brigadir/core';
import type { Client } from './clients';
import { isTrustedSender } from './trusted-sender';

export type VoicePanelOptions = {
	preload: string;
	page: { file: string } | { url: string };
	entry: string;
	development: boolean;
	/** The panel's page is a client of main: it reads the voice state and the appearance and sends the popover's buttons. */
	addClient(client: Client): () => void;
	/** spec/voice#voice-strip-background: the kept places, display id → the circle's centre in its work area. */
	places(): Record<string, VoiceScreenPlace>;
	/** The circle was dropped on this display. */
	keep(display: string, place: VoiceScreenPlace): void;
};
type Point = { x: number; y: number };
type Box = Point & { width: number; height: number };
/** The circle's diameter, the room its and the popover's shadows need, the popover's distance from it, the default lift over the bottom. */
const circle = 44,
	room = 24,
	gap = 8,
	lift = 24;
/** spec/voice#voice-strip-background: a display with no kept place — centred, 24 px over the bottom of its work area. */
function defaultCentre(area: Electron.Rectangle): Point {
	return { x: area.x + area.width / 2, y: area.y + area.height - lift - circle / 2 };
}
/** The circle stays whole inside the work area. */
function clampCentre(centre: Point, area: Electron.Rectangle): Point {
	const half = circle / 2;
	return {
		x: Math.min(Math.max(centre.x, area.x + half), area.x + area.width - half),
		y: Math.min(Math.max(centre.y, area.y + half), area.y + area.height - half),
	};
}
/**
 * spec/voice#voice-strip-background: the popover over the circle when there is room above it, otherwise under it; centred on the circle
 * and kept inside the work area.
 */
export function popoverBox(
	centre: Point,
	size: { width: number; height: number },
	area: Electron.Rectangle
): Box & { side: 'top' | 'bottom' } {
	const top = centre.y - circle / 2 - gap - size.height,
		bottom = centre.y + circle / 2 + gap,
		above = top >= area.y,
		below = bottom + size.height <= area.y + area.height;
	const side =
		above || (!below && centre.y - area.y > area.y + area.height - centre.y) ? 'top' : 'bottom';
	const y = Math.min(
		Math.max(side === 'top' ? top : bottom, area.y),
		area.y + area.height - size.height
	);
	const x = Math.min(Math.max(centre.x - size.width / 2, area.x), area.x + area.width - size.width);
	return { x, y, width: size.width, height: size.height, side };
}
/**
 * spec/voice#voice-strip-background: the panel on the screen while Brigadir is behind other apps — the tile as a 44 px glass circle and,
 * when open, its popover; over other windows and on every Space. It never takes the focus and is in no window list; a click on it does
 * not activate the app. The person drags the circle; where it is dropped is kept per display.
 */
export class VoicePanel {
	private window: BrowserWindow | null = null;
	private removeClient: (() => void) | null = null;
	private client: Client | null = null;
	private wanted = false;
	private display: Electron.Display | null = null;
	/** The circle's centre on the screen. */
	private centre: Point | null = null;
	private popover: { width: number; height: number } | null = null;
	/** A drag: where the circle's centre was when the press began. */
	private origin: Point | null = null;
	private fresh = false;
	private last: VoicePanelLayout | null = null;
	constructor(private options: VoicePanelOptions) {}
	private create() {
		const window = new BrowserWindow({
			show: false,
			frame: false,
			transparent: true,
			hasShadow: false,
			resizable: false,
			movable: false,
			minimizable: false,
			maximizable: false,
			fullscreenable: false,
			focusable: false,
			skipTaskbar: true,
			alwaysOnTop: true,
			width: circle + 2 * room,
			height: circle + 2 * room,
			title: 'Brigadir voice',
			...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
			webPreferences: {
				preload: this.options.preload,
				contextIsolation: true,
				nodeIntegration: false,
				sandbox: true,
				backgroundThrottling: false,
				spellcheck: false,
			},
		});
		window.setAlwaysOnTop(true, 'floating');
		window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
		window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
		window.webContents.on('will-navigate', (event) => event.preventDefault());
		window.webContents.session.setPermissionRequestHandler((_contents, _permission, callback) =>
			callback(false)
		);
		window.on('closed', () => {
			if (this.window !== window) return;
			this.window = null;
			this.client = null;
			this.removeClient?.();
			this.removeClient = null;
		});
		const contents = window.webContents;
		const client: Client = {
			id: 'voice-panel',
			local: false,
			events: 'client',
			send: (channel, value) => {
				if (window.isDestroyed()) return false;
				contents.send(channel, value);
				return true;
			},
			owns: (event) =>
				!window.isDestroyed() &&
				isTrustedSender(event, contents, this.options.entry, this.options.development),
			window: () => null,
		};
		this.client = client;
		this.removeClient = this.options.addClient(client);
		// The page loads after the first layout: it gets the current one, and the panel shows once the page can draw.
		contents.on('did-finish-load', () => {
			if (this.window !== window) return;
			this.fresh = true;
			this.layout();
			if (this.wanted && !window.isVisible()) window.showInactive();
		});
		const page = this.options.page;
		if ('url' in page) void window.loadURL(page.url);
		else void window.loadFile(page.file);
		this.window = window;
		return window;
	}
	/** The circle's place on its display: the kept one, else the default. */
	private place(display: Electron.Display): Point {
		const area = display.workArea,
			kept = this.options.places()[String(display.id)];
		return kept
			? clampCentre({ x: area.x + kept.x * area.width, y: area.y + kept.y * area.height }, area)
			: defaultCentre(area);
	}
	/** Main lays the panel out: the window hugs the circle and the open popover with room for their shadows. */
	private layout() {
		const window = this.window,
			display = this.display,
			centre = this.centre;
		if (!window || window.isDestroyed() || !display || !centre) return;
		const area = display.workArea;
		const boxes: Box[] = [
			{ x: centre.x - circle / 2, y: centre.y - circle / 2, width: circle, height: circle },
		];
		const pop = this.popover ? popoverBox(centre, this.popover, area) : null;
		if (pop) boxes.push(pop);
		const left = Math.floor(Math.min(...boxes.map((box) => box.x)) - room),
			top = Math.floor(Math.min(...boxes.map((box) => box.y)) - room),
			right = Math.ceil(Math.max(...boxes.map((box) => box.x + box.width)) + room),
			bottom = Math.ceil(Math.max(...boxes.map((box) => box.y + box.height)) + room);
		window.setBounds({ x: left, y: top, width: right - left, height: bottom - top });
		const layout: VoicePanelLayout = {
			circle: { x: Math.round(boxes[0]!.x - left), y: Math.round(boxes[0]!.y - top) },
			popover: pop
				? { x: Math.round(pop.x - left), y: Math.round(pop.y - top), side: pop.side }
				: null,
			fresh: this.fresh,
		};
		this.fresh = false;
		if (JSON.stringify(layout) === JSON.stringify(this.last)) return;
		this.last = layout;
		this.client?.send('voice:panel-layout', layout);
	}
	/** The page's open popover and its size; null — closed. */
	setPopover(size: { width: number; height: number } | null) {
		this.popover = size ? { width: Math.ceil(size.width), height: Math.ceil(size.height) } : null;
		this.layout();
	}
	/**
	 * spec/voice#voice-strip-background: the circle follows the pointer inside the work area of the display it is over; dropped, its place is
	 * kept for that display.
	 */
	drag(phase: VoicePanelDrag, dx: number, dy: number) {
		if (!this.centre || !this.window || this.window.isDestroyed()) return;
		this.origin ??= this.centre;
		const wanted = { x: this.origin.x + dx, y: this.origin.y + dy };
		const display = screen.getDisplayNearestPoint({
			x: Math.round(wanted.x),
			y: Math.round(wanted.y),
		});
		this.display = display;
		this.centre = clampCentre(wanted, display.workArea);
		this.popover = null;
		this.layout();
		if (phase !== 'end') return;
		this.origin = null;
		const area = display.workArea;
		this.options.keep(String(display.id), {
			x: Math.min(1, Math.max(0, (this.centre.x - area.x) / area.width)),
			y: Math.min(1, Math.max(0, (this.centre.y - area.y) / area.height)),
		});
	}
	show() {
		if (this.wanted && this.window && !this.window.isDestroyed()) return;
		this.wanted = true;
		this.origin = null;
		this.popover = null;
		this.display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
		this.centre = this.place(this.display);
		const existing = this.window && !this.window.isDestroyed() ? this.window : null;
		if (!existing) {
			this.create();
			return;
		}
		this.fresh = true;
		this.last = null;
		this.layout();
		existing.showInactive();
	}
	hide() {
		this.wanted = false;
		this.origin = null;
		const window = this.window;
		if (window && !window.isDestroyed() && window.isVisible()) window.hide();
	}
	close() {
		this.wanted = false;
		const window = this.window;
		this.window = null;
		this.client = null;
		this.removeClient?.();
		this.removeClient = null;
		if (window && !window.isDestroyed()) window.destroy();
	}
}
