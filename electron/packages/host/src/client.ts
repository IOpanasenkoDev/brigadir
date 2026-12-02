import { createConnection } from 'node:net';
import {
	type ChangeView,
	type TerminalCommand,
	type TerminalEvent,
	isRecord,
	type SaveFileRequest,
	type SaveFileResult,
	type EventRecord,
	type SessionCommand,
	type SessionSnapshot,
	type HostStatus,
	hostStatus,
	isHostStatus,
} from '@brigadir/core';
import { Peer } from './peer';
import type { HostIdentity } from './runtime';
export async function connectHost(
	identity: HostIdentity,
	onEvent: (record: EventRecord) => void = () => {},
	onClose: () => void = () => {},
	onTerminal: (event: TerminalEvent) => void = () => {},
	onBrowser: (method: string, params: unknown) => Promise<unknown> = async () => {
		throw new Error('Browser UI is unavailable');
	}
) {
	const socket = createConnection(identity.socket);
	const peer = new Peer(socket, onBrowser);
	const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
	peer.onNotification = (method, params) => {
		if (method === 'terminal' && isRecord(params)) onTerminal(params as TerminalEvent);
		if (method === 'event' && isRecord(params) && params.schemaVersion === 1)
			onEvent(params as EventRecord);
	};
	socket.once('close', onClose);
	const timer = setTimeout(() => peer.close(), 5000);
	timer.unref();
	try {
		const reply = await peer.request('handshake', {
			protocolVersion: 1,
			key: identity.key,
			instance: identity.instance,
			role: 'ui',
			token: identity.uiToken,
		});
		if (
			!isRecord(reply) ||
			reply.protocolVersion !== 1 ||
			reply.instance !== identity.instance ||
			reply.startedAt !== identity.startedAt
		)
			throw new Error('Host identity mismatch');
	} catch (e) {
		peer.close();
		throw e;
	} finally {
		clearTimeout(timer);
	}
	return {
		instance: identity.instance,
		closed,
		revertFile: (fileId: string, range?: ChangeView) =>
			peer.request('revert_file', { fileId, ...(range ? { range } : {}) }),
		backgroundOutput: (id: string) =>
			peer.request('background_output', { id }) as Promise<{ text: string; missing: boolean }>,
		terminal: (command: TerminalCommand) => peer.request('terminal', command),
		startAgent: (allowScopeConflict = false) => peer.request('start_agent', { allowScopeConflict }),
		visible: (visible: boolean) => peer.request('visible', { visible }),
		saveFile: (request: SaveFileRequest) =>
			peer.request('save_file', request) as Promise<SaveFileResult>,
		snapshot: (afterSeq?: number) => readSnapshot(peer, afterSeq),
		status: () => readStatus(peer),
		command: (command: SessionCommand) => peer.request('command', command),
		close: () => peer.close(),
	};
}
/** Hosts started before a method existed answer 'Invalid command'; a crew peer of such a host hears that the method is not for its role. */
const olderHost = (e: unknown) =>
	e instanceof Error &&
	(e.message === 'Invalid command' || e.message === 'Method is not available to this role');
/** A host started before `status` existed: the snapshot then stands in, once per call. */
export async function readStatus(peer: Peer): Promise<HostStatus> {
	try {
		const value = await peer.request('status', {});
		if (isHostStatus(value)) return value;
	} catch (e) {
		if (!olderHost(e)) throw e;
	}
	const snapshot = (await peer.request('snapshot', {})) as SessionSnapshot;
	return hostStatus(snapshot.records, snapshot.connected);
}
/** spec/architecture-and-platform#snapshot-pages: bytes of records per `snapshot` answer, well under the 32 MiB frame. */
export const snapshotPageBytes = 8 * 1024 * 1024;
/**
 * The host's answer to `snapshot` (spec/architecture-and-platform#snapshot-pages): records after `afterSeq` (the journal's seq is
 * its index + 1), cut at `maxBytes` of JSON with at least one record, and `more` when records remain. No `maxBytes`: all of them.
 */
export function snapshotRecords(
	records: readonly EventRecord[],
	params: unknown
): { records: readonly EventRecord[]; more?: true } {
	const number = (name: string) => {
		const value = isRecord(params) ? params[name] : undefined;
		return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
	};
	const after = number('afterSeq'),
		maxBytes = number('maxBytes');
	const tail = after ? records.slice(Math.min(after, records.length)) : records;
	if (!maxBytes) return { records: tail };
	let bytes = 0,
		end = 0;
	while (end < tail.length) {
		bytes += Buffer.byteLength(JSON.stringify(tail[end])) + 1;
		if (end > 0 && bytes > maxBytes) break;
		end++;
	}
	return end < tail.length ? { records: tail.slice(0, end), more: true } : { records: tail };
}
/**
 * Records after `afterSeq` only, read in pages (spec/architecture-and-platform#snapshot-pages). A host started before the cursor
 * ignores it and sends all records; the tail is cut here so callers see one shape. A host started before pages sends all at once.
 */
export async function readSnapshot(
	peer: Pick<Peer, 'request'>,
	afterSeq = 0,
	pageBytes = snapshotPageBytes
): Promise<SessionSnapshot> {
	const records: EventRecord[] = [];
	let cursor = afterSeq;
	for (;;) {
		const page = (await peer.request('snapshot', {
			...(cursor ? { afterSeq: cursor } : {}),
			maxBytes: pageBytes,
		})) as SessionSnapshot & { more?: boolean };
		const { more, ...snapshot } = page;
		const fresh = cursor
			? snapshot.records.filter((record) => record.seq > cursor)
			: snapshot.records;
		records.push(...fresh);
		const last = fresh.at(-1)?.seq;
		if (!more || last === undefined) return { ...snapshot, records };
		cursor = last;
	}
}
export type HostClient = Awaited<ReturnType<typeof connectHost>>;
