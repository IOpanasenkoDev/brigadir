import type { CSSProperties, ReactNode } from 'react';
import { t, type Locale } from '@brigadir/core';
import { Glyph, type GlyphName } from './ui/Glyph';
import { GlyphTile } from './ui/ProjectIcon';
import styles from './App.module.css';

/**
 * spec/sidebar#section-rail (rule 17): a group of a section's list in the project group's look — the chevron, the glyph on a grey 22 px
 * tile (as Notes' «No project»), the name and the count; the whole header folds it (rule 15). The Brigadir, Notes, Todo and Slack sections' lists; a project's group takes its icon and tone.
 */
export function SidebarGroup({
	locale,
	name,
	glyph,
	icon,
	tone,
	title,
	count,
	action,
	shut,
	onFold,
	children,
	...data
}: {
	locale: Locale;
	name: string;
	glyph?: GlyphName;
	/** In place of the glyph: a project's icon. */ icon?: ReactNode;
	/** A project's tone on the header (`projectToneStyle`). */ tone?: CSSProperties | undefined;
	/** The name's tooltip: a project's folder. */ title?: string | undefined;
	/** Absent — the header has no count (the Slack section's groups). */ count?: number | undefined;
	/** The header's last button (a Notes project group's `New note`), as the Tasks group ends with `New task`. */
	action?: ReactNode;
	shut: boolean;
	onFold(): void;
	children: ReactNode;
} & { [key: `data-${string}`]: string | undefined }) {
	return (
		<section className={styles.project} data-open={!shut} {...data}>
			<div className={styles.projectHeader} style={tone}>
				<button
					className={styles.projectCollapse}
					aria-label={`${t(locale, shut ? 'Expand project' : 'Collapse project')} · ${name}`}
					title={t(locale, shut ? 'Expand project' : 'Collapse project')}
					aria-expanded={!shut}
					onClick={onFold}>
					<Glyph name="sidebar-chevron" size={10} />
				</button>
				<span className={styles.projectIconButton} aria-hidden="true">
					{icon ?? (glyph && <GlyphTile glyph={glyph} />)}
				</span>
				<h3 title={title}>
					<button className={styles.projectSelect} aria-expanded={!shut} onClick={onFold}>
						{name}
					</button>
				</h3>
				{count !== undefined && <span className={styles.sectionGroupCount}>{count}</span>}
				{action}
			</div>
			<div className={styles.projectDisclosure} data-open={!shut} inert={shut} aria-hidden={shut}>
				<div>{children}</div>
			</div>
		</section>
	);
}
