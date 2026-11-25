import styles from './FilePath.module.css';
/**
 * spec/editor#editor-chrome: a file path — the folder dimmed, the name strong, the unsaved mark after it. `row` is the
 * smaller look of a list row (the chat's changed files); the default is a document header's.
 */
export function FilePath({
	path,
	dirty = false,
	size = 'header',
}: {
	path: string;
	dirty?: boolean;
	size?: 'header' | 'row';
}) {
	const index = path.lastIndexOf('/');
	return (
		<span className={styles.path} title={path} data-size-path={size}>
			{index >= 0 && <span className={styles.directory}>{path.slice(0, index + 1)}</span>}
			<strong>
				{path.slice(index + 1)}
				{dirty ? <span className={styles.dirty}>{' •'}</span> : ''}
			</strong>
		</span>
	);
}
