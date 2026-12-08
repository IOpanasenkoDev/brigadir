import { memoryMessages, t, type Locale, type MemoryEntry, type MessageKey } from '@brigadir/core';
import { Button } from './ui/Controls';
import { Glyph } from './ui/Glyph';
import { toastError } from './ui/Toast';
import service from './Crew.module.css';
import s from './MemoryNotice.module.css';

/** A memory change main refused, in the interface language: its own reason when it is one of memory's, else a plain «could not». */
export function memoryError(locale: Locale, error: unknown) {
	const said = error instanceof Error ? error.message : String(error);
	const known = Object.values(memoryMessages).find((message) => said.includes(message));
	toastError(t(locale, (known ?? 'Could not change the memory.') as MessageKey));
}
/**
 * spec/settings-modules-and-onboarding#memory-notices: «Remembered: …» after the turn a fact came from, in the crew service-row look — `Undo`
 * and `Open memory`; taken back it reads struck through with `Undone`; an updated fact has `was …` on a second line.
 */
export function MemoryNotice({
	entry,
	locale,
	onOpen,
}: {
	entry: MemoryEntry;
	locale: Locale;
	onOpen(id: string): void;
}) {
	const undone = entry.undone,
		was = !undone && entry.previous;
	const row = (
		<div
			className={`${service.service} ${s.row}`}
			data-size="s"
			data-memory-notice={undone ? 'undone' : was ? 'updated' : 'saved'}>
			<Glyph name="brain" size={13} />
			<span className={s.lead}>{t(locale, 'Remembered:')}</span>
			<span className={`${service.label} ${s.fact}`} title={undone ? undone.text : entry.text}>
				{undone ? <s>{undone.text}</s> : entry.text}
			</span>
			{undone ? (
				<small className={s.tag}>{t(locale, 'Undone')}</small>
			) : (
				<span className={s.actions}>
					<Button
						variant="ghost"
						onClick={() =>
							void window.brigadir
								.memoryAction({ kind: 'undo', id: entry.id, text: entry.text })
								.catch((error: unknown) => memoryError(locale, error))
						}>
						{t(locale, 'Undo (memory)')}
					</Button>
					<Button variant="ghost" onClick={() => onOpen(entry.id)}>
						{t(locale, 'Open memory')}
					</Button>
				</span>
			)}
		</div>
	);
	return was ? (
		<div className={s.updated} data-memory-updated>
			{row}
			<div className={s.was}>
				{t(locale, 'was')} {was}
			</div>
		</div>
	) : (
		row
	);
}
