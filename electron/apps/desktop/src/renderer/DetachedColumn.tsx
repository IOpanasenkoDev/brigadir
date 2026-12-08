import type { ReactNode } from 'react';
import { t, type Locale } from '@brigadir/core';
import { ResizeHandle } from './ui/ResizeHandle';
import styles from './DetachedPanel.module.css';
import taskStyles from './TaskView.module.css';

/** The list column's width in a separate window: what the person dragged, never under what its header row needs. */
export type ColumnSize = { width: number; minimum: number; onResize(width: number): void };

/** The room the viewer or editor keeps beside a dragged-out list. */
const VIEWER_MIN = 360;

/**
 * spec/task-window#detached-panel «Viewer of the Changes and PR windows»: the tab's list as a column, the whole window
 * while nothing is open beside it; with something open its edge drags (`Resize the list`).
 */
export function DetachedColumn({
	locale,
	size,
	beside,
	label,
	children,
}: {
	locale: Locale;
	size: ColumnSize;
	/** Something is open beside the list. */
	beside: boolean;
	label?: string;
	children: ReactNode;
}) {
	const width = Math.max(size.width, size.minimum);
	return (
		<>
			<section
				className={`${taskStyles.changes} ${styles.panel}`}
				data-files-tree={beside ? 'beside' : undefined}
				data-header-column=""
				aria-label={label}
				style={beside ? { width } : undefined}>
				{children}
			</section>
			{beside && (
				<ResizeHandle
					label={t(locale, 'Resize the list')}
					value={width}
					min={size.minimum}
					max={Math.max(size.minimum, window.innerWidth - VIEWER_MIN)}
					edge="end"
					onChange={size.onResize}
					onCommit={() => {}}
				/>
			)}
		</>
	);
}
