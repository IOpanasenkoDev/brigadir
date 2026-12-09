import { describe, expect, it } from 'vitest';
import {
	defaultVoiceSettings,
	isVoicePlace,
	isVoiceScreenPlace,
	isVoiceSettings,
	isVoiceWindowSignal,
	voiceConsentText,
	voiceGreeting,
	voiceInstructions,
	voiceLimitReached,
	voicePlaceLimit,
	voicePlaceText,
	voiceSampleInstructions,
	voiceSampleRequest,
	withVoiceDefaults,
} from './voice';
import { defaultAppSettings, isAppSettings } from './settings';
import { t } from './messages';
import { defaultModules } from './modules';

describe('voice settings (spec/voice#voice-module)', () => {
	const none = { voice: null, microphone: null, places: {} };
	it('the module is off by default, with the provider’s default voice, the system microphone and no kept places', () => {
		expect(defaultModules.voice).toBe(false);
		expect(defaultVoiceSettings).toEqual(none);
		expect(defaultAppSettings.voice).toEqual(none);
		expect(isAppSettings(defaultAppSettings)).toBe(true);
	});
	it('accepts a voice name and a device id, or null for each', () => {
		for (const value of [
			none,
			{ ...none, voice: 'marin' },
			{ ...none, microphone: 'a'.repeat(512) },
			{ ...none, voice: 'v'.repeat(64), microphone: 'default' },
		])
			expect(isVoiceSettings(value)).toBe(true);
		for (const value of [
			null,
			'marin',
			{},
			{ voice: null },
			{ voice: null, microphone: null },
			{ ...none, voice: '' },
			{ ...none, microphone: '' },
			{ ...none, voice: 'v'.repeat(65) },
			{ ...none, microphone: 'a'.repeat(513) },
			{ ...none, voice: 3 },
			{ ...none, extra: true },
		])
			expect([value, isVoiceSettings(value)]).toEqual([value, false]);
	});
	it('`places` (spec/voice#voice-strip-background): display id → the circle’s centre as fractions of the work area, at most 32 displays', () => {
		expect(voicePlaceLimit).toBe(32);
		for (const place of [
			{ x: 0, y: 0 },
			{ x: 1, y: 1 },
			{ x: 0.5, y: 0.93 },
		])
			expect(isVoiceScreenPlace(place)).toBe(true);
		for (const place of [
			null,
			{ x: 0.5 },
			{ x: -0.01, y: 0.5 },
			{ x: 0.5, y: 1.01 },
			{ x: Number.NaN, y: 0 },
			{ x: '0.5', y: 0.5 },
			{ x: 0.5, y: 0.5, z: 0 },
			// Pixels are not fractions.
			{ x: 640, y: 400 },
		])
			expect([place, isVoiceScreenPlace(place)]).toEqual([place, false]);
		const many = (count: number) =>
			Object.fromEntries(
				Array.from({ length: count }, (_, index) => [
					String(69_733_000 + index),
					{ x: 0.5, y: 0.9 },
				])
			);
		expect(isVoiceSettings({ ...none, places: { '1': { x: 0.25, y: 0.75 } } })).toBe(true);
		expect(isVoiceSettings({ ...none, places: many(32) })).toBe(true);
		for (const places of [
			many(33),
			null,
			[],
			{ main: { x: 0.5, y: 0.5 } },
			{ '-1': { x: 0.5, y: 0.5 } },
			{ '1': { x: 2, y: 0.5 } },
			{ ['9'.repeat(21)]: { x: 0.5, y: 0.5 } },
		])
			expect([places, isVoiceSettings({ ...none, places })]).toEqual([places, false]);
	});
	it('a block without a key takes its default, a broken one is the default, and the result is always valid', () => {
		expect(withVoiceDefaults(undefined)).toEqual(defaultVoiceSettings);
		expect(withVoiceDefaults(null)).toEqual(defaultVoiceSettings);
		expect(withVoiceDefaults('marin')).toEqual(defaultVoiceSettings);
		expect(withVoiceDefaults({ voice: 'marin' })).toEqual({ ...none, voice: 'marin' });
		expect(withVoiceDefaults({ microphone: 'usb' })).toEqual({ ...none, microphone: 'usb' });
		expect(withVoiceDefaults({ voice: 5, microphone: '' })).toEqual(defaultVoiceSettings);
		const filled = withVoiceDefaults({ voice: 'cedar', microphone: 'usb', extra: 1 });
		expect(filled).toEqual({ voice: 'cedar', microphone: 'usb', places: {} });
		expect(isVoiceSettings(filled)).toBe(true);
		// Kept places stay; a broken places block reads as none, and the rest of the block stays.
		const kept = { '1': { x: 0.25, y: 0.75 } };
		expect(withVoiceDefaults({ voice: 'cedar', places: kept })).toEqual({
			...none,
			voice: 'cedar',
			places: kept,
		});
		for (const places of [{ '1': { x: 3, y: 0 } }, 'here', [{ x: 0, y: 0 }]])
			expect(withVoiceDefaults({ voice: 'cedar', places })).toEqual({ ...none, voice: 'cedar' });
		// The default is a copy: changing what one read never changes the next.
		const read = withVoiceDefaults(null);
		read.voice = 'changed';
		read.places['1'] = { x: 0, y: 0 };
		expect(defaultVoiceSettings).toEqual(none);
		const copy = withVoiceDefaults({ places: kept });
		copy.places['2'] = { x: 1, y: 1 };
		expect(kept).toEqual({ '1': { x: 0.25, y: 0.75 } });
	});
});

describe('the voice window’s signals (spec/voice#voice-transport)', () => {
	it('accepts what the window says in our words', () => {
		for (const signal of [
			{ kind: 'connected' },
			{ kind: 'level', input: 0, output: 1 },
			{ kind: 'heard', role: 'user', text: 'what is the status' },
			{ kind: 'heard', role: 'assistant', text: '' },
			{ kind: 'turn', role: 'assistant', state: 'started' },
			{ kind: 'turn', role: 'user', state: 'done' },
			{ kind: 'usage', audioMs: 1200, limit: null, resetSeconds: null },
			{ kind: 'usage', audioMs: 0, limit: 'rate_limited', resetSeconds: 3600 },
			{ kind: 'closed', reason: 'expired' },
			{ kind: 'failed', problem: 'microphone', message: 'NotAllowedError' },
			{ kind: 'failed', problem: 'connection', message: 'ice failed' },
			{ kind: 'devices', inputs: [{ id: 'default', label: 'MacBook Microphone' }] },
		])
			expect([signal, isVoiceWindowSignal(signal)]).toEqual([signal, true]);
	});
	it('refuses anything else, sound included', () => {
		for (const signal of [
			null,
			'connected',
			{ kind: 'audio', data: 'AAAA' },
			{ kind: 'level', input: 2, output: 0 },
			{ kind: 'level', input: -0.1, output: 0 },
			{ kind: 'level', input: 0.5 },
			{ kind: 'heard', role: 'system', text: 'x' },
			{ kind: 'heard', role: 'user', text: 'x'.repeat(2001) },
			{ kind: 'heard', role: 'user' },
			{ kind: 'turn', role: 'user', state: 'paused' },
			{ kind: 'usage', audioMs: -1, limit: null, resetSeconds: null },
			{ kind: 'usage', audioMs: Number.NaN, limit: null, resetSeconds: null },
			{ kind: 'usage', audioMs: Number.POSITIVE_INFINITY, limit: null, resetSeconds: null },
			{ kind: 'usage', audioMs: 1, limit: 3, resetSeconds: null },
			{ kind: 'usage', audioMs: 1, limit: null, resetSeconds: Number.NaN },
			{ kind: 'closed' },
			{ kind: 'closed', reason: 'x'.repeat(201) },
			{ kind: 'failed', problem: 'signIn', message: '' },
			{ kind: 'devices', inputs: 'all' },
			{ kind: 'devices', inputs: [{ id: 1, label: 'x' }] },
			{
				kind: 'devices',
				inputs: Array.from({ length: 65 }, (_, index) => ({ id: `d${index}`, label: 'x' })),
			},
		])
			expect([signal, isVoiceWindowSignal(signal)]).toEqual([signal, false]);
	});
	it('only a clear «allowed» status is not the limit', () => {
		expect(voiceLimitReached(null)).toBe(false);
		for (const status of ['ok', 'allowed', 'Active', 'AVAILABLE'])
			expect(voiceLimitReached(status)).toBe(false);
		for (const status of ['rate_limited', 'exceeded', 'blocked', '', 'ok but not really'])
			expect([status, voiceLimitReached(status)]).toEqual([status, true]);
	});
});

describe('where the person is (spec/voice#voice-session)', () => {
	it('accepts the open project, task and Brigadir chat, each nullable', () => {
		expect(isVoicePlace({ project: null, task: null, chat: null })).toBe(true);
		expect(isVoicePlace({ project: 'p1', task: { projectId: 'p1', id: 't1' }, chat: 'c-1' })).toBe(
			true
		);
		for (const value of [
			null,
			{},
			{ project: null, task: null },
			{ project: null, task: null, chat: null, extra: 1 },
			{ project: '../etc', task: null, chat: null },
			{ project: null, task: { projectId: 'p1' }, chat: null },
			{ project: null, task: null, chat: '' },
		])
			expect(isVoicePlace(value)).toBe(false);
	});
	it('names the open project and task in English for «this task» and «here» (rule 12)', () => {
		const text = voicePlaceText({ project: 'b2c', task: { id: 't1', title: 'Fix socket path' } });
		expect(text).toContain('b2c');
		expect(text).toContain('Fix socket path');
		expect(text).toContain('t1');
		expect(text).toMatch(/this task/i);
		expect(voicePlaceText({ project: null, task: null })).toMatch(/no project/);
		const long = voicePlaceText({ project: 'p', task: { id: 't', title: 'x'.repeat(5000) } });
		expect(long.length).toBeLessThan(600);
	});
	it('is a context message the voice does not answer: marked `[Context]`, and the instructions say never to reply to one', () => {
		// spec/voice#voice-session: «the context sent at the start and when the place changes starts no reply».
		for (const text of [
			voicePlaceText({ project: 'b2c', task: { id: 't1', title: 'Fix socket path' } }),
			voicePlaceText({ project: null, task: null }),
		]) {
			expect(text.startsWith('[Context] ')).toBe(true);
			expect(text).toMatch(/do not reply/i);
		}
		const instructions = voiceInstructions();
		expect(instructions).toContain('[Context]');
		expect(instructions).toMatch(/never speak in reply to them/i);
	});
});

describe('the voice model’s instructions (spec/voice#voice-agent)', () => {
	const text = voiceInstructions();
	it('are English only (rule 12)', () => {
		expect(text).not.toMatch(/[Ѐ-ӿ]/);
		expect(text).toMatch(/^[\x20-\x7E\n«»—–’]+$/);
	});
	it('say: speak briefly in the person’s language, hand Brigadir work to the agent, and wait on a consent card without calling it a failure', () => {
		expect(text).toMatch(/briefly/i);
		expect(text).toMatch(/language the person speaks/i);
		expect(text).toMatch(/agent/);
		for (const word of ['tasks', 'projects', 'notes', 'settings']) expect(text).toContain(word);
		expect(text).toMatch(/card/);
		expect(text).toMatch(/wait/);
		expect(text).toMatch(/not call it a failure/);
		expect(text).toMatch(/never answered by voice/);
	});
	it('say: the voice knows a card waits only from a `[Context]` message, and never invents a reason for a wait', () => {
		const sentence = text.split('\n').find((line) => /card waits only from/i.test(line));
		expect(sentence).toBeDefined();
		expect(sentence).toContain('[Context]');
		expect(sentence).toMatch(/without one, never say/i);
		expect(sentence).toMatch(/confirmation|approval|permission/);
		expect(text).toMatch(/never invent a reason for the wait/i);
	});
});

describe('whether a consent card waits (spec/voice#voice-agent)', () => {
	const waiting = voiceConsentText(true);
	const none = voiceConsentText(false);
	it('is a context message the voice does not answer: both texts are marked `[Context]`', () => {
		for (const value of [waiting, none]) {
			expect(value.startsWith('[Context] ')).toBe(true);
			expect(value).toMatch(/do not reply/i);
		}
	});
	it('says a card waits, or that none does any more: the two texts differ', () => {
		expect(waiting).not.toBe(none);
		expect(waiting).toMatch(/card/i);
		expect(waiting).toMatch(/wait/i);
		expect(none).toMatch(/no card/i);
	});
	it('is English (rule 12)', () => {
		for (const value of [waiting, none]) expect(value).toMatch(/^[\x20-\x7E]+$/);
	});
});

describe('the greeting (spec/voice#voice-session)', () => {
	const words = ["Hi, I'm listening.", 'Hi, go ahead.', "Hello, I'm here."] as const;
	it('the catalog has the greeting’s variants in English and Ukrainian, each its own words', () => {
		expect(t('uk', words[0])).toBe('Привіт, слухаю.');
		for (const locale of ['en', 'uk'] as const)
			expect(new Set(words.map((word) => t(locale, word))).size).toBe(words.length);
		for (const word of words) expect(t('uk', word)).not.toBe(word);
	});
	it('asks the voice to say the words as they are, once, then to wait; the instruction itself is English (rule 12)', () => {
		for (const locale of ['en', 'uk'] as const)
			for (const word of words) {
				const said = t(locale, word),
					instruction = voiceGreeting(said);
				expect(instruction).toContain(`«${said}»`);
				expect(instruction).toMatch(/once/);
				expect(instruction).toMatch(/wait silently until they speak/);
				expect(instruction.replace(said, '')).toMatch(/^[\x20-\x7E«»]+$/);
			}
	});
	it('bounds the words it is given', () => {
		const instruction = voiceGreeting('x'.repeat(5000));
		expect(instruction).toContain(`«${'x'.repeat(200)}»`);
		expect(instruction.length).toBeLessThan(400);
	});
});

describe('the sample of a voice (spec/voice#voice-sample)', () => {
	it('the sample session only reads its sentence, in English instructions (rule 12)', () => {
		const instructions = voiceSampleInstructions();
		expect(instructions).toMatch(/^[\x20-\x7E]+$/);
		expect(instructions).toMatch(/word for word/);
		expect(instructions).toMatch(/never answer, greet or add anything/i);
	});
	it('asks for the fixed sentence in the interface language, bounded', () => {
		const sentence = "Hi, I'm Brigadir. This is how I sound.";
		expect(t('uk', sentence)).toBe('Привіт, я Бригадир. Ось як я звучу.');
		for (const locale of ['en', 'uk'] as const) {
			const request = voiceSampleRequest(t(locale, sentence));
			expect(request.endsWith(t(locale, sentence))).toBe(true);
			expect(request).toMatch(/^Say exactly this sentence and nothing else: /);
		}
		expect(voiceSampleRequest('y'.repeat(5000)).length).toBeLessThan(300);
	});
});
