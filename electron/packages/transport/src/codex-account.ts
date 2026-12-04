import type { QuotaAccess, QuotaReading } from '@brigadir/core';
import type { AdapterCommand } from './adapter';
import { codexRateLimitReadings, planLabel } from './quota';
import { AppServerRpc } from './app-server-rpc';
export type CodexLimits = { windows: QuotaReading[]; plan: string | null; access: QuotaAccess };
/** spec/agents-and-providers#quota-sources: one `codex app-server` per app, used only to read account limits. The documented integration
 *  surface (learn.chatgpt.com/docs/app-server): newline-delimited JSON-RPC without the `jsonrpc` field.
 *  A read is one backend GET and never spends model tokens; turns never run in this process. */
export class CodexAccount {
	private constructor(private rpc: AppServerRpc) {}
	static async start(input: {
		command: AdapterCommand;
		env?: NodeJS.ProcessEnv;
		timeoutMs?: number;
	}): Promise<CodexAccount> {
		const account = new CodexAccount(
			new AppServerRpc(
				input.command,
				{
					request: () => Promise.reject(new Error('Brigadir reads limits only')),
				},
				{ env: input.env ?? process.env }
			)
		);
		try {
			await account.request(
				'initialize',
				{
					clientInfo: { name: 'brigadir', title: 'Brigadir', version: '0.0.0' },
					capabilities: null,
				},
				input.timeoutMs ?? 15_000
			);
			return account;
		} catch (error) {
			account.close();
			throw error;
		}
	}
	get closed() {
		return this.rpc.closed;
	}
	private request(method: string, params: unknown, timeoutMs = 15_000): Promise<unknown> {
		return this.rpc.request(method, params, timeoutMs);
	}
	/** Background reads skip reset-credit details; `supportsLunaReserve` stays off (TUI: not for passive readers). */
	async readLimits(): Promise<CodexLimits> {
		const account = (await this.request('account/read', { refreshToken: false })) as {
			account?: { type?: unknown; planType?: unknown } | null;
		} | null;
		const type = account?.account?.type,
			plan =
				typeof account?.account?.planType === 'string' ? planLabel(account.account.planType) : null;
		if (type === 'apiKey') return { windows: [], plan: null, access: 'api-key' };
		const result = (await this.request('account/rateLimits/read', {
			excludeResetCreditDetails: true,
		})) as { rateLimits?: { planType?: unknown } } | null;
		const planType =
			typeof result?.rateLimits?.planType === 'string'
				? planLabel(result.rateLimits.planType)
				: plan;
		return {
			windows: codexRateLimitReadings(result?.rateLimits),
			plan: planType,
			access: type === 'chatgpt' ? 'subscription' : 'unknown',
		};
	}
	close() {
		this.rpc.close();
	}
}
