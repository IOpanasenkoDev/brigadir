import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Just enough of Electron for the voice window: its IPC, its session's handlers and a window that records what it is told. */
const electron = vi.hoisted(() => {
	type Listener = (...args: unknown[]) => unknown;
	const state = {
		on: new Map<string, Listener>(),
		handle: new Map<string, Listener>(),
		partitions: [] as string[],
		session: {} as Record<string, Listener>,
		windows: [] as FakeWindow[],
	};
	class FakeWindow {
		destroyed = false;
		events = new Map<string, Listener>();
		loaded: string | null = null;
		sent: unknown[] = [];
		webContents = {
			mainFrame: { url: '' },
			handlers: new Map<string, Listener>(),
			setWindowOpenHandler: (_: Listener) => {},
			on: (event: string, listener: Listener) => this.webContents.handlers.set(event, listener),
			once: (event: string, listener: Listener) => this.webContents.handlers.set(event, listener),
			send: (channel: string, value: unknown) => this.sent.push([channel, value]),
		};
		constructor(public options: Record<string, unknown>) {
			state.windows.push(this);
		}
		on(event: string, listener: Listener) {
			this.events.set(event, listener);
		}
		isDestroyed() {
			return this.destroyed;
		}
		destroy() {
			this.destroyed = true;
		}
		loadURL(url: string) {
			this.loaded = url;
			this.webContents.mainFrame.url = url;
			return Promise.resolve();
		}
		loadFile(file: string) {
			this.loaded = file;
			this.webContents.mainFrame.url = `file://${file}`;
			return Promise.resolve();
		}
	}
	return {
		state,
		module: {
			BrowserWindow: FakeWindow,
			ipcMain: {
				on: (channel: string, listener: Listener) => state.on.set(channel, listener),
				handle: (channel: string, listener: Listener) => state.handle.set(channel, listener),
			},
			session: {
				fromPartition: (name: string) => {
					state.partitions.push(name);
					return {
						setPermissionRequestHandler: (listener: Listener) => (state.session.request = listener),
						setPermissionCheckHandler: (listener: Listener) => (state.session.check = listener),
						setDevicePermissionHandler: (listener: Listener) => (state.session.device = listener),
					};
				},
			},
		},
	};
});
vi.mock('electron', () => electron.module);

import { VoiceWindow, voicePartition, voicePermission } from './voice-window';

const PAGE = 'file:///app/out/renderer/voice.html';
const trusted = (url: string) => url === PAGE;

describe('voicePermission (spec/voice#voice-microphone)', () => {
	it('allows the microphone, sound only, to the voice window’s own page', () => {
		expect(voicePermission('media', ['audio'], PAGE, trusted)).toBe(true);
		expect(voicePermission('media', undefined, PAGE, trusted)).toBe(true);
	});
	it('refuses the camera, the screen, any other permission and any other page', () => {
		expect(voicePermission('media', ['video'], PAGE, trusted)).toBe(false);
		expect(voicePermission('media', ['audio', 'video'], PAGE, trusted)).toBe(false);
		expect(voicePermission('media', [], PAGE, trusted)).toBe(false);
		for (const permission of ['notifications', 'clipboard-read', 'display-capture', 'geolocation'])
			expect(voicePermission(permission, ['audio'], PAGE, trusted)).toBe(false);
		expect(voicePermission('media', ['audio'], 'https://evil.example/voice.html', trusted)).toBe(
			false
		);
		expect(
			voicePermission('media', ['audio'], 'file:///app/out/renderer/index.html', trusted)
		).toBe(false);
	});
});

describe('the voice window (spec/voice#voice-transport, #voice-microphone)', () => {
	beforeEach(() => {
		electron.state.on.clear();
		electron.state.handle.clear();
		electron.state.windows.length = 0;
		electron.state.partitions.length = 0;
		electron.state.session = {};
	});
	function make() {
		const signals: unknown[] = [];
		const offers: string[] = [];
		const window = new VoiceWindow({
			preload: '/app/out/preload/voice.cjs',
			page: { file: '/app/out/renderer/voice.html' },
			entry: PAGE,
			development: false,
			signal: (signal) => signals.push(signal),
			offer: async (sdp) => {
				offers.push(sdp);
				return 'v=0 answer';
			},
		});
		return { window, signals, offers };
	}
	const fromPage = (win: (typeof electron.state.windows)[number], url = PAGE) => {
		const frame = win.webContents.mainFrame;
		frame.url = url;
		return { sender: win.webContents, senderFrame: frame };
	};

	it('is hidden, never focusable, sandboxed, in its own session; that session allows the microphone only to its page and no devices', () => {
		const { window } = make();
		window.ensure();
		const [win] = electron.state.windows;
		expect(win!.options).toMatchObject({ show: false, focusable: false, skipTaskbar: true });
		expect(win!.options.webPreferences).toMatchObject({
			partition: voicePartition,
			contextIsolation: true,
			nodeIntegration: false,
			sandbox: true,
		});
		expect(electron.state.partitions).toEqual([voicePartition]);
		const answers: boolean[] = [];
		const request = electron.state.session.request!;
		request(null, 'media', (ok: boolean) => answers.push(ok), {
			mediaTypes: ['audio'],
			requestingUrl: PAGE,
		});
		request(null, 'media', (ok: boolean) => answers.push(ok), {
			mediaTypes: ['video'],
			requestingUrl: PAGE,
		});
		request(null, 'notifications', (ok: boolean) => answers.push(ok), { requestingUrl: PAGE });
		request(null, 'media', (ok: boolean) => answers.push(ok), {
			mediaTypes: ['audio'],
			requestingUrl: 'https://evil.example/',
		});
		expect(answers).toEqual([true, false, false, false]);
		const check = electron.state.session.check!;
		expect(check(null, 'media', 'file://', { mediaType: 'audio', requestingUrl: PAGE })).toBe(true);
		expect(check(null, 'media', 'file://', { mediaType: 'video', requestingUrl: PAGE })).toBe(
			false
		);
		expect(electron.state.session.device!()).toBe(false);
	});
	it('holds controls until its page has loaded; `stop` never opens a closed window', () => {
		const { window } = make();
		window.control({ kind: 'stop' });
		expect(electron.state.windows).toHaveLength(0);
		window.control({ kind: 'start', microphone: 'usb' });
		const [win] = electron.state.windows;
		expect(win!.sent).toEqual([]);
		win!.webContents.handlers.get('did-finish-load')!();
		expect(win!.sent).toEqual([['voice-window:control', { kind: 'start', microphone: 'usb' }]]);
		window.control({ kind: 'mute', muted: true });
		expect(win!.sent.at(-1)).toEqual(['voice-window:control', { kind: 'mute', muted: true }]);
		window.close();
		expect(win!.destroyed).toBe(true);
	});
	it('takes signals and the offer only from its own page, and only valid ones', async () => {
		const { window, signals, offers } = make();
		window.ensure();
		const [win] = electron.state.windows;
		const signal = electron.state.on.get('voice-window:signal')!;
		const offer = electron.state.handle.get('voice-window:offer')!;
		signal(fromPage(win!), { kind: 'connected' });
		signal(fromPage(win!), { kind: 'audio', data: 'AAAA' });
		signal({ sender: {}, senderFrame: { url: PAGE } }, { kind: 'connected' });
		expect(signals).toEqual([{ kind: 'connected' }]);
		expect(await offer(fromPage(win!), 'v=0 offer')).toBe('v=0 answer');
		expect(offers).toEqual(['v=0 offer']);
		expect(() => offer({ sender: {}, senderFrame: { url: PAGE } }, 'v=0')).toThrow();
		expect(() => offer(fromPage(win!), '')).toThrow();
		expect(() => offer(fromPage(win!), 'x'.repeat(64_001))).toThrow();
		expect(() => offer(fromPage(win!, 'https://evil.example/'), 'v=0')).toThrow();
	});
	it('a crashed voice window is a dropped connection', () => {
		const { window, signals } = make();
		window.ensure();
		electron.state.windows[0]!.webContents.handlers.get('render-process-gone')!();
		expect(signals).toEqual([expect.objectContaining({ kind: 'failed', problem: 'connection' })]);
		expect(window.open).toBe(false);
	});
	it('lists the microphones through the window and closes it again when no session holds it', async () => {
		const { window } = make();
		const listing = window.devices(() => false);
		const [win] = electron.state.windows;
		win!.webContents.handlers.get('did-finish-load')!();
		expect(win!.sent).toEqual([['voice-window:control', { kind: 'devices' }]]);
		electron.state.on.get('voice-window:signal')!(fromPage(win!), {
			kind: 'devices',
			inputs: [{ id: 'default', label: 'MacBook Microphone' }],
		});
		expect(await listing).toEqual([{ id: 'default', label: 'MacBook Microphone' }]);
		expect(win!.destroyed).toBe(true);
	});
});
