import { useEffect, useState } from 'react';
import type { VoiceState } from '@brigadir/core';
/** spec/voice#voice-strip: what main publishes for the strip — read once, then each change. */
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
export const subscribeVoiceLevel = (listener: Parameters<typeof window.brigadir.onVoiceLevel>[0]) =>
	window.brigadir.onVoiceLevel(listener);
export const voiceCommand = (command: Parameters<typeof window.brigadir.voiceCommand>[0]) =>
	void window.brigadir.voiceCommand(command).catch(() => {});
export const voiceCard = (id: string, action: Parameters<typeof window.brigadir.voiceCard>[1]) =>
	void window.brigadir.voiceCard(id, action).catch(() => {});
export const voiceCardHover = (id: string, on: boolean) =>
	void window.brigadir.voiceCardHover(id, on).catch(() => {});
