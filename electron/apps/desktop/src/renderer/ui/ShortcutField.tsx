import type { KeyboardEvent } from 'react';
import {
	acceleratorFromKey,
	formatAccelerator,
	menuCommands,
	t,
	type Locale,
	type MessageKey,
	type ShortcutConflict,
} from '@brigadir/core';
import { Button } from './Controls';
import s from './ShortcutField.module.css';
/** A command's name as the keymap shows it. */
export function commandName(locale: Locale, id: string): string {
	const command = menuCommands.find((item) => item.id === id);
	if (!command) return id;
	return command.label === 'Search Everywhere…' ? command.label : t(locale, command.label);
}
/** Why a key cannot go to a command: another command has it, or the system or the app reserves it. */
export function shortcutConflictText(
	locale: Locale,
	accelerator: string,
	conflict: ShortcutConflict
): string {
	const key = formatAccelerator(accelerator);
	return conflict.kind === 'command'
		? t(locale, '{key} is already used by “{name}”.')
				.replace('{key}', key)
				.replace('{name}', commandName(locale, conflict.commandId))
		: t(
				locale,
				conflict.owner === 'macOS'
					? '{key} is reserved by macOS: {name}.'
					: conflict.owner === 'system'
						? '{key} is reserved by the system: {name}.'
						: '{key} is reserved by the app: {name}.'
			)
				.replace('{key}', key)
				.replace('{name}', t(locale, conflict.name as MessageKey));
}
/**
 * spec/settings-modules-and-onboarding#settings-keys (rule 17): a command's key as a chip — a click records a new one (`Press keys…`,
 * `Esc` cancels), the keymap list and the Voice popup's system-wide shortcut alike. `conflict` turns it amber; `card` lays it on a
 * --tint card (--tint2 chip).
 */
export function ShortcutField({
	locale,
	label,
	value,
	recording,
	conflict = false,
	card = false,
	disabled = false,
	onRecording,
	onKey,
}: {
	locale: Locale;
	/** The command's name; the accessible name adds the key. */
	label: string;
	/** The key now, as an accelerator; null — none. */
	value: string | null;
	recording: boolean;
	conflict?: boolean;
	card?: boolean;
	disabled?: boolean;
	onRecording(on: boolean): void;
	onKey(accelerator: string): void;
}) {
	const record = (event: KeyboardEvent) => {
		if (!recording) return;
		event.preventDefault();
		event.stopPropagation();
		if (event.key === 'Escape') {
			onRecording(false);
			return;
		}
		const accelerator = acceleratorFromKey(event);
		if (!accelerator) return;
		onRecording(false);
		onKey(accelerator);
	};
	return (
		<Button
			className={s.chip}
			data-recording={recording}
			data-empty={!recording && !value ? true : undefined}
			data-conflict={conflict || undefined}
			data-card={card || undefined}
			disabled={disabled}
			aria-label={`${label} · ${value ? formatAccelerator(value) : '—'}`}
			onClick={() => onRecording(!recording)}
			onKeyDown={record}
			onBlur={() => {
				if (recording) onRecording(false);
			}}>
			{recording ? (
				<span className={s.press}>{t(locale, 'Press keys…')}</span>
			) : value ? (
				formatAccelerator(value)
			) : (
				'—'
			)}
		</Button>
	);
}
