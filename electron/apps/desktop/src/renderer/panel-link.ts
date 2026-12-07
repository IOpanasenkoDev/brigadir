import { useEffect, useRef, useState } from 'react';
import type { PanelActionEnvelope, PanelPlace, PanelTab, PanelTarget } from '@brigadir/core';
import { remoteMachine } from './remote-store';
import { runPanelAction, type PanelLocalActions } from './panel-actions';
/**
 * spec/task-window#detached-panel: the main window's side of the panel windows — which tabs are out, the place it publishes, the
 * data it feeds them and the actions it takes from them. A remote machine's window has no panel windows.
 */
const panelWindowsLive = !remoteMachine && typeof window !== 'undefined' && !!window.brigadir?.readPanelState;

/** The tabs in windows of their own now. */
export function usePanelWindows(): PanelTab[] {
	const [windows, setWindows] = useState<PanelTab[]>([]);
	useEffect(() => {
		if (!panelWindowsLive) return;
		let live = true,
			heard = false;
		const stop = window.brigadir.onPanelWindows((tabs) => {
			heard = true;
			setWindows(tabs);
		});
		// The subscription first, the snapshot after: a change between them is not lost and the snapshot does not undo it.
		void window.brigadir.readPanelState().then(
			(state) => {
				if (live && !heard) setWindows(state.windows);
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
	const key = target
		? `${target.task.projectId}/${target.task.id}/${target.mainTree ? (target.mainTree.scopeId ?? '') : '-'}/${target.projectName}/${target.task.title}`
		: '';
	const [place, setPlace] = useState<PanelPlace>(() => ({ generation: nextGeneration(), target }));
	const current = useRef(place),
		first = useRef(true);
	useEffect(() => {
		const next = first.current ? current.current : { generation: nextGeneration(), target };
		first.current = false;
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
	return place;
}

/** The data of the place for the windows, sent once a frame settles and only while a tab is out. */
export function usePanelFeed(place: PanelPlace, windows: PanelTab[], feed: Record<string, unknown>) {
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
			runPanelAction(latest.current.place, envelope, latest.current.on);
		});
	}, []);
}

export const canDetachPanel = panelWindowsLive;
