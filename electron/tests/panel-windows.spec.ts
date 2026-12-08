import { refreshChanges } from './refresh-changes';
import { _electron as electron, expect, test } from '@playwright/test';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { openPanelTab } from './layout';
const run = promisify(execFile);
const desktop = resolve('apps/desktop');
const executablePath = createRequire(join(desktop, 'package.json'))('electron') as string;
const env = Object.fromEntries(
	Object.entries(process.env).filter(
		(e): e is [string, string] => typeof e[1] === 'string' && e[0] !== 'ELECTRON_RUN_AS_NODE'
	)
);
/**
 * spec/task-window#detached-panel: a panel tab in a real second window — a file clicked there opens in the main window's
 * work area over IPC, and returning the tab closes the window and brings the list back.
 */
test('a panel tab in its own window opens files in the main window and returns @area:panel', async () => {
	test.setTimeout(60000);
	const root = await mkdtemp(join(tmpdir(), 'brigadir-panel-window-'));
	const repo = join(root, 'repository');
	await mkdir(repo);
	const git = (...args: string[]) => run('git', args, { cwd: repo });
	await git('init', '-q');
	await git('config', 'user.name', 'Fixture');
	await git('config', 'user.email', 'fixture@localhost');
	await writeFile(join(repo, 'example.ts'), 'export const count = 1;\n');
	await git('add', '-A');
	await git('commit', '-qm', 'Baseline');
	const app = await electron.launch({
		executablePath,
		args: [desktop, `--user-data-dir=${join(root, 'profile')}`],
		env: {
			...env,
			BRIGADIR_DATA_DIR: join(root, 'data'),
			BRIGADIR_TEST_AGENT: resolve('packages/transport/fixtures/agent.mjs'),
		},
	});
	const page = await app.firstWindow();
	let key: { projectId: string; id: string } | undefined;
	try {
		await app.evaluate(({ dialog }, path) => {
			dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
		}, repo);
		await page.getByRole('button', { name: 'Add a project…' }).click();
		await page.getByRole('button', { name: 'New task · repository' }).click();
		await page.getByRole('textbox', { name: 'Message', exact: true }).fill('hello');
		await page.getByRole('radio', { name: 'No isolation', exact: true }).click();
		await page.getByRole('button', { name: 'Start', exact: true }).click();
		await expect(page.getByRole('log')).toContainText('world', { timeout: 20000 });
		key = await page.evaluate(async () => {
			const task = (await window.brigadir.readWorkspace()).tasks[0]!;
			return { projectId: task.projectId, id: task.id };
		});
		await writeFile(join(repo, 'example.ts'), 'export const count = 2;\n');
		await refreshChanges(page);
		await openPanelTab(page, 'changes');

		const opened = app.waitForEvent('window');
		await page.getByTestId('panel-detach').click();
		const panel = await opened;
		await panel.waitForLoadState('domcontentloaded');
		await expect(panel.locator('[data-panel-window="changes"]')).toBeVisible();
		// The main window keeps the tab with a placeholder instead of the list.
		await expect(page.getByRole('button', { name: 'Return here', exact: true })).toBeVisible();
		await expect(page.getByRole('list', { name: 'Files', exact: true })).toHaveCount(0);

		// A file clicked in the separate window opens its diff there, beside the list; the main work area stays as it was.
		const diffsBefore = await page.getByRole('log', { name: 'Diff', exact: true }).count();
		await panel
			.getByRole('list', { name: 'Files', exact: true })
			.getByRole('button', { name: /example.ts/ })
			.click();
		await expect(panel.getByRole('log', { name: 'Diff', exact: true })).toContainText(
			'export const count = 2;'
		);
		await expect(page.getByRole('log', { name: 'Diff', exact: true })).toHaveCount(diffsBefore);

		// Returning the tab closes its window and brings the list back.
		const closed = panel.waitForEvent('close');
		await panel.getByTestId('panel-attach').click();
		await closed;
		await expect(
			page
				.getByRole('list', { name: 'Files', exact: true })
				.getByRole('button', { name: /example.ts/ })
		).toBeVisible();
	} finally {
		if (key)
			await page
				.evaluate(async (key) => {
					await window.brigadir.sendCommand(key, { kind: 'shutdown' }).catch(() => {});
				}, key)
				.catch(() => {});
		await app.close();
		await rm(root, { recursive: true, force: true });
	}
});
