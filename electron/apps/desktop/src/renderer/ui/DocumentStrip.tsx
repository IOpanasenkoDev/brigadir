import type { KeyboardEvent, ReactNode } from 'react';
import { t, type Locale } from '@brigadir/core';
import { tabStripStyles } from './TabStrip';
import { useTabStrip } from './use-tab-strip';
import { Glyph } from './Glyph';

export type DocumentStripTab = {
	id: string;
	/** The name on the tab; `title` and the accessible name carry the whole path. */
	name: string;
	title: string;
	label: string;
	icon: ReactNode;
	/** `#421` of a PR file or overview, `@a1b2c3d` of a commit file. */
	mark?: string | undefined;
	dirty?: boolean | undefined;
	/** The × is off (a buffer being saved). */
	busy?: boolean | undefined;
};

/**
 * spec/task-window#detached-panel: the strip of a separate window's files or diffs — the editor groups' tab look without their
 * drag, groups and menus. Arrows, Home and End move between the tabs; × or a middle click closes one.
 */
export function DocumentStrip({
	tabs,
	active,
	locale,
	closeLabel,
	onSelect,
	onClose,
}: {
	tabs: DocumentStripTab[];
	active: string | null;
	locale: Locale;
	closeLabel: string;
	onSelect(id: string): void;
	onClose(id: string): void;
}) {
	const strip = useTabStrip(active ?? undefined);
	const keys = (event: KeyboardEvent<HTMLElement>) => {
		if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
		const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
		const index = buttons.indexOf(event.target as HTMLButtonElement);
		if (index < 0) return;
		event.preventDefault();
		const next =
			event.key === 'Home'
				? 0
				: event.key === 'End'
					? buttons.length - 1
					: (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
		buttons[next]?.click();
		buttons[next]?.focus();
	};
	return (
		<div
			ref={strip}
			className={`${tabStripStyles.tabs} ${tabStripStyles.documents}`}
			data-size="s"
			data-group-focused
			role="tablist"
			aria-label={t(locale, 'Documents')}
			onKeyDown={keys}>
			{tabs.map((tab) => {
				const selected = tab.id === active;
				return (
					<div
						key={tab.id}
						className={tabStripStyles.tab}
						data-document-tab
						data-active={selected}
						data-dirty={Boolean(tab.dirty && !tab.busy)}
						onMouseDown={(event) => {
							if (event.button === 1) event.preventDefault();
						}}
						onAuxClick={(event) => {
							if (event.button !== 1) return;
							event.preventDefault();
							if (!tab.busy) onClose(tab.id);
						}}>
						<button
							role="tab"
							aria-selected={selected}
							tabIndex={selected ? 0 : -1}
							aria-label={tab.label}
							title={tab.title}
							onClick={() => onSelect(tab.id)}>
							{tab.icon}
							<span className={tabStripStyles.label}>
								<span className={tabStripStyles.name}>{tab.name}</span>
							</span>
							{tab.mark && <small className={tabStripStyles.mark}>{tab.mark}</small>}
							{/* Unsaved: a dot in the ×'s place (the × comes back under the pointer). */}
							{tab.dirty && !tab.busy && (
								<span
									className={tabStripStyles.dirty}
									role="img"
									aria-label={t(locale, 'Unsaved')}
								/>
							)}
						</button>
						<button
							className={tabStripStyles.close}
							disabled={tab.busy}
							aria-label={`${closeLabel} · ${tab.title}`}
							onClick={() => onClose(tab.id)}>
							<Glyph name="close" size={9} />
						</button>
					</div>
				);
			})}
		</div>
	);
}
