import { mkdir, open, readdir, readFile, rm, stat, unlink } from 'node:fs/promises';
import {
	isNoteId,
	isNoteMeta,
	isRecord,
	newNoteId,
	noteMaxBytes,
	noteTaskLine,
	noteTitle,
	withNoteTaskLine,
	type NoteDocument,
	type NoteMeta,
	type NoteSummary,
	type NoteTaskLink,
} from '@brigadir/core';
import { atomicJson, atomicText, safePath, SessionStore } from './session';
import { ReadFailure } from './index';
const missing = (e: unknown) => isRecord(e) && e.code === 'ENOENT';
/**
 * spec/notifications-slack-notes-and-schedules#notes: notes as plain files — `notes/<id>.md` is the text, `notes/<id>.json` its project and tasks, `notes/<id>/`
 * the files of its chat. Writes go one after another, like the template store, so a debounced save never overtakes the
 * one before it.
 */
export class NotesStore {
	private tail: Promise<unknown> = Promise.resolve();
	constructor(readonly root: string) {}
	static async at(dataDir?: string) {
		return new NotesStore((await SessionStore.at(dataDir)).root);
	}
	waitForWrites() {
		return this.tail;
	}
	private serial<T>(work: () => Promise<T>) {
		const result = this.tail.catch(() => {}).then(work);
		this.tail = result;
		return result;
	}
	async dir() {
		const dir = await safePath(this.root, 'notes');
		await mkdir(dir, { recursive: true, mode: 0o700 });
		return dir;
	}
	private async path(id: string, ext: '.md' | '.json') {
		if (!isNoteId(id)) throw new ReadFailure('invalid_document');
		return safePath(this.root, 'notes', `${id}${ext}`);
	}
	/** spec/notifications-slack-notes-and-schedules#notes: the note's chat journal, `notes/<id>.chat.jsonl`. */
	async chatPath(id: string) {
		if (!isNoteId(id)) throw new ReadFailure('invalid_document');
		await this.dir();
		return safePath(this.root, 'notes', `${id}.chat.jsonl`);
	}
	/** The absolute path of the note's text. */
	async textPath(id: string) {
		return this.path(id, '.md');
	}
	/** The note's own folder (its chat journal); made on demand. */
	async noteDir(id: string) {
		if (!isNoteId(id)) throw new ReadFailure('invalid_document');
		const dir = await safePath(this.root, 'notes', id);
		await mkdir(dir, { recursive: true, mode: 0o700 });
		return dir;
	}
	private async meta(id: string): Promise<NoteMeta> {
		try {
			const value: unknown = JSON.parse(await readFile(await this.path(id, '.json'), 'utf8'));
			if (isNoteMeta(value)) return value;
		} catch (e) {
			if (!missing(e) && !(e instanceof SyntaxError)) throw e;
		}
		// A note written by hand, without its JSON, is a note without a project.
		return { schemaVersion: 1, project: null, createdAt: new Date(0).toISOString(), tasks: [] };
	}
	async read(id: string): Promise<NoteDocument> {
		const file = await this.path(id, '.md');
		const info = await stat(file);
		if (info.size > noteMaxBytes) throw new ReadFailure('invalid_document');
		const text = await readFile(file, 'utf8');
		const meta = await this.meta(id);
		return {
			id,
			text,
			title: noteTitle(text),
			project: meta.project,
			updatedAt: info.mtime.toISOString(),
			tasks: meta.tasks.length,
			taskKeys: meta.tasks.map((task) => `${task.projectId}/${task.taskId}`),
		};
	}
	private async ids() {
		return (await readdir(await this.dir()))
			.filter((name) => name.endsWith('.md'))
			.map((name) => name.slice(0, -3))
			.filter(isNoteId);
	}
	/** spec/notifications-slack-notes-and-schedules#note-file: a note over the limit is listed by the start of its text, never dropped. */
	private async summary(id: string): Promise<NoteSummary> {
		const file = await this.path(id, '.md');
		const info = await stat(file);
		if (info.size <= noteMaxBytes) {
			const { text: _text, ...summary } = await this.read(id);
			return summary;
		}
		const handle = await open(file, 'r');
		let head: string;
		try {
			const buffer = Buffer.alloc(64 * 1024);
			const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
			head = buffer.subarray(0, bytesRead).toString('utf8');
		} finally {
			await handle.close();
		}
		const meta = await this.meta(id);
		return {
			id,
			title: noteTitle(head),
			project: meta.project,
			updatedAt: info.mtime.toISOString(),
			tasks: meta.tasks.length,
			taskKeys: meta.tasks.map((task) => `${task.projectId}/${task.taskId}`),
			tooLarge: true,
		};
	}
	async list(): Promise<NoteSummary[]> {
		const notes = await Promise.all(
			(await this.ids()).map((id) => this.summary(id).catch(() => null))
		);
		return notes
			.filter((note): note is NoteSummary => note !== null)
			.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
	}
	/**
	 * spec/notifications-slack-notes-and-schedules#notes-entry: the notes whose title or text holds `query`, case-insensitive. A note over the limit is
	 * matched by its title only.
	 */
	async search(query: string): Promise<string[]> {
		const needle = query.trim().toLocaleLowerCase();
		const found = await Promise.all(
			(await this.ids()).map(async (id) => {
				try {
					const info = await stat(await this.path(id, '.md'));
					const { title, text } =
						info.size > noteMaxBytes
							? { title: (await this.summary(id)).title, text: '' }
							: await this.read(id);
					return !needle ||
						title.toLocaleLowerCase().includes(needle) ||
						text.toLocaleLowerCase().includes(needle)
						? id
						: null;
				} catch {
					return null;
				}
			})
		);
		return found.filter((id): id is string => id !== null);
	}
	create(project: string | null, text = '', now = new Date()) {
		return this.serial(async () => {
			await this.dir();
			let id = newNoteId(now.getTime());
			while (
				await stat(await this.path(id, '.md')).then(
					() => true,
					() => false
				)
			)
				id = newNoteId(now.getTime());
			const meta: NoteMeta = { schemaVersion: 1, project, createdAt: now.toISOString(), tasks: [] };
			await atomicJson(await this.path(id, '.json'), meta);
			await atomicText(await this.path(id, '.md'), text);
			return id;
		});
	}
	write(id: string, text: string) {
		return this.serial(async () => {
			if (Buffer.byteLength(text) > noteMaxBytes) throw new ReadFailure('invalid_document');
			const file = await this.path(id, '.md');
			await stat(file); // a deleted note is not written back by a late save
			await atomicText(file, text);
			return (await stat(file)).mtime.toISOString();
		});
	}
	/**
	 * spec/notifications-slack-notes-and-schedules#note-concurrent: read, change and write the text in one turn of the write queue, so no other
	 * write lands between the read and the write. The written text and its time.
	 */
	edit(id: string, change: (text: string) => string) {
		return this.serial(async () => {
			const file = await this.path(id, '.md');
			const text = change(await readFile(file, 'utf8'));
			if (Buffer.byteLength(text) > noteMaxBytes) throw new ReadFailure('invalid_document');
			await atomicText(file, text);
			return { text, updatedAt: (await stat(file)).mtime.toISOString() };
		});
	}
	private update(id: string, change: (meta: NoteMeta) => NoteMeta) {
		return this.serial(async () => {
			await stat(await this.path(id, '.md'));
			await atomicJson(await this.path(id, '.json'), change(await this.meta(id)));
		});
	}
	/** spec/notifications-slack-notes-and-schedules#notes: the task joins the note and its link goes into the text, in one write. */
	linkTask(id: string, link: NoteTaskLink, title: string, after: number | null) {
		return this.serial(async () => {
			const file = await this.path(id, '.md');
			const text = await readFile(file, 'utf8');
			await atomicText(
				file,
				withNoteTaskLine(text, noteTaskLine(title, link.projectId, link.taskId), after)
			);
			const meta = await this.meta(id);
			await atomicJson(await this.path(id, '.json'), {
				...meta,
				tasks: [...meta.tasks.filter((t) => t.taskId !== link.taskId), link],
			});
		});
	}
	setProject(id: string, project: string | null) {
		return this.update(id, (meta) => ({ ...meta, project }));
	}
	/** spec/notifications-slack-notes-and-schedules#note-file: a removed project's notes become notes without a project. The ids changed. */
	clearProject(project: string) {
		return this.serial(async () => {
			const changed: string[] = [];
			for (const id of await this.ids()) {
				const meta = await this.meta(id);
				if (meta.project !== project) continue;
				await atomicJson(await this.path(id, '.json'), { ...meta, project: null });
				changed.push(id);
			}
			return changed;
		});
	}
	addTask(id: string, link: NoteTaskLink) {
		return this.update(id, (meta) => ({
			...meta,
			tasks: [...meta.tasks.filter((t) => t.taskId !== link.taskId), link],
		}));
	}
	delete(id: string) {
		return this.serial(async () => {
			for (const ext of ['.md', '.json'] as const)
				await unlink(await this.path(id, ext)).catch((e) => {
					if (!missing(e)) throw e;
				});
			await unlink(await safePath(this.root, 'notes', `${id}.chat.jsonl`)).catch((e) => {
				if (!missing(e)) throw e;
			});
			await rm(await safePath(this.root, 'notes', id), { recursive: true, force: true });
		});
	}
}
