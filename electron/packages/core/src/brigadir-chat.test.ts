import { describe, expect, it } from 'vitest';
import {
	brigadirCards,
	brigadirChatPrompt,
	brigadirChatTitle,
	isBrigadirChatMeta,
	brigadirSecretGuides,
	brigadirSecretPage,
	brigadirSecretScopes,
	isBrigadirChatRow,
	isBrigadirSetupLink,
	missingSlackScopes,
	slackManifest,
	slackManifestLink,
	type BrigadirChatRow,
} from './brigadir-chat';
import { slackUserScopes } from './slack-inbox';
import { t } from './messages';

describe('Brigadir chat (spec/settings-modules-and-onboarding#brigadir-chat)', () => {
	it('keeps the latest state of each card in the order cards came', () => {
		const rows: BrigadirChatRow[] = [
			{
				seq: 1,
				at: 'a',
				kind: 'card',
				card: { type: 'secret', id: 's', kind: 'slackBotToken', state: 'waiting' },
			},
			{
				seq: 2,
				at: 'b',
				kind: 'card',
				card: {
					type: 'link',
					id: 'l',
					url: 'u',
					label: 'x',
					title: 't',
					detail: 'd',
					opened: false,
				},
			},
			{
				seq: 3,
				at: 'c',
				kind: 'card',
				card: {
					type: 'secret',
					id: 's',
					kind: 'slackBotToken',
					state: 'connected',
					result: '@Jarvis',
				},
			},
		];
		expect(
			brigadirCards(rows).map((card) => `${card.id}:${'state' in card ? card.state : ''}`)
		).toEqual(['s:connected', 'l:']);
		expect(rows.every(isBrigadirChatRow)).toBe(true);
		expect(
			isBrigadirChatRow({ seq: 1, at: 'a', kind: 'card', card: { type: 'nope', id: 'x' } })
		).toBe(false);
	});
	it('names a chat from its first line', () => {
		expect(brigadirChatTitle('  налаштуй слак\nбот Jarvis')).toBe('налаштуй слак');
		expect(brigadirChatTitle('x'.repeat(100))).toHaveLength(80);
	});
	it('builds the Slack manifest link with every scope and event, and opens only Slack app pages', () => {
		const manifest = slackManifest('Jarvis');
		expect(manifest.features.bot_user.display_name).toBe('Jarvis');
		expect(manifest.settings.socket_mode_enabled).toBe(true);
		expect(manifest.oauth_config.scopes.bot).toContain('users:read');
		expect(manifest.oauth_config.scopes.bot).not.toContain('reactions:write');
		const link = slackManifestLink('Jarvis');
		expect(link.startsWith('https://api.slack.com/apps?new_app=1&manifest_json=')).toBe(true);
		expect(JSON.parse(decodeURIComponent(link.split('manifest_json=')[1]!))).toEqual(manifest);
		expect(isBrigadirSetupLink(link)).toBe(true);
		expect(isBrigadirSetupLink('https://api.slack.com/apps/A123/oauth')).toBe(true);
		expect(isBrigadirSetupLink('https://evil.example/apps')).toBe(false);
		expect(isBrigadirSetupLink('http://api.slack.com/apps')).toBe(false);
	});
	it('names the scopes a token lacks', () => {
		expect(missingSlackScopes('chat:write,users:read')).toContain('im:history');
		expect(missingSlackScopes(null)).toHaveLength(8);
		expect(missingSlackScopes(null)).not.toContain('reactions:write');
	});
});

describe('Brigadir chat memory (spec/settings-modules-and-onboarding#memory-recall)', () => {
	it('carries the Memory block and its tools only when memory is there', () => {
		const prompt = (memory?: string) =>
			brigadirChatPrompt({
				text: 'hi',
				language: 'en',
				today: '2026-12-08',
				project: null,
				scoped: false,
				projects: [],
				facts: '',
				settings: '',
				setups: '',
				memory,
			});
		expect(prompt('- [entry-0001] (fact) Deploys on Fridays')).toContain(
			"Memory (what you keep about the person's work; id, kind, text):\n- [entry-0001] (fact) Deploys on Fridays"
		);
		expect(prompt('')).toContain('id, kind, text):\n(empty)');
		expect(prompt('')).toContain('memory_save it at once without asking');
		expect(prompt()).not.toContain('Memory (');
		expect(prompt()).not.toContain('memory_save');
	});
});

describe('Brigadir chat attachments (spec/composer#chat-composer)', () => {
	it("keeps the message's attachments in its row, within the prompt's limits", () => {
		const item = {
			id: '0b1c2d3e-0000-4000-8000-000000000001',
			name: 'shot.png',
			kind: 'image' as const,
			bytes: 10,
		};
		const row = { seq: 1, at: '2026-11-21T10:00:00Z', kind: 'prompt', text: 'see' };
		expect(isBrigadirChatRow({ ...row, attachments: [item] })).toBe(true);
		expect(isBrigadirChatRow({ ...row, attachments: Array(11).fill(item) })).toBe(false);
		expect(isBrigadirChatRow({ ...row, attachments: 'x' })).toBe(false);
	});
});

describe('Secret card guide (spec/settings-modules-and-onboarding#secret-guide)', () => {
	it("links the page of the person's app where each token is made", () => {
		expect(brigadirSecretPage('slackUserToken', 'A1')).toBe('https://api.slack.com/apps/A1/oauth');
		expect(brigadirSecretPage('slackBotToken', 'A1')).toBe('https://api.slack.com/apps/A1/oauth');
		expect(brigadirSecretPage('slackAppToken', 'A1')).toBe('https://api.slack.com/apps/A1/general');
		expect(brigadirSecretPage('slackUserToken', null)).toBe('https://api.slack.com/apps');
	});
	it('names the user scopes and says every step in both languages', () => {
		expect(brigadirSecretScopes('slackUserToken')).toBe(slackUserScopes.join(', '));
		expect(brigadirSecretScopes('slackBotToken')).toBe('');
		for (const guide of Object.values(brigadirSecretGuides))
			for (const key of [guide.what, ...guide.steps]) expect(t('uk', key)).not.toBe(key);
	});
	it('binds a chat to one project and tells the agent so (spec/settings-modules-and-onboarding#project-chat)', () => {
		const meta = { id: 'chat-0001', title: '', createdAt: 'x', updatedAt: 'x', archived: false };
		expect(isBrigadirChatMeta(meta)).toBe(true);
		expect(isBrigadirChatMeta({ ...meta, project: 'p1' })).toBe(true);
		expect(isBrigadirChatMeta({ ...meta, project: '' })).toBe(false);
		const prompt = (scoped: boolean) =>
			brigadirChatPrompt({
				text: 'hi',
				language: 'en',
				today: '2026-12-02',
				project: 'b2c',
				scoped,
				projects: [{ name: 'b2c', path: '/p/b2c' }],
				facts: '',
				settings: '',
				setups: '',
			});
		expect(prompt(true)).toContain('This chat is about the project b2c — this directory.');
		expect(prompt(true)).toContain('The project (name — folder):\n- b2c — /p/b2c');
		expect(prompt(false)).toContain('Open project: b2c — this directory.');
	});
});
