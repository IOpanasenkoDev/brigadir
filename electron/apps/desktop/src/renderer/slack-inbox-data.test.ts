import { describe, expect, it } from 'vitest';
import type { SlackConversationRow } from '@brigadir/core';
import {
	slackDefaultOptions,
	slackPlaceRows,
	slackSnoozedText,
	slackSnoozeTimes,
} from './slack-inbox-data';
import { threadPieces } from './SlackInbox';

const row = (key: string, folder: SlackConversationRow['folder'], authors: string[]) =>
	({ key, folder, author: authors[0]!, authors }) as SlackConversationRow;
const local = (y: number, m: number, d: number, h: number, min = 0) =>
	new Date(y, m - 1, d, h, min).getTime();

describe('the Slack section list (spec/todo-and-slack-inbox#slack-inbox-entry)', () => {
	const rows = [
		row('A/1', 'reply', ['U1']),
		row('A/2', 'snoozed', ['U1']),
		row('A/3', 'done', ['U2', 'U1']),
	];
	it('shows every folder but Snoozed under All, one folder, or a person’s conversations', () => {
		expect(slackPlaceRows(rows, { kind: 'all' }).map((item) => item.key)).toEqual(['A/1', 'A/3']);
		expect(
			slackPlaceRows(rows, { kind: 'folder', folder: 'snoozed' }).map((item) => item.key)
		).toEqual(['A/2']);
		expect(slackPlaceRows(rows, { kind: 'person', user: 'U1' })).toHaveLength(3);
		expect(slackPlaceRows(rows, { kind: 'person', user: 'U2' })).toHaveLength(1);
	});
	it('sorts Needs reply by Longest waiting and the rest by Newest; a person shows 7 days', () => {
		expect(slackDefaultOptions({ kind: 'folder', folder: 'reply' }).sort).toBe('waiting');
		expect(slackDefaultOptions({ kind: 'folder', folder: 'fyi' }).sort).toBe('newest');
		expect(slackDefaultOptions({ kind: 'person', user: 'U1' }).period).toEqual({ kind: 'week' });
	});
});

describe('Snooze (spec/todo-and-slack-inbox#slack-inbox-mention)', () => {
	it('offers Later today only before 16:00, then tomorrow and the next Monday at 9:00', () => {
		// Monday, Nov 30 2026.
		const morning = slackSnoozeTimes(local(2026, 11, 30, 10));
		expect(morning.later?.getHours()).toBe(17);
		expect(morning.tomorrow.getTime()).toBe(local(2026, 12, 1, 9));
		expect(morning.monday.getTime()).toBe(local(2026, 12, 7, 9));
		expect(slackSnoozeTimes(local(2026, 11, 30, 16, 30)).later).toBeNull();
		// Sunday: Monday is tomorrow.
		expect(slackSnoozeTimes(local(2026, 12, 6, 10)).monday.getTime()).toBe(local(2026, 12, 7, 9));
	});
	it('says till when', () => {
		const now = local(2026, 11, 30, 10);
		expect(slackSnoozedText('en', new Date(local(2026, 11, 30, 17)).toISOString(), now)).toBe(
			'Snoozed till 17:00'
		);
		expect(slackSnoozedText('en', new Date(local(2026, 12, 1, 9)).toISOString(), now)).toBe(
			'Snoozed till tomorrow 9:00'
		);
		expect(slackSnoozedText('en', new Date(local(2026, 12, 7, 9)).toISOString(), now)).toBe(
			'Snoozed till Monday 9:00'
		);
	});
});

describe('a conversation’s messages (spec/todo-and-slack-inbox#slack-inbox-mention)', () => {
	const ts = (h: number, m: number, d = 30) => `${local(2026, 11, d, h, m) / 1000}.000100`;
	it('folds two or more short replies in a row and parts the days of a thread', () => {
		const pieces = threadPieces([
			{ ts: ts(9, 0, 29), user: 'U1', text: 'Хто вирішує про ліміти API?' },
			{ ts: ts(9, 52), user: 'U1', text: 'Глянула 1.15 на стейджі' },
			{ ts: ts(9, 56), user: 'U1', text: 'ок' },
			{ ts: ts(9, 57), user: 'U2', text: 'дякую' },
			{ ts: ts(9, 58), user: 'U1', text: ':+1:' },
			{ ts: ts(10, 20), user: 'U1', text: 'ок' },
			{ ts: ts(10, 21), user: 'U1', text: 'тексти в Notion' },
		]);
		expect(pieces.map((piece) => piece.kind)).toEqual([
			'day',
			'message',
			'day',
			'message',
			'acks',
			'message',
		]);
		const acks = pieces.find((piece) => piece.kind === 'acks');
		expect(acks?.kind === 'acks' && acks.messages.length).toBe(4);
	});
});
