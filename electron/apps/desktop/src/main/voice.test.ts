import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
	BrigadirCard,
	BrigadirChatEntry,
	BrigadirChatEvent,
	BrigadirChatRow,
	ToolPatch,
	VoiceState,
	VoiceWindowControl,
} from '@brigadir/core';
import { voiceConsentText } from '@brigadir/core';
import type { VoiceAvailability } from '@brigadir/transport';
import { VoiceService, type VoiceDeps } from './voice';

/**
 * spec/voice: the voice session in main, with every part of Electron and the chat replaced. The spec is the judge: what the strip shows
 * (spec/voice#voice-strip), its cards (#voice-cards), the session's ends (#voice-session) and its problems (#voice-problems).
 */
const CHAT = 'c0ffee00-1111-4222-8333-444455556666';
type Options = {
	enabled?: boolean;
	availability?: VoiceAvailability | Error;
	openVoiceChat?: string | null;
	create?: string | Error;
	foreground?: boolean;
	place?: string | null;
	microphone?: string | null;
	voice?: string | null;
	start?: string | Error;
};
function harness(options: Options = {}) {
	const published: VoiceState[] = [];
	const controls: VoiceWindowControl[] = [];
	const calls: string[] = [];
	let foreground = options.foreground ?? true;
	let place: string | null = options.place === undefined ? 'here: b2c' : options.place;
	let enabled = options.enabled ?? true;
	const levels: { input: number; output: number }[] = [];
	const chats = {
		availability: vi.fn(async (): Promise<VoiceAvailability> => {
			const value = options.availability ?? { kind: 'ready', voices: ['marin', 'cedar'] };
			if (value instanceof Error) throw value;
			return value;
		}),
		openVoiceChat: vi.fn(async () => options.openVoiceChat ?? null),
		create: vi.fn(async () => {
			const value = options.create ?? CHAT;
			if (value instanceof Error) throw value;
			return value;
		}),
		start: vi.fn(async (_chat: string, _sdp: string, _voice: string | null) => {
			const value = options.start ?? 'v=0 answer';
			if (value instanceof Error) throw value;
			return value;
		}),
		stop: vi.fn(async (_chat: string) => {}),
		context: vi.fn(async (_chat: string, _text: string) => {
			calls.push('context');
		}),
		say: vi.fn(async (_chat: string, _instruction: string) => {
			calls.push('say');
		}),
		usage: vi.fn((_chat: string, _audioMs: number) => {}),
		answer: vi.fn(
			(_chat: string, _card: string, _action: 'start' | 'decline' | 'apply' | 'cancel') => true
		),
		undo: vi.fn(async (_chat: string, _card: string) => {}),
		task: vi.fn(async (ref: string) =>
			ref === 't1' || ref === 'Fix socket path'
				? { task: { projectId: 'p1', id: 't1' }, title: 'Fix socket path' }
				: null
		),
	};
	const deps: VoiceDeps = {
		enabled: () => enabled,
		settings: () => ({
			voice: options.voice ?? null,
			microphone: options.microphone ?? null,
			places: {},
		}),
		chats,
		window: {
			open: () => calls.push('window.open'),
			control: (control) => controls.push(control),
			close: () => calls.push('window.close'),
		},
		foreground: () => foreground,
		panel: { show: () => calls.push('panel.show'), hide: () => calls.push('panel.hide') },
		publish: (state) => published.push(structuredClone(state)),
		level: (level) => levels.push(level),
		place: async () => place,
		greeting: () => 'GREETING',
		openTask: (task) => calls.push(`openTask ${task.projectId}/${task.id}`),
		openNote: (note) => calls.push(`openNote ${note}`),
		openMicrophoneSettings: () => calls.push('openMicrophoneSettings'),
		signIn: () => calls.push('signIn'),
		now: () => Date.now(),
	};
	const voice = new VoiceService(deps);
	let seq = 0;
	const row = (entry: BrigadirChatEntry, chat = CHAT): BrigadirChatEvent => ({
		kind: 'row',
		id: chat,
		row: { seq: ++seq, at: new Date().toISOString(), ...entry } as BrigadirChatRow,
	});
	const card = (value: BrigadirCard, chat = CHAT) =>
		voice.chatEvent(row({ kind: 'card', card: value }, chat));
	const tool = (patch: ToolPatch, chat = CHAT) =>
		voice.chatEvent(row({ kind: 'event', event: { kind: 'tool.changed', patch } }, chat));
	/** A Codex MCP call as the app-server mapper writes it: `mcp.<server>.<tool>` with `{server, tool, arguments}`. */
	const mcp = (
		id: string,
		name: string,
		args: Record<string, unknown>,
		status: string,
		server = 'brigadir'
	): ToolPatch => ({
		id,
		title: `mcp.${server}.${name}`,
		category: 'other',
		status,
		input: JSON.stringify({ server, tool: name, arguments: args }),
	});
	const busy = (on: boolean, chat = CHAT) => voice.chatEvent({ kind: 'busy', id: chat, busy: on });
	const live = () => {
		const state = voice.state();
		if (state.kind !== 'live') throw new Error(`not live: ${JSON.stringify(state)}`);
		return state;
	};
	/** Starts a session and connects the voice window. */
	const connect = async () => {
		await voice.start();
		await vi.waitFor(() => expect(controls.some((control) => control.kind === 'start')).toBe(true));
		voice.signal({ kind: 'connected' });
		await flush();
	};
	return {
		voice,
		deps,
		chats,
		published,
		controls,
		calls,
		levels,
		row,
		card,
		tool,
		mcp,
		busy,
		live,
		connect,
		setForeground: (value: boolean) => (foreground = value),
		setPlace: (value: string | null) => (place = value),
		setEnabled: (value: boolean) => (enabled = value),
	};
}
/** The last thing done to the panel on the screen. */
const panel = (calls: string[]) => calls.filter((call) => call.startsWith('panel.')).at(-1);
const flush = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};
const taskCard = (state: 'proposed' | 'started' | 'declined', id = 'card-task'): BrigadirCard => ({
	type: 'task',
	id,
	project: 'p1',
	title: 'Fix socket path',
	prompt: 'Fix it',
	base: 'master',
	state,
	...(state === 'started' ? { task: { projectId: 'p1', id: 't9' } } : {}),
});
const settingCard = (
	state: 'pending' | 'done' | 'undone' | 'cancelled',
	id = 'card-setting'
): BrigadirCard => ({
	type: 'setting',
	id,
	key: 'taskColumns',
	place: 'Settings ▸ Tasks ▸ Columns',
	before: 2,
	after: 3,
	state,
});
const noteCard: BrigadirCard = {
	type: 'note',
	id: 'card-note',
	note: 'n1',
	title: 'Check the consent flow',
	project: null,
};

beforeEach(() => {
	vi.useFakeTimers({
		shouldAdvanceTime: false,
		toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
	});
});
afterEach(() => {
	vi.useRealTimers();
});

describe('ways in (spec/voice#voice-start, #voice-module)', () => {
	it('does nothing while the module is off', async () => {
		const test = harness({ enabled: false });
		await test.voice.start();
		test.voice.command('toggle');
		await flush();
		expect(test.voice.state()).toEqual({ kind: 'off' });
		expect(test.calls).not.toContain('window.open');
		expect(test.chats.create).not.toHaveBeenCalled();
	});
	it('shows Connecting… with no line at once, opens the voice window, makes a voice chat and starts the chosen microphone', async () => {
		const test = harness({ microphone: 'usb-mic' });
		const starting = test.voice.start();
		expect(test.live()).toMatchObject({ phase: 'connecting', line: '', muted: false, cards: [] });
		expect(test.calls).toContain('window.open');
		await starting;
		expect(test.chats.create).toHaveBeenCalledTimes(1);
		expect(test.live().chat).toBe(CHAT);
		expect(test.live().phase).toBe('connecting');
		expect(test.controls).toEqual([{ kind: 'start', microphone: 'usb-mic' }]);
	});
	it('continues the voice-made chat that is open in the Brigadir section instead of making a new one', async () => {
		const test = harness({ openVoiceChat: 'open-voice-chat' });
		await test.voice.start();
		expect(test.chats.create).not.toHaveBeenCalled();
		expect(test.live().chat).toBe('open-voice-chat');
	});
	it('the same command ends a live session; one session at a time', async () => {
		const test = harness();
		await test.voice.start();
		await test.voice.start();
		expect(test.calls.filter((call) => call === 'window.open')).toHaveLength(1);
		expect(test.chats.create).toHaveBeenCalledTimes(1);
		test.voice.command('toggle');
		await flush();
		expect(test.voice.state()).toEqual({ kind: 'off' });
		expect(test.controls.at(-1)).toEqual({ kind: 'stop' });
		expect(test.calls).toContain('window.close');
		expect(test.chats.stop).toHaveBeenCalledWith(CHAT);
		test.voice.command('toggle');
		await flush();
		expect(test.voice.state().kind).toBe('live');
	});
	it('`End` ends the session quietly: no problem row, the chat stays', async () => {
		const test = harness();
		await test.connect();
		test.voice.command('end');
		await flush();
		expect(test.voice.state()).toEqual({ kind: 'off' });
		expect(test.chats.stop).toHaveBeenCalledWith(CHAT);
	});
	it('the rail tile and the circle (`start`) start a session and never end one', async () => {
		// spec/voice#voice-start: «while a session is live it opens the popover again instead of ending it — `End` is in the popover».
		const test = harness();
		test.voice.command('start');
		await flush();
		expect(test.live().phase).toBe('connecting');
		await vi.waitFor(() => expect(test.chats.create).toHaveBeenCalledTimes(1));
		test.voice.command('start');
		await flush();
		expect(test.voice.state().kind).toBe('live');
		expect(test.chats.create).toHaveBeenCalledTimes(1);
		expect(test.chats.stop).not.toHaveBeenCalled();
		expect(test.calls.filter((call) => call === 'window.open')).toHaveLength(1);
	});
	it('`start` with a problem no popover has shown leaves the problem to be seen; once seen, `start` starts again', async () => {
		// spec/voice#voice-tile: «A problem ended the session — glyph `mic` and an amber dot until the popover is opened».
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'closed', reason: 'transport_closed' });
		await flush();
		test.voice.command('start');
		await flush();
		expect(test.voice.state()).toMatchObject({
			kind: 'problem',
			problem: 'connection',
			seen: false,
		});
		expect(test.chats.create).toHaveBeenCalledTimes(1);
		test.voice.command('seen');
		expect(test.voice.state()).toMatchObject({ kind: 'problem', seen: true });
		test.voice.command('start');
		await flush();
		expect(test.voice.state().kind).toBe('live');
		await vi.waitFor(() => expect(test.chats.create).toHaveBeenCalledTimes(2));
	});
	it('the command (`toggle`) starts over a problem: the menu and the key are not held by it', async () => {
		const test = harness({ availability: { kind: 'unavailable' } });
		await test.voice.start();
		await flush();
		expect(test.voice.state()).toMatchObject({ kind: 'problem', seen: false });
		test.voice.command('toggle');
		await flush();
		expect(test.chats.availability).toHaveBeenCalledTimes(2);
	});
});

describe('availability and problems (spec/voice#voice-problems, #voice-transport)', () => {
	it('Codex not signed in → `Codex sign-in needed`, whose action is the sign-in flow', async () => {
		const test = harness({ availability: { kind: 'signIn' } });
		await test.voice.start();
		await flush();
		expect(test.voice.state()).toEqual({
			kind: 'problem',
			problem: 'signIn',
			resetSeconds: null,
			seen: false,
		});
		expect(test.chats.create).not.toHaveBeenCalled();
		expect(test.calls).toContain('window.close');
		test.voice.command('fix');
		expect(test.calls).toContain('signIn');
		expect(test.voice.state()).toEqual({ kind: 'off' });
	});
	it('no voice for this account → `Voice is not available…`, also when the check itself fails', async () => {
		for (const availability of [
			{ kind: 'unavailable' } as const,
			new Error('spawn codex ENOENT'),
		]) {
			const test = harness({ availability });
			await test.voice.start();
			await flush();
			expect(test.voice.state()).toEqual({
				kind: 'problem',
				problem: 'unavailable',
				resetSeconds: null,
				seen: false,
			});
		}
	});
	it('a chat that cannot be made → `Connection lost`, and Retry starts again', async () => {
		const test = harness({ create: new Error('disk full') });
		await test.voice.start();
		await flush();
		expect(test.voice.state()).toMatchObject({ kind: 'problem', problem: 'connection' });
		test.voice.command('retry');
		await flush();
		expect(test.chats.availability).toHaveBeenCalledTimes(2);
	});
	it('the system denies the microphone → `Microphone access is off`, whose action opens System Settings', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'failed', problem: 'microphone', message: 'NotAllowedError' });
		await flush();
		expect(test.voice.state()).toEqual({
			kind: 'problem',
			problem: 'microphone',
			resetSeconds: null,
			seen: false,
		});
		expect(test.controls.at(-1)).toEqual({ kind: 'stop' });
		expect(test.chats.stop).toHaveBeenCalledWith(CHAT);
		test.voice.command('fix');
		expect(test.calls).toContain('openMicrophoneSettings');
		expect(test.voice.state()).toEqual({ kind: 'off' });
	});
	it('the connection drops → `Connection lost. Voice ended.` with Retry; the provider’s silence close (`expired`) ends quietly', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'closed', reason: 'transport_closed' });
		await flush();
		expect(test.voice.state()).toEqual({
			kind: 'problem',
			problem: 'connection',
			resetSeconds: null,
			seen: false,
		});
		test.voice.command('fix');
		await flush();
		expect(test.voice.state().kind).toBe('live');
		await vi.waitFor(() => expect(test.chats.create).toHaveBeenCalledTimes(2));

		const quiet = harness();
		await quiet.connect();
		quiet.voice.signal({ kind: 'closed', reason: 'expired' });
		await flush();
		expect(quiet.voice.state()).toEqual({ kind: 'off' });
	});
	it('a failed peer → connection problem', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'failed', problem: 'connection', message: 'ice failed' });
		await flush();
		expect(test.voice.state()).toMatchObject({ kind: 'problem', problem: 'connection' });
	});
	it('the provider’s voice limit → `Voice limit reached · resets in {time}`, with no action; the usage reaches the chat', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'usage', audioMs: 4000, limit: null, resetSeconds: null });
		expect(test.chats.usage).toHaveBeenCalledWith(CHAT, 4000);
		expect(test.voice.state().kind).toBe('live');
		test.voice.signal({ kind: 'usage', audioMs: 5000, limit: 'ok', resetSeconds: null });
		expect(test.voice.state().kind).toBe('live');
		test.voice.signal({ kind: 'usage', audioMs: 6000, limit: 'rate_limited', resetSeconds: 5400 });
		await flush();
		expect(test.chats.usage).toHaveBeenLastCalledWith(CHAT, 6000);
		expect(test.voice.state()).toEqual({
			kind: 'problem',
			problem: 'limit',
			resetSeconds: 5400,
			seen: false,
		});
		test.voice.command('fix');
		await flush();
		// No action: neither sign-in, nor settings, nor a new session.
		expect(test.calls).not.toContain('signIn');
		expect(test.calls).not.toContain('openMicrophoneSettings');
		expect(test.chats.availability).toHaveBeenCalledTimes(1);
	});
	it('`Esc` on the problem row dismisses it', async () => {
		const test = harness({ availability: { kind: 'unavailable' } });
		await test.voice.start();
		await flush();
		test.voice.command('dismiss');
		expect(test.voice.state()).toEqual({ kind: 'off' });
	});
	it('the SDP offer goes to the chat’s thread with the chosen voice; a plain refusal ends with a connection problem', async () => {
		const test = harness({ voice: 'cedar' });
		await expect(test.voice.offer('v=0 offer')).rejects.toThrow();
		await test.voice.start();
		expect(await test.voice.offer('v=0 offer')).toBe('v=0 answer');
		expect(test.chats.start).toHaveBeenCalledWith(CHAT, 'v=0 offer', 'cedar');

		const refused = harness({ start: new Error('The voice session did not answer') });
		await refused.voice.start();
		await expect(refused.voice.offer('o')).rejects.toThrow('did not answer');
		await flush();
		expect(refused.voice.state()).toMatchObject({ kind: 'problem', problem: 'connection' });
	});
	// spec/voice#voice-transport: voice needs a ChatGPT sign-in; `realtime conversation requires API key auth` is what Codex answers an
	// account without one, so it is «no voice for this account» (#voice-problems). A missing or expired sign-in asks to sign in.
	it.each([
		['realtime conversation requires API key auth', 'unavailable'],
		['Realtime conversation requires API KEY AUTH', 'unavailable'],
		['Please sign in to Codex', 'signIn'],
		['Sign-in expired', 'signIn'],
		['Please log in again', 'signIn'],
		['Not logged in', 'signIn'],
		['401 Unauthorized', 'signIn'],
		['unauthorised', 'signIn'],
		['HTTP 401', 'signIn'],
		['ice connection failed', 'connection'],
		['request 4011 timed out', 'connection'],
	] as const)('a refused offer «%s» → problem %s', async (message, problem) => {
		const test = harness({ start: new Error(message) });
		await test.voice.start();
		await expect(test.voice.offer('o')).rejects.toThrow(message);
		await flush();
		expect(test.voice.state()).toEqual({
			kind: 'problem',
			problem,
			resetSeconds: null,
			seen: false,
		});
	});
	it('a refusal after the session ended changes nothing', async () => {
		let reject!: (error: Error) => void;
		const test = harness();
		test.chats.start.mockImplementationOnce(() => new Promise<string>((_, no) => (reject = no)));
		await test.voice.start();
		const offer = test.voice.offer('o');
		test.voice.command('end');
		await flush();
		reject(new Error('realtime conversation requires API key auth'));
		await expect(offer).rejects.toThrow();
		await flush();
		expect(test.voice.state()).toEqual({ kind: 'off' });
	});
});

describe('the strip’s states (spec/voice#voice-strip)', () => {
	it('Listening once connected, the line what the person says; Speaking with Brigadir’s words; back to Listening', async () => {
		const test = harness();
		await test.connect();
		expect(test.live()).toMatchObject({ phase: 'listening', line: '' });
		test.voice.signal({ kind: 'turn', role: 'user', state: 'started' });
		test.voice.signal({ kind: 'heard', role: 'user', text: 'what is the ' });
		test.voice.signal({ kind: 'heard', role: 'user', text: 'status of ATT?' });
		expect(test.live()).toMatchObject({ phase: 'listening', line: 'what is the status of ATT?' });
		test.voice.signal({ kind: 'turn', role: 'user', state: 'done' });
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		expect(test.live()).toMatchObject({ phase: 'speaking', line: '' });
		test.voice.signal({ kind: 'heard', role: 'assistant', text: 'It is in review.' });
		expect(test.live()).toMatchObject({ phase: 'speaking', line: 'It is in review.' });
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'done' });
		expect(test.live().phase).toBe('listening');
	});
	it('Listening after Brigadir has spoken: the line is empty, not Brigadir’s last words', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		test.voice.signal({ kind: 'heard', role: 'assistant', text: 'It is in review.' });
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'done' });
		// spec/voice#voice-strip: `Listening` — the line is empty, or what the person says as it is heard.
		expect(test.live()).toMatchObject({ phase: 'listening', line: '' });
	});
	it('Working: the line names the running tool, not the phrase that started the work', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'turn', role: 'user', state: 'started' });
		test.voice.signal({
			kind: 'heard',
			role: 'user',
			text: 'tell the socket task to fix the timeout',
		});
		test.voice.signal({ kind: 'turn', role: 'user', state: 'done' });
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		test.voice.signal({ kind: 'heard', role: 'assistant', text: 'One moment.' });
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'done' });
		test.busy(true);
		test.tool(
			test.mcp('call-1', 'send_to_task', { task: 't1', text: 'fix the timeout' }, 'in_progress')
		);
		// spec/voice#voice-strip: `Working` — the line names the running tool as the chat's tool row does. The strip
		// (ui/VoiceStrip) shows `tool` only while `line` is empty, so a leftover phrase hides the tool.
		expect(test.live()).toMatchObject({
			phase: 'working',
			tool: { tool: 'send_to_task' },
			line: '',
		});
	});
	it('the person can speak while Brigadir speaks: the voice stops and the strip listens to them', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		test.voice.signal({ kind: 'heard', role: 'assistant', text: 'The task is in rev' });
		expect(test.live()).toMatchObject({ phase: 'speaking', line: 'The task is in rev' });
		test.voice.signal({ kind: 'turn', role: 'user', state: 'started' });
		expect(test.live()).toMatchObject({ phase: 'listening', line: '' });
		test.voice.signal({ kind: 'heard', role: 'user', text: 'stop, which task?' });
		expect(test.live()).toMatchObject({ phase: 'listening', line: 'stop, which task?' });
		// The interrupted answer's late end does not move the strip.
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'done' });
		expect(test.live()).toMatchObject({ phase: 'listening', line: 'stop, which task?' });
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		expect(test.live()).toMatchObject({ phase: 'speaking', line: '' });
	});
	it('Speaking shows only Brigadir’s words; the person’s words wait for Listening', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		test.voice.signal({ kind: 'heard', role: 'user', text: 'late words' });
		expect(test.live()).toMatchObject({ phase: 'speaking', line: '' });
	});
	it('Working with nothing said yet: the line is empty so the tool is named', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'heard', role: 'user', text: 'what is the status?' });
		test.busy(true);
		expect(test.live()).toMatchObject({ phase: 'working', line: '' });
	});
	it('a new speaker’s words replace the line; the line is one bounded line', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'heard', role: 'assistant', text: 'One moment.' });
		test.voice.signal({ kind: 'heard', role: 'user', text: ' and the timeout' });
		expect(test.live().line).toBe('and the timeout');
		for (let i = 0; i < 20; i++)
			test.voice.signal({ kind: 'heard', role: 'user', text: 'x'.repeat(100) });
		expect(test.live().line.length).toBeLessThanOrEqual(400);
	});
	it('Working while the agent runs, naming the running brigadir tool; Listening again when the turn ends', async () => {
		const test = harness();
		await test.connect();
		test.busy(true);
		expect(test.live()).toMatchObject({ phase: 'working', tool: null });
		test.tool(test.mcp('call-1', 'ask_task', { task: 't1', question: 'why?' }, 'in_progress'));
		expect(test.live()).toMatchObject({
			phase: 'working',
			tool: { server: 'brigadir', tool: 'ask_task', args: { task: 't1', question: 'why?' } },
		});
		// The completed patch need not repeat the title: the call is known by its id.
		test.tool({ id: 'call-1', status: 'completed' });
		expect(test.live()).toMatchObject({ phase: 'working', tool: null });
		test.busy(false);
		expect(test.live()).toMatchObject({ phase: 'listening', tool: null });
	});
	it('another server’s tool, or another chat’s events, do not move the strip', async () => {
		const test = harness();
		await test.connect();
		test.tool(test.mcp('call-x', 'search', {}, 'in_progress', 'docs'));
		expect(test.live()).toMatchObject({ phase: 'listening', tool: null });
		test.tool(test.mcp('call-y', 'ask_task', {}, 'in_progress'), 'other-chat');
		test.busy(true, 'other-chat');
		test.card(taskCard('proposed'), 'other-chat');
		expect(test.live()).toMatchObject({ phase: 'listening', tool: null, cards: [] });
	});
	it('Connecting… shows no line, and the microphone button does nothing while connecting', async () => {
		const test = harness();
		await test.voice.start();
		test.voice.signal({ kind: 'heard', role: 'user', text: 'early' });
		expect(test.live()).toMatchObject({ phase: 'connecting', line: '' });
		test.voice.command('mute');
		expect(test.live().muted).toBe(false);
		expect(test.controls.some((control) => control.kind === 'mute')).toBe(false);
	});
	it('Muted: the window mutes, the bars stand still, Brigadir still speaks and works', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'level', input: 0.5, output: 0.2 });
		expect(test.levels.at(-1)).toEqual({ input: 0.5, output: 0.2 });
		test.voice.command('mute');
		expect(test.controls.at(-1)).toEqual({ kind: 'mute', muted: true });
		expect(test.live().muted).toBe(true);
		expect(test.levels.at(-1)).toEqual({ input: 0, output: 0 });
		const before = test.levels.length;
		test.voice.signal({ kind: 'level', input: 0.6, output: 0.6 });
		expect(test.levels).toHaveLength(before);
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		expect(test.live()).toMatchObject({ phase: 'speaking', muted: true });
		test.busy(true);
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'done' });
		expect(test.live()).toMatchObject({ phase: 'working', muted: true });
		test.voice.command('mute');
		expect(test.controls.at(-1)).toEqual({ kind: 'mute', muted: false });
		expect(test.live().muted).toBe(false);
	});
	it('the bars rest when the session ends', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'level', input: 0.5, output: 0.5 });
		test.voice.command('end');
		await flush();
		expect(test.levels.at(-1)).toEqual({ input: 0, output: 0 });
	});
	it('publishes only changes', async () => {
		const test = harness();
		await test.connect();
		const count = test.published.length;
		test.voice.signal({ kind: 'level', input: 0.3, output: 0 });
		test.busy(false);
		expect(test.published).toHaveLength(count);
	});
});

describe('result cards (spec/voice#voice-cards)', () => {
	it('`Task created` stays while the session is live; `Open` opens the task and the card stays', async () => {
		// spec/voice#voice-cards: «The cards of a session stand in the popover … while the session is live.»
		const test = harness();
		await test.connect();
		test.card(taskCard('started'));
		expect(test.live().cards).toMatchObject([
			{ kind: 'chat', card: { type: 'task', state: 'started' } },
		]);
		vi.advanceTimersByTime(60_000);
		expect(test.live().cards).toHaveLength(1);
		await test.voice.card('card-task', 'open');
		expect(test.calls).toContain('openTask p1/t9');
		expect(test.live().cards).toHaveLength(1);
	});
	it('`Note saved` opens the note and stays', async () => {
		const test = harness();
		await test.connect();
		test.card(noteCard);
		await test.voice.card('card-note', 'open');
		expect(test.calls).toContain('openNote n1');
		expect(test.live().cards.map((card) => card.id)).toEqual(['card-note']);
	});
	it('the cards go with the session', async () => {
		const test = harness();
		await test.connect();
		test.card(noteCard);
		test.voice.command('end');
		await flush();
		await test.voice.start();
		expect(test.live().cards).toEqual([]);
	});
	it('newest first', async () => {
		const test = harness();
		await test.connect();
		test.card(noteCard);
		test.card(taskCard('started'));
		test.card(settingCard('done'));
		expect(test.live().cards.map((card) => card.id)).toEqual([
			'card-setting',
			'card-task',
			'card-note',
		]);
	});
	it('a consent card for a new task stays until answered and the strip reads Needs you; Start and Decline go to the chat', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		test.card(taskCard('proposed'));
		expect(test.live().phase).toBe('needs');
		vi.advanceTimersByTime(60_000);
		expect(test.live().cards).toHaveLength(1);
		await test.voice.card('card-task', 'start');
		expect(test.chats.answer).toHaveBeenCalledWith(CHAT, 'card-task', 'start');
		// The chat answers the card; its new state comes back as a row, in place of the consent card.
		test.card(taskCard('started'));
		expect(test.live().cards).toHaveLength(1);
		expect(test.live().cards[0]).toMatchObject({ card: { state: 'started' } });
		expect(test.live().phase).not.toBe('needs');

		test.card(taskCard('proposed', 'card-b'));
		await test.voice.card('card-b', 'decline');
		expect(test.chats.answer).toHaveBeenCalledWith(CHAT, 'card-b', 'decline');
		test.card(taskCard('declined', 'card-b'));
		expect(test.live().cards.map((card) => card.id)).toEqual(['card-task']);
		expect(test.live().phase).toBe('speaking');
	});
	it('a consent card for a setting: Apply and Cancel go to the chat; applied, it turns into `Setting changed` with Undo', async () => {
		const test = harness();
		await test.connect();
		test.card(settingCard('pending'));
		expect(test.live().phase).toBe('needs');
		await test.voice.card('card-setting', 'apply');
		expect(test.chats.answer).toHaveBeenCalledWith(CHAT, 'card-setting', 'apply');
		test.card(settingCard('done'));
		expect(test.live()).toMatchObject({ phase: 'listening', cards: [{ card: { state: 'done' } }] });
		await test.voice.card('card-setting', 'undo');
		expect(test.chats.undo).toHaveBeenCalledWith(CHAT, 'card-setting');
		expect(test.live().cards).toEqual([]);

		test.card(settingCard('pending', 'card-c'));
		await test.voice.card('card-c', 'cancel');
		expect(test.chats.answer).toHaveBeenCalledWith(CHAT, 'card-c', 'cancel');
		test.card(settingCard('cancelled', 'card-c'));
		expect(test.live().cards).toEqual([]);
	});
	it('an answered consent card keeps its place among the cards', async () => {
		const test = harness();
		await test.connect();
		test.card(settingCard('pending'));
		test.card(noteCard);
		expect(test.live().cards.map((card) => card.id)).toEqual(['card-note', 'card-setting']);
		test.card(settingCard('done'));
		expect(test.live().cards.map((card) => card.id)).toEqual(['card-note', 'card-setting']);
		expect(test.live().cards[1]).toMatchObject({ card: { state: 'done' } });
	});
	it('a consent card is never answered by a timer or the end of a turn', async () => {
		const test = harness();
		await test.connect();
		test.card(settingCard('pending'));
		test.busy(true);
		test.busy(false);
		vi.advanceTimersByTime(30_000);
		expect(test.live().cards).toHaveLength(1);
		expect(test.chats.answer).not.toHaveBeenCalled();
	});
	it('`Sent to the task` after the agent’s completed send_to_task, with Open; nothing for a failed one', async () => {
		const test = harness();
		await test.connect();
		test.busy(true);
		test.tool(
			test.mcp('s1', 'send_to_task', { task: 't1', text: 'also fix the timeout' }, 'in_progress')
		);
		expect(test.live().cards).toEqual([]);
		test.tool(
			test.mcp('s1', 'send_to_task', { task: 't1', text: 'also fix the timeout' }, 'completed')
		);
		await vi.waitFor(() => expect(test.live().cards).toHaveLength(1));
		const [sent] = test.live().cards;
		expect(sent).toMatchObject({
			kind: 'sent',
			chat: CHAT,
			task: { projectId: 'p1', id: 't1' },
			title: 'Fix socket path',
		});
		expect(test.chats.task).toHaveBeenCalledWith('t1');
		await test.voice.card(sent!.id, 'open');
		expect(test.calls).toContain('openTask p1/t1');
		expect(test.live().cards).toHaveLength(1);

		test.tool(test.mcp('s2', 'send_to_task', { task: 't1', text: 'x' }, 'in_progress'));
		test.tool({ id: 's2', status: 'failed' });
		await flush();
		expect(test.live().cards).toHaveLength(1);
	});
	it('`Sent to the task` stays like the other result cards', async () => {
		const test = harness();
		await test.connect();
		test.tool(test.mcp('s1', 'send_to_task', { task: 'Fix socket path', text: 'hi' }, 'completed'));
		await vi.waitFor(() => expect(test.live().cards).toHaveLength(1));
		vi.advanceTimersByTime(60_000);
		expect(test.live().cards).toHaveLength(1);
	});
	it('a spoken answer, a to-do, a link or a watched event has no voice card', async () => {
		const test = harness();
		await test.connect();
		test.card({
			type: 'event',
			id: 'e1',
			text: 'CI passed',
			tone: 'green',
			link: null,
			task: null,
		});
		test.card({
			type: 'link',
			id: 'l1',
			url: 'https://example.com',
			label: 'Open',
			title: 'x',
			detail: 'example.com',
			opened: false,
		});
		test.voice.chatEvent(
			test.row({
				kind: 'event',
				event: {
					kind: 'message.delta',
					role: 'assistant',
					messageId: null,
					content: { kind: 'text', text: 'It is in review.' },
				},
			})
		);
		expect(test.live().cards).toEqual([]);
	});
	it('`dismiss` takes a card away; an unknown card id does nothing', async () => {
		const test = harness();
		await test.connect();
		test.card(noteCard);
		await test.voice.card('missing', 'open');
		expect(test.live().cards).toHaveLength(1);
		await test.voice.card('card-note', 'dismiss');
		expect(test.live().cards).toEqual([]);
		expect(test.calls).not.toContain('openNote n1');
	});
});

describe('cards not yet seen and problems not yet seen (spec/voice#voice-tile)', () => {
	it('a live session starts with nothing unseen', async () => {
		const test = harness();
		await test.connect();
		expect(test.live().unseen).toBe(false);
	});
	it('a result card is unseen until a popover shows it (`seen`); a newer one is unseen again', async () => {
		const test = harness();
		await test.connect();
		test.card(noteCard);
		expect(test.live().unseen).toBe(true);
		expect(test.published.at(-1)).toMatchObject({ kind: 'live', unseen: true });
		test.voice.command('seen');
		expect(test.live().unseen).toBe(false);
		expect(test.published.at(-1)).toMatchObject({ kind: 'live', unseen: false });
		test.card(taskCard('started'));
		expect(test.live().unseen).toBe(true);
	});
	it('`Sent to the task` is unseen too', async () => {
		const test = harness();
		await test.connect();
		test.tool(test.mcp('s1', 'send_to_task', { task: 't1', text: 'hi' }, 'completed'));
		await vi.waitFor(() => expect(test.live().cards).toHaveLength(1));
		expect(test.live().unseen).toBe(true);
	});
	it('a consent card is not a dot of its own: it reads Needs you and opens the popover', async () => {
		const test = harness();
		await test.connect();
		test.card(taskCard('proposed'));
		expect(test.live()).toMatchObject({ phase: 'needs', unseen: false });
		// A state change of a card already there is not a new card.
		test.card(taskCard('started'));
		expect(test.live().unseen).toBe(false);
	});
	it('`seen` with nothing unseen publishes nothing', async () => {
		const test = harness();
		await test.connect();
		const count = test.published.length;
		test.voice.command('seen');
		expect(test.published).toHaveLength(count);
	});
	it('a problem is unseen until a popover shows it; `dismiss` then clears it', async () => {
		const test = harness({ availability: { kind: 'signIn' } });
		await test.voice.start();
		await flush();
		expect(test.voice.state()).toMatchObject({ kind: 'problem', seen: false });
		test.voice.command('seen');
		expect(test.voice.state()).toMatchObject({ kind: 'problem', problem: 'signIn', seen: true });
		expect(test.published.at(-1)).toMatchObject({ kind: 'problem', seen: true });
		test.voice.command('dismiss');
		expect(test.voice.state()).toEqual({ kind: 'off' });
	});
});

describe('the greeting (spec/voice#voice-session)', () => {
	it('once connected: where the person is first, as context, then one greeting', async () => {
		const test = harness({ place: 'project b2c' });
		await test.connect();
		await vi.waitFor(() => expect(test.chats.say).toHaveBeenCalledTimes(1));
		expect(test.chats.say).toHaveBeenCalledWith(CHAT, 'GREETING');
		expect(test.calls.filter((call) => call === 'context' || call === 'say')).toEqual([
			'context',
			'say',
		]);
	});
	it('greets even when nothing is open', async () => {
		const test = harness({ place: null });
		await test.connect();
		await vi.waitFor(() => expect(test.chats.say).toHaveBeenCalledTimes(1));
		expect(test.chats.context).not.toHaveBeenCalled();
	});
	it('greets once per session, not on a second `connected`', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'connected' });
		await flush();
		await vi.waitFor(() => expect(test.chats.say).toHaveBeenCalledTimes(1));
		await flush();
		expect(test.chats.say).toHaveBeenCalledTimes(1);
		// A new session greets again.
		test.voice.command('end');
		await flush();
		await test.connect();
		await vi.waitFor(() => expect(test.chats.say).toHaveBeenCalledTimes(2));
	});
	it('nothing is said before the connection, nor after the session ended', async () => {
		const test = harness();
		let place!: (value: string | null) => void;
		test.deps.place = () => new Promise((resolve) => (place = resolve));
		await test.voice.start();
		await flush();
		expect(test.chats.say).not.toHaveBeenCalled();
		test.voice.signal({ kind: 'connected' });
		await flush();
		test.voice.command('end');
		await flush();
		place('project b2c');
		await flush();
		expect(test.chats.say).not.toHaveBeenCalled();
	});
	it('a greeting that fails ends nothing', async () => {
		const test = harness();
		test.chats.say.mockRejectedValueOnce(new Error('no session'));
		await test.connect();
		await vi.waitFor(() => expect(test.chats.say).toHaveBeenCalledTimes(1));
		await flush();
		expect(test.voice.state().kind).toBe('live');
	});
});

describe('the voice knows when a card waits (spec/voice#voice-agent)', () => {
	const WAITING = voiceConsentText(true);
	const NONE = voiceConsentText(false);
	/** The consent context messages the voice was sent, in order, as `waiting` / `none`. */
	const told = (test: ReturnType<typeof harness>) =>
		test.chats.context.mock.calls
			.map(([chat, text]) => {
				expect(chat).toBe(CHAT);
				return text === WAITING ? 'waiting' : text === NONE ? 'none' : null;
			})
			.filter((value) => value !== null);
	it('the first consent card tells the voice once that a card waits; a second one tells nothing new; the last one answered tells it that none waits', async () => {
		const test = harness({ place: null });
		await test.connect();
		expect(told(test)).toEqual([]);
		test.card(taskCard('proposed'));
		await flush();
		expect(told(test)).toEqual(['waiting']);
		test.card(settingCard('pending'));
		await flush();
		expect(told(test)).toEqual(['waiting']);
		// One answered, one still waits.
		test.card(taskCard('started'));
		await flush();
		expect(told(test)).toEqual(['waiting']);
		test.card(settingCard('done'));
		await flush();
		expect(told(test)).toEqual(['waiting', 'none']);
		// The context starts no turn: nothing but the greeting is said.
		expect(test.chats.say).toHaveBeenCalledTimes(1);
	});
	it('a card that leaves the popover (declined, cancelled) tells the voice that none waits; a new one waits again', async () => {
		const test = harness({ place: null });
		await test.connect();
		test.card(taskCard('proposed'));
		test.card(taskCard('declined'));
		await flush();
		expect(test.live().cards).toEqual([]);
		expect(told(test)).toEqual(['waiting', 'none']);
		test.card(settingCard('pending'));
		test.card(settingCard('cancelled'));
		await flush();
		expect(told(test)).toEqual(['waiting', 'none', 'waiting', 'none']);
	});
	it('cards that wait for nothing tell the voice nothing', async () => {
		const test = harness({ place: null });
		await test.connect();
		test.card(noteCard);
		test.card(taskCard('started', 'card-started'));
		test.card(settingCard('done', 'card-done'));
		await flush();
		expect(test.live().cards).toHaveLength(3);
		expect(told(test)).toEqual([]);
		expect(test.chats.context).not.toHaveBeenCalled();
	});
	it('nothing is sent before the voice is connected; a card that already waits is told once it connects', async () => {
		const test = harness({ place: null });
		await test.voice.start();
		await vi.waitFor(() =>
			expect(test.controls.some((control) => control.kind === 'start')).toBe(true)
		);
		test.card(taskCard('proposed'));
		await flush();
		expect(test.live().cards).toHaveLength(1);
		expect(test.chats.context).not.toHaveBeenCalled();
		test.voice.signal({ kind: 'connected' });
		await flush();
		expect(told(test)).toEqual(['waiting']);
	});
	it('nothing is sent once the session ends', async () => {
		const test = harness({ place: null });
		await test.connect();
		test.card(taskCard('proposed'));
		await flush();
		expect(told(test)).toEqual(['waiting']);
		test.voice.command('end');
		await flush();
		test.card(taskCard('started'));
		await flush();
		expect(told(test)).toEqual(['waiting']);
	});
});

describe('the session’s ends (spec/voice#voice-session)', () => {
	it('ends after 2 min without speech while nothing runs, quietly', async () => {
		const test = harness();
		await test.connect();
		vi.advanceTimersByTime(115_000);
		expect(test.voice.state().kind).toBe('live');
		vi.advanceTimersByTime(10_000);
		await flush();
		expect(test.voice.state()).toEqual({ kind: 'off' });
		expect(test.chats.stop).toHaveBeenCalledWith(CHAT);
		expect(test.controls.at(-1)).toEqual({ kind: 'stop' });
	});
	it('speech restarts the 2 min', async () => {
		const test = harness();
		await test.connect();
		vi.advanceTimersByTime(100_000);
		test.voice.signal({ kind: 'heard', role: 'user', text: 'and then' });
		vi.advanceTimersByTime(100_000);
		expect(test.voice.state().kind).toBe('live');
		vi.advanceTimersByTime(25_000);
		await flush();
		expect(test.voice.state()).toEqual({ kind: 'off' });
	});
	it('does not end while the agent runs; the 2 min count from when it stops', async () => {
		const test = harness();
		await test.connect();
		test.busy(true);
		vi.advanceTimersByTime(10 * 60_000);
		expect(test.voice.state().kind).toBe('live');
		test.busy(false);
		vi.advanceTimersByTime(60_000);
		expect(test.voice.state().kind).toBe('live');
		vi.advanceTimersByTime(70_000);
		await flush();
		expect(test.voice.state()).toEqual({ kind: 'off' });
	});
	it('does not end while Brigadir speaks', async () => {
		const test = harness();
		await test.connect();
		test.voice.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		vi.advanceTimersByTime(5 * 60_000);
		expect(test.voice.state().kind).toBe('live');
	});
	it('the idle time is the deps’ own', async () => {
		const test = harness();
		const quick = new VoiceService({ ...test.deps, idleMs: 10_000 });
		await quick.start();
		quick.signal({ kind: 'connected' });
		vi.advanceTimersByTime(15_000);
		await flush();
		expect(quick.state()).toEqual({ kind: 'off' });
	});
	it('the module switched off ends the session and closes the panel and the window', async () => {
		const test = harness({ foreground: false });
		await test.connect();
		test.card(noteCard);
		test.setEnabled(false);
		test.voice.shutdown();
		await flush();
		expect(test.voice.state()).toEqual({ kind: 'off' });
		expect(panel(test.calls)).toBe('panel.hide');
		expect(test.calls).toContain('window.close');
		expect(test.chats.stop).toHaveBeenCalledWith(CHAT);
		// A card's timer firing after the end changes nothing.
		vi.advanceTimersByTime(10_000);
		expect(test.voice.state()).toEqual({ kind: 'off' });
	});
	it('shutdown clears a problem row too', async () => {
		const test = harness({ availability: { kind: 'signIn' } });
		await test.voice.start();
		await flush();
		test.voice.shutdown();
		expect(test.voice.state()).toEqual({ kind: 'off' });
		expect(test.published.at(-1)).toEqual({ kind: 'off' });
	});
	it('signals after the end are ignored', async () => {
		const test = harness();
		await test.connect();
		test.voice.command('end');
		await flush();
		test.voice.signal({ kind: 'closed', reason: 'transport_closed' });
		test.voice.signal({ kind: 'failed', problem: 'connection', message: 'x' });
		await flush();
		expect(test.voice.state()).toEqual({ kind: 'off' });
	});
});

describe('where the person is (spec/voice#voice-session)', () => {
	it('names the open project and task once connected, and again only when they change', async () => {
		const test = harness({ place: 'project b2c, task ATT' });
		await test.connect();
		await vi.waitFor(() =>
			expect(test.chats.context).toHaveBeenCalledWith(CHAT, 'project b2c, task ATT')
		);
		await test.voice.updatePlace();
		expect(test.chats.context).toHaveBeenCalledTimes(1);
		test.setPlace('project b2c, task Socket');
		await test.voice.updatePlace();
		expect(test.chats.context).toHaveBeenLastCalledWith(CHAT, 'project b2c, task Socket');
		expect(test.chats.context).toHaveBeenCalledTimes(2);
	});
	it('sends nothing before the voice is connected', async () => {
		const test = harness();
		await test.voice.start();
		await test.voice.updatePlace();
		expect(test.chats.context).not.toHaveBeenCalled();
	});
});

describe('the panel on the screen (spec/voice#voice-strip-background)', () => {
	it('shows while a session or a problem is there and Brigadir is not in front; hides when it comes to the front', async () => {
		const test = harness({ foreground: false });
		await test.voice.start();
		expect(panel(test.calls)).toBe('panel.show');
		test.setForeground(true);
		test.voice.foregroundChanged();
		expect(panel(test.calls)).toBe('panel.hide');
		test.setForeground(false);
		test.voice.foregroundChanged();
		expect(panel(test.calls)).toBe('panel.show');
		test.voice.command('end');
		await flush();
		expect(panel(test.calls)).toBe('panel.hide');
	});
	it('a problem in the background shows in the panel', async () => {
		const test = harness({ foreground: false, availability: { kind: 'unavailable' } });
		await test.voice.start();
		await flush();
		expect(test.voice.state().kind).toBe('problem');
		test.voice.foregroundChanged();
		expect(panel(test.calls)).toBe('panel.show');
		test.voice.command('dismiss');
		expect(panel(test.calls)).toBe('panel.hide');
	});
	it('never shows while Brigadir is in front', async () => {
		const test = harness({ foreground: true });
		await test.connect();
		test.card(noteCard);
		expect(test.calls).not.toContain('panel.show');
	});
});
