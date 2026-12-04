import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import type { AdapterCommand } from './adapter';
type Pending = {
	resolve(value: unknown): void;
	reject(error: Error): void;
	timer: ReturnType<typeof setTimeout>;
};
/** A JSON-RPC error the app-server answered with; `code` as it sent it. */
export class AppServerError extends Error {
	constructor(
		message: string,
		readonly code: number | null
	) {
		super(message);
	}
}
export type AppServerHandlers = {
	notification?(method: string, params: unknown): void;
	/** A request of the server (an approval, an elicitation); its result, or a throw for an error answer. Absent — every request is refused. */
	request?(method: string, params: unknown, id: number | string): Promise<unknown>;
	exit?(error: Error): void;
	diagnostic?(text: string): void;
};
/**
 * spec/agents-and-providers#quota-sources, spec/voice#voice-transport: one `codex app-server` child — newline-delimited JSON-RPC
 * without the `jsonrpc` field, on stdio. Requests time out; a dead child rejects every pending one.
 */
export class AppServerRpc {
	private child: ChildProcessWithoutNullStreams;
	private pending = new Map<number, Pending>();
	private next = 0;
	private buffer = '';
	private ended: Error | null = null;
	constructor(
		command: AdapterCommand,
		private handlers: AppServerHandlers = {},
		options: { env?: NodeJS.ProcessEnv; cwd?: string; args?: string[] } = {}
	) {
		this.child = spawn(command.command, [...command.args, 'app-server', ...(options.args ?? [])], {
			stdio: ['pipe', 'pipe', 'pipe'],
			env: options.env ?? process.env,
			...(options.cwd ? { cwd: options.cwd } : {}),
			shell: false,
		});
		this.child.stdout.setEncoding('utf8');
		this.child.stdout.on('data', (chunk: string) => this.read(chunk));
		if (handlers.diagnostic) {
			this.child.stderr.setEncoding('utf8');
			this.child.stderr.on('data', (chunk: string) => handlers.diagnostic?.(chunk));
		} else this.child.stderr.resume();
		const end = (error: Error) => this.fail(error);
		this.child.once('error', end);
		this.child.once('exit', (code, signal) =>
			end(new Error(`codex app-server exited (${signal ?? code})`))
		);
		this.child.stdin.on('error', end);
	}
	get closed() {
		return this.ended !== null;
	}
	private read(chunk: string) {
		this.buffer += chunk;
		if (this.buffer.length > 4_000_000) {
			this.kill();
			this.fail(new Error('codex app-server sent a message too long to read'));
			return;
		}
		for (let index = this.buffer.indexOf('\n'); index >= 0; index = this.buffer.indexOf('\n')) {
			const line = this.buffer.slice(0, index).trim();
			this.buffer = this.buffer.slice(index + 1);
			if (!line) continue;
			let message: unknown;
			try {
				message = JSON.parse(line);
			} catch {
				continue;
			}
			if (!message || typeof message !== 'object') continue;
			const value = message as {
				id?: unknown;
				method?: unknown;
				params?: unknown;
				result?: unknown;
				error?: { message?: unknown; code?: unknown };
			};
			if (typeof value.id === 'number' && value.method === undefined) {
				const request = this.pending.get(value.id);
				if (!request) continue;
				this.pending.delete(value.id);
				clearTimeout(request.timer);
				if (value.error)
					request.reject(
						new AppServerError(
							typeof value.error.message === 'string'
								? value.error.message
								: 'codex app-server request failed',
							typeof value.error.code === 'number' ? value.error.code : null
						)
					);
				else request.resolve(value.result);
			} else if (
				(typeof value.id === 'number' || typeof value.id === 'string') &&
				typeof value.method === 'string'
			)
				void this.answer(value.id, value.method, value.params);
			else if (typeof value.method === 'string')
				this.handlers.notification?.(value.method, value.params);
		}
	}
	private async answer(id: number | string, method: string, params: unknown) {
		if (!this.handlers.request) {
			this.write({ id, error: { code: -32601, message: 'Brigadir does not handle this request' } });
			return;
		}
		try {
			const result = await this.handlers.request(method, params, id);
			this.write({ id, result });
		} catch (error) {
			this.write({
				id,
				error: { code: -32601, message: error instanceof Error ? error.message : String(error) },
			});
		}
	}
	private write(message: unknown) {
		if (this.ended) return;
		this.child.stdin.write(JSON.stringify(message) + '\n');
	}
	notify(method: string, params?: unknown) {
		this.write(params === undefined ? { method } : { method, params });
	}
	request(method: string, params: unknown, timeoutMs = 15_000): Promise<unknown> {
		if (this.ended) return Promise.reject(this.ended);
		const id = ++this.next;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this.pending.delete(id);
				reject(new Error(`${method} timed out`));
			}, timeoutMs);
			this.pending.set(id, { resolve, reject, timer });
			this.write({ id, method, params });
		});
	}
	/** The child ended or broke the protocol: every pending request fails and the owner hears it once. */
	private fail(error: Error) {
		if (this.ended) return;
		this.ended = error;
		for (const [, request] of this.pending) {
			clearTimeout(request.timer);
			request.reject(error);
		}
		this.pending.clear();
		this.handlers.exit?.(error);
	}
	private kill() {
		if (this.child.exitCode === null && this.child.signalCode === null) this.child.kill('SIGTERM');
	}
	/** The owner closes it: pending requests fail, the exit handler is not called. */
	close() {
		this.kill();
		if (!this.ended) {
			this.ended = new Error('codex app-server closed');
			for (const [, request] of this.pending) {
				clearTimeout(request.timer);
				request.reject(this.ended);
			}
			this.pending.clear();
		}
	}
}
