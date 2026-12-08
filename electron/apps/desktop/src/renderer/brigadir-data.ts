import { useEffect, useState } from 'react';
import type {
	BrigadirChatMeta,
	BrigadirChatRow,
	BrigadirSetupState,
	MemoryDoc,
} from '@brigadir/core';

/** spec/settings-modules-and-onboarding#brigadir-chat-entry: the section's chats and setups, kept in step with main by `brigadir:event`. */
export function useBrigadirList() {
	const [list, setList] = useState<{
		chats: BrigadirChatMeta[];
		archived: BrigadirChatMeta[];
		setups: BrigadirSetupState[];
	} | null>(null);
	useEffect(() => {
		let active = true;
		const off = window.brigadir.onBrigadirEvent((event) => {
			if (event.kind === 'list')
				setList({ chats: event.chats, archived: event.archived, setups: event.setups });
		});
		void window.brigadir.readBrigadirChats().then(
			(value) => active && setList(value),
			() => active && setList({ chats: [], archived: [], setups: [] })
		);
		return () => {
			active = false;
			off();
		};
	}, []);
	return list;
}
/** One chat's rows and whether its agent answers now; rows that arrive while it loads are kept. */
export function useBrigadirChat(id: string | null) {
	const [rows, setRows] = useState<BrigadirChatRow[] | null>(null),
		[busy, setBusy] = useState(false),
		[title, setTitle] = useState(''),
		[project, setProject] = useState<string | null>(null);
	useEffect(() => {
		setRows(null);
		setBusy(false);
		setTitle('');
		setProject(null);
		if (!id) return;
		let active = true,
			loaded = false;
		const pending: BrigadirChatRow[] = [];
		const off = window.brigadir.onBrigadirEvent((event) => {
			if (event.kind === 'list') {
				const meta = event.chats.find((chat) => chat.id === id);
				if (meta) {
					setTitle(meta.title);
					setProject(meta.project ?? null);
				}
				return;
			}
			if (event.id !== id) return;
			if (event.kind === 'busy') setBusy(event.busy);
			else if (loaded)
				setRows((current) =>
					current && !current.some((row) => row.seq === event.row.seq)
						? [...current, event.row]
						: current
				);
			else pending.push(event.row);
		});
		void window.brigadir.readBrigadirChat(id).then(
			(state) => {
				if (!active) return;
				loaded = true;
				const known = new Set(state.rows.map((row) => row.seq));
				setRows([...state.rows, ...pending.filter((row) => !known.has(row.seq))]);
				setBusy(state.busy);
				setTitle((current) => current || state.meta.title);
				setProject(state.meta.project ?? null);
			},
			() => active && setRows([])
		);
		return () => {
			active = false;
			off();
		};
	}, [id]);
	return { rows, busy, title, project };
}
/**
 * spec/settings-modules-and-onboarding#memory-store: Brigadir memory as main keeps it, in step with `memory:changed`; null while it loads.
 * One subscription per window, shared by the screen, the sidebar row and the notices.
 */
let memoryShared: MemoryDoc | null = null;
const memoryListeners = new Set<(doc: MemoryDoc) => void>();
let memoryStarted = false;
function startMemory() {
	if (memoryStarted) return;
	memoryStarted = true;
	const set = (doc: MemoryDoc) => {
		memoryShared = doc;
		for (const listener of memoryListeners) listener(doc);
	};
	window.brigadir.onMemoryChanged(set);
	void window.brigadir.readMemory().then(
		(doc) => memoryShared ?? set(doc),
		() => memoryShared ?? set({ schemaVersion: 1, entries: [] })
	);
}
export function useBrigadirMemory(active = true): MemoryDoc | null {
	const [doc, setDoc] = useState<MemoryDoc | null>(memoryShared);
	useEffect(() => {
		if (!active) return;
		startMemory();
		memoryListeners.add(setDoc);
		if (memoryShared) setDoc(memoryShared);
		return () => void memoryListeners.delete(setDoc);
	}, [active]);
	return doc;
}
