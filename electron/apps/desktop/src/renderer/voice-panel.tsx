import {
	StrictMode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	type CSSProperties,
} from 'react';
import { createRoot } from 'react-dom/client';
import {
	commandShortcut,
	setShortcutPlatform,
	t,
	type Appearance,
	type Locale,
	type VoicePanelLayout,
	type VoiceState,
} from '@brigadir/core';
import { useApplyAppearance } from './apply-appearance';
import { loadBundledFonts } from './typography';
import { PopoverFrame } from './ui/Popover';
import { VoiceCircle, VoiceStrip, VoiceTitle, voicePopoverClass } from './ui/VoiceStrip';
import {
	subscribeVoiceLevel,
	useVoiceAutoOpen,
	useVoiceState,
	voiceCard,
	voiceCommand,
	voiceWaits,
} from './voice-data';
import './tokens.css';
import s from './voice-panel.module.css';

/** A press that moves less than this is a click (spec/voice#voice-strip-background). */
const dragFrom = 4;
/**
 * spec/voice#voice-strip-background: the panel on the screen while Brigadir is behind other apps — the tile as a 44 px glass circle and,
 * when open, the same popover as the rail's, over the circle or under it. Main lays the panel out from what this page reports (the popover's
 * size) and moves it while the circle is dragged. It never takes the focus, so `Esc` is the popover's button.
 */
function Panel() {
	const state = useVoiceState(),
		[appearance, setAppearance] = useState<Appearance | null>(null),
		[layout, setLayout] = useState<VoicePanelLayout | null>(null),
		[open, setOpen] = useState(false),
		[dragging, setDragging] = useState(false),
		frame = useRef<HTMLDivElement>(null),
		latest = useRef(state);
	latest.current = state;
	useEffect(() => {
		const off = window.brigadir.onAppearanceChanged(setAppearance);
		void window.brigadir
			.readAppearance()
			.then(setAppearance)
			.catch(() => {});
		return off;
	}, []);
	useEffect(
		() =>
			window.brigadir.onVoicePanelLayout((next) => {
				setLayout(next);
				// Shown again: the popover starts closed, unless a consent card or a problem waits for the person.
				if (next.fresh) setOpen(voiceWaits(latest.current));
			}),
		[]
	);
	// spec/voice#voice-strip: a consent card or a problem opens the popover by itself; a start does not (another app is in front).
	useVoiceAutoOpen(state, setOpen, () => false);
	const shown = open && state.kind !== 'off' && !dragging,
		placed = layout !== null;
	// The open popover's size goes to main, which places it over or under the circle and sizes the panel. The popover is drawn once the
	// first layout is in, which may come after the state.
	useLayoutEffect(() => {
		const node = frame.current;
		if (!shown || !node) {
			void window.brigadir.voicePanelPopover(null).catch(() => {});
			return;
		}
		const report = () => {
			const rect = node.getBoundingClientRect();
			void window.brigadir
				.voicePanelPopover({ width: Math.ceil(rect.width), height: Math.ceil(rect.height) })
				.catch(() => {});
		};
		report();
		const observer = new ResizeObserver(report);
		observer.observe(node);
		return () => observer.disconnect();
	}, [shown, placed]);
	// spec/voice#voice-tile: the popover shows a new card or the problem — the dot goes. A hidden panel shows nothing.
	useEffect(() => {
		const unseen =
			(state.kind === 'live' && state.unseen) || (state.kind === 'problem' && !state.seen);
		if (!shown || !layout?.popover || !unseen) return;
		if (document.visibilityState === 'visible') voiceCommand('seen');
	}, [shown, layout, state]);
	if (!appearance) return null;
	if (!layout || state.kind === 'off') return <Look appearance={appearance} />;
	const locale = appearance.locale;
	const close = () => {
		setOpen(false);
		if (state.kind === 'problem') voiceCommand('dismiss');
	};
	const popoverStyle = {
		left: layout.popover?.x ?? 0,
		top: layout.popover?.y ?? 0,
		visibility: layout.popover ? undefined : 'hidden',
	} as CSSProperties;
	return (
		<>
			<Look appearance={appearance} />
			<Circle
				locale={locale}
				state={state}
				open={shown}
				dragging={dragging}
				at={layout.circle}
				onDragging={(value) => {
					setDragging(value);
					// An open popover closes when the circle is dragged.
					if (value) setOpen(false);
				}}
				onClick={() => (shown ? close() : setOpen(true))}
			/>
			{shown && (
				<div
					ref={frame}
					className={s.popover}
					data-side={layout.popover?.side ?? 'top'}
					style={popoverStyle}>
					<PopoverFrame
						label={t(locale, 'Voice')}
						title={<VoiceTitle locale={locale} />}
						locale={locale}
						size="s"
						width={340}
						className={voicePopoverClass}
						close={close}>
						<VoiceStrip
							state={state}
							locale={locale}
							shortcut={commandShortcut('voice', appearance.keymap)}
							subscribeLevel={subscribeVoiceLevel}
							onCommand={voiceCommand}
							onCard={voiceCard}
						/>
					</PopoverFrame>
				</div>
			)}
		</>
	);
}
/**
 * spec/voice#voice-strip-background: the circle. A press that moves 4 px or more drags it — main moves the panel by the pointer's offset from
 * where the press began; less is a click.
 */
function Circle({
	locale,
	state,
	open,
	dragging,
	at,
	onDragging,
	onClick,
}: {
	locale: Locale;
	state: VoiceState;
	open: boolean;
	dragging: boolean;
	at: { x: number; y: number };
	onDragging(value: boolean): void;
	onClick(): void;
}) {
	const press = useRef<{
			x: number;
			y: number;
			id: number;
			moved: boolean;
			last: { x: number; y: number };
		} | null>(null),
		frame = useRef(0),
		swallow = useRef(false);
	const send = (phase: 'move' | 'end', x: number, y: number) => {
		const start = press.current;
		if (!start) return;
		void window.brigadir.voicePanelDrag(phase, x - start.x, y - start.y).catch(() => {});
	};
	return (
		<div className={s.circle} style={{ left: at.x, top: at.y }}>
			<VoiceCircle
				locale={locale}
				state={state}
				open={open}
				dragging={dragging}
				subscribe={subscribeVoiceLevel}
				onPointerDown={(event) => {
					if (event.button !== 0) return;
					press.current = {
						x: event.screenX,
						y: event.screenY,
						id: event.pointerId,
						moved: false,
						last: { x: event.screenX, y: event.screenY },
					};
					event.currentTarget.setPointerCapture(event.pointerId);
				}}
				onPointerMove={(event) => {
					const start = press.current;
					if (!start || start.id !== event.pointerId) return;
					const { screenX: x, screenY: y } = event;
					start.last = { x, y };
					if (!start.moved) {
						if (Math.hypot(x - start.x, y - start.y) < dragFrom) return;
						start.moved = true;
						onDragging(true);
					}
					cancelAnimationFrame(frame.current);
					frame.current = requestAnimationFrame(() => send('move', x, y));
				}}
				onPointerUp={(event) => {
					const start = press.current;
					if (!start || start.id !== event.pointerId) return;
					cancelAnimationFrame(frame.current);
					if (start.moved) {
						send('end', event.screenX, event.screenY);
						swallow.current = true;
						onDragging(false);
					}
					press.current = null;
				}}
				onPointerCancel={() => {
					cancelAnimationFrame(frame.current);
					const start = press.current;
					// A cancelled drag still ends where the pointer last was, so main keeps that place and forgets the drag's origin.
					if (start?.moved) {
						send('end', start.last.x, start.last.y);
						onDragging(false);
					}
					press.current = null;
				}}
				onClick={() => {
					// The click that ends a drag is not a click.
					if (swallow.current) {
						swallow.current = false;
						return;
					}
					onClick();
				}}
			/>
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
