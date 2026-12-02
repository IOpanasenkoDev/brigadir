import type { MessageKey } from '@brigadir/core';
import { listLine } from './note-markdown';
/**
 * spec/notifications-slack-notes-and-schedules#note-slash-menu: the note's `/` menu — what it lists, when it opens and the
 * Markdown each row writes. The editor only shows the menu and applies the result.
 */
export type NoteBlock =
	| 'h1'
	| 'h2'
	| 'h3'
	| 'bullet'
	| 'number'
	| 'check'
	| 'radio'
	| 'quote'
	| 'code'
	| 'table'
	| 'divider'
	| 'link';
export type NoteBlockRow = {
	kind: NoteBlock;
	label: MessageKey;
	/** A Lucide icon name. */ icon: string;
	/** The Markdown the row writes, shown as the row's tail. */ tail: string;
	/** English words that find it in any UI language. */ words: readonly string[];
};
export const noteBlocks: readonly NoteBlockRow[] = [
	{
		kind: 'h1',
		label: 'Heading 1',
		icon: 'heading-1',
		tail: '#',
		words: ['h1', 'heading', 'title'],
	},
	{
		kind: 'h2',
		label: 'Heading 2',
		icon: 'heading-2',
		tail: '##',
		words: ['h2', 'heading', 'subtitle'],
	},
	{ kind: 'h3', label: 'Heading 3', icon: 'heading-3', tail: '###', words: ['h3', 'heading'] },
	{
		kind: 'bullet',
		label: 'Bulleted list',
		icon: 'list',
		tail: '-',
		words: ['ul', 'bullet', 'list'],
	},
	{
		kind: 'number',
		label: 'Numbered list',
		icon: 'list-ordered',
		tail: '1.',
		words: ['ol', 'numbered', 'list'],
	},
	{
		kind: 'check',
		label: 'Checklist',
		icon: 'list-todo',
		tail: '[ ]',
		words: ['todo', 'checklist', 'checkbox', 'task', 'list'],
	},
	{
		kind: 'radio',
		label: 'Single choice',
		icon: 'circle-dot',
		tail: '( )',
		words: ['radio', 'choice', 'option', 'single'],
	},
	{ kind: 'quote', label: 'Quote', icon: 'text-quote', tail: '>', words: ['quote', 'blockquote'] },
	{
		kind: 'code',
		label: 'Code block',
		icon: 'square-code',
		tail: '```',
		words: ['code', 'fence', 'pre'],
	},
	{ kind: 'table', label: 'Table', icon: 'table', tail: '|', words: ['table', 'grid'] },
	{
		kind: 'divider',
		label: 'Divider',
		icon: 'minus',
		tail: '---',
		words: ['hr', 'divider', 'separator', 'rule', 'line'],
	},
	{ kind: 'link', label: 'Link', icon: 'link', tail: '[]()', words: ['link', 'url'] },
];
/** `/` at the line's start or after a space, then letters up to the caret: where the `/` is and the letters; null — no menu. */
export function noteSlashTrigger(
	line: string,
	column: number
): { from: number; query: string } | null {
	const found = /(?:^|\s)\/([\p{L}\p{N}]*)$/u.exec(line.slice(0, column));
	return found ? { from: column - found[1]!.length - 1, query: found[1]! } : null;
}
/** The rows the letters find: a word of the name in the UI language (`label`), or one of the English words. */
export function matchNoteBlocks(query: string, label: (key: MessageKey) => string) {
	const q = query.toLocaleLowerCase();
	if (!q) return [...noteBlocks];
	return noteBlocks.filter((row) => {
		const name = label(row.label).toLocaleLowerCase();
		return (
			name.startsWith(q) ||
			name.split(/\s+/).some((word) => word.startsWith(q)) ||
			row.words.some((word) => word.startsWith(q))
		);
	});
}
/** Whether line `index` (0-based) sits inside a fenced code block: the fences above it are odd. */
export function insideFence(lines: readonly string[], index: number) {
	let open = false;
	for (let i = 0; i < index; i++) if (/^\s*```/.test(lines[i] ?? '')) open = !open;
	return open;
}
/** The line's own marker: a heading, a quote, a list item (with its mark) or just the indent. */
function ownPrefix(line: string): { indent: string; length: number } {
	const item = listLine(line);
	if (item) return { indent: item.indent, length: item.textAt };
	const heading = /^#{1,6}\s+/.exec(line) ?? /^\s*>\s?/.exec(line);
	if (heading) return { indent: '', length: heading[0].length };
	const indent = /^\s*/.exec(line)![0];
	return { indent, length: indent.length };
}
const TABLE = '|  |  |\n| --- | --- |\n|  |  |';
/**
 * The line after a pick: `from`–`to` is the typed `/…` in `line`; `above` and `below` are the lines around it (null at the
 * document's edge). Returns the text that replaces the line (it may hold several lines) and the caret's offset in it.
 */
export function applyNoteBlock(
	kind: NoteBlock,
	line: string,
	from: number,
	to: number,
	above: string | null,
	below: string | null
): { text: string; caret: number } {
	const rest = line.slice(0, from) + line.slice(to);
	switch (kind) {
		case 'link':
			return { text: `${line.slice(0, from)}[]()${line.slice(to)}`, caret: from + 1 };
		case 'code':
			return rest.trim()
				? { text: `\`\`\`\n${rest}\n\`\`\``, caret: 4 + from }
				: { text: '```\n\n```', caret: 4 };
		case 'table':
		case 'divider': {
			const kept = rest.trimEnd();
			const head = kept.trim() ? `${kept}\n\n` : above?.trim() ? '\n' : '';
			if (kind === 'divider') {
				const text = `${head}---\n`;
				return { text, caret: text.length };
			}
			return { text: `${head}${TABLE}${below?.trim() ? '\n' : ''}`, caret: head.length + 2 };
		}
	}
	const own = ownPrefix(line);
	const at = Math.max(from, own.length);
	let body = line.slice(own.length, at) + line.slice(Math.max(to, own.length));
	if (from <= own.length) body = body.trimStart();
	const number = () => {
		const previous = above === null ? null : listLine(above);
		return previous?.number !== null &&
			previous?.number !== undefined &&
			previous.indent === own.indent
			? previous.number + 1
			: 1;
	};
	const prefix = {
		h1: '# ',
		h2: '## ',
		h3: '### ',
		quote: '> ',
		bullet: `${own.indent}- `,
		number: `${own.indent}${kind === 'number' ? number() : 1}. `,
		check: `${own.indent}- [ ] `,
		radio: `${own.indent}- ( ) `,
	}[kind];
	return {
		text: prefix + body,
		caret: prefix.length + (from <= own.length ? 0 : from - own.length),
	};
}
