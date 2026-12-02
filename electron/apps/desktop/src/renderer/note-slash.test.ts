import { describe, expect, it } from 'vitest';
import { t } from '@brigadir/core';
import { applyNoteBlock, insideFence, matchNoteBlocks, noteSlashTrigger } from './note-slash';

/** The line with `|` as the caret, after a pick on the `/…` that ends at the caret. */
function pick(
	kind: Parameters<typeof applyNoteBlock>[0],
	typed: string,
	above: string | null = null,
	below: string | null = null
) {
	const caret = typed.indexOf('|'),
		line = typed.replace('|', '');
	const found = noteSlashTrigger(line, caret)!;
	const { text, caret: at } = applyNoteBlock(kind, line, found.from, caret, above, below);
	return `${text.slice(0, at)}|${text.slice(at)}`;
}

describe('note slash menu', () => {
	it('opens on / at the line start or after a space, with the letters up to the caret', () => {
		expect(noteSlashTrigger('/', 1)).toEqual({ from: 0, query: '' });
		expect(noteSlashTrigger('text /he', 8)).toEqual({ from: 5, query: 'he' });
		expect(noteSlashTrigger('- /заг', 6)).toEqual({ from: 2, query: 'заг' });
		expect(noteSlashTrigger('a/b', 3)).toBeNull();
		expect(noteSlashTrigger('/he llo', 7)).toBeNull();
		expect(noteSlashTrigger('https://x', 8)).toBeNull();
	});

	it('finds rows by the UI name and by English words', () => {
		const kinds = (query: string, locale: 'en' | 'uk' = 'en') =>
			matchNoteBlocks(query, (key) => t(locale, key)).map((row) => row.kind);
		expect(kinds('')).toHaveLength(12);
		expect(kinds('h1')).toEqual(['h1']);
		expect(kinds('todo')).toEqual(['check']);
		expect(kinds('ol')).toEqual(['number']);
		expect(kinds('list')).toEqual(['bullet', 'number', 'check']);
		expect(kinds('цит', 'uk')).toEqual(['quote']);
		expect(kinds('код', 'uk')).toEqual(['code']);
		expect(kinds('table', 'uk')).toEqual(['table']);
		expect(kinds('zzz')).toEqual([]);
	});

	it('a line format replaces the line marker and keeps the text and the caret', () => {
		expect(pick('h1', '/h1|')).toBe('# |');
		expect(pick('h2', '/h|ello')).toBe('## |ello');
		expect(pick('h1', '- item /h1|')).toBe('# item |');
		expect(pick('bullet', '## Title /ul|')).toBe('- Title |');
		expect(pick('check', '  - [x] done /todo|')).toBe('  - [ ] done |');
		expect(pick('radio', '/radio|')).toBe('- ( ) |');
		expect(pick('quote', '1. one /q|')).toBe('> one |');
		expect(pick('bullet', '/ul| text')).toBe('- |text');
	});

	it('a numbered item under another takes the next number', () => {
		expect(pick('number', '/ol|', '3. three')).toBe('4. |');
		expect(pick('number', '/ol|', '  3. nested')).toBe('1. |');
		expect(pick('number', '/ol|', 'text')).toBe('1. |');
	});

	it('code fences the text, a link opens its brackets', () => {
		expect(pick('code', '/code|')).toBe('```\n|\n```');
		expect(pick('code', 'let x /code|')).toBe('```\nlet x |\n```');
		expect(pick('link', 'see /link| now')).toBe('see [|]() now');
	});

	it('a table and a divider stand on lines of their own', () => {
		expect(pick('table', '/table|')).toBe('| | |  |\n| --- | --- |\n|  |  |');
		expect(pick('table', '/table|', 'paragraph', 'next')).toBe(
			'\n| | |  |\n| --- | --- |\n|  |  |\n'
		);
		expect(pick('divider', 'text /hr|')).toBe('text\n\n---\n|');
		expect(pick('divider', '/hr|', 'above')).toBe('\n---\n|');
		expect(pick('divider', '/hr|', '')).toBe('---\n|');
	});

	it('knows fenced code', () => {
		expect(insideFence(['```', 'code'], 2)).toBe(true);
		expect(insideFence(['```', 'code', '```'], 3)).toBe(false);
	});
});
