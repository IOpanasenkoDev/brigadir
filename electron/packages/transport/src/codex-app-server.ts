import {
	isRecord,
	type AgentCommand,
	type AgentEvent,
	type PermissionRequest,
} from '@brigadir/core';
import type { AdapterCommand } from './adapter';
import { AppServerRpc } from './app-server-rpc';
import {
	appServerPermission,
	appServerTurnEnd,
	mapAppServerNotification,
} from './app-server-mapper';
import type { McpCommand, PromptInput } from './transport';

export type AppServerOptions = {
	/** The `codex` CLI of the person's install (`codexCommand()`); `app-server` is added to its arguments. */
	command: AdapterCommand;
	cwd: string;
	signal?: AbortSignal;
	env?: NodeJS.ProcessEnv;
	startupTimeoutMs?: number;
	/** The thread to go on with (`thread/resume`); a thread that is gone starts a new one. */
	resumeSessionId?: string;
	mcpServers?: McpCommand[];
	onEvent(event: AgentEvent): void | Promise<void>;
	requestPermission?(request: PermissionRequest, signal: AbortSignal): Promise<string | null>;
	/** spec/agents-and-providers#tool-permissions: the option to choose with no card and no event, or null to ask the person. */
	preapprove?(request: PermissionRequest): string | null;
	/** spec/voice#voice-session: the voice handed work to the thread — a turn no `send` of ours began. Runs on the event chain before any
	 *  update of that turn. `finished` settles after its `turn.completed` is on the chain, and rejects with the message of a failed turn. */
	agentTurn?(finished: Promise<void>): Promise<boolean>;
	onDiagnostic?(text: string): void;
};
/** spec/voice#voice-transport: whether this account and this Codex can talk; a list of the voices when they can. */
export type VoiceAvailability =
	{ kind: 'ready'; voices: string[] } | { kind: 'signIn' } | { kind: 'unavailable' };
const clientInfo = { name: 'brigadir', title: 'Brigadir', version: '0.0.0' };
async function initialize(rpc: AppServerRpc, timeoutMs: number) {
	await rpc.request(
		'initialize',
		{ clientInfo, capabilities: { experimentalApi: true } },
		timeoutMs
	);
	rpc.notify('initialized');
}
/** spec/voice#voice-transport: capability, not a table (rule 7) — a ChatGPT sign-in and `v3` voices from `thread/realtime/listVoices`. */
async function availability(rpc: AppServerRpc): Promise<VoiceAvailability> {
	const account = await rpc.request('account/read', { refreshToken: false }).catch(() => undefined);
	// A failed read says nothing about the sign-in: voice is just not available now.
	if (account === undefined) return { kind: 'unavailable' };
	const type =
		isRecord(account) && isRecord(account.account) ? account.account.type : (null as unknown);
	if (type !== 'chatgpt')
		return type === null || type === undefined ? { kind: 'signIn' } : { kind: 'unavailable' };
	const listed = await rpc.request('thread/realtime/listVoices', {}).catch(() => null);
	const v3 =
		isRecord(listed) && isRecord(listed.voices) && Array.isArray(listed.voices.v3)
			? listed.voices.v3.filter((voice): voice is string => typeof voice === 'string')
			: [];
	return v3.length ? { kind: 'ready', voices: v3 } : { kind: 'unavailable' };
}
/** spec/voice#voice-module: the voices for the module's popup, from a short-lived app-server that starts no thread. */
export async function readVoiceAvailability(input: {
	command: AdapterCommand;
	env?: NodeJS.ProcessEnv;
	timeoutMs?: number;
}): Promise<VoiceAvailability> {
	const rpc = new AppServerRpc(input.command, {}, { env: input.env ?? process.env });
	try {
		await initialize(rpc, input.timeoutMs ?? 15_000);
		return await availability(rpc);
	} finally {
		rpc.close();
	}
}
/**
 * spec/voice#voice-sample: a sample of a voice — its own short-lived app-server and an ephemeral thread (nothing is kept), a v3 session on
 * the voice window's offer, and one request to say the sentence once the peer is connected. `answer` is the provider's SDP; `close` ends it all.
 */
export type VoiceSampleSession = {
	answer: Promise<string>;
	say(request: string): Promise<void>;
	close(): void;
};
export async function startVoiceSample(input: {
	command: AdapterCommand;
	cwd: string;
	sdp: string;
	voice: string | null;
	/** The sample session's instructions. */
	prompt: string;
	env?: NodeJS.ProcessEnv;
	timeoutMs?: number;
	/** The session closed or failed under us after it answered. */
	onClosed?(message: string | null): void;
}): Promise<VoiceSampleSession> {
	const timeoutMs = input.timeoutMs ?? 30_000;
	let threadId: string | null = null,
		answered = false,
		closed = false;
	let settle!: { resolve(sdp: string): void; reject(error: Error): void };
	const answer = new Promise<string>((resolve, reject) => (settle = { resolve, reject }));
	answer.catch(() => {});
	const rpc = new AppServerRpc(
		input.command,
		{
			notification: (method, params) => {
				const p = isRecord(params) ? params : {};
				if (threadId && typeof p.threadId === 'string' && p.threadId !== threadId) return;
				if (method === 'thread/realtime/sdp' && typeof p.sdp === 'string') {
					answered = true;
					settle.resolve(p.sdp);
				} else if (method === 'thread/realtime/error' || method === 'thread/realtime/closed') {
					const message = typeof p.message === 'string' ? p.message : null;
					settle.reject(new Error(message ?? 'The voice session closed'));
					if (answered && !closed) input.onClosed?.(message);
				}
			},
			exit: (error) => {
				settle.reject(error);
				if (answered && !closed) input.onClosed?.(error.message);
			},
		},
		{ env: input.env ?? process.env, cwd: input.cwd }
	);
	const close = () => {
		if (closed) return;
		closed = true;
		settle.reject(new Error('The voice sample ended'));
		if (threadId)
			void rpc
				.request('thread/realtime/stop', { threadId }, 2_000)
				.catch(() => {})
				.finally(() => rpc.close());
		else rpc.close();
	};
	try {
		await initialize(rpc, timeoutMs);
		const thread = await rpc.request(
			'thread/start',
			{ cwd: input.cwd, sandbox: 'read-only', approvalPolicy: 'never', ephemeral: true },
			timeoutMs
		);
		const id = isRecord(thread) && isRecord(thread.thread) ? thread.thread.id : null;
		if (typeof id !== 'string') throw new Error('codex app-server started no thread');
		threadId = id;
		setTimeout(
			() => settle.reject(new Error('The voice session did not answer')),
			timeoutMs
		).unref?.();
		await rpc.request(
			'thread/realtime/start',
			{
				threadId: id,
				outputModality: 'audio',
				version: 'v3',
				transport: { type: 'webrtc', sdp: input.sdp },
				prompt: input.prompt,
				includeStartupContext: false,
				...(input.voice ? { voice: input.voice } : {}),
			},
			timeoutMs
		);
	} catch (error) {
		close();
		throw error;
	}
	return {
		answer,
		say: async (request) => {
			if (closed || !threadId) return;
			await rpc.request('thread/realtime/appendText', {
				threadId,
				role: 'developer',
				text: request,
			});
		},
		close,
	};
}
type Turn = {
	id: string | null;
	own: boolean;
	cancelled?: boolean;
	done(end: { reason: string; error: string | null }): void;
};
/**
 * spec/voice#voice-transport: the chat's agent through its own `codex app-server`, with the contract of `AgentTransport` — `onEvent`,
 * `requestPermission`, `preapprove`, `send` — so the chat code does not know which one it holds. One thread per chat; typed messages are
 * `turn/start`, voice is `thread/realtime/*` on the same thread. Sound never passes through here: only the SDP offer and answer.
 */
export class CodexAppServer {
	private rpc: AppServerRpc;
	private threadId: string | null = null;
	private eventTail: Promise<void> = Promise.resolve();
	private seen = new Set<string>();
	private turn: Turn | null = null;
	/** A `send` waits for `turn/start`: the next `turn/started` is its own. */
	private sending = false;
	private permissionControllers = new Set<AbortController>();
	private stopping = false;
	private readonly abort = () => this.close();
	private voice: {
		live: boolean;
		audioMs: number | null;
		answer: { resolve(sdp: string): void; reject(error: Error): void } | null;
	} = { live: false, audioMs: null, answer: null };
	private closedResolve!: () => void;
	readonly closed = new Promise<void>((resolve) => (this.closedResolve = resolve));
	private constructor(private config: AppServerOptions) {
		this.rpc = new AppServerRpc(
			config.command,
			{
				notification: (method, params) => this.notification(method, params),
				request: (method, params, id) => this.serverRequest(method, params, id),
				exit: (error) => {
					if (!this.stopping) void this.emit({ kind: 'session.failed', message: error.message });
					this.ended(error);
				},
				...(config.onDiagnostic ? { diagnostic: config.onDiagnostic } : {}),
			},
			{ env: config.env ?? process.env, cwd: config.cwd }
		);
	}
	static async start(config: AppServerOptions): Promise<CodexAppServer> {
		if (config.signal?.aborted) throw new Error('Agent start was cancelled');
		const server = new CodexAppServer(config);
		config.signal?.addEventListener('abort', server.abort, { once: true });
		try {
			const timeout = config.startupTimeoutMs ?? 30_000;
			await initialize(server.rpc, timeout);
			const own = await server.rpc
				.request('config/read', { cwd: config.cwd }, Math.min(timeout, 5_000))
				.catch(() => null);
			const params = {
				cwd: config.cwd,
				sandbox: 'read-only',
				approvalPolicy: 'on-request',
				config: threadConfig(own, config.mcpServers ?? []),
			};
			let thread: unknown = null;
			if (config.resumeSessionId)
				thread = await server.rpc
					.request('thread/resume', { threadId: config.resumeSessionId, ...params }, timeout)
					.catch(() => null);
			thread ??= await server.rpc.request('thread/start', params, timeout);
			const id = isRecord(thread) && isRecord(thread.thread) ? thread.thread.id : null;
			if (typeof id !== 'string') throw new Error('codex app-server started no thread');
			server.threadId = id;
			await server.emit({
				kind: 'session.started',
				sessionId: id,
				modes: [],
				modeId: null,
				options: [],
			});
			return server;
		} catch (error) {
			server.close();
			throw error;
		}
	}
	get id(): string {
		if (!this.threadId) throw new Error('Session is not ready');
		return this.threadId;
	}
	/** A turn runs, ours or one the voice handed over. */
	get running(): boolean {
		return this.turn !== null;
	}
	get voiceLive(): boolean {
		return this.voice.live;
	}
	validateAttachments(inputs: { kind: string }[]) {
		if (inputs.length) throw new Error('This agent does not support attachments here');
	}
	private emit(event: AgentEvent): Promise<void> {
		this.eventTail = this.eventTail.then(() => this.config.onEvent(event)).catch(() => {});
		return this.eventTail;
	}
	/** `requested` — we closed it ourselves; anything else ended it under us. */
	private ended(error: Error, requested = false) {
		for (const controller of this.permissionControllers) controller.abort();
		this.voice.answer?.reject(error);
		this.voice.answer = null;
		if (this.voice.live) {
			this.voice.live = false;
			void this.emit({
				kind: 'voice.closed',
				reason: requested ? 'requested' : 'error',
				audioMs: this.voice.audioMs,
				...(requested ? {} : { message: error.message }),
			});
		}
		this.turn?.done({ reason: 'cancelled', error: error.message });
		this.turn = null;
		this.closedResolve();
	}
	// ---------- notifications ----------
	private notification(method: string, params: unknown) {
		const p = isRecord(params) ? params : {};
		if (typeof p.threadId === 'string' && this.threadId && p.threadId !== this.threadId) return;
		switch (method) {
			case 'turn/started': {
				const id = isRecord(p.turn) && typeof p.turn.id === 'string' ? p.turn.id : null;
				if (this.sending && this.turn?.own && this.turn.id === null) {
					this.turn.id = id;
					this.interruptIfCancelled();
					return;
				}
				if (this.turn) return;
				this.agentTurn(id);
				return;
			}
			case 'turn/completed': {
				const turn = this.turn;
				if (!turn) return;
				const end = appServerTurnEnd(params);
				this.turn = null;
				this.seen.clear();
				// A failed turn ends as AgentTransport ends one: `session.failed`, no `turn.completed`.
				void this.emit(
					end.error
						? { kind: 'session.failed', message: end.error }
						: { kind: 'turn.completed', reason: end.reason }
				).then(() => turn.done(end));
				return;
			}
			case 'thread/realtime/started':
				this.voice.live = true;
				void this.emit({
					kind: 'voice.started',
					sessionId: typeof p.realtimeSessionId === 'string' ? p.realtimeSessionId : null,
				});
				return;
			case 'thread/realtime/sdp':
				if (typeof p.sdp === 'string') {
					this.voice.answer?.resolve(p.sdp);
					this.voice.answer = null;
				}
				return;
			case 'thread/realtime/error':
			case 'thread/realtime/closed': {
				const error = method === 'thread/realtime/error';
				const message = typeof p.message === 'string' ? p.message : null;
				this.voice.answer?.reject(new Error(message ?? 'The voice session closed'));
				this.voice.answer = null;
				if (!this.voice.live) return;
				this.voice.live = false;
				void this.emit({
					kind: 'voice.closed',
					reason: error ? 'error' : typeof p.reason === 'string' ? p.reason : 'closed',
					audioMs: this.voice.audioMs,
					...(error && message ? { message } : {}),
				});
				this.voice.audioMs = null;
				return;
			}
		}
		for (const event of mapAppServerNotification(method, params, this.seen)) void this.emit(event);
	}
	/** spec/voice#voice-session: a turn the voice began; the host journals its start before any of its updates. */
	private agentTurn(id: string | null) {
		let settle!: (end: { reason: string; error: string | null }) => void;
		const ended = new Promise<{ reason: string; error: string | null }>(
			(resolve) => (settle = resolve)
		);
		this.turn = { id, own: false, done: settle };
		const finished = ended.then((end) => {
			if (end.error) throw new Error(end.error);
		});
		finished.catch(() => {});
		const hook = this.config.agentTurn;
		if (hook)
			this.eventTail = this.eventTail.then(() => hook(finished).then(() => {})).catch(() => {});
	}
	// ---------- server requests ----------
	private async serverRequest(
		method: string,
		params: unknown,
		id: number | string
	): Promise<unknown> {
		if (method === 'mcpServer/elicitation/request') {
			const request = appServerPermission(String(id), params);
			if (!request) return { action: 'decline', content: null };
			const optionIds = new Set(request.options.map((option) => option.id));
			const preset = this.config.preapprove?.(request) ?? null;
			let choice = preset !== null && optionIds.has(preset) ? preset : null;
			if (choice === null) {
				const controller = new AbortController();
				this.permissionControllers.add(controller);
				try {
					await this.emit({ kind: 'permission.requested', request });
					choice = this.config.requestPermission
						? await this.config.requestPermission(request, controller.signal)
						: null;
				} finally {
					this.permissionControllers.delete(controller);
				}
			}
			return choice === 'accept'
				? { action: 'accept', content: {} }
				: { action: 'decline', content: null };
		}
		// The chat reads only (spec/settings-modules-and-onboarding#brigadir-chat-session): commands and edits that ask are declined.
		if (
			method === 'item/commandExecution/requestApproval' ||
			method === 'item/fileChange/requestApproval'
		)
			return { decision: 'decline' };
		if (method === 'execCommandApproval' || method === 'applyPatchApproval')
			return { decision: 'denied' };
		throw new Error(`Brigadir does not handle ${method}`);
	}
	private async interruptIfCancelled() {
		const turn = this.turn;
		if (!turn?.cancelled || !turn.id || !this.threadId) return;
		turn.cancelled = false;
		await this.rpc
			.request('turn/interrupt', { threadId: this.threadId, turnId: turn.id })
			.catch(() => {});
	}
	// ---------- commands ----------
	async send(command: AgentCommand, attachments: PromptInput[] = []): Promise<void> {
		if (this.stopping) throw new Error('Agent connection is closed');
		const threadId = this.id;
		if (command.kind === 'cancel') {
			for (const controller of this.permissionControllers) controller.abort();
			const turn = this.turn;
			if (!turn) return;
			// Before `turn/start` is answered the turn has no id yet: it is interrupted as soon as it has one.
			turn.cancelled = true;
			await this.interruptIfCancelled();
			return;
		}
		if (command.kind !== 'prompt') throw new Error('This agent does not support it');
		this.validateAttachments(attachments);
		if (this.turn) throw new Error('Brigadir is still answering');
		let settle!: (end: { reason: string; error: string | null }) => void;
		const ended = new Promise<{ reason: string; error: string | null }>(
			(resolve) => (settle = resolve)
		);
		this.turn = { id: null, own: true, done: settle };
		this.sending = true;
		try {
			const result = await this.rpc.request(
				'turn/start',
				{ threadId, input: [{ type: 'text', text: command.text, text_elements: [] }] },
				60_000
			);
			const id = isRecord(result) && isRecord(result.turn) ? result.turn.id : null;
			if (this.turn?.own && this.turn.id === null && typeof id === 'string') {
				this.turn.id = id;
				void this.interruptIfCancelled();
			}
		} catch (error) {
			this.turn = null;
			throw error;
		} finally {
			this.sending = false;
		}
		const end = await ended;
		if (end.error) throw new Error(end.error);
	}
	// ---------- voice ----------
	/** spec/voice#voice-transport: capability of this account and this Codex. */
	voices(): Promise<VoiceAvailability> {
		return availability(this.rpc);
	}
	/** spec/voice#voice-transport: the voice window's SDP offer in, the provider's answer out. */
	async startVoice(input: {
		sdp: string;
		voice: string | null;
		/** The voice model's instructions. */
		prompt: string;
		/** Developer instructions the thread's agent gets as the session starts (`realtimeStartInstructions`). */
		agentInstructions?: string;
		timeoutMs?: number;
	}): Promise<string> {
		const threadId = this.id;
		if (this.voice.live || this.voice.answer) throw new Error('A voice session is already live');
		const timeoutMs = input.timeoutMs ?? 30_000;
		const answer = new Promise<string>((resolve, reject) => {
			const slot = { resolve, reject };
			this.voice.answer = slot;
			// Only this start's own slot times out: a later start keeps its own.
			setTimeout(() => {
				if (this.voice.answer !== slot) return;
				this.voice.answer = null;
				reject(new Error('The voice session did not answer'));
			}, timeoutMs).unref?.();
		});
		answer.catch(() => {});
		try {
			await this.rpc.request(
				'thread/realtime/start',
				{
					threadId,
					outputModality: 'audio',
					version: 'v3',
					transport: { type: 'webrtc', sdp: input.sdp },
					prompt: input.prompt,
					...(input.agentInstructions
						? { realtimeStartInstructions: input.agentInstructions }
						: {}),
					...(input.voice ? { voice: input.voice } : {}),
				},
				timeoutMs
			);
		} catch (error) {
			this.voice.answer = null;
			throw error;
		}
		return answer;
	}
	/**
	 * spec/voice#voice-session: context for the voice (where the person is). A developer message marked as context starts no reply; a
	 * message with no role is the person's and the voice would answer it.
	 */
	async voiceContext(text: string): Promise<void> {
		if (!this.voice.live) return;
		await this.rpc.request('thread/realtime/appendText', {
			threadId: this.id,
			role: 'developer',
			text,
		});
	}
	/** spec/voice#voice-session: an instruction the voice acts on at once — the greeting. It is not the person's and is not logged. */
	async voiceSay(instruction: string): Promise<void> {
		if (!this.voice.live) return;
		await this.rpc.request('thread/realtime/appendText', {
			threadId: this.id,
			role: 'developer',
			text: instruction,
		});
	}
	/** The sound of the session so far, as the provider's data channel counted it; `voice.closed` carries the last one. */
	voiceUsage(audioMs: number) {
		if (Number.isFinite(audioMs) && audioMs >= 0) this.voice.audioMs = Math.round(audioMs);
	}
	async stopVoice(): Promise<void> {
		if (!this.threadId || this.stopping) return;
		this.voice.answer?.reject(new Error('The voice session ended'));
		this.voice.answer = null;
		await this.rpc
			.request('thread/realtime/stop', { threadId: this.threadId }, 5_000)
			.catch(() => {});
	}
	close(): void {
		if (this.stopping) return;
		this.stopping = true;
		this.config.signal?.removeEventListener('abort', this.abort);
		this.rpc.close();
		this.ended(new Error('codex app-server closed'), true);
	}
}
/**
 * spec/voice#voice-transport: the thread's `config` — only Brigadir's tools. Every other MCP server and plugin of the person's Codex setup,
 * as `config/read` answered, is turned off for this thread, and so are the ChatGPT apps; the chat's own servers are added.
 */
export function threadConfig(read: unknown, servers: McpCommand[]): Record<string, unknown> {
	const effective = isRecord(read) && isRecord(read.config) ? read.config : {};
	const names = (value: unknown) => (isRecord(value) ? Object.keys(value) : []);
	const off = { enabled: false };
	return {
		mcp_servers: {
			...Object.fromEntries(names(effective.mcp_servers).map((name) => [name, off])),
			...mcpConfig(servers),
		},
		plugins: Object.fromEntries(names(effective.plugins).map((name) => [name, off])),
		features: { apps: false },
	};
}
/** spec/voice#voice-transport: the chat's MCP server for this thread, as `mcp_servers` of its config. Brigadir's tools may wait for the person. */
function mcpConfig(servers: McpCommand[]) {
	return Object.fromEntries(
		servers.map((server) => [
			server.name,
			{
				command: server.command,
				args: server.args,
				env: Object.fromEntries(server.env.map((entry) => [entry.name, entry.value])),
				...(server.name === 'brigadir' ? { tool_timeout_sec: 604800 } : {}),
			},
		])
	);
}
