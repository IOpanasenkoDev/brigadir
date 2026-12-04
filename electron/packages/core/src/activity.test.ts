import { describe, expect, it } from 'vitest';
import { activityRows } from './activity';
import type { AutoHirePart } from './auto';
import { isSessionEvent } from './event-validation';
import {
	isUserQuestion,
	pendingInputs,
	validAnswer,
	type EventRecord,
	type SessionEvent,
} from './session';
const records = (events: SessionEvent[]): EventRecord[] =>
	events.map((event, i) => ({ schemaVersion: 1, seq: i + 1, at: '2026-09-09T00:00:00Z', event }));
it('groups message deltas by turn and message ID, and preserves absent tool fields', () => {
	const rows = activityRows(
		records([
			{ kind: 'turn.started', text: 'one' },
			{
				kind: 'message.delta',
				role: 'assistant',
				messageId: 'a',
				content: { kind: 'text', text: 'hello ' },
			},
			{
				kind: 'tool.changed',
				patch: { id: 't', title: 'Read', content: [{ kind: 'text', text: 'content' }] },
			},
			{
				kind: 'message.delta',
				role: 'assistant',
				messageId: 'a',
				content: { kind: 'text', text: 'world' },
			},
			{ kind: 'tool.changed', patch: { id: 't', status: 'completed' } },
			{ kind: 'turn.completed', reason: 'end_turn' },
			{ kind: 'turn.started', text: 'two' },
			{
				kind: 'message.delta',
				role: 'assistant',
				messageId: 'a',
				content: { kind: 'text', text: 'new turn' },
			},
		])
	);
	expect(rows.filter((r) => r.kind === 'message').map((r) => r.text)).toEqual([
		'one',
		'hello world',
		'two',
		'new turn',
	]);
	expect(rows.find((r) => r.kind === 'tool')).toMatchObject({
		contentSeq: 3,
		tool: { title: 'Read', status: 'completed', content: [{ kind: 'text', text: 'content' }] },
	});
});
it('validates persisted payloads and exact human-answer constraints', () => {
	expect(isSessionEvent({ kind: 'tool.changed', patch: {} })).toBe(false);
	expect(
		isSessionEvent({
			kind: 'message.delta',
			role: 'assistant',
			messageId: null,
			content: { kind: 'text', text: 5 },
		})
	).toBe(false);
	const question = {
		id: 'q',
		header: 'Pick',
		question: 'Which?',
		options: [
			{ label: 'One', description: '' },
			{ label: 'Two', description: '' },
		],
		allowsMultiple: false,
		allowsFreeText: false,
	};
	expect(isUserQuestion(question)).toBe(true);
	expect(validAnswer(question, { labels: ['One'], text: '' })).toBe(true);
	for (const answer of [
		{ labels: ['One', 'Two'], text: '' },
		{ labels: ['One', 'One'], text: '' },
		{ labels: [], text: 'free' },
		{ labels: ['Unknown'], text: '' },
	])
		expect(validAnswer(question, answer)).toBe(false);
	expect(
		pendingInputs(
			records([
				{ kind: 'question.requested', question },
				{ kind: 'question.resolved', id: 'q', answer: null },
			])
		).questions
	).toEqual([]);
});
it('updates one stable plan row per turn without mutating the journal or previous turns', () => {
	const events = records([
		{ kind: 'turn.started', text: 'First' },
		{
			kind: 'plan.changed',
			entries: [{ text: 'First step', priority: 'medium', status: 'pending' }],
		},
		{
			kind: 'message.delta',
			role: 'assistant',
			messageId: null,
			content: { kind: 'text', text: 'Working' },
		},
		{
			kind: 'plan.changed',
			entries: [{ text: 'First step', priority: 'medium', status: 'completed' }],
		},
		{ kind: 'turn.completed', reason: 'end_turn' },
		{ kind: 'turn.started', text: 'Second' },
		{
			kind: 'plan.changed',
			entries: [{ text: 'New step', priority: 'medium', status: 'in_progress' }],
		},
	]);
	const plans = activityRows(events).filter(
		(row) => row.kind === 'event' && row.record.event.kind === 'plan.changed'
	);
	expect(plans.map((row) => row.id)).toEqual(['event-2', 'event-7']);
	expect(plans[0]).toMatchObject({
		record: { seq: 4, event: { entries: [{ status: 'completed' }] } },
	});
	expect(events[1]?.event).toMatchObject({ entries: [{ status: 'pending' }] });
});
it('measures tool duration from journal updates and stops elapsed at the turn boundary', () => {
	const input = records([
		{ kind: 'turn.started', text: 'Run' },
		{ kind: 'tool.changed', patch: { id: 'done', status: 'in_progress' } },
		{ kind: 'tool.changed', patch: { id: 'cancelled', status: 'in_progress' } },
		{ kind: 'tool.changed', patch: { id: 'done', status: 'completed' } },
		{ kind: 'host.stopped', reason: 'Stop' },
	]);
	input.forEach((record, index) => (record.at = new Date(index * 1000).toISOString()));
	expect(
		activityRows(input)
			.filter((row) => row.kind === 'tool')
			.map((row) => ({ id: row.tool.id, start: row.startedAt, end: row.finishedAt }))
	).toEqual([
		{ id: 'done', start: 1000, end: 3000 },
		{ id: 'cancelled', start: 2000, end: 4000 },
	]);
});
it('times a thought from its first chunk to its last; one chunk has no duration (spec/chat#collapse-rules)', () => {
	const at = (s: number) => `2026-09-09T00:00:${String(s).padStart(2, '0')}Z`;
	const rows = activityRows([
		{ schemaVersion: 1, seq: 1, at: at(0), event: { kind: 'turn.started', text: 'one' } },
		{
			schemaVersion: 1,
			seq: 2,
			at: at(1),
			event: {
				kind: 'message.delta',
				role: 'thought',
				messageId: 't',
				content: { kind: 'text', text: 'a' },
			},
		},
		{
			schemaVersion: 1,
			seq: 3,
			at: at(9),
			event: {
				kind: 'message.delta',
				role: 'thought',
				messageId: 't',
				content: { kind: 'text', text: 'b' },
			},
		},
		{
			schemaVersion: 1,
			seq: 4,
			at: at(10),
			event: {
				kind: 'message.delta',
				role: 'thought',
				messageId: 'u',
				content: { kind: 'text', text: 'c' },
			},
		},
	]).filter((row) => row.kind === 'message' && row.role === 'thought');
	expect(rows.map((row) => (row.kind === 'message' ? [row.startedAt, row.endedAt] : null))).toEqual(
		[
			[Date.parse(at(1)), Date.parse(at(9))],
			[Date.parse(at(10)), undefined],
		]
	);
});
it("spec/agents-and-providers#sign-in-recovery: a sign-in failure folds the CLI text that was its turn's only output into the card", () => {
	const cli = 'Failed to authenticate: OAuth session expired and could not be refreshed';
	const failed = activityRows(
		records([
			{ kind: 'turn.started', text: 'Add a test' },
			{
				kind: 'message.delta',
				role: 'assistant',
				messageId: 'm',
				content: { kind: 'text', text: cli },
			},
			{ kind: 'session.failed', message: 'Authentication required', reason: 'auth' },
		])
	);
	expect(failed.map((row) => row.kind)).toEqual(['message', 'event']);
	expect(failed.at(-1)).toMatchObject({ kind: 'event', detail: cli });
	// Any other output keeps the message; another failure never folds.
	const worked = activityRows(
		records([
			{ kind: 'turn.started', text: 'x' },
			{ kind: 'tool.changed', patch: { id: 't', title: 'Read' } },
			{
				kind: 'message.delta',
				role: 'assistant',
				messageId: 'm',
				content: { kind: 'text', text: cli },
			},
			{ kind: 'session.failed', message: 'Authentication required', reason: 'auth' },
		])
	);
	expect(
		worked.filter((row) => row.kind === 'message').map((row) => row.kind === 'message' && row.text)
	).toEqual(['x', cli]);
	expect(worked.at(-1)).not.toHaveProperty('detail');
	const plain = activityRows(
		records([
			{ kind: 'turn.started', text: 'x' },
			{
				kind: 'message.delta',
				role: 'assistant',
				messageId: 'm',
				content: { kind: 'text', text: 'Oops' },
			},
			{ kind: 'session.failed', message: 'Boom' },
		])
	);
	expect(plain.map((row) => row.kind)).toEqual(['message', 'message', 'event']);
	expect(isSessionEvent({ kind: 'session.failed', message: 'm', reason: 'auth' })).toBe(true);
	expect(isSessionEvent({ kind: 'session.failed', message: 'm', reason: 'network' })).toBe(false);
});
// spec/agents-and-providers#context-compacted
it('validates a context compaction and keeps it as one event row of its turn', () => {
	expect(isSessionEvent({ kind: 'context.compacted', before: 940000, after: 62000 })).toBe(true);
	expect(isSessionEvent({ kind: 'context.compacted', before: 300000, after: null })).toBe(true);
	for (const bad of [
		{ kind: 'context.compacted', before: -1, after: null },
		{ kind: 'context.compacted', before: 1.5, after: null },
		{ kind: 'context.compacted', before: null },
		{ kind: 'context.compacted', before: '940k', after: null },
	])
		expect(isSessionEvent(bad)).toBe(false);
	const rows = activityRows(
		records([
			{ kind: 'turn.started', text: 'go' },
			{ kind: 'context.compacted', before: 940000, after: 62000 },
			{ kind: 'turn.completed', reason: 'end_turn' },
		])
	);
	expect(
		rows.filter((row) => row.kind === 'event' && row.record.event.kind === 'context.compacted')
	).toHaveLength(1);
});
// spec/chat-turns-plans-and-questions#hire-card: a hire of testers has no card, so its decided row stands where the card would have stood.
describe('the decided row of a hire the host decided itself', () => {
	const part = (id: string, title: string, role: string): AutoHirePart => ({
		id,
		title,
		role: role.toLowerCase(),
		roleName: role,
		prompt: 'Cover it.',
		zone: [`src/${id}.test.ts`],
		scopes: [],
		budget: { minutes: 40, tokens: 400_000 },
		estimate: { files: 1, lines: 12 },
	});
	const created = (taskId: string, name = 'Tester'): SessionEvent => ({
		kind: 'crew.worker.created',
		taskId,
		nodeId: `w-${taskId}`,
		name,
		title: `Part of ${taskId}`,
	});
	const committed = (reason: 'hire' | 'accept'): SessionEvent => ({
		kind: 'crew.lead.committed',
		reason,
		commits: [{ scope: '.', sha: reason === 'hire' ? 'a1' : 'b2' }],
	});
	/** A tester hire as the host journals it: no request before it, the hire inside. */
	const byHost = (id: string, workers: string[], approved = true): SessionEvent => {
		const parts = (workers.length ? workers : ['none']).map((taskId) =>
			part(`${id}-${taskId}`, `Tests of ${taskId}`, 'Tester')
		);
		return {
			kind: 'crew.hire.resolved',
			id,
			approved,
			parts: null,
			hired: workers.map((taskId) => ({
				partId: `${id}-${taskId}`,
				taskId,
				name: 'Tester',
				role: 'Tester',
			})),
			hire: { id, summary: 'The list needs tests.', parts },
		};
	};
	const said = (text: string): SessionEvent => ({
		kind: 'message.delta',
		role: 'assistant',
		messageId: text,
		content: { kind: 'text', text },
	});
	/** Each row as a word: a message by its text, a worker by its task, a commit by its reason, a decided hire by its id. */
	const order = (events: SessionEvent[]) =>
		activityRows(records(events)).map((row) => {
			if (row.kind === 'message') return row.text;
			if (row.kind !== 'event') return row.kind;
			const event = row.record.event;
			if (event.kind === 'crew.worker.created') return `worker ${event.taskId}`;
			if (event.kind === 'crew.lead.committed') return `commit ${event.reason}`;
			if (event.kind === 'crew.hire.resolved') return `decided ${event.id}`;
			if (event.kind === 'crew.hire.requested') return `card ${event.hire.id}`;
			return event.kind;
		});
	it('stands before the commit for the hire and before its workers', () => {
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				committed('hire'),
				created('t1'),
				created('t2'),
				byHost('tests', ['t1', 't2']),
				said('Hired.'),
				{ kind: 'turn.completed', reason: 'end_turn' },
			])
		).toEqual([
			'Add the list',
			'decided tests',
			'commit hire',
			'worker t1',
			'worker t2',
			'Hired.',
			'turn.completed',
		]);
		// Nothing to commit before the hire: the row still leads its workers.
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				created('t1'),
				byHost('tests', ['t1']),
			])
		).toEqual(['Add the list', 'decided tests', 'worker t1']);
	});
	it('keeps its event and its row id: only the place changes', () => {
		const journal = records([
				{ kind: 'turn.started', text: 'Add the list' },
				committed('hire'),
				created('t1'),
				byHost('tests', ['t1']),
			]),
			rows = activityRows(journal);
		expect(rows.map((row) => row.id)).toEqual(['user-1', 'event-4', 'event-2', 'event-3']);
		expect(rows[1]).toMatchObject({ kind: 'event', record: journal[3] });
		expect(new Set(rows.map((row) => row.id)).size).toBe(rows.length);
	});
	it('leaves what came before its own start above it', () => {
		// A message of the turn.
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				said('The list is written.'),
				committed('hire'),
				created('t1'),
				byHost('tests', ['t1']),
			])
		).toEqual([
			'Add the list',
			'The list is written.',
			'decided tests',
			'commit hire',
			'worker t1',
		]);
		// A worker of another hire, with and without a commit of this hire after it.
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				created('other', 'Developer'),
				created('t1'),
				byHost('tests', ['t1']),
			])
		).toEqual(['Add the list', 'worker other', 'decided tests', 'worker t1']);
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				created('other', 'Developer'),
				committed('hire'),
				created('t1'),
				byHost('tests', ['t1']),
			])
		).toEqual(['Add the list', 'worker other', 'decided tests', 'commit hire', 'worker t1']);
		// The commit before an accept is not this hire's.
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				committed('accept'),
				created('t1'),
				byHost('tests', ['t1']),
			])
		).toEqual(['Add the list', 'commit accept', 'decided tests', 'worker t1']);
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				committed('accept'),
				committed('hire'),
				created('t1'),
				byHost('tests', ['t1']),
			])
		).toEqual(['Add the list', 'commit accept', 'decided tests', 'commit hire', 'worker t1']);
	});
	it('two tester hires in a row each lead their own start', () => {
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				committed('hire'),
				created('t1'),
				byHost('first', ['t1']),
				committed('hire'),
				created('t2'),
				byHost('second', ['t2']),
				created('t3'),
				byHost('third', ['t3']),
			])
		).toEqual([
			'Add the list',
			'decided first',
			'commit hire',
			'worker t1',
			'decided second',
			'commit hire',
			'worker t2',
			'decided third',
			'worker t3',
		]);
	});
	it('an ordinary decided row is not moved: its card already holds the place', () => {
		const hire = {
			id: 'api',
			summary: 'The API is apart.',
			parts: [part('p1', 'API', 'Developer')],
		};
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				{ kind: 'crew.hire.requested', hire },
				committed('hire'),
				created('d1', 'Developer'),
				{
					kind: 'crew.hire.resolved',
					id: 'api',
					approved: true,
					parts: null,
					hired: [{ partId: 'p1', taskId: 'd1', name: 'Developer', role: 'Developer' }],
				},
			])
		).toEqual(['Add the list', 'card api', 'commit hire', 'worker d1', 'decided api']);
		// A tester hire right after it stops at the ordinary hire's rows.
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				{ kind: 'crew.hire.requested', hire },
				committed('hire'),
				created('d1', 'Developer'),
				{
					kind: 'crew.hire.resolved',
					id: 'api',
					approved: true,
					parts: null,
					hired: [{ partId: 'p1', taskId: 'd1', name: 'Developer', role: 'Developer' }],
				},
				created('t1'),
				byHost('tests', ['t1']),
			])
		).toEqual([
			'Add the list',
			'card api',
			'commit hire',
			'worker d1',
			'decided api',
			'decided tests',
			'worker t1',
		]);
	});
	it('a tester hire that started nobody stays in journal order', () => {
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				said('The list is written.'),
				created('other', 'Developer'),
				byHost('tests', [], false),
				said('The tester did not start.'),
			])
		).toEqual([
			'Add the list',
			'The list is written.',
			'worker other',
			'decided tests',
			'The tester did not start.',
		]);
	});
	// The commit for the hire is made before the workers start, so a hire that then started nobody has it right before its row.
	it('a tester hire that started nobody still stands before the commit made for it', () => {
		expect(
			order([
				{ kind: 'turn.started', text: 'Add the list' },
				committed('hire'),
				byHost('tests', [], false),
			])
		).toEqual(['Add the list', 'decided tests', 'commit hire']);
	});
});
