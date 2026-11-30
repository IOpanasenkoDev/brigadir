import type { ReactNode } from 'react';
import { formatTime } from '@brigadir/core';
import { Chevron } from './Controls';
import { Glyph, type GlyphName } from './Glyph';
import s from './FoldStrip.module.css';
/**
 * spec/chat-turns-plans-and-questions#plan-row, spec/chat-turns-plans-and-questions#plan-approval: a decided card of the log folds into this
 * strip — a 40-px row in a 12-px frame of --line, the glyph, the title, what the caller adds and a chevron; the chevron unfolds `body`
 * under a hairline. The whole row hovers (rule 15). One strip for the agent's plan, the crew's plan, the hire and the design review
 * (rule 17: one look, one component).
 */
export function FoldStrip({
	glyph,
	tone,
	title,
	children,
	body,
	open,
	onToggle,
	className = '',
	...data
}: {
	glyph: GlyphName;
	/** `ok`: the glyph in green (an approved plan). */ tone?: 'ok';
	title: ReactNode;
	/** The row after the title: counts, a tail, the time, a button. */ children?: ReactNode;
	body?: ReactNode;
	open: boolean;
	onToggle(event: React.SyntheticEvent<HTMLDetailsElement>): void;
	className?: string | undefined;
} & { [key: `data-${string}`]: string | boolean | undefined }) {
	return (
		<details
			{...data}
			className={`${s.strip} ${className}`}
			data-tone={tone}
			open={open}
			onToggle={onToggle}>
			<summary>
				<Glyph name={glyph} size={13} />
				<strong>{title}</strong>
				{children}
				<span className={s.chevron}>
					<Chevron />
				</span>
			</summary>
			{body}
		</details>
	);
}
/** A count or a quiet word after the title: 11.5 in --fg3. */
export function FoldNote({ children }: { children: ReactNode }) {
	return <small className={s.note}>{children}</small>;
}
/** The time at the row's right end, 11 tabular in --fg3. */
export function FoldTime({ at }: { at: string }) {
	return (
		<time className={s.time} dateTime={at}>
			{formatTime(at)}
		</time>
	);
}
/** The folded body: 10 / 14 / 12 under a hairline. */
export function FoldBody({ children }: { children: ReactNode }) {
	return <div className={s.body}>{children}</div>;
}
/** The folded parts: 30-px numbered rows, the title and who took it. */
export function FoldRows({
	rows,
}: {
	rows: readonly { id: string; title: string; who: ReactNode }[];
}) {
	return (
		<ol className={s.rows}>
			{rows.map((row, index) => (
				<li key={row.id}>
					<span>{index + 1}</span>
					<span>{row.title}</span>
					{row.who}
				</li>
			))}
		</ol>
	);
}
