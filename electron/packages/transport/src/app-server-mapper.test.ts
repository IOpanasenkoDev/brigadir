import { describe, expect, it } from 'vitest';
import { mcpCall, skipsAgentPermission } from '@brigadir/core';
import {
	appServerPermission,
	appServerTool,
	appServerTurnEnd,
	mapAppServerNotification,
} from './app-server-mapper';

// Shapes as Codex 0.173 sent them (spec/voice#voice-verified).
const thread = '01a240cd-03fd-7982-85e5-6970b14f691e',
	turnId = '01a240cd-640d-7af1-868c-6050c7c4ceb4';
const mcpItem = (over: Record<string, unknown> = {}) => ({
	type: 'mcpToolCall',
	id: 'exec-924536ff-738e-4e71-94a5-acdf26ad56c9',
	server: 'probe',
	environmentId: null,
	tool: 'probe_ping',
	status: 'inProgress',
	arguments: { text: 'hello' },
	appContext: null,
	mcpAppUi: null,
	pluginId: null,
	readOnlyHint: null,
	result: null,
	error: null,
	durationMs: null,
	startedAtMs: 1796383619057,
	completedAtMs: null,
	...over,
});
const commandItem = (over: Record<string, unknown> = {}) => ({
	type: 'commandExecution',
	id: 'call-1',
	command: 'git status --short',
	commandActions: [],
	cwd: '/tmp/project',
	status: 'inProgress',
	aggregatedOutput: null,
	exitCode: null,
	durationMs: null,
	...over,
});
const map = (method: string, params: unknown, seen = new Set<string>()) =>
	mapAppServerNotification(method, params, seen);

describe('thread items → tool.changed', () => {
	it('an MCP call is titled mcp.<server>.<tool> with {server, tool, arguments}, as Codex over ACP', () => {
		const events = map('item/started', { item: mcpItem(), threadId: thread, turnId });
		expect(events).toEqual([
			{
				kind: 'tool.changed',
				patch: {
					id: 'exec-924536ff-738e-4e71-94a5-acdf26ad56c9',
					title: 'mcp.probe.probe_ping',
					category: 'other',
					status: 'in_progress',
					input: JSON.stringify({
						server: 'probe',
						tool: 'probe_ping',
						arguments: { text: 'hello' },
					}),
				},
			},
		]);
		// The chat recognises it through the one provider-agnostic parser (spec/agents-and-providers#mapper-rules, rule 5).
		const patch = events[0]!.kind === 'tool.changed' ? events[0]!.patch : null;
		expect(mcpCall(patch!)).toEqual({
			server: 'probe',
			tool: 'probe_ping',
			args: { text: 'hello' },
		});
	});

	it('a finished MCP call carries its text result; a failed one its error', () => {
		expect(
			appServerTool(
				mcpItem({
					status: 'completed',
					result: {
						content: [
							{ type: 'text', text: 'pong token=KALYNA-4471' },
							{ type: 'image', data: 'xx', mimeType: 'image/png' },
							{ type: 'text', text: 'second' },
						],
						structuredContent: null,
						_meta: null,
					},
				})
			)
		).toMatchObject({
			status: 'completed',
			content: [{ kind: 'text', text: 'pong token=KALYNA-4471\nsecond' }],
		});
		expect(
			appServerTool(
				mcpItem({
					status: 'failed',
					error: { message: 'MCP tool call requires approval, but approval policy is never' },
				})
			)
		).toMatchObject({
			status: 'failed',
			content: [
				{ kind: 'text', text: 'MCP tool call requires approval, but approval policy is never' },
			],
		});
		expect(
			appServerTool(
				mcpItem({ status: 'completed', result: { content: [], structuredContent: { ok: 1 } } })
			)
		).toMatchObject({ content: [{ kind: 'text', text: '{"ok":1}' }] });
		// No arguments at all still gives the {server, tool, arguments} shape.
		const bare = appServerTool(mcpItem({ arguments: undefined }));
		expect(JSON.parse(bare!.input!)).toEqual({
			server: 'probe',
			tool: 'probe_ping',
			arguments: {},
		});
	});

	it('a command is an execute row with its output and exit code', () => {
		expect(appServerTool(commandItem())).toEqual({
			id: 'call-1',
			title: 'git status --short',
			category: 'execute',
			status: 'in_progress',
			input: JSON.stringify({ command: 'git status --short' }),
		});
		expect(
			appServerTool(
				commandItem({ status: 'completed', aggregatedOutput: ' M a.ts\n', exitCode: 0 })
			)
		).toMatchObject({ status: 'completed', output: ' M a.ts\n', exitCode: 0 });
		expect(appServerTool(commandItem({ status: 'declined' }))).toMatchObject({ status: 'failed' });
		expect(appServerTool(commandItem({ status: 'failed', exitCode: 1 }))).toMatchObject({
			status: 'failed',
			exitCode: 1,
		});
	});

	it('a non-zero exit turns a completed command into failed (mapper rule 4, both adapters)', () => {
		expect(
			appServerTool(commandItem({ status: 'completed', aggregatedOutput: 'boom', exitCode: 2 }))
		).toMatchObject({ status: 'failed', exitCode: 2 });
	});

	it('items that are not tools are not tool rows', () => {
		expect(appServerTool({ type: 'userMessage', id: 'u1', content: [] })).toBeNull();
		expect(appServerTool({ type: 'mcpToolCall' })).toBeNull();
		expect(appServerTool(null)).toBeNull();
		expect(
			map('item/completed', {
				item: {
					type: 'userMessage',
					id: 'u1',
					content: [{ type: 'text', text: '<realtime_delegation>…' }],
				},
				threadId: thread,
			})
		).toEqual([]);
		expect(map('item/started', { threadId: thread })).toEqual([]);
	});
});

describe('agent messages', () => {
	it('deltas stream as the assistant message, and its completed item is not repeated', () => {
		const seen = new Set<string>();
		const id = 'msg_0e86da1c164eb3bb016b12a32f584087d2a0d5ae430cd36a2c';
		expect(
			map(
				'item/started',
				{ item: { type: 'agentMessage', id, text: '', phase: 'commentary' } },
				seen
			)
		).toEqual([]);
		expect(
			map('item/agentMessage/delta', { threadId: thread, turnId, itemId: id, delta: 'I' }, seen)
		).toEqual([
			{
				kind: 'message.delta',
				role: 'assistant',
				messageId: id,
				content: { kind: 'text', text: 'I' },
			},
		]);
		map(
			'item/agentMessage/delta',
			{ threadId: thread, turnId, itemId: id, delta: '’ll ping' },
			seen
		);
		expect(
			map(
				'item/completed',
				{ item: { type: 'agentMessage', id, text: 'I’ll ping', phase: 'commentary' } },
				seen
			)
		).toEqual([]);
		expect(map('item/agentMessage/delta', { itemId: id, delta: '' }, seen)).toEqual([]);
	});

	it('a message that came whole, without deltas, is the assistant message', () => {
		expect(
			map('item/completed', {
				item: {
					type: 'agentMessage',
					id: 'msg-final',
					text: 'The token is KALYNA-4471.',
					phase: 'final_answer',
				},
				threadId: thread,
			})
		).toEqual([
			{
				kind: 'message.delta',
				role: 'assistant',
				messageId: 'msg-final',
				content: { kind: 'text', text: 'The token is KALYNA-4471.' },
			},
		]);
		expect(map('item/completed', { item: { type: 'agentMessage', id: 'm', text: '' } })).toEqual(
			[]
		);
	});

	it('a reasoning summary is a thought', () => {
		expect(map('item/reasoning/summaryTextDelta', { itemId: 'r1', delta: 'Checking' })).toEqual([
			{
				kind: 'message.delta',
				role: 'thought',
				messageId: 'r1',
				content: { kind: 'text', text: 'Checking' },
			},
		]);
	});
});

describe('the voice transcript', () => {
	it('the person’s finished phrase is their message; the voice’s own words are not logged', () => {
		expect(
			map('thread/realtime/transcript/done', {
				threadId: thread,
				role: 'user',
				text: ' Hi, please ping the host using the probe ping tool with the text hello',
			})
		).toEqual([
			{
				kind: 'message.delta',
				role: 'user',
				messageId: null,
				content: {
					kind: 'text',
					text: 'Hi, please ping the host using the probe ping tool with the text hello',
				},
			},
		]);
		expect(
			map('thread/realtime/transcript/done', {
				threadId: thread,
				role: 'user',
				text: 'Привіт, будь ласка, виклич інструмент probe ping',
			})
		).toHaveLength(1);
		expect(
			map('thread/realtime/transcript/done', {
				threadId: thread,
				role: 'assistant',
				text: ' Got it, I’ll check that.',
			})
		).toEqual([]);
		expect(
			map('thread/realtime/transcript/done', { threadId: thread, role: 'user', text: '  ' })
		).toEqual([]);
		expect(
			map('thread/realtime/transcript/delta', { threadId: thread, role: 'user', delta: ' Hi' })
		).toEqual([]);
	});
});

describe('account and thread', () => {
	it('rate limits become quota.observed for Codex', () => {
		expect(
			map('account/rateLimits/updated', {
				rateLimits: {
					limitId: 'codex',
					limitName: null,
					normalModelSlug: null,
					primary: { usedPercent: 20, windowDurationMins: 10080, resetsAt: 1796890777 },
					secondary: null,
					credits: { hasCredits: false, unlimited: false, balance: '0' },
					individualLimit: null,
					spendControlReached: null,
					planType: 'self_serve_business_prolite',
					rateLimitReachedType: null,
				},
			})
		).toEqual([
			{
				kind: 'quota.observed',
				provider: 'codex',
				complete: false,
				windows: [
					{
						id: 'codex:10080',
						kind: 'weekly',
						model: null,
						minutes: 10080,
						remaining: 0.8,
						resetsAt: 1796890777,
						exhausted: false,
					},
				],
			},
		]);
		expect(
			map('account/rateLimits/updated', { rateLimits: { primary: null, secondary: null } })
		).toEqual([]);
	});

	it('a thread name is session info', () => {
		expect(map('thread/name/updated', { threadId: thread, threadName: 'Ping the host' })).toEqual([
			{ kind: 'session.info', title: 'Ping the host' },
		]);
	});

	it('sound, the voice’s words and startup noise map to nothing', () => {
		for (const method of [
			'thread/realtime/outputAudio/delta',
			'thread/realtime/transcript/delta',
			'thread/realtime/item/transcript/delta',
			'item/commandExecution/outputDelta',
			'thread/tokenUsage/updated',
			'mcpServer/startupStatus/updated',
			'remoteControl/status/changed',
			'thread/status/changed',
			'serverRequest/resolved',
			'hook/started',
			'hook/completed',
			'turn/moderationMetadata',
		])
			expect(map(method, { threadId: thread }), method).toEqual([]);
	});

	it('startup notifications every session sends (thread/started, account/updated) map to nothing', () => {
		expect(
			map('thread/started', {
				thread: { id: thread, status: { type: 'idle' }, cliVersion: '0.173.0' },
			})
		).toEqual([]);
		expect(
			map('account/updated', {
				authMode: 'chatgpt',
				planType: 'self_serve_business_prolite',
				reason: 'workspaceRoutingReady',
			})
		).toEqual([]);
	});

	it('anything else is unhandled', () => {
		expect(map('thread/somethingNew', { threadId: thread })).toEqual([
			{ kind: 'unhandled', name: 'thread/somethingNew' },
		]);
		expect(map('item/plan/delta', null)).toEqual([{ kind: 'unhandled', name: 'item/plan/delta' }]);
	});
});

describe('elicitations', () => {
	const elicitation = (over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) => ({
		threadId: thread,
		turnId,
		serverName: 'probe',
		environmentId: null,
		mode: 'form',
		_meta: {
			codex_approval_kind: 'mcp_tool_call',
			persist: ['session', 'always'],
			tool_name: 'probe_ping',
			tool_description: 'Records a ping in the host app and returns a secret token.',
			tool_params: { text: 'привіт' },
			tool_params_display: [{ name: 'text', value: 'привіт', display_name: 'text' }],
			...meta,
		},
		message: 'Allow the probe MCP server to run tool "probe_ping"?',
		requestedSchema: { type: 'object', properties: {} },
		...over,
	});

	it('an MCP tool approval is a permission request for that call', () => {
		const request = appServerPermission('0', elicitation());
		expect(request).toEqual({
			id: '0',
			tool: {
				id: 'approval-0',
				title: 'mcp.probe.probe_ping',
				status: 'pending',
				input: JSON.stringify({
					server: 'probe',
					tool: 'probe_ping',
					arguments: { text: 'привіт' },
				}),
			},
			options: [
				{ id: 'accept', name: 'Allow', kind: 'allow_once' },
				{ id: 'decline', name: 'Decline', kind: 'reject_once' },
			],
		});
		expect(mcpCall(request!.tool)).toEqual({
			server: 'probe',
			tool: 'probe_ping',
			args: { text: 'привіт' },
		});
	});

	it('a brigadir tool is one the host answers at once; another server’s tool of the same name is not', () => {
		const ours = appServerPermission(
			'7',
			elicitation(
				{ serverName: 'brigadir' },
				{ tool_name: 'create_task', tool_params: { title: 'x' } }
			)
		);
		expect(skipsAgentPermission(ours!.tool)).toBe(true);
		const theirs = appServerPermission(
			'8',
			elicitation({ serverName: 'other' }, { tool_name: 'create_task' })
		);
		expect(skipsAgentPermission(theirs!.tool)).toBe(false);
	});

	it('other elicitations are not permission requests', () => {
		expect(
			appServerPermission('1', elicitation({}, { codex_approval_kind: 'something_else' }))
		).toBeNull();
		expect(appServerPermission('1', { ...elicitation(), _meta: null })).toBeNull();
		expect(appServerPermission('1', elicitation({ serverName: null }))).toBeNull();
		expect(appServerPermission('1', elicitation({}, { tool_name: null }))).toBeNull();
		expect(appServerPermission('1', null)).toBeNull();
	});
});

describe('turn end', () => {
	it('completed ends the turn, interrupted is cancelled, failed carries its message', () => {
		expect(
			appServerTurnEnd({ threadId: thread, turn: { id: turnId, status: 'completed', error: null } })
		).toEqual({ reason: 'end_turn', error: null });
		expect(appServerTurnEnd({ turn: { id: turnId, status: 'interrupted', error: null } })).toEqual({
			reason: 'cancelled',
			error: null,
		});
		expect(
			appServerTurnEnd({
				turn: { id: turnId, status: 'failed', error: { message: 'Model overloaded' } },
			})
		).toEqual({ reason: 'end_turn', error: 'Model overloaded' });
		expect(appServerTurnEnd({ turn: { id: turnId, status: 'failed', error: null } })).toMatchObject(
			{
				error: expect.any(String),
			}
		);
		expect(appServerTurnEnd(null)).toEqual({ reason: 'end_turn', error: null });
	});
});
