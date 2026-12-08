import { useEffect, useRef, useState } from 'react';
import type { PanelActionEnvelope, PanelPlace, PanelTab, PanelTarget } from '@brigadir/core';
import { remoteMachine } from './remote-store';
import { runPanelAction, type PanelLocalActions } from './panel-actions';
/**
 * spec/task-window#detached-panel: the main window's side of the panel windows — which tabs are out, the place it publishes, the
 * data it feeds them and the actions it takes from them. A remote machine's window has no panel windows.
 */
const panelWindowsLive =
	!remoteMachine && typeof window !== 'undefined' && !!window.brigadir?.readPanelState;

/**
 * The tabs in windows of their own now. `onReturn` hears a tab that came back (Return, `Return here`, its window closed):
 * spec/task-window#detached-panel «Return» shows it in the panel.
 */
export function usePanelWindows(onReturn?: (tab: PanelTab) => void): PanelTab[] {
	const [windows, setWindows] = useState<PanelTab[]>([]);
	const returned = useRef(onReturn);
	returned.current = onReturn;
	useEffect(() => {
		if (!panelWindowsLive) return;
		let live = true,
			heard = false,
			held: PanelTab[] = [];
		const take = (tabs: PanelTab[]) => {
			const back = held.filter((tab) => !tabs.includes(tab));
			held = tabs;
			setWindows(tabs);
			const tab = back.at(-1);
			if (tab) returned.current?.(tab);
		};
		const stop = window.brigadir.onPanelWindows((tabs) => {
			heard = true;
			take(tabs);
		});
		// The subscription first, the snapshot after: a change between them is not lost and the snapshot does not undo it.
		void window.brigadir.readPanelState().then(
			(state) => {
				if (live && !heard) take(state.windows);
			},
			() => {}
		);
		return () => {
			live = false;
			stop();
		};
	}, []);
	return windows;
}

/** Grows over the main window's life and past a reload: main keeps the highest generation it saw. */
let generation = Date.now();
const nextGeneration = () => (generation = Math.max(generation + 1, Date.now()));

/**
 * The place this task window shows, published to main on every change of the task or the main tree; leaving the task view
 * publishes «no task».
 */
export function usePanelPlace(target: PanelTarget | null): PanelPlace {
	// The place is the task and the main tree; its title or status changing is the same place (no new generation).
	const key = target
		? `${target.task.projectId}/${target.task.id}/${target.mainTree ? (target.mainTree.scopeId ?? '') : '-'}`
		: '';
	const [place, setPlace] = useState<PanelPlace>(() => ({ generation: nextGeneration(), target }));
	const current = useRef(place);
	useEffect(() => {
		// The generation is taken here, not at render: a task view that replaces another mounts before the old one's cleanup
		// publishes «no task», and a generation taken earlier would lose to it.
		const next = { generation: nextGeneration(), target };
		current.current = next;
		setPlace(next);
		if (panelWindowsLive) void window.brigadir.setPanelPlace(next).catch(() => {});
		return () => {
			const gone = { generation: nextGeneration(), target: null };
			current.current = gone;
			if (panelWindowsLive) void window.brigadir.setPanelPlace(gone).catch(() => {});
		};
		// The key holds what the target means.
	}, [key]);
	// The same place with a fresher task or project name (a rename, the agent's title): published again under its generation,
	// so the windows keep their state and the actions sent meanwhile stay valid.
	const fresh = useRef(false);
	useEffect(() => {
		if (!fresh.current) {
			fresh.current = true;
			return;
		}
		const held = current.current;
		if (!target || !held.target) return;
		const next = { generation: held.generation, target };
		current.current = next;
		setPlace(next);
		if (panelWindowsLive) void window.brigadir.setPanelPlace(next).catch(() => {});
	}, [target?.task, target?.projectName]);
	return place;
}

/** The data of the place for the windows, sent once a frame settles and only while a tab is out. */
export function usePanelFeed(
	place: PanelPlace,
	windows: PanelTab[],
	feed: Record<string, unknown>
) {
	useEffect(() => {
		if (!panelWindowsLive || !windows.length || !place.target) return;
		const timer = setTimeout(() => {
			void window.brigadir.setPanelFeed({ ...feed, generation: place.generation }).catch(() => {});
		}, 50);
		return () => clearTimeout(timer);
	}, [feed, place, windows.length]);
}

/** spec/task-window#detached-panel «Stale actions»: actions of a panel window for this place; the rest are dropped. */
export function usePanelActs(place: PanelPlace, on: PanelLocalActions) {
	const latest = useRef({ place, on });
	latest.current = { place, on };
	useEffect(() => {
		if (!panelWindowsLive) return;
		return window.brigadir.onPanelAct((envelope: PanelActionEnvelope) => {
			const ran = runPanelAction(latest.current.place, envelope, latest.current.on);
			// An action the separate window waits for gets its outcome back; a dropped one answers false.
			const reply = envelope.reply;
			if (reply)
				void Promise.resolve(ran)
					.catch(() => false)
					.then((ok) => window.brigadir.panelActionResult({ reply, ok }))
					.catch(() => {});
		});
	}, []);
}

export const canDetachPanel = panelWindowsLive;
