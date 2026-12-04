import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultModules, t, type Locale } from '@brigadir/core';
import { ModuleList } from './ModuleList';
import { modulesWithSettings } from './ModuleSettings';

// Runs before the imports: ModuleSettings loads the remote access store, which reads the preload's bridge at once.
vi.hoisted(() => {
	const bridge = new Proxy({}, { get: () => () => Promise.resolve(null) });
	Object.assign(globalThis, { window: { brigadir: bridge } });
});

const list = (voice: boolean, locale: Locale = 'en') =>
	renderToStaticMarkup(
		<ModuleList
			locale={locale}
			modules={{ ...defaultModules, voice }}
			onChange={() => {}}
			onSettings={{ voice: () => {} }}
		/>
	);
/** The ⚙ button of one module's row. */
const settingsButton = (html: string, module: string) =>
	html.match(new RegExp(`<button[^>]*data-module-settings-button="${module}"[^>]*>`))?.[0] ?? null;

describe('the Voice module in Settings ▸ Modules (spec/voice#voice-module)', () => {
	it('has a settings popup', () => {
		expect(modulesWithSettings).toContain('voice');
	});

	it('its row reads `Voice` · `Talk to Brigadir by voice from any screen.`', () => {
		const html = list(false);
		expect(html).toContain('data-module="voice"');
		expect(html).toContain('Talk to Brigadir by voice from any screen.');
	});

	it('names its ⚙ `Voice settings` while it is on, in English and Ukrainian', () => {
		const en = settingsButton(list(true), 'voice');
		expect(en).not.toBeNull();
		expect(en).toContain('aria-label="Voice settings"');
		const uk = settingsButton(list(true, 'uk'), 'voice');
		expect(uk).toContain(`aria-label="${t('uk', 'Voice settings')}"`);
		expect(t('uk', 'Voice settings')).not.toBe('Voice settings');
	});

	it('a module that is off has no ⚙', () => {
		expect(settingsButton(list(false), 'voice')).toBeNull();
	});
});
