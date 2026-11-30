import type { FileStatus } from '@brigadir/core';
import styles from './StatusLetter.module.css';

/** A changed file's git status from its `git diff --name-status` letter (`M`, `A`, `D`, `R100`, `C75`, `T`). */
export function gitFileStatus(status: string): FileStatus {
	const letter = status.charAt(0);
	return letter === 'A' || letter === 'C'
		? 'added'
		: letter === 'D'
			? 'deleted'
			: letter === 'R'
				? 'renamed'
				: letter === 'U'
					? 'conflict'
					: 'modified';
}

/**
 * spec/task-window#files-look, spec/task-window#panel: a changed file's git letter (`M A D R U C`) — mono 10 / 700 in the colour of its
 * state, a 14 px column. The Files tree ends a row with it, the Changes list starts a row with it. Decorative: the state is in the
 * row's own text or `aria-description`.
 */
export function StatusLetter({
	status,
	letter,
	title,
	className,
}: {
	status: FileStatus;
	letter: string;
	title?: string | undefined;
	className?: string | undefined;
}) {
	return (
		<span
			className={className ? `${styles.letter} ${className}` : styles.letter}
			data-status={status}
			title={title}
			aria-hidden>
			{letter}
		</span>
	);
}
