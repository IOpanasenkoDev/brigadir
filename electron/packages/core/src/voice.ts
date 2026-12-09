import { isId, isRecord } from './workspace';
import type { BrigadirCard } from './brigadir-chat';
import type { McpCall } from './mcp-tools';
import { isTaskKey, type TaskKey } from './session';
/**
 * spec/voice: talking to Brigadir by voice. The module's settings, the state main publishes to the strip, the voice window's
 * signals, and the English instructions of the voice model (rule 12).
 */

/**
 * spec/voice#voice-strip-background: where the circle stands on one display — its centre in the display's work area, as fractions of the
 * work area's width and height.
 */
export type VoiceScreenPlace = { x: number; y: number };
/**
 * spec/voice#voice-module: `voice.voice` — a voice the provider lists, null for its default; `voice.microphone` — a device id, null for the
 * system's; `voice.places` — spec/voice#voice-strip-background: the circle's place per display (display id → its centre).
 */
export type VoiceSettings = {
	voice: string | null;
	microphone: string | null;
	places: Record<string, VoiceScreenPlace>;
};
export const defaultVoiceSettings: VoiceSettings = { voice: null, microphone: null, places: {} };
const nullableName = (value: unknown, max: number) =>
	value === null || (typeof value === 'string' && value.length > 0 && value.length <= max);
const fraction = (value: unknown) =>
	typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
export function isVoiceScreenPlace(value: unknown): value is VoiceScreenPlace {
	return (
		isRecord(value) && Object.keys(value).length === 2 && fraction(value.x) && fraction(value.y)
	);
}
/** Display ids are the system's numbers; a handful of displays is all a person has. */
export const voicePlaceLimit = 32;
function isVoicePlaces(value: unknown): value is Record<string, VoiceScreenPlace> {
	if (!isRecord(value)) return false;
	const entries = Object.entries(value);
	return (
		entries.length <= voicePlaceLimit &&
		entries.every(([key, place]) => /^\d{1,20}$/.test(key) && isVoiceScreenPlace(place))
	);
}
export function isVoiceSettings(value: unknown): value is VoiceSettings {
	return (
		isRecord(value) &&
		Object.keys(value).length === 3 &&
		nullableName(value.voice, 64) &&
		nullableName(value.microphone, 512) &&
		isVoicePlaces(value.places)
	);
}
/** A block written before a key existed takes its default; a broken one is the default. */
export function withVoiceDefaults(value: unknown): VoiceSettings {
	if (!isRecord(value)) return { ...defaultVoiceSettings, places: {} };
	const filled = { ...defaultVoiceSettings, ...value };
	return {
		voice: nullableName(filled.voice, 64) ? (filled.voice as string | null) : null,
		microphone: nullableName(filled.microphone, 512) ? (filled.microphone as string | null) : null,
		places: isVoicePlaces(filled.places) ? { ...filled.places } : {},
	};
}

/** spec/voice#voice-strip: the state word of the popover. `needs` — a consent card is open. */
export type VoicePhase = 'connecting' | 'listening' | 'working' | 'speaking' | 'needs';
/** spec/voice#voice-problems */
export type VoiceProblem = 'microphone' | 'signIn' | 'unavailable' | 'limit' | 'connection';
/**
 * spec/voice#voice-cards: a card in the popover. A chat card in its latest state (task, note, setting — the consent ones too), or
 * `sent`: a message the agent sent to a task, which the chat logs as a tool row only.
 */
export type VoiceCard =
	| { id: string; chat: string; kind: 'chat'; card: BrigadirCard }
	| { id: string; chat: string; kind: 'sent'; task: TaskKey; title: string };
/** spec/voice#voice-tile, spec/voice#voice-strip: what the tile, its popover and the circle show; the level bars go apart, on `voice:level`. */
export type VoiceState =
	| { kind: 'off' }
	| {
			kind: 'live';
			/** The voice-made chat, once the session has one. */
			chat: string | null;
			phase: VoicePhase;
			muted: boolean;
			/** What the person or the voice says, as heard; empty while connecting. */
			line: string;
			/** The tool the agent runs while `working`, named as the chat's tool row names it. */
			tool: McpCall | null;
			/** This session's cards, newest first; they stay while it is live. */
			cards: VoiceCard[];
			/** spec/voice#voice-tile: a card came that no popover has shown yet — the tile's accent dot. */
			unseen: boolean;
	  }
	| {
			kind: 'problem';
			problem: VoiceProblem;
			resetSeconds: number | null;
			/** spec/voice#voice-problems: a popover has shown it; until then the tile keeps an amber dot. */
			seen: boolean;
	  };
export type VoiceLevel = { input: number; output: number };
/**
 * spec/voice#voice-module: what the settings popup lists. `voices` — the provider's, null when Codex cannot talk (`availability`); `microphones`
 * — the system's audio inputs; `shortcutTaken` — another app holds the system-wide key.
 */
export type VoiceOptions = {
	availability: 'ready' | 'signIn' | 'unavailable';
	voices: string[] | null;
	microphones: { id: string; label: string }[];
	shortcutTaken: boolean;
};
/** spec/voice#voice-cards: a card's buttons. */
export type VoiceCardAction =
	'open' | 'undo' | 'start' | 'decline' | 'apply' | 'cancel' | 'dismiss';
export const voiceCardActions: readonly VoiceCardAction[] = [
	'open',
	'undo',
	'start',
	'decline',
	'apply',
	'cancel',
	'dismiss',
];
/**
 * spec/voice#voice-start, spec/voice#voice-strip: `toggle` is the `voice` command (starts or ends); `start` — the rail tile and the circle
 * (starts, never ends); `end`, `mute` — the popover's footer; `seen` — a popover shows the cards or the problem now; `dismiss` — a problem's
 * popover closed; `fix` — the problem's action.
 */
export type VoiceCommand =
	'toggle' | 'start' | 'seen' | 'end' | 'mute' | 'retry' | 'dismiss' | 'fix';
export const voiceCommands: readonly VoiceCommand[] = [
	'toggle',
	'start',
	'seen',
	'end',
	'mute',
	'retry',
	'dismiss',
	'fix',
];
export const voiceLimits = { line: 400, sdp: 64_000, devices: 64 } as const;

/**
 * spec/voice#voice-transport: what main tells the hidden voice window. `sample` — spec/voice#voice-sample: a peer with no microphone that only
 * plays the voice.
 */
export type VoiceWindowControl =
	| { kind: 'start'; microphone: string | null }
	| { kind: 'sample' }
	| { kind: 'mute'; muted: boolean }
	| { kind: 'stop' }
	| { kind: 'devices' };
/**
 * spec/voice#voice-transport: what the voice window tells main — its microphone and peer, and the provider's data channel (`oai-events`)
 * in our words. Sound never leaves the window.
 */
export type VoiceWindowSignal =
	| { kind: 'connected' }
	| { kind: 'level'; input: number; output: number }
	/** A piece of what the person (`user`) or the voice (`assistant`) says. */
	| { kind: 'heard'; role: 'user' | 'assistant'; text: string }
	/** A turn of the conversation began or ended: `assistant` — the voice speaks. */
	| { kind: 'turn'; role: 'user' | 'assistant'; state: 'started' | 'done' }
	| { kind: 'usage'; audioMs: number; limit: string | null; resetSeconds: number | null }
	| { kind: 'closed'; reason: string }
	| { kind: 'failed'; problem: 'microphone' | 'connection'; message: string }
	| { kind: 'devices'; inputs: { id: string; label: string }[] };
const text = (value: unknown, max: number) => typeof value === 'string' && value.length <= max;
const role = (value: unknown) => value === 'user' || value === 'assistant';
const unit = (value: unknown) => typeof value === 'number' && value >= 0 && value <= 1;
export function isVoiceWindowSignal(value: unknown): value is VoiceWindowSignal {
	if (!isRecord(value)) return false;
	switch (value.kind) {
		case 'connected':
			return true;
		case 'level':
			return unit(value.input) && unit(value.output);
		case 'heard':
			return role(value.role) && text(value.text, 2000);
		case 'turn':
			return role(value.role) && (value.state === 'started' || value.state === 'done');
		case 'usage':
			return (
				typeof value.audioMs === 'number' &&
				Number.isFinite(value.audioMs) &&
				value.audioMs >= 0 &&
				(value.limit === null || text(value.limit, 100)) &&
				(value.resetSeconds === null ||
					(typeof value.resetSeconds === 'number' && Number.isFinite(value.resetSeconds)))
			);
		case 'closed':
			return text(value.reason, 200);
		case 'failed':
			return (
				(value.problem === 'microphone' || value.problem === 'connection') &&
				text(value.message, 1000)
			);
		case 'devices':
			return (
				Array.isArray(value.inputs) &&
				value.inputs.length <= voiceLimits.devices &&
				value.inputs.every(
					(input) => isRecord(input) && text(input.id, 512) && text(input.label, 300)
				)
			);
		default:
			return false;
	}
}
/** The data channel's usage limit says the provider refuses more voice now. Its words are the provider's; anything but a clear «allowed» counts. */
export function voiceLimitReached(status: string | null): boolean {
	return status !== null && !/^(ok|allowed|active|available)$/i.test(status);
}
/** spec/voice#voice-session: the mark of a context message — a fact for the voice, never a turn of the conversation. */
const contextMark = '[Context]';
/**
 * spec/voice#voice-agent: the voice model's instructions, in English (rule 12). The voice speaks briefly in the person's language and
 * hands everything about Brigadir to the agent; a consent card is answered by hand, so the voice waits and does not call it a failure.
 * spec/voice#voice-session: context messages start no reply.
 */
export function voiceInstructions(): string {
	return [
		'You are the voice of Brigadir, an app where a person runs coding agents in tasks across projects.',
		'Speak briefly and plainly, in the language the person speaks. One or two sentences; no lists, no code, no Markdown.',
		'Hand anything about tasks, projects, code, notes, to-dos or Brigadir settings to the agent; never guess an answer about them yourself. While the agent works, say at most a short acknowledgement, then tell the result when it comes. If it takes long, you may say once that it is still working; never invent a reason for the wait.',
		`Some actions wait for the person to press a button on a card on screen (start a task, confirm a setting). You know a card waits only from a ${contextMark} message that says so; without one, never say that anything waits for their confirmation, approval or permission. While a card waits, say that it waits for them; do not call it a failure and do not ask them to answer by voice: a card is never answered by voice.`,
		'Never type for the person and never dictate into a task: a message for a task goes through the agent.',
		`Messages marked ${contextMark} are silent facts about what the person has open on screen. Never speak in reply to them; wait for the person to speak.`,
	].join('\n');
}
/**
 * spec/voice#voice-session: the greeting, once the connection is ready — the voice says these words (in the person's language) and then
 * listens. The instruction is English (rule 12); the words are the person's.
 */
export function voiceGreeting(words: string): string {
	return `Greet the person now, once, with exactly these words: «${words.slice(0, 200)}» Then say nothing more and wait silently until they speak.`;
}
/** spec/voice#voice-session: what Brigadir's window shows — the open project, task and Brigadir chat; null where none is. */
export type VoicePlace = { project: string | null; task: TaskKey | null; chat: string | null };
export function isVoicePlace(value: unknown): value is VoicePlace {
	return (
		isRecord(value) &&
		Object.keys(value).length === 3 &&
		(value.project === null || isId(value.project)) &&
		(value.task === null || isTaskKey(value.task)) &&
		(value.chat === null || isId(value.chat))
	);
}
/** spec/voice#voice-agent: whether a consent card waits for the person — a context message, no turn. */
export function voiceConsentText(waiting: boolean): string {
	return waiting
		? `${contextMark} A card on screen now waits for the person to press a button. Do not reply to this.`
		: `${contextMark} No card waits for the person any more. Do not reply to this.`;
}
/** spec/voice#voice-session: where the person is, for the voice and the agent — the open project and task; a context message, no turn. */
export function voicePlaceText(place: {
	project: string | null;
	task: { id: string; title: string } | null;
}): string {
	const project = place.project ? `the project ${place.project.slice(0, 200)}` : 'no project';
	const task = place.task
		? `the task «${place.task.title.slice(0, 200)}» (id ${place.task.id})`
		: 'no task';
	return `${contextMark} The person now has ${project} and ${task} open in Brigadir. «This task» and «here» mean them. Do not reply to this.`;
}

/**
 * spec/voice#voice-sample: a sample of a voice — a short session of that voice that says one fixed sentence and nothing else. `playing`
 * carries the voice it plays (null for the provider's default); `problem` — why it could not play, with the texts of the problems.
 */
export type VoiceSampleState =
	| { kind: 'idle' }
	| { kind: 'playing'; voice: string | null }
	| { kind: 'problem'; problem: VoiceProblem; resetSeconds: number | null };
/** spec/voice#voice-sample: the sample session's own instructions (rule 12): it reads, it never talks. */
export function voiceSampleInstructions(): string {
	return 'You read a voice sample aloud. Say only the sentence you are asked to say, word for word, in its own language. Never answer, greet or add anything.';
}
/** spec/voice#voice-sample: the request to say the sample sentence (in the interface language). */
export function voiceSampleRequest(sentence: string): string {
	return `Say exactly this sentence and nothing else: ${sentence.slice(0, 200)}`;
}

/**
 * spec/voice#voice-strip-background: where the panel's page draws the circle and the popover, in the page's pixels — main lays the panel out
 * around them.
 */
export type VoicePanelLayout = {
	circle: { x: number; y: number };
	popover: { x: number; y: number; side: 'top' | 'bottom' } | null;
	/** The panel has just been shown: its popover starts closed, unless something waits for the person. */
	fresh: boolean;
};
/** spec/voice#voice-strip-background: a drag of the circle — its offset from where the press began, in screen pixels. */
export type VoicePanelDrag = 'move' | 'end';
