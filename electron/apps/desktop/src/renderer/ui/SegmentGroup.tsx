import { Children, Fragment, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react';
import c from './Controls.module.css';
import s from './SegmentGroup.module.css';

/**
 * spec/task-window#toolbar: the toolbar's command `start ▾ │ ▶` — its parts in the shared capsule (`Controls` `.capsule`, the look of
 * Layout's Switches too): the row's height + 2, pill parts of the row's height − 2. A 1 px rule between parts hides next to a hovered,
 * pressed, open or focused part, so the hover never sits under a line.
 */
export function SegmentGroup({
	children,
	className = '',
	...data
}: { children: ReactNode; className?: string | undefined } & {
	[key: `data-${string}`]: string | boolean | undefined;
}) {
	const parts = Children.toArray(children).filter(Boolean);
	return (
		<div {...data} className={`${c.capsule} ${className}`}>
			{parts.map((part, index) => (
				<Fragment key={index}>
					{index > 0 && <span className={s.rule} aria-hidden="true" />}
					{part}
				</Fragment>
			))}
		</div>
	);
}
/** One part of a `SegmentGroup`: a square for a glyph, `wide` for a name. */
export function SegmentPart({
	wide = false,
	className = '',
	ref,
	...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { wide?: boolean; ref?: Ref<HTMLButtonElement> }) {
	return (
		<button
			type="button"
			{...props}
			ref={ref}
			className={`${s.part} ${className}`}
			data-wide={wide || undefined}
		/>
	);
}
