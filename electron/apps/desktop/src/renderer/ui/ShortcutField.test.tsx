import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { setShortcutPlatform, t, type Locale } from '@brigadir/core';
import { ShortcutField, shortcutConflictText } from './ShortcutField';

type Handlers = {
	onClick(): void;
	onKeyDown(event: unknown): void;
	onBlur(): void;
	'aria-label': string;
	disabled?: boolean;
	'data-conflict'?: boolean;
};
afterEach(() => setShortcutPlatform('darwin'));

/** The field's button as ShortcutField returns it (it has no hooks). */
function field(
	options: { recording?: boolean; value?: string | null; conflict?: boolean; locale?: Locale } = {}
) {
	const onRecording = vi.fn(),
		onKey = vi.fn();
	const props = {
		locale: options.locale ?? ('en' as Locale),
		label: 'Talk to Brigadir',
		value: options.value === undefined ? 'Ctrl+Alt+CmdOrCtrl+Space' : options.value,
		recording: options.recording ?? false,
		conflict: options.conflict ?? false,
		onRecording,
		onKey,
	};
	const button = ShortcutField(props) as ReactElement<Handlers>;
	return { button, html: renderToStaticMarkup(<ShortcutField {...props} />), onRecording, onKey };
}
const press = (
	key: string,
	mods: { meta?: boolean; ctrl?: boolean; alt?: boolean; shift?: boolean } = {},
	code?: string
) => ({
	key,
	code: code ?? (key.length === 1 && /[a-z]/i.test(key) ? `Key${key.toUpperCase()}` : ''),
	metaKey: Boolean(mods.meta),
	ctrlKey: Boolean(mods.ctrl),
	altKey: Boolean(mods.alt),
	shiftKey: Boolean(mods.shift),
	preventDefault: vi.fn(),
	stopPropagation: vi.fn(),
});

describe('the key field (spec/settings-modules-and-onboarding#settings-keys)', () => {
	it('shows the key and names the command with it', () => {
		const view = field();
		expect(view.html).toContain('⌃⌥⌘Space');
		expect(view.button.props['aria-label']).toBe('Talk to Brigadir · ⌃⌥⌘Space');
		expect(field({ value: null }).button.props['aria-label']).toBe('Talk to Brigadir · —');
	});

	it('a click starts recording; recording reads `Press keys…`', () => {
		const view = field();
		view.button.props.onClick();
		expect(view.onRecording).toHaveBeenCalledWith(true);
		expect(field({ recording: true }).html).toContain('Press keys…');
		expect(field({ recording: true, locale: 'uk' }).html).toContain(t('uk', 'Press keys…'));
	});

	it('a key ends recording and reports its accelerator', () => {
		const view = field({ recording: true });
		const event = press('j', { ctrl: true, alt: true, meta: true });
		view.button.props.onKeyDown(event);
		expect(view.onRecording).toHaveBeenCalledWith(false);
		expect(view.onKey).toHaveBeenCalledWith('Ctrl+Alt+CmdOrCtrl+J');
		expect(event.preventDefault).toHaveBeenCalled();
		expect(event.stopPropagation).toHaveBeenCalled();
	});

	it('a bare modifier keeps recording', () => {
		const view = field({ recording: true });
		view.button.props.onKeyDown(press('Shift', { shift: true }));
		expect(view.onRecording).not.toHaveBeenCalled();
		expect(view.onKey).not.toHaveBeenCalled();
	});

	it('Escape cancels without a key', () => {
		const view = field({ recording: true });
		view.button.props.onKeyDown(press('Escape'));
		expect(view.onRecording).toHaveBeenCalledWith(false);
		expect(view.onKey).not.toHaveBeenCalled();
	});

	it('leaving the field cancels recording; a field not recording ignores keys and blur', () => {
		const recording = field({ recording: true });
		recording.button.props.onBlur();
		expect(recording.onRecording).toHaveBeenCalledWith(false);
		expect(recording.onKey).not.toHaveBeenCalled();
		const idle = field();
		const event = press('j', { meta: true });
		idle.button.props.onKeyDown(event);
		idle.button.props.onBlur();
		expect(idle.onRecording).not.toHaveBeenCalled();
		expect(idle.onKey).not.toHaveBeenCalled();
		expect(event.preventDefault).not.toHaveBeenCalled();
	});

	it('marks a conflict', () => {
		expect(field({ conflict: true }).button.props['data-conflict']).toBe(true);
		expect(field().button.props['data-conflict']).toBeUndefined();
	});
});

describe('who holds a key (spec/settings-modules-and-onboarding#settings-keys)', () => {
	it('names the command that has it', () => {
		expect(
			shortcutConflictText('en', 'Ctrl+CmdOrCtrl+5', {
				kind: 'command',
				commandId: 'section-brigadir',
			})
		).toBe('⌃⌘5 is already used by “Brigadir”.');
	});

	it('names what macOS keeps', () => {
		expect(
			shortcutConflictText('en', 'CmdOrCtrl+Space', {
				kind: 'reserved',
				owner: 'macOS',
				name: 'Spotlight',
			})
		).toBe('⌘Space is reserved by macOS: Spotlight.');
	});

	it('names what Windows and Linux keep, in their spelling', () => {
		setShortcutPlatform('win32');
		expect(
			shortcutConflictText('en', 'Alt+F4', {
				kind: 'reserved',
				owner: 'system',
				name: 'Close the window',
			})
		).toBe('Alt+F4 is reserved by the system: Close the window.');
	});

	it("names the app's fixed items", () => {
		expect(
			shortcutConflictText('en', 'CmdOrCtrl+,', {
				kind: 'reserved',
				owner: 'app',
				name: 'Settings…',
			})
		).toBe('⌘, is reserved by the app: Settings….');
	});

	it('reads in Ukrainian', () => {
		const text = shortcutConflictText('uk', 'Ctrl+CmdOrCtrl+5', {
			kind: 'command',
			commandId: 'section-brigadir',
		});
		expect(text).toBe(
			t('uk', '{key} is already used by “{name}”.')
				.replace('{key}', '⌃⌘5')
				.replace('{name}', t('uk', 'Brigadir (section)'))
		);
		expect(text).not.toContain('already used');
	});
});
