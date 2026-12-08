import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import {
	defaultAppSettings,
	normalizeAccelerator,
	t,
	type AppSettings,
	type Locale,
	type VoiceOptions,
	type VoiceSampleState,
	type VoiceState,
} from '@brigadir/core';
import { VoiceSettings } from './VoiceSettings';
import { IconButton, Popup } from './ui/Controls';
import { Glyph } from './ui/Glyph';
import { VoiceBars } from './ui/VoiceStrip';
import { ShortcutField } from './ui/ShortcutField';
import { SettingsRow } from './SettingsForm';

/**
 * VoiceSettings is called as a plain function with a small hooks harness in place of React's: the test needs its effects
 * (readVoiceOptions, setShortcutRecording) and its state across renders, and the vitest environment has no DOM.
 */
const hooks = vi.hoisted(() => ({
	state: [] as unknown[],
	deps: [] as (readonly unknown[] | undefined)[],
	cleanups: [] as unknown[],
	pending: [] as (() => void)[],
	refs: [] as { current: unknown }[],
	s: 0,
	e: 0,
	r: 0,
}));
vi.mock('react', async (load) => {
	const react = await load<typeof import('react')>();
	const useState = (initial: unknown) => {
		const index = hooks.s++;
		if (!(index in hooks.state))
			hooks.state[index] = typeof initial === 'function' ? (initial as () => unknown)() : initial;
		return [
			hooks.state[index],
			(next: unknown) => {
				hooks.state[index] =
					typeof next === 'function'
						? (next as (value: unknown) => unknown)(hooks.state[index])
						: next;
			},
		];
	};
	const useEffect = (effect: () => unknown, deps?: readonly unknown[]) => {
		const index = hooks.e++,
			old = hooks.deps[index];
		if (!old || !deps || deps.some((value, at) => !Object.is(value, old[at])))
			hooks.pending.push(() => {
				const cleanup = hooks.cleanups[index];
				if (typeof cleanup === 'function') cleanup();
				hooks.cleanups[index] = effect();
			});
		hooks.deps[index] = deps;
	};
	const useRef = (initial: unknown) => {
		const index = hooks.r++;
		if (!(index in hooks.refs)) hooks.refs[index] = { current: initial };
		return hooks.refs[index];
	};
	return { ...react, useState, useEffect, useRef };
});

type Props = Record<string, unknown> & { children?: ReactNode };
type El = ReactElement<Props>;
function walk(node: ReactNode, out: El[] = []): El[] {
	if (Array.isArray(node)) node.forEach((item: ReactNode) => walk(item, out));
	else if (isValidElement(node)) {
		out.push(node as El);
		walk((node.props as Props).children, out);
	}
	return out;
}

const options: VoiceOptions = {
	availability: 'ready',
	voices: ['alloy', 'ash', 'marin'],
	microphones: [
		{ id: 'built-in', label: 'MacBook Pro Microphone' },
		{ id: 'usb-1', label: '' },
	],
	shortcutTaken: false,
};
/** What main publishes: the sample (spec/voice#voice-sample) and the voice session (a live one makes the sample inactive). */
const published = {
	sample: null as ((state: VoiceSampleState) => void) | null,
	voice: { kind: 'off' } as VoiceState,
};
const bridge = {
	readVoiceOptions: vi.fn(async () => options),
	setShortcutRecording: vi.fn(async (_on: boolean) => {}),
	voiceSample: vi.fn(async (_action: 'play' | 'stop', _voice: string | null) => {}),
	onVoiceSample: vi.fn((listener: (state: VoiceSampleState) => void) => {
		published.sample = listener;
		return () => {
			if (published.sample === listener) published.sample = null;
		};
	}),
	readVoice: vi.fn(async () => published.voice),
	onVoiceState: vi.fn((_listener: (state: VoiceState) => void) => () => {}),
	onVoiceLevel: vi.fn((_listener: (level: { input: number; output: number }) => void) => () => {}),
};
const settingsWith = (patch: Partial<AppSettings> = {}): AppSettings => ({
	...defaultAppSettings,
	modules: { ...defaultAppSettings.modules, voice: true },
	...patch,
});

beforeEach(() => {
	hooks.state = [];
	hooks.deps = [];
	hooks.cleanups = [];
	hooks.pending = [];
	hooks.refs = [];
	published.sample = null;
	published.voice = { kind: 'off' };
	bridge.readVoiceOptions.mockReset().mockImplementation(async () => options);
	bridge.setShortcutRecording.mockReset().mockImplementation(async () => {});
	bridge.voiceSample.mockReset().mockImplementation(async () => {});
	vi.stubGlobal('window', { brigadir: bridge });
});

/** One render: hooks from the top, then the effects whose deps changed, then a tick for the promises they started. */
async function render(
	settings: AppSettings = settingsWith(),
	locale: Locale = 'en',
	update = vi.fn()
) {
	hooks.s = 0;
	hooks.e = 0;
	hooks.r = 0;
	hooks.pending = [];
	const tree = VoiceSettings({ locale, settings, busy: false, update }) as ReactNode;
	hooks.pending.forEach((run) => run());
	await new Promise((resolve) => setTimeout(resolve, 0));
	const elements = walk(tree);
	const row = (label: string) =>
		elements.find((element) => element.type === SettingsRow && element.props.label === label)!;
	const popup = (label: string) =>
		elements.find((element) => element.type === Popup && element.props.label === label)!;
	const key = elements.find((element) => element.type === ShortcutField)!;
	/** spec/voice#voice-sample: the 28 px speaker button left of the list. */
	const sampleButton = elements.find((element) => element.type === IconButton)!;
	return { tree, elements, row, popup, key, sampleButton, update };
}
/** The second render shows what the first one loaded. */
async function loaded(settings?: AppSettings, locale?: Locale, update = vi.fn()) {
	await render(settings, locale, update);
	return render(settings, locale, update);
}
const optionsOf = (element: El) => element.props.options as { value: string; label: string }[];
const unmount = () =>
	hooks.cleanups.forEach((cleanup) => {
		if (typeof cleanup === 'function') cleanup();
	});

describe('the Voice popup (spec/voice#voice-module)', () => {
	it('has the rows Voice, System-wide shortcut and Microphone', async () => {
		const view = await loaded();
		expect(
			view.elements.filter((element) => element.type === SettingsRow).map((row) => row.props.label)
		).toEqual(['Voice', 'System-wide shortcut', 'Microphone']);
		const uk = await loaded(settingsWith(), 'uk');
		expect(
			uk.elements.filter((element) => element.type === SettingsRow).map((row) => row.props.label)
		).toEqual([t('uk', 'Voice'), t('uk', 'System-wide shortcut'), t('uk', 'Microphone')]);
	});

	it('Voice lists the voices the provider reports; the first, its default, stands chosen while nothing else is', async () => {
		const view = await loaded();
		expect(bridge.readVoiceOptions).toHaveBeenCalled();
		expect(optionsOf(view.popup('Voice'))).toEqual([
			{ value: 'alloy', label: 'alloy' },
			{ value: 'ash', label: 'ash' },
			{ value: 'marin', label: 'marin' },
		]);
		expect(view.popup('Voice').props.value).toBe('alloy');
	});

	it("Voice keeps the provider's list as it is when one is chosen", async () => {
		const view = await loaded(
			settingsWith({ voice: { voice: 'marin', microphone: null, places: {} } })
		);
		expect(optionsOf(view.popup('Voice')).map((option) => option.value)).toEqual([
			'alloy',
			'ash',
			'marin',
		]);
		expect(view.popup('Voice').props.value).toBe('marin');
	});

	it("Voice stores a name, or null for the provider's default", async () => {
		const update = vi.fn();
		const view = await loaded(settingsWith(), 'en', update);
		(view.popup('Voice').props.onChange as (value: string) => void)('ash');
		expect(update).toHaveBeenLastCalledWith({
			voice: { voice: 'ash', microphone: null, places: {} },
		});
		const chosen = await loaded(
			settingsWith({ voice: { voice: 'ash', microphone: null, places: {} } }),
			'en',
			update
		);
		(chosen.popup('Voice').props.onChange as (value: string) => void)('alloy');
		expect(update).toHaveBeenLastCalledWith({
			voice: { voice: null, microphone: null, places: {} },
		});
		// The circle's kept places go along untouched.
		const places = { '1': { x: 0.5, y: 0.9 } };
		const placed = await loaded(
			settingsWith({ voice: { voice: null, microphone: null, places } }),
			'en',
			update
		);
		(placed.popup('Voice').props.onChange as (value: string) => void)('marin');
		expect(update).toHaveBeenLastCalledWith({
			voice: { voice: 'marin', microphone: null, places },
		});
	});

	it('Microphone lists `System default` first, then the input devices', async () => {
		const update = vi.fn();
		const view = await loaded(settingsWith(), 'en', update);
		expect(optionsOf(view.popup('Microphone'))).toEqual([
			{ value: '', label: 'System default' },
			{ value: 'built-in', label: 'MacBook Pro Microphone' },
			{ value: 'usb-1', label: 'usb-1' },
		]);
		(view.popup('Microphone').props.onChange as (value: string) => void)('built-in');
		expect(update).toHaveBeenLastCalledWith({
			voice: { voice: null, microphone: 'built-in', places: {} },
		});
		const uk = await loaded(settingsWith(), 'uk');
		expect(optionsOf(uk.popup(t('uk', 'Microphone')))[0]!.label).toBe(t('uk', 'System default'));
	});

	it('System-wide shortcut: the key of `Talk to Brigadir` with its caption', async () => {
		const view = await loaded();
		expect(view.key.props.value).toBe('Ctrl+Alt+CmdOrCtrl+Space');
		expect(view.key.props.label).toBe('Talk to Brigadir');
		expect(view.key.props.conflict).toBe(false);
		const row = view.row('System-wide shortcut');
		expect(row.props.hint).toBe('Works when Brigadir is in the background.');
		expect(row.props.warning).toBe(false);
		const uk = await loaded(settingsWith(), 'uk');
		expect(uk.row(t('uk', 'System-wide shortcut')).props.hint).toBe(
			t('uk', 'Works when Brigadir is in the background.')
		);
	});

	it('says `Taken by another app` in amber when the system refuses the registration', async () => {
		bridge.readVoiceOptions.mockImplementation(async () => ({ ...options, shortcutTaken: true }));
		const view = await loaded();
		const row = view.row('System-wide shortcut');
		expect(row.props.hint).toBe('Taken by another app');
		expect(row.props.warning).toBe(true);
		expect(view.key.props.conflict).toBe(true);
	});

	it('does not take a key another command holds and says who has it in amber', async () => {
		const update = vi.fn();
		const view = await loaded(settingsWith(), 'en', update);
		(view.key.props.onKey as (accelerator: string) => void)('Ctrl+CmdOrCtrl+5');
		expect(update).not.toHaveBeenCalled();
		const after = await render(settingsWith(), 'en', update);
		const row = after.row('System-wide shortcut');
		expect(row.props.hint).toBe('⌃⌘5 is already used by “Brigadir”.');
		expect(row.props.warning).toBe(true);
	});

	it('does not take a key the system keeps and says who has it', async () => {
		const update = vi.fn();
		const view = await loaded(settingsWith(), 'en', update);
		(view.key.props.onKey as (accelerator: string) => void)('CmdOrCtrl+Space');
		expect(update).not.toHaveBeenCalled();
		const row = (await render(settingsWith(), 'en', update)).row('System-wide shortcut');
		expect(row.props.hint).toBe('⌘Space is reserved by macOS: Spotlight.');
		expect(row.props.warning).toBe(true);
	});

	it('a free key becomes the keymap override of `voice`', async () => {
		const update = vi.fn();
		const view = await loaded(settingsWith(), 'en', update);
		(view.key.props.onKey as (accelerator: string) => void)('Ctrl+Alt+CmdOrCtrl+J');
		expect(update).toHaveBeenCalledTimes(1);
		expect(update).toHaveBeenCalledWith({
			keymap: {
				...defaultAppSettings.keymap,
				overrides: { voice: normalizeAccelerator('Ctrl+Alt+CmdOrCtrl+J') },
			},
		});
		const row = (await render(settingsWith(), 'en', update)).row('System-wide shortcut');
		expect(row.props.warning).toBe(false);
	});

	it('drops the menu keys while it records and gives them back after (keymap:recording)', async () => {
		const view = await loaded();
		expect(bridge.setShortcutRecording).toHaveBeenLastCalledWith(false);
		(view.key.props.onRecording as (on: boolean) => void)(true);
		const recording = await render();
		expect(recording.key.props.recording).toBe(true);
		expect(bridge.setShortcutRecording).toHaveBeenLastCalledWith(true);
		(recording.key.props.onRecording as (on: boolean) => void)(false);
		await render();
		expect(bridge.setShortcutRecording).toHaveBeenLastCalledWith(false);
		(view.key.props.onRecording as (on: boolean) => void)(true);
		await render();
		unmount();
		expect(bridge.setShortcutRecording).toHaveBeenLastCalledWith(false);
	});
});

describe('a sample of the voice (spec/voice#voice-sample)', () => {
	const play = (view: Awaited<ReturnType<typeof render>>) =>
		(view.sampleButton.props.onClick as () => void)();
	/** Main says the sample plays, stopped or could not play; the next render shows it. */
	const sampleIs = (state: VoiceSampleState) => published.sample!(state);

	it('a speaker button left of the list, `Play a sample`, plays the chosen voice — the provider’s first while none is chosen', async () => {
		const view = await loaded();
		const button = view.sampleButton;
		expect(button.props.label).toBe('Play a sample');
		expect(button.props['aria-pressed']).toBe(false);
		expect(button.props.held).toBe(false);
		expect(button.props.disabled).toBe(false);
		expect(walk(button.props.children).map((element) => element.type)).toEqual([Glyph]);
		expect((walk(button.props.children)[0]!.props as { name: string }).name).toBe('speaker');
		play(view);
		expect(bridge.voiceSample).toHaveBeenLastCalledWith('play', 'alloy');
		const chosen = await loaded(
			settingsWith({ voice: { voice: 'marin', microphone: null, places: {} } })
		);
		play(chosen);
		expect(bridge.voiceSample).toHaveBeenLastCalledWith('play', 'marin');
		const uk = await loaded(settingsWith(), 'uk');
		expect(uk.sampleButton.props.label).toBe(t('uk', 'Play a sample'));
	});

	it('choosing a voice plays its sample at once', async () => {
		const update = vi.fn();
		const view = await loaded(settingsWith(), 'en', update);
		(view.popup('Voice').props.onChange as (value: string) => void)('ash');
		expect(bridge.voiceSample).toHaveBeenLastCalledWith('play', 'ash');
		expect(update).toHaveBeenCalledTimes(1);
	});

	it('while it plays: the level bars of the voice on the pressed fill, `Stop the sample`, the caption `Playing a sample…`; a click stops it', async () => {
		await loaded();
		sampleIs({ kind: 'playing', voice: 'alloy' });
		const view = await render();
		const button = view.sampleButton;
		expect(button.props.label).toBe('Stop the sample');
		expect(button.props['aria-pressed']).toBe(true);
		expect(button.props.held).toBe(true);
		expect(button.props.disabled).toBe(false);
		const [bars] = walk(button.props.children);
		expect(bars!.type).toBe(VoiceBars);
		expect(bars!.props).toMatchObject({ size: 'sample', source: 'output' });
		expect(view.row('Voice').props.hint).toBe('Playing a sample…');
		expect(view.row('Voice').props.warning).toBe(false);
		play(view);
		expect(bridge.voiceSample).toHaveBeenLastCalledWith('stop', null);
		const uk = await render(settingsWith(), 'uk');
		expect(uk.row(t('uk', 'Voice')).props.hint).toBe(t('uk', 'Playing a sample…'));
		expect(uk.sampleButton.props.label).toBe(t('uk', 'Stop the sample'));
	});

	it('another choice while it plays plays the new voice', async () => {
		await loaded();
		sampleIs({ kind: 'playing', voice: 'alloy' });
		const playing = await render();
		(playing.popup('Voice').props.onChange as (value: string) => void)('marin');
		expect(bridge.voiceSample).toHaveBeenLastCalledWith('play', 'marin');
	});

	it('stopped, the button and the caption are back at rest', async () => {
		await loaded();
		sampleIs({ kind: 'playing', voice: 'alloy' });
		await render();
		sampleIs({ kind: 'idle' });
		const view = await render();
		expect(view.sampleButton.props.label).toBe('Play a sample');
		expect(view.row('Voice').props.hint).toBeUndefined();
	});

	it('a sample that cannot play says why in amber, with the texts of the problems', async () => {
		await loaded();
		sampleIs({ kind: 'problem', problem: 'signIn', resetSeconds: null });
		const view = await render();
		expect(view.row('Voice').props.hint).toBe('Codex sign-in needed');
		expect(view.row('Voice').props.warning).toBe(true);
		expect(view.sampleButton.props.label).toBe('Play a sample');
		sampleIs({ kind: 'problem', problem: 'unavailable', resetSeconds: null });
		expect((await render()).row('Voice').props.hint).toBe(
			'Voice is not available for this Codex account'
		);
	});

	it('is inactive while a voice session is live, and choosing a voice then plays nothing', async () => {
		published.voice = {
			kind: 'live',
			chat: 'c1',
			phase: 'listening',
			muted: false,
			line: '',
			tool: null,
			cards: [],
			unseen: false,
		};
		const update = vi.fn();
		const view = await loaded(settingsWith(), 'en', update);
		expect(view.sampleButton.props.disabled).toBe(true);
		(view.popup('Voice').props.onChange as (value: string) => void)('ash');
		expect(update).toHaveBeenCalledTimes(1);
		expect(bridge.voiceSample).not.toHaveBeenCalled();
	});

	it('is inactive when the provider lists no voices', async () => {
		bridge.readVoiceOptions.mockImplementation(async () => ({
			...options,
			availability: 'unavailable',
			voices: null,
		}));
		const view = await loaded();
		expect(view.sampleButton.props.disabled).toBe(true);
	});

	it('stops when the popup closes while it plays, and only then', async () => {
		await loaded();
		unmount();
		expect(bridge.voiceSample).not.toHaveBeenCalled();
		hooks.state = [];
		hooks.deps = [];
		hooks.cleanups = [];
		hooks.refs = [];
		await loaded();
		sampleIs({ kind: 'playing', voice: 'alloy' });
		await render();
		unmount();
		expect(bridge.voiceSample).toHaveBeenLastCalledWith('stop', null);
	});
});
