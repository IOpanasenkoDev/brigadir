import { afterEach, describe, expect, it } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SessionStore } from '@brigadir/persistence';
import {
	builtinAgentTemplates,
	crewPalette,
	isSessionEvent,
	pendingInputs,
	resolveCrew,
	templateLookup,
	type AgentTask,
	type AutoHire,
	type AutoTask,
	type CrewSpecAgent,
	type CrewTemplate,
	type CrewWorkerRecord,
	type EventRecord,
	type SessionEvent,
} from '@brigadir/core';
import { Snapshots, readChanges } from '@brigadir/git';
import { mcpTools } from './mcp';
import { AutoCrewHost, partUsage, uniqueName } from './auto-crew';
import { readCrewContext, sessionBrief, type CrewContext } from './crew';

const run = promisify(execFile);
const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
	for (const fn of cleanup.splice(0).reverse()) await fn();
});
const git = (cwd: string, ...args: string[]) =>
	run('git', args, {
		cwd,
		env: {
			...process.env,
			GIT_AUTHOR_NAME: 'T',
			GIT_AUTHOR_EMAIL: 't@x',
			GIT_COMMITTER_NAME: 'T',
			GIT_COMMITTER_EMAIL: 't@x',
		},
	}).then((result) => result.stdout.trim());
const roles = () =>
	crewPalette(
		builtinAgentTemplates,
		{ lookup: templateLookup([...builtinAgentTemplates]), defaultProvider: 'claude' },
		[]
	).templates;
/** Workers are tasks in the store here: the launch path (worktrees, hosts) is the named crew's and has its own tests. */
class TestAutoHost extends AutoCrewHost {
	spawned: string[] = [];
	/** Fails the spawn of this many workers from now on (a crash in the middle of a hire). */
	failSpawns = 0;
	failAfter = Infinity;
	commands: unknown[] = [];
	linked = false;
	protected override link(key: Parameters<AutoCrewHost['link']>[0]) {
		if (!this.linked) return Promise.resolve(null);
		void key;
		return Promise.resolve({
			peer: {
				request: async (_method: string, params: unknown) => {
					this.commands.push(params);
					return null;
				},
			},
		} as never);
	}
	protected override async spawnWorkerTask(
		agent: CrewSpecAgent,
		title: string,
		prompt: string,
		_scopes: string[] = [],
		_selfReviewer = false,
		extra: Partial<CrewWorkerRecord> = {}
	): Promise<CrewWorkerRecord> {
		if (this.spawned.length >= this.failAfter) throw new Error('crashed');
		const store = this.deps.store;
		let task = await store.createTask(
			this.deps.key.projectId,
			prompt,
			agent.provider,
			'gui',
			title
		);
		task = await store.updateTask(task, {
			title,
			crewTaskId: this.deps.key.id,
			crewNodeId: agent.id,
			parentTaskId: this.deps.key.id,
		});
		const record: CrewWorkerRecord = {
			taskId: task.id,
			nodeId: agent.id,
			name: agent.name,
			title,
			createdAt: new Date().toISOString(),
			planPartId: null,
			...extra,
		};
		this.workers.push(record);
		await this.saveWorkers();
		this.spawned.push(task.id);
		return record;
	}
}
async function setup(
	options: {
		worktree?: boolean;
		app?: (method: string, params: unknown) => Promise<unknown> | null;
		/** spec/crew#auto-move: the host's hold; the test runs the work itself. */
		workspace?: boolean;
		/** What the project folder holds before the task starts (its dirty state). */
		before?: (repo: string) => Promise<void>;
	} = {}
) {
	const root = await mkdtemp(join(tmpdir(), 'brigadir-auto-'));
	cleanup.push(() => rm(root, { recursive: true, force: true }));
	const repo = join(root, 'repo');
	await mkdir(join(repo, 'apps', 'api'), { recursive: true });
	await mkdir(join(repo, 'packages', 'types'), { recursive: true });
	await writeFile(join(repo, 'README.md'), 'hello\n');
	await writeFile(join(repo, 'apps', 'api', 'clients.ts'), 'export const clients = [];\n');
	await git(repo, 'init', '-q', '-b', 'main');
	await git(repo, 'add', '-A');
	await git(repo, 'commit', '-q', '-m', 'init');
	const store = await SessionStore.at(join(root, 'data')),
		project = await store.addProject(repo);
	const auto: AutoTask = { roles: roles(), budget: { minutes: 40, tokens: 400_000 } };
	let task = await store.createTask(project.id, 'Client details', 'claude');
	task = await store.updateTask(task, { auto });
	await options.before?.(repo);
	const snapshots = await Snapshots.open(store, task);
	await snapshots.capture('baseline');
	const events: SessionEvent[] = [],
		prompts: { text: string; marker: unknown }[] = [],
		droppedQuestions: string[] = [],
		restarted: string[][] = [];
	const records = (): EventRecord[] =>
		events.map((event, seq) => ({ schemaVersion: 1, seq, at: new Date().toISOString(), event }));
	const context = (await readCrewContext(store, task))!;
	context.worktree = options.worktree ?? true;
	const holds: Parameters<
		NonNullable<ConstructorParameters<typeof AutoCrewHost>[0]['workspace']>['hold']
	>[0][] = [];
	const make = (worktree = context.worktree) =>
		new TestAutoHost({
			store,
			key: task,
			context: { ...context, worktree, spec: structuredClone(context.spec) } as CrewContext,
			services: {
				dataDir: store.root,
				mcpEntry: resolve('apps/desktop/out/services/mcp-relay'),
				runtime: process.execPath,
				// The commit message generator fails at once and the message falls back to the task title.
				adapter: { command: process.execPath, args: ['-e', 'process.exit(1)'] },
			},
			emit: async (event) => {
				events.push(event);
			},
			prompt: async (text, marker) => {
				prompts.push({ text, marker });
			},
			records,
			parent: () => null,
			dropQuestion: async (id) => {
				droppedQuestions.push(id);
			},
			app: options.app ?? (() => null),
			...(options.workspace
				? {
						workspace: {
							hold: (work) => {
								holds.push(work);
							},
							sessionId: () => null,
							restartCommands: async (commands) => {
								restarted.push(commands.map((item) => item.id));
								return commands.map((item) => item.id);
							},
						},
					}
				: {}),
		});
	const host = make();
	cleanup.push(() => host.stop());
	return {
		root,
		repo,
		store,
		task,
		project,
		host,
		make,
		events,
		prompts,
		records,
		snapshots,
		holds,
		droppedQuestions,
		restarted,
	};
}
const until = async <T>(read: () => T | undefined, timeout = 5000): Promise<T> => {
	const end = Date.now() + timeout;
	for (;;) {
		const value = read();
		if (value !== undefined) return value;
		if (Date.now() > end) throw new Error('timed out');
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
};
const hireInput = {
	summary: 'Two endpoints, the screen and strings.',
	parts: [
		{
			title: 'API endpoints',
			role: 'Developer',
			zone: ['apps/api/**'],
			lines: 300,
			files: 4,
			prompt: 'Add the endpoints.',
		},
		{
			title: 'Details screen',
			role: 'Developer',
			zone: ['apps/mobile/**'],
			lines: 500,
			files: 6,
			prompt: 'Build the screen.',
			minutes: 50,
			tokens: 500_000,
		},
		{
			title: 'Client types',
			role: 'Developer',
			zone: ['apps/api/types.ts'],
			lines: 120,
			prompt: 'Types.',
		},
		{
			title: 'Strings',
			role: 'Developer',
			zone: ['apps/mobile-i18n/uk.json'],
			lines: 12,
			files: 1,
			prompt: 'Strings.',
		},
	],
};
const pendingHire = (events: SessionEvent[]) =>
	events.findLast(
		(event): event is Extract<SessionEvent, { kind: 'crew.hire.requested' }> =>
			event.kind === 'crew.hire.requested'
	)?.hire;
/** spec/crew#auto-tests: a part for the tester; small on purpose — the size gate does not read it. */
const testerPart = (patch: Record<string, unknown> = {}) => ({
	title: 'Client tests',
	role: 'Tester',
	zone: ['apps/api/clients.test.ts'],
	lines: 12,
	files: 1,
	prompt: 'Cover the clients list.',
	...patch,
});
const testerInput = { summary: 'Tests of the clients list.', parts: [testerPart()] };
type ResolvedHire = Extract<SessionEvent, { kind: 'crew.hire.resolved' }>;
const resolvedHires = (events: SessionEvent[]) =>
	events.filter((event): event is ResolvedHire => event.kind === 'crew.hire.resolved');
const carded = (events: SessionEvent[]) =>
	events.some((event) => event.kind === 'crew.hire.requested');
const hireDecisions = (prompts: { text: string; marker: unknown }[]) =>
	prompts.filter(
		(item) => (item.marker as { kind?: string } | undefined)?.kind === 'hire-decision'
	);

describe('spec/crew#auto-tools: the tool set of an Auto session', () => {
	const names = (role: Parameters<typeof mcpTools>[0]) =>
		(mcpTools(role).list.tools as { name: string }[]).map((tool) => tool.name);
	it('has the hire tools and the person’s tools from the first session, and no plan tools', () => {
		const auto = names('auto');
		expect(auto).toEqual(
			expect.arrayContaining([
				'hire_workers',
				'dismiss_worker',
				'request_model',
				'prompt_task',
				'accept_task',
				'read_report',
				'ask_user',
				'create_task',
			])
		);
		expect(auto).not.toContain('propose_plan');
		expect(auto).not.toContain('create_worker_task');
		expect(names('foreman')).not.toContain('hire_workers');
	});
	it('the same brief reaches Claude and Codex; Codex also gets the tools line', async () => {
		const { store, task } = await setup();
		const context = (await readCrewContext(store, {
			...task,
			launch: { isolation: 'worktree' } as NonNullable<AgentTask['launch']>,
		}))!;
		expect(context.role).toBe('auto');
		const tools = { browser: true, simulator: false, commands: false };
		const claude = sessionBrief(context, 'claude', { tools }),
			codex = sessionBrief(context, 'codex', { tools });
		for (const brief of [claude, codex]) {
			expect(brief).toContain('You do this task yourself');
			expect(brief).toContain('hire_workers');
			expect(brief).toContain('`Developer`');
			expect(brief).not.toContain('You do not write code yourself');
		}
		expect(claude).toContain('EnterPlanMode');
		expect(codex).toContain('This app gives you');
		const alone = (await readCrewContext(store, task))!;
		// spec/crew#auto-move: a task in the project's checkout hires too; an approved hire moves it into a worktree.
		const brief = sessionBrief(alone, 'claude', { tools });
		expect(brief).toContain('the host moves the task into a worktree of its own');
		expect(brief).toContain('How to hire');
	});
	it('a CLI task with auto stays one agent', async () => {
		const { store, task } = await setup();
		expect(await readCrewContext(store, { ...task, transport: 'terminal' })).toBeNull();
	});
});

describe('spec/crew#auto-hire', () => {
	it('shows the card with the refused parts and hires the rest after the agent’s edits are committed', async () => {
		const { repo, store, task, host, events, snapshots } = await setup();
		await writeFile(
			join(repo, 'packages', 'types', 'client.ts'),
			'export type Client = { id: string };\n'
		);
		await snapshots.capture('turn');
		const before = await readChanges(store, task);
		const call = host.tool('hire_workers', hireInput, new AbortController().signal);
		const hire = await until(() => pendingHire(events));
		expect(pendingInputs(host['deps'].records()).crewHire?.id).toBe(hire.id);
		expect(hire.parts.map((part) => part.refused?.code ?? null)).toEqual([
			null,
			null,
			'overlap',
			'small',
		]);
		expect(hire.parts[1]!.budget).toEqual({ minutes: 50, tokens: 500_000 });
		expect(host.spawned).toHaveLength(0);
		// The person changes the first part's role and budget.
		const edited = hire.parts.map((part, index) =>
			index === 0
				? {
						...part,
						role: 'senior-developer',
						roleName: 'Senior developer',
						budget: { minutes: 60, tokens: 600_000 },
					}
				: part
		);
		await host.decideHire({ id: hire.id, approved: true, parts: edited });
		const result = (await call) as {
			approved: boolean;
			hired: { worker: string; role: string; title: string }[];
			staysWithYou: { title: string }[];
		};
		expect(result.approved).toBe(true);
		expect(result.hired.map((item) => [item.worker, item.role, item.title])).toEqual([
			['Senior developer', 'Senior developer', 'API endpoints'],
			['Developer', 'Developer', 'Details screen'],
		]);
		expect(result.staysWithYou.map((item) => item.title)).toEqual(['Client types', 'Strings']);
		// spec/crew#auto-commit: the agent's file is in a commit of the task's branch, before the workers started.
		expect(await git(repo, 'status', '--porcelain')).toBe('');
		expect(await git(repo, 'log', '-1', '--format=%s')).toBe('Client details');
		const committed = events.findIndex((event) => event.kind === 'crew.lead.committed'),
			resolved = events.findIndex((event) => event.kind === 'crew.hire.resolved');
		expect(committed).toBeGreaterThan(-1);
		expect(committed).toBeLessThan(resolved);
		// The snapshot engine diffs trees: the task's changes are the same after the commit.
		await snapshots.capture('turn');
		const after = await readChanges(store, task);
		expect(after.files.map((file) => file.path)).toEqual(before.files.map((file) => file.path));
		const saved = await store.task(task);
		expect(saved.crew?.root.agents.map((node) => [node.name, node.zone])).toEqual([
			['Senior developer', ['apps/api/**']],
			['Developer', ['apps/mobile/**']],
		]);
		const head = await git(repo, 'rev-parse', 'HEAD');
		expect(host['workers'].map((worker) => [worker.budget, worker.hiredFrom])).toEqual([
			[{ minutes: 60, tokens: 600_000 }, { '': head }],
			[{ minutes: 50, tokens: 500_000 }, { '': head }],
		]);
		expect(pendingInputs(host['deps'].records()).crewHire).toBeNull();
	});
	it('a declined hire leaves the agent alone: nothing committed, no crew', async () => {
		const { repo, store, task, host, events } = await setup();
		await writeFile(join(repo, 'README.md'), 'changed\n');
		const call = host.tool('hire_workers', hireInput, new AbortController().signal);
		const hire = await until(() => pendingHire(events));
		await host.decideHire({ id: hire.id, approved: false, parts: null });
		expect(await call).toMatchObject({
			approved: false,
			note: expect.stringContaining('yourself'),
		});
		expect(await git(repo, 'status', '--porcelain')).not.toBe('');
		expect((await store.task(task)).crew).toBeUndefined();
		expect(host.spawned).toHaveLength(0);
	});
	it('no card when every part is refused', async () => {
		const { host, events } = await setup();
		const reply = await host.tool(
			'hire_workers',
			{ parts: [{ title: 'Tiny', role: 'Developer', zone: ['a.ts'], lines: 5, prompt: 'x' }] },
			new AbortController().signal
		);
		expect(reply).toMatchObject({ approved: false, refused: [{ title: 'Tiny' }] });
		expect(events.some((event) => event.kind === 'crew.hire.requested')).toBe(false);
	});
	it('the card survives a restart: the decision goes to the agent as a prompt', async () => {
		const { host, make, events, prompts } = await setup();
		void host.tool('hire_workers', hireInput, new AbortController().signal).catch(() => {});
		const hire = await until(() => pendingHire(events));
		await host.stop();
		const restarted = make();
		cleanup.push(() => restarted.stop());
		await restarted.decideHire({ id: hire.id, approved: true, parts: null });
		expect(restarted.spawned).toHaveLength(2);
		expect(prompts.at(-1)?.marker).toEqual({
			kind: 'hire-decision',
			hireId: hire.id,
			approved: true,
		});
		expect(prompts.at(-1)?.text).toContain('Details screen');
		await expect(
			restarted.decideHire({ id: hire.id, approved: true, parts: null })
		).rejects.toThrow('no longer pending');
	});
	it('a host that cannot move the task refuses a hire without a worktree', async () => {
		const { host } = await setup({ worktree: false });
		await expect(
			host.tool('hire_workers', hireInput, new AbortController().signal)
		).rejects.toThrow('Hiring needs a worktree');
	});
	it('refuses an unknown role and names the roles', async () => {
		const { host } = await setup();
		await expect(
			host.tool(
				'hire_workers',
				{ parts: [{ ...hireInput.parts[0], role: 'Astronaut' }] },
				new AbortController().signal
			)
		).rejects.toThrow(/Unknown role Astronaut.*Developer.*request_model/);
	});
});

describe('spec/crew#auto-dismiss, spec/crew#auto-budget, spec/crew#auto-guard', () => {
	async function hired() {
		const fixture = await setup();
		const call = fixture.host.tool('hire_workers', hireInput, new AbortController().signal);
		const hire = await until(() => pendingHire(fixture.events));
		await fixture.host.decideHire({ id: hire.id, approved: true, parts: null });
		await call;
		return fixture;
	}
	it('dismissing a worker keeps its task and refuses further prompts', async () => {
		const { host, store, task, events } = await hired();
		const worker = host['workers'][0]!;
		const reply = await host.tool(
			'dismiss_worker',
			{ taskId: worker.taskId },
			new AbortController().signal
		);
		expect(reply).toMatchObject({ dismissed: true });
		expect(worker).toMatchObject({ dismissReason: 'discarded', dismissedAt: expect.any(String) });
		expect(events.at(-1)).toMatchObject({
			kind: 'crew.worker.dismissed',
			reason: 'discarded',
			title: 'API endpoints',
		});
		expect((await store.task({ projectId: task.projectId, id: worker.taskId })).status).toBe(
			'completed'
		);
		await expect(
			host.tool(
				'prompt_task',
				{ taskId: worker.taskId, text: 'more' },
				new AbortController().signal
			)
		).rejects.toThrow('dismissed');
		await expect(
			host.tool('accept_task', { taskId: worker.taskId }, new AbortController().signal)
		).rejects.toThrow('dismissed');
		// The person's Dismiss on the other worker.
		await host.dismissWorker(host['workers'][1]!.taskId);
		expect(host['workers'][1]).toMatchObject({ dismissReason: 'person' });
		expect(host.settled()).toBe(true);
	});
	it('a part over its budget goes to the person once', async () => {
		const { host, store, task, events } = await hired();
		const worker = host['workers'][0]!,
			key = { projectId: task.projectId, id: worker.taskId };
		const writer = await store.writer(key);
		await writer.append({ kind: 'turn.started', text: 'go' });
		await writer.append({
			kind: 'turn.usage',
			input: 100_000,
			output: 20_000,
			cacheRead: 5_000_000,
			cacheWrite: 0,
		});
		await writer.close();
		await host.checkBudgets(Date.now());
		expect(worker.exceededAt).toBeUndefined();
		await host.checkBudgets(Date.now() + 41 * 60_000);
		expect(worker.exceededAt).toEqual(expect.any(String));
		const exceeded = events.filter((event) => event.kind === 'crew.budget.exceeded');
		expect(exceeded).toHaveLength(1);
		expect(exceeded[0]).toMatchObject({ taskId: worker.taskId, used: { tokens: 120_000 } });
		await host.checkBudgets(Date.now() + 90 * 60_000);
		expect(events.filter((event) => event.kind === 'crew.budget.exceeded')).toHaveLength(1);
	});
	it('names the agent’s own changes inside a hired zone once, and refuses writes through the file layer', async () => {
		const { host, repo, events, prompts } = await hired();
		expect(host.hiredZone('apps/api/clients.ts')).toEqual({
			name: 'Developer',
			title: 'API endpoints',
		});
		expect(host.hiredZone('README.md')).toBeNull();
		await writeFile(join(repo, 'apps', 'api', 'clients.ts'), 'export const clients = [1];\n');
		await writeFile(join(repo, 'README.md'), 'mine\n');
		await host.checkZones();
		expect(events.at(-1)).toMatchObject({
			kind: 'crew.zone.touched',
			paths: ['apps/api/clients.ts'],
		});
		expect(prompts.at(-1)?.marker).toEqual({
			kind: 'zone-touched',
			taskId: host['workers'][0]!.taskId,
			agent: 'Developer',
		});
		await host.checkZones();
		expect(events.filter((event) => event.kind === 'crew.zone.touched')).toHaveLength(1);
	});
	it('a restarted host does not name the same files again', async () => {
		const { host, make, repo, events } = await hired();
		await writeFile(join(repo, 'apps', 'api', 'clients.ts'), 'export const clients = [1];\n');
		await host.checkZones();
		await host.stop();
		const restarted = make();
		cleanup.push(() => restarted.stop());
		restarted['launchWorker'] = async () => {};
		await restarted.start();
		await restarted.checkZones();
		expect(events.filter((event) => event.kind === 'crew.zone.touched')).toHaveLength(1);
		await writeFile(join(repo, 'apps', 'api', 'more.ts'), 'export const more = 1;\n');
		await restarted.checkZones();
		expect(events.filter((event) => event.kind === 'crew.zone.touched').at(-1)).toMatchObject({
			paths: ['apps/api/more.ts'],
		});
	});
	it('counts working minutes inside turns and tokens without cache reads', () => {
		const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
		const records: EventRecord[] = [
			{ schemaVersion: 1, seq: 1, at: at(0), event: { kind: 'turn.started', text: 'a' } },
			{
				schemaVersion: 1,
				seq: 2,
				at: at(10),
				event: { kind: 'turn.usage', input: 1000, output: 500, cacheRead: 99_999, cacheWrite: 200 },
			},
			{
				schemaVersion: 1,
				seq: 3,
				at: at(10),
				event: { kind: 'turn.completed', reason: 'end_turn' },
			},
			{ schemaVersion: 1, seq: 4, at: at(50), event: { kind: 'turn.started', text: 'b' } },
		];
		expect(partUsage(records, Date.parse(at(55)))).toEqual({ minutes: 15, tokens: 1700 });
		// The running turn counts as the task counter counts it: the growth of its context is an estimate until its turn.usage.
		const usage = (seq: number, used: number): EventRecord => ({
			schemaVersion: 1,
			seq,
			at: at(52),
			event: { kind: 'usage.changed', used, capacity: 200_000, cost: null },
		});
		const running = [...records, usage(5, 10_000), usage(6, 14_000)];
		expect(partUsage(running, Date.parse(at(55)))).toEqual({ minutes: 15, tokens: 15_700 });
	});
});

describe('spec/crew#auto-commit before an accept', () => {
	it('commits the agent’s edits and leaves the task’s diff as it was', async () => {
		const { host, repo, store, task, events, snapshots } = await setup();
		await writeFile(join(repo, 'README.md'), 'lead edit\n');
		await snapshots.capture('turn');
		const before = await readChanges(store, task);
		await host['beforeAccept']({
			taskId: 'w',
			nodeId: 'n',
			name: 'Developer',
			title: 'API',
			createdAt: '',
			planPartId: null,
		});
		expect(await git(repo, 'status', '--porcelain')).toBe('');
		expect(events.at(-1)).toMatchObject({ kind: 'crew.lead.committed', reason: 'accept' });
		await snapshots.capture('turn');
		expect((await readChanges(store, task)).files).toEqual(before.files);
		// Nothing to commit: no commit and no event.
		const count = events.length;
		await host['beforeAccept']({
			taskId: 'w',
			nodeId: 'n',
			name: 'Developer',
			title: 'API',
			createdAt: '',
			planPartId: null,
		});
		expect(events).toHaveLength(count);
	});
});

describe('spec/crew#auto-model', () => {
	it('the person picks a model and saves it as a role; the agent hires with it', async () => {
		const { host, store, task, events } = await setup();
		const call = host.tool(
			'request_model',
			{ reason: 'Works from screenshots.', part: 'Details screen' },
			new AbortController().signal
		);
		const request = await until(
			() =>
				events.findLast(
					(event): event is Extract<SessionEvent, { kind: 'crew.model.requested' }> =>
						event.kind === 'crew.model.requested'
				)?.request
		);
		expect(request).toMatchObject({ role: 'Developer', part: 'Details screen' });
		expect(pendingInputs(host['deps'].records()).crewModels).toHaveLength(1);
		await host.answerModel(request.id, {
			provider: 'codex',
			model: { id: 'model', value: 'gpt-6-astra', name: 'GPT-6 Astra' },
			effort: { id: 'reasoning_effort', value: 'high', name: 'High' },
			saveAs: 'Vision developer',
		});
		expect(await call).toMatchObject({ role: 'Vision developer' });
		const roles = (await store.task(task)).auto!.roles;
		expect(roles.at(-1)).toMatchObject({ name: 'Vision developer', provider: 'codex' });
		expect(events.at(-1)).toMatchObject({
			kind: 'crew.model.resolved',
			by: 'person',
			role: 'Vision developer',
		});
		expect(pendingInputs(host['deps'].records()).crewModels).toHaveLength(0);
	});
	it('keeping the base role adds nothing', async () => {
		const { host, store, task, events } = await setup();
		const count = (await store.task(task)).auto!.roles.length;
		const call = host.tool(
			'request_model',
			{ reason: 'x', role: 'Tester' },
			new AbortController().signal
		);
		const request = await until(
			() =>
				events.findLast(
					(event): event is Extract<SessionEvent, { kind: 'crew.model.requested' }> =>
						event.kind === 'crew.model.requested'
				)?.request
		);
		await host.answerModel(request.id, null);
		expect(await call).toMatchObject({ role: 'Tester' });
		expect((await store.task(task)).auto!.roles).toHaveLength(count);
	});
	it('with Any catalog model the app resolves it and no card shows', async () => {
		const asked: unknown[] = [];
		const { host, events } = await setup({
			app: (method, params) => {
				asked.push([method, params]);
				return Promise.resolve({
					provider: 'codex',
					model: { id: 'model', value: 'gpt-6-luna', name: 'GPT-6 Luna' },
					effort: null,
				});
			},
		});
		const reply = await host.tool(
			'request_model',
			{ reason: 'x', provider: 'codex', model: 'GPT-6 Luna' },
			new AbortController().signal
		);
		expect(reply).toMatchObject({ role: 'Developer · GPT-6 Luna' });
		expect(asked[0]).toEqual([
			'auto_model',
			expect.objectContaining({ provider: 'codex', model: 'GPT-6 Luna' }),
		]);
		expect(events.some((event) => event.kind === 'crew.model.requested')).toBe(false);
		expect(events.at(-1)).toMatchObject({ kind: 'crew.model.resolved', by: 'agent' });
	});
	it('with the setting off the app says to ask, and the card shows', async () => {
		const { host, events } = await setup({ app: () => Promise.resolve({ ask: true }) });
		void host.tool('request_model', { reason: 'x' }, new AbortController().signal).catch(() => {});
		await until(() =>
			events.some((event) => event.kind === 'crew.model.requested') ? true : undefined
		);
	});
});

describe('old tasks still load', () => {
	const crewOf = (template: CrewTemplate) =>
		resolveCrew(template, {
			lookup: templateLookup([...builtinAgentTemplates]),
			defaultProvider: 'claude',
		});
	it('a foreman of a named crew keeps the foreman role and brief', async () => {
		const { store, project } = await setup();
		let task = await store.createTask(project.id, 'Crew', 'claude');
		task = await store.updateTask(task, {
			crew: crewOf({
				schemaVersion: 1,
				id: 'one',
				name: 'One',
				builtin: false,
				root: {
					id: 'root',
					name: 'Foreman',
					template: 'foreman-default',
					agents: [{ id: 'd', name: 'Dev', template: 'developer' }],
				},
			}),
		});
		const context = (await readCrewContext(store, task))!;
		expect(context.role).toBe('foreman');
		expect(sessionBrief(context, 'claude')).toContain('You do not write code yourself');
	});
	it('a crew snapshot with a palette (made before Auto) still composes', async () => {
		const { store, project } = await setup();
		const spec = {
			...crewOf({
				schemaVersion: 1,
				id: 'compose',
				name: 'Crew',
				builtin: true,
				root: { id: 'root', name: 'Foreman', template: 'foreman-default' },
			}),
			templateId: 'compose',
			compose: { templates: roles(), providers: [] },
		};
		let task = await store.createTask(project.id, 'Composed', 'claude');
		task = await store.updateTask(task, { crew: spec });
		const context = (await readCrewContext(store, task))!;
		expect(context.role).toBe('foreman');
		expect(sessionBrief(context, 'claude')).toContain('You compose your crew yourself');
	});
	it('a hire file from a crashed write is not a pending hire', async () => {
		const { host, store, task } = await setup();
		await writeFile(
			join(await store.taskDir(task), 'crew-hire.json'),
			'{"schemaVersion":1,"hire":{"id":"x"},"decision":null}'
		);
		await expect(host.decideHire({ id: 'x', approved: false, parts: null })).rejects.toThrow(
			'no longer pending'
		);
		expect(
			JSON.parse(await readFile(join(await store.taskDir(task), 'crew-hire.json'), 'utf8')).hire.id
		).toBe('x');
	});
});

describe('review fixes', () => {
	const signal = () => new AbortController().signal;
	async function hiredFixture() {
		const fixture = await setup();
		const call = fixture.host.tool('hire_workers', hireInput, signal());
		const hire = await until(() => pendingHire(fixture.events));
		await fixture.host.decideHire({ id: hire.id, approved: true, parts: null });
		await call;
		return fixture;
	}
	it('1: the role chosen on the sheet reaches an Auto agent before its Auto brief', async () => {
		const { store, task } = await setup();
		const context = (await readCrewContext(store, task))!;
		const brief = sessionBrief(context, 'claude', { role: 'You write tests only.' });
		expect(brief.indexOf('You write tests only.')).toBeGreaterThanOrEqual(0);
		expect(brief.indexOf('You write tests only.')).toBeLessThan(
			brief.indexOf('You do this task yourself')
		);
	});
	it('2: a second hire in the same turn is refused before it can replace the first', async () => {
		const { host, events } = await setup();
		const first = host.tool('hire_workers', hireInput, signal());
		await expect(host.tool('hire_workers', hireInput, signal())).rejects.toThrow('already waiting');
		const hire = await until(() => pendingHire(events));
		expect(events.filter((event) => event.kind === 'crew.hire.requested')).toHaveLength(1);
		await host.decideHire({ id: hire.id, approved: false, parts: null });
		expect(await first).toMatchObject({ approved: false });
	});
	it('3: a hire decided again after a crash starts only the parts with no worker, and a double press starts nothing twice', async () => {
		const { host, events, store, task } = await setup();
		void host.tool('hire_workers', hireInput, signal()).catch(() => {});
		const hire = await until(() => pendingHire(events));
		host.failAfter = 1;
		await expect(host.decideHire({ id: hire.id, approved: true, parts: null })).rejects.toThrow(
			'crashed'
		);
		expect(host.spawned).toHaveLength(1);
		expect(pendingInputs(host['deps'].records()).crewHire?.id).toBe(hire.id);
		host.failAfter = Infinity;
		const again = host.decideHire({ id: hire.id, approved: true, parts: null });
		await expect(host.decideHire({ id: hire.id, approved: true, parts: null })).rejects.toThrow(
			'being decided'
		);
		await again;
		expect(host.spawned).toHaveLength(2);
		const resolved = events.findLast((event) => event.kind === 'crew.hire.resolved');
		expect(resolved).toMatchObject({ approved: true });
		expect(
			resolved?.kind === 'crew.hire.resolved' && resolved.hired.map((item) => item.taskId)
		).toEqual(host.spawned);
		expect((await store.task(task)).crew?.root.agents).toHaveLength(2);
	});
	it('3b: workers an interrupted approval created wait for the decision; Do it yourself discards them', async () => {
		const { host, make, events, store, task } = await setup();
		void host.tool('hire_workers', hireInput, signal()).catch(() => {});
		const hire = await until(() => pendingHire(events));
		host.failAfter = 1;
		await expect(host.decideHire({ id: hire.id, approved: true, parts: null })).rejects.toThrow(
			'crashed'
		);
		const [created] = host.spawned,
			key = { projectId: task.projectId, id: created! };
		await host.stop();
		await store.setStatus(key, 'queued');
		const restarted = make(),
			launched: string[] = [];
		cleanup.push(() => restarted.stop());
		restarted['launchWorker'] = async (worker: CrewWorkerRecord) => {
			launched.push(worker.taskId);
		};
		await restarted.start();
		await restarted['serial'](async () => {});
		expect(restarted['waiting']).toEqual([]);
		expect(launched).toEqual([]);
		await restarted.decideHire({ id: hire.id, approved: false, parts: null });
		expect(events.findLast((event) => event.kind === 'crew.worker.dismissed')).toMatchObject({
			taskId: created,
			reason: 'discarded',
		});
		expect((await store.task(key)).status).toBe('completed');
		expect(launched).toEqual([]);
	});
	it('3c: approved after the restart, the worker the interrupted approval created starts', async () => {
		const { host, make, events, store, task } = await setup();
		void host.tool('hire_workers', hireInput, signal()).catch(() => {});
		const hire = await until(() => pendingHire(events));
		host.failAfter = 1;
		await expect(host.decideHire({ id: hire.id, approved: true, parts: null })).rejects.toThrow(
			'crashed'
		);
		const [created] = host.spawned;
		await host.stop();
		await store.setStatus({ projectId: task.projectId, id: created! }, 'queued');
		const restarted = make(),
			launched: string[] = [];
		cleanup.push(() => restarted.stop());
		restarted['launchWorker'] = async (worker: CrewWorkerRecord) => {
			launched.push(worker.taskId);
		};
		restarted['hasSlot'] = async () => true;
		await restarted.start();
		await restarted.decideHire({ id: hire.id, approved: true, parts: null });
		await until(() => (launched.includes(created!) ? true : undefined));
		expect(restarted.spawned).toHaveLength(1);
	});
	it('3d: a worker whose launch stopped half-way, and the person’s new edits, are taken by the next approval', async () => {
		const { host, make, events, store, task } = await setup();
		void host.tool('hire_workers', hireInput, signal()).catch(() => {});
		const hire = await until(() => pendingHire(events));
		host.failAfter = 1;
		await expect(host.decideHire({ id: hire.id, approved: true, parts: null })).rejects.toThrow(
			'crashed'
		);
		const [created] = host.spawned,
			key = { projectId: task.projectId, id: created! };
		await host.stop();
		// The host died while the worker prepared its worktree.
		await store.setStatus(key, 'preparing');
		const restarted = make(),
			launched: string[] = [];
		cleanup.push(() => restarted.stop());
		restarted['launchWorker'] = async (worker: CrewWorkerRecord) => {
			launched.push(worker.taskId);
		};
		restarted['hasSlot'] = async () => true;
		await restarted.start();
		const edited = hire.parts.map((part) =>
			part.title === 'API endpoints'
				? {
						...part,
						title: 'API endpoints v2',
						prompt: 'Add the endpoints, paged.',
						budget: { minutes: 20, tokens: 200_000 },
					}
				: part
		);
		await restarted.decideHire({ id: hire.id, approved: true, parts: edited });
		await until(() => (launched.includes(created!) ? true : undefined));
		expect((await store.task(key)).status).toBe('queued');
		expect(await store.task(key)).toMatchObject({
			title: 'API endpoints v2',
			prompt: 'Add the endpoints, paged.',
		});
		expect(restarted['workers'].find((item) => item.taskId === created)).toMatchObject({
			title: 'API endpoints v2',
			budget: { minutes: 20, tokens: 200_000 },
		});
	});
	it('3e: a parked worker whose role the person changed is discarded and hired again with that role', async () => {
		const { host, make, events, store, task } = await setup();
		void host.tool('hire_workers', hireInput, signal()).catch(() => {});
		const hire = await until(() => pendingHire(events));
		host.failAfter = 1;
		await expect(host.decideHire({ id: hire.id, approved: true, parts: null })).rejects.toThrow(
			'crashed'
		);
		const [created] = host.spawned;
		await host.stop();
		await store.setStatus({ projectId: task.projectId, id: created! }, 'queued');
		const restarted = make();
		cleanup.push(() => restarted.stop());
		restarted['launchWorker'] = async () => {};
		await restarted.start();
		const other = roles().find((role) => role.name !== 'Developer' && role.role !== 'reviewer')!;
		const edited = hire.parts.map((part) =>
			part.title === 'API endpoints' ? { ...part, role: other.id, roleName: other.name } : part
		);
		await restarted.decideHire({ id: hire.id, approved: true, parts: edited });
		expect(events.findLast((event) => event.kind === 'crew.worker.dismissed')).toMatchObject({
			taskId: created,
			reason: 'discarded',
		});
		const resolved = events.findLast((event) => event.kind === 'crew.hire.resolved');
		expect(resolved?.kind === 'crew.hire.resolved' && resolved.hired).toHaveLength(2);
		expect(
			resolved?.kind === 'crew.hire.resolved' && resolved.hired.map((item) => item.taskId)
		).not.toContain(created);
		const api = restarted['workers'].find(
			(item) => item.title === 'API endpoints' && item.taskId !== created
		)!;
		const node = (await store.task(task)).crew!.root.agents.find(
			(agent) => agent.id === api.nodeId
		);
		expect(node?.template).toBe(other.id);
	});
	it('4: a dismissed worker does not start from its slot', async () => {
		const { host, store, task } = await hiredFixture();
		const worker = host['workers'][0]!,
			key = { projectId: task.projectId, id: worker.taskId };
		await host.tool('dismiss_worker', { taskId: worker.taskId }, signal());
		await store.setStatus(key, 'queued');
		await host['launchWorker'](worker);
		expect((await store.task(key)).status).toBe('queued');
		expect((await store.task(key)).preparation).toBeUndefined();
	});
	it('5: submit_review does not restart a dismissed worker or one over its budget', async () => {
		const { host } = await hiredFixture();
		const [dismissed, over] = host['workers'];
		await host.tool('dismiss_worker', { taskId: dismissed!.taskId }, signal());
		const review = (taskId: string) =>
			host.tool(
				'submit_review',
				{ taskId, comments: [{ path: 'apps/api/a.ts', start: 1, text: 'x' }] },
				signal()
			);
		await expect(review(dismissed!.taskId)).rejects.toThrow('dismissed');
		over!.exceededAt = new Date().toISOString();
		await expect(review(over!.taskId)).rejects.toThrow('over its budget');
	});
	it('6: a role name at the length limit still gets a unique worker name', async () => {
		expect(uniqueName('L'.repeat(80), new Set(['L'.repeat(80)]))).toBe(`${'L'.repeat(78)} 2`);
		expect(uniqueName('Dev', new Set(['Dev', 'Dev 2']))).toBe('Dev 3');
		const { host, events } = await setup();
		const auto = host['deps'].context.auto!,
			long = {
				...auto.roles.find((role) => role.id === 'developer')!,
				id: 'long-role',
				name: 'L'.repeat(80),
			};
		auto.roles.push(long);
		const call = host.tool(
			'hire_workers',
			{ parts: hireInput.parts.slice(0, 2).map((part) => ({ ...part, role: long.name })) },
			signal()
		);
		const hire = await until(() => pendingHire(events));
		await host.decideHire({ id: hire.id, approved: true, parts: null });
		expect(
			((await call) as { hired: { worker: string }[] }).hired.map((item) => item.worker)
		).toEqual(['L'.repeat(80), `${'L'.repeat(78)} 2`]);
	});
	it('7: a hired reviewer reports like a part; a reviewer of a check edge does not', async () => {
		const { host, events } = await setup();
		const call = host.tool(
			'hire_workers',
			{ parts: [{ ...hireInput.parts[0], role: 'Reviewer', title: 'Check the API' }] },
			signal()
		);
		const hire = await until(() => pendingHire(events));
		await host.decideHire({ id: hire.id, approved: true, parts: null });
		await call;
		const node = host['deps'].context.spec.root.agents.at(-1)!;
		expect(node.role).toBe('reviewer');
		expect(host['isReviewWorker'](node)).toBe(true);
		expect(host['isReviewWorker']({ ...node, id: 'edge-reviewer' })).toBe(false);
	});
	it('8: a task edited to a checker’s role is a solo checker, not Auto', async () => {
		const { store, task } = await setup();
		expect(await readCrewContext(store, { ...task, readOnlyAgent: true })).toBeNull();
	});
	it('9: a budget stop that could not be delivered is sent again until the worker takes it', async () => {
		const { host, store, task, events } = await hiredFixture();
		const worker = host['workers'][0]!,
			key = { projectId: task.projectId, id: worker.taskId };
		const writer = await store.writer(key);
		await writer.append({ kind: 'turn.started', text: 'go' });
		await writer.close();
		const later = Date.now() + 41 * 60_000;
		await host.checkBudgets(later);
		expect(worker.exceededAt).toEqual(expect.any(String));
		expect(worker.budgetStopped).toBeUndefined();
		host.linked = true;
		await host.checkBudgets(later);
		expect(worker.budgetStopped).toEqual(expect.any(String));
		expect(host.commands).toEqual([
			expect.objectContaining({ kind: 'overBudget', title: worker.title }),
		]);
		await host.checkBudgets(later);
		expect(host.commands).toHaveLength(1);
		expect(events.filter((event) => event.kind === 'crew.budget.exceeded')).toHaveLength(1);
	});
	it('10: a cancelled model question closes its card', async () => {
		const { host, events } = await setup();
		const controller = new AbortController();
		const call = host.tool('request_model', { reason: 'x', part: 'Screen' }, controller.signal);
		await until(() =>
			events.some((event) => event.kind === 'crew.model.requested') ? true : undefined
		);
		controller.abort();
		await expect(call).rejects.toThrow('cancelled');
		await until(() =>
			events.some((event) => event.kind === 'crew.model.resolved') ? true : undefined
		);
		expect(events.at(-1)).toMatchObject({
			kind: 'crew.model.resolved',
			answer: null,
			cancelled: true,
			part: 'Screen',
		});
		expect(pendingInputs(host['deps'].records()).crewModels).toHaveLength(0);
	});
	// spec/crew#ask-foreman: seen live — a plan reviewer asked the author while the plan waited for approval, gave up, and its prompt ran as
	// a turn of its own after the plan was approved.
	it('11: a question cancelled with its caller’s turn takes its prompt out of the agent’s queue', async () => {
		const { host, events, prompts, droppedQuestions } = await hiredFixture();
		const worker = host['workers'][0]!,
			controller = new AbortController();
		const call = host['askForeman'](
			worker,
			{ question: 'Did the person ask for it?' },
			controller.signal
		);
		const asked = await until(() =>
			events.find(
				(event): event is Extract<SessionEvent, { kind: 'crew.question.requested' }> =>
					event.kind === 'crew.question.requested'
			)
		);
		await until(() =>
			prompts.some((item) => (item.marker as { kind?: string } | undefined)?.kind === 'question')
				? true
				: undefined
		);
		expect(droppedQuestions).toEqual([]);
		controller.abort();
		await expect(call).rejects.toThrow('cancelled');
		await until(() => (droppedQuestions.length ? true : undefined));
		expect(droppedQuestions).toEqual([asked.question.id]);
		expect(events.at(-1)).toMatchObject({ kind: 'crew.question.resolved', answer: null });
	});
});

describe('spec/crew#auto-tests: a hire of testers has no card', () => {
	const signal = () => new AbortController().signal;
	const turnEnded = { kind: 'turn.completed', reason: 'end_turn' } as SessionEvent;
	const hireDoc = async (store: SessionStore, task: AgentTask) =>
		JSON.parse(await readFile(join(await store.taskDir(task), 'crew-hire.json'), 'utf8')) as {
			hire: AutoHire;
			decision: { id: string; approved: boolean } | null;
			byHost?: boolean;
		};
	/** An ordinary hire the person approved: `Developer` writes `apps/api/**`, `Developer 2` writes `apps/mobile/**`. */
	async function withWorkers() {
		const fixture = await setup();
		const call = fixture.host.tool('hire_workers', hireInput, signal());
		const hire = await until(() => pendingHire(fixture.events));
		await fixture.host.decideHire({ id: hire.id, approved: true, parts: null });
		await call;
		return fixture;
	}
	it('the reply of a started tester hire speaks of the testers and of the agent’s own work; an ordinary hire keeps its note', async () => {
		const tests = await setup();
		const started = (await tests.host.tool('hire_workers', testerInput, signal())) as {
			note: string;
		};
		expect(started.note).toContain('The testers start from the commit of your edits.');
		expect(started.note).toContain('Go on with your own work');
		expect(started.note).not.toContain('stays with you');
		expect(started.note).not.toContain('The workers start');
		const plain = await setup();
		const call = plain.host.tool('hire_workers', hireInput, signal());
		const hire = await until(() => pendingHire(plain.events));
		await plain.host.decideHire({ id: hire.id, approved: true, parts: null });
		const ordinary = (await call) as { note: string };
		expect(ordinary.note).toContain('The workers start from the commit of your edits.');
		expect(ordinary.note).toContain('Keep working on what stays with you');
		expect(ordinary.note).not.toContain('testers');
	});
	it('starts at once whatever its size, from the commit of the agent’s edits, and the journal carries the hire', async () => {
		const { repo, store, task, host, events, prompts } = await setup();
		await writeFile(join(repo, 'apps', 'api', 'clients.ts'), 'export const clients = [1];\n');
		const reply = await host.tool('hire_workers', testerInput, signal());
		expect(reply).toMatchObject({
			approved: true,
			hired: [
				{
					worker: 'Tester',
					role: 'Tester',
					title: 'Client tests',
					budget: { minutes: 40, tokens: 400_000 },
				},
			],
		});
		// No card, nothing waits for the person, and the answer is the call's own result.
		expect(carded(events)).toBe(false);
		expect(pendingInputs(records(events)).crewHire).toBeNull();
		expect(host.hireWaiting()).toBe(false);
		expect(prompts).toEqual([]);
		expect(host.spawned).toHaveLength(1);
		// spec/crew#auto-commit: the same start as any hire.
		expect(await git(repo, 'status', '--porcelain')).toBe('');
		const committed = events.findIndex((event) => event.kind === 'crew.lead.committed'),
			resolved = events.findIndex((event) => event.kind === 'crew.hire.resolved');
		expect(committed).toBeGreaterThan(-1);
		expect(committed).toBeLessThan(resolved);
		const rows = resolvedHires(events);
		expect(rows).toHaveLength(1);
		const row = rows[0]!;
		expect(row).toMatchObject({
			approved: true,
			parts: null,
			hired: [{ taskId: host.spawned[0], name: 'Tester', role: 'Tester' }],
			hire: {
				id: row.id,
				summary: testerInput.summary,
				parts: [
					{
						title: 'Client tests',
						role: 'tester',
						roleName: 'Tester',
						zone: ['apps/api/clients.test.ts'],
						estimate: { files: 1, lines: 12 },
					},
				],
			},
		});
		expect(row.hire!.parts[0]!.refused).toBeUndefined();
		expect(row.hired[0]!.partId).toBe(row.hire!.parts[0]!.id);
		expect(isSessionEvent(row)).toBe(true);
		expect(await hireDoc(store, task)).toMatchObject({
			byHost: true,
			decision: { id: row.id, approved: true },
			hire: { id: row.id },
		});
		const head = await git(repo, 'rev-parse', 'HEAD');
		expect(
			host['workers'].map((worker) => [worker.name, worker.zone, worker.budget, worker.hiredFrom])
		).toEqual([
			['Tester', ['apps/api/clients.test.ts'], { minutes: 40, tokens: 400_000 }, { '': head }],
		]);
		expect(
			(await store.task(task)).crew?.root.agents.map((node) => [node.name, node.template])
		).toEqual([['Tester', 'tester']]);
		// spec/crew#auto-guard: the test files are the tester's zone now.
		expect(host.hiredZone('apps/api/clients.test.ts')).toEqual({
			name: 'Tester',
			title: 'Client tests',
		});
		expect(host.hiredZone('apps/api/clients.ts')).toBeNull();
		// The same end as any worker.
		expect(await host.tool('dismiss_worker', { taskId: host.spawned[0] }, signal())).toMatchObject({
			dismissed: true,
		});
		expect(events.at(-1)).toMatchObject({ kind: 'crew.worker.dismissed', title: 'Client tests' });
	});
	it('takes the part’s own budget and an own role that carries the tester’s name', async () => {
		const { host, events } = await setup();
		const roles = host['deps'].context.auto!.roles,
			index = roles.findIndex((role) => role.id === 'tester');
		roles.splice(index, 1, { ...roles[index]!, id: 'own-role-1' });
		const reply = await host.tool(
			'hire_workers',
			{ parts: [testerPart({ minutes: 15, tokens: 150_000 })] },
			signal()
		);
		expect(reply).toMatchObject({
			approved: true,
			hired: [{ role: 'Tester', budget: { minutes: 15, tokens: 150_000 } }],
		});
		expect(carded(events)).toBe(false);
		expect(resolvedHires(events)[0]).toMatchObject({
			approved: true,
			hire: { parts: [{ role: 'own-role-1', roleName: 'Tester' }] },
		});
		// Its part is a tester's like the built-in role's: dismissed, it does not come back to the agent.
		const dismissed = (await host.tool(
			'dismiss_worker',
			{ taskId: host.spawned[0] },
			signal()
		)) as { note: string };
		expect(dismissed.note).toContain("still a tester's part");
		expect(dismissed.note).not.toContain('yours again');
	});
	it('a dismissed tester’s part does not come back to the agent; another worker’s part does', async () => {
		const { host } = await withWorkers();
		expect(
			await host.tool(
				'hire_workers',
				{ parts: [testerPart({ zone: ['tests/clients.test.ts'] })] },
				signal()
			)
		).toMatchObject({ approved: true, hired: [{ role: 'Tester' }] });
		const [developer, , tester] = host['workers'];
		const ordinary = (await host.tool(
			'dismiss_worker',
			{ taskId: developer!.taskId },
			signal()
		)) as { note: string };
		expect(ordinary).toMatchObject({ dismissed: true });
		expect(ordinary.note).toContain('«API endpoints» is yours again');
		expect(ordinary.note).not.toContain('tester');
		const tests = (await host.tool('dismiss_worker', { taskId: tester!.taskId }, signal())) as {
			note: string;
		};
		expect(tests).toMatchObject({ dismissed: true, taskId: tester!.taskId });
		expect(tests.note).toContain("«Client tests» is still a tester's part");
		expect(tests.note).toContain('hire the tester again');
		expect(tests.note).toContain('do not write them yourself');
		expect(tests.note).not.toContain('yours again');
		// Dismissed like any worker otherwise.
		expect(tester).toMatchObject({ dismissReason: 'discarded', dismissedAt: expect.any(String) });
		expect(host.hiredZone('tests/clients.test.ts')).toBeNull();
	});
	it('refuses a call that mixes tester parts with other parts; the two calls it asks for both work', async () => {
		const { host, events, store, task } = await setup();
		for (const parts of [
			[hireInput.parts[0], testerPart()],
			[testerPart(), hireInput.parts[0]],
		])
			await expect(host.tool('hire_workers', { parts }, signal())).rejects.toThrow(
				'Hire the tests in a hire_workers call of their own'
			);
		expect(events).toEqual([]);
		expect(host.spawned).toHaveLength(0);
		expect(host.hireWaiting()).toBe(false);
		await expect(readFile(join(await store.taskDir(task), 'crew-hire.json'))).rejects.toThrow();
		// The tester parts alone start at once…
		expect(await host.tool('hire_workers', testerInput, signal())).toMatchObject({
			approved: true,
			hired: [{ role: 'Tester' }],
		});
		expect(carded(events)).toBe(false);
		// …and the other part is an ordinary hire: its card waits for the person, and its row carries no hire.
		const call = host.tool('hire_workers', { parts: [hireInput.parts[1]] }, signal());
		const hire = await until(() => pendingHire(events));
		expect(hire.parts.map((part) => part.title)).toEqual(['Details screen']);
		expect(pendingInputs(records(events)).crewHire?.id).toBe(hire.id);
		expect(host.spawned).toHaveLength(1);
		await host.decideHire({ id: hire.id, approved: true, parts: null });
		expect(await call).toMatchObject({ approved: true, hired: [{ role: 'Developer' }] });
		const row = resolvedHires(events).at(-1)!;
		expect(row.id).toBe(hire.id);
		expect(row).not.toHaveProperty('hire');
		expect(host.spawned).toHaveLength(2);
	});
	it('skips the size gate but not the overlap gate; a small part of another role is still refused', async () => {
		const { host, events, store, task } = await withWorkers();
		const ordinary = (await hireDoc(store, task)).hire.id;
		// `Developer` writes apps/api/**: the tester's zone inside it is refused, and no part is left.
		const refused = (await host.tool('hire_workers', testerInput, signal())) as { note: string };
		expect(refused).toMatchObject({
			approved: false,
			hired: [],
			refused: [
				{
					title: 'Client tests',
					reason: 'Not independent: Developer already writes apps/api/clients.test.ts.',
				},
			],
		});
		// The tests are not the agent's to write: the refusal never says to do the part itself.
		expect(refused.note).not.toContain('yourself');
		expect(host.spawned).toHaveLength(2);
		expect(resolvedHires(events)).toHaveLength(1);
		expect((await hireDoc(store, task)).hire.id).toBe(ordinary);
		// Outside every worker's zone a tester starts beside them, three lines as it is.
		expect(
			await host.tool(
				'hire_workers',
				{ parts: [testerPart({ zone: ['tests/clients.test.ts'], lines: 3 })] },
				signal()
			)
		).toMatchObject({ approved: true, hired: [{ role: 'Tester', title: 'Client tests' }] });
		expect(host.spawned).toHaveLength(3);
		// The same three lines for a Developer are too small for a worker, as before.
		expect(
			await host.tool(
				'hire_workers',
				{ parts: [testerPart({ role: 'Developer', zone: ['docs/**'], lines: 3 })] },
				signal()
			)
		).toMatchObject({
			approved: false,
			refused: [{ reason: expect.stringContaining('Too small for a worker') }],
			note: expect.stringContaining('yourself'),
		});
		expect(host.spawned).toHaveLength(3);
		// The only card of the task was the ordinary hire's.
		expect(events.filter((event) => event.kind === 'crew.hire.requested')).toHaveLength(1);
		expect(resolvedHires(events).map((row) => 'hire' in row)).toEqual([false, true]);
	});
	it('hires the tester parts that pass and names the one another part of the call overlaps', async () => {
		const { host, events } = await setup();
		const reply = await host.tool(
			'hire_workers',
			{
				parts: [
					testerPart({ title: 'API tests', zone: ['apps/api/**'] }),
					testerPart({ title: 'Client tests', zone: ['apps/api/clients.test.ts'] }),
				],
			},
			signal()
		);
		expect(reply).toMatchObject({
			approved: true,
			hired: [{ title: 'API tests', role: 'Tester' }],
		});
		expect((reply as { hired: unknown[] }).hired).toHaveLength(1);
		// The refused tester part never comes back to the agent: it is answered under `notHired`, not `staysWithYou`.
		expect(reply).toMatchObject({
			notHired: [
				{
					title: 'Client tests',
					reason: 'Not independent: part 1 writes apps/api/clients.test.ts too.',
				},
			],
		});
		expect(reply).not.toHaveProperty('staysWithYou');
		expect(reply).not.toHaveProperty('notStarted');
		const note = (reply as { note: string }).note;
		expect(note).toContain("still a tester's");
		expect(note).toContain('hire again');
		expect(note).toContain('Do not write them yourself');
		expect(host.spawned).toHaveLength(1);
		expect(carded(events)).toBe(false);
		const row = resolvedHires(events)[0]!;
		expect(row.hired).toHaveLength(1);
		expect(row.hire!.parts.map((part) => part.refused?.code ?? null)).toEqual([null, 'overlap']);
		// An ordinary hire: its refused parts still stay with the agent.
		const other = await setup();
		const call = other.host.tool('hire_workers', hireInput, signal());
		const hire = await until(() => pendingHire(other.events));
		await other.host.decideHire({ id: hire.id, approved: true, parts: null });
		const ordinary = (await call) as { note: string };
		expect(ordinary).toMatchObject({
			approved: true,
			staysWithYou: [{ title: 'Client types' }, { title: 'Strings' }],
		});
		expect(ordinary).not.toHaveProperty('notHired');
		expect(ordinary).not.toHaveProperty('notStarted');
		expect(ordinary.note).not.toContain('tester');
		expect(ordinary.note).not.toContain('Do not write them yourself');
	});
	it('is undecided and the host’s own in crew-hire.json until its workers started; the app cannot decide it, and a host that stopped in between starts it again', async () => {
		const { host, make, store, task, events, prompts } = await setup();
		// The host stops while the worker's task is being created.
		let reached = false;
		host['spawnWorkerTask'] = () => {
			reached = true;
			return new Promise<never>(() => {});
		};
		const call = host.tool('hire_workers', testerInput, signal());
		call.catch(() => {});
		await until(() => (reached ? true : undefined));
		const doc = await hireDoc(store, task);
		expect(doc).toMatchObject({
			decision: null,
			byHost: true,
			hire: { summary: testerInput.summary, parts: [{ title: 'Client tests', role: 'tester' }] },
		});
		expect(carded(events)).toBe(false);
		expect(resolvedHires(events)).toEqual([]);
		expect(pendingInputs(records(events)).crewHire).toBeNull();
		await host.stop();
		await expect(call).rejects.toThrow('Host is stopping');
		const restarted = make();
		cleanup.push(() => restarted.stop());
		restarted['launchWorker'] = async () => {};
		// There is no card to answer: neither `Do it yourself` nor `Hire` from the app is taken.
		for (const approved of [false, true])
			await expect(
				restarted.decideHire({ id: doc.hire.id, approved, parts: null })
			).rejects.toThrow('A hire of testers starts by itself and takes no decision');
		expect(restarted.spawned).toHaveLength(0);
		expect((await hireDoc(store, task)).decision).toBeNull();
		expect(resolvedHires(events)).toEqual([]);
		await restarted.start();
		await until(() => (hireDecisions(prompts).length ? true : undefined));
		expect(restarted.spawned).toHaveLength(1);
		expect(resolvedHires(events)).toHaveLength(1);
		expect(resolvedHires(events)[0]).toMatchObject({
			id: doc.hire.id,
			approved: true,
			hired: [{ taskId: restarted.spawned[0], role: 'Tester' }],
			hire: { id: doc.hire.id },
		});
		expect(carded(events)).toBe(false);
		// The call is gone with the old host: the agent hears of its testers in a prompt.
		expect(hireDecisions(prompts)).toHaveLength(1);
		expect(prompts.at(-1)?.marker).toEqual({
			kind: 'hire-decision',
			hireId: doc.hire.id,
			approved: true,
		});
		expect(prompts.at(-1)?.text).toContain('Client tests');
		expect(await hireDoc(store, task)).toMatchObject({
			byHost: true,
			decision: { approved: true },
		});
		// The next host owes nothing: the hire is decided.
		await restarted.stop();
		const third = make();
		cleanup.push(() => third.stop());
		third['launchWorker'] = async () => {};
		await third.start();
		await expect(
			third.decideHire({ id: doc.hire.id, approved: true, parts: null })
		).rejects.toThrow('no longer pending');
		expect(third.spawned).toHaveLength(0);
		expect(resolvedHires(events)).toHaveLength(1);
	});
	it('a start that fails answers the call: nobody hired, the tests stay a tester’s part, and the tester can be hired again', async () => {
		const { host, store, task, events, prompts } = await setup();
		host.failAfter = 0;
		const reply = (await host.tool('hire_workers', testerInput, signal())) as {
			approved: boolean;
			note: string;
		};
		expect(reply.approved).toBe(false);
		expect(reply.note).toContain('could not start: crashed');
		expect(reply.note).toContain("still a tester's part");
		expect(reply.note).toContain('Do not write them yourself');
		expect(reply.note).not.toContain('declined');
		expect(reply.note).not.toContain('Do these parts yourself');
		const rows = resolvedHires(events);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			approved: false,
			hired: [],
			hire: { id: rows[0]!.id, parts: [{ title: 'Client tests' }] },
		});
		expect(isSessionEvent(rows[0])).toBe(true);
		expect(carded(events)).toBe(false);
		expect(prompts).toEqual([]);
		expect(host.hireWaiting()).toBe(false);
		expect(host.spawned).toHaveLength(0);
		expect(await hireDoc(store, task)).toMatchObject({
			byHost: true,
			decision: { approved: false },
		});
		host.failAfter = Infinity;
		expect(await host.tool('hire_workers', testerInput, signal())).toMatchObject({
			approved: true,
			hired: [{ role: 'Tester', title: 'Client tests' }],
		});
		expect(host.spawned).toHaveLength(1);
		expect(resolvedHires(events).map((row) => row.approved)).toEqual([false, true]);
	});
	it('a start that fails half-way keeps the tester that started and says that not every worker did', async () => {
		const { host, events, prompts } = await setup();
		host.failAfter = 1;
		const reply = (await host.tool(
			'hire_workers',
			{
				parts: [
					testerPart(),
					testerPart({ title: 'Types tests', zone: ['packages/types/client.test.ts'] }),
				],
			},
			signal()
		)) as { approved: boolean; hired: { title: string }[]; notStarted: string[]; note: string };
		expect(reply.approved).toBe(true);
		expect(reply.hired.map((item) => item.title)).toEqual(['Client tests']);
		// The part whose worker did not start is named, and it is not the agent's to write.
		expect(reply.notStarted).toEqual(['Types tests']);
		expect(reply).not.toHaveProperty('staysWithYou');
		expect(reply).not.toHaveProperty('notHired');
		expect(reply.note).toContain('Not every worker could start: crashed');
		expect(reply.note).toContain("still a tester's part");
		expect(reply.note).toContain('hire the tester again');
		expect(reply.note).toContain('Do not write them yourself');
		expect(reply.note).not.toContain('Do the parts under notStarted yourself');
		expect(host.spawned).toHaveLength(1);
		const rows = resolvedHires(events);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({ approved: true, hired: [{ taskId: host.spawned[0] }] });
		expect(rows[0]!.hire!.parts.map((part) => part.title)).toEqual(['Client tests', 'Types tests']);
		expect(prompts).toEqual([]);
	});
	it('a start that fails half-way with no call waiting tells the agent in a prompt, and the tests are still not its own', async () => {
		const { host, make, store, task, events, prompts } = await setup();
		// The first host stops while the first tester's task is being created; the next one starts the hire and fails at the second tester.
		let reached = false;
		host['spawnWorkerTask'] = () => {
			reached = true;
			return new Promise<never>(() => {});
		};
		const call = host.tool(
			'hire_workers',
			{
				parts: [
					testerPart(),
					testerPart({ title: 'Types tests', zone: ['packages/types/client.test.ts'] }),
				],
			},
			signal()
		);
		call.catch(() => {});
		await until(() => (reached ? true : undefined));
		await host.stop();
		const restarted = make();
		cleanup.push(() => restarted.stop());
		restarted['launchWorker'] = async () => {};
		restarted.failAfter = 1;
		await restarted.start();
		await until(() => (hireDecisions(prompts).length ? true : undefined));
		expect(restarted.spawned).toHaveLength(1);
		const rows = resolvedHires(events);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			approved: true,
			hired: [{ taskId: restarted.spawned[0], role: 'Tester' }],
			hire: { id: rows[0]!.id },
		});
		expect(hireDecisions(prompts)).toHaveLength(1);
		expect(prompts.at(-1)?.marker).toEqual({
			kind: 'hire-decision',
			hireId: rows[0]!.id,
			approved: true,
		});
		const text = prompts.at(-1)!.text;
		expect(text).toContain('could not start all its workers: crashed');
		expect(text).toContain(`Started: Tester (task ${restarted.spawned[0]})`);
		expect(text).toContain('hire the tester again');
		expect(text).toContain('Do not write them yourself');
		expect(text).not.toContain('Do the other parts yourself');
		expect(await hireDoc(store, task)).toMatchObject({
			byHost: true,
			decision: { approved: true },
		});
	});
	it('a turn that ended while the call was open hears of its testers in a prompt too', async () => {
		const { host, events, prompts } = await setup();
		const spawn = host['spawnWorkerTask'].bind(host);
		let reached = false,
			release!: () => void;
		const gate = new Promise<void>((resolve) => {
			release = resolve;
		});
		host['spawnWorkerTask'] = async (...args: Parameters<typeof spawn>) => {
			reached = true;
			await gate;
			return spawn(...args);
		};
		const call = host.tool('hire_workers', testerInput, signal());
		await until(() => (reached ? true : undefined));
		events.push(turnEnded);
		release();
		expect(await call).toMatchObject({ approved: true, hired: [{ role: 'Tester' }] });
		await until(() => (hireDecisions(prompts).length ? true : undefined));
		const row = resolvedHires(events)[0]!;
		expect(prompts.at(-1)?.marker).toEqual({
			kind: 'hire-decision',
			hireId: row.id,
			approved: true,
		});
		expect(prompts.at(-1)?.text).toContain('hire of testers');
		expect(prompts.at(-1)?.text).toContain('Client tests');
		expect(prompts.at(-1)?.text).not.toContain('The person decided');
	});
	it('an ordinary hire still answers in its call, and as a prompt only when its turn ended meanwhile', async () => {
		const first = await setup();
		const answered = first.host.tool('hire_workers', hireInput, signal());
		const shown = await until(() => pendingHire(first.events));
		await first.host.decideHire({ id: shown.id, approved: false, parts: null });
		expect(await answered).toMatchObject({ approved: false });
		expect(first.prompts).toEqual([]);
		const { host, events, prompts } = await setup();
		const call = host.tool('hire_workers', hireInput, signal());
		const hire = await until(() => pendingHire(events));
		events.push(turnEnded);
		await host.decideHire({ id: hire.id, approved: false, parts: null });
		expect(await call).toMatchObject({ approved: false });
		expect(prompts).toHaveLength(1);
		expect(prompts[0]!.marker).toEqual({ kind: 'hire-decision', hireId: hire.id, approved: false });
		expect(prompts[0]!.text).toContain('The person decided your hire');
		expect(resolvedHires(events)[0]).not.toHaveProperty('hire');
	});
	it('tells the agent in the tool and in its brief', async () => {
		const tool = (mcpTools('auto').list.tools as { name: string; description: string }[]).find(
			(item) => item.name === 'hire_workers'
		)!;
		expect(tool.description).toContain('never mix tester parts with other parts in one call');
		const { store, task } = await setup();
		const context = (await readCrewContext(store, task))!;
		for (const provider of ['claude', 'codex'] as const)
			expect(sessionBrief(context, provider)).toContain('Tests are not yours to write');
	});
});

describe('spec/crew#auto-move: a hire moves a task without isolation into a worktree', () => {
	const readme = (line2: string, line9: string) =>
		['hello', line2, 'c', 'd', 'e', 'f', 'g', 'h', line9, 'j', ''].join('\n');
	/** The project folder before the task: README edited at line 2, an untracked file and a .gitignore of the person's. */
	const dirty = async (repo: string) => {
		await writeFile(join(repo, 'README.md'), readme('b', 'i'));
		await git(repo, 'add', '-A');
		await git(repo, 'commit', '-q', '-m', 'readme');
		await writeFile(join(repo, 'README.md'), readme('person edit', 'i'));
		await writeFile(join(repo, 'scratch.txt'), 'mine\n');
		await writeFile(join(repo, '.gitignore'), 'local.env\n');
	};
	/** The agent's turn: a new file, a changed file, a line of the person's dirty README, and an ignored file its edit tool wrote. */
	async function agentTurn(repo: string, snapshots: Snapshots, events: SessionEvent[]) {
		events.push({ kind: 'turn.started', text: 'go' } as SessionEvent);
		await mkdir(join(repo, 'packages', 'types'), { recursive: true });
		await writeFile(join(repo, 'packages', 'types', 'client.ts'), 'export type Client = {};\n');
		await writeFile(join(repo, 'apps', 'api', 'clients.ts'), 'export const clients = [1];\n');
		await writeFile(join(repo, 'README.md'), readme('person edit', 'agent line'));
		await writeFile(join(repo, 'local.env'), 'SECRET=1\n');
		events.push({
			kind: 'tool.changed',
			patch: {
				id: 'edit-1',
				category: 'edit',
				status: 'completed',
				locations: [{ path: join(repo, 'local.env'), line: null }],
			},
		} as SessionEvent);
		const point = await snapshots.capture('turn');
		events.push({ kind: 'checkpoint.created', checkpoint: point!.id });
		events.push({ kind: 'turn.completed', reason: 'end_turn' } as SessionEvent);
	}
	const twoParts = { summary: hireInput.summary, parts: hireInput.parts.slice(0, 2) };
	it('moves only the task’s own changes, keeps the person’s, and hires from the commit in the worktree', async () => {
		const { repo, store, task, host, make, events, prompts, holds, snapshots, restarted } =
			await setup({
				worktree: false,
				workspace: true,
				before: dirty,
			});
		const status = async () =>
			(await git(repo, 'status', '--porcelain', '--untracked-files=all')).split('\n').sort();
		const statusBefore = await status();
		await agentTurn(repo, snapshots, events);
		// The person adds a file of their own between the agent's turns.
		await mkdir(join(repo, 'docs'));
		await writeFile(join(repo, 'docs', 'person.md'), 'notes\n');
		const call = host.tool('hire_workers', twoParts, new AbortController().signal);
		const hire = await until(() => pendingHire(events));
		await host.decideHire({ id: hire.id, approved: true, parts: null });
		expect(await call).toMatchObject({ approved: true, moving: true });
		expect(events.at(-1)).toMatchObject({
			kind: 'workspace.move',
			state: 'moving',
			repos: ['repo'],
		});
		expect(pendingInputs(records(events)).crewHire).toBeNull();
		expect(host.spawned).toHaveLength(0);
		expect(holds).toHaveLength(1);
		// The host's hold: the last checkpoint is taken outside the agent's turns.
		const restart = await holds[0]!({
			capture: async () => {
				const point = await snapshots.capture('refresh');
				events.push({ kind: 'checkpoint.created', checkpoint: point!.id });
			},
			detach: async () => {},
			// What ran when the host closed the session and the consoles.
			stopped: [
				{ kind: 'command', name: 'Metro' },
				{ kind: 'console', name: 'zsh' },
				{ kind: 'background', name: 'tsc --watch' },
			],
			restart: [{ id: 'metro', name: 'Metro' }],
		});
		expect(restart).toBe(true);
		const moved = await store.task(task);
		expect(moved.launch).toMatchObject({
			isolation: 'worktree',
			branch: 'brigadir/client-details',
			baseRef: 'main',
		});
		const worktree = (await store.projectForTask(task)).path;
		expect(worktree).not.toBe(repo);
		// The worktree: the agent's files, its README line merged onto HEAD without the person's line, nothing of the person's.
		expect(await readFile(join(worktree, 'packages', 'types', 'client.ts'), 'utf8')).toBe(
			'export type Client = {};\n'
		);
		expect(await readFile(join(worktree, 'apps', 'api', 'clients.ts'), 'utf8')).toBe(
			'export const clients = [1];\n'
		);
		expect(await readFile(join(worktree, 'README.md'), 'utf8')).toBe(readme('b', 'agent line'));
		for (const path of ['scratch.txt', '.gitignore', 'docs/person.md', 'local.env'])
			await expect(readFile(join(worktree, path))).rejects.toThrow();
		// The project folder is as it was before the task, plus what the person did meanwhile and what could not move.
		expect(await status()).toEqual([...statusBefore, '?? docs/person.md'].sort());
		expect(await readFile(join(repo, 'README.md'), 'utf8')).toBe(readme('person edit', 'i'));
		await expect(readFile(join(repo, 'packages', 'types', 'client.ts'))).rejects.toThrow();
		expect(await readFile(join(repo, 'local.env'), 'utf8')).toBe('SECRET=1\n');
		// The next host starts in the worktree (its first checkpoint, then the crew host) and finishes the hire.
		await (await Snapshots.open(store, task)).capture('baseline');
		const next = make(true);
		cleanup.push(() => next.stop());
		await next.start();
		await until(() =>
			events.some((event) => event.kind === 'crew.hire.resolved') ? true : undefined
		);
		expect(next.spawned).toHaveLength(2);
		const row = events.findLast((event) => event.kind === 'workspace.move');
		expect(row).toMatchObject({
			state: 'moved',
			branch: 'brigadir/client-details',
			base: 'main',
			stayed: [
				{ path: 'docs/person.md', reason: 'person' },
				{ path: 'local.env', reason: 'ignored' },
			],
			// spec/crew#auto-move: the row names what stopped; the saved command the agent had started runs again in the worktree.
			stopped: [
				{ kind: 'command', name: 'Metro', restarted: true },
				{ kind: 'console', name: 'zsh' },
				{ kind: 'background', name: 'tsc --watch' },
			],
		});
		expect(restarted).toEqual([['metro']]);
		expect(events.findLast((event) => event.kind === 'crew.hire.resolved')).toMatchObject({
			approved: true,
		});
		expect(await git(worktree, 'status', '--porcelain')).toBe('');
		expect(await git(worktree, 'log', '-1', '--format=%s')).toBe('Client details');
		expect(prompts.at(-1)?.text).toContain('The task moved into a worktree');
		// The task's diff counts from the worktree's start: exactly what moved.
		await (await Snapshots.open(store, task)).capture('turn');
		expect((await readChanges(store, task)).files.map((file) => file.path).sort()).toEqual([
			'README.md',
			'apps/api/clients.ts',
			'packages/types/client.ts',
		]);
	}, 30_000);
	it('a move that fails leaves everything where it was and the agent works alone', async () => {
		const { repo, store, task, host, events, prompts, holds, snapshots, restarted } = await setup({
			worktree: false,
			workspace: true,
			before: dirty,
		});
		await store.updateTask(task, {
			launch: {
				isolation: 'in-place',
				branch: '',
				baseRef: 'origin/main',
				setupCommand: 'exit 3',
				scopes: [],
			},
		});
		await agentTurn(repo, snapshots, events);
		const statusBefore = await git(repo, 'status', '--porcelain', '--untracked-files=all');
		const call = host.tool('hire_workers', twoParts, new AbortController().signal);
		const hire = await until(() => pendingHire(events));
		await host.decideHire({ id: hire.id, approved: true, parts: null });
		await call;
		const restart = await holds[0]!({
			capture: async () => {
				await snapshots.capture('refresh');
			},
			detach: async () => {},
			stopped: [{ kind: 'command', name: 'Metro' }],
			restart: [{ id: 'metro', name: 'Metro' }],
		});
		expect(restart).toBe(false);
		// The task stays in the project folder: the command the agent had started runs there again.
		expect(events.findLast((event) => event.kind === 'workspace.move')).toMatchObject({
			state: 'failed',
			message: expect.stringContaining('Setup command failed'),
			stopped: [{ kind: 'command', name: 'Metro', restarted: true }],
		});
		expect(restarted).toEqual([['metro']]);
		expect(events.findLast((event) => event.kind === 'crew.hire.resolved')).toMatchObject({
			approved: false,
			reason: 'no-worktree',
		});
		expect(prompts.at(-1)?.text).toContain('could not move into a worktree');
		expect((await store.task(task)).launch?.isolation).toBe('in-place');
		expect(await git(repo, 'status', '--porcelain', '--untracked-files=all')).toBe(statusBefore);
		expect(await readFile(join(repo, 'packages', 'types', 'client.ts'), 'utf8')).toBe(
			'export type Client = {};\n'
		);
		expect(await git(repo, 'branch', '--list', 'brigadir/*')).toBe('');
		await expect(
			readFile(join(store.root, 'worktrees', task.projectId, task.id, 'README.md'))
		).rejects.toThrow();
		expect(host.spawned).toHaveLength(0);
	}, 30_000);
	it('an ordinary hire that starts half-way after the move still gives the other parts to the agent', async () => {
		const { repo, store, task, host, make, events, prompts, holds, snapshots } = await setup({
			worktree: false,
			workspace: true,
			before: dirty,
		});
		await agentTurn(repo, snapshots, events);
		const call = host.tool('hire_workers', twoParts, new AbortController().signal);
		const hire = await until(() => pendingHire(events));
		await host.decideHire({ id: hire.id, approved: true, parts: null });
		expect(await call).toMatchObject({ approved: true, moving: true });
		expect(
			await holds[0]!({
				capture: async () => {
					const point = await snapshots.capture('refresh');
					events.push({ kind: 'checkpoint.created', checkpoint: point!.id });
				},
				detach: async () => {},
				stopped: [],
				restart: [],
			})
		).toBe(true);
		await (await Snapshots.open(store, task)).capture('baseline');
		const next = make(true);
		cleanup.push(() => next.stop());
		next.failAfter = 1;
		await next.start();
		await until(() => (hireDecisions(prompts).length ? true : undefined));
		expect(next.spawned).toHaveLength(1);
		const row = resolvedHires(events).at(-1)!;
		expect(row).toMatchObject({ id: hire.id, approved: true, hired: [{ role: 'Developer' }] });
		expect(row).not.toHaveProperty('hire');
		const text = prompts.at(-1)!.text;
		expect(text).toContain('could not start all its workers: crashed');
		expect(text).toContain('Do the other parts yourself');
		expect(text).not.toContain('tester');
	}, 30_000);
	const hireFileOf = async (store: SessionStore, task: AgentTask) =>
		JSON.parse(await readFile(join(await store.taskDir(task), 'crew-hire.json'), 'utf8')) as {
			hire: AutoHire;
			decision: { approved: boolean } | null;
			byHost?: boolean;
		};
	it('a hire of testers moves the task too, with no card, and starts in the worktree (spec/crew#auto-tests)', async () => {
		const { repo, store, task, host, make, events, prompts, holds, snapshots } = await setup({
			worktree: false,
			workspace: true,
			before: dirty,
		});
		await agentTurn(repo, snapshots, events);
		const reply = (await host.tool('hire_workers', testerInput, new AbortController().signal)) as {
			note: string;
		};
		expect(reply).toMatchObject({ approved: true, moving: true });
		expect(reply.note).toContain('end your turn');
		expect(reply.note).not.toContain('The person approved');
		expect(carded(events)).toBe(false);
		expect(pendingInputs(records(events)).crewHire).toBeNull();
		expect(events.at(-1)).toMatchObject({ kind: 'workspace.move', state: 'moving' });
		expect(host.spawned).toHaveLength(0);
		const doc = await hireFileOf(store, task);
		expect(doc).toMatchObject({ decision: null, byHost: true });
		expect(holds).toHaveLength(1);
		const restart = await holds[0]!({
			capture: async () => {
				const point = await snapshots.capture('refresh');
				events.push({ kind: 'checkpoint.created', checkpoint: point!.id });
			},
			detach: async () => {},
			stopped: [],
			restart: [],
		});
		expect(restart).toBe(true);
		expect((await store.task(task)).launch).toMatchObject({ isolation: 'worktree' });
		const worktree = (await store.projectForTask(task)).path;
		expect(worktree).not.toBe(repo);
		// The next host starts in the worktree and finishes the hire by itself.
		await (await Snapshots.open(store, task)).capture('baseline');
		const next = make(true);
		cleanup.push(() => next.stop());
		await next.start();
		await until(() => (hireDecisions(prompts).length ? true : undefined));
		expect(next.spawned).toHaveLength(1);
		expect(resolvedHires(events)).toHaveLength(1);
		expect(resolvedHires(events)[0]).toMatchObject({
			id: doc.hire.id,
			approved: true,
			hired: [{ taskId: next.spawned[0], role: 'Tester' }],
			hire: { id: doc.hire.id, parts: [{ title: 'Client tests' }] },
		});
		expect(carded(events)).toBe(false);
		expect(hireDecisions(prompts)).toHaveLength(1);
		expect(prompts.at(-1)?.text).toContain('The task moved into a worktree');
		expect(prompts.at(-1)?.text).toContain('Client tests');
		// The agent's edits are the commit the tester starts from.
		expect(await git(worktree, 'status', '--porcelain')).toBe('');
		expect(await hireFileOf(store, task)).toMatchObject({
			byHost: true,
			decision: { approved: true },
		});
	}, 30_000);
	it('a hire of testers whose move fails is not hired, and its tests are still not the agent’s to write (spec/crew#auto-tests)', async () => {
		const { repo, store, task, host, events, prompts, holds, snapshots } = await setup({
			worktree: false,
			workspace: true,
			before: dirty,
		});
		await store.updateTask(task, {
			launch: {
				isolation: 'in-place',
				branch: '',
				baseRef: 'origin/main',
				setupCommand: 'exit 3',
				scopes: [],
			},
		});
		await agentTurn(repo, snapshots, events);
		expect(
			await host.tool('hire_workers', testerInput, new AbortController().signal)
		).toMatchObject({ approved: true, moving: true });
		const restart = await holds[0]!({
			capture: async () => {
				await snapshots.capture('refresh');
			},
			detach: async () => {},
			stopped: [],
			restart: [],
		});
		expect(restart).toBe(false);
		const rows = resolvedHires(events);
		expect(rows).toHaveLength(1);
		expect(rows[0]).toMatchObject({
			approved: false,
			reason: 'no-worktree',
			hired: [],
			hire: { id: rows[0]!.id, parts: [{ title: 'Client tests' }] },
		});
		expect(isSessionEvent(rows[0])).toBe(true);
		expect(carded(events)).toBe(false);
		expect(prompts.at(-1)?.marker).toEqual({
			kind: 'hire-decision',
			hireId: rows[0]!.id,
			approved: false,
		});
		expect(prompts.at(-1)?.text).toContain('could not move into a worktree');
		expect(prompts.at(-1)?.text).toContain('Do not write them yourself');
		expect(prompts.at(-1)?.text).not.toContain('Do these parts yourself');
		expect(host.spawned).toHaveLength(0);
		expect(await hireFileOf(store, task)).toMatchObject({
			byHost: true,
			decision: { approved: false },
		});
	}, 30_000);
});
const records = (events: SessionEvent[]): EventRecord[] =>
	events.map((event, seq) => ({ schemaVersion: 1, seq, at: new Date().toISOString(), event }));
