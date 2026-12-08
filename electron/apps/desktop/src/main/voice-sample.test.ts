import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoiceSampleState, VoiceWindowControl } from '@brigadir/core';
import { VoiceSampleService, type VoiceSampleDeps } from './voice-sample';

/**
 * spec/voice#voice-sample: a sample of a voice, with the voice window and Codex replaced. Choosing a voice plays it, the button stops it,
 * another choice stops it and plays the new one, it is not started while a voice session is live, and a sample that cannot play says why
 * with the texts of the problems.
 */
function harness(options: { live?: boolean; start?: Error } = {}) {
	const published: VoiceSampleState[] = [];
	const controls: VoiceWindowControl[] = [];
	const calls: string[] = [];
	const levels: { input: number; output: number }[] = [];
	const sessions: { voice: string | null; said: string[]; closed: boolean }[] = [];
	let closedBy: ((message: string | null) => void) | null = null;
	let live = options.live ?? false;
	const deps: VoiceSampleDeps = {
		live: () => live,
		start: vi.fn(
			async (_sdp: string, voice: string | null, closed: (message: string | null) => void) => {
				if (options.start) throw options.start;
				closedBy = closed;
				const session = { voice, said: [] as string[], closed: false };
				sessions.push(session);
				return {
					answer: Promise.resolve(`answer for ${voice ?? 'default'}`),
					say: async (request: string) => {
						session.said.push(request);
					},
					close: () => {
						session.closed = true;
					},
				};
			}
		),
		request: () => 'SAY THE SENTENCE',
		window: {
			open: () => calls.push('window.open'),
			control: (control) => controls.push(control),
			close: () => calls.push('window.close'),
		},
		publish: (state) => published.push(state),
		level: (level) => levels.push(level),
		limitMs: 25_000,
	};
	const sample = new VoiceSampleService(deps);
	return {
		sample,
		deps,
		published,
		controls,
		calls,
		levels,
		sessions,
		closedBy: (message: string | null) => closedBy?.(message),
		setLive: (value: boolean) => (live = value),
	};
}
const flush = async () => {
	for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
	vi.useRealTimers();
});

describe('a sample of a voice (spec/voice#voice-sample)', () => {
	it('plays: the popup reads Playing, the voice window opens with no microphone and the offer goes to a session of that voice', async () => {
		const test = harness();
		test.sample.play('cedar');
		expect(test.published).toEqual([{ kind: 'playing', voice: 'cedar' }]);
		expect(test.sample.active).toBe(true);
		expect(test.calls).toEqual(['window.open']);
		expect(test.controls).toEqual([{ kind: 'sample' }]);
		expect(await test.sample.offer('v=0 offer')).toBe('answer for cedar');
		expect(test.deps.start).toHaveBeenCalledWith('v=0 offer', 'cedar', expect.any(Function));
		// Once the peer is connected the voice is asked to say the sentence, once.
		expect(test.sessions[0]!.said).toEqual([]);
		test.sample.signal({ kind: 'connected' });
		await flush();
		expect(test.sessions[0]!.said).toEqual(['SAY THE SENTENCE']);
	});
	it('the provider’s default voice plays as null', async () => {
		const test = harness();
		test.sample.play(null);
		expect(test.published.at(-1)).toEqual({ kind: 'playing', voice: null });
		expect(await test.sample.offer('o')).toBe('answer for default');
	});
	it('the bars follow the voice only, never a microphone', async () => {
		const test = harness();
		test.sample.play('cedar');
		await test.sample.offer('o');
		test.sample.signal({ kind: 'level', input: 0.8, output: 0.4 });
		expect(test.levels.at(-1)).toEqual({ input: 0, output: 0.4 });
	});
	it('ends after the sentence: idle, the session and the window closed, the bars at rest', async () => {
		const test = harness();
		test.sample.play('cedar');
		await test.sample.offer('o');
		test.sample.signal({ kind: 'connected' });
		// The person's side and the end of a turn before the voice began change nothing.
		test.sample.signal({ kind: 'turn', role: 'user', state: 'done' });
		test.sample.signal({ kind: 'turn', role: 'assistant', state: 'done' });
		expect(test.sample.active).toBe(true);
		test.sample.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		test.sample.signal({ kind: 'turn', role: 'assistant', state: 'done' });
		expect(test.sample.active).toBe(false);
		expect(test.published.at(-1)).toEqual({ kind: 'idle' });
		expect(test.sessions[0]!.closed).toBe(true);
		expect(test.controls.at(-1)).toEqual({ kind: 'stop' });
		expect(test.calls.at(-1)).toBe('window.close');
		expect(test.levels.at(-1)).toEqual({ input: 0, output: 0 });
	});
	it('the button stops it', async () => {
		const test = harness();
		test.sample.play('cedar');
		await test.sample.offer('o');
		test.sample.stop();
		expect(test.published.at(-1)).toEqual({ kind: 'idle' });
		expect(test.sessions[0]!.closed).toBe(true);
		expect(test.sample.active).toBe(false);
		// Stopping nothing publishes nothing.
		const count = test.published.length;
		test.sample.stop();
		expect(test.published).toHaveLength(count);
	});
	it('another choice stops it and plays the new one, with no idle in between', async () => {
		const test = harness();
		test.sample.play('cedar');
		await test.sample.offer('o');
		test.sample.play('marin');
		expect(test.sessions[0]!.closed).toBe(true);
		expect(test.published).toEqual([
			{ kind: 'playing', voice: 'cedar' },
			{ kind: 'playing', voice: 'marin' },
		]);
		expect(await test.sample.offer('o2')).toBe('answer for marin');
	});
	it('is not started while a voice session is live', () => {
		const test = harness({ live: true });
		test.sample.play('cedar');
		expect(test.published).toEqual([{ kind: 'idle' }]);
		expect(test.sample.active).toBe(false);
		expect(test.calls).toEqual([]);
		expect(test.controls).toEqual([]);
	});
	it('stops by itself after its longest time', async () => {
		const test = harness();
		test.sample.play('cedar');
		await test.sample.offer('o');
		vi.advanceTimersByTime(24_900);
		expect(test.sample.active).toBe(true);
		vi.advanceTimersByTime(200);
		expect(test.sample.active).toBe(false);
		expect(test.published.at(-1)).toEqual({ kind: 'idle' });
	});
	it('an offer with no sample, or for a sample stopped meanwhile, is refused and its session closed', async () => {
		const test = harness();
		await expect(test.sample.offer('o')).rejects.toThrow();
		let release!: () => void;
		vi.mocked(test.deps.start).mockImplementationOnce(async (_sdp, voice) => {
			await new Promise<void>((resolve) => (release = resolve));
			const session = { voice, said: [] as string[], closed: false };
			test.sessions.push(session);
			return {
				answer: Promise.resolve('late'),
				say: async () => {},
				close: () => {
					session.closed = true;
				},
			};
		});
		test.sample.play('cedar');
		const offer = test.sample.offer('o');
		test.sample.stop();
		release();
		await expect(offer).rejects.toThrow();
		expect(test.sessions[0]!.closed).toBe(true);
		expect(test.published.at(-1)).toEqual({ kind: 'idle' });
	});
});

describe('a sample that cannot play (spec/voice#voice-sample, #voice-problems)', () => {
	it.each([
		['realtime conversation requires API key auth', 'unavailable'],
		['Please sign in to Codex', 'signIn'],
		['401 Unauthorized', 'signIn'],
		['ice connection failed', 'connection'],
		['Codex is not installed', 'connection'],
	] as const)('a refused start «%s» → %s', async (message, problem) => {
		const test = harness({ start: new Error(message) });
		test.sample.play('cedar');
		await expect(test.sample.offer('o')).rejects.toThrow(message);
		expect(test.published.at(-1)).toEqual({ kind: 'problem', problem, resetSeconds: null });
		expect(test.sample.active).toBe(false);
		expect(test.calls.at(-1)).toBe('window.close');
	});
	it('the voice limit → limit, with the reset time', async () => {
		const test = harness();
		test.sample.play('cedar');
		await test.sample.offer('o');
		test.sample.signal({ kind: 'usage', audioMs: 100, limit: 'ok', resetSeconds: null });
		expect(test.sample.active).toBe(true);
		test.sample.signal({ kind: 'usage', audioMs: 100, limit: 'rate_limited', resetSeconds: 600 });
		expect(test.published.at(-1)).toEqual({ kind: 'problem', problem: 'limit', resetSeconds: 600 });
		expect(test.sample.active).toBe(false);
	});
	it('a session that closes before the voice spoke is a lost connection; after it spoke, the sample simply ends', async () => {
		const early = harness();
		early.sample.play('cedar');
		await early.sample.offer('o');
		early.sample.signal({ kind: 'closed', reason: 'transport_closed' });
		expect(early.published.at(-1)).toEqual({
			kind: 'problem',
			problem: 'connection',
			resetSeconds: null,
		});

		const late = harness();
		late.sample.play('cedar');
		await late.sample.offer('o');
		late.sample.signal({ kind: 'turn', role: 'assistant', state: 'started' });
		late.sample.signal({ kind: 'closed', reason: 'transport_closed' });
		expect(late.published.at(-1)).toEqual({ kind: 'idle' });
	});
	it('the provider closing the session under it, or a failed peer, is a lost connection', async () => {
		const test = harness();
		test.sample.play('cedar');
		await test.sample.offer('o');
		test.closedBy('transport closed');
		expect(test.published.at(-1)).toMatchObject({ kind: 'problem', problem: 'connection' });

		const failed = harness();
		failed.sample.play('cedar');
		await failed.sample.offer('o');
		failed.sample.signal({ kind: 'failed', problem: 'connection', message: 'ice failed' });
		expect(failed.published.at(-1)).toMatchObject({ kind: 'problem', problem: 'connection' });
	});
	it('a problem goes when the popup stops the sample or plays another', async () => {
		const test = harness({ start: new Error('ice connection failed') });
		test.sample.play('cedar');
		await expect(test.sample.offer('o')).rejects.toThrow();
		test.sample.stop();
		expect(test.published.at(-1)).toEqual({ kind: 'idle' });
		expect(test.sample.read()).toEqual({ kind: 'idle' });
	});
	it('signals with no sample playing change nothing', () => {
		const test = harness();
		test.sample.signal({ kind: 'connected' });
		test.sample.signal({ kind: 'closed', reason: 'transport_closed' });
		test.sample.signal({ kind: 'level', input: 0, output: 1 });
		expect(test.published).toEqual([]);
		expect(test.levels).toEqual([]);
	});
});
