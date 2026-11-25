import type { ComponentProps, ReactNode } from 'react';
import { Glyph } from './Glyph';
import styles from './ComposerIsland.module.css';

/**
 * spec/composer#island, spec/composer#glass-overlay, spec/composer#agent-capsule: the composer island — the glass card with the text and the agent
 * row, and under it the environment line (`footer`). The task chat fills it with the live editor and controls; the intro's sample window shows the
 * same island at rest (spec/settings-modules-and-onboarding#intro-steps, rule 17). The caller places it (`className`: margins, width); the look is here.
 */
export function ComposerIsland({
	className,
	footer,
	children,
	...form
}: ComponentProps<'form'> & { footer?: ReactNode }) {
	return (
		<form className={className ? `${styles.island} ${className}` : styles.island} {...form}>
			<div className={styles.card}>{children}</div>
			{footer}
		</form>
	);
}
/**
 * The text area of the island. The chat mounts its editor into it; a shown island passes `placeholder` and gets the empty
 * field's line in the editor's font, padding and colour.
 */
export function ComposerText({
	className,
	placeholder,
	children,
	...div
}: ComponentProps<'div'> & { placeholder?: string | undefined }) {
	return (
		<div className={className ? `${styles.text} ${className}` : styles.text} {...div}>
			{placeholder !== undefined && <p className={styles.still}>{placeholder}</p>}
			{children}
		</div>
	);
}
/** spec/composer#agent-row: the agent row, all M 28 — `attach` and the agent's options on the left, the context and Send/Stop together on the right. */
export function ComposerBar({
	attach,
	options,
	children,
}: {
	attach: ReactNode;
	options?: ReactNode;
	children: ReactNode;
}) {
	return (
		<div className={styles.bar} data-composer-bar>
			{attach}
			{options}
			<span className={styles.space} />
			<span className={styles.controls}>{children}</span>
		</div>
	);
}
/** spec/composer#paste: the drop overlay over the island's card; first in the card, under nothing else. */
export function ComposerDropZone({ title, note }: { title: string; note: string }) {
	return (
		<div className={styles.dropZone} aria-hidden="true">
			<div>
				<span>
					<Glyph name="drop" size={14} />
					{title}
				</span>
				<small>{note}</small>
			</div>
		</div>
	);
}
/** spec/composer#mention-menu: where the island's `@` and `/` menus stand (`menu.className` of `useMentionEditor`), and a task row's state glyph in them. */
export function composerMenuClass(slash: boolean): string {
	return slash ? `${styles.menu ?? ''} ${styles.slashMenu ?? ''}` : (styles.menu ?? '');
}
export const composerMenuTaskIcon = styles.menuTaskIcon ?? '';
