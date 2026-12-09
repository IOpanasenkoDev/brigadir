import { randomUUID } from 'node:crypto';
import {
	isBrigadirChatRow,
	mcpCall,
	voiceConsentText,
	voiceLimitReached,
	voiceLimits,
	type BrigadirCard,
	type BrigadirChatEvent,
	type McpCall,
	type TaskKey,
	type VoiceCard,
	type VoiceCardAction,
	type VoiceCommand,
	type VoiceLevel,
	type VoiceProblem,
	type VoiceSettings,
	type VoiceState,
	type VoiceWindowControl,
	type VoiceWindowSignal,
} from '@brigadir/core';
import type { VoiceAvailability } from '@brigadir/transport';

/** spec/voice: what the voice session needs from the rest of main; injected so a test runs without Electron. */
export type VoiceDeps = {
	enabled(): boolean;
	settings(): VoiceSettings;
	chats: {
		/** Whether this account and this Codex can talk (spec/voice#voice-transport). */
		availability(): Promise<VoiceAvailability>;
		/** A voice-made chat open in the Brigadir section, which a new session continues; else null. */
		openVoiceChat(): Promise<string | null>;
		/** A new voice-made chat. */
		create(): Promise<string>;
		/** The provider's SDP answer to the voice window's offer, on the chat's thread. */
		start(chat: string, sdp: string, voice: string | null): Promise<string>;
		stop(chat: string): Promise<void>;
		context(chat: string, text: string): Promise<void>;
		/** spec/voice#voice-session: an instruction the voice acts on at once — the greeting. */
		say(chat: string, instruction: string): Promise<void>;
		usage(chat: string, audioMs: number): void;
		answer(chat: string, card: string, action: 'start' | 'decline' | 'apply' | 'cancel'): boolean;
		undo(chat: string, card: string): Promise<void>;
		/** A task by the id or title the agent gave `send_to_task`. */
		task(ref: string): Promise<{ task: TaskKey; title: string } | null>;
	};
	/** The hidden voice window: it holds the microphone and the peer (spec/voice#voice-transport). */
	window: { open(): void; control(control: VoiceWindowControl): void; close(): void };
	/** Brigadir's window is the front window: the rail tile shows the voice, else the circle on the screen (spec/voice#voice-strip-background). */
	foreground(): boolean;
	panel: { show(): void; hide(): void };
	publish(state: VoiceState): void;
	level(level: VoiceLevel): void;
	/** Where the person is, for «this task» and «here» (spec/voice#voice-session); null while nothing is open. */
	place(): Promise<string | null>;
	/** spec/voice#voice-session: the greeting's instruction, with one of its variants in the person's language. */
	greeting(): string;
	openTask(task: TaskKey): void;
	openNote(note: string): void;
	openMicrophoneSettings(): void;
	signIn(): void;
	idleMs?: number;
	now?(): number;
};
type Live = {
	chat: string | null;
	connected: boolean;
	muted: boolean;
	ending: boolean;
	/** Phrases as heard: the last speaker's words, for the line. */
	line: { role: 'user' | 'assistant'; text: string } | null;
	speaking: boolean;
	busy: boolean;
	tool: McpCall | null;
	tools: Map<string, McpCall>;
	cards: VoiceCard[];
	/** spec/voice#voice-tile: a card no popover has shown yet. */
	unseen: boolean;
	/** spec/voice#voice-session: the greeting was asked for once. */
	greeted: boolean;
	lastSpeech: number;
	place: string | null;
	/** spec/voice#voice-agent: what the voice was last told — a consent card waits. */
	consentTold: boolean;
	idle: ReturnType<typeof setInterval>;
};
const consent = (card: VoiceCard) =>
	card.kind === 'chat' &&
	((card.card.type === 'task' && card.card.state === 'proposed') ||
		(card.card.type === 'setting' && card.card.state === 'pending'));
/** A chat card that stands in the popover, or null for one that leaves it (declined, cancelled, undone) or has no voice card. */
function shown(card: BrigadirCard): boolean | null {
	if (card.type === 'task') return card.state === 'declined' ? false : true;
	if (card.type === 'note') return true;
	if (card.type === 'setting') return card.state === 'pending' || card.state === 'done';
	return null;
}
/**
 * spec/voice: one voice session at a time. It opens the voice window, gives its SDP offer to the chat's thread, turns what the window and the
 * chat say into the state the tile, its popover and the circle show, keeps the session's result and consent cards, and ends on `End`, the
 * command again, 2 min without speech while nothing runs, the module switched off or quitting the app.
 */
export class VoiceService {
	private live: Live | null = null;
	private problem: { problem: VoiceProblem; resetSeconds: number | null; seen: boolean } | null =
		null;
	private published = '';
	constructor(private deps: VoiceDeps) {}
	private now() {
		return this.deps.now?.() ?? Date.now();
	}
	state(): VoiceState {
		const live = this.live;
		if (live) {
			const needs = live.cards.some(consent);
			return {
				kind: 'live',
				chat: live.chat,
				phase: !live.connected
					? 'connecting'
					: needs
						? 'needs'
						: live.speaking
							? 'speaking'
							: live.busy || live.tool
								? 'working'
								: 'listening',
				muted: live.muted,
				line: this.line(live),
				tool: live.tool,
				cards: live.cards,
				unseen: live.unseen,
			};
		}
		if (this.problem) return { kind: 'problem', ...this.problem };
		return { kind: 'off' };
	}
	/**
	 * spec/voice#voice-strip: Listening — what the person says, as heard; Speaking — what the voice says; Working — nothing, the popover
	 * names the tool. Nothing while connecting.
	 */
	private line(live: Live): string {
		if (!live.connected || !live.line) return '';
		if (live.speaking) return live.line.role === 'assistant' ? live.line.text.trim() : '';
		if (live.busy || live.tool) return '';
		return live.line.role === 'user' ? live.line.text.trim() : '';
	}
	private publish() {
		const state = this.state();
		const key = JSON.stringify(state);
		if (key !== this.published) {
			this.published = key;
			this.deps.publish(state);
		}
		this.tellConsent();
		this.placePanel();
	}
	/** spec/voice#voice-agent: the voice learns that a consent card waits, and that none does any more, as a context message. */
	private tellConsent() {
		const live = this.live;
		if (!live?.chat || !live.connected || live.ending) return;
		const waiting = live.cards.some(consent);
		if (waiting === live.consentTold) return;
		live.consentTold = waiting;
		void this.deps.chats.context(live.chat, voiceConsentText(waiting)).catch(() => {});
	}
	/** spec/voice#voice-strip-background: the circle on the screen while voice has something to show and Brigadir is not in front. */
	private placePanel() {
		if ((this.live || this.problem) && !this.deps.foreground()) this.deps.panel.show();
		else this.deps.panel.hide();
	}
	/** Brigadir's window came to the front or left it. */
	foregroundChanged() {
		this.placePanel();
	}
	get active(): boolean {
		return this.live !== null;
	}
	// ---------- commands ----------
	command(command: VoiceCommand) {
		switch (command) {
			case 'toggle':
				if (this.live) void this.end('requested');
				else void this.start();
				return;
			case 'start':
				// spec/voice#voice-start: the tile and the circle start a session and never end one; an unseen problem shows first.
				if (!this.live && !(this.problem && !this.problem.seen)) void this.start();
				return;
			case 'seen':
				if (this.live?.unseen) this.live.unseen = false;
				else if (this.problem && !this.problem.seen) this.problem.seen = true;
				else return;
				this.publish();
				return;
			case 'end':
				void this.end('requested');
				return;
			case 'mute':
				if (!this.live?.connected) return;
				this.live.muted = !this.live.muted;
				this.deps.window.control({ kind: 'mute', muted: this.live.muted });
				if (this.live.muted) this.deps.level({ input: 0, output: 0 });
				this.publish();
				return;
			case 'retry':
				this.problem = null;
				void this.start();
				return;
			case 'dismiss':
				this.problem = null;
				this.publish();
				return;
			case 'fix': {
				const problem = this.problem?.problem;
				this.problem = null;
				this.publish();
				if (problem === 'microphone') this.deps.openMicrophoneSettings();
				else if (problem === 'signIn') this.deps.signIn();
				else if (problem === 'connection') void this.start();
				return;
			}
		}
	}
	async start() {
		if (this.live || !this.deps.enabled()) return;
		this.problem = null;
		const live: Live = {
			chat: null,
			connected: false,
			muted: false,
			ending: false,
			line: null,
			speaking: false,
			busy: false,
			tool: null,
			tools: new Map(),
			cards: [],
			unseen: false,
			greeted: false,
			lastSpeech: this.now(),
			place: null,
			consentTold: false,
			idle: setInterval(() => this.checkIdle(), 5_000),
		};
		live.idle.unref?.();
		this.live = live;
		this.publish();
		this.deps.window.open();
		const availability = await this.deps.chats
			.availability()
			.catch((): VoiceAvailability => ({ kind: 'unavailable' }));
		if (this.live !== live) return;
		if (availability.kind !== 'ready') {
			this.fail(availability.kind === 'signIn' ? 'signIn' : 'unavailable');
			return;
		}
		try {
			live.chat = (await this.deps.chats.openVoiceChat()) ?? (await this.deps.chats.create());
		} catch {
			if (this.live === live) this.fail('connection');
			return;
		}
		if (this.live !== live) return;
		this.publish();
		this.deps.window.control({ kind: 'start', microphone: this.deps.settings().microphone });
	}
	/** spec/voice#voice-transport: the voice window's SDP offer; the answer goes back to it. */
	async offer(sdp: string): Promise<string> {
		const live = this.live;
		if (!live?.chat || live.ending) throw new Error('No voice session');
		const voice = this.deps.settings().voice;
		try {
			return await this.deps.chats.start(live.chat, sdp, voice);
		} catch (error) {
			// spec/voice#voice-problems: an account that is not a ChatGPT sign-in has no voice; an expired sign-in asks to sign in again.
			const message = error instanceof Error ? error.message : String(error);
			if (this.live === live)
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
	private fail(problem: VoiceProblem, resetSeconds: number | null = null) {
		void this.end('error', { problem, resetSeconds });
	}
	async end(
		reason: string,
		problem: { problem: VoiceProblem; resetSeconds: number | null } | null = null
	) {
		const live = this.live;
		if (!live) {
			if (problem) {
				this.problem = { ...problem, seen: false };
				this.publish();
			}
			return;
		}
		live.ending = true;
		this.live = null;
		clearInterval(live.idle);
		this.problem = problem ? { ...problem, seen: false } : null;
		this.deps.level({ input: 0, output: 0 });
		this.publish();
		this.deps.window.control({ kind: 'stop' });
		this.deps.window.close();
		if (live.chat) await this.deps.chats.stop(live.chat).catch(() => {});
		void reason;
	}
	/** The module switched off, or the app quits: the session ends and nothing of voice stays. */
	shutdown() {
		const live = this.live;
		this.problem = null;
		if (live) void this.end('requested');
		else {
			this.publish();
			this.deps.window.close();
		}
		this.deps.panel.hide();
	}
	// ---------- the voice window ----------
	signal(signal: VoiceWindowSignal) {
		const live = this.live;
		if (!live || live.ending) return;
		switch (signal.kind) {
			case 'connected':
				live.connected = true;
				live.lastSpeech = this.now();
				void this.greet(live);
				break;
			case 'level':
				if (live.muted) return;
				this.deps.level({ input: signal.input, output: signal.output });
				if (signal.input > 0.12) live.lastSpeech = this.now();
				return;
			case 'heard': {
				live.lastSpeech = this.now();
				const text =
					live.line?.role === signal.role ? live.line.text + signal.text : signal.text.trimStart();
				live.line = { role: signal.role, text: text.slice(-voiceLimits.line) };
				break;
			}
			case 'turn':
				live.lastSpeech = this.now();
				if (signal.role === 'assistant') live.speaking = signal.state === 'started';
				// The person speaks over the voice: it stops and listens.
				else if (signal.state === 'started') live.speaking = false;
				if (signal.state === 'started') live.line = { role: signal.role, text: '' };
				break;
			case 'usage':
				if (live.chat) this.deps.chats.usage(live.chat, signal.audioMs);
				if (voiceLimitReached(signal.limit)) this.fail('limit', signal.resetSeconds);
				return;
			case 'closed':
				// A session the provider closed for silence (`expired`) ends as if the person ended it.
				if (signal.reason === 'expired') void this.end('expired');
				else this.fail('connection');
				return;
			case 'failed':
				this.fail(signal.problem);
				return;
			case 'devices':
				return;
		}
		this.publish();
	}
	/**
	 * spec/voice#voice-session: once the connection is ready — where the person is (a context message, no reply), then one short greeting
	 * in their language; then the voice listens.
	 */
	private async greet(live: Live) {
		if (live.greeted) return;
		live.greeted = true;
		await this.updatePlace(true);
		if (this.live !== live || !live.chat || live.ending) return;
		await this.deps.chats.say(live.chat, this.deps.greeting()).catch(() => {});
	}
	/** spec/voice#voice-session: the open project and task, once at the start and again when they change. */
	async updatePlace(force = false) {
		const live = this.live;
		if (!live?.chat || !live.connected) return;
		const place = await this.deps.place().catch(() => null);
		if (this.live !== live || !live.chat || !place || (!force && place === live.place)) return;
		live.place = place;
		await this.deps.chats.context(live.chat, place).catch(() => {});
	}
	private checkIdle() {
		const live = this.live;
		if (!live || !live.connected) return;
		if (live.busy || live.tool || live.speaking || live.cards.some(consent)) {
			live.lastSpeech = Math.max(live.lastSpeech, this.now() - 1);
			return;
		}
		if (this.now() - live.lastSpeech >= (this.deps.idleMs ?? 120_000)) void this.end('idle');
	}
	// ---------- the chat ----------
	/** spec/voice#voice-strip: what the voice-made chat logs, as the popover shows it — its tools, cards and whether its agent works. */
	chatEvent(event: BrigadirChatEvent) {
		const live = this.live;
		if (!live?.chat || event.kind === 'list' || event.id !== live.chat) return;
		if (event.kind === 'busy') {
			live.busy = event.busy;
			if (!event.busy) {
				live.tool = null;
				live.tools.clear();
			}
			this.publish();
			return;
		}
		const row = event.row;
		if (!isBrigadirChatRow(row)) return;
		if (row.kind === 'card') {
			this.chatCard(live, row.card);
			this.publish();
			return;
		}
		if (row.kind !== 'event' || row.event.kind !== 'tool.changed') return;
		const patch = row.event.patch;
		const call = mcpCall(patch) ?? live.tools.get(patch.id) ?? null;
		if (!call || call.server !== 'brigadir') return;
		if (patch.status === 'completed' || patch.status === 'failed') {
			live.tools.delete(patch.id);
			live.tool = [...live.tools.values()].at(-1) ?? null;
			if (patch.status === 'completed' && call.tool === 'send_to_task')
				void this.sentCard(live, call);
		} else {
			live.tools.set(patch.id, call);
			live.tool = call;
		}
		this.publish();
	}
	private chatCard(live: Live, card: BrigadirCard) {
		const show = shown(card);
		if (show === null) return;
		const index = live.cards.findIndex((item) => item.kind === 'chat' && item.card.id === card.id);
		if (!show) {
			if (index >= 0) this.drop(live, live.cards[index]!.id);
			return;
		}
		const voice: VoiceCard = { id: card.id, chat: live.chat!, kind: 'chat', card };
		// A card already shown keeps its place when its state changes (a consent card answered); a new one comes first.
		if (index >= 0) live.cards[index] = voice;
		else {
			live.cards.unshift(voice);
			if (!consent(voice)) live.unseen = true;
		}
	}
	private async sentCard(live: Live, call: McpCall) {
		const ref = typeof call.args.task === 'string' ? call.args.task : '';
		const found = ref ? await this.deps.chats.task(ref).catch(() => null) : null;
		if (!found || this.live !== live) return;
		const card: VoiceCard = {
			id: randomUUID(),
			chat: live.chat!,
			kind: 'sent',
			task: found.task,
			title: found.title,
		};
		live.cards.unshift(card);
		live.unseen = true;
		this.publish();
	}
	private drop(live: Live, id: string) {
		live.cards = live.cards.filter((card) => card.id !== id);
	}
	/** spec/voice#voice-cards: a card's button. A card stays in the popover after `Open`, while the session is live. */
	async card(id: string, action: VoiceCardAction) {
		const live = this.live;
		const card = live?.cards.find((item) => item.id === id);
		if (!live || !card) return;
		if (action === 'dismiss') {
			this.drop(live, id);
			this.publish();
			return;
		}
		if (card.kind === 'sent') {
			if (action === 'open') this.deps.openTask(card.task);
			return;
		}
		const chat = card.card;
		if (action === 'open') {
			if (chat.type === 'task' && chat.task) this.deps.openTask(chat.task);
			else if (chat.type === 'note') this.deps.openNote(chat.note);
		} else if (action === 'undo' && chat.type === 'setting') {
			await this.deps.chats.undo(card.chat, chat.id).catch(() => {});
			this.drop(live, id);
			this.publish();
		} else if (
			action === 'start' ||
			action === 'decline' ||
			action === 'apply' ||
			action === 'cancel'
		)
			// The chat answers the card; its new state comes back as a row.
			this.deps.chats.answer(card.chat, chat.id, action);
	}
}
