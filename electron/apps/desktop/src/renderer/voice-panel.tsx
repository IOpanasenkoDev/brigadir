import { StrictMode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { setShortcutPlatform, type Appearance } from '@brigadir/core';
import { useApplyAppearance } from './apply-appearance';
import { loadBundledFonts } from './typography';
import { VoiceStrip } from './ui/VoiceStrip';
import {
	subscribeVoiceLevel,
	useVoiceState,
	voiceCard,
	voiceCardHover,
	voiceCommand,
} from './voice-data';
import './tokens.css';
import s from './voice-panel.module.css';
/**
 * spec/voice#voice-strip-background: the panel on the screen while Brigadir is behind other apps — the 44 px glass capsule with its cards
 * above it. It never takes the focus; main sizes and places it from what this page reports.
 */
function Panel() {
	const state = useVoiceState(),
		[appearance, setAppearance] = useState<Appearance | null>(null),
		root = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const off = window.brigadir.onAppearanceChanged(setAppearance);
		void window.brigadir
			.readAppearance()
			.then(setAppearance)
			.catch(() => {});
		return off;
	}, []);
	useLayoutEffect(() => {
		const node = root.current;
		if (!node) return;
		const report = () => {
			const rect = node.getBoundingClientRect();
			void window.brigadir
				.voicePanelSize(Math.ceil(rect.width), Math.ceil(rect.height))
				.catch(() => {});
		};
		report();
		const observer = new ResizeObserver(report);
		observer.observe(node);
		return () => observer.disconnect();
	}, []);
	return (
		<div ref={root} className={s.root}>
			{appearance && <Look appearance={appearance} />}
			{appearance && (
				<VoiceStrip
					state={state}
					size="screen"
					locale={appearance.locale}
					width={460}
					subscribeLevel={subscribeVoiceLevel}
					onCommand={voiceCommand}
					onCard={voiceCard}
					onCardHover={voiceCardHover}
				/>
			)}
		</div>
	);
}
function Look({ appearance }: { appearance: Appearance }) {
	useApplyAppearance(appearance);
	return null;
}
document.documentElement.dataset.platform = window.brigadir.chromePlatform;
setShortcutPlatform(window.brigadir.chromePlatform);
void loadBundledFonts().then(() =>
	createRoot(document.getElementById('root')!).render(
		<StrictMode>
			<Panel />
		</StrictMode>
	)
);
