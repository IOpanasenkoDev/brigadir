import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { t, withShortcut, type Locale } from '@brigadir/core';
import { IconButton } from './ui/Controls';
import { Glyph } from './ui/Glyph';
import { useWorkspace } from './store';
import { VoiceStrip } from './ui/VoiceStrip';
import { useCommandShortcut } from './ui/use-command-shortcut';
import {
	subscribeVoiceLevel,
	useVoiceState,
	voiceCard,
	voiceCardHover,
	voiceCommand,
} from './voice-data';
import s from './VoiceLayer.module.css';

const wide = 340,
	narrow = 200,
	edge = 12;
type Place = {
	/** The capsule's centre (its right edge when `over`) and top, in the viewport. */
	x: number;
	y: number;
	width: number | null;
	compact: boolean;
	/** No free middle: the capsule lies over the title block's right part, against the toolbar. */
	over: boolean;
};
/** The text's extent of an element's contents, not its box: a title block that stretches still ends where its words end. */
function contentRect(element: Element): DOMRect | null {
	const range = document.createRange();
	range.selectNodeContents(element);
	const rect = range.getBoundingClientRect();
	return rect.width > 0 ? rect : null;
}
/** The title strip on screen now: the 48 px header at the top of the main area. */
function titleStrip(): HTMLElement | null {
	const main = document.querySelector('main');
	if (!main) return null;
	const box = main.getBoundingClientRect(),
		strip =
			parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--strip-h')) || 48;
	// A walk, not a hit test: an open modal's backdrop covers the strip, and the capsule moves into the modal then.
	let level: Element[] = [main];
	for (let depth = 0; depth < 8 && level.length; depth++) {
		const next: Element[] = [];
		for (const node of level) {
			for (const child of node.children) {
				const rect = child.getBoundingClientRect();
				if (rect.width < box.width - 2 || Math.abs(rect.top - box.top) > 1) continue;
				if (Math.abs(rect.height - strip) <= 2) return child as HTMLElement;
				next.push(child);
			}
		}
		level = next;
	}
	return null;
}
/**
 * spec/voice#voice-strip: where the capsule stands — centred in the free middle between the title block and the toolbar, 340 wide when
 * that much is free; without the line under that; over the title's right part when even that does not fit.
 */
function measure(): Place | null {
	const strip = titleStrip();
	if (!strip) return null;
	const box = strip.getBoundingClientRect(),
		children = [...strip.children];
	const title = children[0] ? contentRect(children[0]) : null;
	const tools = children
		.slice(1)
		.map((child) => contentRect(child))
		.filter((rect): rect is DOMRect => rect !== null);
	const left = (title?.right ?? box.left) + edge,
		right = (tools.length ? Math.min(...tools.map((rect) => rect.left)) : box.right) - edge,
		free = right - left,
		y = box.top + (box.height - 30) / 2;
	if (free >= wide) return { x: (left + right) / 2, y, width: wide, compact: false, over: false };
	if (free >= narrow) return { x: (left + right) / 2, y, width: null, compact: true, over: false };
	return { x: right + edge - 4, y, width: null, compact: true, over: true };
}
/** The topmost open modal dialog: a capsule outside it would be inert, so it moves into its subtree (spec/voice#voice-strip). */
function topDialog(): HTMLElement | null {
	const open = [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')].filter((dialog) =>
		dialog.matches(':modal')
	);
	return open.at(-1) ?? null;
}
/**
 * spec/voice#voice-strip: the voice capsule in Brigadir's window — in the title strip of whatever section is open, taking no space in its
 * layout, above our modal surfaces; its cards under it. It tells main what the window shows while a session is live, and opens a note
 * a card asks for.
 */
export function VoiceLayer({ locale }: { locale: Locale }) {
	const state = useVoiceState(),
		shortcut = useCommandShortcut()('voice'),
		[place, setPlace] = useState<Place | null>(null),
		[host, setHost] = useState<HTMLElement | null>(null),
		layerRef = useRef<HTMLDivElement>(null);
	const shown = state.kind !== 'off';
	useLayoutEffect(() => {
		if (!shown) return;
		let frame = 0;
		const update = () => {
			cancelAnimationFrame(frame);
			frame = requestAnimationFrame(() => {
				const next = measure();
				setPlace((current) => (JSON.stringify(current) === JSON.stringify(next) ? current : next));
				const dialog = topDialog();
				setHost((current) => (current === dialog ? current : dialog));
			});
		};
		update();
		const observer = new MutationObserver(update);
		observer.observe(document.body, {
			subtree: true,
			childList: true,
			characterData: true,
			attributes: true,
			attributeFilter: ['open', 'class', 'style'],
		});
		const resize = new ResizeObserver(update);
		const main = document.querySelector('main');
		if (main) resize.observe(main);
		window.addEventListener('resize', update);
		return () => {
			cancelAnimationFrame(frame);
			observer.disconnect();
			resize.disconnect();
			window.removeEventListener('resize', update);
		};
	}, [shown]);
	// spec/voice#voice-session: «this task» and «here» — what the window shows, told to main while a session is live.
	const live = state.kind === 'live',
		project = useWorkspace((store) => store.selectedProject),
		task = useWorkspace((store) => store.selectedTask),
		chat = useWorkspace((store) => store.brigadir?.chat ?? null);
	useEffect(() => {
		if (!live) return;
		void window.brigadir
			.setVoicePlace({
				project,
				task: task ? { projectId: task.projectId, id: task.id } : null,
				chat,
			})
			.catch(() => {});
	}, [live, project, task?.projectId, task?.id, chat]);
	useEffect(
		() => window.brigadir.onVoiceOpenNote((note) => useWorkspace.getState().openNotes(note)),
		[]
	);
	const visible = shown && place !== null;
	// In the top layer the popover stands over everything opened before it; inside the modal's subtree it is not inert. Shown again
	// whenever it moves into another host (a modal opened or closed).
	useLayoutEffect(() => {
		const layer = layerRef.current;
		if (visible && layer && !layer.matches(':popover-open')) layer.showPopover();
	}, [visible, host]);
	if (!visible) return null;
	const style = {
		'--voice-x': `${Math.round(place.x)}px`,
		'--voice-y': `${Math.round(place.y)}px`,
	} as CSSProperties;
	const layer = (
		<div
			ref={layerRef}
			popover="manual"
			className={s.layer}
			style={style}
			data-over={place.over || undefined}>
			<VoiceStrip
				state={state}
				size="window"
				locale={locale}
				shortcut={shortcut}
				compact={place.compact}
				opaque={place.over}
				width={state.kind === 'live' ? place.width : null}
				subscribeLevel={subscribeVoiceLevel}
				onCommand={voiceCommand}
				onCard={voiceCard}
				onCardHover={voiceCardHover}
			/>
		</div>
	);
	return createPortal(layer, host ?? document.body);
}
/**
 * spec/voice#voice-start, spec/sidebar#rail-foot: the rail-foot tile `Talk to Brigadir` — starts and ends a session. Live: the glyph in
 * accent with an accent dot; muted: the crossed glyph on the held fill, no dot.
 */
export function VoiceTile({ locale }: { locale: Locale }) {
	const state = useVoiceState(),
		shortcut = useCommandShortcut()('voice'),
		name = t(locale, 'Talk to Brigadir'),
		live = state.kind === 'live',
		muted = live && state.muted;
	return (
		<IconButton
			size="xl"
			label={name}
			hint={withShortcut(name, shortcut)}
			appearance={live && !muted ? 'primary' : 'neutral'}
			held={muted}
			aria-pressed={live}
			dot={live && !muted ? 'var(--accent)' : null}
			onClick={() => voiceCommand('toggle')}>
			<Glyph name={muted ? 'mic-muted' : 'mic'} size={18} />
		</IconButton>
	);
}
