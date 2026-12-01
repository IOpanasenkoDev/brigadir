import { t, type Locale } from './messages';
import { slackRowMenuIcons } from './menu-icons';
import type { NativeMenuItem } from './remote-ui';
import { isRecord } from './workspace';

/**
 * spec/todo-and-slack-inbox#slack-inbox-entry: what a row's native menu needs to know — one row, or a selection of `count` rows that
 * the menu acts on together. The renderer says it; main builds the menu (`slack-inbox:row-menu`).
 */
export type SlackRowMenu = {
	/** The rows it acts on: 1, or a selection of 2 and more. */
	count: number;
	/** A row of an archive month: only `Add to Todo` and `Open in Slack`. */
	archived: boolean;
	/** Every row is in `Done`: `Undo Done`. */
	done: boolean;
	/** One row, snoozed: `Wake up` in place of `Snooze`. */
	snoozed: boolean;
	/** Some row has messages from others not read: `Mark as read`, else `Mark as unread`. */
	unread: boolean;
	/** `add` — some row can go to Todo; `open` — one row already in Todo; `off` — the Todo module is off, or nothing to add. */
	todo: 'add' | 'open' | 'off';
	/** One row with a permalink: `Open in Slack`. */
	slack: boolean;
	/** One row's newest author: the first name and whether they are a VIP; null for a selection. */
	person: { name: string; vip: boolean } | null;
	/** `Later today · 17:00` is offered (before 16:00). */
	later: boolean;
};
export const slackRowMenuChoices = [
	'done',
	'undone',
	'snooze-later',
	'snooze-tomorrow',
	'snooze-monday',
	'snooze-pick',
	'wake',
	'read',
	'unread',
	'todo',
	'open-todo',
	'open-slack',
	'vip',
	'unvip',
] as const;
export type SlackRowMenuChoice = (typeof slackRowMenuChoices)[number];
export function isSlackRowMenuChoice(value: unknown): value is SlackRowMenuChoice {
	return slackRowMenuChoices.includes(value as SlackRowMenuChoice);
}
export function isSlackRowMenu(value: unknown): value is SlackRowMenu {
	return (
		isRecord(value) &&
		Object.keys(value).length === 9 &&
		Number.isSafeInteger(value.count) &&
		(value.count as number) >= 1 &&
		(value.count as number) <= 10_000 &&
		typeof value.archived === 'boolean' &&
		typeof value.done === 'boolean' &&
		typeof value.snoozed === 'boolean' &&
		typeof value.unread === 'boolean' &&
		(value.todo === 'add' || value.todo === 'open' || value.todo === 'off') &&
		typeof value.slack === 'boolean' &&
		(value.person === null ||
			(isRecord(value.person) &&
				Object.keys(value.person).length === 2 &&
				typeof value.person.name === 'string' &&
				value.person.name.length > 0 &&
				value.person.name.length <= 200 &&
				typeof value.person.vip === 'boolean')) &&
		typeof value.later === 'boolean'
	);
}

/**
 * spec/todo-and-slack-inbox#slack-inbox-entry: a row's menu — `Done` / `Undo Done`; `Snooze` ▸ the times and `Pick a date…`, or `Wake up`;
 * `Mark as read` / `Mark as unread`; `Add to Todo` / `Open in Todo`; `Open in Slack`; the author's VIP item. A selection keeps the items
 * that make sense for many, its count in each label (`Done · 3`). An archive month's row: `Add to Todo` and `Open in Slack`. `keys` — the
 * accelerators shown beside `Done`, `Add to Todo` and `Mark as read` (the menu bar owns them).
 */
export function slackRowMenuItems(
	locale: Locale,
	menu: SlackRowMenu,
	keys: { done?: string | undefined; todo?: string | undefined; read?: string | undefined } = {}
): NativeMenuItem[] {
	const many = menu.count > 1,
		count = many ? ` · ${new Intl.NumberFormat(locale).format(menu.count)}` : '';
	const item = (
		id: SlackRowMenuChoice,
		label: string,
		accelerator?: string
	): Exclude<NativeMenuItem, null> => ({
		id,
		label,
		icon: slackRowMenuIcons[id],
		...(accelerator ? { accelerator } : {}),
	});
	const todo =
		menu.todo === 'add'
			? [item('todo', t(locale, 'Add to Todo') + count, keys.todo)]
			: menu.todo === 'open' && !many
				? [item('open-todo', t(locale, 'Open in Todo'))]
				: [];
	const slack = menu.slack && !many ? [item('open-slack', t(locale, 'Open in Slack'))] : [];
	if (menu.archived) return [...todo, ...slack];
	const snooze: NativeMenuItem =
		menu.snoozed && !many
			? item('wake', t(locale, 'Wake up'))
			: {
					// A submenu's title chooses nothing (spec/appearance#evolution-redesign).
					id: 'snooze',
					label: t(locale, 'Snooze') + count,
					icon: slackRowMenuIcons.snooze,
					submenu: [
						...(menu.later ? [item('snooze-later', `${t(locale, 'Later today')} · 17:00`)] : []),
						item('snooze-tomorrow', `${t(locale, 'Tomorrow')} · 9:00`),
						item('snooze-monday', `${t(locale, 'Monday (snooze)')} · 9:00`),
						null,
						item('snooze-pick', t(locale, 'Pick a date…')),
					],
				};
	const person = !many && menu.person;
	return [
		menu.done
			? item('undone', t(locale, 'Undo Done') + count)
			: item('done', t(locale, 'Done') + count, keys.done),
		snooze,
		null,
		menu.unread
			? item('read', t(locale, 'Mark as read') + count, keys.read)
			: item('unread', t(locale, 'Mark as unread') + count, keys.read),
		...todo,
		...slack,
		...(person
			? [
					null,
					person.vip
						? item('unvip', t(locale, 'Remove {name} from VIP').replace('{name}', person.name))
						: item('vip', t(locale, 'Mark {name} as VIP').replace('{name}', person.name)),
				]
			: []),
	];
}
