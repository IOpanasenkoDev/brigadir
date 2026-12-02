import { mkdtemp, readFile, rm, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, expect } from 'vitest';
import { NotesStore } from './notes';
test('keeps a note as a plain .md file with its project and tasks beside it', async () => {
	const root = await mkdtemp(join(tmpdir(), 'notes-'));
	try {
		const store = new NotesStore(root);
		const id = await store.create('business', '# Checkout після релізу 57\n\n- Кнопка «Далі»\n');
		expect(await readFile(join(root, 'notes', `${id}.md`), 'utf8')).toBe(
			'# Checkout після релізу 57\n\n- Кнопка «Далі»\n'
		);
		const meta = JSON.parse(await readFile(join(root, 'notes', `${id}.json`), 'utf8'));
		expect(meta).toMatchObject({ schemaVersion: 1, project: 'business', tasks: [] });
		await store.addTask(id, { taskId: 'phone-checks', projectId: 'business' });
		await store.setProject(id, null);
		expect(await store.read(id)).toMatchObject({
			id,
			title: 'Checkout після релізу 57',
			project: null,
			tasks: 1,
		});
		await store.write(id, 'Ідеї на тиждень\n');
		expect((await store.list()).map((n) => n.title)).toEqual(['Ідеї на тиждень']);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
test('reads a note written by hand without its JSON and skips other files', async () => {
	const root = await mkdtemp(join(tmpdir(), 'notes-'));
	try {
		const store = new NotesStore(root);
		await store.dir();
		await writeFile(join(root, 'notes', 'note-hand1.md'), '## Hand made');
		await writeFile(join(root, 'notes', 'README.txt'), 'not a note');
		await writeFile(join(root, 'notes', 'other.md'), 'not a note id');
		expect(await store.list()).toEqual([
			expect.objectContaining({ id: 'note-hand1', title: 'Hand made', project: null, tasks: 0 }),
		]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
test('deletes the text, the JSON and the chat folder; a late save does not bring the note back', async () => {
	const root = await mkdtemp(join(tmpdir(), 'notes-'));
	try {
		const store = new NotesStore(root);
		const id = await store.create(null);
		await writeFile(join(await store.noteDir(id), 'chat.jsonl'), '');
		await store.delete(id);
		await expect(store.write(id, 'late')).rejects.toThrow();
		expect(await readdir(join(root, 'notes'))).toEqual([]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
test('refuses ids that are not note ids', async () => {
	const root = await mkdtemp(join(tmpdir(), 'notes-'));
	try {
		const store = new NotesStore(root);
		await expect(store.read('../settings')).rejects.toThrow();
		await expect(store.write('settings', 'x')).rejects.toThrow();
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
test("links a task under the lines it came from and keeps it among the note's tasks", async () => {
	const root = await mkdtemp(join(tmpdir(), 'notes-'));
	try {
		const store = new NotesStore(root);
		const id = await store.create(null, '# Bugs\n- one\n- two\n');
		await store.linkTask(id, { projectId: 'business', taskId: 'phone' }, 'Phone checks', 2);
		expect((await store.read(id)).text).toBe(
			'# Bugs\n- one\n→ [Phone checks](brigadir://task/business/phone)\n- two\n'
		);
		expect((await store.read(id)).tasks).toBe(1);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
test('edits the text in one turn of the write queue: a write queued meanwhile reads the edited text', async () => {
	const root = await mkdtemp(join(tmpdir(), 'notes-'));
	try {
		const store = new NotesStore(root);
		const id = await store.create(null, '# Plan\n');
		const [first, second] = await Promise.all([
			store.edit(id, (text) => `${text}\nfirst\n`),
			store.edit(id, (text) => `${text}second\n`),
		]);
		expect(first.text).toBe('# Plan\n\nfirst\n');
		expect(second.text).toBe('# Plan\n\nfirst\nsecond\n');
		expect(await readFile(join(root, 'notes', `${id}.md`), 'utf8')).toBe(second.text);
		await store.delete(id);
		await expect(store.edit(id, (text) => text)).rejects.toThrow();
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
test('lists a note over the limit by the start of its text instead of dropping it', async () => {
	const root = await mkdtemp(join(tmpdir(), 'notes-'));
	try {
		const store = new NotesStore(root);
		await store.dir();
		await writeFile(join(root, 'notes', 'note-big1.md'), `# Big log\n${'x'.repeat(600 * 1024)}\n`);
		await writeFile(join(root, 'notes', 'note-small1.md'), 'Small');
		expect(await store.list()).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ id: 'note-big1', title: 'Big log', tooLarge: true }),
				expect.objectContaining({ id: 'note-small1', title: 'Small' }),
			])
		);
		expect((await store.list()).find((n) => n.id === 'note-small1')).not.toHaveProperty('tooLarge');
		await expect(store.read('note-big1')).rejects.toThrow();
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
test('searches titles and text, case-insensitive; a note over the limit by its title', async () => {
	const root = await mkdtemp(join(tmpdir(), 'notes-'));
	try {
		const store = new NotesStore(root);
		const plan = await store.create(null, '# Plan\n\nCall the Courier service\n');
		const ideas = await store.create('business', '# Ideas\n\n- dark mode\n');
		await writeFile(
			join(root, 'notes', 'note-big1.md'),
			`# Courier log\n${'x'.repeat(600 * 1024)}\n`
		);
		expect((await store.search('courier')).sort()).toEqual(['note-big1', plan].sort());
		expect(await store.search('IDEAS')).toEqual([ideas]);
		expect(await store.search('xxxx')).toEqual([]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
test("clears a removed project from its notes and leaves the others' projects", async () => {
	const root = await mkdtemp(join(tmpdir(), 'notes-'));
	try {
		const store = new NotesStore(root);
		const a = await store.create('client', 'A');
		const b = await store.create('brigadir', 'B');
		expect(await store.clearProject('client')).toEqual([a]);
		expect((await store.read(a)).project).toBeNull();
		expect((await store.read(b)).project).toBe('brigadir');
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
