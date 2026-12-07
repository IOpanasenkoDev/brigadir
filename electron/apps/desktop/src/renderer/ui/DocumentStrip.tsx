import type { HTMLAttributes, KeyboardEvent, ReactNode } from 'react';
import { documentTabTails, t, type Locale } from '@brigadir/core';
import { tabStripStyles } from './TabStrip';
import { useTabStrip } from './use-tab-strip';
import { Glyph } from './Glyph';

/** Arrows, Home and End move between the tabs of a strip and show the one they reach. */
export function documentStripKeys(event: KeyboardEvent<HTMLElement>) {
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
}

/**
 * spec/appearance#one-look-one-component: one document tab — the work area's editor groups and a separate window's strip draw
 * it. The icon, the name with the folder tail of namesakes, the marks, the unsaved dot in the ×'s place; × or a middle click
 * closes it. A strip adds its own behaviour (drag, menus) through `rootProps`.
 */
export function DocumentTabView({
	selected,
	name,
	tail,
	label,
	title,
	icon,
	mark,
	dirty,
	busy,
	conflict,
	badges,
	after,
	closeLabel,
	locale,
	onSelect,
	onClose,
	rootProps,
}: {
	selected: boolean;
	/** The name on the tab; `title` and `label` (the accessible name) carry the whole path. */
	name: string;
	/** The folders that tell namesakes of the strip apart (`documentTabTails`). */
	tail?: string | undefined;
	label: string;
	title: string;
	icon: ReactNode;
	/** `#421` of a PR file or overview, `@a1b2c3d` of a commit file. */
	mark?: string | undefined;
	dirty?: boolean | undefined;
	/** The × is off (a buffer being saved). */
	busy?: boolean | undefined;
	/** The file still has conflict markers. */
	conflict?: boolean | undefined;
	/** Marks after the name (the agent's tag or dot of a browser tab). */
	badges?: ReactNode;
	/** Controls between the tab and its × (the speaker of a browser tab). */
	after?: ReactNode;
	/** The accessible name of the ×. */
	closeLabel: string;
	locale: Locale;
	onSelect(): void;
	onClose(): void;
	rootProps?: HTMLAttributes<HTMLDivElement> & { [data: `data-${string}`]: unknown };
}) {
	return (
		<div
			{...rootProps}
			className={tabStripStyles.tab}
			data-document-tab
			data-active={selected}
			data-dirty={Boolean(dirty && !busy)}
			onMouseDown={(event) => {
				if (event.button === 1) event.preventDefault();
			}}
			onAuxClick={(event) => {
				if (event.button !== 1) return;
				event.preventDefault();
				if (!busy) onClose();
			}}>
			<button
				role="tab"
				aria-selected={selected}
				tabIndex={selected ? 0 : -1}
				aria-label={label}
				title={title}
				onClick={onSelect}>
				{icon}
				<span className={tabStripStyles.label}>
					<span className={tabStripStyles.name}>{name}</span>
					{/* The marks keep `…/` before the folder while the tail gives way from its head. */}
					{tail && <span className={tabStripStyles.tail}>{`‎${tail}‎`}</span>}
				</span>
				{badges}
				{mark && <small className={tabStripStyles.mark}>{mark}</small>}
				{conflict && (
					<span
						className={tabStripStyles.conflictDot}
						role="img"
						aria-label={t(locale, 'Conflict place')}
					/>
				)}
				{/* Unsaved: a dot in the ×'s place (the × comes back under the pointer). */}
				{dirty && !busy && (
					<span className={tabStripStyles.dirty} role="img" aria-label={t(locale, 'Unsaved')} />
				)}
			</button>
			{after}
			<button
				className={tabStripStyles.close}
				disabled={busy}
				aria-label={closeLabel}
				onClick={onClose}>
				<Glyph name="close" size={9} />
			</button>
		</div>
	);
}

export type DocumentStripTab = {
	id: string;
	/** The name on the tab; `title` and the accessible name carry the whole path. */
	name: string;
	/** The whole path (or the tab's title); namesakes of the strip are told apart by its folders. */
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
 * spec/task-window#detached-panel: the strip of a separate window's files or diffs — the editor groups' tabs (`DocumentTabView`)
 * without their drag, groups and menus. Arrows, Home and End move between the tabs; × or a middle click closes one.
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
	const tails = documentTabTails(
		tabs.map((tab) => ({ id: tab.id, kind: 'file' as const, path: tab.title, target: tab.id }))
	);
	return (
		<div
			ref={strip}
			className={`${tabStripStyles.tabs} ${tabStripStyles.documents}`}
			data-size="s"
			data-group-focused
			role="tablist"
			aria-label={t(locale, 'Documents')}
			onKeyDown={documentStripKeys}>
			{tabs.map((tab) => (
				<DocumentTabView
					key={tab.id}
					selected={tab.id === active}
					name={tab.name}
					tail={tails.get(tab.id)}
					label={tab.label}
					title={tab.title}
					icon={tab.icon}
					mark={tab.mark}
					dirty={tab.dirty}
					busy={tab.busy}
					closeLabel={`${closeLabel} · ${tab.title}`}
					locale={locale}
					onSelect={() => onSelect(tab.id)}
					onClose={() => onClose(tab.id)}
				/>
			))}
		</div>
	);
}
