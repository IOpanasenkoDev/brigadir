import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { todoReminderReady, type TodoItem, type TodoList, type TodoRemind } from '@brigadir/core';
import { TodoReminders, type ReminderDelivery } from './todo-reminders';

const start = Date.parse('2026-12-08T10:00:00.000Z');

beforeEach(() => {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
	vi.setSystemTime(start);
});
afterEach(() => {
	vi.useRealTimers();
});

const item = (id: string, at: number, extra: Partial<TodoItem> = {}): TodoItem => ({
	id,
	title: id,
	description: '',
	done: false,
	doneAt: null,
	open: false,
	createdAt: new Date(start - 86_400_000).toISOString(),
	source: null,
	remind: {
		at: new Date(at).toISOString(),
		timeZone: 'Europe/Kyiv',
		repeat: null,
		firedAt: null,
	} satisfies TodoRemind,
	...extra,
});

/** An in-memory store with the real store's firing rule. */
function setup(items: TodoItem[], enabled = true) {
	const list: TodoList = {
		id: 'todo-l1',
		name: 'Release',
		project: null,
		createdAt: new Date(start).toISOString(),
		updatedAt: new Date(start).toISOString(),
		items,
	};
	const store = {
		lists: vi.fn(async () => [list]),
		fireReminders: vi.fn(async (now: Date) => {
			const fired: { list: TodoList; item: TodoItem }[] = [];
			list.items = list.items.map((one) => {
				if (!todoReminderReady(one, now.getTime())) return one;
				const next = { ...one, remind: { ...one.remind!, firedAt: now.toISOString() } };
				fired.push({ list, item: next });
				return next;
			});
			return fired;
		}),
	};
	const delivered: ReminderDelivery[] = [];
	const stillDue: string[][] = [];
	const state = { enabled };
	const timer = new TodoReminders({
		store,
		enabled: () => state.enabled,
		deliver: (delivery) => delivered.push(delivery),
		stillDue: (ids) => stillDue.push([...ids].sort()),
	});
	return { list, store, timer, delivered, stillDue, state };
}
const ids = (delivery: ReminderDelivery) =>
	delivery.kind === 'one'
		? ['one', delivery.reminder.item.id]
		: ['missed', ...delivery.reminders.map((one) => one.item.id)];

it('fires a reminder at its time, as its own banner', async () => {
	const { timer, delivered, stillDue } = setup([item('soon', start + 10 * 60_000)]);
	await timer.start();
	expect(delivered).toEqual([]);
	expect(vi.getTimerCount()).toBe(1);
	await vi.advanceTimersByTimeAsync(10 * 60_000 - 1_000);
	expect(delivered).toEqual([]);
	await vi.advanceTimersByTimeAsync(2_000);
	expect(delivered.map(ids)).toEqual([['one', 'soon']]);
	expect(stillDue.at(-1)).toEqual(['reminder/soon']);
	// Gone off: nothing left to wait for.
	expect(vi.getTimerCount()).toBe(0);
	timer.stop();
});

it('sends several reminders missed by more than 2 min as one, and an on-time one by itself', async () => {
	const { timer, delivered } = setup([
		item('missed-a', start - 60 * 60_000),
		item('missed-b', start - 5 * 60_000),
		item('on-time', start - 60_000),
		item('later', start + 60 * 60_000),
		item('done', start - 60_000, { done: true }),
	]);
	await timer.start();
	expect(delivered.map(ids)).toEqual([
		['one', 'on-time'],
		['missed', 'missed-a', 'missed-b'],
	]);
	timer.stop();
});

it('sends a single missed reminder as itself', async () => {
	const { timer, delivered } = setup([item('missed', start - 60 * 60_000)]);
	await timer.start();
	expect(delivered.map(ids)).toEqual([['one', 'missed']]);
	timer.stop();
});

it('kick() re-arms after a change', async () => {
	const { list, timer, delivered } = setup([]);
	await timer.start();
	expect(vi.getTimerCount()).toBe(0);
	list.items = [item('new', start + 5 * 60_000)];
	await timer.kick();
	expect(vi.getTimerCount()).toBe(1);
	await vi.advanceTimersByTimeAsync(5 * 60_000 + 1_000);
	expect(delivered.map(ids)).toEqual([['one', 'new']]);
	// A changed time re-arms to the new one.
	list.items = [...list.items, item('moved', Date.now() + 60 * 60_000)];
	await timer.kick();
	list.items[1] = item('moved', Date.now() + 2 * 60_000);
	await timer.kick();
	await vi.advanceTimersByTimeAsync(2 * 60_000 + 1_000);
	expect(delivered.map(ids)).toEqual([
		['one', 'new'],
		['one', 'moved'],
	]);
	timer.stop();
});

it('never sleeps longer than an hour, and still fires a far reminder on time', async () => {
	const { timer, store, delivered } = setup([item('far', start + 3 * 3_600_000)]);
	await timer.start();
	expect(store.fireReminders).toHaveBeenCalledTimes(1);
	await vi.advanceTimersByTimeAsync(3_600_000);
	expect(store.fireReminders).toHaveBeenCalledTimes(2);
	expect(delivered).toEqual([]);
	await vi.advanceTimersByTimeAsync(2 * 3_600_000 + 1_000);
	expect(delivered.map(ids)).toEqual([['one', 'far']]);
	timer.stop();
});

it('stop() cancels the timer and kick() then does nothing', async () => {
	const { timer, store, delivered } = setup([item('soon', start + 60_000)]);
	await timer.start();
	timer.stop();
	expect(vi.getTimerCount()).toBe(0);
	await vi.advanceTimersByTimeAsync(10 * 60_000);
	await timer.kick();
	expect(delivered).toEqual([]);
	expect(store.fireReminders).toHaveBeenCalledTimes(1);
});

it('with the module off: no pass, no timer; switched on, a missed one goes out', async () => {
	const { timer, store, delivered, state } = setup([item('soon', start + 60_000)], false);
	await timer.start();
	await vi.advanceTimersByTimeAsync(10 * 60_000);
	expect(store.fireReminders).not.toHaveBeenCalled();
	expect(vi.getTimerCount()).toBe(0);
	state.enabled = true;
	await timer.kick();
	expect(delivered.map(ids)).toEqual([['one', 'soon']]);
	timer.stop();
});
