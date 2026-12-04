import { describe, expect, it } from 'vitest';
import {
	defaultVoiceSettings,
	isVoicePlace,
	isVoiceSettings,
	isVoiceWindowSignal,
	voiceInstructions,
	voiceLimitReached,
	voicePlaceText,
	withVoiceDefaults,
} from './voice';
import { defaultAppSettings, isAppSettings } from './settings';
import { defaultModules } from './modules';

describe('voice settings (spec/voice#voice-module)', () => {
	it('the module is off by default, with the provider’s default voice and the system microphone', () => {
		expect(defaultModules.voice).toBe(false);
		expect(defaultVoiceSettings).toEqual({ voice: null, microphone: null });
		expect(defaultAppSettings.voice).toEqual({ voice: null, microphone: null });
		expect(isAppSettings(defaultAppSettings)).toBe(true);
	});
	it('accepts a voice name and a device id, or null for each', () => {
		for (const value of [
			{ voice: null, microphone: null },
			{ voice: 'marin', microphone: null },
			{ voice: null, microphone: 'a'.repeat(512) },
			{ voice: 'v'.repeat(64), microphone: 'default' },
		])
			expect(isVoiceSettings(value)).toBe(true);
		for (const value of [
			null,
			'marin',
			{},
			{ voice: null },
			{ voice: '', microphone: null },
			{ voice: null, microphone: '' },
			{ voice: 'v'.repeat(65), microphone: null },
			{ voice: null, microphone: 'a'.repeat(513) },
			{ voice: 3, microphone: null },
			{ voice: null, microphone: null, extra: true },
		])
			expect(isVoiceSettings(value)).toBe(false);
	});
	it('a block without a key takes its default, a broken one is the default, and the result is always valid', () => {
		expect(withVoiceDefaults(undefined)).toEqual(defaultVoiceSettings);
		expect(withVoiceDefaults(null)).toEqual(defaultVoiceSettings);
		expect(withVoiceDefaults('marin')).toEqual(defaultVoiceSettings);
		expect(withVoiceDefaults({ voice: 'marin' })).toEqual({ voice: 'marin', microphone: null });
		expect(withVoiceDefaults({ microphone: 'usb' })).toEqual({ voice: null, microphone: 'usb' });
		expect(withVoiceDefaults({ voice: 5, microphone: '' })).toEqual(defaultVoiceSettings);
		const filled = withVoiceDefaults({ voice: 'cedar', microphone: 'usb', extra: 1 });
		expect(filled).toEqual({ voice: 'cedar', microphone: 'usb' });
		expect(isVoiceSettings(filled)).toBe(true);
		// The default is a copy: changing what one read never changes the next.
		withVoiceDefaults(null).voice = 'changed';
		expect(defaultVoiceSettings.voice).toBeNull();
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
});
