import { describe, expect, it } from 'vitest';
import { isSlackRowMenu, slackRowMenuItems, type SlackRowMenu } from './slack-menu';
import type { NativeMenuItem } from './remote-ui';

const one: SlackRowMenu = {
	count: 1,
	archived: false,
	done: false,
	snoozed: false,
	unread: true,
	todo: 'add',
	slack: true,
	person: { name: 'Olena', vip: false },
	later: true,
};
/** `label [key] {id}`, `—` for a separator, a submenu's items indented. */
const shape = (items: readonly NativeMenuItem[], indent = ''): string[] =>
	items.flatMap((item) =>
		item
			? [
					`${indent}${item.label}${item.accelerator ? ` [${item.accelerator}]` : ''} {${item.id}}`,
					...(item.submenu ? shape(item.submenu, `${indent}  `) : []),
				]
			: [`${indent}—`]
	);

describe('a Slack row’s menu (spec/todo-and-slack-inbox#slack-inbox-entry)', () => {
	it('offers Done, Snooze, read, Todo, Slack and the author’s VIP for one row', () => {
		expect(
			shape(slackRowMenuItems('en', one, { done: 'E', todo: 'T', read: 'CmdOrCtrl+Shift+U' }))
		).toEqual([
			'Done [E] {done}',
			'Snooze {snooze}',
			'  Later today · 17:00 {snooze-later}',
			'  Tomorrow · 9:00 {snooze-tomorrow}',
			'  Monday · 9:00 {snooze-monday}',
			'  —',
			'  Pick a date… {snooze-pick}',
			'—',
			'Mark as read [CmdOrCtrl+Shift+U] {read}',
			'Add to Todo [T] {todo}',
			'Open in Slack {open-slack}',
			'—',
			'Mark Olena as VIP {vip}',
		]);
	});
	it('follows the row: done, snoozed, read, in Todo, a VIP, after 16:00', () => {
		const items = slackRowMenuItems('en', {
			...one,
			done: true,
			snoozed: true,
			unread: false,
			todo: 'open',
			person: { name: 'Olena', vip: true },
			later: false,
		});
		expect(shape(items)).toEqual([
			'Undo Done {undone}',
			'Wake up {wake}',
			'—',
			'Mark as unread {unread}',
			'Open in Todo {open-todo}',
			'Open in Slack {open-slack}',
			'—',
			'Remove Olena from VIP {unvip}',
		]);
		expect(shape(slackRowMenuItems('en', { ...one, later: false }))).not.toContain(
			'  Later today · 17:00 {snooze-later}'
		);
	});
	it('acts on a selection with its count, and drops what is for one row', () => {
		expect(
			shape(
				slackRowMenuItems('en', { ...one, count: 3, snoozed: true, person: null }, { done: 'E' })
			)
		).toEqual([
			'Done · 3 [E] {done}',
			'Snooze · 3 {snooze}',
			'  Later today · 17:00 {snooze-later}',
			'  Tomorrow · 9:00 {snooze-tomorrow}',
			'  Monday · 9:00 {snooze-monday}',
			'  —',
			'  Pick a date… {snooze-pick}',
			'—',
			'Mark as read · 3 {read}',
			'Add to Todo · 3 {todo}',
		]);
	});
	it('keeps Add to Todo and Open in Slack for an archive month, nothing Todo without the module', () => {
		expect(shape(slackRowMenuItems('en', { ...one, archived: true }))).toEqual([
			'Add to Todo {todo}',
			'Open in Slack {open-slack}',
		]);
		expect(
			shape(slackRowMenuItems('en', { ...one, todo: 'off' })).some((line) => line.includes('Todo'))
		).toBe(false);
	});
	it('speaks Ukrainian', () => {
		const labels = shape(
			slackRowMenuItems('uk', { ...one, count: 2, done: true, unread: false, person: null })
		);
		expect(labels[0]).toBe('Повернути з готових · 2 {undone}');
		expect(labels).toContain('Позначити непрочитаним · 2 {unread}');
		expect(shape(slackRowMenuItems('uk', one))).toContain('Позначити Olena як VIP {vip}');
	});
	it('validates what the renderer sends', () => {
		expect(isSlackRowMenu(one)).toBe(true);
		expect(isSlackRowMenu({ ...one, count: 0 })).toBe(false);
		expect(isSlackRowMenu({ ...one, todo: 'maybe' })).toBe(false);
		expect(isSlackRowMenu({ ...one, person: { name: '', vip: false } })).toBe(false);
		expect(isSlackRowMenu({ ...one, extra: true })).toBe(false);
		expect(isSlackRowMenu({ ...one, person: null })).toBe(true);
	});
});
