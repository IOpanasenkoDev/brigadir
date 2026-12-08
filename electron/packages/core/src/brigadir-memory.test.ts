import { describe, expect, it } from 'vitest';
import {
	isMemoryAction,
	memoryActive,
	memoryBlock,
	memoryCount,
	memoryDocOf,
	memoryLimits,
	memoryMatch,
	memoryNotices,
	memoryPassLines,
	memoryPassPrompt,
	memoryPersonOf,
	memorySearch,
	memorySecret,
	memorySlackMessage,
	memorySlackUndone,
	type MemoryEntry,
} from './brigadir-memory';

let ids = 0;
function entry(patch: Partial<MemoryEntry> = {}): MemoryEntry {
	ids += 1;
	return {
		id: `entry-${String(ids).padStart(4, '0')}`,
		kind: 'fact',
		text: `fact ${ids}`,
		source: { kind: 'manual' },
		created: '2026-12-01T10:00:00.000Z',
		updated: '2026-12-01T10:00:00.000Z',
		seen: true,
		...patch,
	};
}
const projects = [
	{ id: 'p1', name: 'b2c' },
	{ id: 'p2', name: 'admin' },
];
const bytes = (value: string) => Buffer.byteLength(value, 'utf8');

describe('the memory file (spec/settings-modules-and-onboarding#memory-store)', () => {
	it('reads a file that does not parse as empty and drops the entries that do not', () => {
		expect(memoryDocOf(null)).toEqual({ schemaVersion: 1, entries: [] });
		expect(memoryDocOf('garbage')).toEqual({ schemaVersion: 1, entries: [] });
		const good = entry({ person: { name: 'Olia', slackId: 'U3QA' } });
		const doc = memoryDocOf({
			schemaVersion: 1,
			entries: [
				good,
				{ ...entry(), id: 'BAD ID' },
				{ ...entry(), kind: 'rumor' },
				{ ...entry(), text: '   ' },
				{ ...entry(), text: 'x'.repeat(memoryLimits.text + 1) },
				{ ...entry(), person: { name: 'Olia', slackId: 'olia' } },
				{ ...entry(), source: { kind: 'email' } },
				{ ...entry(), undone: { text: 'a', removed: false } },
			],
		});
		expect(doc.entries).toEqual([good]);
	});
	it('takes only the actions the window may ask for', () => {
		expect(isMemoryAction({ kind: 'forget', id: 'entry-0001' })).toBe(true);
		expect(isMemoryAction({ kind: 'forget', id: '../x' })).toBe(false);
		expect(isMemoryAction({ kind: 'undo', id: 'entry-0001', text: 'Olia is QA' })).toBe(true);
		expect(isMemoryAction({ kind: 'undo', id: 'entry-0001' })).toBe(false);
		expect(isMemoryAction({ kind: 'add', text: 'x', fact: 'fact', project: null })).toBe(true);
		expect(isMemoryAction({ kind: 'add', text: 'x', fact: 'rumor', project: null })).toBe(false);
		expect(isMemoryAction({ kind: 'add', text: 'x', fact: 'fact' })).toBe(false);
		expect(isMemoryAction({ kind: 'edit', id: 'entry-0001', text: 'y', project: null })).toBe(true);
		expect(isMemoryAction({ kind: 'restore', entry: entry() })).toBe(true);
		expect(isMemoryAction({ kind: 'restore', entry: { id: 'entry-0001' } })).toBe(false);
		expect(isMemoryAction({ kind: 'seen', ids: ['entry-0001', 'entry-0002'] })).toBe(true);
		expect(isMemoryAction({ kind: 'seen', ids: ['x'] })).toBe(false);
		expect(isMemoryAction({ kind: 'wipe' })).toBe(false);
	});
});

describe('secrets are never kept (spec/settings-modules-and-onboarding#memory-what)', () => {
	it('refuses tokens, keys and passwords', () => {
		for (const secret of [
			'the bot token is xoxb-1234567890-abcdefghij',
			'xapp-1-A0123-4567-abcdef',
			'openai key sk-proj_abcdefghijklmnopqrstuv',
			'use ghp_abcdefghijklmnopqrstuvwxyz0123456789',
			'github_pat_11ABCDEFG0123456789_abcdefghijklmnop',
			'AWS AKIAIOSFODNN7EXAMPLE for the bucket',
			'-----BEGIN OPENSSH PRIVATE KEY-----',
			'password: hunter2!',
			'Пароль = qwerty123',
			'api key=abcd1234',
			'токен: 0a1b2c3d',
			'the key is aB3dE5fG7hJ9kL1mN3pQ5rS7tV9wX1yZ3aB5cD7eF9',
			'signing key aB3dE5fG7hJ9kL1mN3pQ5rS7tV9wX1yZ3aB5cD7eF9== for staging',
			// Base64 padding marks a key even in lowercase hex.
			'the old key 4f3c2a1b0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5b4a3f== for staging',
		])
			expect(memorySecret(secret), secret).toBe(true);
	});
	it('keeps ordinary facts, links and file paths, long ones included', () => {
		for (const plain of [
			'Olia <@U3QA> is the lead QA',
			'Release notes go to #qa-releases',
			'The password policy lives in docs/security.md',
			'Tokens are rotated by the platform team on Mondays',
			'Logs: /Users/andy/devel/brigadir/electron/apps/desktop/src/main/brigadir-memory-cursors-0123456789.ts',
			'See apps/desktop/src/renderer/components/a-very-long-component-file-name-2026.tsx',
			'https://acme.slack.com/archives/C0DEPLOY/p1793354520000100',
			'Builds sit in dist/Brigadir-1.24.0-arm64-with-a-long-suffix-for-testing-0001.dmg',
			// A git hash is lowercase hex; a long name of short words with digits is no key either.
			'The release commit is 3c31cf5ad2d1d26129ec8106abda8db479153bd4 on main',
			'release-2026-12-candidate-for-the-mobile-app-x1',
		])
			expect(memorySecret(plain), plain).toBe(false);
	});
});

describe('the Memory block (spec/settings-modules-and-onboarding#memory-recall)', () => {
	it('puts the most recently used first and stays within 16 KiB of UTF-8', () => {
		// Cyrillic is two bytes a letter: the cap counts bytes, not characters.
		const many = Array.from({ length: 80 }, (_, index) =>
			entry({
				text: `${'я'.repeat(400)} ${index}`,
				updated: `2026-12-01T10:${String(index).padStart(2, '0')}:00.000Z`,
			})
		);
		const used = entry({ text: 'used one', used: '2026-12-08T09:00:00.000Z' });
		const block = memoryBlock([...many, used], projects);
		const lines = block.split('\n');
		expect(bytes(block)).toBeLessThanOrEqual(memoryLimits.block);
		expect(lines.length).toBeLessThan(81);
		expect(lines.length).toBeGreaterThan(15);
		expect(lines[0]).toBe(`- [${used.id}] (fact) used one`);
		// Then by when it was updated, newest first.
		expect(lines[1]).toContain(` ${79}`);
		expect(lines[2]).toContain(` ${78}`);
	});
	it('shows the entries of the projects in scope and those of none; a taken-back new fact is not there', () => {
		const none = entry({ text: 'everywhere' }),
			b2c = entry({ text: 'b2c only', project: 'p1' }),
			admin = entry({
				kind: 'person',
				text: 'Olia leads QA',
				project: 'p2',
				person: { name: 'Olia', slackId: 'U3QA' },
			}),
			gone = entry({ text: 'taken back', undone: { text: 'taken back', removed: true } });
		const all = [none, b2c, admin, gone];
		expect(memoryBlock(all, projects, ['p1']).split('\n')).toEqual([
			`- [${none.id}] (fact) everywhere`,
			`- [${b2c.id}] (fact) b2c only · project: b2c`,
		]);
		expect(memoryBlock(all, projects)).toContain(
			`- [${admin.id}] (person) Olia leads QA · person: Olia <@U3QA> · project: admin`
		);
		expect(memoryBlock(all, projects)).not.toContain('taken back');
		expect(memoryBlock([], projects)).toBe('');
	});
});

describe('matching and search', () => {
	it('changes the same person by Slack ID or name, any other kind by the same text', () => {
		const olia = entry({
			kind: 'person',
			text: 'Olia leads QA',
			person: { name: 'Olia K', slackId: 'U3QA' },
		});
		const place = entry({ kind: 'place', text: 'Releases go to #qa' });
		const gone = entry({ text: 'old', undone: { text: 'old', removed: true } });
		const list = [olia, place, gone];
		expect(
			memoryMatch(list, { kind: 'person', text: 'x', person: { name: 'Other', slackId: 'U3QA' } })
		).toBe(olia);
		expect(memoryMatch(list, { kind: 'person', text: 'x', person: { name: '  olia   k ' } })).toBe(
			olia
		);
		expect(memoryMatch(list, { kind: 'place', text: 'releases  GO to #qa ' })).toBe(place);
		expect(memoryMatch(list, { kind: 'fact', text: 'Releases go to #qa' })).toBeNull();
		expect(memoryMatch(list, { kind: 'fact', text: 'old' })).toBeNull();
		expect(memoryActive(gone)).toBe(false);
	});
	it('finds by words in text, person and project, most hits first, at most 20', () => {
		const olia = entry({
			kind: 'person',
			text: 'Olia leads QA',
			person: { name: 'Olia', slackId: 'U3QA' },
			project: 'p1',
		});
		const qa = entry({ kind: 'place', text: 'QA reports go to #qa' });
		const other = entry({ text: 'Deploys on Fridays' });
		expect(memorySearch([qa, olia, other], 'olia qa b2c', projects)).toEqual([olia, qa]);
		expect(memorySearch([qa, olia, other], 'u3qa', projects)).toEqual([olia]);
		expect(memorySearch([qa, olia, other], 'nothing here', projects)).toEqual([]);
		const lots = Array.from({ length: 30 }, () => entry({ text: 'deploy step' }));
		expect(memorySearch(lots, 'deploy', projects)).toHaveLength(20);
		expect(memorySearch(lots, ' ', projects)).toHaveLength(20);
	});
	it('gives the notices of a chat or a task, oldest first', () => {
		const late = entry({
			source: { kind: 'chat', chat: 'c1' },
			updated: '2026-12-02T10:00:00.000Z',
		});
		const early = entry({
			source: { kind: 'chat', chat: 'c1' },
			updated: '2026-12-01T10:00:00.000Z',
		});
		const task = entry({ source: { kind: 'task', task: { projectId: 'p1', id: 't1' }, turn: 4 } });
		const elsewhere = entry({ source: { kind: 'chat', chat: 'c2' } });
		const all = [late, task, early, elsewhere];
		expect(memoryNotices(all, { chat: 'c1' })).toEqual([early, late]);
		expect(memoryNotices(all, { task: { projectId: 'p1', id: 't1' } })).toEqual([task]);
		expect(memoryNotices(all, { task: { projectId: 'p2', id: 't1' } })).toEqual([]);
	});
});

describe('the memory pass (spec/settings-modules-and-onboarding#memory-sources)', () => {
	it('asks in English with the messages numbered and the memory as it is', () => {
		const prompt = memoryPassPrompt({
			messages: [
				{ n: 1, text: 'fix the button' },
				{ n: 2, text: 'запамʼятай:\n  релізи  в #qa' },
			],
			block: '',
			projects: ['b2c', 'admin'],
			project: 'b2c',
		});
		expect(prompt).toContain('Projects: b2c, admin. This task’s project: b2c.');
		expect(prompt).toContain('Memory now (id, kind, text):\n(empty)');
		expect(prompt).toContain('[1] fix the button\n[2] запамʼятай: релізи в #qa');
		expect(prompt).toContain('`NONE`');
	});
	it('reads save and update lines and drops what does not parse', () => {
		const lines = memoryPassLines(
			[
				'Here is what I found:',
				'`memory_save {"from": 2, "kind": "place", "text": "  Releases go to #qa  ", "project": " b2c "}`',
				'memory_save {"from": 1, "kind": "person", "text": "Olia leads QA", "person": {"name": " Olia ", "slackId": "<@U3QA>"}}',
				'memory_save {"from": 1, "kind": "person", "text": "Petro", "person": {"name": "Petro", "slackId": "petro"}, "project": "  "}',
				'memory_update {"from": 3, "id": "entry-0001", "text": "Olia left; Ira leads QA"}',
				'memory_update {"from": 3, "text": "no id"}',
				'memory_save {"from": 1, "kind": "rumor", "text": "x"}',
				'memory_save {"from": "x", "kind": "fact", "text": "no number"}',
				'memory_save {"from": 1, "kind": "fact", "text": "   "}',
				'memory_save {"from": 1, "kind": "fact", "text": broken}',
				'memory_save ["from", 1]',
				'NONE',
				'memory_save {"from": 1, "kind": "fact", "text": "inline"} and more words',
			].join('\r\n')
		);
		expect(lines).toEqual([
			{
				kind: 'save',
				from: 2,
				fact: 'place',
				text: 'Releases go to #qa',
				project: 'b2c',
				person: null,
			},
			{
				kind: 'save',
				from: 1,
				fact: 'person',
				text: 'Olia leads QA',
				project: null,
				person: { name: 'Olia', slackId: 'U3QA' },
			},
			{
				kind: 'save',
				from: 1,
				fact: 'person',
				text: 'Petro',
				project: null,
				person: { name: 'Petro' },
			},
			{ kind: 'update', from: 3, id: 'entry-0001', text: 'Olia left; Ira leads QA' },
		]);
		expect(memoryPassLines('NONE')).toEqual([]);
	});
	it('keeps at most 10 lines and cuts a long text to 500 characters', () => {
		const said = Array.from(
			{ length: 14 },
			(_, index) => `memory_save {"from": 1, "kind": "fact", "text": "fact ${index}"}`
		).join('\n');
		const lines = memoryPassLines(said);
		expect(lines).toHaveLength(10);
		expect(lines.at(-1)).toMatchObject({ text: 'fact 9' });
		const long = memoryPassLines(
			`memory_save {"from": 1, "kind": "fact", "text": "${'a'.repeat(900)}"}`
		);
		expect(long[0]).toMatchObject({ text: 'a'.repeat(memoryLimits.text) });
	});
	it('takes a Slack ID only in Slack’s own form', () => {
		expect(memoryPersonOf({ name: 'Olia', slackId: 'U3QA' })).toEqual({
			name: 'Olia',
			slackId: 'U3QA',
		});
		expect(memoryPersonOf({ name: 'Olia', slackId: '<@W0ABC>' })).toEqual({
			name: 'Olia',
			slackId: 'W0ABC',
		});
		expect(memoryPersonOf({ name: 'Olia', slackId: 'u3qa' })).toEqual({ name: 'Olia' });
		expect(memoryPersonOf({ name: '  ' })).toBeNull();
		expect(memoryPersonOf('Olia')).toBeNull();
	});
});

describe('the count of facts (rule 9)', () => {
	it('has four Ukrainian forms', () => {
		expect(memoryCount('uk', 1)).toBe('1 факт');
		expect(memoryCount('uk', 21)).toBe('21 факт');
		expect(memoryCount('uk', 2)).toBe('2 факти');
		expect(memoryCount('uk', 24)).toBe('24 факти');
		expect(memoryCount('uk', 0)).toBe('0 фактів');
		expect(memoryCount('uk', 5)).toBe('5 фактів');
		expect(memoryCount('uk', 11)).toBe('11 фактів');
		expect(memoryCount('uk', 1.5)).toBe('1,5 факту');
	});
	it('has one and other in English, numbers formatted', () => {
		expect(memoryCount('en', 1)).toBe('1 fact');
		expect(memoryCount('en', 0)).toBe('0 facts');
		expect(memoryCount('en', 1000)).toBe('1,000 facts');
	});
});

describe('the bot’s DM with Undo (spec/settings-modules-and-onboarding#memory-notices)', () => {
	const facts = [
		{ id: 'entry-0001', text: 'Olia <@U3QA> leads QA & releases' },
		{ id: 'entry-0002', text: 'Releases go to #qa' },
	];
	it('has a title, a section with Undo per fact and the link to the message', () => {
		const message = memorySlackMessage(
			facts,
			{ permalink: 'https://acme.slack.com/archives/C1/p1', channel: '#deploy' },
			'en',
			'brigadir_memory'
		);
		expect(message.text).toBe(
			'🧠 *Remembered*\n• Olia <@U3QA> leads QA & releases\n• Releases go to #qa'
		);
		expect(message.blocks).toEqual([
			{ type: 'section', text: { type: 'mrkdwn', text: '🧠 *Remembered*' } },
			{
				type: 'section',
				block_id: 'memory_0',
				text: { type: 'mrkdwn', text: '• Olia &lt;@U3QA&gt; leads QA &amp; releases' },
				accessory: {
					type: 'button',
					action_id: 'brigadir_memory:0',
					text: { type: 'plain_text', text: 'Undo', emoji: true },
					value: JSON.stringify(facts[0]),
				},
			},
			{
				type: 'section',
				block_id: 'memory_1',
				text: { type: 'mrkdwn', text: '• Releases go to #qa' },
				accessory: {
					type: 'button',
					action_id: 'brigadir_memory:1',
					text: { type: 'plain_text', text: 'Undo', emoji: true },
					value: JSON.stringify(facts[1]),
				},
			},
			{
				type: 'context',
				elements: [
					{ type: 'mrkdwn', text: 'from <https://acme.slack.com/archives/C1/p1|#deploy>' },
				],
			},
		]);
	});
	it('speaks Ukrainian and names the message when the channel is unknown', () => {
		const message = memorySlackMessage(
			facts.slice(0, 1),
			{ permalink: null, channel: null },
			'uk',
			'brigadir_memory'
		);
		expect(message.text.startsWith('🧠 *Запамʼятав*\n')).toBe(true);
		expect(message.blocks[1]).toMatchObject({
			accessory: { text: { text: 'Скасувати' } },
		});
		expect(message.blocks.at(-1)).toEqual({
			type: 'context',
			elements: [{ type: 'mrkdwn', text: 'з повідомлення' }],
		});
	});
	it('strikes the undone fact through and takes its button away, the rest as they were', () => {
		const { blocks } = memorySlackMessage(
			facts,
			{ permalink: null, channel: 'qa' },
			'en',
			'brigadir_memory'
		);
		const after = memorySlackUndone(blocks, 'memory_1', 'en');
		expect(after[0]).toEqual(blocks[0]);
		expect(after[1]).toEqual(blocks[1]);
		expect(after[3]).toEqual(blocks[3]);
		expect(after[2]).toEqual({
			type: 'section',
			block_id: 'memory_1',
			text: { type: 'mrkdwn', text: '• ~Releases go to #qa~ · _Undone_' },
		});
		expect(memorySlackUndone(blocks, 'memory_0', 'uk')[1]).toMatchObject({
			text: { text: '• ~Olia &lt;@U3QA&gt; leads QA &amp; releases~ · _Повернуто_' },
		});
		expect(memorySlackUndone(blocks, 'memory_9', 'en')).toEqual(blocks);
	});
});
