import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AppServerError, AppServerRpc, type AppServerHandlers } from './app-server-rpc';
import { AppServerPeer } from '../fixtures/app-server-peer';
import { CodexAccount } from './codex-account';

const cleanup: (() => Promise<void> | void)[] = [];
afterEach(async () => {
	for (const step of cleanup.splice(0).reverse()) await step();
});
async function open(
	handlers: AppServerHandlers = {},
	options: { cwd?: string; args?: string[]; env?: NodeJS.ProcessEnv } = {}
) {
	const peer = await AppServerPeer.listen();
	const { env, ...rest } = options;
	const rpc = new AppServerRpc(peer.command, handlers, { ...rest, env: peer.env(env) });
	cleanup.push(() => peer.close());
	cleanup.push(() => rpc.close());
	await peer.connected;
	return { peer, rpc };
}

describe('AppServerRpc', () => {
	it('starts `<codex> app-server` in the folder it is given and speaks JSON-RPC without the jsonrpc field', async () => {
		const cwd = await realpath(await mkdtemp(join(tmpdir(), 'brigadir-rpc-')));
		cleanup.push(() => rm(cwd, { recursive: true, force: true }));
		const { peer, rpc } = await open({}, { cwd, args: ['--listen', 'stdio://'] });
		expect(peer.hello).toEqual({ argv: ['app-server', '--listen', 'stdio://'], cwd });
		peer.on('account/read', (message) => peer.reply(message, { account: { type: 'chatgpt' } }));
		peer.on('thread/realtime/listVoices', (message) => peer.reply(message, { voices: { v3: [] } }));
		await expect(rpc.request('account/read', { refreshToken: false })).resolves.toEqual({
			account: { type: 'chatgpt' },
		});
		await rpc.request('thread/realtime/listVoices', {});
		rpc.notify('initialized');
		await peer.waitFor('initialized');
		const [first, second, note] = peer.received;
		expect(first).toEqual({ id: 1, method: 'account/read', params: { refreshToken: false } });
		expect(second).toMatchObject({ id: 2, method: 'thread/realtime/listVoices' });
		expect(note).toEqual({ method: 'initialized' });
		for (const message of peer.received) expect(message).not.toHaveProperty('jsonrpc');
	});

	it('rejects an error answer with its message and code', async () => {
		const { peer, rpc } = await open();
		peer.on('thread/resume', (message) =>
			peer.fail(message, -32600, 'no rollout found for thread id')
		);
		const failure = await rpc
			.request('thread/resume', { threadId: 'gone' })
			.catch((error) => error);
		expect(failure).toBeInstanceOf(AppServerError);
		expect(failure).toMatchObject({ message: 'no rollout found for thread id', code: -32600 });
	});

	it('times out a request that gets no answer, ignores the late answer and keeps working', async () => {
		const { peer, rpc } = await open();
		await expect(rpc.request('turn/start', {}, 150)).rejects.toThrow('turn/start timed out');
		const late = await peer.waitFor('turn/start');
		peer.reply(late, { turn: { id: 'late' } });
		peer.on('account/read', (message) => peer.reply(message, { account: null }));
		await expect(rpc.request('account/read', {})).resolves.toEqual({ account: null });
		expect(rpc.closed).toBe(false);
	});

	it('reads notifications, lines split across writes, and skips lines that are not JSON', async () => {
		const notification = vi.fn();
		const { peer, rpc } = await open({ notification });
		peer.raw('not json\n\n[1,2]\n');
		const line =
			JSON.stringify({ method: 'thread/name/updated', params: { threadName: 'Hi' } }) + '\n';
		peer.raw(line.slice(0, 10));
		await new Promise((done) => setTimeout(done, 30));
		peer.raw(line.slice(10));
		peer.on('account/read', (message) => peer.reply(message, 'ok'));
		await rpc.request('account/read', {});
		expect(notification.mock.calls).toEqual([['thread/name/updated', { threadName: 'Hi' }]]);
	});

	it('answers a server request with the handler’s result, and with an error when it throws', async () => {
		const request = vi.fn(async (method: string, params: unknown, id: number | string) => {
			if (method === 'mcpServer/elicitation/request')
				return { action: 'accept', content: {}, id, params };
			throw new Error(`Brigadir does not handle ${method}`);
		});
		const { peer } = await open({ request });
		// Codex numbers its own requests from 0.
		expect(await peer.request(0, 'mcpServer/elicitation/request', { serverName: 'probe' })).toEqual(
			{
				id: 0,
				result: { action: 'accept', content: {}, id: 0, params: { serverName: 'probe' } },
			}
		);
		expect(await peer.request('req-1', 'item/tool/call', {})).toEqual({
			id: 'req-1',
			error: { code: expect.any(Number), message: 'Brigadir does not handle item/tool/call' },
		});
	});

	it('refuses every server request when it has no request handler', async () => {
		const { peer } = await open();
		const answer = await peer.request(4, 'item/commandExecution/requestApproval', {});
		expect(answer).toMatchObject({ id: 4, error: { code: -32601 } });
		expect(answer).not.toHaveProperty('result');
	});

	it('a dead process rejects every pending request and reports the exit once', async () => {
		const exit = vi.fn();
		const { peer, rpc } = await open({ exit });
		const pending = [rpc.request('turn/start', {}), rpc.request('account/read', {})];
		await peer.waitFor('account/read');
		peer.hangUp();
		for (const request of pending)
			await expect(request).rejects.toThrow('codex app-server exited (3)');
		expect(exit).toHaveBeenCalledTimes(1);
		expect(exit.mock.calls[0]![0].message).toBe('codex app-server exited (3)');
		expect(rpc.closed).toBe(true);
		await expect(rpc.request('account/read', {})).rejects.toThrow('codex app-server exited (3)');
	});

	it('close rejects pending requests and ends the process', async () => {
		const { peer, rpc } = await open();
		const pending = rpc.request('turn/start', {});
		await peer.waitFor('turn/start');
		rpc.close();
		await expect(pending).rejects.toThrow('codex app-server closed');
		await peer.disconnected;
		expect(rpc.closed).toBe(true);
		await expect(rpc.request('account/read', {})).rejects.toThrow();
	});

	it('gives stderr to the diagnostic handler', async () => {
		const diagnostic = vi.fn();
		await open(
			{ diagnostic },
			{ env: { BRIGADIR_APP_SERVER_STDERR: 'WARN codex_core: startup\n' } }
		);
		await vi.waitFor(() => expect(diagnostic).toHaveBeenCalledWith('WARN codex_core: startup\n'));
	});

	it('a line longer than its buffer closes the connection and rejects what is pending', async () => {
		const { peer, rpc } = await open();
		const pending = rpc.request('turn/start', {});
		await peer.waitFor('turn/start');
		peer.raw('x'.repeat(4_100_000));
		await expect(pending).rejects.toThrow();
		expect(rpc.closed).toBe(true);
	});
});

describe('CodexAccount over AppServerRpc', () => {
	it('refuses the server’s requests: it only reads limits', async () => {
		const peer = await AppServerPeer.listen();
		cleanup.push(() => peer.close());
		const account = await CodexAccount.start({ command: peer.command, env: peer.env() });
		cleanup.push(() => account.close());
		expect((await peer.waitFor('initialize')).params).toMatchObject({
			clientInfo: { name: 'brigadir' },
		});
		const answer = await peer.request(0, 'mcpServer/elicitation/request', {});
		expect(answer).toEqual({
			id: 0,
			error: { code: -32601, message: 'Brigadir reads limits only' },
		});
		expect(account.closed).toBe(false);
	});

	it('a failed initialize closes the process; a dead one fails the next read', async () => {
		const peer = await AppServerPeer.listen();
		cleanup.push(() => peer.close());
		peer.on('initialize', (message) => peer.fail(message, -32603, 'boom'));
		await expect(CodexAccount.start({ command: peer.command, env: peer.env() })).rejects.toThrow(
			'boom'
		);
		await peer.disconnected;

		const second = await AppServerPeer.listen();
		cleanup.push(() => second.close());
		const account = await CodexAccount.start({ command: second.command, env: second.env() });
		cleanup.push(() => account.close());
		second.hangUp();
		await vi.waitFor(() => expect(account.closed).toBe(true));
		await expect(account.readLimits()).rejects.toThrow('codex app-server exited');
	});
});
