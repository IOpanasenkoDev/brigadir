import { isId, isRecord } from './workspace';
import type { BrigadirCard } from './brigadir-chat';
import type { McpCall } from './mcp-tools';
import { isTaskKey, type TaskKey } from './session';
/**
 * spec/voice: talking to Brigadir by voice. The module's settings, the state main publishes to the strip, the voice window's
 * signals, and the English instructions of the voice model (rule 12).
 */

/** spec/voice#voice-module: `voice.voice` — a voice the provider lists, null for its default; `voice.microphone` — a device id, null for the system's. */
export type VoiceSettings = { voice: string | null; microphone: string | null };
export const defaultVoiceSettings: VoiceSettings = { voice: null, microphone: null };
const nullableName = (value: unknown, max: number) =>
	value === null || (typeof value === 'string' && value.length > 0 && value.length <= max);
export function isVoiceSettings(value: unknown): value is VoiceSettings {
	return (
		isRecord(value) &&
		Object.keys(value).length === 2 &&
		nullableName(value.voice, 64) &&
		nullableName(value.microphone, 512)
	);
}
/** A block written before a key existed takes its default; a broken one is the default. */
export function withVoiceDefaults(value: unknown): VoiceSettings {
	if (!isRecord(value)) return { ...defaultVoiceSettings };
	const filled = { ...defaultVoiceSettings, ...value };
	return {
		voice: nullableName(filled.voice, 64) ? (filled.voice as string | null) : null,
		microphone: nullableName(filled.microphone, 512) ? (filled.microphone as string | null) : null,
	};
}

/** spec/voice#voice-strip: the state word of the strip. `needs` — a consent card is open. */
export type VoicePhase = 'connecting' | 'listening' | 'working' | 'speaking' | 'needs';
/** spec/voice#voice-problems */
export type VoiceProblem = 'microphone' | 'signIn' | 'unavailable' | 'limit' | 'connection';
/**
 * spec/voice#voice-cards: a card by the strip. A chat card in its latest state (task, note, setting — the consent ones too), or
 * `sent`: a message the agent sent to a task, which the chat logs as a tool row only.
 */
export type VoiceCard =
	| { id: string; chat: string; kind: 'chat'; card: BrigadirCard }
	| { id: string; chat: string; kind: 'sent'; task: TaskKey; title: string };
/** spec/voice#voice-strip: what the strip shows; the level bars go apart, on `voice:level`. */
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
			cards: VoiceCard[];
	  }
	| { kind: 'problem'; problem: VoiceProblem; resetSeconds: number | null };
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
/** spec/voice#voice-strip: the strip's buttons and the problem row's action. `toggle` is the `voice` command. */
export type VoiceCommand = 'toggle' | 'end' | 'mute' | 'retry' | 'dismiss' | 'fix';
export const voiceCommands: readonly VoiceCommand[] = [
	'toggle',
	'end',
	'mute',
	'retry',
	'dismiss',
	'fix',
];
export const voiceLimits = { line: 400, sdp: 64_000, devices: 64 } as const;

/** spec/voice#voice-transport: what main tells the hidden voice window. */
export type VoiceWindowControl =
	| { kind: 'start'; microphone: string | null }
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
/**
 * spec/voice#voice-agent: the voice model's instructions, in English (rule 12). The voice speaks briefly in the person's language and
 * hands everything about Brigadir to the agent; a consent card is answered by hand, so the voice waits and does not call it a failure.
 */
export function voiceInstructions(): string {
	return [
		'You are the voice of Brigadir, an app where a person runs coding agents in tasks across projects.',
		'Speak briefly and plainly, in the language the person speaks. One or two sentences; no lists, no code, no Markdown.',
		'Hand anything about tasks, projects, code, notes, to-dos or Brigadir settings to the agent; never guess an answer about them yourself. While the agent works, say at most a short acknowledgement, then tell the result when it comes.',
		'Some actions wait for the person to press a button on a card on screen (start a task, confirm a setting). While a card waits, say that it waits for them; do not call it a failure and do not ask them to answer by voice: a card is never answered by voice.',
		'Never type for the person and never dictate into a task: a message for a task goes through the agent.',
	].join('\n');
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
/** spec/voice#voice-session: where the person is, for the voice and the agent — the open project and task. */
export function voicePlaceText(place: {
	project: string | null;
	task: { id: string; title: string } | null;
}): string {
	const project = place.project ? `the project ${place.project.slice(0, 200)}` : 'no project';
	const task = place.task
		? `the task «${place.task.title.slice(0, 200)}» (id ${place.task.id})`
		: 'no task';
	return `The person now has ${project} and ${task} open in Brigadir. «This task» and «here» mean them.`;
}
