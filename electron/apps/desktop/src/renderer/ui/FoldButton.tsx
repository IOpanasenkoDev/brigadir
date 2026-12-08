import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Glyph } from './Glyph';
import s from './FoldButton.module.css';

/**
 * spec/appearance#one-look-one-component: a quiet fold — `Completed · 3` under a sidebar project, a kind's group on the memory screen — the
 * label in --fg3 with a 9 px chevron that turns while folded. The feature places it (width, padding); the look is here.
 */
export function FoldButton({
	open,
	children,
	className = '',
	...props
}: { open: boolean; children: ReactNode } & Omit<
	ButtonHTMLAttributes<HTMLButtonElement>,
	'children'
>) {
	return (
		<button type="button" {...props} className={`${s.fold} ${className}`} aria-expanded={open}>
			<span>{children}</span>
			<Glyph name="sidebar-chevron" size={9} />
		</button>
	);
}
