import { expect, it } from 'vitest';
import { mkdtemp, rm, writeFile, rename } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ModuleSettings } from './modules';
it('reads the modules from settings.json and follows an atomic write (spec/settings-modules-and-onboarding#modules)', async () => {
	const root = await mkdtemp(join(tmpdir(), 'brigadir-modules-'));
	const settings = new ModuleSettings(root);
	try {
		await settings.load();
		expect(settings.current()).toEqual({
			browser: true,
			simulator: false,
			pullRequests: true,
			commands: true,
			remoteAccess: true,
			notes: true,
			schedules: true,
			slack: false,
			todo: true,
			voice: false,
		});
		const write = async (modules: unknown) => {
			await writeFile(
				join(root, 'settings.tmp'),
				JSON.stringify({ schemaVersion: 1, settings: { modules } })
			);
			await rename(join(root, 'settings.tmp'), join(root, 'settings.json'));
		};
		await write({ browser: false, simulator: true });
		await settings.load();
		expect(settings.current()).toEqual({
			browser: false,
			simulator: true,
			pullRequests: true,
			commands: true,
			remoteAccess: true,
			notes: true,
			schedules: true,
			slack: false,
			todo: true,
			voice: false,
		});
		settings.start();
		const changed = new Promise((resolve) => settings.subscribe(resolve));
		await write({ browser: true, simulator: true, pullRequests: false, commands: true });
		expect(await changed).toEqual({
			browser: true,
			simulator: true,
			pullRequests: false,
			commands: true,
			remoteAccess: true,
			notes: true,
			schedules: true,
			slack: false,
			todo: true,
			voice: false,
		});
		await write({ browser: 'yes' });
		await settings.load();
		expect(settings.current()).toEqual({
			browser: true,
			simulator: false,
			pullRequests: true,
			commands: true,
			remoteAccess: true,
			notes: true,
			schedules: true,
			slack: false,
			todo: true,
			voice: false,
		});
	} finally {
		settings.close();
		await rm(root, { recursive: true, force: true });
	}
});

it('reads the Slack bot name the app writes and tells the sessions when it changes (spec/notifications-slack-notes-and-schedules#slack-bot-name)', async () => {
	const root = await mkdtemp(join(tmpdir(), 'brigadir-bot-name-'));
	const settings = new ModuleSettings(root);
	try {
		await settings.load();
		expect(settings.slackBot()).toBeNull();
		const write = async (name: string | null) => {
			await writeFile(join(root, 'bot.tmp'), JSON.stringify({ schemaVersion: 1, name }));
			await rename(join(root, 'bot.tmp'), join(root, 'slack-bot.json'));
		};
		await write('Jarvis');
		expect(await settings.load()).toBe(true);
		expect(settings.slackBot()).toBe('Jarvis');
		settings.start();
		const changed = new Promise((resolve) => settings.subscribe(resolve));
		await write(null);
		await changed;
		expect(settings.slackBot()).toBeNull();
	} finally {
		settings.close();
		await rm(root, { recursive: true, force: true });
	}
});
