import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	isTodoRemind,
	isTodoRemindInput,
	newTodoRemind,
	nextTodoReminder,
	snoozeTodoRemind,
	todoReminderDue,
	todoReminderGraceMs,
	todoReminderLabel,
	todoReminderMissed,
	todoReminderPresets,
	todoReminderReady,
	todoRemindAfterDone,
	todoRepeatLabel,
	todoWhenLabel,
	type TodoRemind,
	type TodoRepeat,
} from './todo-reminder';

const kyiv = 'Europe/Kyiv';
const at = (text: string) => Date.parse(text);
const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const remind = (when: string, repeat: TodoRepeat | null = null, extra: Partial<TodoRemind> = {}) =>
	({ at: when, timeZone: kyiv, repeat, firedAt: null, ...extra }) satisfies TodoRemind;

describe('validation (spec/todo-and-slack-inbox#todo-file)', () => {
	it('takes a stored reminder in every allowed shape', () => {
		expect(isTodoRemind(remind('2026-12-08T07:00:00.000Z'))).toBe(true);
		expect(isTodoRemind(remind('2026-12-08T09:00:00+02:00', 'daily'))).toBe(true);
		expect(
			isTodoRemind(
				remind('2026-12-08T07:00:00.000Z', 'monthly', {
					sound: 'Glass',
					firedAt: '2026-12-08T07:00:01.000Z',
					repeatFrom: '2026-12-01T07:00:00.000Z',
				})
			)
		).toBe(true);
		expect(isTodoRemind(remind('2026-12-08T07:00:00.000Z', 'weekly', { sound: null }))).toBe(true);
	});

	it('refuses broken stored reminders', () => {
		const good = remind('2026-12-08T07:00:00.000Z', 'daily');
		for (const bad of [
			null,
			'2026-12-08T07:00:00.000Z',
			{ ...good, at: 'tomorrow' },
			{ ...good, at: undefined },
			{ ...good, timeZone: 'Mars/Olympus' },
			{ ...good, timeZone: '' },
			{ ...good, repeat: 'yearly' },
			{ ...good, repeat: undefined },
			{ ...good, firedAt: undefined },
			{ ...good, firedAt: 'never' },
			{ ...good, sound: '../evil' },
			{ ...good, sound: 3 },
			{ ...good, repeatFrom: null },
			{ ...good, repeatFrom: 'x' },
			{ ...good, extra: 1 },
			{ ...good, at: `2026-12-08T07:00:00.000Z${' '.repeat(40)}` },
		])
			expect(isTodoRemind(bad), JSON.stringify(bad)).toBe(false);
	});

	it('takes the chat and popover input and refuses the rest', () => {
		expect(isTodoRemindInput({ at: '2026-12-08T09:00:00+02:00' })).toBe(true);
		expect(
			isTodoRemindInput({ at: '2026-12-08T07:00:00Z', repeat: 'weekdays', sound: 'Glass' })
		).toBe(true);
		expect(isTodoRemindInput({ at: '2026-12-08T07:00:00Z', repeat: null, sound: null })).toBe(true);
		for (const bad of [
			{},
			{ at: 'soon' },
			{ at: '2026-12-08T07:00:00Z', repeat: 'hourly' },
			{ at: '2026-12-08T07:00:00Z', sound: '' },
			{ at: '2026-12-08T07:00:00Z', timeZone: kyiv },
			{ at: '2026-12-08T07:00:00Z', firedAt: null },
			[],
		])
			expect(isTodoRemindInput(bad), JSON.stringify(bad)).toBe(false);
	});

	it('makes a new reminder in UTC ISO, keeping the sound only when given', () => {
		expect(newTodoRemind({ at: '2026-12-08T09:00:00+02:00' }, kyiv)).toEqual({
			at: '2026-12-08T07:00:00.000Z',
			timeZone: kyiv,
			repeat: null,
			firedAt: null,
		});
		expect(
			newTodoRemind({ at: '2026-12-08T07:00:00Z', repeat: 'daily', sound: null }, kyiv)
		).toEqual({
			at: '2026-12-08T07:00:00.000Z',
			timeZone: kyiv,
			repeat: 'daily',
			sound: null,
			firedAt: null,
		});
	});
});

describe('next time by the rule (spec/todo-and-slack-inbox#todo-reminder)', () => {
	it('a reminder that does not repeat has no next time', () => {
		expect(
			nextTodoReminder(remind('2026-12-08T07:00:00.000Z'), at('2026-12-08T08:00:00Z'))
		).toBeNull();
	});

	it('daily: the next day at the same wall clock, strictly after', () => {
		const r = remind('2026-12-08T07:00:00.000Z', 'daily'); // Tue 9:00 Kyiv
		expect(iso(nextTodoReminder(r, at('2026-12-08T06:59:00Z')))).toBe('2026-12-08T07:00:00.000Z');
		expect(iso(nextTodoReminder(r, at('2026-12-08T07:00:00Z')))).toBe('2026-12-09T07:00:00.000Z');
		expect(iso(nextTodoReminder(r, at('2026-12-20T12:00:00Z')))).toBe('2026-12-21T07:00:00.000Z');
	});

	it('weekdays: Friday goes to Monday', () => {
		const r = remind('2026-12-11T07:00:00.000Z', 'weekdays'); // Fri 9:00 Kyiv
		expect(iso(nextTodoReminder(r, at('2026-12-11T07:00:00Z')))).toBe('2026-12-14T07:00:00.000Z');
		expect(iso(nextTodoReminder(r, at('2026-12-12T10:00:00Z')))).toBe('2026-12-14T07:00:00.000Z');
		expect(iso(nextTodoReminder(r, at('2026-12-14T08:00:00Z')))).toBe('2026-12-15T07:00:00.000Z');
	});

	it('weekly: the same weekday of the next week', () => {
		const r = remind('2026-12-08T07:00:00.000Z', 'weekly'); // Tue
		expect(iso(nextTodoReminder(r, at('2026-12-08T07:00:00Z')))).toBe('2026-12-15T07:00:00.000Z');
		expect(iso(nextTodoReminder(r, at('2026-12-10T07:00:00Z')))).toBe('2026-12-15T07:00:00.000Z');
	});

	it('monthly: a day the month lacks falls on its last day; the rule keeps the 31st', () => {
		const jan31 = remind('2027-01-31T07:00:00.000Z', 'monthly'); // 9:00 Kyiv, UTC+2
		expect(iso(nextTodoReminder(jan31, at('2027-01-31T07:00:00Z')))).toBe(
			'2027-02-28T07:00:00.000Z'
		);
		// After DST (28 Mar 2027) 9:00 Kyiv is 06:00 UTC.
		expect(iso(nextTodoReminder(jan31, at('2027-02-28T08:00:00Z')))).toBe(
			'2027-03-31T06:00:00.000Z'
		);
		expect(iso(nextTodoReminder(jan31, at('2027-03-31T07:00:00Z')))).toBe(
			'2027-04-30T06:00:00.000Z'
		);
		const leap = remind('2028-01-31T07:00:00.000Z', 'monthly');
		expect(iso(nextTodoReminder(leap, at('2028-01-31T07:00:00Z')))).toBe(
			'2028-02-29T07:00:00.000Z'
		);
	});

	it('monthly: checking it off on the 28th of February goes on to the 31st of March, not the 28th', () => {
		const jan31 = remind('2027-01-31T07:00:00.000Z', 'monthly');
		const feb = todoRemindAfterDone(jan31, at('2027-01-31T07:05:00Z'));
		expect(feb?.at).toBe('2027-02-28T07:00:00.000Z');
		const march = todoRemindAfterDone(feb!, at('2027-02-28T07:05:00Z'));
		expect(march?.at).toBe('2027-03-31T06:00:00.000Z');
	});

	it('keeps the wall clock across DST in its zone (last Sundays of March and October)', () => {
		const spring = remind('2027-03-27T07:00:00.000Z', 'daily'); // Sat 9:00 EET
		expect(iso(nextTodoReminder(spring, at('2027-03-27T07:00:00Z')))).toBe(
			'2027-03-28T06:00:00.000Z'
		);
		const autumn = remind('2027-10-30T06:00:00.000Z', 'daily'); // Sat 9:00 EEST
		expect(iso(nextTodoReminder(autumn, at('2027-10-30T06:00:00Z')))).toBe(
			'2027-10-31T07:00:00.000Z'
		);
		const weekly = remind('2027-03-21T07:00:00.000Z', 'weekly'); // Sun
		expect(iso(nextTodoReminder(weekly, at('2027-03-21T07:00:00Z')))).toBe(
			'2027-03-28T06:00:00.000Z'
		);
	});

	it('follows the zone it was set in, not UTC', () => {
		const ny = { ...remind('2026-12-09T04:30:00.000Z', 'daily'), timeZone: 'America/New_York' }; // 23:30 Dec 8 NY
		expect(iso(nextTodoReminder(ny, at('2026-12-09T04:30:00Z')))).toBe('2026-12-10T04:30:00.000Z');
		const weekdays = { ...ny, repeat: 'weekdays' as const }; // Tue 23:30 NY
		expect(iso(nextTodoReminder(weekdays, at('2026-12-12T04:30:00Z')))).toBe(
			'2026-12-15T04:30:00.000Z'
		);
	});
});

describe('due, ready and missed', () => {
	const now = at('2026-12-08T10:00:00Z');
	it('ready: its time has come, not gone off, not done', () => {
		expect(
			todoReminderReady({ done: false, remind: remind('2026-12-08T10:00:00.000Z') }, now)
		).toBe(true);
		expect(
			todoReminderReady({ done: false, remind: remind('2026-12-08T10:00:01.000Z') }, now)
		).toBe(false);
		expect(todoReminderReady({ done: true, remind: remind('2026-12-08T09:00:00.000Z') }, now)).toBe(
			false
		);
		expect(
			todoReminderReady(
				{
					done: false,
					remind: remind('2026-12-08T09:00:00.000Z', null, { firedAt: '2026-12-08T09:00:00.000Z' }),
				},
				now
			)
		).toBe(false);
		expect(todoReminderReady({ done: false }, now)).toBe(false);
	});

	it('due: went off and not done', () => {
		const fired = remind('2026-12-08T09:00:00.000Z', null, { firedAt: '2026-12-08T09:00:00.000Z' });
		expect(todoReminderDue({ done: false, remind: fired })).toBe(true);
		expect(todoReminderDue({ done: true, remind: fired })).toBe(false);
		expect(todoReminderDue({ done: false, remind: remind('2026-12-08T09:00:00.000Z') })).toBe(
			false
		);
		expect(todoReminderDue({ done: false })).toBe(false);
	});

	it('missed: later than the 2 min grace', () => {
		expect(todoReminderGraceMs).toBe(120_000);
		expect(todoReminderMissed({ at: '2026-12-08T09:58:00.000Z' }, now)).toBe(false);
		expect(todoReminderMissed({ at: '2026-12-08T09:57:59.999Z' }, now)).toBe(true);
		expect(todoReminderMissed({ at: '2026-12-08T10:05:00.000Z' }, now)).toBe(false);
	});
});

describe('done and snooze', () => {
	it('a repeating reminder moves to its next time from now, no longer fired', () => {
		const fired = remind('2026-12-08T07:00:00.000Z', 'daily', {
			firedAt: '2026-12-08T07:00:00.000Z',
			sound: 'Glass',
		});
		expect(todoRemindAfterDone(fired, at('2026-12-08T10:00:00Z'))).toEqual({
			at: '2026-12-09T07:00:00.000Z',
			timeZone: kyiv,
			repeat: 'daily',
			sound: 'Glass',
			firedAt: null,
		});
		// Missed for several days: one next time from now, not the first missed one.
		expect(todoRemindAfterDone(fired, at('2026-12-12T10:00:00Z'))?.at).toBe(
			'2026-12-13T07:00:00.000Z'
		);
	});

	it('a one-off reminder is cleared', () => {
		expect(
			todoRemindAfterDone(remind('2026-12-08T07:00:00.000Z'), at('2026-12-08T10:00:00Z'))
		).toBeNull();
	});

	it('snooze moves this one time; a one-off gets no repeatFrom', () => {
		const one = remind('2026-12-08T07:00:00.000Z', null, { firedAt: '2026-12-08T07:00:00.000Z' });
		expect(snoozeTodoRemind(one, at('2026-12-08T07:10:00Z'))).toEqual({
			at: '2026-12-08T07:10:00.000Z',
			timeZone: kyiv,
			repeat: null,
			firedAt: null,
		});
	});

	it('a snoozed repeating reminder keeps its rule and, when done, goes on by it', () => {
		const monday = remind('2026-12-07T07:00:00.000Z', 'weekly', {
			firedAt: '2026-12-07T07:00:00.000Z',
		}); // Mon 9:00
		const snoozed = snoozeTodoRemind(monday, at('2026-12-08T08:30:00Z')); // to Tue 10:30
		expect(snoozed).toEqual({
			at: '2026-12-08T08:30:00.000Z',
			timeZone: kyiv,
			repeat: 'weekly',
			firedAt: null,
			repeatFrom: '2026-12-07T07:00:00.000Z',
		});
		// A second snooze keeps the first rule time.
		const again = snoozeTodoRemind(snoozed, at('2026-12-08T09:30:00Z'));
		expect(again.repeatFrom).toBe('2026-12-07T07:00:00.000Z');
		expect(todoRemindAfterDone(again, at('2026-12-08T09:35:00Z'))).toEqual({
			at: '2026-12-14T07:00:00.000Z',
			timeZone: kyiv,
			repeat: 'weekly',
			firedAt: null,
		});
	});
});

describe('labels', () => {
	const now = at('2026-12-08T10:00:00Z'); // Tue 12:00 Kyiv
	it('says the time as the chip does, in en and uk', () => {
		const cases: [string, string, string][] = [
			['2026-12-08T15:00:00Z', '17:00', '17:00'],
			['2026-12-08T22:05:00Z', 'Tomorrow 0:05', 'Завтра 0:05'], // 00:05 Wed in Kyiv
			['2026-12-09T07:00:00Z', 'Tomorrow 9:00', 'Завтра 9:00'],
			['2026-12-07T07:00:00Z', 'Yesterday 9:00', 'Учора 9:00'],
			['2026-12-14T07:00:00Z', 'Mon 9:00', 'пн 9:00'],
			['2026-12-15T07:00:00Z', 'Dec 15, 9:00', '15 груд., 9:00'],
			['2026-12-01T07:00:00Z', 'Dec 1, 9:00', '1 груд., 9:00'],
		];
		for (const [when, en, uk] of cases) {
			expect(todoWhenLabel('en', at(when), now, kyiv), when).toBe(en);
			expect(todoWhenLabel('uk', at(when), now, kyiv), when).toBe(uk);
		}
	});

	it('names a repeat rule in its own zone', () => {
		const cases: [TodoRemind, string, string][] = [
			[remind('2026-12-08T07:00:00.000Z', 'daily'), 'Every day 9:00', 'Щодня 9:00'],
			[remind('2026-12-08T07:30:00.000Z', 'weekdays'), 'Weekdays 9:30', 'У будні 9:30'],
			[remind('2026-12-07T07:00:00.000Z', 'weekly'), 'Every Mon 9:00', 'Щотижня, пн 9:00'],
			[
				remind('2026-12-12T07:00:00.000Z', 'monthly'),
				'Every month, 12th 9:00',
				'Щомісяця, 12-го 9:00',
			],
			[
				remind('2026-12-01T07:00:00.000Z', 'monthly'),
				'Every month, 1st 9:00',
				'Щомісяця, 1-го 9:00',
			],
			[
				remind('2026-12-02T07:00:00.000Z', 'monthly'),
				'Every month, 2nd 9:00',
				'Щомісяця, 2-го 9:00',
			],
			[
				remind('2026-12-03T07:00:00.000Z', 'monthly'),
				'Every month, 3rd 9:00',
				'Щомісяця, 3-го 9:00',
			],
			[
				remind('2026-12-11T07:00:00.000Z', 'monthly'),
				'Every month, 11th 9:00',
				'Щомісяця, 11-го 9:00',
			],
			[
				remind('2026-12-22T07:00:00.000Z', 'monthly'),
				'Every month, 22nd 9:00',
				'Щомісяця, 22-го 9:00',
			],
		];
		for (const [r, en, uk] of cases) {
			expect(todoRepeatLabel('en', r)).toBe(en);
			expect(todoRepeatLabel('uk', r)).toBe(uk);
		}
		// A snoozed one names the rule's time, not the snoozed one.
		const snoozed = remind('2026-12-08T13:00:00.000Z', 'daily', {
			repeatFrom: '2026-12-07T07:00:00.000Z',
		});
		expect(todoRepeatLabel('en', snoozed)).toBe('Every day 9:00');
	});

	it('the chip: due first, then a repeating rule, then the time', () => {
		const due = {
			done: false,
			remind: remind('2026-12-08T09:00:00.000Z', 'daily', { firedAt: '2026-12-08T09:00:00.000Z' }),
		};
		expect(todoReminderLabel('en', due, now, kyiv)).toBe('Due · 11:00');
		expect(todoReminderLabel('uk', due, now, kyiv)).toBe('Пора · 11:00');
		const repeating = { done: false, remind: remind('2026-12-09T07:00:00.000Z', 'weekdays') };
		expect(todoReminderLabel('en', repeating, now, kyiv)).toBe('Weekdays 9:00');
		const snoozed = {
			done: false,
			remind: remind('2026-12-08T13:00:00.000Z', 'daily', {
				repeatFrom: '2026-12-08T07:00:00.000Z',
			}),
		};
		expect(todoReminderLabel('en', snoozed, now, kyiv)).toBe('15:00');
		const one = { done: false, remind: remind('2026-12-09T07:00:00.000Z') };
		expect(todoReminderLabel('uk', one, now, kyiv)).toBe('Завтра 9:00');
	});
});

describe('presets, in the computer zone', () => {
	const zone = process.env.TZ;
	beforeAll(() => {
		process.env.TZ = kyiv;
	});
	afterAll(() => {
		if (zone === undefined) delete process.env.TZ;
		else process.env.TZ = zone;
	});

	it('in an hour (to the next minute), later today at 17:00, tomorrow 9:00, the next Monday 9:00', () => {
		const presets = todoReminderPresets(at('2026-12-08T10:20:30Z')); // Tue 12:20:30 Kyiv
		expect({
			hour: iso(presets.hour),
			later: iso(presets.later),
			tomorrow: iso(presets.tomorrow),
			monday: iso(presets.monday),
		}).toEqual({
			hour: '2026-12-08T11:21:00.000Z',
			later: '2026-12-08T15:00:00.000Z',
			tomorrow: '2026-12-09T07:00:00.000Z',
			monday: '2026-12-14T07:00:00.000Z',
		});
	});

	it('no later today from 16:00', () => {
		expect(todoReminderPresets(at('2026-12-08T13:59:00Z')).later).toBe(at('2026-12-08T15:00:00Z'));
		expect(todoReminderPresets(at('2026-12-08T14:00:00Z')).later).toBeNull();
		expect(todoReminderPresets(at('2026-12-08T14:30:00Z')).later).toBeNull();
	});

	it('on a Monday the next Monday is a week on; on a Sunday it is tomorrow', () => {
		expect(iso(todoReminderPresets(at('2026-12-07T10:00:00Z')).monday)).toBe(
			'2026-12-14T07:00:00.000Z'
		);
		expect(iso(todoReminderPresets(at('2026-12-13T10:00:00Z')).monday)).toBe(
			'2026-12-14T07:00:00.000Z'
		);
		// Tomorrow 9:00 across the spring DST change stays 9:00.
		expect(iso(todoReminderPresets(at('2027-03-27T10:00:00Z')).tomorrow)).toBe(
			'2027-03-28T06:00:00.000Z'
		);
	});
});
