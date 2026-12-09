import { createServer, type Server, type Socket } from 'node:net';
import { resolve } from 'node:path';

/** The test's side of `app-server-relay.mjs`: it plays `codex app-server` (newline JSON-RPC without `jsonrpc`) line by line. */
export const relayScript = resolve('packages/transport/fixtures/app-server-relay.mjs');

export type WireMessage = {
	id?: number | string;
	method?: string;
	params?: unknown;
	result?: unknown;
	error?: { code?: number; message?: string };
};
type Waiter = { test(message: WireMessage): boolean; resolve(message: WireMessage): void };

export class AppServerPeer {
	/** Every message the client wrote, in order. */
	readonly received: WireMessage[] = [];
	hello: { argv: string[]; cwd: string } | null = null;
	private socket: Socket | null = null;
	private buffer = '';
	private taken = new Set<WireMessage>();
	private waiters: Waiter[] = [];
	private handlers = new Map<string, (message: WireMessage) => void>();
	private connectedResolve!: () => void;
	readonly connected = new Promise<void>((done) => (this.connectedResolve = done));
	private disconnectedResolve!: () => void;
	/** The relay's socket closed: the client's process ended. */
	readonly disconnected = new Promise<void>((done) => (this.disconnectedResolve = done));
	private constructor(private server: Server) {}

	static async listen(): Promise<AppServerPeer> {
		let peer!: AppServerPeer;
		const server = createServer((socket) => peer.attach(socket));
		peer = new AppServerPeer(server);
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		// Answers most clients need; a test replaces any of them with `on`.
		peer.on('initialize', (message) =>
			peer.reply(message, { userAgent: 'fake', codexHome: '/tmp/codex', platformOs: 'macos' })
		);
		// The person's Codex config as `config/read` gives it: no MCP servers and no plugins of their own.
		peer.on('config/read', (message) => peer.reply(message, { config: {}, origins: {} }));
		peer.on('thread/start', (message) => peer.reply(message, { thread: { id: 'thread-new' } }));
		return peer;
	}

	get command() {
		return { command: process.execPath, args: [relayScript] };
	}

	env(extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
		const address = this.server.address();
		const port = address && typeof address === 'object' ? address.port : 0;
		return { ...process.env, ...extra, BRIGADIR_APP_SERVER_PORT: String(port) };
	}

	/** The answer to a client request (or notification) of this method; replaces the previous one. */
	on(method: string, handler: (message: WireMessage) => void) {
		this.handlers.set(method, handler);
	}

	off(method: string) {
		this.handlers.delete(method);
	}

	send(message: unknown) {
		this.raw(JSON.stringify(message) + '\n');
	}

	raw(text: string) {
		if (!this.socket) throw new Error('No client connected');
		this.socket.write(text);
	}

	reply(message: WireMessage, result: unknown) {
		this.send({ id: message.id, result });
	}

	fail(message: WireMessage, code: number, text: string) {
		this.send({ id: message.id, error: { code, message: text } });
	}

	notify(method: string, params: unknown) {
		this.send({ method, params });
	}

	/** A request of the server to the client; resolves with the client's answer. */
	async request(id: number | string, method: string, params: unknown): Promise<WireMessage> {
		this.send({ id, method, params });
		return this.waitFor((message) => message.id === id && message.method === undefined);
	}

	/** The first message not yet taken that matches; waits for it. */
	waitFor(match: string | ((message: WireMessage) => boolean), timeoutMs = 3000) {
		const test =
			typeof match === 'string' ? (message: WireMessage) => message.method === match : match;
		const found = this.received.find((message) => !this.taken.has(message) && test(message));
		if (found) {
			this.taken.add(found);
			return Promise.resolve(found);
		}
		return new Promise<WireMessage>((resolve, reject) => {
			const timer = setTimeout(() => {
				this.waiters = this.waiters.filter((waiter) => waiter !== entry);
				reject(new Error(`The client sent no ${typeof match === 'string' ? match : 'such message'}`));
			}, timeoutMs);
			const entry: Waiter = {
				test,
				resolve: (message) => {
					clearTimeout(timer);
					resolve(message);
				},
			};
			this.waiters.push(entry);
		});
	}

	methods(): string[] {
		return this.received.flatMap((message) => (message.method ? [message.method] : []));
	}

	/** Ends the relay's socket: the client's process exits with code 3. */
	hangUp() {
		this.socket?.destroy();
	}

	async close() {
		this.socket?.destroy();
		await new Promise<void>((done) => this.server.close(() => done()));
	}

	private attach(socket: Socket) {
		this.socket = socket;
		socket.setEncoding('utf8');
		socket.on('data', (chunk: string) => this.read(chunk));
		socket.on('close', () => this.disconnectedResolve());
		socket.on('error', () => {});
	}

	private read(chunk: string) {
		this.buffer += chunk;
		for (let index = this.buffer.indexOf('\n'); index >= 0; index = this.buffer.indexOf('\n')) {
			const line = this.buffer.slice(0, index).trim();
			this.buffer = this.buffer.slice(index + 1);
			if (!line) continue;
			const message = JSON.parse(line) as WireMessage & { hello?: AppServerPeer['hello'] };
			if (message.hello) {
				this.hello = message.hello;
				this.connectedResolve();
				continue;
			}
			this.received.push(message);
			const waiter = this.waiters.find((entry) => entry.test(message));
			if (waiter) {
				this.waiters = this.waiters.filter((entry) => entry !== waiter);
				this.taken.add(message);
				waiter.resolve(message);
			}
			if (message.method) this.handlers.get(message.method)?.(message);
		}
	}
}
