import {
	voiceLimitReached,
	type VoiceLevel,
	type VoiceProblem,
	type VoiceSampleState,
	type VoiceWindowControl,
	type VoiceWindowSignal,
} from '@brigadir/core';

/** spec/voice#voice-sample: what a sample needs from the rest of main; injected so a test runs without Electron or Codex. */
export type VoiceSampleDeps = {
	/** A voice session is live: no sample then. */
	live(): boolean;
	/** The provider's SDP answer to the voice window's offer, on a short session of this voice that says nothing by itself. */
	start(
		sdp: string,
		voice: string | null,
		closed: (message: string | null) => void
	): Promise<{ answer: Promise<string>; say(request: string): Promise<void>; close(): void }>;
	/** The request to say the sample sentence, in the interface language. */
	request(): string;
	/** The hidden voice window: it plays the voice (spec/voice#voice-transport). */
	window: { open(): void; control(control: VoiceWindowControl): void; close(): void };
	publish(state: VoiceSampleState): void;
	level(level: VoiceLevel): void;
	/** The longest a sample may take, from the click to the end of the sentence. */
	limitMs?: number;
};
type Playing = {
	voice: string | null;
	session: { say(request: string): Promise<void>; close(): void } | null;
	/** The voice began the sentence; its turn's end ends the sample. */
	spoke: boolean;
	timer: ReturnType<typeof setTimeout>;
};
/**
 * spec/voice#voice-sample: one sample at a time. It opens the voice window with no microphone, gives its offer to a short session of the
 * chosen voice, asks it to say the fixed sentence once the peer is connected, shows the voice's level while it speaks and ends after the
 * sentence. Another choice stops it and plays the new one; it is not started while a voice session is live.
 */
export class VoiceSampleService {
	private playing: Playing | null = null;
	private state: VoiceSampleState = { kind: 'idle' };
	constructor(private deps: VoiceSampleDeps) {}
	get active(): boolean {
		return this.playing !== null;
	}
	private set(state: VoiceSampleState) {
		this.state = state;
		this.deps.publish(state);
	}
	read(): VoiceSampleState {
		return this.state;
	}
	play(voice: string | null) {
		this.stop(false);
		if (this.deps.live()) {
			this.set({ kind: 'idle' });
			return;
		}
		const playing: Playing = {
			voice,
			session: null,
			spoke: false,
			timer: setTimeout(() => {
				if (this.playing === playing) this.stop();
			}, this.deps.limitMs ?? 25_000),
		};
		playing.timer.unref?.();
		this.playing = playing;
		this.set({ kind: 'playing', voice });
		// The popup lists voices only when this account can talk; a refusal still comes back as the start's error.
		this.deps.window.open();
		this.deps.window.control({ kind: 'sample' });
	}
	/** spec/voice#voice-transport: the voice window's SDP offer for the sample; the answer goes back to it. */
	async offer(sdp: string): Promise<string> {
		const playing = this.playing;
		if (!playing) throw new Error('No voice sample');
		try {
			const session = await this.deps.start(sdp, playing.voice, () => {
				if (this.playing === playing) this.fail('connection');
			});
			if (this.playing !== playing) {
				session.close();
				throw new Error('The voice sample ended');
			}
			playing.session = session;
			return await session.answer;
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			if (this.playing === playing)
				this.fail(
					/api key auth/i.test(message)
						? 'unavailable'
						: /sign.?in|log(?:ged)?.?in|unauthori[sz]ed|\b401\b/i.test(message)
							? 'signIn'
							: 'connection'
				);
			throw error;
		}
	}
	signal(signal: VoiceWindowSignal) {
		const playing = this.playing;
		if (!playing) return;
		switch (signal.kind) {
			case 'connected':
				void playing.session?.say(this.deps.request()).catch(() => {
					if (this.playing === playing) this.fail('connection');
				});
				return;
			case 'level':
				this.deps.level({ input: 0, output: signal.output });
				return;
			case 'turn':
				if (signal.role !== 'assistant') return;
				if (signal.state === 'started') playing.spoke = true;
				else if (playing.spoke) this.stop();
				return;
			case 'usage':
				if (voiceLimitReached(signal.limit)) this.fail('limit', signal.resetSeconds);
				return;
			case 'closed':
				if (playing.spoke) this.stop();
				else this.fail('connection');
				return;
			case 'failed':
				this.fail('connection');
				return;
			default:
				return;
		}
	}
	private fail(problem: VoiceProblem, resetSeconds: number | null = null) {
		this.stop(false);
		this.set({ kind: 'problem', problem, resetSeconds });
	}
	/** Stops the sample; `publish` false — a new state follows at once. */
	stop(publish = true) {
		const playing = this.playing;
		if (!playing) {
			if (publish && this.state.kind !== 'idle') this.set({ kind: 'idle' });
			return;
		}
		this.playing = null;
		clearTimeout(playing.timer);
		playing.session?.close();
		this.deps.window.control({ kind: 'stop' });
		this.deps.window.close();
		this.deps.level({ input: 0, output: 0 });
		if (publish) this.set({ kind: 'idle' });
	}
}
