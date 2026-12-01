import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { addDays, dayKey, dayStart, t, type Locale } from '@brigadir/core';
import { Button, IconButton } from './Controls';
import { Glyph } from './Glyph';
import { Popover, type DismissReason } from './Popover';
import s from './DayPicker.module.css';

/** What a day of the grid carries under its number: a dot (something happened), the archive mark, nothing. */
export type DayMark = 'dot' | 'archive' | null;
const monthOf = (day: string) => day.slice(0, 7);
const shiftMonth = (month: string, by: number) => {
	const [year, number] = month.split('-').map(Number) as [number, number];
	return dayKey(new Date(year, number - 1 + by, 1, 12).getTime()).slice(0, 7);
};
/** The six weeks the grid shows for a month, Monday first. */
function gridDays(month: string): string[] {
	const first = `${month}-01`,
		weekday = new Date(dayStart(first) + 12 * 3_600_000).getDay() || 7,
		start = addDays(first, 1 - weekday);
	return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

/**
 * spec/todo-and-slack-inbox#slack-inbox-entry: the day picker — a month grid in the popover shell (rule 17), the month's name with ‹ › and `Esc`
 * in the header, a mark under a day (`marks`), days that cannot be picked dimmed, quick picks under the grid. ←→↑↓ move by a day and a week.
 * The Slack list's calendar button and `Snooze` ▸ `Pick a date…` open it.
 */
export function DayPicker({
	open,
	onClose,
	anchor,
	locale,
	label,
	value,
	today,
	marks,
	disabled,
	quick = [],
	onPick,
	align = 'start',
}: {
	open: boolean;
	onClose(reason: DismissReason): void;
	anchor: RefObject<HTMLElement | null>;
	locale: Locale;
	label: string;
	/** The picked day, lit in the accent. */ value: string | null;
	today: string;
	marks?: ((day: string) => DayMark) | undefined;
	disabled?: ((day: string) => boolean) | undefined;
	/** Buttons under the grid: `Today`, `Yesterday`. */ quick?: { label: string; day: string }[];
	onPick(day: string): void;
	align?: 'start' | 'end';
}) {
	const [month, setMonth] = useState(monthOf(value ?? today)),
		[focus, setFocus] = useState(value ?? today),
		grid = useRef<HTMLDivElement>(null),
		keyed = useRef(false);
	useEffect(() => {
		if (!open) return;
		setMonth(monthOf(value ?? today));
		setFocus(value ?? today);
	}, [open]);
	useEffect(() => {
		if (!keyed.current) return;
		keyed.current = false;
		grid.current?.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus();
	}, [focus, month]);
	const [year, number] = month.split('-').map(Number) as [number, number];
	const title = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
		new Date(year, number - 1, 15)
	);
	const days = gridDays(month),
		weekdays = days
			.slice(0, 7)
			.map((day) =>
				new Intl.DateTimeFormat(locale, { weekday: 'short' })
					.format(new Date(dayStart(day) + 12 * 3_600_000))
					.slice(0, 2)
			);
	const pick = (day: string) => {
		if (disabled?.(day)) return;
		onPick(day);
	};
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const step =
			event.key === 'ArrowLeft'
				? -1
				: event.key === 'ArrowRight'
					? 1
					: event.key === 'ArrowUp'
						? -7
						: event.key === 'ArrowDown'
							? 7
							: 0;
		if (!step) return;
		event.preventDefault();
		const next = addDays(focus, step);
		keyed.current = true;
		setFocus(next);
		if (monthOf(next) !== month) setMonth(monthOf(next));
	};
	return (
		<Popover
			open={open}
			onClose={onClose}
			anchor={anchor}
			locale={locale}
			label={label}
			title={title}
			align={align}
			width={264}
			initialFocus={(popover) => popover.querySelector<HTMLElement>('[data-day][tabindex="0"]')}
			headerExtra={
				<span className={s.nav}>
					<IconButton
						label={t(locale, 'Previous month')}
						onClick={() => setMonth((value) => shiftMonth(value, -1))}>
						<Glyph name="chevron-left" size={12} />
					</IconButton>
					<IconButton
						label={t(locale, 'Next month')}
						onClick={() => setMonth((value) => shiftMonth(value, 1))}>
						<Glyph name="tree-right" size={12} />
					</IconButton>
				</span>
			}
			data-day-picker>
			<div className={s.grid} role="grid" aria-label={title} ref={grid} onKeyDown={onKeyDown}>
				{weekdays.map((name, index) => (
					<span key={index} className={s.weekday} aria-hidden="true">
						{name}
					</span>
				))}
				{days.map((day) => {
					const mark = marks?.(day) ?? null,
						off = disabled?.(day) ?? false;
					return (
						<button
							key={day}
							type="button"
							role="gridcell"
							className={s.day}
							data-day={day}
							data-out={monthOf(day) !== month || undefined}
							data-off={off || undefined}
							data-today={day === today || undefined}
							aria-selected={day === value}
							aria-disabled={off || undefined}
							aria-label={new Intl.DateTimeFormat(locale, {
								weekday: 'long',
								month: 'long',
								day: 'numeric',
							}).format(new Date(dayStart(day) + 12 * 3_600_000))}
							tabIndex={day === focus ? 0 : -1}
							onFocus={() => setFocus(day)}
							onClick={() => pick(day)}>
							{Number(day.slice(8))}
							<span className={s.mark} aria-hidden="true">
								{mark === 'dot' && <i className={s.dot} />}
								{mark === 'archive' && <Glyph name="archive-box" size={8} />}
							</span>
						</button>
					);
				})}
			</div>
			{quick.length > 0 && (
				<div className={s.quick} data-size="s">
					{quick.map((item) => (
						<Button key={item.day} onClick={() => pick(item.day)}>
							{item.label}
						</Button>
					))}
				</div>
			)}
		</Popover>
	);
}
