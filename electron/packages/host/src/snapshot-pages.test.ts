import { describe, expect, it } from 'vitest';
import type { EventRecord } from '@brigadir/core';
import { readSnapshot, snapshotRecords } from './client';

// spec/architecture-and-platform#snapshot-pages
const journal: EventRecord[] = Array.from({ length: 40 }, (_, index) => ({
	schemaVersion: 1,
	seq: index + 1,
	at: '2026-12-02T10:00:00.000Z',
	event: { kind: 'message.delta', role: 'assistant', text: 'x'.repeat(100 + index * 10) },
})) as unknown as EventRecord[];
const host = (records: readonly EventRecord[], paged = true) => {
	const asked: unknown[] = [];
	return {
		asked,
		request: async (method: string, params: unknown) => {
			expect(method).toBe('snapshot');
			asked.push(params);
			const answer = paged ? snapshotRecords(records, params) : { records };
			return { key: { projectId: 'p', id: 't' }, connected: true, issue: null, ...answer };
		},
	};
};

describe('snapshot pages', () => {
	it('reads a journal larger than a page in several answers', async () => {
		const peer = host(journal);
		const snapshot = await readSnapshot(peer, 0, 1000);
		expect(snapshot.records.map((record) => record.seq)).toEqual(
			journal.map((record) => record.seq)
		);
		expect(peer.asked.length).toBeGreaterThan(3);
		expect('more' in snapshot).toBe(false);
		expect(snapshot.connected).toBe(true);
	});
	it('keeps the cursor across pages', async () => {
		const snapshot = await readSnapshot(host(journal), 25, 600);
		expect(snapshot.records.map((record) => record.seq)).toEqual(
			journal.slice(25).map((record) => record.seq)
		);
	});
	it('sends a record larger than a page on its own', () => {
		const page = snapshotRecords(journal, { maxBytes: 1 });
		expect(page).toEqual({ records: [journal[0]], more: true });
	});
	it('answers every record without maxBytes', () => {
		expect(snapshotRecords(journal, { afterSeq: 10 }).records).toEqual(journal.slice(10));
		expect(snapshotRecords(journal, {})).toEqual({ records: journal });
	});
	it('reads a host that predates pages and cursors in one answer', async () => {
		const peer = host(journal, false);
		const snapshot = await readSnapshot(peer, 30, 100);
		expect(snapshot.records.map((record) => record.seq)).toEqual(
			journal.slice(30).map((record) => record.seq)
		);
		expect(peer.asked).toHaveLength(1);
	});
});
