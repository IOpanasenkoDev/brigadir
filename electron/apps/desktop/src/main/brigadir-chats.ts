import { randomUUID } from 'node:crypto';
import type { MemorySave, MemorySaved } from './brigadir-memory';
import { appendFile, mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicJson, readDocument, safePath } from '@brigadir/persistence';
import {
	AgentTransport,
	CodexAppServer,
	readVoiceAvailability,
	type AdapterCommand,
	type McpCommand,
	type VoiceAvailability,
} from '@brigadir/transport';
import {
	brigadirCards,
	brigadirChatFollowUp,
	brigadirChatPrompt,
	brigadirChatTitle,
	setupInProgress,
	brigadirChatLimits,
	changeSetting,
	findSettings,
	isBrigadirChatMeta,
	isBrigadirChatRow,
	isBrigadirSetupLink,
	isRecord,
	mcpCall,
	mentionNamesText,
	promptDisplayText,
	missingSlackScopes,
	quickSlackAllows,
	selectOption,
	settingsRegistryText,
	slackManifestLink,
	type AgentEvent,
	type AgentOption,
	type AppSettings,
	type AttachmentInput,
	type PromptAttachment,
	type BrigadirCard,
	type BrigadirChatChoice,
	type BrigadirChatEntry,
	type BrigadirChatEvent,
	type BrigadirChatMeta,
	type BrigadirChatRow,
	type BrigadirChatState,
	type BrigadirSecretKind,
	brigadirSecretPage,
	type BrigadirSetupKind,
	type BrigadirSetupState,
	type BrigadirStep,
	type Locale,
	type PermissionRequest,
	type TaskKey,
	type TodoList,
	moduleOffMessages,
	todoListsText,
	todoRemindText,
	newTodoRemind,
	isTodoRepeat,
	isSoundName,
	type TodoRemind,
	memoryBlock,
	memoryLine,
	memoryPersonOf,
	memorySearch,
	isMemoryKind,
	type MemoryDoc,
	type MemoryEntry,
	type MemorySource,
} from '@brigadir/core';
/**
 * spec/todo-and-slack-inbox#todo-chat-tools: a reminder from the agent's arguments — `at` ISO (a local time is the computer's), in the
 * future; `sound` a sound's name or `none`; the zone is the computer's.
 */
export function todoRemindOf(at: unknown, repeat: unknown, sound: unknown): TodoRemind {
	const ms = typeof at === 'string' ? Date.parse(at) : NaN;
	if (!Number.isFinite(ms))
		throw new Error('at is not a time: pass ISO 8601, like 2026-12-08T17:00.');
	if (ms <= Date.now()) throw new Error('at is in the past.');
	if (repeat !== undefined && !isTodoRepeat(repeat))
		throw new Error('repeat takes daily, weekdays, weekly or monthly.');
	const named =
		typeof sound === 'string' && sound.trim().toLowerCase() !== 'none' ? sound.trim() : null;
	if (named !== null && !isSoundName(named)) throw new Error('sound is not a sound name.');
	return newTodoRemind(
		{
			at: new Date(ms).toISOString(),
			repeat: repeat ?? null,
			...(sound === undefined ? {} : { sound: named }),
		},
		Intl.DateTimeFormat().resolvedOptions().timeZone
	);
}

/** spec/settings-modules-and-onboarding#brigadir-chat: what the chat needs from the rest of main; injected so a test runs without Electron. */
export type BrigadirChatDeps = {
	/** `~/.brigadir/assistant` */
	root: string;
	mcp: {
		register(
			chat: string,
			call: (method: string, params: unknown, signal: AbortSignal) => Promise<unknown>
		): Promise<McpCommand>;
		unregister(chat: string): void;
	};
	send(event: BrigadirChatEvent): void;
	locale(): Locale;
	settings(): AppSettings;
	saveSettings(next: AppSettings): Promise<void>;
	/** Opens Settings at the row of a registry key; false — Settings has no such row. */
	openSettings(key: string): boolean;
	/** Settings ▸ Modules ▸ Remote access, where access is turned on with a password. */
	openRemoteSettings(): void;
	projects(): Promise<{ id: string; name: string; path: string }[]>;
	/** The project the window shows, the chat's working directory. */
	openProject(): string | null;
	/** Brigadir's tasks as the Slack agent gets them, and the tasks to find by id or title. */
	facts(): Promise<{ text: string; tasks: { projectId: string; id: string; title: string }[] }>;
	choice(): BrigadirChatChoice;
	today(): string;
	createTask(input: {
		projectId: string;
		alsoProjects: string[];
		title: string;
		prompt: string;
		baseRef: string | null;
	}): Promise<TaskKey>;
	sendToTask(task: TaskKey, text: string): Promise<string>;
	askTask(task: TaskKey, question: string, chat: string): Promise<string | null>;
	openTask(task: TaskKey): void;
	/** Saves a note in Notes; its id. */
	createNote(project: string | null, text: string): Promise<string>;
	/** spec/todo-and-slack-inbox#todo-chat-tools: the Todo module's lists while it is on; absent — no to-do tools. */
	todo?: {
		enabled(): boolean;
		addItem(input: {
			project: string | null;
			list: string | null;
			title: string;
			description: string;
			source: null;
			remind?: TodoRemind;
		}): Promise<{ listId: string; listName: string; project: string | null; itemId: string }>;
		lists(): Promise<TodoList[]>;
		/** spec/todo-and-slack-inbox#todo-chat-tools: `todo_remind` — sets, changes or (null) removes an item's reminder. */
		setRemind(listId: string, itemId: string, remind: TodoRemind | null): Promise<unknown>;
	};
	openExternal(url: string): void;
	/** spec/settings-modules-and-onboarding#brigadir-memory: Brigadir memory; absent — no memory block and no memory tools answer. */
	memory?: {
		read(): Promise<MemoryDoc>;
		save(input: MemorySave, source: MemorySource): Promise<MemorySaved>;
		update(id: string, text: string, source?: MemorySource): Promise<MemorySaved>;
		forget(id: string): Promise<MemoryEntry>;
		used(ids: readonly string[]): Promise<void>;
	};
	slack: {
		/** Seals a bot token after `auth.test`; the bot, team, granted scopes and app id when Slack gives them. */
		connectBot(
			token: string
		): Promise<{ bot: string; team: string; scopes: string | null; appId: string | null }>;
		connectApp(token: string): Promise<void>;
		/** spec/todo-and-slack-inbox#slack-inbox-source: the person's own token of the Slack section; who it is and the user scopes it lacks. */
		connectUser(token: string): Promise<{ user: string; team: string; missing: string[] }>;
		state(): {
			bot: boolean;
			app: boolean;
			memberId: boolean;
			listening: boolean;
			user: boolean;
		};
	};
	/**
	 * spec/composer#chat-composer: the chat's own attachments by id, in that order, each read and checked (`Attachments` of the chat's folder);
	 * the limits of a prompt hold. Without it a message carries no attachments.
	 */
	attachments?(
		chat: string,
		ids: string[]
	): Promise<{ attachment: PromptAttachment; input: AttachmentInput }[]>;
	/** A short title for a chat from its first message; null — keep the first line. */
	title?(text: string): Promise<string | null>;
	adapter?: AdapterCommand | undefined;
	/** spec/voice#voice-transport: the `codex` CLI a voice-made chat runs as `codex app-server`; null — Codex is not installed. */
	codex?(): AdapterCommand | null;
	idleMs?: number;
};
type Live = {
	id: string;
	transport: AgentTransport | CodexAppServer | null;
	/** spec/voice#voice-session: the chat was made by voice and runs on Codex's app-server. */
	voice: boolean;
	choice: BrigadirChatChoice | null;
	busy: boolean;
	answering: boolean;
	stopped: boolean;
	options: AgentOption[];
	controller: AbortController;
	timer?: ReturnType<typeof setTimeout>;
	/** spec/settings-modules-and-onboarding#memory-notices: the prompt row of the turn now running; a fact saved in it shows after it. */
	turn?: number;
};
type Waiting = { chat: string; resolve(value: { action: string; value?: string }): void };
type WatchKind = 'ci' | 'merged' | 'done';
type Watch = { chat: string; task: TaskKey; kinds: WatchKind[] };
/** A task's event as the chat tells it. */
export type BrigadirNotice = {
	kind: 'ci' | 'prMerged' | 'taskDone' | 'taskCompleted';
	task: TaskKey;
	text: string;
	tone: 'green' | 'red' | 'amber' | 'accent';
	link: string | null;
};
type Setups = Partial<
	Record<BrigadirSetupKind, { chat: string | null; name?: string; appId?: string | null }>
>;
const writeKinds = new Set(['allow_once', 'allow_always']);
/** spec/settings-modules-and-onboarding#brigadir-chat-session: the chat works in the open project's main tree, else the first project's. */
export function chatFolder(
	projects: readonly { id: string; path: string }[],
	open: string | null
): string | null {
	return (projects.find((item) => item.id === open) ?? projects[0])?.path ?? null;
}
const sameChoice = (a: BrigadirChatChoice | null, b: BrigadirChatChoice) =>
	!!a && a.provider === b.provider && a.model === b.model;
/** spec/voice#voice-agent: a voice-made chat always runs on Codex, whatever agent the Brigadir chat has in Customize per action. */
const voiceChoice: BrigadirChatChoice = { provider: 'codex', model: null };

/**
 * spec/settings-modules-and-onboarding#brigadir-chat: the Brigadir chats — each its own agent session in the open project's folder with every
 * project added, reading only; Brigadir's tools come from `BrigadirChatMcp`. A card that waits for the person (Apply, a secret, a task) holds
 * its tool call until the person answers in the window.
 */
export class BrigadirChats {
	private live = new Map<string, Live>();
	private writes = new Map<string, Promise<unknown>>();
	private waiting = new Map<string, Waiting>();
	constructor(private deps: BrigadirChatDeps) {}
	private dir(id: string) {
		return safePath(this.deps.root, 'chats', id);
	}
	// ---------- list and storage ----------
	async list(): Promise<{
		chats: BrigadirChatMeta[];
		archived: BrigadirChatMeta[];
		setups: BrigadirSetupState[];
	}> {
		const names = await readdir(join(this.deps.root, 'chats')).catch(() => [] as string[]);
		const all: BrigadirChatMeta[] = [];
		for (const name of names) {
			const meta = await this.meta(name).catch(() => null);
			if (meta) all.push(meta);
		}
		all.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
		return {
			chats: all.filter((chat) => !chat.archived),
			archived: all.filter((chat) => chat.archived),
			setups: await this.setupStates(),
		};
	}
	/** Whether a chat is in the archive, for its row menu. */
	async archivedChat(id: string) {
		return (await this.meta(id))?.archived ?? false;
	}
	private async meta(id: string): Promise<BrigadirChatMeta | null> {
		const doc = await readDocument(await safePath(this.deps.root, 'chats', id, 'chat.json'));
		return isRecord(doc) && isBrigadirChatMeta(doc.chat) ? doc.chat : null;
	}
	private async writeMeta(meta: BrigadirChatMeta) {
		await mkdir(await this.dir(meta.id), { recursive: true, mode: 0o700 });
		await atomicJson(await safePath(this.deps.root, 'chats', meta.id, 'chat.json'), {
			schemaVersion: 1,
			chat: meta,
		});
	}
	private async broadcastList() {
		this.deps.send({ kind: 'list', ...(await this.list()) });
	}
	private async rows(id: string): Promise<BrigadirChatRow[]> {
		const text = await readFile(
			await safePath(this.deps.root, 'chats', id, 'events.jsonl'),
			'utf8'
		).catch(() => '');
		return text
			.split('\n')
			.filter(Boolean)
			.flatMap((line) => {
				try {
					const value: unknown = JSON.parse(line);
					return isBrigadirChatRow(value) ? [value] : [];
				} catch {
					return [];
				}
			});
	}
	async read(id: string): Promise<BrigadirChatState> {
		const meta = await this.meta(id);
		if (!meta) throw new Error('This chat is gone.');
		const live = this.live.get(id);
		return {
			meta,
			rows: await this.rows(id),
			busy: live?.busy ?? false,
			choice: live?.choice ?? null,
		};
	}
	/** spec/settings-modules-and-onboarding#project-chat: `project` — a chat about that project only. */
	async create(project: string | null = null, voice = false): Promise<BrigadirChatMeta> {
		const now = new Date().toISOString();
		const meta: BrigadirChatMeta = {
			id: randomUUID(),
			title: '',
			createdAt: now,
			updatedAt: now,
			archived: false,
			...(project ? { project } : {}),
			...(voice ? { voice: true as const } : {}),
		};
		await this.writeMeta(meta);
		await this.broadcastList();
		return meta;
	}
	async rename(id: string, title: string) {
		const meta = await this.meta(id);
		if (!meta) return;
		await this.writeMeta({ ...meta, title: brigadirChatTitle(title) });
		await this.broadcastList();
	}
	async archive(id: string) {
		const meta = await this.meta(id);
		if (!meta) return;
		this.close(id);
		await this.writeMeta({ ...meta, archived: true });
		await this.broadcastList();
	}
	/** `Restore` of an archived chat: back in the list. */
	async unarchive(id: string) {
		const meta = await this.meta(id);
		if (!meta) return;
		await this.writeMeta({ ...meta, archived: false });
		await this.broadcastList();
	}
	async remove(id: string) {
		this.close(id);
		await rm(await this.dir(id), { recursive: true, force: true });
		await this.broadcastList();
	}
	private append(id: string, row: BrigadirChatEntry) {
		const work = (this.writes.get(id) ?? Promise.resolve())
			.catch(() => {})
			.then(async () => {
				const rows = await this.rows(id);
				const full = {
					...row,
					seq: (rows.at(-1)?.seq ?? 0) + 1,
					at: new Date().toISOString(),
				} as BrigadirChatRow;
				await mkdir(await this.dir(id), { recursive: true, mode: 0o700 });
				await appendFile(
					await safePath(this.deps.root, 'chats', id, 'events.jsonl'),
					`${JSON.stringify(full)}\n`,
					{ mode: 0o600 }
				);
				this.deps.send({ kind: 'row', id, row: full });
				return full;
			});
		this.writes.set(id, work);
		return work;
	}
	private card(chat: string, card: BrigadirCard) {
		return this.append(chat, { kind: 'card', card });
	}
	// ---------- a turn ----------
	async send(id: string, text: string, attachmentIds: string[] = []) {
		const live = this.live.get(id);
		if (live?.busy) throw new Error('Brigadir is still answering');
		let meta = await this.meta(id);
		if (!meta) throw new Error('This chat is gone.');
		const message = text.trim();
		if (!message) return;
		const attachments = attachmentIds.length
			? (await this.readAttachments(id, attachmentIds)).map((item) => item.attachment)
			: [];
		if (!meta.title) {
			// spec/composer#chat-composer: the title reads names, not tokens.
			const projects = await this.deps.projects().catch(() => []),
				{ tasks } = await this.deps.facts().catch(() => ({ tasks: [] })),
				shown = promptDisplayText(message, attachments, tasks, [], projects);
			meta = { ...meta, title: brigadirChatTitle(shown) };
			void this.deps
				.title?.(shown)
				.then(async (title) => {
					if (title) await this.rename(id, title);
				})
				.catch(() => {});
		}
		await this.writeMeta({ ...meta, updatedAt: new Date().toISOString() });
		void this.broadcastList();
		await this.turn(id, message, attachments);
	}
	private async readAttachments(chat: string, ids: string[]) {
		if (!this.deps.attachments) throw new Error('This chat takes no attachments.');
		return this.deps.attachments(chat, ids);
	}
	/** Throws when a message's attachments are gone, changed or over the limits: the window keeps its draft. */
	async checkAttachments(chat: string, ids: string[]) {
		if (ids.length) await this.readAttachments(chat, ids);
	}
	/** spec/composer#chat-composer: where the `/` list is read before the agent starts — the agent the next message runs and its working folder. */
	async slashPlace(): Promise<{ provider: 'claude' | 'codex'; folder: string }> {
		const projects = await this.deps.projects().catch(() => []);
		return {
			provider: this.deps.choice().provider,
			folder: chatFolder(projects, this.deps.openProject()) ?? this.deps.root,
		};
	}
	private liveChat(id: string, voice: boolean): Live {
		let chat = this.live.get(id);
		if (!chat) {
			chat = {
				id,
				transport: null,
				voice,
				choice: null,
				busy: false,
				answering: false,
				stopped: false,
				options: [],
				controller: new AbortController(),
			};
			this.live.set(id, chat);
		}
		return chat;
	}
	private async turn(id: string, text: string, attachments: PromptAttachment[] = []) {
		const voice = (await this.meta(id))?.voice === true;
		let chat = this.live.get(id);
		if (!chat) {
			chat = {
				id,
				transport: null,
				voice,
				choice: null,
				busy: false,
				answering: false,
				stopped: false,
				options: [],
				controller: new AbortController(),
			};
			this.live.set(id, chat);
		}
		clearTimeout(chat.timer);
		chat.busy = true;
		this.deps.send({ kind: 'busy', id, busy: true });
		const begun = Date.now();
		const choice = voice ? voiceChoice : this.deps.choice();
		try {
			const rows = await this.rows(id);
			chat.turn = (
				await this.append(id, {
					kind: 'prompt',
					text,
					choice,
					...(attachments.length ? { attachments } : {}),
				})
			).seq;
			const fresh = voice
				? !(chat.transport instanceof CodexAppServer)
				: !chat.transport || !sameChoice(chat.choice, choice);
			const projects = await this.deps.projects();
			// spec/settings-modules-and-onboarding#project-chat: a project's chat works in its main tree and sees no other project; once
			// the project is removed it goes on as a plain chat.
			const own = (await this.meta(id))?.project,
				scope = own ? projects.find((item) => item.id === own) : undefined;
			if (fresh)
				await (voice
					? this.startServer(chat, rows, projects)
					: this.start(chat, choice, rows, scope ? [scope] : projects, scope));
			const facts = await this.deps.facts().catch(() => ({ text: '', tasks: [] }));
			// spec/composer#chat-composer: task and project pills become their names and ids; attachments go as blocks where their pills stand.
			const said = mentionNamesText(
				text,
				facts.tasks.map((task) => ({
					...task,
					project: projects.find((item) => item.id === task.projectId)?.name ?? task.projectId,
				})),
				projects
			);
			const inputs = attachments.length
				? (
						await this.readAttachments(
							id,
							attachments.map((item) => item.id)
						)
					).map((item) => ({ ...item.input, id: item.attachment.id }))
				: [];
			chat.stopped = false;
			chat.answering = true;
			try {
				await chat.transport!.send(
					{
						kind: 'prompt',
						text: fresh
							? brigadirChatPrompt({
									text: said,
									language: /[а-яіїєґ]/i.test(text) ? 'uk' : this.deps.locale(),
									today: this.deps.today(),
									project:
										scope?.name ??
										projects.find((item) => item.id === this.deps.openProject())?.name ??
										null,
									...(scope ? { scoped: true } : {}),
									projects: (scope ? [scope] : projects).map(({ name, path }) => ({ name, path })),
									facts: facts.text,
									settings: settingsRegistryText(this.deps.settings()),
									setups: await this.unfinishedSetups(),
									todo: this.deps.todo?.enabled() ?? false,
									memory: await this.memoryText(scope ? [scope.id] : null, projects),
								})
							: brigadirChatFollowUp({ text: said, facts: facts.text }),
					},
					inputs
				);
			} finally {
				chat.answering = false;
			}
			await this.append(id, {
				kind: 'done',
				milliseconds: Date.now() - begun,
				stopped: chat.stopped,
			});
		} catch (error) {
			await this.append(id, {
				kind: 'failed',
				message: error instanceof Error ? error.message.slice(0, 300) : String(error).slice(0, 300),
			});
		} finally {
			chat.busy = false;
			this.deps.send({ kind: 'busy', id, busy: false });
			this.idle(chat);
		}
	}
	/** The agent closes 10 min after its last turn — never while a voice session is live on it. */
	private idle(chat: Live) {
		clearTimeout(chat.timer);
		if (chat.transport instanceof CodexAppServer && chat.transport.voiceLive) return;
		chat.timer = setTimeout(() => this.close(chat.id), this.deps.idleMs ?? 600_000);
	}
	private async start(
		chat: Live,
		choice: BrigadirChatChoice,
		rows: BrigadirChatRow[],
		projects: { id: string; name: string; path: string }[],
		scope?: { path: string }
	) {
		chat.transport?.close();
		chat.transport = null;
		chat.controller = new AbortController();
		const cwd = scope?.path ?? chatFolder(projects, this.deps.openProject()) ?? this.deps.root;
		await mkdir(this.deps.root, { recursive: true, mode: 0o700 });
		// After a restart the same provider and model go on with the journal's session.
		const last = rows.findLast((row) => row.kind === 'prompt'),
			started = rows.findLast(
				(row) => row.kind === 'event' && row.event.kind === 'session.started'
			);
		const resume =
			chat.choice === null &&
			last?.kind === 'prompt' &&
			last.choice &&
			sameChoice(last.choice, choice) &&
			started?.kind === 'event' &&
			started.event.kind === 'session.started'
				? started.event.sessionId
				: undefined;
		const mcp = await this.deps.mcp.register(chat.id, (method, params, signal) =>
			this.tool(chat.id, method, params, signal)
		);
		const transport = await AgentTransport.start({
			provider: choice.provider,
			cwd,
			signal: chat.controller.signal,
			mcpServers: [mcp],
			...(projects.some((item) => item.path !== cwd)
				? {
						additionalDirectories: projects.map((item) => item.path).filter((path) => path !== cwd),
					}
				: {}),
			...(this.deps.adapter ? { adapter: this.deps.adapter } : {}),
			...(resume ? { resumeSessionId: resume } : {}),
			requestPermission: async (request) => this.permission(request),
			preapprove: (request) => {
				const call = mcpCall(request.tool);
				return call?.server === 'brigadir'
					? (request.options.find((option) => option.kind === 'allow_once')?.id ?? null)
					: null;
			},
			onEvent: (event) => this.event(chat, event),
		});
		chat.transport = transport;
		chat.choice = choice;
		if (choice.model) {
			const option = selectOption(chat.options, 'model');
			if (option?.choices.some((item) => item.value === choice.model))
				await transport.send({ kind: 'setOption', id: option.id, value: choice.model });
		}
	}
	private event(chat: Live, event: AgentEvent) {
		if (chat.voice && this.voiceEvent(chat, event)) return;
		if (event.kind === 'session.started' || event.kind === 'options.changed')
			chat.options = event.options;
		// A resumed session may replay its history on load; only the answer to our message is the chat's. The agent's commands
		// may come before the first answer; the `/` menu reads them (spec/composer#chat-composer).
		if (event.kind === 'session.started' || event.kind === 'commands.changed' || chat.answering)
			void this.append(chat.id, { kind: 'event', event });
	}
	/** spec/settings-modules-and-onboarding#brigadir-chat-session: reads and commands that read; every edit and every other command is declined. */
	private permission(request: PermissionRequest): string | null {
		const call = mcpCall(request.tool);
		if (call?.server === 'brigadir' || quickSlackAllows(request.tool))
			return request.options.find((option) => option.kind === 'allow_once')?.id ?? null;
		return request.options.find((option) => !writeKinds.has(option.kind))?.id ?? null;
	}
	async stop(id: string) {
		const chat = this.live.get(id);
		if (!chat?.busy) return;
		chat.stopped = true;
		for (const [card, wait] of this.waiting) if (wait.chat === id) this.answer(id, card, 'cancel');
		await chat.transport?.send({ kind: 'cancel' }).catch(() => {});
	}
	close(id: string) {
		const chat = this.live.get(id);
		if (!chat) return;
		this.live.delete(id);
		clearTimeout(chat.timer);
		chat.controller.abort();
		chat.transport?.close();
		this.deps.mcp.unregister(id);
		for (const [card, wait] of this.waiting) if (wait.chat === id) this.answer(id, card, 'cancel');
	}
	closeAll() {
		for (const id of [...this.live.keys()]) this.close(id);
	}
	// ---------- voice ----------
	/** spec/voice#voice-transport: whether this account and this Codex can talk. */
	async voiceAvailability(): Promise<VoiceAvailability> {
		const command = this.deps.codex?.() ?? null;
		if (!command) return { kind: 'unavailable' };
		return readVoiceAvailability({ command });
	}
	/** spec/voice#voice-session: a voice-made chat's own agent — Codex's app-server on one thread, resumed from the journal after a restart. */
	private async startServer(
		chat: Live,
		rows: BrigadirChatRow[],
		projects: { id: string; name: string; path: string }[]
	) {
		chat.transport?.close();
		chat.transport = null;
		chat.controller = new AbortController();
		const command = this.deps.codex?.() ?? null;
		if (!command) throw new Error('Codex is not installed');
		const cwd = chatFolder(projects, this.deps.openProject()) ?? this.deps.root;
		await mkdir(this.deps.root, { recursive: true, mode: 0o700 });
		const started = rows.findLast(
			(row) => row.kind === 'event' && row.event.kind === 'session.started'
		);
		const resume =
			started?.kind === 'event' && started.event.kind === 'session.started'
				? started.event.sessionId
				: undefined;
		const mcp = await this.deps.mcp.register(chat.id, (method, params, signal) =>
			this.tool(chat.id, method, params, signal)
		);
		chat.transport = await CodexAppServer.start({
			command,
			cwd,
			signal: chat.controller.signal,
			mcpServers: [mcp],
			...(resume ? { resumeSessionId: resume } : {}),
			requestPermission: async (request) => this.permission(request),
			// spec/voice#voice-agent: Brigadir's tools never show the agent's own permission card; those that need the person ask with Brigadir's card.
			preapprove: (request) => (mcpCall(request.tool)?.server === 'brigadir' ? 'accept' : null),
			onEvent: (event) => this.event(chat, event),
			agentTurn: (finished) => this.voiceTurn(chat, finished),
		});
		chat.choice = voiceChoice;
	}
	/** The chat's app-server, started when it is not running. */
	private async server(id: string): Promise<CodexAppServer> {
		const meta = await this.meta(id);
		if (!meta?.voice) throw new Error('This chat was not made by voice.');
		const chat = this.liveChat(id, true);
		clearTimeout(chat.timer);
		if (!(chat.transport instanceof CodexAppServer))
			await this.startServer(chat, await this.rows(id), await this.deps.projects());
		return chat.transport as CodexAppServer;
	}
	/**
	 * spec/voice#voice-transport: the voice window's SDP offer to the chat's thread; the provider's answer. The thread's agent gets the chat's
	 * instructions as the session starts, with the tasks as they are now.
	 */
	async voiceStart(id: string, input: { sdp: string; voice: string | null; prompt: string }) {
		const server = await this.server(id);
		const projects = await this.deps.projects().catch(() => []);
		const facts = await this.deps.facts().catch(() => ({ text: '', tasks: [] }));
		const agentInstructions = brigadirChatPrompt({
			text: '',
			language: this.deps.locale(),
			today: this.deps.today(),
			project: projects.find((item) => item.id === this.deps.openProject())?.name ?? null,
			projects: projects.map(({ name, path }) => ({ name, path })),
			facts: facts.text,
			settings: settingsRegistryText(this.deps.settings()),
			setups: await this.unfinishedSetups(),
			todo: this.deps.todo?.enabled() ?? false,
			memory: await this.memoryText(null, projects),
			voice: true,
		});
		return server.startVoice({ ...input, agentInstructions });
	}
	async voiceStop(id: string) {
		const chat = this.live.get(id);
		if (!(chat?.transport instanceof CodexAppServer)) return;
		await chat.transport.stopVoice();
		if (!chat.busy) this.idle(chat);
	}
	async voiceContext(id: string, text: string) {
		const chat = this.live.get(id);
		if (chat?.transport instanceof CodexAppServer) await chat.transport.voiceContext(text);
	}
	/** spec/voice#voice-session: the greeting — an instruction the voice says at once; nothing of it is logged. */
	async voiceSay(id: string, instruction: string) {
		const chat = this.live.get(id);
		if (chat?.transport instanceof CodexAppServer) await chat.transport.voiceSay(instruction);
	}
	voiceUsage(id: string, audioMs: number) {
		const chat = this.live.get(id);
		if (chat?.transport instanceof CodexAppServer) chat.transport.voiceUsage(audioMs);
	}
	/** Whether the chat was made by voice. */
	async voiceChat(id: string): Promise<boolean> {
		return (await this.meta(id).catch(() => null))?.voice === true;
	}
	/** A task by the id or title a tool was given, with its title. */
	async taskTitle(ref: string): Promise<{ task: TaskKey; title: string } | null> {
		const { tasks } = await this.deps.facts().catch(() => ({ text: '', tasks: [] }));
		const needle = ref.trim().toLowerCase();
		const task =
			tasks.find((item) => item.id === ref.trim()) ??
			tasks.find((item) => item.title.toLowerCase() === needle);
		return task ? { task: { projectId: task.projectId, id: task.id }, title: task.title } : null;
	}
	/**
	 * spec/voice#voice-session: what a voice-made chat logs. The person's phrase, heard to the end, is their message; `voice.started` and
	 * `voice.closed` bound the session; nothing the transport could not name. True — handled here.
	 */
	private voiceEvent(chat: Live, event: AgentEvent): boolean {
		if (event.kind === 'unhandled') return true;
		if (event.kind === 'voice.started' || event.kind === 'voice.closed') {
			void this.append(chat.id, { kind: 'event', event });
			if (event.kind === 'voice.closed' && !chat.busy) this.idle(chat);
			return true;
		}
		if (event.kind === 'message.delta' && event.role === 'user') {
			if (event.content.kind === 'text') void this.voicePhrase(chat.id, event.content.text);
			return true;
		}
		return false;
	}
	private async voicePhrase(id: string, text: string) {
		const said = text.trim().slice(0, brigadirChatLimits.message);
		if (!said) return;
		const meta = await this.meta(id);
		if (!meta) return;
		await this.writeMeta({
			...meta,
			...(meta.title ? {} : { title: brigadirChatTitle(said) }),
			updatedAt: new Date().toISOString(),
		});
		if (!meta.title)
			void this.deps
				.title?.(said)
				.then(async (title) => {
					if (title) await this.rename(id, title);
				})
				.catch(() => {});
		await this.append(id, { kind: 'prompt', text: said, choice: voiceChoice });
		void this.broadcastList();
	}
	/** spec/voice#voice-session: the voice handed work to the agent — a turn as if the person had typed it. */
	private voiceTurn(chat: Live, finished: Promise<void>): Promise<boolean> {
		clearTimeout(chat.timer);
		chat.busy = true;
		chat.answering = true;
		chat.stopped = false;
		this.deps.send({ kind: 'busy', id: chat.id, busy: true });
		const begun = Date.now();
		void finished
			.then(
				() =>
					this.append(chat.id, {
						kind: 'done',
						milliseconds: Date.now() - begun,
						stopped: chat.stopped,
					}),
				(error: unknown) =>
					this.append(chat.id, {
						kind: 'failed',
						message: (error instanceof Error ? error.message : String(error)).slice(0, 300),
					})
			)
			.finally(() => {
				chat.answering = false;
				chat.busy = false;
				this.deps.send({ kind: 'busy', id: chat.id, busy: false });
				this.idle(chat);
			});
		return Promise.resolve(true);
	}
	// ---------- cards the person answers ----------
	/** The window's answer to a waiting card: `apply` / `cancel` (a setting), `secret` with its value, `start` / `decline` (a task). */
	answer(chat: string, card: string, action: string, value?: string) {
		const wait = this.waiting.get(card);
		if (!wait || wait.chat !== chat) return false;
		this.waiting.delete(card);
		wait.resolve({ action, ...(value !== undefined ? { value } : {}) });
		return true;
	}
	private wait(chat: string, card: string, signal: AbortSignal) {
		return new Promise<{ action: string; value?: string }>((resolve) => {
			this.waiting.set(card, { chat, resolve });
			signal.addEventListener('abort', () => this.answer(chat, card, 'cancel'), { once: true });
		});
	}
	/** `Undo` on a setting card: the old value goes back while the setting still has the new one. */
	async undo(chat: string, card: string) {
		const found = brigadirCards(await this.rows(chat)).find((item) => item.id === card);
		if (found?.type !== 'setting' || found.state !== 'done') throw new Error('Nothing to undo');
		const settings = this.deps.settings();
		const now = changeSetting(settings, found.key, found.after);
		if (JSON.stringify(now.before) !== JSON.stringify(found.after))
			throw new Error('The setting changed since. Undo is off.');
		await this.deps.saveSettings(changeSetting(settings, found.key, found.before).settings);
		await this.card(chat, { ...found, state: 'undone' });
	}
	/** A link card's button: opens only links a setup built. */
	async openLink(chat: string, card: string) {
		const found = brigadirCards(await this.rows(chat)).find((item) => item.id === card);
		if (found?.type !== 'link' || !isBrigadirSetupLink(found.url)) return;
		this.deps.openExternal(found.url);
		if (!found.opened) await this.card(chat, { ...found, opened: true });
	}
	// ---------- tools ----------
	private async tool(
		chat: string,
		method: string,
		params: unknown,
		signal: AbortSignal
	): Promise<unknown> {
		const args = isRecord(params) ? params : {};
		const str = (name: string) => (typeof args[name] === 'string' ? (args[name] as string) : '');
		switch (method) {
			case 'settings_find':
				return findSettings(str('query'), this.deps.settings(), this.deps.locale());
			case 'settings_set':
				return this.setSetting(chat, str('key'), args.value, signal);
			case 'settings_open':
				if (!this.deps.openSettings(str('key'))) throw new Error(`No setting ${str('key')}.`);
				return 'opened';
			case 'setup_start':
				return this.setup(chat, str('kind') as BrigadirSetupKind, str('name') || null);
			case 'secret_request':
				return this.secret(chat, str('kind') as BrigadirSecretKind, signal);
			case 'open_link': {
				const url = str('url');
				if (!isBrigadirSetupLink(url))
					throw new Error('Only links a setup built open from the chat.');
				await this.card(chat, {
					type: 'link',
					id: randomUUID(),
					url,
					label: str('label') || 'Open',
					title: str('label') || 'Open',
					detail: url.replace(/^https:\/\//, '').split('?')[0]!,
					opened: false,
				});
				return 'shown; it opens when the person clicks it';
			}
			case 'create_task':
				return this.proposeTask(chat, args, signal);
			case 'send_to_task':
				return this.deps.sendToTask(await this.taskOf(str('task')), str('text'));
			case 'ask_task':
				return (
					(await this.deps.askTask(await this.taskOf(str('task')), str('question'), chat)) ??
					'The task agent did not answer.'
				);
			case 'open_task':
				this.deps.openTask(await this.taskOf(str('task')));
				return 'opened';
			case 'note':
				return this.note(chat, str('text'), str('title') || null, str('project') || null);
			case 'watch':
				return this.watch(
					chat,
					await this.taskOf(str('task')),
					Array.isArray(args.kinds)
						? args.kinds.filter(
								(kind): kind is WatchKind => kind === 'ci' || kind === 'merged' || kind === 'done'
							)
						: []
				);
			case 'unwatch':
				return this.unwatch(chat, str('task') ? await this.taskOf(str('task')) : null);
			case 'todo_add':
				return this.todoAdd(chat, {
					title: str('title'),
					description: str('description'),
					project: str('project') || null,
					list: str('list') || null,
					remind: isRecord(args.remind)
						? todoRemindOf(args.remind.at, args.remind.repeat, args.remind.sound)
						: null,
				});
			case 'todo_remind':
				return this.todoRemind(
					str('item'),
					str('at') ? todoRemindOf(args.at, args.repeat, args.sound) : null
				);
			case 'todo_lists':
				return this.todoLists(str('project') || null);
			case 'memory_save':
				return this.memorySave(chat, args);
			case 'memory_update': {
				const saved = await this.memoryStore().update(
					str('id'),
					str('text'),
					this.memorySource(chat)
				);
				return saved.change === 'same' ? 'unchanged' : 'updated';
			}
			case 'memory_forget':
				await this.memoryStore().forget(str('id'));
				return 'forgotten';
			case 'memory_search': {
				const projects = await this.deps.projects().catch(() => []),
					found = memorySearch((await this.memoryStore().read()).entries, str('query'), projects);
				void this.memoryStore()
					.used(found.map((entry) => entry.id))
					.catch(() => {});
				return found.length
					? found.map((entry) => memoryLine(entry, projects)).join('\n')
					: 'Nothing in memory matches.';
			}
			default:
				throw new Error(`Unknown tool ${method}`);
		}
	}
	// ---------- memory ----------
	private memoryStore() {
		if (!this.deps.memory) throw new Error('Brigadir memory is unavailable.');
		return this.deps.memory;
	}
	/** spec/settings-modules-and-onboarding#memory-recall: the prompt's `Memory` block — entries with no project and the chat's projects'. */
	private async memoryText(
		scope: string[] | null,
		projects: { id: string; name: string }[]
	): Promise<string | undefined> {
		if (!this.deps.memory) return undefined;
		const doc = await this.deps.memory.read().catch(() => null);
		return doc ? memoryBlock(doc.entries, projects, scope) : '';
	}
	/** The notice of a fact saved now stands after the turn that is running. */
	private memorySource(chat: string): MemorySource {
		const turn = this.live.get(chat)?.turn;
		return { kind: 'chat', chat, ...(turn ? { turn } : {}) };
	}
	private async memorySave(chat: string, args: Record<string, unknown>) {
		if (!isMemoryKind(args.kind)) throw new Error('Unknown kind of fact.');
		const text = typeof args.text === 'string' ? args.text : '',
			project =
				typeof args.project === 'string' && args.project.trim()
					? await this.projectOf(args.project)
					: null;
		if (typeof args.project === 'string' && args.project.trim() && !project)
			throw new Error(`No project ${args.project}.`);
		const saved = await this.memoryStore().save(
			{ kind: args.kind, text, project: project?.id ?? null, person: memoryPersonOf(args.person) },
			this.memorySource(chat)
		);
		return saved.change === 'same'
			? { id: saved.entry.id, saved: 'already remembered' }
			: { id: saved.entry.id, saved: saved.change };
	}
	// ---------- notes and watches ----------
	private async note(chat: string, text: string, title: string | null, project: string | null) {
		let projectId: string | null = null;
		if (project) {
			const found = (await this.deps.projects()).find(
				(item) => item.id === project || item.name.toLowerCase() === project.trim().toLowerCase()
			);
			if (!found) throw new Error(`No project ${project}.`);
			projectId = found.id;
		}
		const body = title && !text.trimStart().startsWith('#') ? `# ${title}\n\n${text}` : text;
		const note = await this.deps.createNote(projectId, body);
		await this.card(chat, {
			type: 'note',
			id: randomUUID(),
			note,
			title: title ?? brigadirChatTitle(text),
			project,
		});
		return { note, saved: true };
	}
	// ---------- to-dos ----------
	private todoStore() {
		const todo = this.deps.todo;
		if (!todo?.enabled()) throw new Error(moduleOffMessages.todo);
		return todo;
	}
	/** A project by id or name (any case); `none` and null — No project. */
	private async projectOf(project: string | null) {
		if (!project || project.trim().toLowerCase() === 'none') return null;
		const found = (await this.deps.projects()).find(
			(item) => item.id === project || item.name.toLowerCase() === project.trim().toLowerCase()
		);
		if (!found) throw new Error(`No project ${project}.`);
		return found;
	}
	private async todoAdd(
		chat: string,
		input: {
			title: string;
			description: string;
			project: string | null;
			list: string | null;
			remind: TodoRemind | null;
		}
	) {
		const todo = this.todoStore();
		if (!input.title.trim()) throw new Error('title is empty.');
		const project = await this.projectOf(input.project);
		const added = await todo.addItem({
			project: project?.id ?? null,
			list: input.list,
			title: input.title,
			description: input.description,
			source: null,
			...(input.remind ? { remind: input.remind } : {}),
		});
		await this.card(chat, {
			type: 'todo',
			id: randomUUID(),
			list: added.listId,
			item: added.itemId,
			title: input.title.trim(),
			listName: added.listName,
			project: project?.name ?? null,
			...(input.remind ? { remind: input.remind } : {}),
		});
		return `Added to ${added.listName || 'Untitled list'} (${project?.name ?? 'No project'})${input.remind ? `, ${todoRemindText(input.remind, false)}` : ''}.`;
	}
	/** spec/todo-and-slack-inbox#todo-chat-tools: `todo_remind` — the item by id, else by title (an exact title first, then one that contains it). */
	private async todoRemind(item: string, remind: TodoRemind | null) {
		const todo = this.todoStore();
		const lists = await todo.lists(),
			wanted = item.trim().toLowerCase(),
			all = lists.flatMap((list) => list.items.map((one) => ({ list, item: one })));
		const byId = all.filter((one) => one.item.id === item.trim());
		const exact = all.filter(
			(one) => !one.item.done && one.item.title.trim().toLowerCase() === wanted
		);
		const found = byId.length
			? byId
			: exact.length
				? exact
				: all.filter((one) => !one.item.done && one.item.title.toLowerCase().includes(wanted));
		if (!found.length) throw new Error(`No to-do «${item}». Call todo_lists for the ids.`);
		if (found.length > 1)
			throw new Error(
				`Several to-dos match «${item}»: ${found
					.slice(0, 8)
					.map((one) => `[${one.item.id}] ${one.item.title}`)
					.join('; ')}. Pass the id.`
			);
		const { list, item: target } = found[0]!;
		await todo.setRemind(list.id, target.id, remind);
		return remind
			? `Reminder on «${target.title}»: ${todoRemindText(remind, false)}.`
			: `Removed the reminder of «${target.title}».`;
	}
	private async todoLists(project: string | null) {
		const todo = this.todoStore();
		const projects = await this.deps.projects();
		const only = project === null ? undefined : ((await this.projectOf(project))?.id ?? null);
		const lists = (await todo.lists()).filter(
			(list) => only === undefined || list.project === only
		);
		return todoListsText(
			lists,
			(id) => projects.find((item) => item.id === id)?.name ?? 'No project'
		);
	}
	private async readWatches(): Promise<Watch[]> {
		const doc = await readDocument(await safePath(this.deps.root, 'watches.json')).catch(
			() => null
		);
		return isRecord(doc) && Array.isArray(doc.watches) ? (doc.watches as Watch[]) : [];
	}
	private async writeWatches(watches: Watch[]) {
		await mkdir(this.deps.root, { recursive: true, mode: 0o700 });
		await atomicJson(await safePath(this.deps.root, 'watches.json'), { schemaVersion: 1, watches });
	}
	private async watch(chat: string, task: TaskKey, kinds: WatchKind[]) {
		if (!kinds.length) throw new Error('kinds takes ci, merged or done.');
		const watches = (await this.readWatches()).filter(
			(item) =>
				!(item.chat === chat && item.task.projectId === task.projectId && item.task.id === task.id)
		);
		const before = (await this.readWatches()).find(
			(item) =>
				item.chat === chat && item.task.projectId === task.projectId && item.task.id === task.id
		);
		await this.writeWatches([
			...watches,
			{ chat, task, kinds: [...new Set([...(before?.kinds ?? []), ...kinds])] },
		]);
		return `Watching: this chat hears when ${kinds.join(', ')} happens to the task; each kind once.`;
	}
	private async unwatch(chat: string, task: TaskKey | null) {
		const watches = await this.readWatches(),
			kept = watches.filter(
				(item) =>
					item.chat !== chat ||
					(task !== null && (item.task.projectId !== task.projectId || item.task.id !== task.id))
			);
		await this.writeWatches(kept);
		return watches.length === kept.length ? 'Nothing was watched.' : 'Stopped watching.';
	}
	/** spec/settings-modules-and-onboarding#brigadir-chat-tools: an event of a task — CI, a merge, a turn's end, completion — reaches the chats that watch it. */
	async notice(event: BrigadirNotice) {
		const kind: WatchKind =
			event.kind === 'ci' ? 'ci' : event.kind === 'prMerged' ? 'merged' : 'done';
		const watches = await this.readWatches();
		let changed = false;
		for (const watch of watches) {
			if (
				watch.task.projectId !== event.task.projectId ||
				watch.task.id !== event.task.id ||
				!watch.kinds.includes(kind)
			)
				continue;
			watch.kinds = watch.kinds.filter((item) => item !== kind);
			changed = true;
			if (!(await this.meta(watch.chat).catch(() => null))) continue;
			await this.card(watch.chat, {
				type: 'event',
				id: randomUUID(),
				text: event.text,
				tone: event.tone,
				link: event.link,
				task: event.task,
			});
			const meta = await this.meta(watch.chat);
			if (meta) await this.writeMeta({ ...meta, updatedAt: new Date().toISOString() });
		}
		if (changed) {
			await this.writeWatches(watches.filter((watch) => watch.kinds.length));
			await this.broadcastList();
		}
	}
	private async taskOf(ref: string): Promise<TaskKey> {
		const { tasks } = await this.deps.facts();
		const needle = ref.trim().toLowerCase();
		const task =
			tasks.find((item) => item.id === ref.trim()) ??
			tasks.find((item) => item.title.toLowerCase() === needle);
		if (!task) throw new Error(`No task ${ref}. Name it by its id from the task list.`);
		return { projectId: task.projectId, id: task.id };
	}
	private async setSetting(chat: string, key: string, value: unknown, signal: AbortSignal) {
		const change = changeSetting(this.deps.settings(), key, value);
		if (JSON.stringify(change.before) === JSON.stringify(change.after))
			return `${key} is already ${JSON.stringify(change.after)}.`;
		const card: Extract<BrigadirCard, { type: 'setting' }> = {
			type: 'setting',
			id: randomUUID(),
			key,
			place: change.place,
			before: change.before,
			after: change.after,
			state: change.confirm ? 'pending' : 'done',
			...(change.confirm ? { fact: settingFact(key) } : {}),
		};
		if (change.confirm) {
			await this.card(chat, card);
			const { action } = await this.wait(chat, card.id, signal);
			if (action !== 'apply') {
				await this.card(chat, { ...card, state: 'cancelled' });
				return 'The person cancelled the change.';
			}
		}
		// The settings as they are now: the person may have changed others while the card waited.
		await this.deps.saveSettings(changeSetting(this.deps.settings(), key, value).settings);
		await this.card(chat, { ...card, state: 'done' });
		return { key, before: change.before, after: change.after };
	}
	private async proposeTask(chat: string, args: Record<string, unknown>, signal: AbortSignal) {
		const projects = await this.deps.projects();
		const names = Array.isArray(args.projects)
			? args.projects.filter((item): item is string => typeof item === 'string')
			: [];
		const find = (name: string) =>
			projects.find(
				(item) => item.id === name || item.name.toLowerCase() === name.trim().toLowerCase()
			);
		const missing = names.find((name) => !find(name));
		if (missing !== undefined || !names.length)
			throw new Error(
				`No project ${missing ?? ''}. Projects: ${projects.map((item) => item.name).join(', ')}`
			);
		const ids = [...new Set(names.map((name) => find(name)!.id))];
		const card: Extract<BrigadirCard, { type: 'task' }> = {
			type: 'task',
			id: randomUUID(),
			project: ids.map((id) => projects.find((item) => item.id === id)!.name).join(' + '),
			title: String(args.title ?? '').slice(0, 80),
			prompt: String(args.prompt ?? ''),
			base: typeof args.base === 'string' ? args.base : null,
			state: 'proposed',
		};
		await this.card(chat, card);
		const { action } = await this.wait(chat, card.id, signal);
		if (action !== 'start') {
			await this.card(chat, { ...card, state: 'declined' });
			return 'declined';
		}
		const task = await this.deps.createTask({
			projectId: ids[0]!,
			alsoProjects: ids.slice(1),
			title: card.title,
			prompt: card.prompt,
			baseRef: card.base,
		});
		await this.card(chat, { ...card, state: 'started', task });
		return { task: task.id, project: task.projectId, started: true };
	}
	// ---------- setups ----------
	private async readSetups(): Promise<Setups> {
		const doc = await readDocument(await safePath(this.deps.root, 'setups.json')).catch(() => null);
		return isRecord(doc) && isRecord(doc.setups) ? (doc.setups as Setups) : {};
	}
	private async writeSetups(setups: Setups) {
		await mkdir(this.deps.root, { recursive: true, mode: 0o700 });
		await atomicJson(await safePath(this.deps.root, 'setups.json'), { schemaVersion: 1, setups });
	}
	private slackSteps(name: string | undefined): BrigadirStep[] {
		const state = this.deps.slack.state();
		return [
			{ name: 'Name', detail: name ?? 'Brigadir', done: Boolean(name) || state.bot },
			{
				name: 'Create in Slack',
				detail: 'api.slack.com · pick the workspace, then Create',
				done: state.bot,
			},
			{
				name: 'Bot token',
				detail: 'Install to Workspace, then the Bot User OAuth Token',
				done: state.bot,
			},
			{
				name: 'App-level token',
				detail: 'Basic Information ▸ App-Level Tokens · connections:write',
				done: state.app,
			},
			{ name: 'Your member ID', detail: 'Profile ▸ ⋯ ▸ Copy member ID', done: state.memberId },
		];
	}
	private async setupStates(): Promise<BrigadirSetupState[]> {
		const setups = await this.readSetups();
		const steps = this.slackSteps(setups.slack?.name);
		const done = steps.filter((step) => step.done).length;
		const next = steps.find((step) => !step.done);
		const slack: BrigadirSetupState = {
			kind: 'slack',
			done: !next,
			status: !next
				? this.deps.slack.state().listening
					? 'Listening for mentions'
					: 'Connected'
				: done === 0 && !setups.slack
					? 'Not set up'
					: `${done} of ${steps.length} · ${next.name}`,
			chat: setups.slack?.chat ?? null,
		};
		const remote = this.deps.settings().remoteAccess.enabled;
		return [
			slack,
			{
				kind: 'remoteAccess',
				done: remote,
				status: remote ? 'On' : 'Not set up',
				chat: setups.remoteAccess?.chat ?? null,
			},
		];
	}
	private async unfinishedSetups(): Promise<string> {
		const states = await this.setupStates();
		return states
			.filter(setupInProgress)
			.map((state) => `- ${state.kind}: ${state.status}`)
			.join('\n');
	}
	private async setup(chat: string, kind: BrigadirSetupKind, name: string | null) {
		const setups = await this.readSetups();
		if (kind === 'remoteAccess') {
			await this.writeSetups({ ...setups, remoteAccess: { chat } });
			this.deps.openRemoteSettings();
			void this.broadcastList();
			return 'Opened Settings ▸ Modules ▸ Remote access: the person turns it on there with a password and pairs each device. Tell them so.';
		}
		const own = { ...setups.slack, chat, ...(name ? { name } : {}) };
		await this.writeSetups({ ...setups, slack: own });
		const steps = this.slackSteps(own.name);
		await this.card(chat, {
			type: 'steps',
			id: 'setup-slack',
			setup: 'slack',
			title: 'Slack setup',
			steps,
		});
		const state = this.deps.slack.state();
		if (!state.bot)
			await this.card(chat, {
				type: 'link',
				id: 'slack-create',
				url: slackManifestLink(own.name ?? 'Brigadir'),
				label: 'Create in Slack',
				title: `Create the ${own.name ?? 'Brigadir'} app`,
				detail: 'api.slack.com · scopes, events and Socket Mode are filled in',
				opened: false,
			});
		void this.broadcastList();
		const lines = steps.map(
			(step, index) =>
				`${index + 1}. ${step.name} — ${step.done ? 'done' : 'to do'}: ${step.detail}`
		);
		return [
			'Steps (shown to the person as a card):',
			...lines,
			state.bot
				? 'The bot token is connected.'
				: 'A "Create in Slack" button is in the chat: tell the person to open it, pick the workspace and press Create, then Install to Workspace; then ask for the bot token with secret_request kind slackBotToken.',
			state.bot && !state.app
				? "Next: tell them to open the app's Basic Information ▸ App-Level Tokens, generate one with connections:write, then ask for it with secret_request kind slackAppToken."
				: '',
			state.bot && !state.user
				? "For the Slack section (the person's own mentions and day summaries): the app also needs its User OAuth Token. Tell them to open the app's OAuth & Permissions page, check that User Token Scopes list channels:history, groups:history, im:history, mpim:history, users:read, usergroups:read, search:read (an app made before needs them added and Reinstall to Workspace), then ask for the User OAuth Token (xoxp-…) with secret_request kind slackUserToken. Only when they want the section."
				: '',
			!state.memberId
				? 'Last: their member ID (Profile ▸ ⋯ ▸ Copy member ID, starts with U) — ask them to paste it in the chat (it is not a secret) and save it with settings_set key slack.memberId.'
				: '',
			'Every developer needs their own Slack app: with one app shared, Slack spreads mentions across everyone connected to it.',
		]
			.filter(Boolean)
			.join('\n');
	}
	private async refreshSteps(chat: string) {
		const setups = await this.readSetups();
		await this.card(chat, {
			type: 'steps',
			id: 'setup-slack',
			setup: 'slack',
			title: 'Slack setup',
			steps: this.slackSteps(setups.slack?.name),
		});
		void this.broadcastList();
	}
	private async secret(
		chat: string,
		kind: BrigadirSecretKind,
		signal: AbortSignal
	): Promise<string> {
		const card: Extract<BrigadirCard, { type: 'secret' }> = {
			type: 'secret',
			id: randomUUID(),
			kind,
			state: 'waiting',
			page: brigadirSecretPage(kind, (await this.readSetups()).slack?.appId),
		};
		await this.card(chat, card);
		for (;;) {
			const { action, value } = await this.wait(chat, card.id, signal);
			if (action !== 'secret' || !value) {
				await this.card(chat, { ...card, state: 'closed' });
				return 'The person closed the field without a token.';
			}
			await this.card(chat, { ...card, state: 'checking' });
			try {
				if (kind === 'slackBotToken') {
					const bot = await this.deps.slack.connectBot(value.trim());
					const setups = await this.readSetups();
					await this.writeSetups({ ...setups, slack: { ...setups.slack, chat, appId: bot.appId } });
					const missing = bot.scopes === null ? [] : missingSlackScopes(bot.scopes);
					const link = bot.appId
						? `https://api.slack.com/apps/${bot.appId}/oauth`
						: 'https://api.slack.com/apps';
					await this.card(
						chat,
						missing.length
							? {
									...card,
									state: 'scopes',
									result: `@${bot.bot} · ${bot.team} · missing ${missing.join(', ')}`,
									link,
								}
							: { ...card, state: 'connected', result: `@${bot.bot} · ${bot.team}` }
					);
					await this.refreshSteps(chat);
					return missing.length
						? `Connected as @${bot.bot} in ${bot.team}, but the token lacks scopes: ${missing.join(', ')}. Tell the person to add them on the app's OAuth & Permissions page (the card has the link) and Reinstall to Workspace, then paste the new token: call secret_request again.`
						: `Connected as @${bot.bot} in ${bot.team}.${bot.appId ? ` The app's pages: https://api.slack.com/apps/${bot.appId}/general` : ''}`;
				}
				if (kind === 'slackUserToken') {
					const account = await this.deps.slack.connectUser(value.trim());
					const setups = await this.readSetups();
					const appId = setups.slack?.appId,
						link = appId
							? `https://api.slack.com/apps/${appId}/oauth`
							: 'https://api.slack.com/apps';
					await this.card(
						chat,
						account.missing.length
							? {
									...card,
									state: 'scopes',
									result: `${account.user} · ${account.team} · missing ${account.missing.join(', ')}`,
									link,
								}
							: { ...card, state: 'connected', result: `${account.user} · ${account.team}` }
					);
					return account.missing.length
						? `Connected as ${account.user} in ${account.team}, but the token lacks user scopes: ${account.missing.join(', ')}. Tell the person to add them under User Token Scopes on the app's OAuth & Permissions page (the card has the link) and Reinstall to Workspace, then paste the new User OAuth Token: call secret_request again.`
						: `Connected as ${account.user} in ${account.team}. The Slack section now shows their mentions; Socket Mode brings new ones while the app-level token is connected.`;
				}
				await this.deps.slack.connectApp(value.trim());
				await this.card(chat, { ...card, state: 'connected', result: 'Listening for mentions' });
				await this.refreshSteps(chat);
				return 'The app-level token is connected; Brigadir listens for mentions.';
			} catch (error) {
				const message =
					error instanceof Error
						? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
						: String(error);
				await this.card(chat, { ...card, state: 'error', result: message.slice(0, 200) });
				// The card stays open for another try.
			}
		}
	}
}
/** What a change behind a confirmation removes or allows, as one line of its card. */
function settingFact(key: string): string {
	if (key === 'agents.slackPostWithoutAsking')
		return 'Agents post to Slack without a permission card.';
	if (key.startsWith('modules.'))
		return 'Its part of the window, menu items, background work and agent tools go away.';
	return '';
}
