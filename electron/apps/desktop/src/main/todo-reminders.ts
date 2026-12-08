import { todoReminderMissed, type TodoItem, type TodoList } from '@brigadir/core';
import type { TodoStore } from './todo-store';

/** A timer never sleeps longer than this: the clock may jump, and a long `setTimeout` overflows. */
const maxSleepMs = 3_600_000;

export type FiredReminder = { list: TodoList; item: TodoItem };
/** What one pass tells the person: a reminder on time (or the only missed one), or several missed ones at once. */
export type ReminderDelivery =
	{ kind: 'one'; reminder: FiredReminder } | { kind: 'missed'; reminders: FiredReminder[] };

export type TodoRemindersDeps = {
	store: Pick<TodoStore, 'lists' | 'fireReminders'>;
	/** The Todo module is on. */
	enabled(): boolean;
	deliver(delivery: ReminderDelivery): void;
	/** After a pass: the banner ids (`reminder/<item>`) of the reminders still due; the others' banners go. */
	stillDue?(ids: ReadonlySet<string>): void;
	now?(): number;
};

/**
 * spec/todo-and-slack-inbox#todo-reminder: the reminders' timer in main. One `setTimeout` to the nearest reminder of all lists (≤ 1 h,
 * ≥ 1 s); on it, on start, on wake, on any list change and when the module is switched on — one pass. A pass never overlaps another.
 * Reminders on time each get their own banner; several missed ones (later than 2 min) become one.
 */
export class TodoReminders {
	private timer: ReturnType<typeof setTimeout> | undefined;
	private pass: Promise<void> | null = null;
	private again = false;
	private running = false;
	constructor(private deps: TodoRemindersDeps) {}
	private now() {
		return this.deps.now?.() ?? Date.now();
	}
	start() {
		this.running = true;
		return this.kick();
	}
	stop() {
		this.running = false;
		clearTimeout(this.timer);
		this.timer = undefined;
	}
	/** Run a pass now. */
	kick(): Promise<void> {
		if (!this.running) return Promise.resolve();
		if (this.pass) {
			this.again = true;
			return this.pass;
		}
		const run = (async () => {
			do {
				this.again = false;
				await this.check().catch(() => {});
			} while (this.again);
		})();
		this.pass = run.finally(() => {
			this.pass = null;
			return this.arm().catch(() => {});
		});
		return this.pass;
	}
	private async arm() {
		clearTimeout(this.timer);
		this.timer = undefined;
		if (!this.running || !this.deps.enabled()) return;
		let next = Infinity;
		for (const list of await this.deps.store.lists().catch(() => []))
			for (const item of list.items)
				if (!item.done && item.remind && !item.remind.firedAt)
					next = Math.min(next, Date.parse(item.remind.at));
		if (next === Infinity) return;
		const wait = Math.max(1_000, Math.min(next - this.now() + 250, maxSleepMs));
		this.timer = setTimeout(() => void this.kick(), wait);
		this.timer.unref?.();
	}
	private async check() {
		if (!this.deps.enabled()) return;
		const now = this.now();
		const fired = await this.deps.store.fireReminders(new Date(now));
		if (this.deps.stillDue) {
			const due = new Set<string>();
			for (const list of await this.deps.store.lists().catch(() => []))
				for (const item of list.items)
					if (!item.done && item.remind?.firedAt) due.add(`reminder/${item.id}`);
			this.deps.stillDue(due);
		}
		if (!fired.length) return;
		const missed = fired.filter(({ item }) => todoReminderMissed(item.remind!, now));
		for (const reminder of fired)
			if (!missed.includes(reminder) || missed.length === 1)
				this.deps.deliver({ kind: 'one', reminder });
		if (missed.length > 1) this.deps.deliver({ kind: 'missed', reminders: missed });
	}
}
