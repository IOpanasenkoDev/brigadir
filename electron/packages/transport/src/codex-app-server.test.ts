import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { skipsAgentPermission, type AgentEvent, type PermissionRequest } from '@brigadir/core';
import {
	CodexAppServer,
	readVoiceAvailability,
	startVoiceSample,
	threadConfig,
	type AppServerOptions,
} from './codex-app-server';
import { AppServerPeer, type WireMessage } from '../fixtures/app-server-peer';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
	for (const step of cleanup.splice(0).reverse()) await step();
});
const THREAD = 'thread-new';
const tick = (ms = 40) => new Promise((done) => setTimeout(done, ms));
/** Fails the test instead of hanging it when a promise never settles. */
const within = <T>(promise: Promise<T>, ms = 2000) =>
	Promise.race([
		promise,
		new Promise<never>((_, reject) =>
			setTimeout(() => reject(new Error(`did not settle in ${ms} ms`)), ms)
		),
	]);

async function start(
	over: Partial<AppServerOptions> = {},
	prepare?: (peer: AppServerPeer) => void
) {
	const peer = await AppServerPeer.listen();
	cleanup.push(() => peer.close());
	prepare?.(peer);
	const cwd = await realpath(await mkdtemp(join(tmpdir(), 'brigadir-app-server-')));
	cleanup.push(() => rm(cwd, { recursive: true, force: true }));
	const events: AgentEvent[] = [];
	const server = await CodexAppServer.start({
		command: peer.command,
		cwd,
		env: peer.env(),
		startupTimeoutMs: 3000,
		onEvent: (event) => {
			events.push(event);
		},
		...over,
	});
	cleanup.push(() => server.close());
	return { peer, server, events, cwd };
}
const turnStarted = (peer: AppServerPeer, id: string, threadId = THREAD) =>
	peer.notify('turn/started', {
		threadId,
		turn: { id, items: [], status: 'inProgress', error: null },
	});
const turnCompleted = (
	peer: AppServerPeer,
	id: string,
	status = 'completed',
	error: { message: string } | null = null
) =>
	peer.notify('turn/completed', {
		threadId: THREAD,
		turn: { id, items: [], itemsView: 'summary', status, error },
	});
const delta = (peer: AppServerPeer, text: string, itemId = 'msg-1') =>
	peer.notify('item/agentMessage/delta', { threadId: THREAD, turnId: 't', itemId, delta: text });
const kinds = (events: AgentEvent[]) => events.map((event) => event.kind);
const elicitation = (server: string, tool: string, args: unknown = {}) => ({
	threadId: THREAD,
	turnId: 'turn-1',
	serverName: server,
	mode: 'form',
	_meta: {
		codex_approval_kind: 'mcp_tool_call',
		persist: ['session', 'always'],
		tool_name: tool,
		tool_params: args,
	},
	message: `Allow the ${server} MCP server to run tool "${tool}"?`,
	requestedSchema: { type: 'object', properties: {} },
});
/** The host's own rule (spec/agents-and-providers#tool-permissions): our tools are answered `allow_once` with no card. */
const hostPreapprove = (request: PermissionRequest) =>
	skipsAgentPermission(request.tool)
		? (request.options.find((option) => option.kind === 'allow_once')?.id ?? null)
		: null;

describe('start', () => {
	it('initializes with experimentalApi, then starts one read-only thread with the chat’s MCP server', async () => {
		const { peer, server, events, cwd } = await start({
			mcpServers: [
				{
					name: 'brigadir',
					command: '/usr/local/bin/node',
					args: ['/app/mcp.cjs'],
					env: [{ name: 'BRIGADIR_MCP_TOKEN', value: 'secret' }],
				},
				{ name: 'docs', command: 'docs-mcp', args: [], env: [] },
			],
		});
		expect(peer.hello).toEqual({ argv: ['app-server'], cwd });
		const [initialize, initialized, configRead, threadStart] = peer.received;
		expect(initialize).toMatchObject({
			method: 'initialize',
			params: {
				clientInfo: { name: 'brigadir' },
				capabilities: { experimentalApi: true },
			},
		});
		expect(initialized).toEqual({ method: 'initialized' });
		expect(configRead).toMatchObject({ method: 'config/read', params: { cwd } });
		expect(threadStart).toMatchObject({
			method: 'thread/start',
			params: {
				cwd,
				sandbox: 'read-only',
				approvalPolicy: 'on-request',
				config: {
					mcp_servers: {
						brigadir: {
							command: '/usr/local/bin/node',
							args: ['/app/mcp.cjs'],
							env: { BRIGADIR_MCP_TOKEN: 'secret' },
							tool_timeout_sec: 604800,
						},
						docs: { command: 'docs-mcp', args: [], env: {} },
					},
				},
			},
		});
		expect(
			(threadStart!.params as { config: { mcp_servers: { docs: object } } }).config.mcp_servers.docs
		).not.toHaveProperty('tool_timeout_sec');
		expect(peer.methods()).not.toContain('thread/resume');
		expect(events).toEqual([
			{ kind: 'session.started', sessionId: THREAD, modes: [], modeId: null, options: [] },
		]);
		expect(server.id).toBe(THREAD);
		expect(server.running).toBe(false);
	});

	it('without MCP servers of its own the thread still turns off apps', async () => {
		const { peer } = await start();
		expect((await peer.waitFor('thread/start')).params).toMatchObject({
			config: { mcp_servers: {}, plugins: {}, features: { apps: false } },
		});
	});

	it('asks config/read with the session folder before thread/start', async () => {
		const { peer, cwd } = await start();
		expect((await peer.waitFor('config/read')).params).toEqual({ cwd });
		expect(peer.methods()).toEqual(['initialize', 'initialized', 'config/read', 'thread/start']);
	});

	it('turns off every MCP server and plugin config/read reports, and keeps the chat’s own server', async () => {
		const { peer } = await start(
			{ mcpServers: [{ name: 'brigadir', command: 'node', args: ['/app/mcp.cjs'], env: [] }] },
			(peer) =>
				peer.on('config/read', (message) =>
					peer.reply(message, {
						config: {
							mcp_servers: {
								github: { command: 'gh-mcp' },
								linear: { url: 'https://mcp.linear.app' },
								brigadir: { command: 'stale-brigadir' },
							},
							plugins: { 'figma@openai': { enabled: true }, 'slack@openai': {} },
						},
						origins: {},
					})
				)
		);
		const config = ((await peer.waitFor('thread/start')).params as { config: unknown }).config;
		expect(config).toEqual({
			mcp_servers: {
				github: { enabled: false },
				linear: { enabled: false },
				brigadir: { command: 'node', args: ['/app/mcp.cjs'], env: {}, tool_timeout_sec: 604800 },
			},
			plugins: { 'figma@openai': { enabled: false }, 'slack@openai': { enabled: false } },
			features: { apps: false },
		});
	});

	it('a config/read that fails still starts the thread with the chat’s server and apps off', async () => {
		const { peer, server, events } = await start(
			{ mcpServers: [{ name: 'brigadir', command: 'node', args: [], env: [] }] },
			(peer) => peer.on('config/read', (message) => peer.fail(message, -32601, 'unknown method'))
		);
		expect(server.id).toBe(THREAD);
		expect(events).toEqual([
			expect.objectContaining({ kind: 'session.started', sessionId: THREAD }),
		]);
		expect(((await peer.waitFor('thread/start')).params as { config: unknown }).config).toEqual({
			mcp_servers: {
				brigadir: { command: 'node', args: [], env: {}, tool_timeout_sec: 604800 },
			},
			plugins: {},
			features: { apps: false },
		});
	});

	it('resumes the chat’s thread with the same settings', async () => {
		const { peer, events } = await start(
			{
				resumeSessionId: 'thread-old',
				mcpServers: [{ name: 'brigadir', command: 'node', args: [], env: [] }],
			},
			(peer) =>
				peer.on('thread/resume', (message) => peer.reply(message, { thread: { id: 'thread-old' } }))
		);
		const resume = await peer.waitFor('thread/resume');
		expect(resume.params).toMatchObject({
			threadId: 'thread-old',
			sandbox: 'read-only',
			approvalPolicy: 'on-request',
			config: { mcp_servers: { brigadir: { command: 'node' } } },
		});
		expect(peer.methods()).not.toContain('thread/start');
		expect(events).toEqual([
			expect.objectContaining({ kind: 'session.started', sessionId: 'thread-old' }),
		]);
	});

	it('a thread that is gone starts a new one', async () => {
		const { peer, events } = await start({ resumeSessionId: 'thread-gone' }, (peer) =>
			peer.on('thread/resume', (message) =>
				peer.fail(message, -32600, 'no rollout found for thread id thread-gone')
			)
		);
		expect(peer.methods()).toEqual([
			'initialize',
			'initialized',
			'config/read',
			'thread/resume',
			'thread/start',
		]);
		expect(events).toEqual([
			expect.objectContaining({ kind: 'session.started', sessionId: THREAD }),
		]);
	});

	it('a failed start rejects and ends the process', async () => {
		const peer = await AppServerPeer.listen();
		cleanup.push(() => peer.close());
		peer.on('thread/start', (message) => peer.fail(message, -32603, 'not signed in'));
		const onEvent = vi.fn();
		await expect(
			CodexAppServer.start({ command: peer.command, cwd: tmpdir(), env: peer.env(), onEvent })
		).rejects.toThrow('not signed in');
		await within(peer.disconnected);
		expect(onEvent).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'session.started' }));
	});

	it('a server that never answers times out at startup', async () => {
		const peer = await AppServerPeer.listen();
		cleanup.push(() => peer.close());
		peer.off('initialize');
		await expect(
			CodexAppServer.start({
				command: peer.command,
				cwd: tmpdir(),
				env: peer.env(),
				startupTimeoutMs: 200,
				onEvent: () => {},
			})
		).rejects.toThrow('initialize timed out');
		await within(peer.disconnected);
	});

	it('a cancelled start does not launch', async () => {
		const controller = new AbortController();
		controller.abort();
		await expect(
			CodexAppServer.start({
				command: { command: process.execPath, args: ['-e', ''] },
				cwd: tmpdir(),
				signal: controller.signal,
				onEvent: () => {},
			})
		).rejects.toThrow();
	});
});

describe('threadConfig (spec/voice#voice-transport)', () => {
	const brigadir = {
		name: 'brigadir',
		command: '/usr/local/bin/node',
		args: ['/app/mcp.cjs'],
		env: [{ name: 'BRIGADIR_MCP_TOKEN', value: 'secret' }],
	};
	const ours = {
		command: '/usr/local/bin/node',
		args: ['/app/mcp.cjs'],
		env: { BRIGADIR_MCP_TOKEN: 'secret' },
		tool_timeout_sec: 604800,
	};

	it('turns off every foreign MCP server and plugin of the config/read answer', () => {
		const config = threadConfig(
			{
				config: {
					mcp_servers: { github: { command: 'gh' }, notion: { url: 'https://x', enabled: true } },
					plugins: { 'figma@openai': { enabled: true }, 'gmail@openai': {} },
					model: 'gpt-5',
				},
				origins: {},
			},
			[]
		);
		expect(config).toEqual({
			mcp_servers: { github: { enabled: false }, notion: { enabled: false } },
			plugins: { 'figma@openai': { enabled: false }, 'gmail@openai': { enabled: false } },
			features: { apps: false },
		});
	});

	it('keeps the chat’s brigadir server on with its command, even when the config has one of that name', () => {
		const config = threadConfig(
			{ config: { mcp_servers: { brigadir: { command: 'old' }, github: {} } } },
			[brigadir]
		);
		expect(config.mcp_servers).toEqual({ brigadir: ours, github: { enabled: false } });
		expect((config.mcp_servers as Record<string, object>).brigadir).not.toHaveProperty('enabled');
	});

	it('always turns the ChatGPT apps off', () => {
		expect(threadConfig({ config: { features: { apps: true } } }, [brigadir]).features).toEqual({
			apps: false,
		});
	});

	it.each([
		['null', null],
		['undefined', undefined],
		['a string', 'config'],
		['no config', { origins: {} }],
		['a config that is not an object', { config: 'nope' }],
		['servers and plugins that are not objects', { config: { mcp_servers: ['a'], plugins: 3 } }],
	])('%s gives only the chat’s servers, no plugins and apps off', (_, read) => {
		expect(threadConfig(read, [brigadir])).toEqual({
			mcp_servers: { brigadir: ours },
			plugins: {},
			features: { apps: false },
		});
	});
});

describe('typed turns', () => {
	it('a prompt is turn/start and send resolves after turn.completed is on the event chain', async () => {
		const { peer, server, events } = await start();
		peer.on('turn/start', (message) => {
			peer.reply(message, { turn: { id: 'turn-1', items: [], status: 'inProgress', error: null } });
			turnStarted(peer, 'turn-1');
		});
		let settled = false;
		const sent = server
			.send({ kind: 'prompt', text: 'Ping the host' })
			.then(() => (settled = true));
		const request = await peer.waitFor('turn/start');
		expect(request.params).toEqual({
			threadId: THREAD,
			input: [{ type: 'text', text: 'Ping the host', text_elements: [] }],
		});
		await vi.waitFor(() => expect(server.running).toBe(true));
		delta(peer, 'Pinging');
		peer.notify('item/completed', {
			threadId: THREAD,
			item: { type: 'agentMessage', id: 'msg-1', text: 'Pinging' },
		});
		await tick();
		expect(settled).toBe(false);
		turnCompleted(peer, 'turn-1');
		await within(sent);
		expect(kinds(events)).toEqual(['session.started', 'message.delta', 'turn.completed']);
		expect(events.at(-1)).toEqual({ kind: 'turn.completed', reason: 'end_turn' });
		expect(server.running).toBe(false);
	});

	it('turn/started may come before the answer to turn/start', async () => {
		const agentTurn = vi.fn(async () => true);
		const { peer, server, events } = await start({ agentTurn });
		peer.on('turn/start', (message) => {
			turnStarted(peer, 'turn-2');
			peer.reply(message, { turn: { id: 'turn-2', status: 'inProgress', items: [] } });
		});
		const sent = server.send({ kind: 'prompt', text: 'hi' });
		await peer.waitFor('turn/start');
		await tick();
		turnCompleted(peer, 'turn-2');
		await within(sent);
		expect(agentTurn).not.toHaveBeenCalled();
		expect(events.filter((event) => event.kind === 'turn.completed')).toHaveLength(1);
	});

	it('a failed turn rejects send with its message', async () => {
		const { peer, server } = await start();
		peer.on('turn/start', (message) => {
			peer.reply(message, { turn: { id: 'turn-1', status: 'inProgress', items: [] } });
			turnStarted(peer, 'turn-1');
			turnCompleted(peer, 'turn-1', 'failed', { message: 'Model overloaded' });
		});
		await expect(within(server.send({ kind: 'prompt', text: 'x' }))).rejects.toThrow(
			'Model overloaded'
		);
		expect(server.running).toBe(false);
	});

	it('a refused turn/start rejects send and leaves the chat free for the next one', async () => {
		const { peer, server } = await start();
		let first = true;
		peer.on('turn/start', (message) => {
			if (first) {
				first = false;
				peer.fail(message, -32600, 'thread not loaded');
				return;
			}
			peer.reply(message, { turn: { id: 'turn-9', status: 'inProgress', items: [] } });
			turnStarted(peer, 'turn-9');
			turnCompleted(peer, 'turn-9');
		});
		await expect(server.send({ kind: 'prompt', text: 'a' })).rejects.toThrow('thread not loaded');
		expect(server.running).toBe(false);
		await within(server.send({ kind: 'prompt', text: 'b' }));
	});

	it('cancel interrupts the running turn, which ends as cancelled', async () => {
		const { peer, server, events } = await start();
		peer.on('turn/start', (message) => {
			peer.reply(message, { turn: { id: 'turn-1', status: 'inProgress', items: [] } });
			turnStarted(peer, 'turn-1');
		});
		peer.on('turn/interrupt', (message) => {
			peer.reply(message, {});
			turnCompleted(peer, 'turn-1', 'interrupted');
		});
		const sent = server.send({ kind: 'prompt', text: 'long job' });
		await vi.waitFor(() => expect(server.running).toBe(true));
		await tick();
		await server.send({ kind: 'cancel' });
		expect((await peer.waitFor('turn/interrupt')).params).toEqual({
			threadId: THREAD,
			turnId: 'turn-1',
		});
		await within(sent);
		expect(events.at(-1)).toEqual({ kind: 'turn.completed', reason: 'cancelled' });
	});

	it('refuses a second prompt while a turn runs, attachments and commands it does not have', async () => {
		const { peer, server } = await start();
		peer.on('turn/start', (message) => {
			peer.reply(message, { turn: { id: 'turn-1', status: 'inProgress', items: [] } });
			turnStarted(peer, 'turn-1');
		});
		const sent = server.send({ kind: 'prompt', text: 'one' });
		await vi.waitFor(() => expect(server.running).toBe(true));
		await expect(server.send({ kind: 'prompt', text: 'two' })).rejects.toThrow();
		turnCompleted(peer, 'turn-1');
		await within(sent);
		await expect(
			server.send({ kind: 'prompt', text: 'x' }, [
				{ kind: 'image', path: '/tmp/a.png', mimeType: 'image/png', name: 'a.png' },
			] as never)
		).rejects.toThrow();
		await expect(server.send({ kind: 'setMode', modeId: 'x' } as never)).rejects.toThrow();
		expect(peer.methods().filter((method) => method === 'turn/start')).toHaveLength(1);
	});

	it('ignores notifications of another thread', async () => {
		const { peer, events } = await start();
		peer.notify('item/agentMessage/delta', { threadId: 'other', itemId: 'm', delta: 'nope' });
		peer.notify('thread/realtime/transcript/done', {
			threadId: 'other',
			role: 'user',
			text: 'nope',
		});
		delta(peer, 'yes');
		await vi.waitFor(() => expect(events).toHaveLength(2));
		expect(events[1]).toMatchObject({ kind: 'message.delta', content: { text: 'yes' } });
	});
});

describe('turns the voice hands over', () => {
	it('opens an agent turn before any of its updates, and finished settles after turn.completed', async () => {
		const log: string[] = [];
		let finished: Promise<void> | null = null;
		const { peer, server } = await start({
			onEvent: (event) => {
				log.push(event.kind);
			},
			agentTurn: async (end) => {
				finished = end;
				await tick(80);
				log.push('agentTurn');
				return true;
			},
		});
		peer.notify('thread/realtime/transcript/done', {
			threadId: THREAD,
			role: 'user',
			text: ' Ping the host',
		});
		turnStarted(peer, 'turn-v');
		peer.notify('item/started', {
			threadId: THREAD,
			item: {
				type: 'mcpToolCall',
				id: 'call-1',
				server: 'brigadir',
				tool: 'note',
				status: 'inProgress',
				arguments: {},
			},
		});
		delta(peer, 'Done.');
		turnCompleted(peer, 'turn-v');
		await vi.waitFor(() => expect(log).toContain('turn.completed'));
		expect(log).toEqual([
			'session.started',
			'message.delta',
			'agentTurn',
			'tool.changed',
			'message.delta',
			'turn.completed',
		]);
		expect(finished).not.toBeNull();
		await within(finished!);
		expect(server.running).toBe(false);
	});

	it('a failed agent turn rejects finished with its message', async () => {
		let finished: Promise<void> | null = null;
		const { peer } = await start({
			agentTurn: async (end) => {
				finished = end;
				return true;
			},
		});
		turnStarted(peer, 'turn-v');
		turnCompleted(peer, 'turn-v', 'failed', { message: 'usage limit reached' });
		await vi.waitFor(() => expect(finished).not.toBeNull());
		await expect(within(finished!)).rejects.toThrow('usage limit reached');
	});

	it('a turn that starts while a send waits for turn/start is the send’s own', async () => {
		const agentTurn = vi.fn(async () => true);
		const { peer, server } = await start({ agentTurn });
		peer.on('turn/start', (message) => {
			turnStarted(peer, 'turn-own');
			setTimeout(() => {
				peer.reply(message, { turn: { id: 'turn-own', status: 'inProgress', items: [] } });
				turnCompleted(peer, 'turn-own');
			}, 30);
		});
		await within(server.send({ kind: 'prompt', text: 'typed' }));
		expect(agentTurn).not.toHaveBeenCalled();
	});

	it('cancel interrupts an agent turn too', async () => {
		const { peer, server } = await start({ agentTurn: async () => true });
		turnStarted(peer, 'turn-v');
		await vi.waitFor(() => expect(server.running).toBe(true));
		peer.on('turn/interrupt', (message) => peer.reply(message, {}));
		await server.send({ kind: 'cancel' });
		expect((await peer.waitFor('turn/interrupt')).params).toEqual({
			threadId: THREAD,
			turnId: 'turn-v',
		});
	});
});

describe('consent', () => {
	it('a brigadir tool is answered at once, with no permission event or card', async () => {
		const requestPermission = vi.fn(async () => 'decline');
		const preapprove = vi.fn(hostPreapprove);
		const { peer, events } = await start({ preapprove, requestPermission });
		const answer = await peer.request(
			0,
			'mcpServer/elicitation/request',
			elicitation('brigadir', 'create_task', { title: 'Fix the login' })
		);
		expect(answer).toEqual({ id: 0, result: { action: 'accept', content: {} } });
		expect(preapprove).toHaveBeenCalledWith(
			expect.objectContaining({
				id: '0',
				tool: expect.objectContaining({ title: 'mcp.brigadir.create_task' }),
			})
		);
		expect(requestPermission).not.toHaveBeenCalled();
		expect(kinds(events)).not.toContain('permission.requested');
	});

	it('another tool asks the person: permission.requested, then their choice', async () => {
		const order: string[] = [];
		let choice: string | null = 'accept';
		const requestPermission = vi.fn(async (request: PermissionRequest, signal: AbortSignal) => {
			order.push('requestPermission');
			expect(signal.aborted).toBe(false);
			expect(request.tool.title).toBe('mcp.probe.probe_ping');
			return choice;
		});
		const events: AgentEvent[] = [];
		const { peer } = await start({
			preapprove: hostPreapprove,
			requestPermission,
			onEvent: (event) => {
				order.push(event.kind);
				events.push(event);
			},
		});
		const params = elicitation('probe', 'probe_ping', { text: 'hello' });
		expect(await peer.request(0, 'mcpServer/elicitation/request', params)).toEqual({
			id: 0,
			result: { action: 'accept', content: {} },
		});
		expect(order.slice(-2)).toEqual(['permission.requested', 'requestPermission']);
		expect(events.find((event) => event.kind === 'permission.requested')).toMatchObject({
			request: { id: '0', options: [{ id: 'accept' }, { id: 'decline' }] },
		});
		choice = 'decline';
		expect(await peer.request(1, 'mcpServer/elicitation/request', params)).toEqual({
			id: 1,
			result: { action: 'decline', content: null },
		});
		choice = null;
		expect((await peer.request(2, 'mcpServer/elicitation/request', params)).result).toEqual({
			action: 'decline',
			content: null,
		});
	});

	it('with no one to ask, the approval is declined', async () => {
		const { peer } = await start();
		expect(
			(await peer.request(0, 'mcpServer/elicitation/request', elicitation('probe', 'probe_ping')))
				.result
		).toEqual({ action: 'decline', content: null });
	});

	it('other elicitations are declined without an event', async () => {
		const requestPermission = vi.fn(async () => 'accept');
		const { peer, events } = await start({ requestPermission });
		const answer = await peer.request(3, 'mcpServer/elicitation/request', {
			threadId: THREAD,
			serverName: 'docs',
			mode: 'form',
			message: 'Your email?',
			requestedSchema: { type: 'object', properties: { email: { type: 'string' } } },
		});
		expect(answer.result).toEqual({ action: 'decline', content: null });
		expect(requestPermission).not.toHaveBeenCalled();
		expect(kinds(events)).toEqual(['session.started']);
	});

	it('cancel aborts a card that waits for the person', async () => {
		let seen: AbortSignal | null = null;
		const { peer, server } = await start({
			requestPermission: (_request, signal) => {
				seen = signal;
				return new Promise((resolve) => signal.addEventListener('abort', () => resolve(null)));
			},
		});
		const answer = peer.request(
			0,
			'mcpServer/elicitation/request',
			elicitation('probe', 'probe_ping')
		);
		await vi.waitFor(() => expect(seen).not.toBeNull());
		await server.send({ kind: 'cancel' });
		expect(seen!.aborted).toBe(true);
		expect((await within(answer)).result).toEqual({ action: 'decline', content: null });
	});

	it('declines commands and edits that ask: the chat only reads', async () => {
		const requestPermission = vi.fn(async () => 'accept');
		const { peer } = await start({ requestPermission, preapprove: () => 'accept' });
		const params = {
			threadId: THREAD,
			turnId: 'turn-1',
			itemId: 'call-1',
			command: 'rm -rf build',
		};
		expect((await peer.request(0, 'item/commandExecution/requestApproval', params)).result).toEqual(
			{
				decision: 'decline',
			}
		);
		expect((await peer.request(1, 'item/fileChange/requestApproval', params)).result).toEqual({
			decision: 'decline',
		});
		expect((await peer.request(2, 'execCommandApproval', params)).result).toEqual({
			decision: 'denied',
		});
		expect((await peer.request(3, 'applyPatchApproval', params)).result).toEqual({
			decision: 'denied',
		});
		const unknown = await peer.request(4, 'item/tool/requestUserInput', {});
		expect(unknown.error).toBeDefined();
		expect(unknown).not.toHaveProperty('result');
		expect(requestPermission).not.toHaveBeenCalled();
	});
});

describe('voice', () => {
	const realtime = (peer: AppServerPeer, sdp = 'v=0 answer') =>
		peer.on('thread/realtime/start', (message) => {
			peer.reply(message, {});
			peer.notify('thread/realtime/started', {
				threadId: THREAD,
				realtimeSessionId: 'rt-1',
				version: 'v3',
			});
			peer.notify('thread/realtime/sdp', { threadId: THREAD, sdp });
		});

	it('startVoice sends the offer as a v3 WebRTC audio session and returns the provider’s SDP', async () => {
		const { peer, server, events } = await start();
		realtime(peer);
		const answer = await within(
			server.startVoice({ sdp: 'v=0 offer', voice: 'marin', prompt: 'Speak briefly.' })
		);
		expect(answer).toBe('v=0 answer');
		expect((await peer.waitFor('thread/realtime/start')).params).toEqual({
			threadId: THREAD,
			outputModality: 'audio',
			version: 'v3',
			transport: { type: 'webrtc', sdp: 'v=0 offer' },
			prompt: 'Speak briefly.',
			voice: 'marin',
		});
		await vi.waitFor(() => expect(kinds(events)).toContain('voice.started'));
		expect(events).toContainEqual({ kind: 'voice.started', sessionId: 'rt-1' });
		expect(server.voiceLive).toBe(true);
		await expect(server.startVoice({ sdp: 'again', voice: null, prompt: '' })).rejects.toThrow();
	});

	it('without a voice of the person’s choice, sends none', async () => {
		const { peer, server } = await start();
		realtime(peer);
		await within(server.startVoice({ sdp: 'offer', voice: null, prompt: 'p' }));
		expect((await peer.waitFor('thread/realtime/start')).params).not.toHaveProperty('voice');
	});

	it('voice.closed comes once, with the provider’s reason and the counted audio', async () => {
		const { peer, server, events } = await start();
		realtime(peer);
		await within(server.startVoice({ sdp: 'offer', voice: null, prompt: 'p' }));
		server.voiceUsage(1200);
		server.voiceUsage(61_234.6);
		server.voiceUsage(Number.NaN);
		peer.notify('thread/realtime/closed', { threadId: THREAD, reason: 'expired' });
		peer.notify('thread/realtime/closed', { threadId: THREAD, reason: 'requested' });
		await vi.waitFor(() => expect(kinds(events)).toContain('voice.closed'));
		await tick();
		expect(events.filter((event) => event.kind === 'voice.closed')).toEqual([
			{ kind: 'voice.closed', reason: 'expired', audioMs: 61235 },
		]);
		expect(server.voiceLive).toBe(false);
	});

	it('an error ends the session as error with its message; the closing after it adds nothing', async () => {
		const { peer, server, events } = await start();
		realtime(peer);
		await within(server.startVoice({ sdp: 'offer', voice: null, prompt: 'p' }));
		peer.notify('thread/realtime/error', { threadId: THREAD, message: 'usage limit reached' });
		peer.notify('thread/realtime/closed', { threadId: THREAD, reason: 'transport_closed' });
		await tick(80);
		expect(events.filter((event) => event.kind === 'voice.closed')).toEqual([
			{ kind: 'voice.closed', reason: 'error', audioMs: null, message: 'usage limit reached' },
		]);
	});

	it('a voice that never started rejects startVoice when the server reports an error', async () => {
		const { peer, server, events } = await start();
		peer.on('thread/realtime/start', (message) => {
			peer.reply(message, {});
			peer.notify('thread/realtime/error', {
				threadId: THREAD,
				message: 'realtime conversation requires API key auth',
			});
		});
		await expect(within(server.startVoice({ sdp: 'o', voice: null, prompt: '' }))).rejects.toThrow(
			'realtime conversation requires API key auth'
		);
		expect(kinds(events)).not.toContain('voice.closed');
		expect(server.voiceLive).toBe(false);
	});

	it('a refused thread/realtime/start rejects, and the next start works', async () => {
		const { peer, server } = await start();
		peer.on('thread/realtime/start', (message) => peer.fail(message, -32600, 'not now'));
		await expect(server.startVoice({ sdp: 'o', voice: null, prompt: '' })).rejects.toThrow(
			'not now'
		);
		realtime(peer);
		await expect(within(server.startVoice({ sdp: 'o', voice: null, prompt: '' }))).resolves.toBe(
			'v=0 answer'
		);
	});

	it('times out when no SDP answer comes', async () => {
		const { peer, server } = await start();
		peer.on('thread/realtime/start', (message) => peer.reply(message, {}));
		await expect(
			within(server.startVoice({ sdp: 'o', voice: null, prompt: '', timeoutMs: 150 }))
		).rejects.toThrow('did not answer');
	});

	it('the answer timer of an earlier start does not cancel a later one', async () => {
		const { peer, server } = await start();
		realtime(peer);
		// The first session answers at once and closes soon after; its 300 ms timer is still set.
		await within(server.startVoice({ sdp: 'o1', voice: null, prompt: '', timeoutMs: 300 }));
		peer.notify('thread/realtime/closed', { threadId: THREAD, reason: 'transport_closed' });
		await vi.waitFor(() => expect(server.voiceLive).toBe(false));
		// The second one's answer takes 400 ms; the first timer fires in between.
		peer.on('thread/realtime/start', (message) => {
			peer.reply(message, {});
			setTimeout(() => {
				peer.notify('thread/realtime/started', { threadId: THREAD, realtimeSessionId: 'rt-2' });
				peer.notify('thread/realtime/sdp', { threadId: THREAD, sdp: 'second answer' });
			}, 400);
		});
		await expect(
			within(server.startVoice({ sdp: 'o2', voice: null, prompt: '', timeoutMs: 5000 }), 1500)
		).resolves.toBe('second answer');
	});

	it('context goes to a live voice only, as a developer message the voice does not answer; stopVoice asks the server to stop', async () => {
		// spec/voice#voice-session: «the context sent at the start and when the place changes starts no reply» — a message with no role is
		// the person's, and the voice would answer it.
		const { peer, server } = await start();
		peer.on('thread/realtime/appendText', (message) => peer.reply(message, {}));
		peer.on('thread/realtime/stop', (message) => peer.reply(message, {}));
		await server.voiceContext('The person opened project Atlas.');
		expect(peer.methods()).not.toContain('thread/realtime/appendText');
		realtime(peer);
		await within(server.startVoice({ sdp: 'o', voice: null, prompt: '' }));
		await vi.waitFor(() => expect(server.voiceLive).toBe(true));
		await server.voiceContext('The person opened task Login.');
		expect((await peer.waitFor('thread/realtime/appendText')).params).toEqual({
			threadId: THREAD,
			role: 'developer',
			text: 'The person opened task Login.',
		});
		await server.stopVoice();
		expect((await peer.waitFor('thread/realtime/stop')).params).toEqual({ threadId: THREAD });
	});

	it('the greeting goes to a live voice only, as a developer instruction, and starts no turn of the thread', async () => {
		// spec/voice#voice-session: «Once the connection is ready, Brigadir says one short greeting … The greeting is not logged.»
		const { peer, server, events } = await start();
		peer.on('thread/realtime/appendText', (message) => peer.reply(message, {}));
		await server.voiceSay('Greet the person now.');
		expect(peer.methods()).not.toContain('thread/realtime/appendText');
		realtime(peer);
		await within(server.startVoice({ sdp: 'o', voice: null, prompt: '' }));
		await vi.waitFor(() => expect(server.voiceLive).toBe(true));
		const before = events.length;
		await server.voiceSay('Greet the person now.');
		expect((await peer.waitFor('thread/realtime/appendText')).params).toEqual({
			threadId: THREAD,
			role: 'developer',
			text: 'Greet the person now.',
		});
		expect(peer.methods()).not.toContain('turn/start');
		expect(events.slice(before).filter((event) => event.kind === 'message.delta')).toEqual([]);
	});

	it('the transcript of the person’s phrase is their message in the chat', async () => {
		const { peer, events } = await start();
		peer.notify('thread/realtime/transcript/delta', {
			threadId: THREAD,
			role: 'user',
			delta: ' Hi',
		});
		peer.notify('thread/realtime/transcript/done', {
			threadId: THREAD,
			role: 'user',
			text: ' Hi there',
		});
		peer.notify('thread/realtime/transcript/done', {
			threadId: THREAD,
			role: 'assistant',
			text: ' One moment.',
		});
		peer.notify('thread/realtime/outputAudio/delta', { threadId: THREAD, audio: {} });
		await vi.waitFor(() => expect(events).toHaveLength(2));
		await tick();
		expect(events.slice(1)).toEqual([
			{
				kind: 'message.delta',
				role: 'user',
				messageId: null,
				content: { kind: 'text', text: 'Hi there' },
			},
		]);
	});

	it('voices() reads the capability of this account', async () => {
		const { peer, server } = await start();
		peer.on('account/read', (message) =>
			peer.reply(message, {
				account: { type: 'chatgpt', planType: 'plus' },
				requiresOpenaiAuth: true,
			})
		);
		peer.on('thread/realtime/listVoices', (message) =>
			peer.reply(message, {
				voices: { v1: [], v2: [], v3: ['marin', 'cedar'], defaultV1: 'alloy', defaultV2: 'marin' },
			})
		);
		expect(await server.voices()).toEqual({ kind: 'ready', voices: ['marin', 'cedar'] });
	});
});

describe('the end of the process', () => {
	it('an exit fails the session, ends a live voice once and rejects a running send', async () => {
		const { peer, server, events } = await start();
		peer.on('thread/realtime/start', (message) => {
			peer.reply(message, {});
			peer.notify('thread/realtime/started', { threadId: THREAD, realtimeSessionId: 'rt-1' });
			peer.notify('thread/realtime/sdp', { threadId: THREAD, sdp: 'a' });
		});
		await within(server.startVoice({ sdp: 'o', voice: null, prompt: '' }));
		server.voiceUsage(5000);
		peer.on('turn/start', (message) => {
			peer.reply(message, { turn: { id: 'turn-1', status: 'inProgress', items: [] } });
			turnStarted(peer, 'turn-1');
		});
		const sent = server.send({ kind: 'prompt', text: 'x' });
		sent.catch(() => {});
		await vi.waitFor(() => expect(server.running).toBe(true));
		peer.hangUp();
		await expect(within(sent)).rejects.toThrow();
		await within(server.closed);
		await tick();
		expect(events).toContainEqual({
			kind: 'session.failed',
			message: 'codex app-server exited (3)',
		});
		expect(events.filter((event) => event.kind === 'voice.closed')).toEqual([
			{
				kind: 'voice.closed',
				reason: 'error',
				audioMs: 5000,
				message: 'codex app-server exited (3)',
			},
		]);
		expect(server.voiceLive).toBe(false);
		await expect(server.send({ kind: 'prompt', text: 'y' })).rejects.toThrow();
	});

	it('close ends the process without a failure', async () => {
		const { peer, server, events } = await start();
		server.close();
		await within(server.closed);
		await within(peer.disconnected);
		await tick();
		expect(kinds(events)).toEqual(['session.started']);
		await expect(server.send({ kind: 'prompt', text: 'x' })).rejects.toThrow('closed');
	});

	it('the start signal closes it', async () => {
		const controller = new AbortController();
		const { peer, server } = await start({ signal: controller.signal });
		controller.abort();
		await within(server.closed);
		await within(peer.disconnected);
	});

	it('a message too long for the buffer fails the session instead of leaving send waiting', async () => {
		const { peer, server, events } = await start();
		peer.on('turn/start', (message) => {
			peer.reply(message, { turn: { id: 'turn-1', status: 'inProgress', items: [] } });
			turnStarted(peer, 'turn-1');
		});
		const sent = server.send({ kind: 'prompt', text: 'dump the log' });
		sent.catch(() => {});
		await peer.waitFor('turn/start');
		await tick();
		// One item/completed line of a command with ~4 MB of output.
		peer.raw(
			JSON.stringify({
				method: 'item/completed',
				params: {
					threadId: THREAD,
					item: {
						type: 'commandExecution',
						id: 'c',
						command: 'cat big.log',
						status: 'completed',
						aggregatedOutput: 'x'.repeat(4_100_000),
					},
				},
			}) + '\n'
		);
		const failure = await within(sent, 3000).then(
			() => null,
			(error: Error) => error.message
		);
		expect(failure).not.toMatch(/did not settle/);
		expect(failure).not.toBeNull();
		expect(kinds(events)).toContain('session.failed');
		await within(server.closed);
	});
});

describe('readVoiceAvailability', () => {
	async function availability(account: unknown, voices: unknown, fail?: 'voices') {
		const peer = await AppServerPeer.listen();
		cleanup.push(() => peer.close());
		peer.on('account/read', (message) => peer.reply(message, account));
		peer.on('thread/realtime/listVoices', (message) =>
			fail ? peer.fail(message, -32601, 'unknown method') : peer.reply(message, voices)
		);
		const result = await readVoiceAvailability({
			command: peer.command,
			env: peer.env(),
			timeoutMs: 2000,
		});
		await within(peer.disconnected);
		return { result, peer };
	}
	const voices = (v3?: string[]) => ({
		voices: {
			v1: ['alloy'],
			v2: ['marin'],
			defaultV1: 'alloy',
			defaultV2: 'marin',
			...(v3 ? { v3 } : {}),
		},
	});

	it('a ChatGPT sign-in with v3 voices is ready, from a short-lived app-server with no thread', async () => {
		const { result, peer } = await availability(
			{
				account: { type: 'chatgpt', email: 'someone@example.com', planType: 'plus' },
				requiresOpenaiAuth: true,
			},
			voices(['marin', 'cedar'])
		);
		expect(result).toEqual({ kind: 'ready', voices: ['marin', 'cedar'] });
		expect(peer.received[0]).toMatchObject({
			method: 'initialize',
			params: { capabilities: { experimentalApi: true } },
		});
		expect(peer.methods()).toEqual([
			'initialize',
			'initialized',
			'account/read',
			'thread/realtime/listVoices',
		]);
		expect(JSON.stringify(result)).not.toContain('example.com');
	});

	it('no account asks to sign in', async () => {
		expect(
			(await availability({ account: null, requiresOpenaiAuth: true }, voices(['marin']))).result
		).toEqual({
			kind: 'signIn',
		});
	});

	it('an API key login has no voice, and its voices are not asked for', async () => {
		const { result, peer } = await availability(
			{ account: { type: 'apiKey' }, requiresOpenaiAuth: true },
			voices(['marin'])
		);
		expect(result).toEqual({ kind: 'unavailable' });
		expect(peer.methods()).not.toContain('thread/realtime/listVoices');
	});

	it('a Codex without v3 voices has no voice', async () => {
		const chatgpt = { account: { type: 'chatgpt', planType: 'plus' }, requiresOpenaiAuth: true };
		expect((await availability(chatgpt, voices())).result).toEqual({ kind: 'unavailable' });
		expect((await availability(chatgpt, voices([]))).result).toEqual({ kind: 'unavailable' });
		expect((await availability(chatgpt, null, 'voices')).result).toEqual({ kind: 'unavailable' });
	});

	it('a Codex that does not start rejects', async () => {
		const peer = await AppServerPeer.listen();
		cleanup.push(() => peer.close());
		peer.on('initialize', (message: WireMessage) => peer.fail(message, -32603, 'broken install'));
		await expect(readVoiceAvailability({ command: peer.command, env: peer.env() })).rejects.toThrow(
			'broken install'
		);
		await within(peer.disconnected);
	});
});

describe('startVoiceSample (spec/voice#voice-sample)', () => {
	async function sample(prepare: (peer: AppServerPeer) => void, voice: string | null = 'cedar') {
		const peer = await AppServerPeer.listen();
		cleanup.push(() => peer.close());
		prepare(peer);
		const cwd = await realpath(await mkdtemp(join(tmpdir(), 'brigadir-voice-sample-')));
		cleanup.push(() => rm(cwd, { recursive: true, force: true }));
		const closed: (string | null)[] = [];
		const session = startVoiceSample({
			command: peer.command,
			env: peer.env(),
			cwd,
			sdp: 'v=0 offer',
			voice,
			prompt: 'Read the sentence.',
			timeoutMs: 2000,
			onClosed: (message) => closed.push(message),
		});
		return { peer, session, closed, cwd };
	}
	const answers = (peer: AppServerPeer) => {
		peer.on('thread/realtime/start', (message) => {
			peer.reply(message, {});
			peer.notify('thread/realtime/sdp', { threadId: THREAD, sdp: 'v=0 sample answer' });
		});
		peer.on('thread/realtime/appendText', (message) => peer.reply(message, {}));
		peer.on('thread/realtime/stop', (message) => peer.reply(message, {}));
	};

	it('a short-lived app-server, an ephemeral thread with no tools, and a v3 audio session of the chosen voice on the offer', async () => {
		const { peer, session, cwd } = await sample(answers);
		const started = await within(session);
		expect(await within(started.answer)).toBe('v=0 sample answer');
		expect((await peer.waitFor('thread/start')).params).toEqual({
			cwd,
			sandbox: 'read-only',
			approvalPolicy: 'never',
			ephemeral: true,
		});
		expect((await peer.waitFor('thread/realtime/start')).params).toEqual({
			threadId: THREAD,
			outputModality: 'audio',
			version: 'v3',
			transport: { type: 'webrtc', sdp: 'v=0 offer' },
			prompt: 'Read the sentence.',
			includeStartupContext: false,
			voice: 'cedar',
		});
		// The sentence is a developer message; closing stops the session and ends the app-server.
		await started.say('Say exactly this sentence and nothing else: Hi.');
		expect((await peer.waitFor('thread/realtime/appendText')).params).toEqual({
			threadId: THREAD,
			role: 'developer',
			text: 'Say exactly this sentence and nothing else: Hi.',
		});
		started.close();
		expect((await peer.waitFor('thread/realtime/stop')).params).toEqual({ threadId: THREAD });
		await within(peer.disconnected);
		// Nothing is said after the end.
		await started.say('late');
		expect(peer.methods().filter((method) => method === 'thread/realtime/appendText')).toHaveLength(
			1
		);
	});

	it('the provider’s default voice sends no voice', async () => {
		const { peer, session } = await sample(answers, null);
		await within((await within(session)).answer);
		expect((await peer.waitFor('thread/realtime/start')).params).not.toHaveProperty('voice');
	});

	it('a refused start rejects with the server’s words and ends the app-server', async () => {
		const { peer, session } = await sample((peer) => {
			peer.on('thread/realtime/start', (message) =>
				peer.fail(message, -32600, 'realtime conversation requires API key auth')
			);
			peer.on('thread/realtime/stop', (message) => peer.reply(message, {}));
		});
		await expect(within(session)).rejects.toThrow('realtime conversation requires API key auth');
		await within(peer.disconnected);
	});

	it('a session that closes after it answered tells the caller; one closed by the caller does not', async () => {
		const { peer, session, closed } = await sample(answers);
		const started = await within(session);
		await within(started.answer);
		peer.notify('thread/realtime/closed', { threadId: THREAD, message: 'transport closed' });
		await vi.waitFor(() => expect(closed).toEqual(['transport closed']));
		started.close();
		await tick();
		expect(closed).toEqual(['transport closed']);
	});
});
