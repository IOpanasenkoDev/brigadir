import { describe, expect, it } from 'vitest';
import {
	addDays,
	dayKey,
	isSlackInboxTarget,
	isSlackMention,
	isUserToken,
	missingUserScopes,
	slackAnswers,
	slackArchiveRows,
	slackArchived,
	slackDayAnswer,
	slackDayPrompt,
	slackDayRows,
	slackInitials,
	slackIsOwn,
	slackLatestMentions,
	slackConversationAnswer,
	slackConversationKey,
	slackConversationPrompt,
	slackConversations,
	slackDraftAnswer,
	slackDraftPrompt,
	slackEmptyConversationState,
	slackFolder,
	slackInPeriod,
	slackIsAck,
	slackLatestConversationStates,
	slackSeenAt,
	slackMentionKind,
	slackSorted,
	slackTextPieces,
	slackTodoList,
	slackTodoOf,
	slackWeekAnswer,
	slackWeekPrompt,
	slackWeekRows,
	weekDays,
	weekKey,
	weekMonday,
	type SlackMe,
	type SlackMention,
	type SlackConversationAgent,
	type SlackConversationState,
} from './slack-inbox';
import { slackManifest } from './brigadir-chat';
import { slackInboxCount } from './messages';

const at = (year: number, month: number, day: number, hour = 12, minute = 0) =>
	new Date(year, month - 1, day, hour, minute).getTime();
const ts = (ms: number) => `${Math.floor(ms / 1000)}.000100`;
const me: SlackMe = {
	user: 'UME',
	groups: ['SIOS'],
	bot: 'UBOT',
	here: false,
	threads: new Set(['C1/1700000000.000100']),
	ownDm: true,
};
function mention(over: Partial<SlackMention> = {}): SlackMention {
	const time = over.ts ?? '1700000000.000200',
		channel = over.channel ?? 'C1';
	return {
		id: `${channel}/${time}`,
		ts: time,
		channel,
		channelName: 'b2c',
		dm: false,
		author: 'UOLENA',
		text: '<@UME> нові тексти до пʼятниці',
		thread: null,
		kind: 'member',
		permalink: 'https://acme.slack.com/archives/C1/p1700000000000200',
		answered: null,
		agentState: 'pending',
		agent: null,
		suggestion: 'open',
		todo: null,
		context: [],
		...over,
	};
}

describe('the person’s token (spec/todo-and-slack-inbox#slack-inbox-source)', () => {
	it('takes only a user token and names the missing user scopes', () => {
		expect(isUserToken('xoxp-1234-5678-abcdef')).toBe(true);
		expect(isUserToken('xoxb-1234-5678-abcdef')).toBe(false);
		expect(missingUserScopes('channels:history,users:read')).toEqual([
			'groups:history',
			'im:history',
			'mpim:history',
			'usergroups:read',
			'search:read',
			'chat:write',
		]);
		expect(missingUserScopes(null)).toEqual([]);
	});
	it('puts the user scopes and user events into the setup manifest', () => {
		const manifest = slackManifest('Jarvis');
		expect(manifest.oauth_config.scopes.user).toContain('search:read');
		expect(manifest.settings.event_subscriptions.user_events).toEqual([
			'message.channels',
			'message.groups',
			'message.im',
			'message.mpim',
		]);
	});
});

describe('what counts as a mention', () => {
	const message = (over: Record<string, string>) => ({
		ts: '1700000001.000100',
		channel: 'C1',
		user: 'UOLENA',
		...over,
	});
	it('the member ID, a user group of the person, a DM, a reply in the person’s thread', () => {
		expect(slackMentionKind(message({ text: 'hi <@UME>' }), me)).toBe('member');
		expect(slackMentionKind(message({ text: 'hi <@UME|andy>' }), me)).toBe('member');
		expect(slackMentionKind(message({ text: '<!subteam^SIOS|@ios> look' }), me)).toBe('group');
		expect(slackMentionKind(message({ text: '<!subteam^SWEB|@web> look' }), me)).toBeNull();
		expect(slackMentionKind(message({ text: 'hey', channel: 'D1', channel_type: 'im' }), me)).toBe(
			'dm'
		);
		expect(
			slackMentionKind(message({ text: 'hey', channel: 'G1', channel_type: 'mpim' }), me)
		).toBe('dm');
		expect(slackMentionKind(message({ text: 'next', thread_ts: '1700000000.000100' }), me)).toBe(
			'thread'
		);
		expect(
			slackMentionKind(message({ text: 'next', thread_ts: '1700000000.000999' }), me)
		).toBeNull();
	});
	it('a DM of the bot is not the person’s', () => {
		expect(
			slackMentionKind(message({ text: 'hey', channel: 'D1', channel_type: 'im' }), {
				...me,
				ownDm: false,
			})
		).toBeNull();
	});
	it('@here and @channel only with the switch on', () => {
		expect(slackMentionKind(message({ text: '<!here> release' }), me)).toBeNull();
		expect(slackMentionKind(message({ text: '<!channel> release' }), { ...me, here: true })).toBe(
			'here'
		);
	});
	it('never the bot’s posts, the person’s own, edits or joins', () => {
		expect(slackMentionKind(message({ text: '<@UME>', user: 'UBOT' }), me)).toBeNull();
		expect(slackMentionKind(message({ text: '<@UME>', bot_id: 'B1' }), me)).toBeNull();
		expect(slackMentionKind(message({ text: '<@UME>', user: 'UME' }), me)).toBeNull();
		expect(slackMentionKind(message({ text: '<@UME>', subtype: 'channel_join' }), me)).toBeNull();
		expect(slackMentionKind(message({ text: '<@UME>', subtype: 'thread_broadcast' }), me)).toBe(
			'member'
		);
		expect(slackIsOwn(message({ user: 'UME', text: 'ok' }), me)).toBe(true);
		expect(slackIsOwn(message({ user: 'UME', text: 'ok', subtype: 'message_changed' }), me)).toBe(
			false
		);
	});
});

describe('answered and waiting', () => {
	it('the person wrote after it in its thread; a DM — anywhere in that DM', () => {
		const root = mention();
		expect(slackAnswers(root, { channel: 'C1', ts: '1700000005.000100', thread: root.ts })).toBe(
			true
		);
		expect(slackAnswers(root, { channel: 'C1', ts: '1700000005.000100', thread: null })).toBe(
			false
		);
		expect(slackAnswers(root, { channel: 'C1', ts: '1699999999.000100', thread: root.ts })).toBe(
			false
		);
		const reply = mention({ thread: '1700000000.000100' });
		expect(
			slackAnswers(reply, { channel: 'C1', ts: '1700000005.000100', thread: '1700000000.000100' })
		).toBe(true);
		const dm = mention({ channel: 'D1', dm: true });
		expect(slackAnswers(dm, { channel: 'D1', ts: '1700000005.000100', thread: null })).toBe(true);
		expect(slackAnswers(dm, { channel: 'D2', ts: '1700000005.000100', thread: null })).toBe(false);
	});
});

const agent = (over: Partial<SlackConversationAgent> = {}): SlackConversationAgent => ({
	ask: 'texts',
	due: null,
	fyi: false,
	summary: 'texts',
	open: 'you',
	promised: false,
	draft: 'Так, зроблю',
	todo: null,
	list: null,
	...over,
});
const conversationState = (key: string, over: Partial<SlackConversationState> = {}) => ({
	...slackEmptyConversationState(key),
	...over,
});

describe('conversations and folders (spec/todo-and-slack-inbox#slack-inbox-folders)', () => {
	const now = at(2026, 11, 30, 18);
	const dm = (hour: number, over: Partial<SlackMention> = {}) =>
		mention({ channel: 'D1', dm: true, kind: 'dm', ts: ts(at(2026, 11, 30, hour)), ...over });
	it('keys a DM by its day and a channel message by its thread root', () => {
		expect(slackConversationKey(dm(9))).toBe('D1/2026-11-30');
		expect(slackConversationKey(mention({ thread: '1700000000.000100' }))).toBe(
			'C1/1700000000.000100'
		);
		expect(slackConversationKey(mention())).toBe('C1/1700000000.000200');
	});
	it('folds a day of DM messages into one conversation, newest author and unread count', () => {
		const list = slackConversations(
			[dm(9), dm(10, { author: 'UIHOR' }), dm(11), mention({ ts: ts(at(2026, 11, 29, 9)) })],
			new Map([
				['D1/2026-11-30', conversationState('D1/2026-11-30', { seen: ts(at(2026, 11, 30, 9)) })],
			]),
			new Map(),
			now
		);
		expect(list.map((item) => [item.key, item.type, item.count, item.unread])).toEqual([
			['D1/2026-11-30', 'dm', 3, 2],
			[`C1/${ts(at(2026, 11, 29, 9))}`, 'mention', 1, 1],
		]);
		expect(list[0]!.authors).toEqual(['UOLENA', 'UIHOR']);
		expect(list[0]!.waitingSince).toBe(ts(at(2026, 11, 30, 9)));
		expect(
			slackConversations([mention({ channel: 'G1', dm: true })], new Map(), new Map(), now)[0]!.type
		).toBe('group');
		expect(
			slackConversations([mention({ thread: '1700000000.000100' })], new Map(), new Map(), now)[0]!
				.type
		).toBe('thread');
	});
	const base: { ts: string; answered: boolean; here: boolean; own: string | null } = {
		ts: '1700000100.000100',
		answered: false,
		here: false,
		own: null,
	};
	const folder = (over: Partial<typeof base>, state: Partial<SlackConversationState> = {}) =>
		slackFolder({ ...base, ...over, state: conversationState('C1/1700000000.000100', state) }, now);
	it('before the agent: Needs reply, @here alone FYI', () => {
		expect(folder({})).toBe('reply');
		expect(folder({ here: true })).toBe('fyi');
	});
	it('unanswered: the agent’s open move decides', () => {
		expect(folder({}, { agent: agent() })).toBe('reply');
		expect(folder({}, { agent: agent({ open: 'them' }) })).toBe('waiting');
		expect(folder({}, { agent: agent({ open: 'none', ask: null }) })).toBe('fyi');
	});
	it('answered: Waiting on them when their move or a promise is open, else Done', () => {
		const own = '1700000200.000100';
		expect(folder({ answered: true, own }, { agent: agent({ open: 'them' }), agentSaw: own })).toBe(
			'waiting'
		);
		expect(
			folder({ answered: true, own }, { agent: agent({ promised: true }), agentSaw: own })
		).toBe('waiting');
		// The agent has not read the reply yet: Done until it does.
		expect(
			folder({ answered: true, own }, { agent: agent({ open: 'them' }), agentSaw: base.ts })
		).toBe('done');
		expect(folder({ answered: true, own }, { agent: agent({ open: 'none' }), agentSaw: own })).toBe(
			'done'
		);
	});
	it('Done at its newest message; a newer message takes it out; Snoozed until its time', () => {
		expect(folder({}, { done: base.ts })).toBe('done');
		expect(folder({ ts: '1700000300.000100' }, { done: base.ts })).toBe('reply');
		expect(folder({}, { snoozed: new Date(now + 3_600_000).toISOString() })).toBe('snoozed');
		expect(folder({}, { snoozed: new Date(now - 1).toISOString() })).toBe('reply');
	});
	it('reads the latest state of each conversation; drops what is not one', () => {
		const first = conversationState('D1/2026-11-30'),
			later = { ...first, done: '1700000100.000100' };
		expect([...slackLatestConversationStates([first, { key: '../x' }, later]).values()]).toEqual([
			later,
		]);
	});
	it('sorts: Longest waiting the oldest unanswered first; Person with VIPs first', () => {
		const rows = slackConversations(
			[
				dm(9, { author: 'UIHOR' }),
				mention({ ts: ts(at(2026, 11, 30, 8)), author: 'UMAKS' }),
				mention({ ts: ts(at(2026, 11, 30, 12)), channel: 'C2' }),
			],
			new Map(),
			new Map(),
			now
		);
		const names: Record<string, string> = { UIHOR: 'Ihor', UMAKS: 'Maksym', UOLENA: 'Olena' };
		const name = (id: string) => names[id] ?? id;
		expect(slackSorted(rows, 'waiting', name).map((row) => row.author)).toEqual([
			'UMAKS',
			'UIHOR',
			'UOLENA',
		]);
		expect(slackSorted(rows, 'person', name, ['UOLENA']).map((row) => row.author)).toEqual([
			'UOLENA',
			'UIHOR',
			'UMAKS',
		]);
		expect(slackInPeriod(rows[0]!, { kind: 'today' }, now)).toBe(true);
		expect(slackInPeriod(rows[0]!, { kind: 'yesterday' }, now)).toBe(false);
		expect(slackInPeriod(rows[0]!, { kind: 'day', day: '2026-11-30' }, now)).toBe(true);
	});
	it('folds short acknowledgements, not questions or promises', () => {
		for (const text of ['ок', 'Дякую!', 'ok, thanks', '👍', ':+1:', '+1', 'спс'])
			expect(slackIsAck(text)).toBe(true);
		for (const text of ['ок, беруся', 'а коли?', 'дякую, але ні', 'зроблю завтра'])
			expect(slackIsAck(text)).toBe(false);
	});
});

describe('days, weeks and the archive', () => {
	it('keys days and ISO weeks', () => {
		expect(dayKey(at(2026, 11, 20, 23, 59))).toBe('2026-11-20');
		expect(addDays('2026-11-30', 1)).toBe('2026-12-01');
		expect(weekKey('2026-11-20')).toBe('2026-W47');
		expect(weekKey('2027-01-01')).toBe('2026-W53');
		expect(weekMonday('2026-11-20')).toBe('2026-11-16');
		expect(weekDays('2026-W47')).toEqual({ from: '2026-11-16', to: '2026-11-22' });
	});
	const now = at(2026, 11, 20, 18, 40);
	const mentions = [
		mention({ ts: ts(at(2026, 11, 20, 14, 20)) }),
		mention({ ts: ts(at(2026, 11, 20, 11, 40)), thread: '1700000000.000100', answered: 'reply' }),
		mention({ ts: ts(at(2026, 11, 19, 9)), answered: 'reply' }),
		mention({ ts: ts(at(2026, 11, 12, 9)), kind: 'here' }),
	];
	const conversations = slackConversations(mentions, new Map(), new Map(), now);
	it('Days with counts, today always; Weeks of those days', () => {
		const days = slackDayRows(
			conversations,
			mentions,
			new Map([
				[
					'2026-11-18',
					{
						schemaVersion: 1 as const,
						day: '2026-11-18',
						wrote: [
							{
								ts: ts(at(2026, 11, 18)),
								channel: 'C1',
								channelName: 'b2c',
								thread: null,
								text: 'ok',
							},
						],
						state: 'none' as const,
						madeAt: null,
						summary: null,
					},
				],
			]),
			now
		);
		expect(
			days.map((day) => [day.day, day.conversations, day.waiting, day.answered, day.wrote])
		).toEqual([
			['2026-11-20', 2, 1, 1, 0],
			['2026-11-19', 1, 0, 1, 0],
			['2026-11-18', 0, 0, 0, 1],
			['2026-11-12', 1, 0, 0, 0],
		]);
		const weeks = slackWeekRows(days, conversations, new Map(), now);
		expect(weeks.map((week) => [week.week, week.conversations, week.waiting])).toEqual([
			['2026-W47', 3, 1],
			['2026-W46', 1, 0],
		]);
	});
	it('older than 30 days goes to the archive, one row per month', () => {
		expect(slackArchived(ts(at(2026, 10, 20)), now)).toBe(true);
		expect(slackArchived(ts(at(2026, 10, 25)), now)).toBe(false);
		expect(
			slackArchiveRows([
				{ ts: ts(at(2026, 10, 2)) },
				{ ts: ts(at(2026, 10, 9)) },
				{ ts: ts(at(2026, 9, 9)) },
			])
		).toEqual([
			{ month: '2026-10', conversations: 2 },
			{ month: '2026-09', conversations: 1 },
		]);
	});
	it('reads the latest state of each mention from the journal lines', () => {
		const first = mention(),
			later = { ...first, answered: 'done' as const };
		expect(slackLatestMentions([first, { junk: true }, later])).toEqual([later]);
		expect(isSlackMention({ ...first, id: 'C1/1' })).toBe(false);
	});
	it('checks the section’s targets', () => {
		expect(isSlackInboxTarget({ kind: 'day', day: '2026-11-20' })).toBe(true);
		expect(isSlackInboxTarget({ kind: 'week', week: '2026-W47' })).toBe(true);
		expect(isSlackInboxTarget({ kind: 'conversation', key: 'C1/1700000000.000200' })).toBe(true);
		expect(isSlackInboxTarget({ kind: 'conversation', key: 'D1/2026-11-30' })).toBe(true);
		expect(isSlackInboxTarget({ kind: 'month', month: '2026-10' })).toBe(true);
		expect(isSlackInboxTarget({ kind: 'conversation', key: '../x' })).toBe(false);
		expect(isSlackInboxTarget({ kind: 'mention', id: 'C1/1700000000.000200' })).toBe(false);
	});
});

describe('Add to Todo (spec/todo-and-slack-inbox#slack-inbox-to-todo)', () => {
	const lists = [
		{ name: 'Inbox', project: 'b2c', updatedAt: '2026-11-01T00:00:00Z' },
		{ name: 'Release 1.15', project: 'b2c', updatedAt: '2026-11-19T00:00:00Z' },
		{ name: 'Ideas', project: null, updatedAt: '2026-11-20T00:00:00Z' },
	];
	it('the agent’s list in the project, else the latest changed, else a new Inbox', () => {
		expect(slackTodoList('b2c', 'inbox', lists)).toBe('Inbox');
		expect(slackTodoList('b2c', 'Nope', lists)).toBe('Release 1.15');
		expect(slackTodoList(null, null, lists)).toBe('Ideas');
		expect(slackTodoList('admin', null, lists)).toBe('Inbox');
	});
	it('the agent’s to-do, else its line, else the message', () => {
		expect(slackTodoOf(mention()).title).toBe('@UME нові тексти до пʼятниці');
		expect(
			slackTodoOf(
				mention({
					agent: {
						ask: 'texts',
						due: null,
						fyi: false,
						summary: 's',
						todo: { title: 'Update ATT texts', description: 'uk, en, pl' },
						list: null,
					},
				})
			)
		).toEqual({ title: 'Update ATT texts', description: 'uk, en, pl' });
	});
});

describe('the agent (spec/todo-and-slack-inbox#slack-inbox-agent)', () => {
	const lines = [
		{ author: 'Olena', text: 'нові тексти до пʼятниці?', mine: false, time: '2026-11-30 14:20' },
		{ author: 'Andy', text: 'гляну', mine: true, time: '2026-11-30 14:40' },
	];
	it('asks in English for JSON in the interface language, the person’s lines marked', () => {
		const prompt = slackConversationPrompt({
			locale: 'uk',
			today: '2026-11-30',
			where: 'a direct message',
			messages: lines,
			lists: ['Release 1.15'],
		});
		expect(prompt).toContain('Write ask, summary and todo in Ukrainian.');
		expect(prompt).toContain('"Release 1.15"');
		expect(prompt).toContain('[2026-11-30 14:40] Andy (you): гляну');
		expect(prompt).toContain('in the language of the conversation');
	});
	it('reads the per-conversation answer; a draft only when the move is the person’s', () => {
		const said = `Here:\n{"ask": "Нові ATT-тексти до пʼятниці", "due": "2026-12-04", "fyi": false, "summary": "Нові ATT-тексти", "open": "you", "promised": false, "draft": "Так, до четверга", "todo": {"title": "Оновити ATT-тексти", "description": "uk, en, pl"}, "list": "release 1.15"}`;
		expect(slackConversationAnswer(said, ['Release 1.15'])).toEqual({
			ask: 'Нові ATT-тексти до пʼятниці',
			due: '2026-12-04',
			fyi: false,
			summary: 'Нові ATT-тексти',
			open: 'you',
			promised: false,
			draft: 'Так, до четверга',
			todo: { title: 'Оновити ATT-тексти', description: 'uk, en, pl' },
			list: 'Release 1.15',
		});
		expect(
			slackConversationAnswer(
				'{"ask": null, "summary": "Дякує", "open": "none", "draft": "x", "list": "Made up", "todo": {"title": "x"}}',
				[]
			)
		).toEqual({
			ask: null,
			due: null,
			fyi: true,
			summary: 'Дякує',
			open: 'none',
			promised: false,
			draft: null,
			todo: null,
			list: null,
		});
		// No `open`: an ask makes it the person’s move.
		expect(slackConversationAnswer('{"ask": "x", "summary": "y"}', [])?.open).toBe('you');
		expect(slackConversationAnswer('no json', [])).toBeNull();
		expect(slackConversationAnswer('{"ask": "x"}', [])).toBeNull();
	});
	it('rewrites a draft unlike the one shown', () => {
		const prompt = slackDraftPrompt({ where: 'a direct message', messages: lines, before: 'Так' });
		expect(prompt).toContain('Make it different from this draft:\nТак');
		expect(slackDraftAnswer(' "Ок, до четверга" ')).toBe('Ок, до четверга');
		expect(slackDraftAnswer('  ')).toBeNull();
	});
	it('reads a day: asks of known mentions only, did and worth', () => {
		const prompt = slackDayPrompt({
			locale: 'en',
			day: '2026-11-20',
			mentions: [{ id: 'C1/1.1', author: 'Olena', where: '#b2c', text: 'texts', ask: 'texts' }],
			wrote: [{ where: '#b2c', thread: 'C1/1.1', text: 'on it' }],
		});
		expect(prompt).toContain('[C1/1.1] Olena in #b2c: texts');
		expect(prompt).toContain('3 to 6 lines');
		expect(
			slackDayAnswer(
				'{"asks": [{"id": "C1/1.1", "line": "Texts by Friday"}, {"id": "C9/9", "line": "x"}], "did": ["Answered Olena"], "worth": ["Release tomorrow", 3]}',
				['C1/1.1']
			)
		).toEqual({
			asks: [{ id: 'C1/1.1', line: 'Texts by Friday' }],
			did: ['Answered Olena'],
			worth: ['Release tomorrow'],
		});
		expect(slackDayAnswer('{}', [])).toBeNull();
	});
	it('reads a week: five to eight lines', () => {
		expect(
			slackWeekPrompt({
				locale: 'en',
				from: '2026-11-10',
				to: '2026-11-16',
				days: [{ day: '2026-11-10', conversations: 3, did: ['a'], worth: ['b'], asks: ['c'] }],
			})
		).toContain('asked: c');
		expect(slackWeekAnswer('{"lines": ["one", "two", "", "three"]}')).toEqual([
			'one',
			'two',
			'three',
		]);
		expect(slackWeekAnswer('{"lines": []}')).toBeNull();
	});
});

describe('the text as the screen shows it', () => {
	it('lights the person, names the others, keeps links', () => {
		expect(
			slackTextPieces(
				'<@UME> глянь <@UO> і <https://x.dev|PR> &amp; <!here>',
				{ UO: 'Olena Kovalenko', UME: 'Andy' },
				'UME'
			)
		).toEqual([
			{ kind: 'me', text: '@Andy' },
			{ kind: 'text', text: ' глянь ' },
			{ kind: 'mention', text: '@Olena Kovalenko' },
			{ kind: 'text', text: ' і ' },
			{ kind: 'link', text: 'PR', url: 'https://x.dev' },
			{ kind: 'text', text: ' & ' },
			{ kind: 'mention', text: '@here' },
		]);
		expect(slackInitials('Olena Kovalenko')).toBe('OK');
		expect(slackInitials('olena')).toBe('O');
	});
	it('counts in four Ukrainian forms (rule 9)', () => {
		expect(slackInboxCount('uk', 'mention', 1).text).toBe('1 згадка');
		expect(slackInboxCount('uk', 'mention', 3).text).toBe('3 згадки');
		expect(slackInboxCount('uk', 'mention', 9).text).toBe('9 згадок');
		expect(slackInboxCount('uk', 'mention', 1.5).text).toBe('1,5 згадки');
		expect(slackInboxCount('uk', 'waiting', 2).text).toBe('2 чекають');
		expect(slackInboxCount('en', 'thread', 1).text).toBe('1 thread');
		expect(slackInboxCount('en', 'mention', 32).text).toBe('32 mentions');
	});
	it('counts a selection and what was done to it, four Ukrainian forms (rule 9)', () => {
		expect(slackInboxCount('en', 'selected', 3).text).toBe('3 conversations selected');
		expect(slackInboxCount('en', 'done', 3).text).toBe('3 marked done');
		expect(slackInboxCount('en', 'added', 2).text).toBe('2 added to Todo');
		expect(slackInboxCount('uk', 'selected', 1).text).toBe('1 розмову вибрано');
		expect(slackInboxCount('uk', 'selected', 22).text).toBe('22 розмови вибрано');
		expect(slackInboxCount('uk', 'selected', 25).text).toBe('25 розмов вибрано');
		expect(slackInboxCount('uk', 'done', 21).text).toBe('21 розмову позначено як готову');
		expect(slackInboxCount('uk', 'done', 3).text).toBe('3 розмови позначено як готові');
		expect(slackInboxCount('uk', 'added', 11).text).toBe('11 розмов додано в Todo');
	});
	it('marks read at the newest message from others, unread at the one before it', () => {
		const list = ['1700000300.000100', '1700000100.000100', '1700000200.000100'];
		expect(slackSeenAt(list, true)).toBe('1700000300.000100');
		expect(slackSeenAt(list, false)).toBe('1700000200.000100');
		expect(slackSeenAt(['1700000100.000100'], false)).toBeNull();
		expect(slackSeenAt([], true)).toBeNull();
	});
});
