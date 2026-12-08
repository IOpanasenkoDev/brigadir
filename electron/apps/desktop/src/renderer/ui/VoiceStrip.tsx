import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import {
	brigadirCardValueText,
	brigadirPlaceLabel,
	mcpVerb,
	resetSpan,
	t,
	withShortcut,
	type Locale,
	type McpCall,
	type VoiceCard,
	type VoiceCardAction,
	type VoiceCommand,
	type VoiceLevel,
	type VoiceProblem,
	type VoiceState,
} from '@brigadir/core';
import { Button, IconButton } from './Controls';
import { Glyph, type GlyphName } from './Glyph';
import { Spinner } from './Loading';
import s from './VoiceStrip.module.css';

type Live = Extract<VoiceState, { kind: 'live' }>;
type Problem = Extract<VoiceState, { kind: 'problem' }>;
export type VoiceLevelSubscription = (listener: (level: VoiceLevel) => void) => () => void;

/**
 * The level bars' rest and reach, as drawn: `tile` — the 18 px glyph of the rail tile and the circle; `sample` — the same at 14 px on the
 * Voice popup's sample button; `popover` — the 24 px bars of the popover's state row. The person's voice and Brigadir's reach differently.
 */
const shapes = {
	tile: { rest: 4, input: [8, 15, 11, 18, 7], output: [6, 12, 18, 10, 5] },
	sample: { rest: 3, input: [6, 12, 9, 14, 6], output: [5, 10, 14, 8, 4] },
	popover: { rest: 4, input: [10, 20, 14, 22, 9], output: [8, 16, 22, 12, 6] },
} as const;
/** The level the bars stand at when motion is reduced: a quiet shape, not a flat line. */
const quiet = 0.25;
export type VoiceBarsTone = 'accent' | 'fg' | 'amber' | 'still';
/**
 * spec/voice#voice-tile, spec/voice#voice-strip (rule 17): one set of five level bars for the tile, the circle, the popover and the sample
 * button. They follow the microphone (`input`) or the voice (`output`), written straight to the DOM about fifteen times a second — the only
 * thing that moves continuously; still and grey while connecting or muted, and still under `prefers-reduced-motion`.
 */
export function VoiceBars({
	size,
	tone,
	source,
	subscribe,
}: {
	size: keyof typeof shapes;
	tone: VoiceBarsTone;
	source: 'input' | 'output';
	subscribe?: VoiceLevelSubscription | undefined;
}) {
	const node = useRef<HTMLSpanElement>(null);
	const shape = shapes[size],
		reach = shape[source],
		still = tone === 'still';
	useEffect(() => {
		const bars = [...(node.current?.children ?? [])] as HTMLElement[];
		const draw = (value: number) =>
			bars.forEach((bar, index) => {
				bar.style.height = `${Math.round(shape.rest + (reach[index]! - shape.rest) * value)}px`;
			});
		const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
		draw(still ? 0 : reduced || !subscribe ? quiet : 0);
		if (still || reduced || !subscribe) return;
		return subscribe((level) => draw(Math.min(1, level[source])));
	}, [size, source, still, subscribe]);
	return (
		<span ref={node} className={s.bars} data-size={size} data-tone={tone} aria-hidden="true">
			{reach.map((_, index) => (
				<i key={index} style={{ height: shape.rest }} />
			))}
		</span>
	);
}
/** spec/voice#voice-strip: the state word — Needs you (amber) wins over Muted, Muted over the other phases. */
function stateWord(locale: Locale, live: Live): string {
	if (live.phase === 'connecting') return t(locale, 'Connecting…');
	if (live.phase === 'needs') return t(locale, 'Needs you');
	if (live.muted) return t(locale, 'Muted (microphone)');
	if (live.phase === 'working') return t(locale, 'Working');
	if (live.phase === 'speaking') return t(locale, 'Speaking');
	return t(locale, 'Listening');
}
/**
 * spec/voice#voice-tile: how the rail tile and the circle look in a state — the dot, the held (muted) fill and the hint's state word. The
 * face itself is `VoiceTileFace`.
 */
export function voiceTileLook(
	locale: Locale,
	state: VoiceState
): { dot: string | null; held: boolean; word: string | null } {
	if (state.kind === 'problem')
		return { dot: state.seen ? null : 'var(--amber)', held: false, word: null };
	if (state.kind === 'off') return { dot: null, held: false, word: null };
	// A waiting consent card is never hidden behind Muted.
	if (state.muted && state.phase !== 'needs')
		return { dot: null, held: true, word: stateWord(locale, state) };
	return {
		dot: state.phase === 'needs' ? 'var(--amber)' : state.unseen ? 'var(--accent)' : null,
		held: false,
		word: stateWord(locale, state),
	};
}
/**
 * spec/voice#voice-tile: what the tile shows in the glyph's place — `mic` with no session or after a problem, a spinner while connecting or
 * working, the level bars while listening, speaking or waiting (amber, even when muted), `mic-muted` while muted.
 */
export function VoiceTileFace({
	state,
	subscribe,
}: {
	state: VoiceState;
	subscribe?: VoiceLevelSubscription | undefined;
}) {
	if (state.kind !== 'live') return <Glyph name="mic" size={18} />;
	if (state.muted && state.phase !== 'needs') return <Glyph name="mic-muted" size={18} />;
	if (state.phase === 'connecting' || state.phase === 'working')
		return (
			<span className={s.face}>
				<Spinner size={18} />
			</span>
		);
	const speaking = state.phase === 'speaking';
	return (
		<VoiceBars
			size="tile"
			tone={state.phase === 'needs' ? 'amber' : speaking ? 'fg' : 'accent'}
			source={speaking ? 'output' : 'input'}
			subscribe={subscribe}
		/>
	);
}
/**
 * spec/voice#voice-strip-background (rule 17): the tile on the screen — the same face, dot and held fill as the rail tile, on a 44 px glass
 * circle; pressed while its popover is open, a closed hand while it is dragged.
 */
export function VoiceCircle({
	locale,
	state,
	open,
	dragging,
	subscribe,
	...props
}: Omit<ComponentProps<typeof IconButton>, 'label' | 'children'> & {
	locale: Locale;
	state: VoiceState;
	open: boolean;
	dragging: boolean;
	subscribe?: VoiceLevelSubscription | undefined;
}) {
	const name = t(locale, 'Talk to Brigadir'),
		look = voiceTileLook(locale, state);
	// The glass is the circle under the button: the button's own ghost hover, held and open fills lie over it.
	return (
		<span className={s.circle} data-dragging={dragging || undefined}>
			<IconButton
				{...props}
				size="xl"
				label={look.word ? `${name} · ${look.word}` : name}
				className={s.circleButton}
				dot={look.dot}
				held={look.held}
				opensPopover
				aria-haspopup="dialog"
				aria-expanded={open}>
				<VoiceTileFace state={state} subscribe={subscribe} />
			</IconButton>
		</span>
	);
}
/** spec/voice#voice-strip: the voice popover's shell class — its header's name is 13 / 600 with the helmet 8 px before it. */
export const voicePopoverClass = s.popover;
/** spec/voice#voice-strip: the popover's name — the helmet in a 22 px circle and `Voice`. */
export function VoiceTitle({ locale }: { locale: Locale }) {
	return (
		<>
			<span className={s.who} aria-hidden="true">
				<Glyph name="helmet" size={14} />
			</span>
			{t(locale, 'Voice')}
		</>
	);
}
/** What the agent runs, as the chat's tool row names it: the verb and what it acts on. */
function toolLine(locale: Locale, call: McpCall): ReactNode {
	const target = ['title', 'task', 'key', 'name', 'text']
		.map((key) => call.args[key])
		.find((value): value is string => typeof value === 'string' && value.trim().length > 0);
	return (
		<>
			{mcpVerb(locale, call, 'running')}
			{target && <b> {target.split('\n')[0]}</b>}
		</>
	);
}
const problemLook: Record<VoiceProblem, { glyph: GlyphName; tone: 'amber' | 'red' | 'muted' }> = {
	microphone: { glyph: 'toast-warning', tone: 'amber' },
	signIn: { glyph: 'toast-warning', tone: 'amber' },
	unavailable: { glyph: 'toast-warning', tone: 'amber' },
	limit: { glyph: 'agent-hourglass', tone: 'muted' },
	connection: { glyph: 'toast-error', tone: 'red' },
};
/** spec/voice#voice-problems: the problem's text — the popover's, and the Voice popup's caption when a sample cannot play. */
export function voiceProblemText(
	locale: Locale,
	problem: { problem: VoiceProblem; resetSeconds: number | null }
): string {
	switch (problem.problem) {
		case 'microphone':
			return t(locale, 'Microphone access is off');
		case 'signIn':
			return t(locale, '{agent} sign-in needed').replace('{agent}', 'Codex');
		case 'unavailable':
			return t(locale, 'Voice is not available for this Codex account');
		case 'limit':
			return problem.resetSeconds
				? t(locale, 'Voice limit reached · resets in {time}').replace(
						'{time}',
						resetSpan(locale, problem.resetSeconds * 1000)
					)
				: t(locale, 'Voice limit reached');
		case 'connection':
			return t(locale, 'Connection lost. Voice ended.');
	}
}
function problemAction(locale: Locale, problem: VoiceProblem): string | null {
	if (problem === 'microphone') return t(locale, 'Open System Settings');
	if (problem === 'signIn') return t(locale, 'Sign in to {agent}…').replace('{agent}', 'Codex');
	if (problem === 'connection') return t(locale, 'Retry');
	return null;
}
/**
 * spec/voice#voice-cards: one card — a glyph, a bold title over one muted line, the action at the right end, on the `--tint` fill; a card
 * that waits for the person is on the amber fill, shows its whole text and has its two actions on a row of their own.
 */
function Card({
	locale,
	card,
	onCard,
}: {
	locale: Locale;
	card: VoiceCard;
	onCard(id: string, action: VoiceCardAction): void;
}) {
	let glyph: GlyphName, title: string, detail: ReactNode;
	let actions: { label: string; action: VoiceCardAction; primary?: boolean }[] = [];
	if (card.kind === 'sent') {
		glyph = 'send';
		title = t(locale, 'Sent to the task');
		detail = card.title;
		actions = [{ label: t(locale, 'Open'), action: 'open' }];
	} else {
		const chat = card.card;
		if (chat.type === 'task') {
			glyph = 'task-new';
			const waits = chat.state === 'proposed';
			title = waits ? t(locale, 'New task') : t(locale, 'Task created');
			detail = (
				<>
					{chat.title}
					<i> · </i>
					{chat.project}
					{waits && chat.base && (
						<>
							<i> · </i>
							{t(locale, 'from {base}').replace('{base}', chat.base)}
						</>
					)}
				</>
			);
			actions = waits
				? [
						{ label: t(locale, 'Decline'), action: 'decline' },
						{ label: t(locale, 'Start'), action: 'start', primary: true },
					]
				: chat.task
					? [{ label: t(locale, 'Open'), action: 'open' }]
					: [];
		} else if (chat.type === 'note') {
			glyph = 'note';
			title = t(locale, 'Note saved');
			detail = chat.title;
			actions = [{ label: t(locale, 'Open'), action: 'open' }];
		} else if (chat.type === 'setting') {
			glyph = 'search-setting';
			const waits = chat.state === 'pending';
			const change = (
				<code>
					{brigadirCardValueText(locale, chat.before)} → {brigadirCardValueText(locale, chat.after)}
				</code>
			);
			title = waits ? brigadirPlaceLabel(chat.place) : t(locale, 'Setting changed');
			detail = waits ? (
				<>
					{change}
					{chat.fact && (
						<>
							<i> · </i>
							{chat.fact}
						</>
					)}
				</>
			) : (
				<>
					{brigadirPlaceLabel(chat.place)}
					<i> · </i>
					{change}
				</>
			);
			actions = waits
				? [
						{ label: t(locale, 'Cancel'), action: 'cancel' },
						{ label: t(locale, 'Apply'), action: 'apply', primary: true },
					]
				: chat.state === 'done'
					? [{ label: t(locale, 'Undo'), action: 'undo' }]
					: [];
		} else return null;
	}
	const waiting = actions.length === 2;
	return (
		<div
			className={s.card}
			data-waiting={waiting || undefined}
			data-size="s"
			role={waiting ? 'group' : undefined}
			aria-label={title}>
			<span className={s.cardGlyph}>
				<Glyph name={glyph} size={16} />
			</span>
			<span className={s.two}>
				<b>{title}</b>
				<small>{detail}</small>
			</span>
			{actions.length > 0 && (
				<span className={s.actions}>
					{actions.map((item) => (
						<Button
							key={item.action}
							appearance={item.primary ? 'primary' : 'neutral'}
							onClick={() => onCard(card.id, item.action)}>
							{item.label}
						</Button>
					))}
				</span>
			)}
		</div>
	);
}
/**
 * spec/voice#voice-strip (rule 17): the voice popover's body, one component for the rail tile's popover and the circle's on the screen —
 * the state row (the level bars and the state word), the line, the session's cards newest first, and the footer with `Mute microphone` and
 * `End`. A problem stands in place of the state: its glyph, its text and the action under them, no footer. The header (`VoiceTitle` and
 * `Esc`) is the popover shell's.
 */
export function VoiceStrip({
	state,
	locale,
	shortcut,
	subscribeLevel,
	onCommand,
	onCard,
}: {
	state: Live | Problem;
	locale: Locale;
	/** The `voice` command's key, for `End`'s hint. */
	shortcut?: string | undefined;
	subscribeLevel?: VoiceLevelSubscription | undefined;
	onCommand(command: VoiceCommand): void;
	onCard(id: string, action: VoiceCardAction): void;
}) {
	if (state.kind === 'problem') {
		const look = problemLook[state.problem],
			action = problemAction(locale, state.problem);
		return (
			<div className={s.strip} role="alert">
				<p className={s.problem}>
					<span className={s.problemGlyph} data-tone={look.tone}>
						<Glyph name={look.glyph} size={16} />
					</span>
					<span>{voiceProblemText(locale, state)}</span>
				</p>
				{action && (
					<div className={s.problemAction} data-size="s">
						<Button onClick={() => onCommand('fix')}>{action}</Button>
					</div>
				)}
			</div>
		);
	}
	const live = state,
		connecting = live.phase === 'connecting',
		speaking = live.phase === 'speaking',
		busy = connecting || live.phase === 'working';
	const line =
		live.phase === 'working' && live.tool && !live.line
			? toolLine(locale, live.tool)
			: live.line
				? `“${live.line}”`
				: live.phase === 'working' && live.tool
					? toolLine(locale, live.tool)
					: null;
	const end = t(locale, 'End (voice)');
	return (
		<div className={s.strip} role="status" aria-live="polite">
			<div className={s.state}>
				<VoiceBars
					size="popover"
					tone={
						connecting || (live.muted && live.phase !== 'needs')
							? 'still'
							: live.phase === 'needs'
								? 'amber'
								: speaking
									? 'fg'
									: 'accent'
					}
					source={speaking ? 'output' : 'input'}
					subscribe={subscribeLevel}
				/>
				<span className={s.word} data-amber={live.phase === 'needs' || undefined}>
					{busy && <Spinner size={13} />}
					{stateWord(locale, live)}
				</span>
			</div>
			{line !== null && (
				<p
					className={s.line}
					data-quote={typeof line === 'string' || undefined}
					data-dim={live.muted || undefined}>
					{line}
				</p>
			)}
			{live.cards.length > 0 && (
				<div className={s.cards}>
					{live.cards.map((card) => (
						<Card key={card.id} locale={locale} card={card} onCard={onCard} />
					))}
				</div>
			)}
			<footer className={s.footer} data-size="m" data-pill>
				<Button
					variant="ghost"
					className={s.mic}
					aria-pressed={live.muted}
					aria-disabled={connecting || undefined}
					held={live.muted}
					onClick={() => {
						if (!connecting) onCommand('mute');
					}}>
					<Glyph name={live.muted ? 'mic-muted' : 'mic'} size={16} />
					{live.muted ? t(locale, 'Unmute microphone') : t(locale, 'Mute microphone')}
				</Button>
				<Button title={withShortcut(end, shortcut)} onClick={() => onCommand('end')}>
					{end}
				</Button>
			</footer>
		</div>
	);
}
