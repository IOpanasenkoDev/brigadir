import { watch, type FSWatcher } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isNoteId, type NotesChange } from '@brigadir/core';

const noteFile = /^(note-[a-z0-9]+)\.(md|json)$/;

/**
 * spec/notifications-slack-notes-and-schedules#note-file: watches `notes/` for a note's `.md` or `.json` added, changed or removed from outside the
 * app (by hand, an agent, a sync) and reports each note once per burst. The app's own writes echo here too; a window only
 * re-reads on them. The chat journals, the notes' folders and atomic-write temp files are not notes and are ignored.
 */
export function watchNotes(dir: string, changed: (change: NotesChange) => void, delay = 150) {
	const timers = new Map<string, ReturnType<typeof setTimeout>>();
	let watcher: FSWatcher | null = null;
	const report = (name: string) => {
		const match = noteFile.exec(name);
		const id = match?.[1];
		if (!id || !isNoteId(id)) return;
		const key = `${id}.${match[2]}`;
		clearTimeout(timers.get(key));
		timers.set(
			key,
			setTimeout(() => {
				timers.delete(key);
				if (match[2] === 'json') return changed({ id, kind: 'meta' });
				void stat(join(dir, name)).then(
					() => changed({ id, kind: 'written' }),
					() => changed({ id, kind: 'deleted' })
				);
			}, delay)
		);
	};
	try {
		watcher = watch(dir, { persistent: false }, (_event, name) => {
			if (name) report(String(name));
			else changed({ id: null, kind: 'written' });
		});
		watcher.on('error', () => close());
	} catch {
		watcher = null;
	}
	const close = () => {
		watcher?.close();
		watcher = null;
		for (const timer of timers.values()) clearTimeout(timer);
		timers.clear();
	};
	return close;
}
