import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import {
	defaultSlackSettings,
	type SlackAnswer,
	type SlackNotice,
	type SlackSettings,
	type SlackTaskInfo,
} from '@brigadir/core';
import { Slack, type SlackDeps } from './slack';
import type { SlackAnswerResult, SlackSendResult } from './slack-answers';
import type { SlackTaskInput } from './slack-mentions';
import type { SocketLike } from './slack-socket';
import { SlackSessions } from './slack-sessions';
import { BrigadirMemory } from './brigadir-memory';

const botToken = 'xoxb-1234567890-abcdefghij',
	appToken = 'xapp-1-A0123-4567-abcdef';
const roots: string[] = [];
const slacks: Slack[] = [];
const sides: SlackSessions[] = [];
afterEach(async () => {
	memoryStore = null;
	for (const slack of slacks.splice(0)) slack.dispose();
	for (const side of sides.splice(0)) side.closeAll();
	await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

class FakeSocket implements SocketLike {
	readyState = 1;
	sent: unknown[] = [];
	closed = false;
	onopen: SocketLike['onopen'] = null;
	onmessage: SocketLike['onmessage'] = null;
	onclose: SocketLike['onclose'] = null;
	onerror: SocketLike['onerror'] = null;
	constructor(readonly url: string) {}
	send(data: string) {
		this.sent.push(JSON.parse(data));
	}
	close() {
		this.closed = true;
	}
	emit(value: unknown) {
		this.onmessage?.({ data: JSON.stringify(value) });
	}
}

const thread = '1793354520.000100',
	mentionTs = '1793354600.000200',
	permalink = 'https://acme.slack.com/archives/C0DEPLOY/p1793354520000100';
function mention(user: string, text: string, extra: Record<string, unknown> = {}) {
	return {
		envelope_id: `env-${Math.random()}`,
		type: 'events_api',
		payload: {
			event_id: `Ev${Math.random()}`,
			event: {
				type: 'app_mention',
				user,
				channel: 'C0DEPLOY',
				ts: mentionTs,
				thread_ts: thread,
				text: `<@UBOT> ${text}`,
				...extra,
			},
		},
	};
}

/** spec/settings-modules-and-onboarding#brigadir-memory: the memory the bot writes to, when a test gives one. */
let memoryStore: BrigadirMemory | null = null;
let agentReply: (task: { projectId: string; id: string }, question: string) => string | null = () =>
	null;
let helperReply: (prompt: string) => string | null = () => null;
let codeReply: (question: string) => string = () => '';
/** While set, the Slack agent is silent after its `ACK: …` line (or before any word) until the test lets it answer. */
let codeHold: Promise<void> | null = null;
function hold() {
	let release = () => {};
	codeHold = new Promise<void>((resolve) => (release = resolve));
	return () => {
		codeHold = null;
		release();
	};
}
async function setup(
	mentions: Partial<SlackSettings['mentions']> = {},
	extra: Partial<SlackDeps> = {}
) {
	const root = await mkdtemp(join(tmpdir(), 'brigadir-slack-mentions-'));
	roots.push(root);
	const calls: { method: string; body: Record<string, any>; auth: string }[] = [];
	const sockets: FakeSocket[] = [];
	const created: SlackTaskInput[] = [];
	const outcomes: string[][] = [];
	const notes: { project: string | null; text: string }[] = [];
	// spec/notifications-slack-notes-and-schedules#slack-note: the notes `append` can find, and what was added to them.
	const noteList: { id: string; title: string; project: string | null }[] = [];
	const appended: { id: string; addition: string }[] = [];
	const projectList = [{ id: 'p', name: 'business', path: root }];
	let notesOn = true;
	const tasks: SlackTaskInfo[] = [];
	const sent: { task: { projectId: string; id: string }; text: string }[] = [];
	const answers: SlackAnswer[] = [];
	/** What Slack answers to a method instead of the fake's own reply: a refusal a test sets. */
	const slackSays: Record<string, Record<string, unknown>> = {};
	// spec/notifications-slack-notes-and-schedules#slack: the side sessions over a fake QuickAsks — what opened, what followed up, what closed.
	const quick = {
		asks: [] as {
			key: { projectId: string; id: string };
			mode: string;
			question: string;
			id: string;
		}[],
		follows: [] as { id: string; question: string }[],
		/** What each new session got besides the question: Brigadir's tasks and the projects. */
		contexts: [] as {
			facts?: string;
			projects?: { name: string; path: string }[];
			memory?: { block: string; owner: boolean };
		}[],
		closed: [] as string[],
		trees: [] as string[],
		clock: 0,
	};
	const listeners = new Map<string, (event: any) => void>();
	const answer = (id: string, question: string) => {
		const text = codeReply(question),
			say = (part: string) => listeners.get(id)?.({ id, kind: 'text', text: part }),
			done = () => listeners.get(id)?.({ id, kind: 'done', milliseconds: 1, stopped: false });
		if (!codeHold) {
			say(text);
			done();
			return;
		}
		const cut = text.startsWith('ACK:') ? text.indexOf('\n') + 1 : 0;
		if (cut) say(text.slice(0, cut));
		void codeHold.then(() => {
			say(text.slice(cut));
			done();
		});
	};
	let sessionIds = 0;
	const side = new SlackSessions({
		ask: async (key, request, mode, _thread, context) => {
			quick.asks.push({ key, mode, question: request.question, id: request.id });
			quick.contexts.push(context ?? {});
			answer(request.id, request.question);
		},
		followUp: async (_key, id, question) => {
			if (quick.closed.includes(id)) throw new Error('This quick question is closed');
			quick.follows.push({ id, question });
			answer(id, question);
		},
		stop: async () => {},
		close: (id) => quick.closed.push(id),
		listen: (id, listener) => {
			if (listener) listeners.set(id, listener);
			else listeners.delete(id);
		},
		ensureMainTree: async (projectId) => {
			quick.trees.push(projectId);
		},
		newId: () => `s${++sessionIds}`,
		now: () => quick.clock,
	});
	sides.push(side);
	const results: { send: SlackSendResult; answer: SlackAnswerResult } = {
		send: 'sent',
		answer: 'answered',
	};
	const settings: SlackSettings = {
		...defaultSlackSettings,
		// «Task done» is off by default; these tests post it.
		events: { ...defaultSlackSettings.events, taskDone: true },
		memberId: 'U1AB',
		projects: { p: { channel: 'C0DEPLOY', mention: '' } },
		mentions: { ...defaultSlackSettings.mentions, on: true, people: ['U2CD'], ...mentions },
	};
	const slack = new Slack({
		dataRoot: async () => root,
		vault: () => ({ seal: (text) => Buffer.from(`v:${text}`), open: (b) => b.toString().slice(2) }),
		env: { SLACK_CI_BOT_TOKEN: botToken },
		projects: async () => projectList,
		settings: () => settings,
		enabled: () => true,
		changed: () => {},
		refused: () => {},
		retryMs: 60_000,
		backoff: () => 10,
		socket: (url) => {
			const socket = new FakeSocket(url);
			sockets.push(socket);
			return socket;
		},
		brigadir: {
			notesOn: () => notesOn,
			helper: async (prompt: string) => helperReply(prompt),
			askAgent: async (task, question) => agentReply(task, question),
			askCode: (projectId, question, language, thread, agent) =>
				side.askCode(projectId ?? 'p', {
					thread,
					question,
					language,
					choice: {},
					context: thread.context,
					...(agent?.facts ? { facts: agent.facts } : {}),
					...(agent?.ack ? { ack: agent.ack } : {}),
					...(agent?.memory ? { memory: agent.memory } : {}),
				}),
			sideSession: (channel, ts) => side.session(channel, ts),
			actionResults: (_channel, _ts, said) => void outcomes.push(said),
			createTask: async (input) => {
				created.push(input);
				return { projectId: input.projectId, id: 't9', title: input.title };
			},
			tasks: async () => tasks,
			status: async () => ({ plan: { done: 1, total: 3, current: 'Write tests' }, ci: null }),
			createNote: async (project, text) => {
				notes.push({ project, text });
			},
			notes: async () => noteList,
			appendNote: async (id, addition) => {
				appended.push({ id, addition });
			},
			sendToTask: async (task, text) => {
				sent.push({ task, text });
				return results.send;
			},
			answer: async (answer) => {
				answers.push(answer);
				return results.answer;
			},
			...(memoryStore ? { memory: memoryStore } : {}),
		},
		fetch: (async (url: string, init: RequestInit) => {
			const method = url.split('/').pop()!,
				type = (init.headers as Record<string, string>)['content-type'] ?? '';
			const body = type.startsWith('application/json')
				? JSON.parse(String(init.body))
				: Object.fromEntries(new URLSearchParams(String(init.body)));
			calls.push({
				method,
				body,
				auth: (init.headers as Record<string, string>).authorization ?? '',
			});
			const reply =
				slackSays[method] ??
				(method === 'auth.test'
					? { ok: true, user: 'dev_ci_bot', user_id: 'UBOT', team: 'acme-team' }
					: method === 'apps.connections.open'
						? { ok: true, url: `wss://wss.slack.test/link/?n=${calls.length}` }
						: method === 'conversations.replies'
							? {
									ok: true,
									messages: [
										{ user: 'U2CD', ts: thread, text: 'Phone field drops the plus' },
										{ user: 'U2CD', ts: mentionTs, text: 'the mention itself' },
									],
								}
							: method === 'chat.getPermalink'
								? { ok: true, permalink }
								: method === 'conversations.info'
									? { ok: false, error: 'missing_scope' }
									: { ok: true, channel: 'C0DEPLOY', ts: `${calls.length}.0` });
			return new Response(JSON.stringify(reply));
		}) as typeof fetch,
		...extra,
	});
	slacks.push(slack);
	const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
	return {
		root,
		slack,
		calls,
		sockets,
		created,
		outcomes,
		notes,
		noteList,
		appended,
		projectList,
		tasks,
		sent,
		answers,
		results,
		settings,
		settle,
		quick,
		notesOff: () => (notesOn = false),
		slackSays,
		posts: () => calls.filter((call) => call.method === 'chat.postMessage'),
		/** spec/notifications-slack-notes-and-schedules#slack-working: every working line the bot set, in order. */
		statuses: () =>
			calls
				.filter((call) => call.method === 'assistant.threads.setStatus')
				.map((call) => call.body),
	};
}
async function listening(extra: Partial<SlackDeps> = {}) {
	const test = await setup({}, extra);
	expect((await test.slack.refresh()).listen).toEqual({ state: 'no-token' });
	await test.slack.setAppToken(appToken);
	await test.settle();
	expect(test.sockets).toHaveLength(1);
	test.sockets[0]!.emit({ type: 'hello', num_connections: 1 });
	expect(test.slack.state().listen).toEqual({ state: 'on' });
	return test;
}

it('opens Socket Mode with the app token, sealed apart, and reconnects when Slack asks', async () => {
	const { slack, root, calls, sockets, settle, settings } = await listening();
	const opens = calls.filter((call) => call.method === 'apps.connections.open');
	expect(opens.map((call) => call.auth)).toEqual([`Bearer ${appToken}`, `Bearer ${appToken}`]);
	const sealed = JSON.parse(await readFile(join(root, 'slack', 'app-token.json'), 'utf8'));
	expect(Buffer.from(sealed.sealed, 'base64').toString()).toBe(`v:${appToken}`);
	expect(JSON.stringify(slack.state())).not.toContain('xapp-');
	sockets[0]!.emit({ type: 'disconnect', reason: 'refresh_requested' });
	await settle();
	expect(sockets[0]!.closed).toBe(true);
	expect(sockets).toHaveLength(2);
	// The switch off stops listening.
	settings.mentions = { ...settings.mentions, on: false };
	expect((await slack.listen()).listen).toEqual({ state: 'off' });
	expect(sockets[1]!.closed).toBe(true);
});

it('carries a mention to the agent and makes the task it asks for, with the thread as its context', async () => {
	const { sockets, created, outcomes, posts, settle, slack, quick } = await listening();
	codeReply = () =>
		'Ставлю задачу.\nACTION create_task {"project": "business", "title": "Fix phone validation", "prompt": "Fix the phone validation on signup"}';
	const envelope = mention('U2CD', 'fix the phone validation on signup');
	try {
		sockets[0]!.emit(envelope);
		expect(sockets[0]!.sent).toEqual([{ envelope_id: envelope.envelope_id }]);
		await settle();
		// The bot only carries: the message goes to the agent as is.
		expect(quick.asks.map((item) => [item.mode, item.question])).toEqual([
			['aboutCode', 'fix the phone validation on signup'],
		]);
		expect(created).toEqual([
			{
				projectId: 'p',
				title: 'Fix phone validation',
				prompt: 'Fix the phone validation on signup',
				context: 'U2CD · 2026-10-30 10:02 UTC\nPhone field drops the plus',
				start: true,
				thread: { channel: 'C0DEPLOY', ts: thread, permalink },
				alsoProjects: [],
			},
		]);
		expect(
			posts()
				.map((post) => post.body.text)
				.slice(-2)
		).toEqual(['Ставлю задачу.', '🆕 *Task created* — business\n📋 Task: Fix phone validation']);
		// The agent's next message learns what its action did.
		expect(outcomes).toEqual([['🆕 *Task created* — business\n📋 Task: Fix phone validation']]);
		// The same envelope again (a late ack) is not a second task.
		sockets[0]!.emit(envelope);
		await settle();
		expect(created).toHaveLength(1);
	} finally {
		codeReply = () => '';
	}
	// The task's own events answer in the thread it came from.
	slack.post(
		{
			kind: 'taskDone',
			repo: 'business',
			branch: 'b',
			task: { projectId: 'p', id: 't9', title: 'x' },
			summary: null,
		} as SlackNotice,
		'p'
	);
	await settle();
	expect(posts().at(-1)?.body).toMatchObject({ channel: 'C0DEPLOY', thread_ts: thread });
});

it('refuses someone not on the list with an ephemeral message', async () => {
	const { sockets, created, calls, settle } = await listening();
	sockets[0]!.emit(mention('U9ZZ', 'fix the phone validation'));
	await settle();
	expect(created).toEqual([]);
	expect(
		calls.filter((call) => call.method === 'chat.postEphemeral').map((call) => call.body)
	).toEqual([
		{
			channel: 'C0DEPLOY',
			user: 'U9ZZ',
			thread_ts: thread,
			text: 'Only the people in Brigadir’s Slack settings can create tasks.',
		},
	]);
});

it('gives the agent Brigadir’s tasks and saves a note when it asks, behind the Notes module', async () => {
	const { sockets, tasks, posts, calls, notes, notesOff, settle, quick } = await listening();
	tasks.push({
		projectId: 'p',
		id: 'a',
		title: 'Phone validation',
		status: 'working',
		branch: 'claude/phone',
		prs: [],
		updatedAt: null,
	});
	codeReply = (question) =>
		question.includes('запиши')
			? 'ACTION note {"kind": "thread"}'
			: '⚙️ Phone validation — в роботі';
	try {
		sockets[0]!.emit(mention('U1AB', 'what is the status of phone validation?'));
		await settle();
		expect(quick.contexts[0]!.facts).toContain(
			'- task a "Phone validation" (project business); state Working; board column In progress; branch claude/phone; plan 1 of 3'
		);
		expect(posts().at(-1)?.body.text).toBe('⚙️ Phone validation — в роботі');
		sockets[0]!.emit(mention('U1AB', 'запиши тред'));
		await settle();
		expect(notes).toHaveLength(1);
		expect(notes[0]!.project).toBe('p');
		expect(notes[0]!.text).toContain(`From Slack: [#C0DEPLOY thread](${permalink})`);
		expect(notes[0]!.text).toContain('Phone field drops the plus');
		expect(posts().at(-1)?.body.text).toBe(
			'📝 *Нотатку збережено* — business\n🗒️ Нотатка: Phone field drops the plus'
		);
		notesOff();
		sockets[0]!.emit(mention('U1AB', 'запиши тред'));
		await settle();
		expect(calls.filter((call) => call.method === 'chat.postEphemeral').at(-1)?.body.text).toBe(
			'Нотатки вимкнені в Бригадирі.'
		);
	} finally {
		codeReply = () => '';
	}
});

/** A task's thread, as a posted event starts it: the first event of the task is a message, its `ts` the thread. */
async function taskThread(test: Awaited<ReturnType<typeof listening>>, notice?: SlackNotice) {
	test.slack.post(
		notice ?? {
			kind: 'taskDone',
			repo: 'business',
			branch: 'b',
			task: { projectId: 'p', id: 't9', title: 'Phone validation' },
			summary: null,
		},
		'p'
	);
	await test.settle();
	const post = test.posts().at(-1)!;
	return { post, ts: `${test.calls.indexOf(post) + 1}.0` };
}
function threadReply(
	user: string,
	threadTs: string,
	text: string,
	extra: Record<string, unknown> = {}
) {
	return {
		envelope_id: `env-${Math.random()}`,
		type: 'events_api',
		payload: {
			event_id: `Ev${Math.random()}`,
			event: {
				type: 'message',
				user,
				channel: 'C0DEPLOY',
				ts: `${threadTs}9`,
				thread_ts: threadTs,
				text,
				...extra,
			},
		},
	};
}
function click(
	user: string,
	message: { ts: string; text: string },
	button: any,
	threadTs?: string
) {
	return {
		envelope_id: `env-${Math.random()}`,
		type: 'interactive',
		payload: {
			type: 'block_actions',
			user: { id: user },
			channel: { id: 'C0DEPLOY' },
			container: {
				channel_id: 'C0DEPLOY',
				message_ts: message.ts,
				...(threadTs ? { thread_ts: threadTs } : {}),
			},
			message: { text: message.text },
			actions: [{ action_id: button.action_id, value: button.value }],
		},
	};
}
const ephemerals = (test: Awaited<ReturnType<typeof listening>>) =>
	test.calls.filter((call) => call.method === 'chat.postEphemeral').map((call) => call.body);

it('sends a listed person’s reply in a task’s thread to its agent and says nothing in Slack', async () => {
	const test = await listening();
	const { ts } = await taskThread(test);
	const before = test.calls.length;
	test.sockets[0]!.emit(threadReply('U2CD', ts, 'use <https://e164.test|E.164> please'));
	await test.settle();
	expect(test.sent).toEqual([
		{
			task: { projectId: 'p', id: 't9' },
			text: "A reply from @U2CD in this task's Slack thread:\n\nuse E.164 (https://e164.test) please",
		},
	]);
	// spec/notifications-slack-notes-and-schedules#slack-replies: a reply passed on gets no reaction and no message.
	expect(
		test.calls
			.slice(before)
			.map((call) => call.method)
			.filter((method) =>
				['reactions.add', 'chat.postMessage', 'chat.postEphemeral'].includes(method)
			)
	).toEqual([]);
	// The bot's own, an edit, a mention of the bot (the mentions answer it) and a thread that is no task's are not sent.
	for (const envelope of [
		threadReply('U2CD', ts, 'bot says', { bot_id: 'B1' }),
		threadReply('U2CD', ts, 'edited', { subtype: 'message_changed' }),
		threadReply('U2CD', ts, '<@UBOT> what state?'),
		threadReply('U2CD', '1700000000.000001', 'elsewhere'),
	])
		test.sockets[0]!.emit(envelope);
	await test.settle();
	expect(test.sent).toHaveLength(1);
});

it('refuses a reply from someone not on the list and says when the task is gone', async () => {
	const test = await listening();
	const { ts } = await taskThread(test);
	test.sockets[0]!.emit(threadReply('U9ZZ', ts, 'do it differently'));
	await test.settle();
	expect(test.sent).toEqual([]);
	expect(ephemerals(test).at(-1)).toMatchObject({
		user: 'U9ZZ',
		thread_ts: ts,
		text: 'Only the people in Brigadir’s Slack settings can talk to the agent here.',
	});
	test.results.send = 'gone';
	test.sockets[0]!.emit(threadReply('U1AB', ts, 'still there?'));
	await test.settle();
	expect(ephemerals(test).at(-1)).toMatchObject({ user: 'U1AB', text: 'The task is gone.' });
});

it('answers a permission from its button once, then says it was answered in Brigadir', async () => {
	const test = await listening();
	const { post, ts } = await taskThread(test, {
		kind: 'needsYou',
		repo: 'business',
		branch: 'b',
		task: { projectId: 'p', id: 't9', title: 'Phone validation' },
		reason: 'A permission to answer',
		ask: {
			kind: 'permission',
			request: 'perm-1',
			tool: 'Run pnpm test',
			options: ['allow', 'deny'],
		},
	});
	const [allow] = post.body.blocks[1].elements;
	expect(post.body.blocks[1].elements.map((item: any) => item.text.text)).toEqual([
		'Allow',
		'Deny',
	]);
	const message = { ts, text: post.body.text };
	// Someone not on the list cannot answer.
	test.sockets[0]!.emit(click('U9ZZ', message, allow));
	await test.settle();
	expect(test.answers).toEqual([]);
	expect(ephemerals(test).at(-1)?.user).toBe('U9ZZ');
	test.sockets[0]!.emit(click('U2CD', message, allow));
	await test.settle();
	expect(test.answers).toEqual([
		{ kind: 'permission', task: { projectId: 'p', id: 't9' }, request: 'perm-1', option: 'allow' },
	]);
	const update = test.calls.filter((call) => call.method === 'chat.update').at(-1)!.body;
	expect(update).toMatchObject({ channel: 'C0DEPLOY', ts, text: post.body.text });
	expect(update.blocks.at(-1)).toEqual({
		type: 'context',
		elements: [{ type: 'mrkdwn', text: '✅ Allowed by <@U2CD>' }],
	});
	// The same request answered in Brigadir first: the buttons go and the thread hears why.
	test.results.answer = 'already';
	test.sockets[0]!.emit(click('U1AB', message, allow));
	await test.settle();
	expect(test.answers).toHaveLength(2);
	expect(test.posts().at(-1)?.body).toMatchObject({
		thread_ts: ts,
		text: '🙅 *Answered in Brigadir already*',
	});
});

it('posts a schedule’s «Ask» with Run now · Skip and answers the click', async () => {
	const test = await listening();
	const { post, ts } = await taskThread(test, {
		kind: 'scheduleAsk',
		projectId: 'p',
		scheduleId: 's_1',
		schedule: 'Nightly deps',
		project: 'business',
		count: 2,
	});
	expect(post.body.thread_ts).toBeUndefined();
	const [run] = post.body.blocks[1].elements;
	expect(post.body.blocks[1].elements.map((item: any) => item.text.text)).toEqual([
		'Run now',
		'Skip',
	]);
	test.sockets[0]!.emit(click('U1AB', { ts, text: post.body.text }, run));
	await test.settle();
	expect(test.answers).toEqual([
		{ kind: 'schedule', projectId: 'p', schedule: 's_1', option: 'run' },
	]);
	expect(
		test.calls
			.filter((call) => call.method === 'chat.update')
			.at(-1)!
			.body.blocks.at(-1).elements[0].text
	).toBe('▶️ Run now by <@U1AB>');
});

it('takes a message in the bot’s DM as a mention — Slack sends no app_mention there — and starts in the project it names', async () => {
	const { sockets, posts, settle, quick } = await listening();
	codeReply = () => 'У business зараз у роботі Phone validation.';
	try {
		sockets[0]!.emit({
			envelope_id: 'env-dm',
			type: 'events_api',
			payload: {
				event_id: 'EvDM',
				event: {
					type: 'message',
					channel_type: 'im',
					user: 'U1AB',
					channel: 'D0DEV',
					ts: mentionTs,
					text: 'що зараз у роботі в business?',
				},
			},
		});
		await settle();
	} finally {
		codeReply = () => '';
	}
	expect(quick.asks[0]!.key).toEqual({ projectId: 'p', id: 'main-tree' });
	expect(posts().at(-1)?.body).toMatchObject({
		channel: 'D0DEV',
		text: 'У business зараз у роботі Phone validation.',
	});
});

it('asks a task’s agent when the Slack agent says so, and cuts the code out of its answer', async () => {
	const { sockets, tasks, posts, statuses, settle } = await listening();
	tasks.push({
		projectId: 'p',
		id: 'a',
		title: 'Phone validation',
		status: 'working',
		branch: 'claude/phone',
		prs: [],
		updatedAt: null,
	});
	const asked: string[] = [];
	let shown: unknown[] = [];
	codeReply = () => 'ACTION ask_task {"task": "a", "question": "чому так довго?"}';
	agentReply = (task, question) => {
		asked.push(`${task.id}: ${question}`);
		shown = statuses().map((status) => status.status);
		return 'Чекаємо на E.164.\n```ts\nconst secret = 1;\n```';
	};
	try {
		sockets[0]!.emit(mention('U1AB', 'чому phone validation так довго?'));
		await settle();
	} finally {
		codeReply = () => '';
		agentReply = () => null;
	}
	expect(asked).toEqual(['a: чому так довго?']);
	// spec/notifications-slack-notes-and-schedules#slack-working: the wait is the working line under the thread, set before the task's
	// agent is asked — after the Slack agent's own line, cleared because it said nothing itself.
	expect(shown).toEqual(['працює…', '', 'питає агента задачі «Phone validation»…']);
	expect(statuses().map((status) => [status.channel_id, status.thread_ts])).toEqual(
		shown.map(() => ['C0DEPLOY', thread])
	);
	// No «⏳ Asking…» message: the answer is the only one.
	expect(posts().map((post) => post.body.text)).toEqual(['Чекаємо на E.164.\n_(code omitted)_']);
});

it('posts «⏳ Asking the agent…» as a message when Slack refuses the working line', async () => {
	const { sockets, tasks, posts, slackSays, settle } = await listening();
	slackSays['assistant.threads.setStatus'] = {
		ok: false,
		error: 'method_not_supported_for_channel_type',
	};
	tasks.push({
		projectId: 'p',
		id: 'a',
		title: 'Phone validation',
		status: 'working',
		branch: 'claude/phone',
		prs: [],
		updatedAt: null,
	});
	let before: unknown[] = [];
	codeReply = () => 'ACTION ask_task {"task": "a", "question": "чому так довго?"}';
	agentReply = () => {
		before = posts().map((post) => post.body.text);
		return 'Чекаємо на E.164.';
	};
	try {
		sockets[0]!.emit(mention('U1AB', 'чому phone validation так довго?'));
		await settle();
	} finally {
		codeReply = () => '';
		agentReply = () => null;
	}
	// The wait is said before the task's agent is asked, then its answer.
	expect(before).toEqual(['⏳ Питаю агента задачі «Phone validation»…']);
	expect(posts().map((post) => post.body.text)).toEqual([
		'⏳ Питаю агента задачі «Phone validation»…',
		'Чекаємо на E.164.',
	]);
});

it('watches a PR’s CI and merge from the task’s thread, asks what to watch when unclear, and stops — each as the agent asks', async () => {
	const read: string[] = [];
	const test = await listening({
		watching: {
			pr: async (pr) => {
				read.push(`${pr.taskId}/${pr.scopeId}#${pr.number}`);
				return {
					state: 'OPEN',
					repo: 'business',
					head: 'claude/phone',
					base: 'main',
					url: 'https://github.com/acme/business/pull/12',
					headSha: 'abc1234',
					mergeSha: null,
				};
			},
			runs: async () => [],
			run: async () => {
				throw new Error('no run');
			},
			bells: async () => [],
			bell: async () => {},
			task: async () => ({ status: 'working', repo: 'business', branch: 'claude/phone' }),
		},
	});
	const { sockets, tasks, posts, settle, root } = test;
	codeReply = (question) =>
		question === 'fix the phone field'
			? 'ACTION create_task {"project": "business", "title": "fix the phone field"}'
			: question.startsWith('Напиши')
				? 'ACTION watch {"kinds": ["ci", "merged"]}'
				: question === 'let me know when it happens'
					? 'ACTION watch {"kinds": []}'
					: question.includes('#77')
						? 'ACTION watch {"kinds": ["merged"]}'
						: 'ACTION unwatch {}';
	sockets[0]!.emit(mention('U1AB', 'fix the phone field'));
	await settle();
	tasks.push({
		projectId: 'p',
		id: 't9',
		title: 'fix the phone field',
		status: 'working',
		branch: 'claude/phone',
		prs: [
			{
				number: 11,
				url: 'https://github.com/acme/business/pull/11',
				state: 'MERGED',
				scopeId: 's',
			},
			{
				number: 12,
				url: 'https://github.com/acme/business/pull/12',
				state: 'OPEN',
				scopeId: 's',
			},
		],
		updatedAt: null,
	});
	sockets[0]!.emit(
		mention('U2CD', 'Напиши мені тут, коли CI цієї піарки пройде або коли піарка буде змержена')
	);
	await settle();
	expect(posts().at(-1)!.body).toMatchObject({ channel: 'C0DEPLOY', thread_ts: thread });
	expect(posts().at(-1)!.body.text).toBe(
		[
			'👀 *Стежу* — напишу тут, коли:',
			'• 🧪 CI завершиться — <https://github.com/acme/business/pull/12|#12>',
			'• 🔀 PR змержать — <https://github.com/acme/business/pull/12|#12>',
		].join('\n')
	);
	const file = JSON.parse(await readFile(join(root, 'slack', 'watches.json'), 'utf8'));
	expect(
		file.watches.map((watch: any) => [watch.kind, watch.by, watch.ts, watch.pr.number])
	).toEqual([
		['ci', 'U2CD', thread, 12],
		['pr-merged', 'U2CD', thread, 12],
	]);
	// The new watches look at once: the PR is read once for both.
	expect(read).toEqual(['t9/s#12']);

	sockets[0]!.emit(mention('U1AB', 'let me know when it happens'));
	await settle();
	const ask = posts().at(-1)!.body;
	expect(ask.blocks[1].elements.map((item: any) => item.text.text)).toEqual([
		'CI finishes',
		'PR is merged',
		'Task is done',
	]);
	const click = ask.blocks[1].elements[2];
	sockets[0]!.emit({
		envelope_id: 'env-watch',
		type: 'interactive',
		payload: {
			type: 'block_actions',
			user: { id: 'U1AB' },
			channel: { id: 'C0DEPLOY' },
			container: { channel_id: 'C0DEPLOY', message_ts: '9.0', thread_ts: thread },
			message: { text: ask.text },
			actions: [{ action_id: click.action_id, value: click.value }],
		},
	});
	await settle();
	expect(posts().at(-1)!.body.text).toBe(
		'👀 *Watching* — I’ll write here when:\n• 🏁 Task is done — fix the phone field'
	);

	sockets[0]!.emit(mention('U1AB', 'let me know when #77 is merged', { thread_ts: undefined }));
	await settle();
	expect(posts().at(-1)!.body.text).toBe('🔎 *No PR #77 on Brigadir’s tasks*');

	sockets[0]!.emit(mention('U2CD', 'не стеж більше'));
	await settle();
	expect(posts().at(-1)!.body.text).toBe('🛑 *Більше не стежу* · 3');
	expect(JSON.parse(await readFile(join(root, 'slack', 'watches.json'), 'utf8')).watches).toEqual(
		[]
	);
	codeReply = () => '';
});

it('keeps one agent session per thread for ten minutes: a mention or a plain reply continues it', async () => {
	const { sockets, posts, settle, quick } = await listening();
	codeReply = (question) =>
		question.includes('авторизація')
			? 'Сесію перевіряє `verifyToken` у src/auth/session.ts.\n```ts\nconst key = 1;\n```'
			: `answer: ${question}`;
	try {
		sockets[0]!.emit(mention('U1AB', 'як у business працює авторизація?'));
		await settle();
		expect(quick.trees).toEqual(['p']);
		expect(quick.asks).toEqual([
			{
				key: { projectId: 'p', id: 'main-tree' },
				mode: 'aboutCode',
				question: 'як у business працює авторизація?',
				id: 's1',
			},
		]);
		let texts = posts().map((post) => post.body.text);
		expect(texts.at(-1)).toBe(
			'Сесію перевіряє `verifyToken` у src/auth/session.ts.\n_(code omitted)_'
		);
		// A mention in the same thread within ten minutes goes to the same session.
		quick.clock += 9 * 60_000;
		sockets[0]!.emit(mention('U1AB', 'а де перевіряється токен?'));
		await settle();
		// So does a plain reply, without the mention: «перевір».
		sockets[0]!.emit(threadReply('U1AB', thread, 'перевір'));
		await settle();
		expect(quick.follows).toEqual([
			{ id: 's1', question: 'а де перевіряється токен?' },
			{ id: 's1', question: 'перевір' },
		]);
		expect(quick.asks).toHaveLength(1);
		texts = posts().map((post) => post.body.text);
		expect(texts.at(-1)).toBe('answer: перевір');
		// Ten idle minutes later the thread’s session is closed: the next message opens a new one.
		quick.clock += 11 * 60_000;
		sockets[0]!.emit(mention('U1AB', 'where is the Stripe webhook handled?'));
		await settle();
		expect(quick.closed).toContain('s1');
		expect(quick.asks.map((item) => item.id)).toEqual(['s1', 's2']);
	} finally {
		codeReply = () => '';
	}
});

it('shows the agent’s «going to look» in the working line, then posts its answer (spec/notifications-slack-notes-and-schedules#slack-agent)', async () => {
	const { sockets, posts, statuses, settle, quick, settings } = await listening();
	// No channel project: the agent starts in the first project and works it out.
	settings.projects = {};
	codeReply = () =>
		'ACK: Пішов дивитись, що зарелізили сьогодні\nСьогодні в production пішли #1171 і #1216 (деплой о 14:02).';
	try {
		sockets[0]!.emit(
			mention('U1AB', 'что по админке залили сегодня в прод?', { channel: 'C0OTHER' })
		);
		await settle();
	} finally {
		codeReply = () => '';
	}
	expect(quick.asks[0]!.key).toEqual({ projectId: 'p', id: 'main-tree' });
	// The mention is a reply in a thread: the line stands under the thread's root, in the request's language.
	expect(statuses()).toEqual([
		{ channel_id: 'C0OTHER', thread_ts: thread, status: 'працює…' },
		{
			channel_id: 'C0OTHER',
			thread_ts: thread,
			status: 'працює: пішов дивитись, що зарелізили сьогодні',
		},
	]);
	// The ACK is no message of its own: only the answer is posted.
	const texts = posts().map((post) => post.body.text);
	expect(texts).toEqual(['Сьогодні в production пішли #1171 і #1216 (деплой о 14:02).']);
	expect(texts.join('\n')).not.toContain('Який проєкт');
});

it('sets «is working…» under a top-level mention as soon as it reaches the agent (spec/notifications-slack-notes-and-schedules#slack-working)', async () => {
	const { sockets, posts, statuses, settle, quick } = await listening();
	codeReply = () => 'Phone validation is in progress.';
	const answerNow = hold();
	try {
		sockets[0]!.emit(mention('U1AB', 'what is in progress in business?', { thread_ts: undefined }));
		await settle();
		// The agent has the message and has said nothing yet: the line is already there, under the mention itself.
		expect(quick.asks).toHaveLength(1);
		expect(statuses()).toEqual([
			{ channel_id: 'C0DEPLOY', thread_ts: mentionTs, status: 'is working…' },
		]);
		expect(posts()).toEqual([]);
		answerNow();
		await settle();
	} finally {
		answerNow();
		codeReply = () => '';
	}
	// The answer is a message (it takes the line away): no empty status after it.
	expect(posts().map((post) => post.body)).toMatchObject([
		{ channel: 'C0DEPLOY', thread_ts: mentionTs, text: 'Phone validation is in progress.' },
	]);
	expect(statuses()).toHaveLength(1);
});

it('sets the working line again while the agent is silent, and no more after the answer', async () => {
	const { sockets, posts, statuses, settle } = await listening({ workingEveryMs: 20 });
	codeReply = () => 'ACK: Looking at today’s deploys\nTwo deploys went out today.';
	const answerNow = hold();
	try {
		sockets[0]!.emit(mention('U1AB', 'what went to production today?'));
		await settle();
		await settle();
		const silent = statuses().map((status) => status.status);
		expect(silent.slice(0, 2)).toEqual(['is working…', 'is working: looking at today’s deploys']);
		// Slack drops a line after two minutes of silence: the one that stands is sent again and again.
		expect(silent.length).toBeGreaterThanOrEqual(4);
		expect([...new Set(silent.slice(2))]).toEqual(['is working: looking at today’s deploys']);
		expect(posts()).toEqual([]);
		answerNow();
		await settle();
	} finally {
		answerNow();
		codeReply = () => '';
	}
	expect(posts().map((post) => post.body.text)).toEqual(['Two deploys went out today.']);
	const answered = statuses().length;
	await settle();
	expect(statuses()).toHaveLength(answered);
});

it.each(['method_not_supported_for_channel_type', 'missing_scope'])(
	'posts the «going to look» as a message when Slack refuses the working line (%s), and does not ask again for that request',
	async (error) => {
		const { sockets, slack, slackSays, posts, statuses, settle } = await listening({
			workingEveryMs: 20,
		});
		const state = slack.state().state;
		slackSays['assistant.threads.setStatus'] = { ok: false, error };
		codeReply = () =>
			'ACK: Пішов дивитись, що зарелізили сьогодні\nСьогодні в production пішли #1171 і #1216.';
		const answerNow = hold();
		try {
			sockets[0]!.emit(mention('U1AB', 'що залили сьогодні в прод?'));
			await settle();
			// Nothing is said before the ACK; the ACK is a message, as it was without the line.
			expect(posts().map((post) => post.body.text)).toEqual([
				'⏳ Пішов дивитись, що зарелізили сьогодні',
			]);
			answerNow();
			await settle();
			expect(posts().map((post) => post.body.text)).toEqual([
				'⏳ Пішов дивитись, що зарелізили сьогодні',
				'Сьогодні в production пішли #1171 і #1216.',
			]);
			// One refusal is enough: neither the ACK nor the timer of the silent agent tried the line again.
			expect(statuses()).toHaveLength(1);
			// A refused line is not a dead token: the bot stays as it was and keeps listening.
			expect(slack.state().state).toBe(state);
			expect(slack.state().state).not.toBe('token');
			expect(slack.state().listen).toEqual({ state: 'on' });
			// The refusal holds for that request only: the next one asks Slack again.
			delete slackSays['assistant.threads.setStatus'];
			codeReply = () => 'Більше нічого.';
			sockets[0]!.emit(mention('U1AB', 'а ще щось?'));
			await settle();
			expect(statuses().length).toBeGreaterThan(1);
			expect(statuses().at(-1)?.status).toBe('працює…');
		} finally {
			answerNow();
			codeReply = () => '';
		}
	}
);

it('clears the working line when the agent answers with actions only (spec/notifications-slack-notes-and-schedules#slack-working)', async () => {
	const { sockets, tasks, calls, sent, settle } = await listening();
	tasks.push({
		projectId: 'p',
		id: 'b',
		title: 'Signup button',
		status: 'done',
		branch: 'claude/button',
		prs: [],
		updatedAt: null,
	});
	codeReply = () =>
		'ACTION send_to_task {"task": "b", "text": "Make the signup button blue, as asked in Slack."}';
	try {
		sockets[0]!.emit(mention('U1AB', 'зроби кнопку реєстрації синьою'));
		await settle();
	} finally {
		codeReply = () => '';
	}
	expect(sent).toHaveLength(1);
	// No answer of the agent's own takes the line away: an empty status does, before the action says what it did.
	const said = calls.flatMap((call) =>
		call.method === 'assistant.threads.setStatus'
			? [{ status: call.body.status }]
			: call.method === 'chat.postMessage'
				? [call.body.text]
				: []
	);
	expect(said).toEqual([
		{ status: 'працює…' },
		{ status: '' },
		'📨 *Передав агенту задачі* «Signup button»',
	]);
});

it('hands a change to the agent of the task that covers it', async () => {
	const { sockets, tasks, posts, sent, settle } = await listening();
	tasks.push({
		projectId: 'p',
		id: 'b',
		title: 'Signup button',
		status: 'done',
		branch: 'claude/button',
		prs: [],
		updatedAt: null,
	});
	codeReply = () =>
		'ACTION send_to_task {"task": "b", "text": "Make the signup button blue, as asked in Slack."}';
	try {
		sockets[0]!.emit(mention('U1AB', 'зроби кнопку реєстрації синьою'));
		await settle();
	} finally {
		codeReply = () => '';
	}
	expect(sent).toEqual([
		{
			task: { projectId: 'p', id: 'b' },
			text: "A reply from @U1AB in this task's Slack thread:\n\nMake the signup button blue, as asked in Slack.",
		},
	]);
	expect(posts().at(-1)?.body.text).toBe('📨 *Передав агенту задачі* «Signup button»');
});

// spec/notifications-slack-notes-and-schedules#slack-agent-post.
function agentFetch(
	calls: { method: string; body: Record<string, any> }[],
	post: (body: Record<string, any>) => Record<string, unknown>
) {
	return (async (url: string, init: RequestInit) => {
		const method = url.split('/').pop()!,
			type = (init.headers as Record<string, string>)['content-type'] ?? '';
		const body = type.startsWith('application/json')
			? JSON.parse(String(init.body))
			: Object.fromEntries(new URLSearchParams(String(init.body)));
		calls.push({ method, body });
		const reply =
			method === 'auth.test'
				? { ok: true, user: 'brigadir_bot', user_id: 'UBOT', team: 'acme-team' }
				: method === 'users.info'
					? { ok: true, user: { real_name: 'Brigadir', profile: { display_name: '' } } }
					: method === 'conversations.list'
						? { ok: true, channels: [{ id: 'G0AIDEV', name: 'ai-dev' }] }
						: method === 'conversations.info'
							? { ok: true, channel: { name: 'ai-dev' } }
							: method === 'chat.getPermalink'
								? { ok: true, permalink: 'https://acme.slack.com/archives/G0AIDEV/p1' }
								: method === 'chat.postMessage'
									? post(body)
									: { ok: true };
		return new Response(JSON.stringify(reply));
	}) as typeof fetch;
}

it('posts an agent’s message as the bot to a channel by name, and says how to invite the bot when it is not there', async () => {
	const calls: { method: string; body: Record<string, any> }[] = [];
	let inChannel = false;
	const { slack } = await setup(
		{},
		{
			fetch: agentFetch(calls, (body) =>
				inChannel
					? { ok: true, channel: body.channel, ts: '1793884455.669649' }
					: { ok: false, error: 'channel_not_found' }
			),
		}
	);
	await slack.refresh();
	const task = { projectId: 'p', id: 't1' };
	expect(await slack.agentTarget(task, { channel: '#ai-dev' })).toEqual({
		bot: 'Brigadir',
		label: '#ai-dev',
		channel: 'G0AIDEV',
		threadTs: null,
	});
	expect(await slack.agentPost(task, { channel: '#ai-dev', text: 'на stage' })).toEqual({
		posted: false,
		reason:
			'The bot @Brigadir is not in #ai-dev. Ask the person to run /invite @Brigadir in that channel, then call slack_post again.',
	});
	inChannel = true;
	expect(await slack.agentPost(task, { channel: '#ai-dev', text: 'на stage' })).toEqual({
		posted: true,
		channel: 'G0AIDEV',
		ts: '1793884455.669649',
		permalink: 'https://acme.slack.com/archives/G0AIDEV/p1',
	});
	expect(calls.filter((call) => call.method === 'chat.postMessage').at(-1)!.body).toMatchObject({
		channel: 'G0AIDEV',
		text: 'на stage',
	});
	// A reply under a message by its link; a task without a Slack thread needs a channel.
	await slack.agentPost(task, {
		thread: 'https://acme.slack.com/archives/G0AIDEV/p1793884455669649',
		text: 'ще',
	});
	expect(calls.filter((call) => call.method === 'chat.postMessage').at(-1)!.body).toMatchObject({
		channel: 'G0AIDEV',
		thread_ts: '1793884455.669649',
	});
	await expect(slack.agentPost(task, { text: 'x' })).rejects.toThrow(
		'This task has no Slack thread: name a channel.'
	);
});

it('makes one task across the projects the agent names; their folders join it', async () => {
	const test = await listening({
		projects: async () => [
			{ id: 'p', name: 'business', path: '/w/business' },
			{ id: 'adm', name: 'admin', path: '/w/admin' },
			{ id: 'cho', name: 'choice', path: '/w/chooice.app' },
		],
	});
	codeReply = () =>
		'ACTION create_task {"projects": ["admin", "chooice.app"], "title": "Сховати треди", "prompt": "Hide chat threads"}';
	try {
		test.sockets[0]!.emit(mention('U1AB', 'зробіть задачу'));
		await test.settle();
	} finally {
		codeReply = () => '';
	}
	expect(test.created).toHaveLength(1);
	expect(test.created[0]).toMatchObject({
		projectId: 'adm',
		alsoProjects: ['cho'],
		title: 'Сховати треди',
		prompt: 'Hide chat threads',
	});
	expect(test.posts().at(-1)?.body.text).toBe(
		'🆕 *Задачу створено* — admin + choice\n📋 Задача: Сховати треди'
	);
});

/** Presses the button with this label in the bot's last message with buttons. */
function press(test: Awaited<ReturnType<typeof listening>>, label: string, user = 'U1AB') {
	const ask = test
		.posts()
		.filter((post) => post.body.blocks?.length)
		.at(-1)!.body;
	const button = ask.blocks[1].elements.find((item: any) => item.text.text === label);
	expect(button, label).toBeTruthy();
	test.sockets[0]!.emit(click(user, { ts: '9.0', text: ask.text }, button, thread));
	return test.settle();
}
const buttonLabels = (test: Awaited<ReturnType<typeof listening>>) =>
	test
		.posts()
		.at(-1)!
		.body.blocks[1].elements.map((item: any) => item.text.text);

it('saves the person’s own words as a note, titled as asked, in the channel’s project or a named one', async () => {
	const test = await listening();
	const { sockets, notes, posts, settle, projectList } = test;
	projectList.push({ id: 'p2', name: 'admin', path: test.root });
	codeReply = (question) =>
		question.includes('Olha')
			? 'Зберігаю.\nACTION note {"kind": "text", "text": "deploy after 6 pm, ask olha first", "title": "Deploy window"}'
			: question.includes('admin')
				? 'ACTION note {"kind": "text", "text": "Кнопка «Далі» сіра", "project": "Admin"}'
				: question.includes('shop')
					? 'ACTION note {"kind": "text", "text": "x", "project": "shop"}'
					: 'ACTION note {"kind": "text", "text": "Buy milk tomorrow", "title": "Milk"}';
	try {
		sockets[0]!.emit(mention('U1AB', 'save a note: Deploy after 6 pm,\nask Olha first'));
		await settle();
		expect(notes).toEqual([
			{
				project: 'p',
				text: `# Deploy window\n\nFrom Slack: [#C0DEPLOY thread](${permalink})\n\nDeploy after 6 pm,\nask Olha first\n`,
			},
		]);
		expect(posts().at(-1)?.body.text).toBe('📝 *Note saved* — business\n🗒️ Note: Deploy window');

		// A project other than the channel's; no title asked for — the words' first line.
		sockets[0]!.emit(mention('U1AB', 'запиши в admin: Кнопка «Далі» сіра'));
		await settle();
		expect(notes[1]!.project).toBe('p2');
		expect(notes[1]!.text).toMatch(/^# Кнопка «Далі» сіра\n/);
		expect(posts().at(-1)?.body.text).toBe(
			'📝 *Нотатку збережено* — admin\n🗒️ Нотатка: Кнопка «Далі» сіра'
		);

		// An unknown project is asked back with the list; nothing is saved.
		sockets[0]!.emit(mention('U1AB', 'note in shop: x'));
		await settle();
		expect(notes).toHaveLength(2);
		expect(posts().at(-1)?.body.text).toBe(
			'🤔 *No project shop in Brigadir*\nProjects: business, admin'
		);

		// The words are kept as written, indentation included.
		codeReply = () =>
			'ACTION note {"kind": "text", "text": "- ship\\n - tell support", "title": "Release"}';
		sockets[0]!.emit(mention('U1AB', 'save a note:\n- ship\n    - tell support'));
		await settle();
		expect(notes[2]!.text).toContain('\n\n- ship\n    - tell support\n');
		notes.pop();

		// An `in <project>:` prefix that names no project is asked back, never the channel's project.
		codeReply = () => 'ACTION note {"kind": "text", "text": "x"}';
		sockets[0]!.emit(mention('U1AB', 'in shop: save a note: x'));
		await settle();
		expect(notes).toHaveLength(2);
		expect(posts().at(-1)?.body.text).toBe(
			'🤔 *No project shop in Brigadir*\nProjects: business, admin'
		);
		codeReply = () => 'ACTION note {"kind": "text", "text": "Buy milk tomorrow", "title": "Milk"}';

		// Words the person did not write are not saved.
		sockets[0]!.emit(mention('U1AB', 'save something about groceries'));
		await settle();
		expect(notes).toHaveLength(2);
		expect(posts().at(-1)?.body.text).toBe(
			'🤔 *The note’s text is not in the message* — write it after the mention.'
		);
	} finally {
		codeReply = () => '';
	}
});

it('asks which project when a name means several, and saves where the person pressed', async () => {
	const test = await listening();
	test.projectList.push(
		{ id: 'w', name: 'admin', path: `${test.root}/admin-web` },
		{ id: 'a', name: 'Admin', path: `${test.root}/admin-api` }
	);
	codeReply = () => 'ACTION note {"kind": "text", "text": "rotate keys", "project": "admin"}';
	try {
		test.sockets[0]!.emit(mention('U1AB', 'note for admin: rotate keys'));
		await test.settle();
		expect(test.posts().at(-1)!.body.text).toBe(
			'🤔 *Several projects match admin* — admin (admin-web) · Admin (admin-api). Which project?'
		);
		// The same name in an `in <project>:` prefix is asked too, not taken as the first project of that name.
		codeReply = () => 'ACTION note {"kind": "text", "text": "rotate keys"}';
		test.sockets[0]!.emit(mention('U1AB', 'in admin: note rotate keys'));
		await test.settle();
		expect(test.posts().at(-1)!.body.text).toBe(
			'🤔 *Several projects match admin* — admin (admin-web) · Admin (admin-api). Which project?'
		);
		expect(buttonLabels(test)).toEqual(['admin · admin-web', 'Admin · admin-api']);
		expect(test.notes).toEqual([]);
		await press(test, 'Admin · admin-api');
		expect(test.notes.map((note) => note.project)).toEqual(['a']);
		expect(test.posts().at(-1)!.body.text).toBe('📝 *Note saved* — Admin\n🗒️ Note: rotate keys');
	} finally {
		codeReply = () => '';
	}
});

it('adds to the one note the name means, asks among several, and offers to create one when none', async () => {
	const test = await listening();
	const { sockets, notes, noteList, appended, posts, settle, projectList } = test;
	projectList.push({ id: 'p2', name: 'admin', path: test.root });
	noteList.push(
		{ id: 'n1', title: 'Release plan', project: 'p' },
		{ id: 'n2', title: 'Release checklist', project: null },
		{ id: 'n3', title: 'Release checklist', project: 'p2' }
	);
	codeReply = (question) =>
		question.includes('plan')
			? 'ACTION note {"kind": "text", "text": "freeze at noon", "append": "release plan"}'
			: question.includes('checklist in admin')
				? 'ACTION note {"kind": "text", "text": "smoke on staging", "append": "Release checklist", "project": "admin"}'
				: question.includes('checklist')
					? 'ACTION note {"kind": "text", "text": "tag the build", "append": "Release checklist"}'
					: 'ACTION note {"kind": "text", "text": "ask design", "append": "Ideas"}';
	try {
		sockets[0]!.emit(mention('U1AB', 'add to the note release plan: freeze at noon'));
		await settle();
		expect(appended).toEqual([
			{
				id: 'n1',
				addition: `From Slack: [#C0DEPLOY thread](${permalink})\n\nfreeze at noon\n`,
			},
		]);
		expect(posts().at(-1)?.body.text).toBe(
			'📝 *Added to the note* — business\n🗒️ Note: Release plan'
		);

		// Several notes match: one line with the candidates and a button each; nothing is added until one is pressed.
		sockets[0]!.emit(mention('U1AB', 'add to release checklist: tag the build'));
		await settle();
		expect(posts().at(-1)?.body.text).toBe(
			'🤔 *Several notes match «Release checklist»* — Release checklist (No project) · Release checklist (admin). Which note?'
		);
		expect(buttonLabels(test)).toEqual([
			'Release checklist · No project',
			'Release checklist · admin',
		]);
		expect(appended).toHaveLength(1);
		await press(test, 'Release checklist · No project');
		expect(appended.at(-1)).toMatchObject({ id: 'n2' });
		expect(appended.at(-1)!.addition).toContain('tag the build');
		expect(posts().at(-1)?.body.text).toBe(
			'📝 *Added to the note* — No project\n🗒️ Note: Release checklist'
		);

		// A named project narrows the notes to its own.
		sockets[0]!.emit(mention('U1AB', 'add to the release checklist in admin: smoke on staging'));
		await settle();
		expect(appended.at(-1)).toMatchObject({ id: 'n3' });

		// No note: said so, with `Create note`; nothing is guessed.
		sockets[0]!.emit(mention('U1AB', 'add to Ideas: ask design'));
		await settle();
		expect(posts().at(-1)?.body.text).toBe('🔎 *No note «Ideas»* — create one?');
		expect(buttonLabels(test)).toEqual(['Create note']);
		expect(notes).toEqual([]);
		await press(test, 'Create note');
		expect(notes).toEqual([
			{
				project: 'p',
				text: `# Ideas\n\nFrom Slack: [#C0DEPLOY thread](${permalink})\n\nask design\n`,
			},
		]);
		expect(posts().at(-1)?.body.text).toBe('📝 *Note saved* — business\n🗒️ Note: Ideas');
		expect(appended).toHaveLength(3);
	} finally {
		codeReply = () => '';
	}
});

it('keeps the new note forms behind the Notes module and the allow-list', async () => {
	const test = await listening();
	const { sockets, notes, appended, noteList, settle, quick } = test;
	noteList.push({ id: 'n1', title: 'Release plan', project: 'p' });
	codeReply = (question) =>
		question.includes('plan')
			? 'ACTION note {"kind": "text", "text": "freeze", "append": "Release plan"}'
			: 'ACTION note {"kind": "text", "text": "buy milk"}';
	try {
		// Someone not on the list never reaches the agent.
		sockets[0]!.emit(mention('U9ZZ', 'save a note: buy milk'));
		await settle();
		expect(quick.asks).toEqual([]);
		expect(ephemerals(test).at(-1)).toMatchObject({
			user: 'U9ZZ',
			text: 'Only the people in Brigadir’s Slack settings can create tasks.',
		});
		test.notesOff();
		sockets[0]!.emit(mention('U1AB', 'save a note: buy milk'));
		await settle();
		sockets[0]!.emit(mention('U1AB', 'add to Release plan: freeze'));
		await settle();
		expect(notes).toEqual([]);
		expect(appended).toEqual([]);
		expect(ephemerals(test).slice(-2)).toEqual([
			expect.objectContaining({ user: 'U1AB', text: 'Notes are off in Brigadir.' }),
			expect.objectContaining({ user: 'U1AB', text: 'Notes are off in Brigadir.' }),
		]);
	} finally {
		codeReply = () => '';
	}
});

// spec/settings-modules-and-onboarding#memory-sources: only the person's own Slack messages write memory; the bot tells them in their DM.
async function withMemory() {
	const root = await mkdtemp(join(tmpdir(), 'brigadir-slack-memory-'));
	roots.push(root);
	memoryStore = new BrigadirMemory({ root, changed: () => {} });
	const memory = memoryStore;
	const test = await listening();
	const dms = () => test.posts().filter((call) => call.body.channel === test.settings.memberId);
	const blocksOf = (body: Record<string, any>): any[] =>
		typeof body.blocks === 'string' ? JSON.parse(body.blocks) : body.blocks;
	return { ...test, memory, dms, blocksOf };
}

it('keeps a fact from the person’s own message and tells them in their DM with Undo (spec/settings-modules-and-onboarding#memory-notices)', async () => {
	const test = await withMemory();
	codeReply = () =>
		[
			'Добре.',
			'ACTION remember {"kind": "person", "text": "Olia leads QA", "person": {"name": "Olia", "slackId": "U3QA"}}',
			'ACTION remember {"kind": "person", "text": "Petro does releases", "person": {"name": "Petro", "slackId": "U7PE"}}',
		].join('\n');
	try {
		test.sockets[0]!.emit(mention('U1AB', 'remember: <@U3QA> Olia leads QA, Petro does releases'));
		await test.settle();
	} finally {
		codeReply = () => '';
	}
	// The agent got the Memory block and knew the message was the person's.
	expect(test.quick.contexts.at(-1)?.memory).toEqual({ block: '', owner: true });
	const entries = (await test.memory.read()).entries;
	expect(entries.map((entry) => [entry.text, entry.person])).toEqual([
		['Olia leads QA', { name: 'Olia', slackId: 'U3QA' }],
		// A member ID the message does not hold is not taken from the agent; `users.list` found no one by the name.
		['Petro does releases', { name: 'Petro' }],
	]);
	expect(entries[0]!.source).toMatchObject({ kind: 'slack', permalink });
	// The thread hears only the agent's words; the facts go to the person's DM.
	expect(
		test
			.posts()
			.filter((call) => call.body.channel === 'C0DEPLOY')
			.map((call) => call.body.text)
	).not.toContain('🧠 *Remembered*\n• Olia leads QA\n• Petro does releases');
	const dm = test.dms();
	expect(dm).toHaveLength(1);
	expect(dm[0]!.body.text).toBe('🧠 *Remembered*\n• Olia leads QA\n• Petro does releases');
	const blocks = test.blocksOf(dm[0]!.body);
	expect(blocks[1].accessory).toMatchObject({
		action_id: 'brigadir_memory:0',
		value: JSON.stringify({ id: entries[0]!.id, text: 'Olia leads QA' }),
	});
	expect(test.outcomes.at(-1)).toEqual([
		'(remembered in Brigadir memory: Olia leads QA; the person was told in their DM)',
		'(remembered in Brigadir memory: Petro does releases; the person was told in their DM)',
	]);

	// Undo in the DM: the fact leaves memory and the message strikes it through.
	const undo = (user: string, block: number) => ({
		envelope_id: `env-${Math.random()}`,
		type: 'interactive',
		payload: {
			type: 'block_actions',
			user: { id: user },
			channel: { id: 'D0DM' },
			container: { channel_id: 'D0DM', message_ts: '1793354700.000300' },
			message: { text: dm[0]!.body.text, blocks },
			actions: [
				{
					action_id: blocks[block].accessory.action_id,
					block_id: blocks[block].block_id,
					value: blocks[block].accessory.value,
				},
			],
		},
	});
	test.sockets[0]!.emit(undo('U2CD', 1));
	await test.settle();
	expect((await test.memory.read()).entries[0]!.undone).toBeUndefined();
	expect(ephemerals(test).at(-1)).toMatchObject({
		user: 'U2CD',
		text: 'Only the people in Brigadir’s Slack settings can create tasks.',
	});
	test.sockets[0]!.emit(undo('U1AB', 1));
	await test.settle();
	expect((await test.memory.read()).entries[0]!.undone).toEqual({
		text: 'Olia leads QA',
		removed: true,
	});
	const update = test.calls.filter((call) => call.method === 'chat.update').at(-1)!;
	expect(update.body).toMatchObject({ channel: 'D0DM', ts: '1793354700.000300' });
	const struck = test.blocksOf(update.body);
	expect(struck[1]).toEqual({
		type: 'section',
		block_id: 'memory_0',
		text: { type: 'mrkdwn', text: '• ~Olia leads QA~ · _Undone_' },
	});
	expect(struck[2]).toEqual(blocks[2]);
	// A second Undo finds the fact gone and says so to the person alone.
	test.sockets[0]!.emit(undo('U1AB', 1));
	await test.settle();
	expect(ephemerals(test).at(-1)).toMatchObject({ user: 'U1AB', text: 'This fact is gone.' });
	// Undo after the fact changed since is refused.
	await test.memory.update(entries[1]!.id, 'Petro and Ira do releases');
	test.sockets[0]!.emit(undo('U1AB', 2));
	await test.settle();
	expect(ephemerals(test).at(-1)).toMatchObject({
		text: 'The fact changed since. Undo is off.',
	});
	expect((await test.memory.read()).entries[1]!.text).toBe('Petro and Ira do releases');
});

it('writes no memory from someone else’s message, remember or forget alike (spec/settings-modules-and-onboarding#memory-sources)', async () => {
	const test = await withMemory();
	const kept = await test.memory.save(
		{ kind: 'fact', text: 'Deploys on Fridays' },
		{ kind: 'manual' }
	);
	codeReply = () =>
		[
			'Ок.',
			'ACTION remember {"kind": "fact", "text": "Petro is on vacation"}',
			`ACTION forget {"id": "${kept.entry.id}"}`,
		].join('\n');
	try {
		test.sockets[0]!.emit(mention('U2CD', 'remember that Petro is on vacation'));
		await test.settle();
	} finally {
		codeReply = () => '';
	}
	expect(test.quick.contexts.at(-1)?.memory).toEqual({
		block: `- [${kept.entry.id}] (fact) Deploys on Fridays`,
		owner: false,
	});
	expect((await test.memory.read()).entries.map((entry) => entry.text)).toEqual([
		'Deploys on Fridays',
	]);
	expect(test.dms()).toEqual([]);
	expect(test.outcomes.at(-1)).toEqual([
		'(memory is written only from the person’s own messages: nothing was kept)',
		'(memory is written only from the person’s own messages: nothing was kept)',
	]);

	// The person's own forget does work.
	codeReply = () => `ACTION forget {"id": "${kept.entry.id}"}`;
	try {
		test.sockets[0]!.emit(
			mention('U1AB', 'forget the Friday deploys', {
				ts: '1793354800.000400',
				thread_ts: '1793354800.000400',
			})
		);
		await test.settle();
	} finally {
		codeReply = () => '';
	}
	expect((await test.memory.read()).entries).toEqual([]);
	expect(test.outcomes.at(-1)).toEqual([`(forgot the fact ${kept.entry.id})`]);
	expect(test.dms()).toEqual([]);
});
