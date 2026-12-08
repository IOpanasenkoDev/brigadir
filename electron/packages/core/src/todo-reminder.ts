import { t, type Locale } from './messages';
import { isSoundName } from './notifications';
import { isTimeZone, weekdayOf, zonedDay, zonedInstant } from './schedules';
import { isRecord } from './workspace';

/**
 * spec/todo-and-slack-inbox#todo-reminder: a reminder is part of a to-do — its next time, the zone it was set in, a repeat rule and a
 * sound. `firedAt` is set while it is due (went off, not done); `repeatFrom` keeps the rule while `at` is off it.
 */
export type TodoRepeat = 'daily' | 'weekdays' | 'weekly' | 'monthly';
export const todoRepeats: readonly TodoRepeat[] = ['daily', 'weekdays', 'weekly', 'monthly'];
export type TodoRemind = {
	/** The next time (ISO). */
	at: string;
	/** IANA zone the reminder was set in; the rule follows its wall clock. */
	timeZone: string;
	repeat: TodoRepeat | null;
	/** A sound name, `null` — `None`; missing — the `Reminder` slot of Settings ▸ Notifications. */
	sound?: string | null;
	firedAt: string | null;
	/**
	 * The rule counts from this time (its weekday, day of month and clock time) while `at` is off the rule — a snoozed repeating reminder,
	 * or a monthly one on the 31st that fell on a shorter month's last day; missing — `at`.
	 */
	repeatFrom?: string;
};
/** spec/todo-and-slack-inbox#todo-chat-tools: what the chat and the popover hand to main; the zone is the computer's when missing. */
export type TodoRemindInput = { at: string; repeat?: TodoRepeat | null; sound?: string | null };

const isIso = (value: unknown): value is string =>
	typeof value === 'string' && value.length <= 40 && Number.isFinite(Date.parse(value));
const remindKeys = new Set(['at', 'timeZone', 'repeat', 'sound', 'firedAt', 'repeatFrom']);
export function isTodoRepeat(value: unknown): value is TodoRepeat {
	return todoRepeats.includes(value as TodoRepeat);
}
export function isTodoRemind(value: unknown): value is TodoRemind {
	return (
		isRecord(value) &&
		Object.keys(value).every((key) => remindKeys.has(key)) &&
		isIso(value.at) &&
		isTimeZone(value.timeZone) &&
		(value.repeat === null || isTodoRepeat(value.repeat)) &&
		(value.sound === undefined || value.sound === null || isSoundName(value.sound)) &&
		(value.firedAt === null || isIso(value.firedAt)) &&
		(value.repeatFrom === undefined || isIso(value.repeatFrom))
	);
}
export function isTodoRemindInput(value: unknown): value is TodoRemindInput {
	return (
		isRecord(value) &&
		Object.keys(value).every((key) => key === 'at' || key === 'repeat' || key === 'sound') &&
		isIso(value.at) &&
		(value.repeat === undefined || value.repeat === null || isTodoRepeat(value.repeat)) &&
		(value.sound === undefined || value.sound === null || isSoundName(value.sound))
	);
}
/** A new reminder from the popover, a preset or the chat; `sound` left out keeps the `Reminder` slot. */
export function newTodoRemind(input: TodoRemindInput, timeZone: string): TodoRemind {
	return {
		at: new Date(Date.parse(input.at)).toISOString(),
		timeZone,
		repeat: input.repeat ?? null,
		...(input.sound !== undefined ? { sound: input.sound } : {}),
		firedAt: null,
	};
}

type Due = { done: boolean; remind?: TodoRemind | undefined };
/** Went off and not done: the amber `Due · 17:00`. */
export function todoReminderDue(item: Due): boolean {
	return !item.done && !!item.remind?.firedAt;
}
/** Its time has come and it has not gone off yet. */
export function todoReminderReady(item: Due, now: number): boolean {
	return !item.done && !!item.remind && !item.remind.firedAt && Date.parse(item.remind.at) <= now;
}
/** spec/todo-and-slack-inbox#todo-reminder: on time within 2 min; later than that it was missed (the app was quit or the Mac slept). */
export const todoReminderGraceMs = 120_000;
export function todoReminderMissed(remind: Pick<TodoRemind, 'at'>, now: number): boolean {
	return now - Date.parse(remind.at) > todoReminderGraceMs;
}

const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const addDay = (y: number, m: number, d: number, n = 1) => {
	const date = new Date(Date.UTC(y, m - 1, d + n));
	return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
};
/**
 * The first time of a repeating reminder strictly after `after`, by its rule in its zone: the clock time of `repeatFrom` (else `at`),
 * every day, Monday to Friday, its weekday, or its day of month (a day the month lacks falls on the month's last day). Null for a
 * reminder that does not repeat.
 */
export function nextTodoReminder(remind: TodoRemind, after: number): number | null {
	if (!remind.repeat) return null;
	const zone = remind.timeZone,
		base = zonedDay(Date.parse(remind.repeatFrom ?? remind.at), zone),
		baseWeekday = weekdayOf(base.y, base.m, base.d);
	const from = zonedDay(after, zone);
	let day = addDay(from.y, from.m, from.d, -1);
	for (let i = 0; i < 400; i++, day = addDay(day.y, day.m, day.d)) {
		const weekday = weekdayOf(day.y, day.m, day.d);
		const fits =
			remind.repeat === 'daily' ||
			(remind.repeat === 'weekdays' && weekday <= 5) ||
			(remind.repeat === 'weekly' && weekday === baseWeekday) ||
			(remind.repeat === 'monthly' && day.d === Math.min(base.d, daysIn(day.y, day.m)));
		if (!fits) continue;
		const at = zonedInstant(day.y, day.m, day.d, base.minute, zone);
		if (at > after) return at;
	}
	return null;
}
/**
 * spec/todo-and-slack-inbox#todo-reminder: checking an item. A repeating reminder moves to its next time from now and the item stays
 * open; any other reminder is cleared (null).
 */
export function todoRemindAfterDone(remind: TodoRemind, now: number): TodoRemind | null {
	const next = nextTodoReminder(remind, now);
	if (next === null) return null;
	const { repeatFrom: _from, ...rest } = remind;
	// A monthly rule on a day the next month lacks keeps its day: the 31st after a 28 February is the 31st of March again.
	const anchor = remind.repeatFrom ?? remind.at,
		keep =
			remind.repeat === 'monthly' &&
			zonedDay(Date.parse(anchor), remind.timeZone).d !== zonedDay(next, remind.timeZone).d;
	return {
		...rest,
		at: new Date(next).toISOString(),
		firedAt: null,
		...(keep ? { repeatFrom: anchor } : {}),
	};
}
/** A repeating reminder moved off its rule for one time (`Snooze`): the chip shows that time, not the rule. */
export function todoReminderSnoozed(remind: TodoRemind): boolean {
	if (!remind.repeat || !remind.repeatFrom) return false;
	const at = Date.parse(remind.at);
	return nextTodoReminder(remind, at - 1) !== at;
}
/** `Snooze`: this one time moves; a repeating reminder keeps its rule in `repeatFrom`. */
export function snoozeTodoRemind(remind: TodoRemind, until: number): TodoRemind {
	const { repeatFrom, ...rest } = remind;
	return {
		...rest,
		at: new Date(until).toISOString(),
		firedAt: null,
		...(remind.repeat ? { repeatFrom: repeatFrom ?? remind.at } : {}),
	};
}

/* ——— What the person reads ——— */
const localDay = (ms: number, zone: string | undefined) => {
	if (!zone) {
		const date = new Date(ms);
		return {
			y: date.getFullYear(),
			m: date.getMonth() + 1,
			d: date.getDate(),
			minute: date.getHours() * 60 + date.getMinutes(),
		};
	}
	return zonedDay(ms, zone);
};
const dayNumber = (p: { y: number; m: number; d: number }) =>
	Date.UTC(p.y, p.m - 1, p.d) / 86_400_000;
/** `9:00`, `17:05` — the hour without its leading zero. */
export function todoClock(minute: number): string {
	return `${Math.floor(minute / 60)}:${String(minute % 60).padStart(2, '0')}`;
}
const intlLocale = (locale: Locale) => (locale === 'uk' ? 'uk' : 'en-US');
const weekdayName = (locale: Locale, p: { y: number; m: number; d: number }) =>
	new Intl.DateTimeFormat(intlLocale(locale), { weekday: 'short', timeZone: 'UTC' }).format(
		Date.UTC(p.y, p.m - 1, p.d)
	);
const monthDay = (locale: Locale, p: { y: number; m: number; d: number }) =>
	new Intl.DateTimeFormat(intlLocale(locale), {
		month: 'short',
		day: 'numeric',
		timeZone: 'UTC',
	}).format(Date.UTC(p.y, p.m - 1, p.d));
function ordinal(locale: Locale, day: number) {
	if (locale === 'uk') return `${day}-го`;
	const tens = day % 100;
	const suffix =
		tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] ?? 'th');
	return `${day}${suffix}`;
}
/**
 * spec/todo-and-slack-inbox#todo-reminder: a time as the chip says it — `17:00` today, `Tomorrow 9:00`, `Mon 9:00` within the week,
 * `Yesterday 9:00`, `Dec 12, 9:00` otherwise. `zone` is for tests; the window shows the computer's own.
 */
export function todoWhenLabel(locale: Locale, at: number, now: number, zone?: string): string {
	const when = localDay(at, zone),
		today = localDay(now, zone),
		time = todoClock(when.minute),
		days = dayNumber(when) - dayNumber(today);
	if (days === 0) return time;
	if (days === 1) return t(locale, 'Tomorrow {time}').replace('{time}', time);
	if (days === -1) return t(locale, 'Yesterday {time}').replace('{time}', time);
	if (days > 1 && days < 7) return `${weekdayName(locale, when)} ${time}`;
	return t(locale, '{date}, {time}')
		.replace('{date}', monthDay(locale, when))
		.replace('{time}', time);
}
/** A repeating reminder's rule: `Every day 9:00`, `Weekdays 9:00`, `Every Mon 9:00`, `Every month, 12th 9:00` — in its own zone. */
export function todoRepeatLabel(locale: Locale, remind: TodoRemind): string {
	const base = zonedDay(Date.parse(remind.repeatFrom ?? remind.at), remind.timeZone),
		time = todoClock(base.minute);
	switch (remind.repeat) {
		case 'daily':
			return t(locale, 'Every day {time}').replace('{time}', time);
		case 'weekdays':
			return t(locale, 'Weekdays {time}').replace('{time}', time);
		case 'weekly':
			return t(locale, 'Every {weekday} {time}')
				.replace('{weekday}', weekdayName(locale, base))
				.replace('{time}', time);
		case 'monthly':
			return t(locale, 'Every month, {day} {time}')
				.replace('{day}', ordinal(locale, base.d))
				.replace('{time}', time);
		default:
			return time;
	}
}
/** The chip: `Due · 17:00` while due, the rule of a repeating one, else its time. */
export function todoReminderLabel(
	locale: Locale,
	item: Due & { remind: TodoRemind },
	now: number,
	zone?: string
): string {
	const remind = item.remind;
	if (todoReminderDue(item))
		return t(locale, 'Due · {time}').replace(
			'{time}',
			todoWhenLabel(locale, Date.parse(remind.at), now, zone)
		);
	if (remind.repeat && !todoReminderSnoozed(remind)) return todoRepeatLabel(locale, remind);
	return todoWhenLabel(locale, Date.parse(remind.at), now, zone);
}
/**
 * spec/todo-and-slack-inbox#todo-reminder: `Remind Me` ▸ `In 1 hour`, `Later today · 17:00` (before 16:00), `Tomorrow · 9:00`,
 * `Monday · 9:00` (the next Monday), in the computer's zone.
 */
export function todoReminderPresets(now = Date.now()) {
	const date = new Date(now),
		at = (days: number, hour: number) =>
			new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, hour, 0, 0, 0).getTime(),
		monday = (8 - date.getDay()) % 7 || 7;
	return {
		hour: Math.ceil((now + 3_600_000) / 60_000) * 60_000,
		later: date.getHours() < 16 ? at(0, 17) : null,
		tomorrow: at(1, 9),
		monday: at(monday, 9),
	};
}
/** spec/todo-and-slack-inbox#todo-chat-tools: a reminder for the agent (English, rule 12). */
export function todoRemindText(remind: TodoRemind, done: boolean): string {
	const parts = [`reminder ${remind.at} (${remind.timeZone})`];
	if (remind.repeat) parts.push(`repeats ${remind.repeat}`);
	if (remind.sound !== undefined) parts.push(`sound ${remind.sound ?? 'none'}`);
	if (!done && remind.firedAt) parts.push('due now');
	return parts.join(', ');
}
