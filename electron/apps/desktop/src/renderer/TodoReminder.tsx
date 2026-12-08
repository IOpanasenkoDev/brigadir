import { useEffect, useRef, useState, type RefObject } from 'react';
import {
	dayKey,
	defaultNotificationPreferences,
	t,
	todoClock,
	todoReminderDue,
	todoReminderSnoozed,
	todoReminderLabel,
	type Locale,
	type MessageKey,
	type TodoItem,
	type TodoRemind,
	type TodoRepeat,
} from '@brigadir/core';
import { Popover } from './ui/Popover';
import { DayGrid, MonthNav, monthOfDay, monthTitle, shiftDayMonth } from './ui/DayPicker';
import { FormRow } from './ui/FormRow';
import { Button, Popup } from './ui/Controls';
import { TextInput } from './ui/Input';
import { ChatCardChip } from './ui/ChatCard';
import { Glyph } from './ui/Glyph';
import s from './TodoReminder.module.css';

/** The computer's IANA zone: a reminder set here repeats by this wall clock. */
export const localTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
const pad = (value: number) => String(value).padStart(2, '0');
const clockOf = (ms: number) => {
	const date = new Date(ms);
	return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
};
/** A local day and `HH:MM` as an instant; null when either does not read. */
function instantOf(day: string, time: string): number | null {
	const [y, m, d] = day.split('-').map(Number),
		match = /^(\d{1,2}):(\d{2})$/.exec(time);
	if (!y || !m || !d || !match) return null;
	const hours = Number(match[1]),
		minutes = Number(match[2]);
	if (hours > 23 || minutes > 59) return null;
	return new Date(y, m - 1, d, hours, minutes, 0, 0).getTime();
}

/**
 * spec/todo-and-slack-inbox#todo-reminder: the reminder's chip after a to-do's title — `clock` (`schedule` for a repeating one) and the time,
 * `bell` for a sound of its own; amber `Due · 17:00` once it went off and is not done. A click opens `Custom…`.
 */
export function ReminderChip({
	locale,
	item,
	hint = 'Edit Reminder…',
	onOpen,
}: {
	locale: Locale;
	item: { done: boolean; remind: TodoRemind };
	/** The chip's tooltip: on a row it edits the reminder; on a chat card it opens the list. */
	hint?: MessageKey;
	onOpen(): void;
}) {
	const due = todoReminderDue(item),
		label = todoReminderLabel(locale, item, Date.now());
	return (
		<ChatCardChip
			size="s"
			tone={due ? 'amber' : undefined}
			title={t(locale, hint)}
			data-todo-reminder={due ? 'due' : 'set'}
			onClick={onOpen}>
			<Glyph
				name={item.remind.repeat && !todoReminderSnoozed(item.remind) ? 'schedule' : 'clock'}
				size={11}
			/>
			<span>{label}</span>
			{item.remind.sound !== undefined && <Glyph name="bell" size={10} />}
		</ChatCardChip>
	);
}

const repeatLabels: Record<'never' | TodoRepeat, MessageKey> = {
	never: 'Never (repeat)',
	daily: 'Every day',
	weekdays: 'Weekdays',
	weekly: 'Every week',
	monthly: 'Every month',
};
type Draft = { day: string; time: string; repeat: 'never' | TodoRepeat; sound: string };
/** `sound` in the draft: `default` (the `Reminder` slot), `none`, or a sound's name. */
const DEFAULT = 'default',
	NONE = 'none';
function draftOf(item: TodoItem, now: number): Draft {
	const remind = item.remind;
	if (remind) {
		const at = Date.parse(remind.at);
		return {
			day: dayKey(at),
			time: clockOf(at),
			repeat: remind.repeat ?? 'never',
			sound: remind.sound === undefined ? DEFAULT : remind.sound === null ? NONE : remind.sound,
		};
	}
	const date = new Date(now),
		tomorrow = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 9, 0).getTime();
	return { day: dayKey(tomorrow), time: '09:00', repeat: 'never', sound: DEFAULT };
}

/**
 * spec/todo-and-slack-inbox#todo-reminder: `Custom…` — the shared popover at the row, header `Reminder` with `Esc`: the date (the calendar), the time
 * (5-minute steps, any minute typed), `Repeat`, `Sound` (`Default · Glass`, `None`, then the installed sounds; a choice plays it). Footer `Remove`
 * when it has one and `Save`; a time in the past refuses `Save` with `Pick a time in the future.`.
 */
export function ReminderPopover({
	open,
	onClose,
	anchor,
	locale,
	item,
	onSave,
	onRemove,
}: {
	open: boolean;
	onClose(): void;
	anchor: RefObject<HTMLElement | null>;
	locale: Locale;
	item: TodoItem;
	onSave(remind: TodoRemind): void;
	onRemove(): void;
}) {
	const [draft, setDraft] = useState(() => draftOf(item, Date.now())),
		[month, setMonth] = useState(() => monthOfDay(draft.day)),
		[opened, setOpened] = useState(0),
		[sounds, setSounds] = useState<string[]>([]),
		[slot, setSlot] = useState<string | null>(null),
		[now, setNow] = useState(() => Date.now()),
		mounted = useRef(true);
	useEffect(() => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, []);
	useEffect(() => {
		if (!open) return;
		const next = draftOf(item, Date.now());
		setDraft(next);
		setMonth(monthOfDay(next.day));
		setNow(Date.now());
		setOpened((count) => count + 1);
		void window.brigadir.readSounds().then(
			(names) => mounted.current && setSounds(names),
			() => {}
		);
		void window.brigadir.readSettings().then(
			({ settings }) => mounted.current && setSlot(settings.notifications.sounds.reminder),
			() => {}
		);
		// The past grows while the popover is open.
		const timer = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(timer);
	}, [open]);
	const at = instantOf(draft.day, draft.time),
		past = at !== null && at <= now,
		today = dayKey(now);
	const change = (patch: Partial<Draft>) => setDraft((value) => ({ ...value, ...patch }));
	const chooseSound = (value: string) => {
		change({ sound: value });
		const name = value === DEFAULT ? slot : value === NONE ? null : value;
		if (name) void window.brigadir.previewSound(name).catch(() => {});
	};
	const save = () => {
		if (at === null || past) return;
		onSave({
			at: new Date(at).toISOString(),
			timeZone: localTimeZone(),
			repeat: draft.repeat === 'never' ? null : draft.repeat,
			...(draft.sound === DEFAULT ? {} : { sound: draft.sound === NONE ? null : draft.sound }),
			firedAt: null,
		});
	};
	const soundOptions = [
		{
			value: DEFAULT,
			label: t(locale, 'Default · {sound}').replace(
				'{sound}',
				slot ?? defaultNotificationPreferences.sounds.reminder ?? ''
			),
			group: 'own',
		},
		{ value: NONE, label: t(locale, 'None'), group: 'own' },
		...sounds.map((name) => ({ value: name, label: name, group: 'sounds' })),
		...(draft.sound !== DEFAULT && draft.sound !== NONE && !sounds.includes(draft.sound)
			? [{ value: draft.sound, label: draft.sound, group: 'sounds' }]
			: []),
	];
	return (
		<Popover
			open={open}
			onClose={onClose}
			anchor={anchor}
			locale={locale}
			label={t(locale, 'Reminder')}
			width={300}
			overflow="visible"
			initialFocus={(popover) => popover.querySelector<HTMLElement>('[data-day][tabindex="0"]')}
			data-todo-reminder-popover>
			<div className={s.body}>
				<div className={s.calendar}>
					<div className={s.month}>
						<span className={s.monthName}>{monthTitle(locale, month)}</span>
						<MonthNav
							locale={locale}
							onMonth={(by) => setMonth((value) => shiftDayMonth(value, by))}
						/>
					</div>
					<DayGrid
						key={opened}
						locale={locale}
						month={month}
						onMonth={setMonth}
						value={draft.day}
						today={today}
						disabled={(day) => day < today}
						onPick={(day) => change({ day })}
					/>
				</div>
				<FormRow
					label={t(locale, 'Time')}
					under={past ? t(locale, 'Pick a time in the future.') : undefined}>
					<TextInput
						className={s.time}
						type="time"
						step={300}
						aria-label={t(locale, 'Time')}
						aria-invalid={past || undefined}
						value={draft.time}
						onChange={(event) => change({ time: event.currentTarget.value })}
						onKeyDown={(event) => {
							if (event.key === 'Enter') {
								event.preventDefault();
								save();
							}
						}}
					/>
				</FormRow>
				<FormRow label={t(locale, 'Repeat (field)')}>
					<Popup
						label={t(locale, 'Repeat (field)')}
						options={(Object.keys(repeatLabels) as (keyof typeof repeatLabels)[]).map((value) => ({
							value,
							label: t(locale, repeatLabels[value]),
						}))}
						value={draft.repeat}
						onChange={(value) => change({ repeat: value as Draft['repeat'] })}
					/>
				</FormRow>
				<FormRow label={t(locale, 'Sound')}>
					<Popup
						label={t(locale, 'Sound')}
						options={soundOptions}
						groups={{ own: { label: '' }, sounds: { label: '' } }}
						value={draft.sound}
						onChange={chooseSound}
					/>
				</FormRow>
			</div>
			<div className={s.footer} data-size="m">
				{item.remind && <Button onClick={onRemove}>{t(locale, 'Remove (reminder)')}</Button>}
				<span className={s.gap} />
				<Button appearance="primary" disabled={at === null || past} onClick={save}>
					{t(locale, 'Save')}
				</Button>
			</div>
		</Popover>
	);
}

/** `9:00` of an instant, the hour without its leading zero — the menu's tails and the toasts. */
export function reminderClock(ms: number) {
	const date = new Date(ms);
	return todoClock(date.getHours() * 60 + date.getMinutes());
}
