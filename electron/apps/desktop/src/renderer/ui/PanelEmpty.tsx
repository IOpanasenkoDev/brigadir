import type { ReactNode } from 'react';
import { Glyph, type GlyphName } from './Glyph';
import s from './PanelEmpty.module.css';

/**
 * spec/task-window#panel: a panel list with nothing to show — a 16 px --fg3 glyph, the title 13 / 600 --fg2 and, where the state needs
 * it, one line 12 / 17 --fg3, centred in the list's room (`No changes`, `Worktree removed`).
 */
export function PanelEmpty({
	glyph,
	title,
	children,
	role = 'status',
}: {
	glyph?: GlyphName;
	title: ReactNode;
	children?: ReactNode;
	role?: 'status' | undefined;
}) {
	return (
		<div className={s.empty} role={role} data-panel-empty>
			{glyph && <Glyph name={glyph} size={16} />}
			<strong>{title}</strong>
			{children && <p>{children}</p>}
		</div>
	);
}
