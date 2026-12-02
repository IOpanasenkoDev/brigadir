import { mkdtemp, mkdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import type { NotesChange } from '@brigadir/core';
import { watchNotes } from './notes-watch';

test('reports notes changed from outside the app once per burst and ignores files that are not notes', async () => {
	const dir = await mkdtemp(join(tmpdir(), 'notes-watch-'));
	const changes: NotesChange[] = [];
	const close = watchNotes(dir, (change) => changes.push(change), 50);
	try {
		await writeFile(join(dir, 'note-hand1.md'), '# One');
		await writeFile(join(dir, 'note-hand1.md'), '# One, again');
		await writeFile(join(dir, 'note-hand1.json'), '{}');
		await writeFile(join(dir, 'note-hand1.chat.jsonl'), '');
		await writeFile(join(dir, 'note-hand1.md.1234.tmp'), '');
		await writeFile(join(dir, 'README.txt'), '');
		await mkdir(join(dir, 'note-hand1'));
		await vi.waitFor(() =>
			expect(changes).toEqual(
				expect.arrayContaining([
					{ id: 'note-hand1', kind: 'written' },
					{ id: 'note-hand1', kind: 'meta' },
				])
			)
		);
		await new Promise((resolve) => setTimeout(resolve, 150));
		expect(changes.filter((c) => c.kind === 'written')).toHaveLength(1);
		expect(changes.every((c) => c.id === 'note-hand1')).toBe(true);
		changes.length = 0;
		await unlink(join(dir, 'note-hand1.md'));
		await vi.waitFor(() => expect(changes).toContainEqual({ id: 'note-hand1', kind: 'deleted' }));
	} finally {
		close();
		await rm(dir, { recursive: true, force: true });
	}
});
