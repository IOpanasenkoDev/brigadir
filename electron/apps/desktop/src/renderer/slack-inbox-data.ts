import { useEffect, useState } from 'react';
import { create } from 'zustand';
import {
	addDays,
	dayKey,
	dayStart,
	slackTsMs,
	t,
	weekKey,
	type Locale,
	type MessageKey,
	type SlackConversation,
	type SlackFolder,
	type SlackInboxView,
	type SlackPeriod,
	type SlackSort,
	type SlackTypeFilter,
	type SlackWeekRow,
} from '@brigadir/core';
import type { SlackPlace } from './store';

/** spec/todo-and-slack-inbox#slack-inbox: the Slack section's view, kept in step with main by `slack-inbox:changed`; `null` while it loads. */
export function useSlackInbox(on: boolean) {
	const [view, setView] = useState<SlackInboxView | null>(null),
		[error, setError] = useState(false);
	useEffect(() => {
		if (!on) {
			setView(null);
			return;
		}
		let active = true;
		const off = window.brigadir.onSlackInbox((value) => {
			setView(value);
			setError(false);
		});
		void window.brigadir.readSlackInbox().then(
			(value) => active && setView(value),
			() => active && setError(true)
		);
		return () => {
			active = false;
			off();
		};
	}, [on]);
	return { view, error };
}

const at = (day: string) => new Date(dayStart(day) + 12 * 3_600_000);
/** `Thursday, Nov 20` — a day in full. */
export function slackDayName(locale: Locale, day: string): string {
	return new Intl.DateTimeFormat(locale, {
		weekday: 'long',
		month: 'short',
		day: 'numeric',
	}).format(at(day));
}
/** spec/todo-and-slack-inbox#slack-inbox-entry: `Today`, `Yesterday`, then weekdays and dates. */
export function slackDayLabel(locale: Locale, day: string, now = Date.now()): string {
	const today = dayKey(now);
	if (day === today) return t(locale, 'Today');
	if (day === addDays(today, -1)) return t(locale, 'Yesterday');
	return slackDayName(locale, day);
}
/** `Nov 10–16`, `Oct 27 – Nov 2`. */
export function slackRange(locale: Locale, from: string, to: string): string {
	const format = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' });
	return format.formatRange(at(from), at(to)).replace(/\s*–\s*/, '–');
}
/** spec/todo-and-slack-inbox#slack-inbox-entry: `This week`, `Last week`, then `Nov 10–16`. */
export function slackWeekLabel(locale: Locale, week: SlackWeekRow, now = Date.now()): string {
	const current = weekKey(dayKey(now));
	if (week.week === current) return t(locale, 'This week (row)');
	if (week.week === weekKey(addDays(dayKey(now), -7))) return t(locale, 'Last week');
	return slackRange(locale, week.from, week.to);
}
export function slackMonthLabel(locale: Locale, month: string): string {
	const [year, number] = month.split('-').map(Number) as [number, number];
	return new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(
		new Date(year, number - 1, 15)
	);
}
/** `14:20`. */
export function slackClock(locale: Locale, ts: string): string {
	return new Intl.DateTimeFormat(locale, {
		hour: '2-digit',
		minute: '2-digit',
		hourCycle: 'h23',
	}).format(new Date(slackTsMs(ts)));
}
/** A row's time: today the clock, then `Yesterday`, then the date. */
export function slackRowTime(locale: Locale, ts: string, now = Date.now()): string {
	const day = dayKey(slackTsMs(ts)),
		today = dayKey(now);
	if (day === today) return slackClock(locale, ts);
	if (day === addDays(today, -1)) return t(locale, 'Yesterday');
	return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(at(day));
}
/** `By Friday, Dec 4` — the reader's `What they want`. */
export function slackDue(locale: Locale, due: string): string {
	return t(locale, 'By {date}').replace('{date}', slackDayName(locale, due));
}
/** `By Fri` — a row's chip. */
export function slackDueShort(locale: Locale, due: string): string {
	return t(locale, 'By {date}').replace(
		'{date}',
		new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(at(due))
	);
}
/** `Thu, Nov 26` — a picked day's segment, a day sub-header of the list. */
export function slackDayShort(locale: Locale, day: string): string {
	return new Intl.DateTimeFormat(locale, {
		weekday: 'short',
		month: 'short',
		day: 'numeric',
	}).format(at(day));
}
/** A list's day sub-header: `Today`, `Yesterday`, then `Sat, Nov 28`. */
export function slackDayHeader(locale: Locale, day: string, now = Date.now()): string {
	const today = dayKey(now);
	if (day === today) return t(locale, 'Today');
	if (day === addDays(today, -1)) return t(locale, 'Yesterday');
	return slackDayShort(locale, day);
}

/* ——— the section's list: its place, folders and options ——— */
/** spec/todo-and-slack-inbox#slack-inbox-folders: a folder's name and glyph. */
export const slackFolders: readonly {
	folder: SlackFolder;
	name: MessageKey;
	glyph: 'bubble' | 'agent-hourglass' | 'review-info' | 'clock' | 'tick';
}[] = [
	{ folder: 'reply', name: 'Needs reply', glyph: 'bubble' },
	{ folder: 'waiting', name: 'Waiting on them', glyph: 'agent-hourglass' },
	{ folder: 'fyi', name: 'FYI', glyph: 'review-info' },
	{ folder: 'snoozed', name: 'Snoozed', glyph: 'clock' },
	{ folder: 'done', name: 'Done (folder)', glyph: 'tick' },
];
export const slackFolderName = (locale: Locale, folder: SlackFolder) =>
	t(locale, slackFolders.find((item) => item.folder === folder)!.name);
/** A place's key in the window's options. */
export function slackPlaceKey(place: SlackPlace): string {
	switch (place.kind) {
		case 'all':
			return 'all';
		case 'folder':
			return `folder:${place.folder}`;
		case 'person':
			return `person:${place.user}`;
		case 'month':
			return `month:${place.month}`;
	}
}
export function samePlace(a: SlackPlace, b: SlackPlace) {
	return slackPlaceKey(a) === slackPlaceKey(b);
}
/** The rows of a place before its period and type: `All` is every folder but Snoozed; a person — their conversations. */
export function slackPlaceRows<T extends SlackConversation>(
	rows: readonly T[],
	place: SlackPlace
): T[] {
	switch (place.kind) {
		case 'all':
			return rows.filter((row) => row.folder !== 'snoozed');
		case 'folder':
			return rows.filter((row) => row.folder === place.folder);
		case 'person':
			return rows.filter((row) => row.authors.includes(place.user));
		case 'month':
			return [...rows];
	}
}
export type SlackListOptions = {
	period: SlackPeriod;
	type: SlackTypeFilter;
	sort: SlackSort;
	group: boolean;
};
/** spec/todo-and-slack-inbox#slack-inbox-entry: `Needs reply` sorts `Longest waiting`, the rest `Newest`; a person shows 7 days. */
export function slackDefaultOptions(place: SlackPlace): SlackListOptions {
	return {
		period: place.kind === 'person' ? { kind: 'week' } : { kind: 'today' },
		type: 'all',
		sort: place.kind === 'folder' && place.folder === 'reply' ? 'waiting' : 'newest',
		group: true,
	};
}
/**
 * The section's own state for the window, not the disk: the filter's text, the period, type, sort and grouping of each place, the reply
 * text typed into each conversation.
 */
export const useSlackUi = create<{
	query: string;
	options: Record<string, SlackListOptions>;
	replies: Record<string, string>;
}>(() => ({ query: '', options: {}, replies: {} }));
export function slackOptions(place: SlackPlace, all: Record<string, SlackListOptions>) {
	return all[slackPlaceKey(place)] ?? slackDefaultOptions(place);
}
export function setSlackOptions(place: SlackPlace, patch: Partial<SlackListOptions>) {
	useSlackUi.setState((state) => ({
		options: {
			...state.options,
			[slackPlaceKey(place)]: { ...slackOptions(place, state.options), ...patch },
		},
	}));
}
export function setSlackReply(key: string, text: string) {
	useSlackUi.setState((state) => ({ replies: { ...state.replies, [key]: text } }));
}

/* ——— Snooze ——— */
/** spec/todo-and-slack-inbox#slack-inbox-mention: `Later today · 17:00` (before 16:00), `Tomorrow · 9:00`, `Monday · 9:00`, a picked day at 9:00. */
export function slackSnoozeTimes(now = Date.now()) {
	const at = (day: string, hour: number) => new Date(dayStart(day) + hour * 3_600_000),
		today = dayKey(now),
		weekday = new Date(now).getDay(),
		monday = addDays(today, (8 - weekday) % 7 || 7);
	return {
		later: new Date(now).getHours() < 16 ? at(today, 17) : null,
		tomorrow: at(addDays(today, 1), 9),
		monday: at(monday, 9),
		day: (day: string) => at(day, 9),
	};
}
/** `Snoozed till 9:00` (today), `… tomorrow 9:00`, `… Monday 9:00`, `… Thu, Dec 3 9:00`. */
export function slackSnoozedText(locale: Locale, until: string, now = Date.now()): string {
	const date = new Date(until),
		day = dayKey(date.getTime()),
		today = dayKey(now),
		time = slackTime(locale, date);
	if (day === today) return t(locale, 'Snoozed till {time}').replace('{time}', time);
	if (day === addDays(today, 1))
		return t(locale, 'Snoozed till tomorrow {time}').replace('{time}', time);
	if (date.getDay() === 1 && day <= addDays(today, 7))
		return t(locale, 'Snoozed till Monday {time}').replace('{time}', time);
	return t(locale, 'Snoozed till {date} {time}')
		.replace('{date}', slackDayShort(locale, day))
		.replace('{time}', time);
}
/** `9:00`, `17:00` — a snooze's time, the hour without its leading zero. */
export function slackTime(_locale: Locale, date: Date): string {
	return `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
}
