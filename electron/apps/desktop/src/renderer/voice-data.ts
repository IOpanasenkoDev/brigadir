import { useEffect, useRef, useState } from 'react';
import type { VoiceSampleState, VoiceState } from '@brigadir/core';
/** spec/voice#voice-tile: what main publishes for the tile, its popover and the circle — read once, then each change. */
export function useVoiceState(): VoiceState {
	const [state, setState] = useState<VoiceState>({ kind: 'off' });
	useEffect(() => {
		let live = true;
		const off = window.brigadir.onVoiceState((next) => setState(next));
		void window.brigadir
			.readVoice()
			.then((next) => {
				if (live) setState(next);
			})
			.catch(() => {});
		return () => {
			live = false;
			off();
		};
	}, []);
	return state;
}
/** spec/voice#voice-sample: the sample of the Voice popup — playing, stopped or why it could not play. */
export function useVoiceSample(): VoiceSampleState {
	const [state, setState] = useState<VoiceSampleState>({ kind: 'idle' });
	useEffect(() => window.brigadir.onVoiceSample(setState), []);
	return state;
}
export const subscribeVoiceLevel = (listener: Parameters<typeof window.brigadir.onVoiceLevel>[0]) =>
	window.brigadir.onVoiceLevel(listener);
export const voiceCommand = (command: Parameters<typeof window.brigadir.voiceCommand>[0]) =>
	void window.brigadir.voiceCommand(command).catch(() => {});
export const voiceCard = (id: string, action: Parameters<typeof window.brigadir.voiceCard>[1]) =>
	void window.brigadir.voiceCard(id, action).catch(() => {});

/** Something in the state the person has to see: a consent card waits, or a problem no popover has shown yet. */
export function voiceWaits(state: VoiceState): boolean {
	return (
		(state.kind === 'live' && state.phase === 'needs') || (state.kind === 'problem' && !state.seen)
	);
}
/**
 * spec/voice#voice-strip: the popover opens by itself when a consent card arrives or a problem ends the session — not for a result card —
 * and, with `startOpens`, when a session starts while this window is in front. It closes when voice is off.
 */
export function useVoiceAutoOpen(
	state: VoiceState,
	open: (value: boolean) => void,
	startOpens: () => boolean
) {
	const previous = useRef<VoiceState>(state);
	useEffect(() => {
		const before = previous.current;
		previous.current = state;
		if (state.kind === 'off') {
			if (before.kind !== 'off') open(false);
			return;
		}
		const needs = state.kind === 'live' && state.phase === 'needs',
			neededBefore = before.kind === 'live' && before.phase === 'needs';
		if (
			(needs && !neededBefore) ||
			(state.kind === 'problem' && before.kind !== 'problem') ||
			(state.kind === 'live' && before.kind !== 'live' && startOpens())
		)
			open(true);
	}, [state]);
}
/**
 * spec/voice#voice-strip: a modal surface of ours is open (Settings, Search Everywhere, a sheet — a modal `dialog`). The popover does not
 * stand over it: it waits and opens when the modal closes.
 */
export function useModalOpen(): boolean {
	const [modal, setModal] = useState(false);
	useEffect(() => {
		const check = () =>
			setModal(
				[...document.querySelectorAll('dialog[open]')].some((dialog) => {
					try {
						return dialog.matches(':modal');
					} catch {
						return false;
					}
				})
			);
		check();
		const observer = new MutationObserver(check);
		observer.observe(document.body, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ['open'],
		});
		return () => observer.disconnect();
	}, []);
	return modal;
}
