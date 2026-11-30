import type { HTMLAttributes, Ref } from 'react';
import s from './FileListBox.module.css';

/**
 * Rule 17: the inset box of file rows inside a dialog — the commit dialog's changed files (spec/git#commit-dialog) and the Conflicts
 * dialog's files (spec/appearance#evolution-redesign): `--win` inside a half-pixel `--line`, radius 10, rows edge to edge. Rows are the caller's.
 */
export function FileListBox({
	ref,
	className = '',
	...props
}: HTMLAttributes<HTMLDivElement> & { ref?: Ref<HTMLDivElement> }) {
	return <div ref={ref} {...props} className={`${s.box} ${className}`} />;
}
