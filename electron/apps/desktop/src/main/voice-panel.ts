import { BrowserWindow, screen } from 'electron';
import type { Client } from './clients';
import { isTrustedSender } from './trusted-sender';

export type VoicePanelOptions = {
	preload: string;
	page: { file: string } | { url: string };
	entry: string;
	development: boolean;
	/** The panel's page is a client of main: it reads the voice state and the appearance and sends the strip's buttons. */
	addClient(client: Client): () => void;
};
/**
 * spec/voice#voice-strip-background: the panel on the screen while Brigadir is behind other apps — over other windows and on every
 * Space, on the display that has the pointer, centred 24 px over the bottom of its work area. It never takes the focus and is in no
 * window list; a click on it does not activate the app.
 */
export class VoicePanel {
	private window: BrowserWindow | null = null;
	private removeClient: (() => void) | null = null;
	private size = { width: 0, height: 0 };
	private wanted = false;
	private display: Electron.Display | null = null;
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
			width: 520,
			height: 120,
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
			this.removeClient?.();
			this.removeClient = null;
		});
		const contents = window.webContents;
		this.removeClient = this.options.addClient({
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
		});
		const page = this.options.page;
		if ('url' in page) void window.loadURL(page.url);
		else void window.loadFile(page.file);
		this.window = window;
		return window;
	}
	/** The page's size: the panel hugs it and stands over the bottom of the work area. */
	resize(width: number, height: number) {
		this.size = { width: Math.ceil(width), height: Math.ceil(height) };
		this.place();
	}
	private place() {
		const window = this.window;
		if (!window || window.isDestroyed() || !this.size.width || !this.size.height) return;
		const area = (this.display ?? screen.getPrimaryDisplay()).workArea;
		window.setBounds({
			x: Math.round(area.x + (area.width - this.size.width) / 2),
			y: Math.round(area.y + area.height - this.size.height),
			width: this.size.width,
			height: this.size.height,
		});
		if (this.wanted && !window.isVisible()) window.showInactive();
	}
	show() {
		if (this.wanted && this.window && !this.window.isDestroyed()) return;
		this.wanted = true;
		this.display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
		const window = this.window && !this.window.isDestroyed() ? this.window : this.create();
		if (this.size.width) this.place();
		else window.once('ready-to-show', () => this.place());
	}
	hide() {
		this.wanted = false;
		const window = this.window;
		if (window && !window.isDestroyed() && window.isVisible()) window.hide();
	}
	close() {
		this.wanted = false;
		const window = this.window;
		this.window = null;
		this.removeClient?.();
		this.removeClient = null;
		if (window && !window.isDestroyed()) window.destroy();
	}
}
