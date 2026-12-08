import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open } from 'node:fs/promises';
import { join } from 'node:path';
import { atomicJson, readDocument } from '@brigadir/persistence';
import {
	isRecord,
	memoryActive,
	memoryDocOf,
	memoryLimits,
	memoryMatch,
	memoryMessages,
	memorySecret,
	type MemoryAction,
	type MemoryDoc,
	type MemoryEntry,
	type MemoryKind,
	type MemoryPerson,
	type MemorySource,
	type MemoryTask,
} from '@brigadir/core';

export type MemorySave = {
	kind: MemoryKind;
	text: string;
	/** A project's id. */
	project?: string | null;
	person?: MemoryPerson | null;
};
/** What a save did: a new entry, a changed one (its old text in `previous`), or nothing new. */
export type MemorySaved = { entry: MemoryEntry; change: 'added' | 'updated' | 'same' };

/**
 * spec/settings-modules-and-onboarding#memory-store: `assistant/memory.json`, owned by main. Writes queue; every change reaches the windows
 * (`changed`). The memory pass's byte cursors per task live beside it in `memory-cursors.json`.
 */
export class BrigadirMemory {
	private queue: Promise<unknown> = Promise.resolve();
	private cache: MemoryDoc | null = null;
	constructor(
		private readonly deps: {
			/** `~/.brigadir/assistant` */
			root: string;
			changed(doc: MemoryDoc): void;
			now?(): Date;
		}
	) {}
	private now() {
		return (this.deps.now?.() ?? new Date()).toISOString();
	}
	private get file() {
		return join(this.deps.root, 'memory.json');
	}
	async read(): Promise<MemoryDoc> {
		if (this.cache) return this.cache;
		const doc = await readDocument(this.file, 4 * 1024 * 1024)
			.then(memoryDocOf)
			.catch(() => memoryDocOf(null));
		this.cache ??= doc;
		return this.cache;
	}
	/** One read-modify-write at a time; the file and the windows get the result. */
	private change<T>(work: (entries: MemoryEntry[]) => T): Promise<T> {
		const run = this.queue.then(async () => {
			const entries = (await this.read()).entries.map((entry) => ({ ...entry }));
			const result = work(entries);
			const doc: MemoryDoc = { schemaVersion: 1, entries };
			await mkdir(this.deps.root, { recursive: true, mode: 0o700 });
			await atomicJson(this.file, doc);
			this.cache = doc;
			this.deps.changed(doc);
			return result;
		});
		this.queue = run.catch(() => {});
		return run;
	}
	/** spec/settings-modules-and-onboarding#memory-tools: `memory_save` — a new entry, or the entry of the same person or text changed. */
	save(input: MemorySave, source: MemorySource): Promise<MemorySaved> {
		const text = clean(input.text);
		return this.change((entries) => {
			const now = this.now();
			const found = memoryMatch(entries, {
				kind: input.kind,
				text,
				...(input.person ? { person: input.person } : {}),
			});
			if (found) {
				const same = found.text.trim() === text;
				if (!same) {
					found.previous = found.text;
					found.text = text;
					delete found.undone;
				}
				if (input.person) found.person = { ...found.person, ...input.person };
				if (input.project) found.project = input.project;
				found.source = source;
				found.updated = now;
				found.seen = same ? found.seen : false;
				return { entry: { ...found }, change: same ? ('same' as const) : ('updated' as const) };
			}
			if (entries.filter(memoryActive).length >= memoryLimits.entries)
				throw new Error(memoryMessages.full);
			const entry: MemoryEntry = {
				id: randomUUID(),
				kind: input.kind,
				text,
				...(input.project ? { project: input.project } : {}),
				...(input.person ? { person: input.person } : {}),
				source,
				created: now,
				updated: now,
				seen: false,
			};
			entries.push(entry);
			prune(entries);
			return { entry, change: 'added' as const };
		});
	}
	/** `memory_update`: the entry's new text; the old one stays as `previous` for Undo. */
	update(id: string, value: string, source?: MemorySource): Promise<MemorySaved> {
		const text = clean(value);
		return this.change((entries) => {
			const entry = live(entries, id);
			if (entry.text.trim() === text) return { entry: { ...entry }, change: 'same' as const };
			entry.previous = entry.text;
			entry.text = text;
			delete entry.undone;
			if (source) entry.source = source;
			entry.updated = this.now();
			entry.seen = false;
			return { entry: { ...entry }, change: 'updated' as const };
		});
	}
	/** `memory_forget` and Forget on the screen: the entry is gone, its notices too. */
	forget(id: string): Promise<MemoryEntry> {
		return this.change((entries) => {
			const index = entries.findIndex((entry) => entry.id === id);
			if (index < 0) throw new Error(memoryMessages.gone);
			return entries.splice(index, 1)[0]!;
		});
	}
	/**
	 * spec/settings-modules-and-onboarding#memory-notices: Undo of a notice — a new entry leaves memory (its row stays, `Undone`), an updated
	 * one gets its old text back; only while the entry still holds the text the notice showed.
	 */
	undo(id: string, shown: string): Promise<MemoryEntry> {
		return this.change((entries) => {
			const entry = entries.find((item) => item.id === id);
			if (!entry || !memoryActive(entry)) throw new Error(memoryMessages.gone);
			if (entry.text.trim() !== shown.trim()) throw new Error(memoryMessages.changed);
			if (entry.previous) {
				entry.undone = { text: entry.text };
				entry.text = entry.previous;
				delete entry.previous;
			} else entry.undone = { text: entry.text, removed: true };
			entry.updated = this.now();
			return { ...entry };
		});
	}
	/** spec/settings-modules-and-onboarding#memory-screen: what the window asks — edit, forget, undo, add, restore, seen. */
	async act(action: MemoryAction): Promise<unknown> {
		switch (action.kind) {
			case 'edit':
				return this.change((entries) => {
					const entry = live(entries, action.id),
						text = clean(action.text);
					if (text !== entry.text) {
						entry.previous = entry.text;
						entry.text = text;
						delete entry.undone;
					}
					if (action.fact) entry.kind = action.fact;
					if (action.project !== undefined) {
						if (action.project) entry.project = action.project;
						else delete entry.project;
					}
					entry.updated = this.now();
					return { ...entry };
				});
			case 'forget':
				return this.forget(action.id);
			case 'undo':
				return this.undo(action.id, action.text);
			case 'add':
				return this.save(
					{ kind: action.fact, text: action.text, project: action.project },
					{ kind: 'manual' }
				).then((saved) => this.seen([saved.entry.id]).then(() => saved.entry));
			case 'restore':
				return this.change((entries) => {
					if (entries.some((entry) => entry.id === action.entry.id)) return null;
					entries.push({ ...action.entry });
					return null;
				});
			case 'seen':
				return this.seen(action.ids);
		}
	}
	seen(ids: readonly string[]) {
		return this.change((entries) => {
			for (const entry of entries) if (ids.includes(entry.id)) entry.seen = true;
		});
	}
	/** spec/settings-modules-and-onboarding#memory-recall: an agent used these; they lead the next block. */
	async used(ids: readonly string[]) {
		if (!ids.length) return;
		const now = this.now();
		await this.change((entries) => {
			for (const entry of entries) if (ids.includes(entry.id)) entry.used = now;
		});
	}
	// ---------- the memory pass's cursors ----------
	private get cursorFile() {
		return join(this.deps.root, 'memory-cursors.json');
	}
	private cursorQueue: Promise<unknown> = Promise.resolve();
	async cursor(task: MemoryTask): Promise<number | null> {
		const doc = await readDocument(this.cursorFile).catch(() => null);
		const value = isRecord(doc?.tasks) ? doc.tasks[`${task.projectId}/${task.id}`] : undefined;
		return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
	}
	setCursor(task: MemoryTask, at: number) {
		const run = this.cursorQueue.then(async () => {
			const doc = await readDocument(this.cursorFile).catch(() => null);
			const tasks = isRecord(doc?.tasks) ? { ...doc.tasks } : {};
			tasks[`${task.projectId}/${task.id}`] = at;
			await mkdir(this.deps.root, { recursive: true, mode: 0o700 });
			await atomicJson(this.cursorFile, { schemaVersion: 1, tasks });
		});
		this.cursorQueue = run.catch(() => {});
		return run;
	}
}
function clean(value: string) {
	const text = value.trim().replace(/\s+/g, ' ').slice(0, memoryLimits.text);
	if (!text) throw new Error('The fact is empty.');
	if (memorySecret(text)) throw new Error(memoryMessages.secret);
	return text;
}
function live(entries: MemoryEntry[], id: string) {
	const entry = entries.find((item) => item.id === id);
	if (!entry || !memoryActive(entry)) throw new Error(memoryMessages.gone);
	return entry;
}
/** Taken-back facts are kept for their rows; past 200 of them the oldest go. */
function prune(entries: MemoryEntry[]) {
	const gone = entries.filter((entry) => !memoryActive(entry));
	if (gone.length <= 200) return;
	const drop = new Set(
		gone
			.sort((a, b) => a.updated.localeCompare(b.updated))
			.slice(0, gone.length - 200)
			.map((entry) => entry.id)
	);
	for (let index = entries.length - 1; index >= 0; index--)
		if (drop.has(entries[index]!.id)) entries.splice(index, 1);
}
/**
 * spec/settings-modules-and-onboarding#memory-sources: the person's new words in a task's journal since the cursor — `turn.started` without
 * `origin: 'agent'` or `crew`, and steered prompts — at most 64 KiB per run; the new cursor ends at the last whole line read. A task with no
 * cursor starts at its last 64 KiB.
 */
export async function memoryWords(
	file: string,
	from: number | null
): Promise<{ words: { turn: number; text: string }[]; cursor: number }> {
	let handle;
	try {
		handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
	} catch (error) {
		if (isRecord(error) && error.code === 'ENOENT') return { words: [], cursor: from ?? 0 };
		throw error;
	}
	try {
		const stat = await handle.stat();
		if (!stat.isFile()) return { words: [], cursor: from ?? 0 };
		let start = from ?? Math.max(0, stat.size - memoryLimits.read);
		if (start > stat.size) start = 0;
		const length = Math.min(stat.size - start, memoryLimits.read);
		if (length <= 0) return { words: [], cursor: start };
		const buffer = Buffer.alloc(length);
		const { bytesRead } = await handle.read(buffer, 0, length, start);
		let chunk = buffer.subarray(0, bytesRead);
		let skip = 0;
		// Starting mid-file (no cursor yet) the first part line is dropped.
		if (from === null && start > 0) {
			const first = chunk.indexOf(0x0a);
			if (first < 0) return { words: [], cursor: start + bytesRead };
			skip = first + 1;
		}
		const end = chunk.lastIndexOf(0x0a);
		// A line longer than the window: step past what was read; the next run drops the rest of it as an unparsable line.
		if (end < skip)
			return { words: [], cursor: bytesRead === memoryLimits.read ? start + bytesRead : start };
		chunk = chunk.subarray(skip, end + 1);
		const words: { turn: number; text: string }[] = [];
		let lastTurn = 0;
		for (const line of chunk.toString('utf8').split('\n')) {
			if (!line) continue;
			let record: unknown;
			try {
				record = JSON.parse(line);
			} catch {
				continue;
			}
			if (!isRecord(record) || !isRecord(record.event) || !Number.isSafeInteger(record.seq))
				continue;
			const event = record.event;
			if (event.kind === 'turn.started') {
				lastTurn = record.seq as number;
				if (event.origin === 'agent' || event.crew !== undefined) continue;
				if (typeof event.text === 'string' && event.text.trim())
					words.push({ turn: lastTurn, text: event.text });
			} else if (event.kind === 'prompt.steered' && isRecord(event.prompt)) {
				const command = isRecord(event.prompt.command) ? event.prompt.command : {};
				if (
					command.kind === 'prompt' &&
					command.crew === undefined &&
					command.origin !== 'agent' &&
					typeof command.text === 'string' &&
					command.text.trim()
				)
					words.push({ turn: lastTurn || (record.seq as number), text: command.text });
			}
		}
		return { words, cursor: start + skip + chunk.length };
	} finally {
		await handle.close();
	}
}
