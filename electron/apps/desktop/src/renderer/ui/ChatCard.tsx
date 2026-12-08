import type { HTMLAttributes, ReactNode } from 'react';
import { Glyph, type GlyphName } from './Glyph';
import s from './ChatCard.module.css';
/**
 * spec/appearance#one-look-one-component: a card in the log — a head with a glyph, a title and a muted hint, a body and a foot with a note and
 * actions. `waiting` rings the card in amber and tints its head: it waits for the person (rule 17).
 */
export function ChatCard({
	glyph,
	title,
	hint,
	waiting = false,
	note,
	actions,
	aside,
	flush = false,
	noteWraps = false,
	plainGlyph = false,
	className = '',
	children,
	...rest
}: {
	glyph: GlyphName;
	title: ReactNode;
	hint?: ReactNode;
	waiting?: boolean;
	note?: ReactNode;
	actions?: ReactNode;
	/** What the head shows at its right end: the crew's glyphs and size (spec/chat-turns-plans-and-questions#plan-row). */ aside?: ReactNode;
	/** The body draws its own sections edge to edge, each under a hairline (the crew plan and the hire card). */ flush?: boolean;
	/** The foot's note wraps instead of ending in «…»: a reason the person must read whole. */ noteWraps?: boolean;
	/** The head's glyph in `--fg`, not the accent: the foreman's helmet. */ plainGlyph?: boolean;
	className?: string | undefined;
	children: ReactNode;
} & Omit<HTMLAttributes<HTMLElement>, 'title'> & {
		[key: `data-${string}`]: string | boolean | undefined;
	}) {
	return (
		<section {...rest} className={`${s.card} ${className}`} data-waiting={waiting || undefined}>
			<header className={s.head} data-plain={plainGlyph || undefined}>
				{waiting && <span className={s.wait} aria-hidden="true" />}
				<Glyph name={glyph} size={14} />
				<strong>{title}</strong>
				{hint && <small className={s.hint}>{hint}</small>}
				{aside && <span className={s.aside}>{aside}</span>}
			</header>
			<div className={s.body} data-flush={flush || undefined}>
				{children}
			</div>
			{(note || actions) && (
				<footer className={s.foot}>
					<small className={s.note} data-wrap={noteWraps || undefined}>
						{note}
					</small>
					{actions}
				</footer>
			)}
		</section>
	);
}
/** A chip of the card's body: a glyph and a value on the tint, 24 px. */
export function ChatCardChips({ children }: { children: ReactNode }) {
	return <div className={s.chips}>{children}</div>;
}
export function ChatCardChip({
	children,
	onClick,
	size,
	tone,
	...rest
}: {
	children: ReactNode;
	onClick?: (() => void) | undefined;
	/** `s` — 20 px, 11.5 px text: a chip inside a row's title line (a to-do's reminder, spec/todo-and-slack-inbox#todo-reminder). */
	size?: 's' | undefined;
	/** `amber` — something waits on the person now (a reminder that is due). */
	tone?: 'amber' | undefined;
} & HTMLAttributes<HTMLSpanElement> & {
		[key: `data-${string}`]: string | boolean | undefined;
	}) {
	const look = { 'data-chip-size': size, 'data-tone': tone };
	// spec/reviews#plan-surfaces: a chip that opens something (a saved source) is a button with the chip's look and a hover.
	if (onClick)
		return (
			<button
				type="button"
				{...(rest as HTMLAttributes<HTMLButtonElement>)}
				{...look}
				className={s.chip}
				data-action
				onClick={onClick}>
				{children}
			</button>
		);
	return (
		<span {...rest} {...look} className={s.chip}>
			{children}
		</span>
	);
}
