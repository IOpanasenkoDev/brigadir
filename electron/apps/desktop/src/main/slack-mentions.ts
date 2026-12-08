import { randomUUID } from 'node:crypto';
import {
	isRecord,
	slackActionOf,
	slackPlain,
	slackActions,
	slackAllowed,
	slackButtons,
	slackFindTasks,
	slackMentionText,
	slackMentionWords,
	slackLabelName,
	slackFindNotes,
	slackNoteAddition,
	slackNoteText,
	slackNoteTitle,
	slackProjectsNamed,
	slackVerbatim,
	type SlackNoteRef,
	slackLanguage,
	slackLocalize,
	slackNamedProject,
	type SlackProjectRef,
	slackActive,
	slackAgentAnswer,
	slackAgentMessage,
	slackAgentSteps,
	slackAnswerReply,
	slackFactsText,
	slackModelAnswer,
	type SlackAgentStep,
	type SlackTaskFacts,
	type SlackLanguage,
	slackProjectPrefix,
	slackReply,
	slackStatus,
	slackSummaryPrompt,
	slackTaskTitle,
	slackThreadText,
	type SlackButton,
	type SlackSettings,
	type SlackStatusInput,
	type SlackTaskInfo,
	type SlackThreadMessage,
	type SlackThreadRef,
	type TaskKey,
	slackPRNumbers,
	slackWatchKinds,
	slackWatchReply,
	type SlackWatchKind,
	memoryBlock,
	memorySlackMessage,
	memorySlackUndone,
	type MemoryDoc,
	type MemoryEntry,
	type MemorySource,
} from '@brigadir/core';
import type { SlackAnswering } from './slack-answers';
import type { MemorySave, MemorySaved } from './brigadir-memory';
import type { SlackWatchInput } from './slack-watches';
import type { SlackSideSession } from './slack-sessions';

/** The Slack thread a side question comes from: its session lives per thread; `context` — the thread above, as text. */
export type SlackSideThread = { channel: string; ts: string; context: string | null };

export type SlackTaskInput = {
	projectId: string;
	title: string;
	prompt: string;
	/** The thread above the mention as plain text — the task's text attachment; `null` for a mention outside a thread. */
	context: string | null;
	/** `New task: Start` — starts now; `Ask in Brigadir` — waits in the backlog with a notice. */
	start: boolean;
	/** `null` — a task from the Brigadir chat, with no Slack thread. */
	thread: SlackThreadRef | null;
	/** spec/notifications-slack-notes-and-schedules#slack-agent: the other projects the agent named for the task; their folders join it. */
	alsoProjects: string[];
	/** The branch the agent named to start from (`master`, `origin/release`); `null` — the project's base. */
	baseRef?: string | null;
};
/**
 * What Brigadir gives Slack: its projects and tasks, the helper model, task and note creation (the mentions), and the agent's
 * messages and answers (spec/notifications-slack-notes-and-schedules#slack).
 */
export type SlackBrigadir = SlackAnswering & {
	notesOn(): boolean;
	/** One one-shot of the helper agent (spec/composer-steering-queue-and-ghost#ghost-headless); `null` — no helper agent or its window is spent. */
	helper(prompt: string, characterLimit: number): Promise<string | null>;
	/** spec/notifications-slack-notes-and-schedules#slack: a side question to the task's agent (spec/composer-steering-queue-and-ghost#quick-question, read-only); its answer, or `null`. */
	askAgent(
		task: TaskKey,
		question: string,
		language: SlackLanguage,
		thread?: SlackSideThread
	): Promise<string | null>;
	/** spec/notifications-slack-notes-and-schedules#slack-agent: the Slack agent — a session in a project's main tree that sees every project and runs only commands that read; its answer. */
	askCode?(
		/** The project to start in; `null` — the first one. The agent sees every project either way. */
		projectId: string | null,
		question: string,
		language: SlackLanguage,
		thread: SlackSideThread,
		agent?: {
			facts?: string;
			ack?(text: string): void;
			/** spec/settings-modules-and-onboarding#memory-recall: the `Memory` block; `owner` — the message's author is the person. */
			memory?: { block: string; owner: boolean };
		}
	): Promise<string | null>;
	/** The thread's side session that still waits for a follow-up (ten minutes after its last answer). */
	sideSession?(channel: string, ts: string): SlackSideSession | null;
	/** spec/notifications-slack-notes-and-schedules#slack-agent: what the bot said running the agent's actions, for its next message in the thread. */
	actionResults?(channel: string, ts: string, said: string[]): void;
	createTask(input: SlackTaskInput): Promise<{ projectId: string; id: string; title: string }>;
	tasks(projectId: string): Promise<SlackTaskInfo[]>;
	/** The plan N of M and the CI state of a task, from its journal and the watched runs. */
	status(task: SlackTaskInfo): Promise<Pick<SlackStatusInput, 'plan' | 'ci'>>;
	createNote(project: string | null, text: string): Promise<void>;
	/** spec/notifications-slack-notes-and-schedules#slack-note: every note, for `append` to find one by its title. */
	notes(): Promise<SlackNoteRef[]>;
	/** The addition goes to the end of the note, after a blank line; an open note in the app takes it without losing an edit. */
	appendNote(
		id: string,
		addition: string
	): Promise<void>; /** spec/settings-modules-and-onboarding#brigadir-memory: Brigadir memory; without it the agent gets no block and `remember` does nothing. */
	memory?: {
		read(): Promise<MemoryDoc>;
		save(input: MemorySave, source: MemorySource): Promise<MemorySaved>;
		forget(id: string): Promise<MemoryEntry>;
		undo(id: string, text: string): Promise<MemoryEntry>;
		used(ids: readonly string[]): Promise<void>;
	};
};
export type SlackMentionDeps = SlackBrigadir & {
	api(
		method: string,
		body: Record<string, unknown>,
		form?: boolean
	): Promise<Record<string, unknown>>;
	settings(): SlackSettings;
	projects(): Promise<SlackProjectRef[]>;
	/** The bot's own user (`auth.test`'s `user_id`): its mention is cut from the text, its messages are not answered. */
	botUser(): string | null;
	/** The project whose `Where` channel this is (by ID or by a name the bot learned). */
	channelProject(channel: string): Promise<string | null>;
	channelName(channel: string): Promise<string | null>;
	/** The task whose messages go to this thread (threads of posted events and tasks made here). */
	taskOfThread(channel: string, ts: string): TaskKey | null;
	threadStarted(task: TaskKey, thread: { channel: string; ts: string }): void;
	/** «Watch and tell me here» (slack-watches.ts); without them a watch request is not understood. */
	watch?(inputs: SlackWatchInput[]): Promise<'ok' | 'full'>;
	unwatch?(channel: string, ts: string): Promise<number>;
	/** One pass over the watches right after a new one: what already happened is answered now. */
	watchNow?(): void;
	now?(): number;
	/** spec/notifications-slack-notes-and-schedules#slack-working: how often the working line is set again; a minute by default. */
	workingEveryMs?: number;
};
/** A PR a watch may read: the task that has it and its repo's scope. */
type WatchPick = {
	task: SlackTaskInfo;
	scopeId: string;
	number: number;
	url: string;
	state: SlackTaskInfo['prs'][number]['state'];
};
/** A watch request as far as it is known; a button fills in what was ambiguous. */
type WatchDraft = { kinds: SlackWatchKind[]; pr?: WatchPick; task?: SlackTaskInfo };
/**
 * spec/notifications-slack-notes-and-schedules#slack-note: a note request as far as it is known. `text` — the person's own words, already found
 * in the message; `projectId` — set once the project is known (`null` — no project); `noteId` / `create` — set once the note to add
 * to is known, or `Create note` was chosen.
 */
type NoteDraft = {
	kind: 'thread' | 'summary' | 'text';
	text: string | null;
	title: string | null;
	append: string | null;
	project: string | null;
	projectId?: string | null;
	noteId?: string;
	create?: true;
};
/** One mention, as the handlers need it. `replyTs` — the thread the bot answers in (the mention's own, or its root). */
type Mention = {
	user: string;
	channel: string;
	ts: string;
	replyTs: string;
	inThread: boolean;
	text: string;
	/** The message as the person wrote it, spacing kept: a note's own words are taken from it. */
	words: string;
	/** The message as Slack sent it, `<@U…>` mentions kept: a remembered person's member ID must stand in it. */
	raw?: string;
	projectId: string | null;
	/** The project named by an `in <project>: …` prefix, found or not; a note resolves it itself (several of that name → asked). */
	prefixName: string | null;
	/** The project came from an `in <project>:` prefix: the person named it, the dispatch does not move it. */
	prefixed: boolean;
	/** The project whose `Where` channel this is. */
	channelProject: string | null;
	unknownProject: string | null;
	thread: SlackThreadMessage[];
	/** The request's language; every answer to it is in it. */
	language: SlackLanguage;
	/** spec/notifications-slack-notes-and-schedules#slack-agent: while the agent's actions run, what the bot said about them — the agent's next message tells it. */
	log?: string[];
	/** spec/notifications-slack-notes-and-schedules#slack-working: Slack refused the working line for this request; it is not asked again. */
	noStatus?: boolean;
};
type Pending = {
	mention: Mention;
	at: number;
	tasks?: TaskKey[];
	drafts?: WatchDraft[];
	notes?: NoteDraft[];
};
const pendingMs = 5 * 60_000,
	seenLimit = 300,
	/** Slack drops a status after two minutes without a message. */
	workingEveryMs = 60_000;

/**
 * spec/notifications-slack-notes-and-schedules#slack-working: «<bot> is working…» under one thread while an agent prepares the answer.
 * Slack takes the line away when the bot posts and after two minutes of silence, so it is set again every minute until `stop`.
 * A status Slack refuses is not tried again for this request: the caller says it with a message.
 */
class Working {
	private shown: string | null = null;
	private timer: ReturnType<typeof setInterval> | null = null;
	private last: Promise<unknown> = Promise.resolve();
	constructor(
		private readonly set: (status: string) => Promise<unknown>,
		private readonly everyMs: number,
		/** Slack refused the line earlier in this request. */
		public refused = false
	) {}
	/** `false` — Slack does not show it. Lines go out in the order they were asked for. */
	show(status: string): Promise<boolean> {
		const sent = this.last.then(async () => {
			if (this.refused) return false;
			try {
				await this.set(status);
			} catch {
				this.refused = this.shown === null;
				return false;
			}
			this.shown = status;
			return true;
		});
		this.last = sent;
		if (!this.timer) {
			this.timer = setInterval(() => {
				if (this.shown) void this.set(this.shown).catch(() => {});
			}, this.everyMs);
			this.timer.unref?.();
		}
		return sent;
	}
	/** The work ended: the line is not set again; a message that follows takes it away. */
	stop() {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
	}
	/** The work ended and no message follows. */
	async clear() {
		this.stop();
		await this.last;
		if (this.shown === null) return;
		this.shown = null;
		await this.set('').catch(() => {});
	}
}

/**
 * spec/notifications-slack-notes-and-schedules#slack: an `@bot` mention — a task, the state of one, a note, or buttons when unclear. Everyone but the allowed
 * people gets an ephemeral refusal; the answer to «what state» is Brigadir's own data. Buttons keep their mention in memory
 * for five minutes.
 */
export class SlackMentions {
	private pending = new Map<string, Pending>();
	private seen: string[] = [];
	constructor(private readonly deps: SlackMentionDeps) {}
	private now() {
		return this.deps.now?.() ?? Date.now();
	}
	/** Events API callback of Socket Mode; only `app_mention` is ours. */
	async event(payload: Record<string, unknown>) {
		const event = payload.event;
		if (!isRecord(event) || event.type !== 'app_mention') return;
		if (event.bot_id || typeof event.subtype === 'string') return;
		const user = typeof event.user === 'string' ? event.user : null,
			channel = typeof event.channel === 'string' ? event.channel : null,
			ts = typeof event.ts === 'string' ? event.ts : null;
		if (!user || !channel || !ts || user === this.deps.botUser()) return;
		// Slack sends an envelope again when the ack was late; one mention is answered once.
		const id = typeof payload.event_id === 'string' ? payload.event_id : `${channel}/${ts}`;
		if (this.seen.includes(id)) return;
		this.seen.push(id);
		if (this.seen.length > seenLimit) this.seen.splice(0, this.seen.length - seenLimit);
		const threadTs = typeof event.thread_ts === 'string' ? event.thread_ts : null,
			replyTs = threadTs ?? ts;
		const language = slackLanguage(typeof event.text === 'string' ? event.text : '');
		if (!this.allowed(user)) {
			await this.ephemeral({ channel, user, replyTs, language }, slackReply.notAllowed);
			return;
		}
		const raw = slackMentionText(
				typeof event.text === 'string' ? event.text : '',
				this.deps.botUser()
			),
			projects = await this.deps.projects().catch(() => []),
			prefix = slackProjectPrefix(raw, projects),
			text = prefix ? prefix.rest : raw,
			channelProject = await this.deps.channelProject(channel).catch(() => null);
		const mention: Mention = {
			user,
			channel,
			ts,
			replyTs,
			inThread: threadTs !== null,
			text,
			words: slackMentionWords(
				typeof event.text === 'string' ? event.text : '',
				this.deps.botUser()
			),
			raw: typeof event.text === 'string' ? event.text : '',
			prefixName: prefix ? ('project' in prefix ? prefix.name : prefix.unknown) : null,
			projectId:
				prefix && 'project' in prefix
					? prefix.project
					: (channelProject ?? (prefix ? null : slackNamedProject(text, projects))),
			prefixed: !!prefix && 'project' in prefix,
			channelProject,
			unknownProject: prefix && 'unknown' in prefix ? prefix.unknown : null,
			thread: threadTs ? await this.replies(channel, threadTs, ts) : [],
			language,
		};
		try {
			if (!text && !mention.inThread) {
				await this.reply(mention, slackReply.noText);
				return;
			}
			await this.agent(mention);
		} catch (error) {
			await this.reply(mention, slackReply.failed(reason(error))).catch(() => {});
		}
	}
	/** `block_actions` of our buttons. */
	async interactive(payload: Record<string, unknown>) {
		if (payload.type !== 'block_actions' || !Array.isArray(payload.actions)) return;
		const action = payload.actions[0],
			user = isRecord(payload.user) && typeof payload.user.id === 'string' ? payload.user.id : null,
			container = isRecord(payload.container) ? payload.container : {},
			channel =
				isRecord(payload.channel) && typeof payload.channel.id === 'string'
					? payload.channel.id
					: typeof container.channel_id === 'string'
						? container.channel_id
						: null;
		if (!isRecord(action) || typeof action.action_id !== 'string' || !user || !channel) return;
		const kind = slackActionOf(action.action_id);
		if (!kind || kind === slackActions.answer) return;
		if (kind === slackActions.memory) {
			await this.memoryUndo(payload, action, user, channel);
			return;
		}
		const [pendingId = '', taskId] = (typeof action.value === 'string' ? action.value : '').split(
				':'
			),
			messageTs = typeof container.message_ts === 'string' ? container.message_ts : null,
			threadTs = typeof container.thread_ts === 'string' ? container.thread_ts : (messageTs ?? '');
		const where = { channel, user, replyTs: threadTs };
		if (!this.allowed(user)) {
			await this.ephemeral(where, slackReply.notAllowed);
			return;
		}
		this.prune();
		const pending = this.pending.get(pendingId);
		if (!pending) {
			await this.ephemeral(where, slackReply.expired);
			return;
		}
		this.pending.delete(pendingId);
		// The buttons are answered: their message keeps its text and loses the buttons.
		if (messageTs && isRecord(payload.message) && typeof payload.message.text === 'string')
			void this.deps
				.api('chat.update', { channel, ts: messageTs, text: payload.message.text, blocks: [] })
				.catch(() => {});
		const mention = { ...pending.mention, user };
		try {
			if (kind === slackActions.watch) {
				const draft = pending.drafts?.[Number(taskId)];
				if (draft) await this.watch(mention, draft);
			} else if (kind === slackActions.note) {
				const draft = pending.notes?.[Number(taskId)];
				if (draft) await this.note(mention, draft);
			}
		} catch (error) {
			await this.reply(mention, slackReply.failed(reason(error))).catch(() => {});
		}
	}
	private allowed(user: string) {
		return slackAllowed(this.deps.settings(), user);
	}
	/** The thread above the mention (the mention itself left out), oldest first. */
	private async replies(
		channel: string,
		threadTs: string,
		own: string
	): Promise<SlackThreadMessage[]> {
		try {
			const value = await this.deps.api(
				'conversations.replies',
				{ channel, ts: threadTs, limit: 200, inclusive: true },
				true
			);
			if (!Array.isArray(value.messages)) return [];
			return value.messages.flatMap((message): SlackThreadMessage[] => {
				if (!isRecord(message) || message.ts === own || typeof message.ts !== 'string') return [];
				const author =
					typeof message.user === 'string'
						? message.user
						: isRecord(message.bot_profile) && typeof message.bot_profile.name === 'string'
							? message.bot_profile.name
							: typeof message.username === 'string'
								? message.username
								: 'someone';
				const files = Array.isArray(message.files)
					? message.files.flatMap((file) =>
							isRecord(file) && typeof file.permalink === 'string'
								? [
										{
											name: typeof file.name === 'string' ? file.name : 'file',
											url: file.permalink,
										},
									]
								: []
						)
					: [];
				return [
					{
						user: author,
						ts: message.ts,
						text: typeof message.text === 'string' ? message.text : '',
						...(files.length ? { files } : {}),
					},
				];
			});
		} catch {
			// Without channels:history / groups:history the thread is not readable; the mention alone still works.
			return [];
		}
	}
	/**
	 * «Write here when …»: what to watch (CI of a PR, its merge, a task done), then which PR — `#N`, else the thread task's
	 * open one — and which task — the thread's, else the one the text names. Ambiguous: up to three buttons; nothing found:
	 * what is missing.
	 */
	private async watch(mention: Mention, start: WatchDraft) {
		let draft = start;
		if (!draft.kinds.length) {
			await this.choose(
				mention,
				slackWatchReply.what,
				slackWatchKinds.map((kind) => ({
					label: slackWatchReply.labels[kind],
					draft: { ...draft, kinds: [kind] },
				}))
			);
			return;
		}
		const own = mention.inThread ? this.deps.taskOfThread(mention.channel, mention.replyTs) : null,
			pool = await this.watchPool(mention, own),
			ownTask =
				(own && pool.find((task) => task.projectId === own.projectId && task.id === own.id)) ||
				null;
		if (draft.kinds.some((kind) => kind !== 'task-done') && !draft.pr) {
			const numbers = slackPRNumbers(mention.text),
				picks = watchPicks(pool, numbers, ownTask ?? draft.task ?? null, mention.text);
			if (!picks.length) {
				await this.reply(
					mention,
					numbers.length ? slackWatchReply.noPR(numbers) : slackWatchReply.noOpenPR
				);
				return;
			}
			if (picks.length > 1) {
				await this.choose(
					mention,
					slackWatchReply.severalPRs,
					picks.slice(0, 3).map((pick) => ({
						label: `#${pick.number} · ${pick.task.title}`,
						draft: { ...draft, pr: pick },
					}))
				);
				return;
			}
			draft = { ...draft, pr: picks[0]! };
		}
		if (draft.kinds.includes('task-done') && !draft.task) {
			let task = ownTask ?? draft.pr?.task ?? null;
			if (!task) {
				const found = slackFindTasks(
					mention.text,
					pool.filter((item) => !item.archived)
				);
				if (!found.length) {
					await this.reply(mention, slackReply.noTask);
					return;
				}
				if (found.length > 1) {
					await this.choose(
						mention,
						slackReply.severalTasks,
						found
							.slice(0, 3)
							.map((item) => ({ label: item.title, draft: { ...draft, task: item } }))
					);
					return;
				}
				task = found[0]!;
			}
			draft = { ...draft, task };
		}
		const completed = draft.task?.status === 'completed' && draft.kinds.includes('task-done'),
			kinds = completed ? draft.kinds.filter((kind) => kind !== 'task-done') : draft.kinds;
		if (!kinds.length) {
			await this.reply(mention, slackWatchReply.completed(draft.task!.title));
			return;
		}
		const ref = (task: SlackTaskInfo) => ({
			projectId: task.projectId,
			id: task.id,
			title: task.title,
		});
		const inputs: SlackWatchInput[] = kinds.map((kind) =>
			kind === 'task-done'
				? {
						kind,
						channel: mention.channel,
						ts: mention.replyTs,
						by: mention.user,
						language: mention.language,
						task: ref(draft.task!),
						pr: null,
						last: draft.task!.status,
					}
				: {
						kind,
						channel: mention.channel,
						ts: mention.replyTs,
						by: mention.user,
						language: mention.language,
						task: ref(draft.pr!.task),
						pr: {
							projectId: draft.pr!.task.projectId,
							taskId: draft.pr!.task.id,
							scopeId: draft.pr!.scopeId,
							number: draft.pr!.number,
							url: draft.pr!.url,
						},
					}
		);
		if ((await this.deps.watch!(inputs)) === 'full') {
			await this.reply(mention, slackWatchReply.tooMany);
			return;
		}
		await this.reply(
			mention,
			[
				slackWatchReply.watching(inputs),
				...(completed ? [slackWatchReply.completed(draft.task!.title)] : []),
			].join('\n')
		);
		this.deps.watchNow?.();
	}
	/** The tasks a watch may name: the thread task's project, the mention's project, else every project's. */
	private async watchPool(mention: Mention, own: TaskKey | null) {
		const ids = own
			? [own.projectId]
			: mention.projectId
				? [mention.projectId]
				: (await this.deps.projects().catch(() => [])).map((project) => project.id);
		return (await Promise.all(ids.map((id) => this.deps.tasks(id).catch(() => [])))).flat();
	}
	private async unwatch(mention: Mention) {
		const count = await this.deps.unwatch!(mention.channel, mention.replyTs);
		await this.reply(mention, count ? slackWatchReply.stopped(count) : slackWatchReply.nothing);
	}
	private choose(mention: Mention, text: string, options: { label: string; draft: WatchDraft }[]) {
		return this.buttons(
			mention,
			text,
			options.map((option, index) => ({
				action: slackActions.watch,
				label: option.label,
				task: String(index),
			})),
			undefined,
			options.map((option) => option.draft)
		);
	}
	/** The task in the first project; the other projects' folders join it (spec/notifications-slack-notes-and-schedules#slack-agent). */
	private async create(
		mention: Mention,
		ids: string[],
		title: string | null,
		prompt?: string | null,
		baseRef?: string | null
	) {
		const start = this.deps.settings().mentions.start === 'start',
			projects = await this.deps.projects().catch(() => []),
			name = (id: string) => projects.find((item) => item.id === id)?.name ?? id,
			[projectId, ...alsoProjects] = ids as [string, ...string[]];
		const created = await this.deps.createTask({
			projectId,
			title: title || slackTaskTitle(prompt || mention.text),
			prompt: prompt || mention.text,
			context: mention.thread.length ? slackThreadText(mention.thread) : null,
			start,
			thread: {
				channel: mention.channel,
				ts: mention.replyTs,
				permalink: await this.permalink(mention.channel, mention.replyTs),
			},
			alsoProjects,
			...(baseRef ? { baseRef } : {}),
		});
		// The task's later events (Needs you, Task done, CI) answer in this thread.
		this.deps.threadStarted(
			{ projectId: created.projectId, id: created.id },
			{ channel: mention.channel, ts: mention.replyTs }
		);
		const project = ids.map(name).join(' + ');
		await this.reply(
			mention,
			start
				? slackReply.taskCreated(project, created.title)
				: slackReply.taskWaiting(project, created.title)
		);
	}
	private async permalink(channel: string, ts: string) {
		try {
			const value = await this.deps.api('chat.getPermalink', { channel, message_ts: ts }, true);
			return typeof value.permalink === 'string' &&
				/^https:\/\/[^\s/]+\.slack\.com\//.test(value.permalink)
				? value.permalink
				: null;
		} catch {
			return null;
		}
	}
	/** «⏳ Asking the agent of …», then its answer with fenced code cut, or a short «did not answer». */
	private async askTaskAgent(mention: Mention, task: SlackTaskInfo) {
		const working = this.working(mention, mention.noStatus);
		if (!(await working.show(slackStatus.asking(task.title, mention.language))))
			await this.reply(mention, slackReply.askingAgent(task.title));
		const reply = await this.deps
			.askAgent(
				{ projectId: task.projectId, id: task.id },
				mention.text,
				mention.language,
				// Its own side session: the Slack agent's session of this thread stays.
				{ ...this.sideThread(mention), ts: `${mention.replyTs}/task` }
			)
			.catch(() => null)
			.finally(() => working.stop());
		await this.agentReply(mention, reply);
	}
	/** spec/notifications-slack-notes-and-schedules#slack-working: the line under this mention's thread. */
	private working(where: Pick<Mention, 'channel' | 'replyTs'>, refused = false) {
		return new Working(
			(status) =>
				this.deps.api('assistant.threads.setStatus', {
					channel_id: where.channel,
					thread_ts: where.replyTs,
					status,
				}),
			this.deps.workingEveryMs ?? workingEveryMs,
			refused
		);
	}
	/**
	 * spec/notifications-slack-notes-and-schedules#slack-agent: the bot only carries the message. The agent gets it with the thread, every
	 * project and Brigadir's tasks; its `ACK: …` line goes out at once, then its answer, then the actions it asked for.
	 */
	private async agent(mention: Mention) {
		if (!this.deps.askCode) {
			await this.reply(mention, slackReply.agentSilent);
			return;
		}
		const own = mention.inThread ? this.deps.taskOfThread(mention.channel, mention.replyTs) : null,
			side = mention.inThread
				? (this.deps.sideSession?.(mention.channel, mention.replyTs) ?? null)
				: null,
			projectId =
				mention.projectId ?? own?.projectId ?? (side?.mode === 'aboutCode' ? side.projectId : null),
			{ facts, tasks } = await this.facts(own),
			where = { channel: mention.channel, replyTs: mention.replyTs },
			working = this.working(where);
		let acked: Promise<unknown> = working.show(slackStatus.working(mention.language));
		const reply = await this.deps
			.askCode(
				projectId,
				mention.text || '(The message only mentions you: read the thread above it.)',
				mention.language,
				this.sideThread(mention),
				{
					facts,
					...(await this.memoryFor(mention)),
					ack: (text) => {
						const said = slackModelAnswer(text);
						if (said)
							acked = working
								.show(slackStatus.doing(said, mention.language))
								.then((shown) => (shown ? null : this.reply(where, `⏳ ${said}`)))
								.catch(() => {});
					},
				}
			)
			.catch(() => null)
			.finally(() => working.stop());
		await acked;
		if (!reply) {
			await this.reply(mention, slackReply.agentSilent);
			return;
		}
		const { text, actions } = slackAgentSteps(reply),
			said = text ? slackAgentAnswer(text) : null;
		// A message takes the line away; an answer that is only actions leaves none, so the line is cleared.
		if (said) await this.reply(where, said);
		else await working.clear();
		const acting = {
			...mention,
			log: [] as string[],
			noStatus: working.refused,
			remembered: [] as { id: string; text: string }[],
		};
		for (const action of actions) await this.step(acting, action, tasks);
		if (acting.remembered.length)
			await this.memoryNotice(acting, acting.remembered).catch(() => {});
		if (said) void this.memoryUsed(said);
		// The agent learns what its actions did: it never claims a task that was not made.
		if (actions.length)
			this.deps.actionResults?.(
				mention.channel,
				mention.replyTs,
				acting.log.length ? acting.log : ['(nothing was said)']
			);
	}
	/** Brigadir's tasks for the agent: the thread's task first, then the newest of every project (≤ 40, plan and CI for 15). */
	private async facts(own: TaskKey | null) {
		const projects = await this.deps.projects().catch(() => []),
			all: { task: SlackTaskInfo; project: string }[] = [];
		const mine = (task: SlackTaskInfo) =>
			own !== null && task.id === own.id && task.projectId === own.projectId;
		for (const project of projects)
			for (const task of await this.deps.tasks(project.id).catch(() => []))
				if (!task.archived || mine(task)) all.push({ task, project: project.name });
		all.sort(
			(a, b) =>
				Number(mine(b.task)) - Number(mine(a.task)) ||
				(b.task.updatedAt ?? '').localeCompare(a.task.updatedAt ?? '')
		);
		const facts: SlackTaskFacts[] = [];
		for (const [index, item] of all.slice(0, 40).entries())
			facts.push({
				...item,
				...(index < 15 && slackActive(item.task)
					? await this.deps.status(item.task).catch(() => ({ plan: null, ci: null }))
					: { plan: null, ci: null }),
			});
		return { facts: slackFactsText(facts, this.now()), tasks: all.map((item) => item.task) };
	}
	/** One action the agent asked for; Brigadir runs it and says so in the thread. */
	private async step(
		mention: Mention & { remembered?: { id: string; text: string }[] },
		action: SlackAgentStep,
		tasks: SlackTaskInfo[]
	) {
		const taskOf = (ref: string) =>
			tasks.find((task) => task.id === ref.trim()) ??
			tasks.find((task) => task.title.toLowerCase() === ref.trim().toLowerCase());
		try {
			if (action.kind === 'create_task') {
				const projects = await this.deps.projects().catch(() => []),
					find = (name: string) => slackProjectsNamed(name, projects)[0],
					unknown = action.projects.find((name) => !find(name)),
					ids = [...new Set(action.projects.map((name) => find(name)?.id ?? ''))];
				if (unknown !== undefined || !ids.length)
					await this.reply(
						mention,
						slackReply.unknownProject(
							unknown ?? '',
							projects.map((item) => item.name)
						)
					);
				else await this.create(mention, ids, action.title, action.prompt, action.base);
			} else if (action.kind === 'send_to_task' || action.kind === 'ask_task') {
				const task = taskOf(action.task);
				if (!task) await this.reply(mention, slackReply.noTask);
				else if (action.kind === 'ask_task')
					await this.askTaskAgent({ ...mention, text: action.question }, task);
				else {
					const result = await this.deps.sendToTask(
						{ projectId: task.projectId, id: task.id },
						slackAgentMessage(mention.user, action.text)
					);
					await this.reply(
						mention,
						result === 'sent' ? slackReply.handedTo(task.title) : slackAnswerReply[result]
					);
				}
			} else if (action.kind === 'note') await this.noteAsked(mention, action);
			else if (action.kind === 'watch' && this.deps.watch)
				await this.watch(mention, { kinds: action.kinds });
			else if (action.kind === 'unwatch' && this.deps.unwatch) await this.unwatch(mention);
			else if (action.kind === 'remember' || action.kind === 'forget')
				await this.memoryStep(mention, action);
		} catch (error) {
			await this.reply(mention, slackReply.failed(reason(error))).catch(() => {});
		}
	}
	// ---------- memory ----------
	/** The person: the Slack member ID in Settings ▸ Slack. Only their own messages write memory. */
	private owner(user: string) {
		const id = this.deps.settings().memberId;
		return !!id && id === user;
	}
	/** spec/settings-modules-and-onboarding#memory-recall: the `Memory` block of every project, and whether the message is the person's. */
	private async memoryFor(mention: Mention) {
		if (!this.deps.memory) return {};
		const doc = await this.deps.memory.read().catch(() => null);
		if (!doc) return {};
		const projects = await this.deps.projects().catch(() => []);
		return {
			memory: { block: memoryBlock(doc.entries, projects), owner: this.owner(mention.user) },
		};
	}
	/** The entries whose person the answer tagged were used. */
	private async memoryUsed(said: string) {
		const doc = await this.deps.memory?.read().catch(() => null);
		if (!doc) return;
		const ids = doc.entries
			.filter((entry) => entry.person?.slackId && said.includes(`<@${entry.person.slackId}>`))
			.map((entry) => entry.id);
		await this.deps.memory!.used(ids).catch(() => {});
	}
	/**
	 * spec/settings-modules-and-onboarding#memory-sources: `ACTION remember` and `ACTION forget` count only for the person's own message;
	 * what they did goes to the person's DM, never to the thread.
	 */
	private async memoryStep(
		mention: Mention & { remembered?: { id: string; text: string }[] },
		action: Extract<SlackAgentStep, { kind: 'remember' | 'forget' }>
	) {
		const memory = this.deps.memory;
		if (!memory || !this.owner(mention.user)) {
			mention.log?.push(
				'(memory is written only from the person’s own messages: nothing was kept)'
			);
			return;
		}
		if (action.kind === 'forget') {
			await memory.forget(action.id);
			mention.log?.push(`(forgot the fact ${action.id})`);
			return;
		}
		const projects = await this.deps.projects().catch(() => []),
			project = action.project
				? (slackProjectsNamed(action.project, projects)[0]?.id ?? null)
				: null;
		let person = action.person;
		if (person) {
			const known = person.slackId && (mention.raw ?? '').includes(`<@${person.slackId}`);
			const slackId = known ? person.slackId : await this.slackUserNamed(person.name);
			person = { name: person.name, ...(slackId ? { slackId } : {}) };
		}
		const channel = await this.deps.channelName(mention.channel).catch(() => null),
			permalink = await this.permalink(mention.channel, mention.ts);
		const saved = await memory.save(
			{ kind: action.fact, text: action.text, project, person },
			{
				kind: 'slack',
				...(permalink ? { permalink } : {}),
				...(channel ? { channel } : {}),
			}
		);
		mention.log?.push(
			`(remembered in Brigadir memory: ${saved.entry.text}; the person was told in their DM)`
		);
		if (saved.change !== 'same')
			mention.remembered?.push({ id: saved.entry.id, text: saved.entry.text });
	}
	/** A person's member ID by name (`users.list`, the bot's `users:read`); more than one match or none — none. */
	private async slackUserNamed(name: string): Promise<string | null> {
		const key = name.trim().toLowerCase();
		const value = await this.deps.api('users.list', { limit: 1000 }, true).catch(() => null);
		const members = value && Array.isArray(value.members) ? value.members : [];
		const found = members.filter((member) => {
			if (!isRecord(member) || member.deleted || member.is_bot) return false;
			const profile = isRecord(member.profile) ? member.profile : {};
			return [
				member.name,
				member.real_name,
				profile.display_name,
				profile.real_name,
				profile.first_name,
			]
				.filter((item): item is string => typeof item === 'string')
				.some((item) => item.trim().toLowerCase() === key);
		});
		return found.length === 1 && isRecord(found[0]) && typeof found[0].id === 'string'
			? found[0].id
			: null;
	}
	/** spec/settings-modules-and-onboarding#memory-notices: the bot's DM to the person — a line and an Undo per fact, a link to the message. */
	private async memoryNotice(mention: Mention, facts: { id: string; text: string }[]) {
		const member = this.deps.settings().memberId;
		if (!member) return;
		const channel = await this.deps.channelName(mention.channel).catch(() => null),
			permalink = await this.permalink(mention.channel, mention.ts);
		await this.deps.api('chat.postMessage', {
			channel: member,
			unfurl_links: false,
			unfurl_media: false,
			...memorySlackMessage(facts, { permalink, channel }, mention.language, slackActions.memory),
		});
	}
	/** Undo in the DM: the fact goes (or gets its old text back); the bot's message strikes it through. */
	private async memoryUndo(
		payload: Record<string, unknown>,
		action: Record<string, unknown>,
		user: string,
		channel: string
	) {
		const container = isRecord(payload.container) ? payload.container : {},
			ts = typeof container.message_ts === 'string' ? container.message_ts : null,
			message = isRecord(payload.message) ? payload.message : {},
			language = slackLanguage(typeof message.text === 'string' ? message.text : '');
		const where = { channel, user, replyTs: ts ?? '', language };
		if (!this.owner(user) || !this.deps.memory) {
			await this.ephemeral(where, slackReply.notAllowed);
			return;
		}
		let value: unknown = null;
		try {
			value = JSON.parse(typeof action.value === 'string' ? action.value : '');
		} catch {
			value = null;
		}
		if (!isRecord(value) || typeof value.id !== 'string' || typeof value.text !== 'string') return;
		try {
			await this.deps.memory.undo(value.id, value.text);
		} catch (error) {
			await this.ephemeral(where, reason(error));
			return;
		}
		if (ts && Array.isArray(message.blocks) && typeof action.block_id === 'string')
			await this.deps
				.api('chat.update', {
					channel,
					ts,
					text: typeof message.text === 'string' ? message.text : '',
					blocks: memorySlackUndone(message.blocks, action.block_id, language),
				})
				.catch(() => {});
	}
	/** spec/notifications-slack-notes-and-schedules#slack-agent: a plain reply in a thread whose agent session still waits goes to the agent. */
	listens(channel: string, threadTs: string): boolean {
		return this.deps.sideSession?.(channel, threadTs)?.mode === 'aboutCode';
	}
	private sideThread(mention: Mention): SlackSideThread {
		return {
			channel: mention.channel,
			ts: mention.replyTs,
			context: mention.thread.length ? slackThreadText(mention.thread) : null,
		};
	}
	/** The agent wrote it in the question's language: no fixed-phrase translation over it. */
	private async agentReply(mention: Mention, reply: string | null) {
		const said = reply ? slackAgentAnswer(reply) : null;
		if (said) await this.reply({ channel: mention.channel, replyTs: mention.replyTs }, said);
		else await this.reply(mention, slackReply.agentSilent);
	}
	/** spec/notifications-slack-notes-and-schedules#slack-note: the agent's `note` action; the person's own words are found in the message first. */
	private async noteAsked(mention: Mention, action: Extract<SlackAgentStep, { kind: 'note' }>) {
		if (!this.deps.notesOn()) {
			await this.ephemeral(mention, slackReply.notesOff);
			return;
		}
		let text: string | null = null;
		if (action.note === 'text') {
			text = slackVerbatim(action.text ?? '', [
				mention.words,
				...mention.thread.map((message) => slackPlain(message.text)),
			]);
			if (!text) {
				await this.reply(mention, slackReply.noteTextMissing);
				return;
			}
		}
		await this.note(mention, {
			kind: action.note,
			text,
			title: action.title,
			append: action.append,
			project: action.project ?? mention.prefixName,
		});
	}
	/**
	 * A note request: the project (named, else the mention's), then the note to add to (when `append`), then the save. What is
	 * unclear is asked with buttons that carry the request; nothing is guessed.
	 */
	private async note(mention: Mention, start: NoteDraft) {
		if (!this.deps.notesOn()) {
			await this.ephemeral(mention, slackReply.notesOff);
			return;
		}
		let draft = start;
		const projects = await this.deps.projects().catch(() => []),
			projectName = (id: string | null) =>
				id === null ? null : (projects.find((item) => item.id === id)?.name ?? id);
		if (draft.projectId === undefined) {
			if (draft.project) {
				const found = slackProjectsNamed(draft.project, projects);
				if (!found.length) {
					await this.reply(
						mention,
						slackReply.unknownProject(
							draft.project,
							projects.map((item) => item.name)
						)
					);
					return;
				}
				if (found.length > 1) {
					await this.chooseNote(
						mention,
						slackReply.severalProjects(
							draft.project,
							found.map((item) => (item.folder ? `${item.name} (${item.folder})` : item.name))
						),
						found.slice(0, 5).map((item) => ({
							label: slackLabelName(item.folder ? `${item.name} · ${item.folder}` : item.name),
							draft: { ...draft, projectId: item.id },
						}))
					);
					return;
				}
				draft = { ...draft, projectId: found[0]!.id };
			} else draft = { ...draft, projectId: mention.projectId };
		}
		let target: SlackNoteRef | null = null;
		if (draft.append && !draft.create) {
			const all = await this.deps.notes(),
				pool = draft.project ? all.filter((note) => note.project === draft.projectId) : all;
			const found = draft.noteId
				? pool.filter((note) => note.id === draft.noteId)
				: slackFindNotes(draft.append, pool);
			if (!found.length) {
				await this.chooseNote(mention, slackReply.noNote(draft.append), [
					{ label: slackReply.createNote, draft: { ...draft, create: true } },
				]);
				return;
			}
			if (found.length > 1) {
				await this.chooseNote(
					mention,
					slackReply.severalNotes(
						draft.append,
						found.map((note) => ({ title: note.title, project: projectName(note.project) }))
					),
					found.slice(0, 5).map((note) => ({
						label: slackReply.noteChoice(note.title, projectName(note.project)),
						draft: { ...draft, noteId: note.id },
					}))
				);
				return;
			}
			target = found[0]!;
		}
		const body = await this.noteBody(mention, draft);
		if (body === null) return;
		const channel =
				(await this.deps.channelName(mention.channel).catch(() => null)) ?? mention.channel,
			permalink = await this.permalink(mention.channel, mention.replyTs);
		if (target) {
			await this.deps.appendNote(target.id, slackNoteAddition({ channel, permalink, body }));
			await this.reply(mention, slackReply.noteAdded(projectName(target.project), target.title));
			return;
		}
		const projectId = draft.projectId ?? null,
			title =
				(draft.create ? draft.append : null) ??
				draft.title ??
				(draft.text !== null ? slackTaskTitle(draft.text) : null) ??
				slackNoteTitle(mention.text, mention.thread[0]?.text ?? null);
		await this.deps.createNote(projectId, slackNoteText({ title, channel, permalink, body }));
		await this.reply(mention, slackReply.noteSaved(projectName(projectId), title));
	}
	/** What the note holds: the person's words, the thread verbatim, or its summary by the helper agent; `null` — said why. */
	private async noteBody(mention: Mention, draft: NoteDraft): Promise<string | null> {
		if (draft.kind === 'text') return draft.text ?? '';
		const messages = mention.thread.length
				? mention.thread
				: [{ user: mention.user, ts: mention.ts, text: mention.text }],
			thread = slackThreadText(messages);
		if (draft.kind === 'thread') return thread;
		const summary = await this.deps.helper(slackSummaryPrompt(thread), 6000).catch(() => null);
		if (!summary?.trim()) {
			await this.reply(mention, slackReply.failed('the helper agent is off in Brigadir'));
			return null;
		}
		return summary;
	}
	private chooseNote(
		mention: Mention,
		text: string,
		options: { label: string; draft: NoteDraft }[]
	) {
		return this.buttons(
			mention,
			text,
			options.map((option, index) => ({
				action: slackActions.note,
				label: option.label,
				task: String(index),
			})),
			undefined,
			undefined,
			options.map((option) => option.draft)
		);
	}
	private async buttons(
		mention: Mention,
		text: string,
		buttons: { action: SlackButton['action']; label: string; task?: string }[],
		tasks?: TaskKey[],
		drafts?: WatchDraft[],
		notes?: NoteDraft[]
	): Promise<string> {
		this.prune();
		mention.log?.push(
			`${text} (asked them with buttons: ${buttons.map((item) => item.label).join(' · ')})`
		);
		const id = randomUUID().replace(/-/g, '').slice(0, 16);
		const pending: Pending = {
			mention,
			at: this.now(),
			...(tasks ? { tasks } : {}),
			...(drafts ? { drafts } : {}),
			...(notes ? { notes } : {}),
		};
		this.pending.set(id, pending);
		await this.deps.api('chat.postMessage', {
			channel: mention.channel,
			thread_ts: mention.replyTs,
			unfurl_links: false,
			unfurl_media: false,
			...slackButtons(
				slackLocalize(text, mention.language),
				buttons.map((button) => ({
					action: button.action,
					label: slackLocalize(button.label, mention.language),
					value: button.task ? `${id}:${button.task}` : id,
				}))
			),
		});
		return id;
	}
	private prune() {
		const now = this.now();
		for (const [id, pending] of this.pending)
			if (now - pending.at > pendingMs) this.pending.delete(id);
	}
	private reply(
		mention: Pick<Mention, 'channel' | 'replyTs' | 'log'> & { language?: SlackLanguage },
		text: string
	) {
		mention.log?.push(text);
		return this.deps.api('chat.postMessage', {
			channel: mention.channel,
			thread_ts: mention.replyTs,
			text: slackLocalize(text, mention.language ?? 'en'),
			unfurl_links: false,
			unfurl_media: false,
		});
	}
	private ephemeral(
		mention: Pick<Mention, 'channel' | 'replyTs' | 'user' | 'log'> & { language?: SlackLanguage },
		text: string
	) {
		mention.log?.push(text);
		return this.deps.api('chat.postEphemeral', {
			channel: mention.channel,
			user: mention.user,
			thread_ts: mention.replyTs,
			text: slackLocalize(text, mention.language ?? 'en'),
		});
	}
}
/** The PRs a watch can mean: the numbers named (any task's), else the open PRs of the thread's task or the named one. */
function watchPicks(
	pool: readonly SlackTaskInfo[],
	numbers: readonly number[],
	task: SlackTaskInfo | null,
	text: string
): WatchPick[] {
	const picksOf = (item: SlackTaskInfo): WatchPick[] =>
		item.prs.flatMap((pr) =>
			pr.scopeId
				? [{ task: item, scopeId: pr.scopeId, number: pr.number, url: pr.url, state: pr.state }]
				: []
		);
	const list = numbers.length
		? [...(task ? picksOf(task) : []), ...pool.flatMap(picksOf)].filter((pick) =>
				numbers.includes(pick.number)
			)
		: (task
				? [task]
				: slackFindTasks(
						text,
						pool.filter((item) => !item.archived)
					)
			)
				.flatMap(picksOf)
				.filter((pick) => pick.state === 'OPEN');
	// One PR may stand on several tasks: its address names it once.
	const seen = new Set<string>();
	return list.filter((pick) => {
		const key = pick.url || `${pick.task.projectId}/${pick.scopeId}#${pick.number}`;
		if (seen.has(key)) return false;
		seen.add(key);
		return true;
	});
}
function reason(error: unknown) {
	return error instanceof Error ? error.message : String(error);
}
