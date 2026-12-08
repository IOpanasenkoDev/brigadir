import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Attachments, SessionStore } from '@brigadir/persistence';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppServerPeer } from '../../../../packages/transport/fixtures/app-server-peer';
import {
	brigadirCards,
	defaultAppSettings,
	type AppSettings,
	type BrigadirChatEvent,
	attachmentToken,
	projectToken,
	taskToken,
} from '@brigadir/core';
import { BrigadirChats, type BrigadirChatDeps } from './brigadir-chats';
import { TodoStore } from './todo-store';

const roots: string[] = [];
afterEach(async () => {
	for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});
async function setup(over: Partial<BrigadirChatDeps> = {}) {
	const root = await mkdtemp(join(tmpdir(), 'brigadir-chat-'));
	roots.push(root);
	let settings: AppSettings = structuredClone(defaultAppSettings);
	const events: BrigadirChatEvent[] = [],
		created: unknown[] = [],
		opened: string[] = [],
		notes: string[] = [];
	const slackState = { bot: false, app: false, memberId: false, listening: false, user: false };
	const deps: BrigadirChatDeps = {
		root,
		mcp: {
			register: async () => ({ name: 'brigadir', command: 'x', args: [], env: [] }),
			unregister: () => {},
		},
		send: (event) => events.push(event),
		locale: () => 'en',
		settings: () => settings,
		saveSettings: async (next) => {
			settings = next;
		},
		openSettings: (key) => key === 'taskColumns',
		openRemoteSettings: () => {},
		projects: async () => [{ id: 'p1', name: 'b2c', path: '/tmp/b2c' }],
		openProject: () => 'p1',
		facts: async () => ({
			text: '- t1 «ATT»',
			tasks: [{ projectId: 'p1', id: 't1', title: 'ATT' }],
		}),
		choice: () => ({ provider: 'claude', model: null }),
		today: () => '2026-11-20',
		createTask: async (input) => {
			created.push(input);
			return { projectId: input.projectId, id: 'new' };
		},
		sendToTask: async () => 'sent',
		askTask: async () => 'because',
		openTask: () => {},
		createNote: async (_project, text) => {
			notes.push(text);
			return 'n1';
		},
		openExternal: (url) => opened.push(url),
		slack: {
			connectBot: async (token) => {
				if (token === 'bad') throw new Error('invalid_auth');
				slackState.bot = true;
				return {
					bot: 'Jarvis',
					team: 'acme',
					scopes: token === 'few' ? 'chat:write' : null,
					appId: 'A1',
				};
			},
			connectApp: async () => {
				slackState.app = true;
			},
			connectUser: async (token) => {
				if (token === 'bad') throw new Error('invalid_auth');
				slackState.user = true;
				return { user: 'andy', team: 'acme', missing: token === 'few' ? ['search:read'] : [] };
			},
			state: () => slackState,
		},
		...over,
	};
	const chats = new BrigadirChats(deps);
	const chat = await chats.create();
	const tool = (name: string, args: Record<string, unknown>) =>
		(
			chats as unknown as {
				tool(chat: string, method: string, params: unknown, signal: AbortSignal): Promise<unknown>;
			}
		).tool(chat.id, name, args, new AbortController().signal);
	const cards = async () => brigadirCards((await chats.read(chat.id)).rows);
	const until = async (check: () => Promise<boolean>) => {
		for (let i = 0; i < 100 && !(await check()); i++)
			await new Promise((resolve) => setTimeout(resolve, 10));
	};
	return {
		chats,
		chat,
		tool,
		cards,
		until,
		events,
		created,
		opened,
		notes,
		get settings() {
			return settings;
		},
	};
}

it('changes a setting with a card the person can undo (spec/settings-modules-and-onboarding#brigadir-chat-cards)', async () => {
	const test = await setup();
	expect(await test.tool('settings_set', { key: 'typography.editor.size', value: 13 })).toEqual({
		key: 'typography.editor.size',
		before: 12,
		after: 13,
	});
	expect(test.settings.typography.editor.size).toBe(13);
	const [card] = await test.cards();
	expect(card).toMatchObject({
		type: 'setting',
		state: 'done',
		before: 12,
		after: 13,
		place: 'Settings ▸ Appearance ▸ Editor ▸ Size',
	});
	await test.chats.undo(test.chat.id, card!.id);
	expect(test.settings.typography.editor.size).toBe(12);
	expect((await test.cards())[0]).toMatchObject({ state: 'undone' });
	await expect(test.chats.undo(test.chat.id, card!.id)).rejects.toThrow('Nothing to undo');
	await expect(
		test.tool('settings_set', { key: 'typography.editor.size', value: 99 })
	).rejects.toThrow('takes 8–24');
});

it('holds a change behind Apply until the person answers', async () => {
	const test = await setup();
	const call = test.tool('settings_set', { key: 'modules.browser', value: false });
	await test.until(async () => (await test.cards()).length > 0);
	const [card] = await test.cards();
	expect(card).toMatchObject({ state: 'pending' });
	expect(test.settings.modules.browser).toBe(true);
	expect(test.chats.answer(test.chat.id, card!.id, 'apply')).toBe(true);
	await call;
	expect(test.settings.modules.browser).toBe(false);
	const cancelled = test.tool('settings_set', { key: 'modules.notes', value: false });
	await test.until(async () => (await test.cards()).length > 1);
	test.chats.answer(test.chat.id, (await test.cards())[1]!.id, 'cancel');
	expect(await cancelled).toBe('The person cancelled the change.');
	expect(test.settings.modules.notes).toBe(true);
});

it('takes a secret from its card, never through the agent, and tells the agent only the check', async () => {
	const test = await setup();
	const call = test.tool('secret_request', { kind: 'slackBotToken' });
	await test.until(async () => (await test.cards()).some((card) => card.type === 'secret'));
	const secret = () => test.cards().then((cards) => cards.find((card) => card.type === 'secret')!);
	// spec/settings-modules-and-onboarding#secret-guide: before the app's id is known, the guide links the list of the person's apps.
	expect(await secret()).toMatchObject({ page: 'https://api.slack.com/apps' });
	test.chats.answer(test.chat.id, (await secret()).id, 'secret', 'bad');
	await test.until(
		async () =>
			(await secret()).type === 'secret' &&
			((await secret()) as { state: string }).state === 'error'
	);
	expect(await secret()).toMatchObject({ state: 'error', result: 'invalid_auth' });
	test.chats.answer(test.chat.id, (await secret()).id, 'secret', 'few');
	const answer = String(await call);
	expect(answer).toContain('lacks scopes');
	expect(answer).not.toContain('few');
	expect(await secret()).toMatchObject({
		state: 'scopes',
		link: 'https://api.slack.com/apps/A1/oauth',
	});
	const rows = JSON.stringify((await test.chats.read(test.chat.id)).rows);
	expect(rows).not.toContain('"few"');
	// The bot token told Brigadir the app's id: the next card links that app's page.
	const user = test.tool('secret_request', { kind: 'slackUserToken' });
	const userCard = async () =>
		(await test.cards()).find((card) => card.type === 'secret' && card.kind === 'slackUserToken');
	await test.until(async () => Boolean(await userCard()));
	expect(await userCard()).toMatchObject({ page: 'https://api.slack.com/apps/A1/oauth' });
	test.chats.answer(test.chat.id, (await userCard())!.id, 'close');
	expect(await user).toBe('The person closed the field without a token.');
});

it('walks the Slack setup and proposes tasks the person starts or declines', async () => {
	const test = await setup();
	const steps = String(await test.tool('setup_start', { kind: 'slack', name: 'Jarvis' }));
	expect(steps).toContain('Create in Slack');
	const link = (await test.cards()).find((card) => card.type === 'link')!;
	expect(link).toMatchObject({ label: 'Create in Slack', title: 'Create the Jarvis app' });
	await test.chats.openLink(test.chat.id, link.id);
	expect(test.opened[0]).toContain('manifest_json=');
	expect((await test.chats.list()).setups[0]).toMatchObject({
		kind: 'slack',
		status: '1 of 5 · Create in Slack',
		chat: test.chat.id,
	});
	await expect(test.tool('open_link', { url: 'https://evil.example', label: 'x' })).rejects.toThrow(
		'Only links'
	);
	const task = test.tool('create_task', {
		projects: ['b2c'],
		title: 'Test',
		prompt: 'Do it',
		base: 'master',
	});
	await test.until(async () => (await test.cards()).some((card) => card.type === 'task'));
	test.chats.answer(
		test.chat.id,
		(await test.cards()).find((card) => card.type === 'task')!.id,
		'start'
	);
	expect(await task).toMatchObject({ task: 'new', started: true });
	expect(test.created[0]).toMatchObject({ projectId: 'p1', baseRef: 'master', title: 'Test' });
	await expect(test.tool('send_to_task', { task: 'nope', text: 'x' })).rejects.toThrow(
		'No task nope'
	);
	expect(await test.tool('ask_task', { task: 'ATT', question: 'why?' })).toBe('because');
});

it('lists chats newest first and drops archived ones', async () => {
	const test = await setup();
	const second = await test.chats.create();
	await test.chats.rename(second.id, 'Slack-бот Jarvis');
	expect((await test.chats.list()).chats.map((chat) => chat.title)).toContain('Slack-бот Jarvis');
	await test.chats.archive(second.id);
	expect((await test.chats.list()).chats.map((chat) => chat.id)).toEqual([test.chat.id]);
	await test.chats.remove(test.chat.id);
	expect((await test.chats.list()).chats).toEqual([]);
});

it('saves notes and tells the chat about a watched task once per kind (spec/settings-modules-and-onboarding#brigadir-chat-tools)', async () => {
	const test = await setup();
	expect(await test.tool('note', { text: 'купити молоко', title: 'Покупки' })).toEqual({
		note: 'n1',
		saved: true,
	});
	expect(test.notes).toEqual(['# Покупки\n\nкупити молоко']);
	expect((await test.cards()).at(-1)).toMatchObject({ type: 'note', note: 'n1', title: 'Покупки' });
	await expect(test.tool('note', { text: 'x', project: 'nope' })).rejects.toThrow(
		'No project nope'
	);
	expect(String(await test.tool('watch', { task: 't1', kinds: ['ci', 'done'] }))).toContain(
		'ci, done'
	);
	const event = {
		task: { projectId: 'p1', id: 't1' },
		text: 'CI passed · b2c (main)',
		tone: 'green' as const,
		link: 'https://github.com/x',
	};
	await test.chats.notice({ kind: 'ci', ...event });
	await test.chats.notice({ kind: 'ci', ...event });
	await test.chats.notice({ kind: 'prMerged', ...event, text: 'PR merged' });
	expect(
		(await test.cards())
			.filter((card) => card.type === 'event')
			.map((card) => card.type === 'event' && card.text)
	).toEqual(['CI passed · b2c (main)']);
	expect(await test.tool('unwatch', {})).toBe('Stopped watching.');
	await test.chats.notice({ kind: 'taskDone', ...event, text: 'Turn ended' });
	expect((await test.cards()).filter((card) => card.type === 'event')).toHaveLength(1);
});

it('keeps archived chats apart and restores them', async () => {
	const test = await setup();
	await test.chats.archive(test.chat.id);
	expect((await test.chats.list()).archived.map((chat) => chat.id)).toEqual([test.chat.id]);
	expect(await test.chats.archivedChat(test.chat.id)).toBe(true);
	await test.chats.unarchive(test.chat.id);
	expect((await test.chats.list()).chats.map((chat) => chat.id)).toEqual([test.chat.id]);
});

it('sends attachments in their places and names task and project pills for the tools (spec/composer#chat-composer)', async () => {
	const fixture = fileURLToPath(
		new URL('../../../../packages/transport/fixtures/agent.mjs', import.meta.url)
	);
	const data = await mkdtemp(join(tmpdir(), 'brigadir-chat-data-'));
	roots.push(data);
	const store = await SessionStore.at(data),
		assets = new Attachments(store),
		wire = join(data, 'wire.jsonl');
	const { chats, chat } = await setup({
		root: join(store.root, 'assistant'),
		attachments: (id, ids) => assets.resolve({ chat: 'brigadir', id }, ids),
		projects: async () => [{ id: 'p1', name: 'b2c', path: store.root }],
		adapter: { command: process.execPath, args: [fixture, 'normal', wire] },
	});
	const png =
		'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
	const image = await assets.create(
		{ chat: 'brigadir', id: chat.id },
		{ kind: 'image', name: 'shot.png', mimeType: 'image/png', data: png }
	);
	const text = `why ${taskToken('t1')} in ${projectToken('p1')}? ${attachmentToken(image.id)} thanks`;
	await chats.checkAttachments(chat.id, [image.id]);
	await chats.send(chat.id, text, [image.id]);
	chats.closeAll();
	const state = await chats.read(chat.id);
	expect(state.rows.find((row) => row.kind === 'prompt')).toMatchObject({
		text,
		attachments: [{ id: image.id, kind: 'image' }],
	});
	// The title reads names, not tokens.
	expect(state.meta.title).toBe('why @ATT in @b2c? @shot.png thanks');
	const blocks = (await readFile(wire, 'utf8'))
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line) as { event: string; params: unknown })
		.find((line) => line.event === 'prompt-blocks')!.params as {
		type: string;
		text?: string;
		data?: string;
	}[];
	expect(blocks.map((block) => block.type)).toEqual(['text', 'image', 'text']);
	expect(blocks[0]!.text).toContain(
		`why the task "ATT" (id t1, project "b2c") in the project "b2c" (folder ${JSON.stringify(store.root)})? `
	);
	expect(blocks[1]!.data).toBe(png);
	expect(blocks[2]!.text).toBe(' thanks');
	await expect(
		chats.checkAttachments(chat.id, ['0b1c2d3e-0000-4000-8000-000000000009'])
	).rejects.toThrow();
});

it('adds a to-do with a card and lists the lists; nothing while Todo is off (spec/todo-and-slack-inbox#todo-chat-tools)', async () => {
	const root = await mkdtemp(join(tmpdir(), 'brigadir-todo-'));
	roots.push(root);
	const store = new TodoStore(root);
	let on = true;
	const test = await setup({
		todo: {
			enabled: () => on,
			addItem: (input) => store.addItem(input),
			lists: () => store.lists(),
			setRemind: (listId, itemId, remind) => store.updateItem(listId, itemId, { remind }),
		},
	});
	expect(
		await test.tool('todo_add', { title: 'Зібрати TestFlight', project: 'B2C', list: 'Release' })
	).toBe('Added to Release (b2c).');
	expect((await test.cards()).at(-1)).toMatchObject({
		type: 'todo',
		title: 'Зібрати TestFlight',
		listName: 'Release',
		project: 'b2c',
	});
	expect(await test.tool('todo_lists', { project: 'b2c' })).toMatch(
		/^Release \(b2c\) — 0 of 1 done\n {2}- \[item-[a-z0-9]+\] Зібрати TestFlight$/
	);
	expect(await test.tool('todo_lists', { project: 'none' })).toBe('No to-do lists.');
	await expect(test.tool('todo_add', { title: 'x', project: 'nope' })).rejects.toThrow(
		'No project nope'
	);
	on = false;
	await expect(test.tool('todo_add', { title: 'x' })).rejects.toThrow('Todo is off');
});

it('runs a project chat in that project only; a removed project leaves a plain chat (spec/settings-modules-and-onboarding#project-chat)', async () => {
	const fixture = fileURLToPath(
		new URL('../../../../packages/transport/fixtures/agent.mjs', import.meta.url)
	);
	const data = await mkdtemp(join(tmpdir(), 'brigadir-chat-data-'));
	roots.push(data);
	const b2c = join(data, 'b2c'),
		admin = join(data, 'admin');
	await mkdir(b2c);
	await mkdir(admin);
	let projects = [
		{ id: 'p1', name: 'b2c', path: b2c },
		{ id: 'p2', name: 'admin', path: admin },
	];
	const wire = join(data, 'wire.jsonl');
	const { chats } = await setup({
		root: join(data, 'assistant'),
		projects: async () => projects,
		openProject: () => 'p1',
		adapter: { command: process.execPath, args: [fixture, 'directories', wire] },
	});
	const lines = async () =>
		(await readFile(wire, 'utf8'))
			.split('\n')
			.filter(Boolean)
			.map((line) => JSON.parse(line) as { event: string; params: Record<string, unknown> });
	const scoped = await chats.create('p2');
	expect(scoped.project).toBe('p2');
	await chats.send(scoped.id, 'how is it built?', []);
	chats.closeAll();
	expect((await chats.read(scoped.id)).meta.project).toBe('p2');
	const first = await lines();
	const opened = first.find((line) => line.event === 'new')!.params;
	expect(opened.cwd).toBe(admin);
	expect(opened.additionalDirectories ?? []).toEqual([]);
	const prompt = JSON.stringify(first.find((line) => line.event === 'prompt-blocks')!.params);
	expect(prompt).toContain('This chat is about the project admin');
	expect(prompt).not.toContain(b2c);
	// The project is removed: the chat goes on in the open project with every folder.
	await rm(wire);
	projects = [{ id: 'p1', name: 'b2c', path: b2c }];
	await chats.send(scoped.id, 'and now?', []);
	chats.closeAll();
	const again = await lines();
	expect(
		again.find((line) => line.event === 'new' || line.event === 'load' || line.event === 'resume')!
			.params.cwd
	).toBe(b2c);
	expect(
		JSON.stringify(again.find((line) => line.event === 'prompt-blocks')?.params ?? '')
	).not.toContain('This chat is about');
});

describe('voice-made chats (spec/voice#voice-session, #voice-agent, #voice-transport)', () => {
	const THREAD = 'thread-new';
	/** A fake `codex app-server` the test plays line by line (packages/transport/fixtures/app-server-relay.mjs). */
	async function voiceSetup(prepare?: (peer: AppServerPeer) => void) {
		const peer = await AppServerPeer.listen();
		prepare?.(peer);
		vi.stubEnv('BRIGADIR_APP_SERVER_PORT', peer.env().BRIGADIR_APP_SERVER_PORT!);
		const work = await mkdtemp(join(tmpdir(), 'brigadir-voice-work-'));
		roots.push(work);
		const test = await setup({
			projects: async () => [{ id: 'p1', name: 'b2c', path: work }],
			// Customize per action has Claude for the Brigadir chat: a voice-made chat still runs on Codex.
			choice: () => ({ provider: 'claude', model: null }),
			codex: () => peer.command,
		});
		cleanupVoice.push(async () => {
			test.chats.closeAll();
			// Closing ends a live voice with `voice.closed`, appended a moment later: let it land before the folder goes.
			await new Promise((done) => setTimeout(done, 100));
			await peer.close();
			vi.unstubAllEnvs();
		});
		return { ...test, peer, work };
	}
	const cleanupVoice: (() => Promise<void>)[] = [];
	afterEach(async () => {
		for (const step of cleanupVoice.splice(0)) await step();
	});
	const realtime = (peer: AppServerPeer, sdp = 'v=0 answer') =>
		peer.on('thread/realtime/start', (message) => {
			peer.reply(message, {});
			peer.notify('thread/realtime/started', { threadId: THREAD, realtimeSessionId: 'rt-1' });
			peer.notify('thread/realtime/sdp', { threadId: THREAD, sdp });
		});
	const rowsOf = async (test: Awaited<ReturnType<typeof voiceSetup>>, id: string) =>
		(await test.chats.read(id)).rows;

	it('without Codex voice is not available', async () => {
		const test = await setup();
		expect(await test.chats.voiceAvailability()).toEqual({ kind: 'unavailable' });
		const none = await setup({ codex: () => null });
		expect(await none.chats.voiceAvailability()).toEqual({ kind: 'unavailable' });
	});
	it('is available with a ChatGPT sign-in and v3 voices; asks for a sign-in without one; an API key or no v3 voice is not available', async () => {
		const cases: [unknown, unknown, unknown][] = [
			[
				{ account: { type: 'chatgpt' } },
				{ voices: { v2: ['alloy'], v3: ['marin', 'cedar'] } },
				{ kind: 'ready', voices: ['marin', 'cedar'] },
			],
			[{ account: null }, null, { kind: 'signIn' }],
			[{ account: { type: 'apiKey' } }, { voices: { v3: ['marin'] } }, { kind: 'unavailable' }],
			[{ account: { type: 'chatgpt' } }, { voices: { v2: ['alloy'] } }, { kind: 'unavailable' }],
		];
		for (const [account, voices, expected] of cases) {
			const test = await voiceSetup((peer) => {
				peer.on('account/read', (message) => peer.reply(message, account));
				peer.on('thread/realtime/listVoices', (message) => peer.reply(message, voices));
			});
			expect([account, await test.chats.voiceAvailability()]).toEqual([account, expected]);
		}
	});
	it('a voice session opens a new voice-made chat in Chats', async () => {
		const test = await setup();
		const made = await test.chats.create(null, true);
		expect(made.voice).toBe(true);
		expect(await test.chats.voiceChat(made.id)).toBe(true);
		expect(await test.chats.voiceChat(test.chat.id)).toBe(false);
		expect((await test.chats.list()).chats.map((chat) => chat.id)).toContain(made.id);
		// Only a voice-made chat takes a voice session.
		await expect(
			test.chats.voiceStart(test.chat.id, { sdp: 'o', voice: null, prompt: 'p' })
		).rejects.toThrow();
	});
	it('starts the voice on the chat’s own Codex thread with Brigadir’s tools, and journals voice.started and voice.closed', async () => {
		const test = await voiceSetup((peer) => realtime(peer));
		const chat = await test.chats.create(null, true);
		const answer = await test.chats.voiceStart(chat.id, {
			sdp: 'v=0 offer',
			voice: 'marin',
			prompt: 'Speak briefly.',
		});
		expect(answer).toBe('v=0 answer');
		const thread = await test.peer.waitFor('thread/start');
		expect(thread.params).toMatchObject({
			cwd: test.work,
			sandbox: 'read-only',
			approvalPolicy: 'on-request',
			config: { mcp_servers: { brigadir: { command: 'x' } } },
		});
		const start = (await test.peer.waitFor('thread/realtime/start')).params as Record<
			string,
			unknown
		>;
		expect(start).toMatchObject({
			threadId: THREAD,
			version: 'v3',
			outputModality: 'audio',
			transport: { type: 'webrtc', sdp: 'v=0 offer' },
			voice: 'marin',
			prompt: 'Speak briefly.',
		});
		// The thread's agent gets the chat's own prompt, in English, as the session starts.
		expect(start.realtimeStartInstructions).toEqual(expect.stringContaining('realtime_delegation'));
		expect(start.realtimeStartInstructions).not.toMatch(/[Ѐ-ӿ]/);
		await vi.waitFor(async () =>
			expect(
				(await rowsOf(test, chat.id)).some(
					(row) => row.kind === 'event' && row.event.kind === 'voice.started'
				)
			).toBe(true)
		);
		test.chats.voiceUsage(chat.id, 61_234);
		test.peer.notify('thread/realtime/closed', { threadId: THREAD, reason: 'expired' });
		await vi.waitFor(async () =>
			expect(
				(await rowsOf(test, chat.id)).find(
					(row) => row.kind === 'event' && row.event.kind === 'voice.closed'
				)
			).toMatchObject({ event: { kind: 'voice.closed', reason: 'expired', audioMs: 61234 } })
		);
	});
	it('logs each phrase of the person, heard to the end, as their message; the voice’s own words and unknown noise are not logged', async () => {
		const test = await voiceSetup((peer) => realtime(peer));
		const chat = await test.chats.create(null, true);
		await test.chats.voiceStart(chat.id, { sdp: 'o', voice: null, prompt: 'p' });
		test.peer.notify('thread/realtime/transcript/delta', {
			threadId: THREAD,
			role: 'user',
			delta: 'add a',
		});
		test.peer.notify('thread/realtime/transcript/done', {
			threadId: THREAD,
			role: 'assistant',
			text: 'One moment.',
		});
		test.peer.notify('some/new/notification', { threadId: THREAD });
		test.peer.notify('thread/realtime/transcript/done', {
			threadId: THREAD,
			role: 'user',
			text: ' add a note: check the consent flow on Android ',
		});
		await vi.waitFor(async () =>
			expect((await rowsOf(test, chat.id)).some((row) => row.kind === 'prompt')).toBe(true)
		);
		const rows = await rowsOf(test, chat.id);
		expect(rows.filter((row) => row.kind === 'prompt')).toMatchObject([
			{
				kind: 'prompt',
				text: 'add a note: check the consent flow on Android',
				choice: { provider: 'codex' },
			},
		]);
		const text = JSON.stringify(rows);
		expect(text).not.toContain('One moment');
		expect(text).not.toContain('unhandled');
		expect(text).not.toContain('some/new/notification');
		// The chat is named from the first phrase, like a typed one.
		expect((await test.chats.read(chat.id)).meta.title).toContain('add a note');
	});
	it('a turn the voice hands over runs as the chat’s turn: busy, the tool rows, the answer and its end', async () => {
		const test = await voiceSetup((peer) => realtime(peer));
		const chat = await test.chats.create(null, true);
		await test.chats.voiceStart(chat.id, { sdp: 'o', voice: null, prompt: 'p' });
		test.peer.notify('thread/realtime/transcript/done', {
			threadId: THREAD,
			role: 'user',
			text: 'what is the status of ATT?',
		});
		test.peer.notify('turn/started', {
			threadId: THREAD,
			turn: { id: 'turn-v', items: [], status: 'inProgress', error: null },
		});
		await vi.waitFor(() =>
			expect(test.events).toContainEqual({ kind: 'busy', id: chat.id, busy: true })
		);
		test.peer.notify('item/started', {
			threadId: THREAD,
			item: {
				type: 'mcpToolCall',
				id: 'call-1',
				server: 'brigadir',
				tool: 'ask_task',
				status: 'inProgress',
				arguments: { task: 't1', question: 'status?' },
			},
		});
		test.peer.notify('item/agentMessage/delta', {
			threadId: THREAD,
			turnId: 'turn-v',
			itemId: 'msg-1',
			delta: 'ATT is in review.',
		});
		test.peer.notify('turn/completed', {
			threadId: THREAD,
			turn: { id: 'turn-v', items: [], status: 'completed', error: null },
		});
		await vi.waitFor(async () =>
			expect((await rowsOf(test, chat.id)).some((row) => row.kind === 'done')).toBe(true)
		);
		await vi.waitFor(() =>
			expect(test.events.filter((event) => event.kind === 'busy').at(-1)).toEqual({
				kind: 'busy',
				id: chat.id,
				busy: false,
			})
		);
		const rows = await rowsOf(test, chat.id);
		const kinds = rows.map((row) => (row.kind === 'event' ? `event:${row.event.kind}` : row.kind));
		const prompt = kinds.indexOf('prompt'),
			tool = kinds.indexOf('event:tool.changed'),
			answer = kinds.indexOf('event:message.delta'),
			done = kinds.indexOf('done');
		expect(prompt).toBeGreaterThanOrEqual(0);
		expect(prompt).toBeLessThan(tool);
		expect(tool).toBeLessThan(answer);
		expect(answer).toBeLessThan(done);
	});
	it('answers Codex’s approval of a brigadir tool at once, with no permission card', async () => {
		const test = await voiceSetup((peer) => realtime(peer));
		const chat = await test.chats.create(null, true);
		await test.chats.voiceStart(chat.id, { sdp: 'o', voice: null, prompt: 'p' });
		const answer = await test.peer.request(77, 'mcpServer/elicitation/request', {
			threadId: THREAD,
			turnId: 'turn-1',
			serverName: 'brigadir',
			mode: 'form',
			_meta: {
				codex_approval_kind: 'mcp_tool_call',
				tool_name: 'note',
				tool_params: { text: 'x' },
			},
			message: 'Allow the brigadir MCP server to run tool "note"?',
			requestedSchema: { type: 'object', properties: {} },
		});
		expect(answer.result).toMatchObject({ action: 'accept' });
		expect(
			(await rowsOf(test, chat.id)).some(
				(row) => row.kind === 'event' && row.event.kind === 'permission.requested'
			)
		).toBe(false);
	});
	it('names where the person is to the live voice, and ending the voice does not stop a running turn', async () => {
		const test = await voiceSetup((peer) => {
			realtime(peer);
			peer.on('thread/realtime/appendText', (message) => peer.reply(message, {}));
			peer.on('thread/realtime/stop', (message) => peer.reply(message, {}));
		});
		const chat = await test.chats.create(null, true);
		await test.chats.voiceStart(chat.id, { sdp: 'o', voice: null, prompt: 'p' });
		await vi.waitFor(async () =>
			expect(
				(await rowsOf(test, chat.id)).some(
					(row) => row.kind === 'event' && row.event.kind === 'voice.started'
				)
			).toBe(true)
		);
		await test.chats.voiceContext(chat.id, 'The person now has the project b2c open.');
		expect((await test.peer.waitFor('thread/realtime/appendText')).params).toEqual({
			threadId: THREAD,
			role: 'developer',
			text: 'The person now has the project b2c open.',
		});
		// spec/voice#voice-session: the greeting goes the same way and is not logged.
		const rows = (await rowsOf(test, chat.id)).length;
		await test.chats.voiceSay(chat.id, 'Greet the person now.');
		expect((await test.peer.waitFor('thread/realtime/appendText')).params).toEqual({
			threadId: THREAD,
			role: 'developer',
			text: 'Greet the person now.',
		});
		expect((await rowsOf(test, chat.id)).length).toBe(rows);
		test.peer.notify('turn/started', {
			threadId: THREAD,
			turn: { id: 'turn-v', items: [], status: 'inProgress', error: null },
		});
		await vi.waitFor(() =>
			expect(test.events).toContainEqual({ kind: 'busy', id: chat.id, busy: true })
		);
		await test.chats.voiceStop(chat.id);
		await test.peer.waitFor('thread/realtime/stop');
		expect(test.peer.methods()).not.toContain('turn/interrupt');
	});
	it('a voice-made chat stays on Codex when the person types in it', async () => {
		const test = await voiceSetup((peer) => {
			peer.on('turn/start', (message) => {
				peer.notify('turn/started', {
					threadId: THREAD,
					turn: { id: 'turn-typed', items: [], status: 'inProgress', error: null },
				});
				peer.reply(message, { turn: { id: 'turn-typed', status: 'inProgress', items: [] } });
				setTimeout(() => {
					peer.notify('item/agentMessage/delta', {
						threadId: THREAD,
						turnId: 'turn-typed',
						itemId: 'm1',
						delta: 'Done.',
					});
					peer.notify('turn/completed', {
						threadId: THREAD,
						turn: { id: 'turn-typed', items: [], status: 'completed', error: null },
					});
				}, 20);
			});
		});
		const chat = await test.chats.create(null, true);
		await test.chats.send(chat.id, 'three columns instead of two');
		expect(test.peer.methods()).toContain('turn/start');
		const rows = await rowsOf(test, chat.id);
		expect(rows.filter((row) => row.kind === 'prompt')).toMatchObject([
			{ text: 'three columns instead of two', choice: { provider: 'codex' } },
		]);
		expect(rows.some((row) => row.kind === 'done')).toBe(true);
	});
});
