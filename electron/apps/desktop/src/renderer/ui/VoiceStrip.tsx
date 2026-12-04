import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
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
import { PopupClose } from './PopupClose';
import s from './VoiceStrip.module.css';

export type VoiceStripSize = 'window' | 'screen';
type Live = Extract<VoiceState, { kind: 'live' }>;
type Problem = Extract<VoiceState, { kind: 'problem' }>;

/** The level bars' heights at rest and their reach, as drawn (spec/voice#voice-strip). */
const rest = [3, 3, 3, 3, 3],
	reach = [8, 16, 11, 18, 7];
/**
 * spec/voice#voice-strip: five bars that follow the microphone (accent) or the voice (text colour); still and grey while connecting or
 * muted. They are the only thing that moves continuously, written straight to the DOM about fifteen times a second; they stand still
 * under `prefers-reduced-motion`.
 */
function Bars({
	source,
	still,
	subscribe,
}: {
	source: 'input' | 'output';
	still: boolean;
	subscribe?: ((listener: (level: VoiceLevel) => void) => () => void) | undefined;
}) {
	const node = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		const bars = [...(node.current?.children ?? [])] as HTMLElement[];
		const draw = (value: number) =>
			bars.forEach((bar, index) => {
				bar.style.height = `${Math.round(rest[index]! + (reach[index]! - rest[index]!) * value)}px`;
			});
		draw(0);
		if (still || !subscribe || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		return subscribe((level) => draw(Math.min(1, level[source])));
	}, [source, still, subscribe]);
	return (
		<span ref={node} className={s.bars} data-source={still ? 'still' : source} aria-hidden="true">
			{rest.map((height, index) => (
				<i key={index} style={{ height }} />
			))}
		</span>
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
function problemText(locale: Locale, problem: Problem): string {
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
/** spec/voice#voice-cards: one card — a glyph, what happened and its object, the action; a consent card rings amber and wraps. */
function Card({
	locale,
	card,
	onCard,
	onHover,
}: {
	locale: Locale;
	card: VoiceCard;
	onCard(id: string, action: VoiceCardAction): void;
	onHover(id: string, on: boolean): void;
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
			data-size="m"
			data-pill
			role={waiting ? 'alertdialog' : 'status'}
			aria-label={title}
			onPointerEnter={() => onHover(card.id, true)}
			onPointerLeave={() => onHover(card.id, false)}
			onFocus={() => onHover(card.id, true)}
			onBlur={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget as Node | null))
					onHover(card.id, false);
			}}>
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
 * spec/voice#voice-strip (rule 17): the voice capsule, one component in two sizes — `window`, 30 px in the title strip with its cards
 * under it; `screen`, the 44 px glass capsule over other apps with its cards above it. A problem turns it into the toast-like row:
 * glyph · text · action · `Esc`. `compact` (a narrow strip) drops the line.
 */
export function VoiceStrip({
	state,
	size,
	locale,
	shortcut,
	compact = false,
	opaque = false,
	width,
	subscribeLevel,
	onCommand,
	onCard,
	onCardHover,
	className = '',
	style,
}: {
	state: VoiceState;
	size: VoiceStripSize;
	locale: Locale;
	/** The `voice` command's key, for `End`'s hint. */
	shortcut?: string | undefined;
	compact?: boolean;
	/** On an opaque fill: the capsule lies over the title block (a narrow strip). */
	opaque?: boolean;
	/** The capsule's width; null — as wide as its content (a narrow strip). */
	width?: number | null;
	subscribeLevel?: (listener: (level: VoiceLevel) => void) => () => void;
	onCommand(command: VoiceCommand): void;
	onCard(id: string, action: VoiceCardAction): void;
	onCardHover(id: string, on: boolean): void;
	className?: string;
	style?: CSSProperties;
}) {
	if (state.kind === 'off') return null;
	const control = size === 'window' ? 's' : 'm';
	if (state.kind === 'problem') {
		const look = problemLook[state.problem],
			action = problemAction(locale, state.problem);
		return (
			<div className={`${s.stack} ${className}`} data-place={size} style={style}>
				<div
					className={s.capsule}
					data-place={size}
					data-problem
					data-size={control}
					data-pill
					role="alert"
					onKeyDown={(event) => {
						if (event.key === 'Escape') {
							event.stopPropagation();
							onCommand('dismiss');
						}
					}}>
					{size === 'screen' && (
						<span className={s.who} aria-hidden="true">
							<Glyph name="helmet" size={16} />
						</span>
					)}
					<span className={s.problemGlyph} data-tone={look.tone}>
						<Glyph name={look.glyph} size={size === 'window' ? 14 : 16} />
					</span>
					<span className={s.problemText}>{problemText(locale, state)}</span>
					{action && <Button onClick={() => onCommand('fix')}>{action}</Button>}
					<PopupClose locale={locale} close={() => onCommand('dismiss')} />
				</div>
			</div>
		);
	}
	const live: Live = state;
	const connecting = live.phase === 'connecting',
		speaking = live.phase === 'speaking',
		word = connecting
			? t(locale, 'Connecting…')
			: live.muted
				? t(locale, 'Muted (microphone)')
				: live.phase === 'needs'
					? t(locale, 'Needs you')
					: live.phase === 'working'
						? t(locale, 'Working')
						: speaking
							? t(locale, 'Speaking')
							: t(locale, 'Listening');
	const line =
		live.phase === 'working' && live.tool && !live.line
			? toolLine(locale, live.tool)
			: live.line
				? `“${live.line}”`
				: live.phase === 'working' && live.tool
					? toolLine(locale, live.tool)
					: null;
	const muteLabel = live.muted ? t(locale, 'Unmute microphone') : t(locale, 'Mute microphone'),
		end = t(locale, 'End (voice)');
	const cards = live.cards.map((card) => (
		<Card key={card.id} locale={locale} card={card} onCard={onCard} onHover={onCardHover} />
	));
	return (
		<div className={`${s.stack} ${className}`} data-place={size} style={style}>
			<div
				className={s.capsule}
				data-place={size}
				data-size={control}
				data-pill
				data-compact={compact || undefined}
				data-opaque={opaque || undefined}
				role="status"
				aria-label={t(locale, 'Voice')}
				style={width ? { width } : undefined}>
				<span className={s.who} data-speaking={speaking || undefined} aria-hidden="true">
					<Glyph name="helmet" size={size === 'window' ? 14 : 16} />
				</span>
				<Bars
					source={speaking ? 'output' : 'input'}
					still={connecting || live.muted}
					subscribe={subscribeLevel}
				/>
				<span className={s.word} data-amber={live.phase === 'needs' || undefined}>
					{(connecting || live.phase === 'working') && <Spinner size={13} />}
					{word}
				</span>
				{!compact && (
					<span
						className={s.line}
						data-quote={typeof line === 'string' || undefined}
						data-dim={live.muted || undefined}>
						{line}
					</span>
				)}
				<IconButton
					shape="square"
					appearance={live.muted ? 'neutral' : 'primary'}
					className={s.mic}
					label={muteLabel}
					aria-pressed={live.muted}
					aria-disabled={connecting || undefined}
					held={live.muted}
					onClick={() => {
						if (!connecting) onCommand('mute');
					}}>
					<Glyph name={live.muted ? 'mic-muted' : 'mic'} size={16} />
				</IconButton>
				<Button
					className={s.end}
					title={withShortcut(end, shortcut)}
					onClick={() => onCommand('end')}>
					{end}
				</Button>
			</div>
			{cards.length > 0 && <div className={s.cards}>{cards}</div>}
		</div>
	);
}
