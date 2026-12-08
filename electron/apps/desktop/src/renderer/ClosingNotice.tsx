import { t, type Locale } from '@brigadir/core';
import { Button } from './ui/Controls';
import type { EditorModel } from './editor-model';
import editorStyles from './CodeEditor.module.css';

/**
 * spec/editor#closing-tabs: closing tabs with unsaved edits — the band over the editor in the row's S, `Keep editing` and a
 * solid red `Discard changes`. The task window's work area and the Files window's editor (spec/task-window#detached-panel).
 */
export function ClosingNotice({
	locale,
	closing,
	onKeep,
	onDiscard,
}: {
	locale: Locale;
	closing: EditorModel[];
	onKeep(): void;
	onDiscard(): void;
}) {
	if (!closing.length) return null;
	return (
		<div role="alert" className={editorStyles.notice} data-size="s" data-closing-notice>
			{t(locale, 'There are unsaved changes.')}{' '}
			{closing.map((model) => model.document.path).join(', ')}{' '}
			<Button onClick={onKeep}>{t(locale, 'Keep editing')}</Button>{' '}
			<Button
				appearance="danger"
				variant="solid"
				disabled={closing.some((model) => model.saving)}
				onClick={onDiscard}>
				{t(locale, 'Discard changes')}
			</Button>
		</div>
	);
}
