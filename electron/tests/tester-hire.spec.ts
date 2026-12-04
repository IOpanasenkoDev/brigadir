import { _electron as electron, expect, test, type Page } from '@playwright/test';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { defaultAppSettings } from '../packages/core/src/settings';
import { builtinAgentTemplates, templateLookup } from '../packages/core/src/crew';
import { crewPalette } from '../packages/core/src/crew-compose';

const run = promisify(execFile);
const desktop = resolve('apps/desktop'),
	executablePath = createRequire(join(desktop, 'package.json'))('electron') as string,
	fixtureAgent = resolve('packages/transport/fixtures/agent.mjs');
const env = Object.fromEntries(
	Object.entries(process.env).filter(
		(entry): entry is [string, string] =>
			typeof entry[1] === 'string' && entry[0] !== 'ELECTRON_RUN_AS_NODE'
	)
);
const send = async (page: Page, text: string) => {
	const message = page.getByRole('textbox', { name: 'Message', exact: true });
	await message.click();
	await page.keyboard.insertText(text);
	await page.keyboard.press('Enter');
};
/** A project with one commit, the settings, and the app on the scripted crew agent. */
const seed = async (prefix: string) => {
	const root = await mkdtemp(join(tmpdir(), prefix)),
		repo = join(root, 'repo'),
		data = join(root, 'data'),
		tasks = join(data, 'projects/project/tasks');
	await mkdir(repo);
	const git = (...args: string[]) =>
		run('git', args, {
			cwd: repo,
			env: {
				...process.env,
				GIT_AUTHOR_NAME: 'T',
				GIT_AUTHOR_EMAIL: 't@x',
				GIT_COMMITTER_NAME: 'T',
				GIT_COMMITTER_EMAIL: 't@x',
			},
		});
	await git('init', '-q', '-b', 'main');
	await writeFile(join(repo, 'README.md'), 'hello\n');
	await git('add', '-A');
	await git('commit', '-q', '-m', 'init');
	await mkdir(tasks, { recursive: true });
	await writeFile(
		join(data, 'projects/project/project.json'),
		JSON.stringify({ schemaVersion: 1, project: { id: 'project', name: 'repo', path: repo } })
	);
	await writeFile(
		join(data, 'settings.json'),
		JSON.stringify({
			schemaVersion: 1,
			settings: {
				appearance: 'light',
				language: 'en',
				agents: { ...defaultAppSettings.agents, enabled: { claude: true, codex: false } },
			},
		})
	);
	const launch = () =>
		electron.launch({
			executablePath,
			args: [desktop, `--user-data-dir=${join(root, 'profile')}`],
			env: {
				...env,
				BRIGADIR_DATA_DIR: data,
				BRIGADIR_TEST_AGENT: fixtureAgent,
				BRIGADIR_FIXTURE_SCENARIO: 'crew',
			},
		});
	return { root, tasks, launch };
};
type Row = { seq: number; event: { kind: string } & Record<string, unknown> };
/** The task's journal on disk: what the host wrote, not what the window shows. */
const journal = async (tasks: string, id: string): Promise<Row[]> =>
	(await readFile(join(tasks, id, 'events.jsonl'), 'utf8'))
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line) as Row);
const of = (rows: Row[], kind: string) => rows.filter((row) => row.event.kind === kind);
/** Every status the task's document held while watched. */
const watchStatus = (tasks: string, id: string) => {
	const seen = new Set<string>();
	const timer = setInterval(() => {
		void readFile(join(tasks, id, 'task.json'), 'utf8')
			.then((text) => seen.add((JSON.parse(text) as { task: { status: string } }).task.status))
			.catch(() => {});
	}, 25);
	return { seen, stop: () => clearInterval(timer) };
};
/** Every hire card that mounts in the window from now on is remembered. */
const watchCards = (page: Page) =>
	page.evaluate(() => {
		const seen: string[] = [];
		(window as unknown as { hireCards: string[] }).hireCards = seen;
		const look = () =>
			document.querySelectorAll('[data-hire-id]').forEach((card) => {
				const id = card.getAttribute('data-hire-id') ?? '';
				if (!seen.includes(id)) seen.push(id);
			});
		new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
		look();
	});
const cardsSeen = (page: Page) =>
	page.evaluate(() => (window as unknown as { hireCards?: string[] }).hireCards ?? null);
const tester = {
		title: 'Client tests',
		role: 'Tester',
		zone: ['src/clients.test.ts'],
		lines: 12,
		files: 1,
		prompt: 'Cover the clients list.',
	},
	developer = {
		title: 'API',
		role: 'Developer',
		zone: ['apps/api/**'],
		lines: 300,
		prompt: 'Build the API.',
	};
const hire = (summary: string, parts: object[]) =>
	`@call hire_workers ${JSON.stringify({ summary, parts })}`;

// spec/crew#auto-tests, spec/reviews#class-raise: a real host decides a hire of testers itself — no card, no `needs-you`, the class stays —
// while a call that mixes them is refused and an ordinary hire keeps its card and raises the class.
test('a hire of testers starts without a card and leaves the class; an ordinary hire keeps both @area:crew', async () => {
	test.setTimeout(240_000);
	const { root, tasks, launch } = await seed('brigadir-tester-hire-');
	const app = await launch();
	let status: ReturnType<typeof watchStatus> | undefined;
	try {
		const page = await app.firstWindow();
		const task = await page.evaluate(async () => {
			const options = await window.brigadir.readLaunchSettings('project'),
				task = await window.brigadir.createTask(
					'project',
					'Tester hire',
					'claude',
					'gui',
					false,
					{
						...options,
						isolation: 'worktree',
						branch: 'brigadir/tester-hire',
						baseRef: 'main',
						setupCommand: '',
					},
					{ auto: true }
				);
			await window.brigadir.startSession(task);
			return task;
		});
		const rows = () => journal(tasks, task.id),
			turns = async () => of(await rows(), 'turn.completed').length;
		await expect.poll(turns, { timeout: 60_000 }).toBe(1);
		await page.locator(`[data-sidebar-task="${task.id}"]`).click();
		await expect(page.locator('[data-composer-environment]')).toHaveAttribute(
			'data-isolation',
			'worktree',
			{ timeout: 30_000 }
		);
		await watchCards(page);
		status = watchStatus(tasks, task.id);
		const summaries = page.locator('[data-hire-summary]');

		// A tester's part beside another part: refused, nothing hired, nothing asked.
		await send(page, hire('API and its tests.', [developer, tester]));
		await expect.poll(turns, { timeout: 60_000 }).toBe(2);
		expect(
			(await rows()).filter((row) =>
				['crew.hire.requested', 'crew.hire.resolved', 'crew.worker.created'].includes(
					row.event.kind
				)
			)
		).toEqual([]);
		await expect(summaries).toHaveCount(0);
		expect(await cardsSeen(page)).toEqual([]);

		// Testers only, a part far under the size gate: the host hires at once.
		await send(
			page,
			[
				'@write src/clients.ts export const clients = [];',
				hire('The list needs tests.', [tester]),
			].join('\n')
		);
		await expect(summaries).toHaveCount(1, { timeout: 90_000 });
		await expect(summaries).toHaveAttribute('data-approved', 'true');
		await expect(page.locator('[data-crew-workers]')).toBeVisible();
		// spec/chat-turns-plans-and-questions#hire-card: the row stands where a card would have: before the commit for the hire and its worker.
		expect(
			await page.evaluate(() => {
				const row = document.querySelector('[data-hire-summary]'),
					after = (selector: string) => {
						const other = document.querySelector(selector);
						return (
							!!row &&
							!!other &&
							(row.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
						);
					};
				return [after('[data-crew-row="lead-commit"]'), after('[data-crew-row="worker"]')];
			})
		).toEqual([true, true]);
		// The tester is back and the agent has read its report: whatever the hire sets off is journaled by now.
		await expect
			.poll(
				async () => {
					const all = await rows(),
						report = of(all, 'crew.report')[0];
					return !!report && of(all, 'turn.completed').some((row) => row.seq > report.seq);
				},
				{ timeout: 90_000 }
			)
			.toBe(true);
		const decided = await rows(),
			byHost = of(decided, 'crew.hire.resolved');
		expect(byHost).toHaveLength(1);
		expect(byHost[0]!.event).toMatchObject({ approved: true, hire: { id: byHost[0]!.event.id } });
		expect(byHost[0]!.event.hired).toHaveLength(1);
		expect(of(decided, 'crew.worker.created')).toHaveLength(1);
		expect(of(decided, 'crew.hire.requested')).toEqual([]);
		expect(of(decided, 'task.class')).toEqual([]);
		expect(of(decided, 'task-review.started')).toEqual([]);
		expect(await cardsSeen(page)).toEqual([]);
		expect([...status.seen]).not.toContain('needs-you');

		// An ordinary hire in the same task: its card waits for the person, and the approval makes the task Large.
		await send(page, hire('The API is apart.', [developer]));
		const card = page.locator('[data-hire-id]');
		await expect(card).toBeVisible({ timeout: 90_000 });
		await expect.poll(() => [...status!.seen], { timeout: 30_000 }).toContain('needs-you');
		await card.getByRole('button', { name: 'Hire', exact: true }).click();
		await expect(summaries).toHaveCount(2, { timeout: 120_000 });
		await expect(summaries.nth(1)).toHaveAttribute('data-approved', 'true');
		await expect
			.poll(async () => of(await rows(), 'task.class').length, { timeout: 60_000 })
			.toBe(1);
		const all = await rows(),
			asked = of(all, 'crew.hire.requested'),
			approved = of(all, 'crew.hire.resolved')[1]!,
			raised = of(all, 'task.class')[0]!;
		expect(asked).toHaveLength(1);
		expect(approved.event).toMatchObject({
			id: (asked[0]!.event.hire as { id: string }).id,
			approved: true,
		});
		expect(approved.event).not.toHaveProperty('hire');
		expect(raised.event).toMatchObject({ class: 'large', by: 'host', cause: 'hire' });
		expect(raised.seq).toBeGreaterThan(approved.seq);
		// Both decided rows stand in the chat, each at its own hire.
		await expect(summaries.nth(0)).toHaveAttribute(
			'data-hire-summary',
			String(byHost[0]!.event.id)
		);
		await expect(summaries.nth(1)).toHaveAttribute('data-hire-summary', String(approved.event.id));
	} finally {
		status?.stop();
		await app.close();
		await run('pkill', ['-f', root]).catch(() => {});
		await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	}
});

// spec/crew#auto-tests, spec/crew#auto-move: in the project's checkout the same hire first moves the task into a worktree, still without a
// card; the host that restarts there starts the tester.
test('a hire of testers moves a task without isolation into a worktree without a card @area:crew', async () => {
	test.setTimeout(240_000);
	const { root, tasks, launch } = await seed('brigadir-tester-move-');
	const roles = crewPalette(
		builtinAgentTemplates,
		{ lookup: templateLookup([...builtinAgentTemplates]), defaultProvider: 'claude' },
		[]
	).templates;
	await mkdir(join(tasks, 'task'));
	await writeFile(
		join(tasks, 'task/task.json'),
		JSON.stringify({
			schemaVersion: 1,
			task: {
				id: 'task',
				projectId: 'project',
				title: 'Client details',
				status: 'done',
				provider: 'claude',
				prompt: 'Client details',
				auto: { roles, budget: { minutes: 40, tokens: 400000 } },
			},
		})
	);
	const app = await launch();
	let status: ReturnType<typeof watchStatus> | undefined;
	try {
		const page = await app.firstWindow();
		await page.getByText('Client details', { exact: true }).first().click();
		await page.getByRole('main').getByRole('button', { name: 'Start', exact: true }).click();
		await expect(page.getByText('The host is disconnected.')).toBeHidden({ timeout: 30_000 });
		await expect(page.locator('[data-composer-environment]')).toHaveAttribute(
			'data-isolation',
			'in-place',
			{ timeout: 30_000 }
		);
		await watchCards(page);
		status = watchStatus(tasks, 'task');
		await send(
			page,
			[
				'@write src/clients.ts export const clients = [];',
				hire('The list needs tests.', [tester]),
			].join('\n')
		);
		await expect(page.locator('[data-crew-row="workspace-move"]')).toHaveAttribute(
			'data-state',
			'moved',
			{ timeout: 120_000 }
		);
		const summary = page.locator('[data-hire-summary]');
		await expect(summary).toHaveCount(1, { timeout: 60_000 });
		await expect(summary).toHaveAttribute('data-approved', 'true');
		await expect(page.locator('[data-composer-environment]')).toHaveAttribute(
			'data-isolation',
			'worktree',
			{ timeout: 30_000 }
		);
		await expect(page.locator('[data-crew-workers]')).toBeVisible({ timeout: 30_000 });
		const all = await journal(tasks, 'task'),
			resolved = of(all, 'crew.hire.resolved');
		expect(resolved).toHaveLength(1);
		expect(resolved[0]!.event).toMatchObject({
			approved: true,
			hire: { id: resolved[0]!.event.id },
		});
		expect(resolved[0]!.event.hired).toHaveLength(1);
		expect(of(all, 'crew.hire.requested')).toEqual([]);
		expect(of(all, 'task.class')).toEqual([]);
		// The window was not reloaded on the way, so the watch saw every card there was: none.
		expect(await cardsSeen(page)).toEqual([]);
		expect([...status.seen]).not.toContain('needs-you');
	} finally {
		status?.stop();
		await app.close();
		await run('pkill', ['-f', root]).catch(() => {});
		await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
	}
});
