import { isRecord, type AgentEvent, type PermissionRequest, type ToolPatch } from '@brigadir/core';
import { codexRateLimitReadings } from './quota';
/**
 * spec/voice#voice-transport: `codex app-server` notifications in Brigadir's own words. Nothing of the app-server's types leaves this
 * package (rule 1): a thread item becomes a `ToolPatch` in the spelling `mapper.ts` gives Codex over ACP (`mcp.<server>.<tool>` with
 * `{server, tool, arguments}`), so the chat reads both the same way.
 */
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const toolStatus = (status: unknown): string =>
	status === 'completed'
		? 'completed'
		: status === 'failed' || status === 'declined'
			? 'failed'
			: 'in_progress';
/** Text blocks of an MCP result, joined; anything else as JSON. */
function mcpResultText(result: unknown): string | null {
	if (!isRecord(result)) return null;
	const content = Array.isArray(result.content) ? result.content : [];
	const texts = content.flatMap((block) =>
		isRecord(block) && block.type === 'text' && typeof block.text === 'string' ? [block.text] : []
	);
	if (texts.length) return texts.join('\n');
	if (result.structuredContent !== undefined) return JSON.stringify(result.structuredContent);
	return null;
}
/** A thread item as a tool row, or null for an item that is not a tool. */
export function appServerTool(item: unknown): ToolPatch | null {
	if (!isRecord(item) || typeof item.id !== 'string') return null;
	if (item.type === 'mcpToolCall') {
		const server = str(item.server) ?? '',
			tool = str(item.tool) ?? '';
		const error = isRecord(item.error) ? str(item.error.message) : null,
			output = error ?? mcpResultText(item.result);
		return {
			id: item.id,
			title: `mcp.${server}.${tool}`,
			category: 'other',
			status: toolStatus(item.status),
			input: JSON.stringify({ server, tool, arguments: item.arguments ?? {} }),
			...(output !== null ? { content: [{ kind: 'text', text: output }] } : {}),
		};
	}
	if (item.type === 'commandExecution') {
		const command = str(item.command) ?? '';
		return {
			id: item.id,
			title: command,
			category: 'execute',
			// spec/agents-and-providers#mapper-rules: a command that exits non-zero failed.
			status:
				typeof item.exitCode === 'number' && item.exitCode !== 0 && item.status === 'completed'
					? 'failed'
					: toolStatus(item.status),
			input: JSON.stringify({ command }),
			...(typeof item.aggregatedOutput === 'string' ? { output: item.aggregatedOutput } : {}),
			...(typeof item.exitCode === 'number' ? { exitCode: item.exitCode } : {}),
		};
	}
	return null;
}
/** spec/voice#voice-transport: an MCP tool's approval (`_meta.codex_approval_kind: "mcp_tool_call"`) as a permission request; null for any
 *  other elicitation, which Brigadir declines. */
export function appServerPermission(id: string, params: unknown): PermissionRequest | null {
	if (!isRecord(params) || !isRecord(params._meta)) return null;
	const meta = params._meta;
	if (meta.codex_approval_kind !== 'mcp_tool_call') return null;
	const server = str(params.serverName) ?? '',
		tool = str(meta.tool_name) ?? '';
	if (!server || !tool) return null;
	return {
		id,
		tool: {
			id: `approval-${id}`,
			title: `mcp.${server}.${tool}`,
			status: 'pending',
			input: JSON.stringify({ server, tool, arguments: meta.tool_params ?? {} }),
		},
		options: [
			{ id: 'accept', name: 'Allow', kind: 'allow_once' },
			{ id: 'decline', name: 'Decline', kind: 'reject_once' },
		],
	};
}
/** What a turn's end says; `error` — the message of a failed turn. */
export function appServerTurnEnd(params: unknown): { reason: string; error: string | null } {
	const turn = isRecord(params) && isRecord(params.turn) ? params.turn : {};
	const error = isRecord(turn.error) ? (str(turn.error.message) ?? 'The turn failed') : null;
	return turn.status === 'interrupted'
		? { reason: 'cancelled', error: null }
		: turn.status === 'failed'
			? { reason: 'end_turn', error: error ?? 'The turn failed' }
			: { reason: 'end_turn', error: null };
}
/** Notifications that carry nothing the chat keeps: sound, the voice's own words, startup noise. Not even `unhandled`. */
const quiet = new Set([
	'thread/realtime/outputAudio/delta',
	'thread/realtime/transcript/delta',
	'thread/realtime/item/transcript/delta',
	'item/commandExecution/outputDelta',
	'item/reasoning/summaryPartAdded',
	'item/reasoning/textDelta',
	'thread/tokenUsage/updated',
	'mcpServer/startupStatus/updated',
	'remoteControl/status/changed',
	'thread/status/changed',
	'serverRequest/resolved',
	'hook/started',
	'hook/completed',
	'turn/moderationMetadata',
	'thread/started',
	'thread/readState/changed',
	'account/updated',
	'thread/realtime/itemAdded',
	'thread/realtime/item/started',
	'thread/realtime/item/completed',
]);
/**
 * Maps one notification. Turn starts and ends, the realtime lifecycle and the SDP answer are the client's own business
 * (`CodexAppServer`), so they come back as null here; `seen` holds the agent messages that streamed deltas.
 */
export function mapAppServerNotification(
	method: string,
	params: unknown,
	seen: Set<string>
): AgentEvent[] {
	const p = isRecord(params) ? params : {};
	switch (method) {
		case 'item/agentMessage/delta': {
			const id = str(p.itemId),
				delta = str(p.delta);
			if (!delta) return [];
			if (id) seen.add(id);
			return [
				{
					kind: 'message.delta',
					role: 'assistant',
					messageId: id,
					content: { kind: 'text', text: delta },
				},
			];
		}
		case 'item/reasoning/summaryTextDelta': {
			const delta = str(p.delta);
			return delta
				? [
						{
							kind: 'message.delta',
							role: 'thought',
							messageId: str(p.itemId),
							content: { kind: 'text', text: delta },
						},
					]
				: [];
		}
		case 'item/started':
		case 'item/completed': {
			const item = isRecord(p.item) ? p.item : null;
			if (!item) return [];
			const tool = appServerTool(item);
			if (tool) return [{ kind: 'tool.changed', patch: tool }];
			// An answer that came whole, without deltas.
			if (
				method === 'item/completed' &&
				item.type === 'agentMessage' &&
				typeof item.id === 'string' &&
				!seen.has(item.id) &&
				typeof item.text === 'string' &&
				item.text
			)
				return [
					{
						kind: 'message.delta',
						role: 'assistant',
						messageId: item.id,
						content: { kind: 'text', text: item.text },
					},
				];
			return [];
		}
		case 'thread/realtime/transcript/done': {
			// spec/voice#voice-session: the person's phrase, once it is heard to the end; what the voice says is not logged.
			const text = str(p.text)?.trim();
			return p.role === 'user' && text
				? [
						{
							kind: 'message.delta',
							role: 'user',
							messageId: null,
							content: { kind: 'text', text },
						},
					]
				: [];
		}
		case 'account/rateLimits/updated': {
			const windows = codexRateLimitReadings(p.rateLimits);
			return windows.length
				? [{ kind: 'quota.observed', provider: 'codex', windows, complete: false }]
				: [];
		}
		case 'thread/name/updated': {
			const title = str(p.threadName) ?? str(p.name);
			return title ? [{ kind: 'session.info', title }] : [];
		}
		default:
			return quiet.has(method) ? [] : [{ kind: 'unhandled', name: method }];
	}
}
