import {
	BrowserWindow,
	ipcMain,
	session,
	type IpcMainEvent,
	type IpcMainInvokeEvent,
} from 'electron';
import {
	isVoiceWindowSignal,
	voiceLimits,
	type VoiceWindowControl,
	type VoiceWindowSignal,
} from '@brigadir/core';
import { isTrustedSender } from './trusted-sender';

/** spec/voice#voice-microphone: the voice window's own session; only it may open the microphone, and only for sound. */
export const voicePartition = 'voice';
/** The permission handler of that session: `media` with audio only, from our page. */
export function voicePermission(
	permission: string,
	mediaTypes: readonly string[] | undefined,
	url: string,
	trusted: (url: string) => boolean
): boolean {
	return (
		permission === 'media' &&
		trusted(url) &&
		(mediaTypes === undefined ||
			(mediaTypes.length > 0 && mediaTypes.every((type) => type === 'audio')))
	);
}
export type VoiceWindowOptions = {
	preload: string;
	/** The page: a file in the package, or the dev server's address. */
	page: { file: string } | { url: string };
	entry: string;
	development: boolean;
	signal(signal: VoiceWindowSignal): void;
	offer(sdp: string): Promise<string>;
};
/**
 * spec/voice#voice-transport: the hidden window that holds the microphone and the peer. Created for a session (or to list the
 * microphones), never shown, never focusable; its calls are accepted only from its own page.
 */
export class VoiceWindow {
	private window: BrowserWindow | null = null;
	private ready = false;
	private queue: VoiceWindowControl[] = [];
	private listing: { resolve(inputs: { id: string; label: string }[]): void }[] = [];
	private configured = false;
	constructor(private options: VoiceWindowOptions) {
		ipcMain.on('voice-window:signal', (event, value: unknown) => {
			if (!this.owns(event) || !isVoiceWindowSignal(value)) return;
			if (value.kind === 'devices') {
				for (const waiting of this.listing.splice(0)) waiting.resolve(value.inputs);
				return;
			}
			options.signal(value);
		});
		ipcMain.handle('voice-window:offer', (event, sdp: unknown) => {
			if (!this.owns(event) || typeof sdp !== 'string' || !sdp || sdp.length > voiceLimits.sdp)
				throw new Error('Invalid IPC request');
			return options.offer(sdp);
		});
	}
	private owns(event: IpcMainEvent | IpcMainInvokeEvent) {
		const window = this.window;
		return Boolean(
			window &&
			!window.isDestroyed() &&
			isTrustedSender(event, window.webContents, this.options.entry, this.options.development)
		);
	}
	private trusted = (url: string) => {
		try {
			const actual = new URL(url),
				expected = new URL(this.options.entry);
			return this.options.development
				? actual.origin === expected.origin && actual.pathname === expected.pathname
				: actual.protocol === expected.protocol && actual.pathname === expected.pathname;
		} catch {
			return false;
		}
	};
	private configure() {
		if (this.configured) return;
		this.configured = true;
		const voice = session.fromPartition(voicePartition);
		voice.setPermissionRequestHandler((_contents, permission, callback, details) =>
			callback(
				voicePermission(
					permission,
					'mediaTypes' in details ? details.mediaTypes : undefined,
					details.requestingUrl,
					this.trusted
				)
			)
		);
		voice.setPermissionCheckHandler(
			(_contents, permission, origin, details) =>
				permission === 'media' &&
				(details.mediaType === undefined || details.mediaType === 'audio') &&
				this.trusted(details.requestingUrl ?? origin)
		);
		voice.setDevicePermissionHandler(() => false);
	}
	get open() {
		return Boolean(this.window && !this.window.isDestroyed());
	}
	/** The window exists and its page is loading; controls sent before it loads wait. */
	ensure() {
		if (this.open) return;
		this.configure();
		this.ready = false;
		const window = new BrowserWindow({
			show: false,
			focusable: false,
			skipTaskbar: true,
			width: 120,
			height: 80,
			title: 'Brigadir voice',
			webPreferences: {
				preload: this.options.preload,
				partition: voicePartition,
				contextIsolation: true,
				nodeIntegration: false,
				sandbox: true,
				backgroundThrottling: false,
				autoplayPolicy: 'no-user-gesture-required',
				spellcheck: false,
			},
		});
		this.window = window;
		window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
		window.webContents.on('will-navigate', (event) => event.preventDefault());
		window.webContents.once('did-finish-load', () => {
			if (this.window !== window) return;
			this.ready = true;
			for (const control of this.queue.splice(0))
				window.webContents.send('voice-window:control', control);
		});
		window.webContents.on('render-process-gone', () => {
			if (this.window !== window) return;
			this.window = null;
			this.queue = [];
			this.options.signal({ kind: 'failed', problem: 'connection', message: 'voice window gone' });
		});
		window.on('closed', () => {
			if (this.window === window) this.window = null;
		});
		const page = this.options.page;
		if ('url' in page) void window.loadURL(page.url);
		else void window.loadFile(page.file);
	}
	control(control: VoiceWindowControl) {
		if (!this.open) {
			if (control.kind === 'stop') return;
			this.ensure();
		}
		if (this.ready) this.window!.webContents.send('voice-window:control', control);
		else this.queue.push(control);
	}
	close() {
		const window = this.window;
		this.window = null;
		this.queue = [];
		this.ready = false;
		for (const waiting of this.listing.splice(0)) waiting.resolve([]);
		if (window && !window.isDestroyed()) window.destroy();
	}
	/** spec/voice#voice-module: the system's audio inputs, read in the voice window's session. `holds` — a session holds the window, so it stays. */
	devices(holds: () => boolean): Promise<{ id: string; label: string }[]> {
		return new Promise((resolve) => {
			const timer = setTimeout(() => finish([]), 3_000);
			const finish = (inputs: { id: string; label: string }[]) => {
				clearTimeout(timer);
				const index = this.listing.indexOf(waiting);
				if (index >= 0) this.listing.splice(index, 1);
				if (!holds() && !this.listing.length) this.close();
				resolve(inputs);
			};
			const waiting = { resolve: finish };
			this.listing.push(waiting);
			this.control({ kind: 'devices' });
		});
	}
}
