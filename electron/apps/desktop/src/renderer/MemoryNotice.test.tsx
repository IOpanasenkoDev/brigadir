import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { MemoryEntry } from '@brigadir/core';
import { MemoryNotice } from './MemoryNotice';
import { Button } from './ui/Controls';

const toast = vi.hoisted(() => ({ errors: [] as string[] }));
vi.mock('./ui/Toast', async (load) => ({
	...(await load<typeof import('./ui/Toast')>()),
	toastError: (text: string) => void toast.errors.push(text),
}));

type El = ReactElement<{ children?: ReactNode; onClick?: () => void }>;
function walk(node: ReactNode, out: El[] = []): El[] {
	if (Array.isArray(node)) for (const child of node) walk(child, out);
	else if (isValidElement(node)) {
		const element = node as El;
		out.push(element);
		walk(element.props.children, out);
	}
	return out;
}
const text = (node: ReactNode): string =>
	typeof node === 'string' || typeof node === 'number'
		? String(node)
		: Array.isArray(node)
			? node.map(text).join('')
			: isValidElement(node)
				? text((node as El).props.children)
				: '';
const button = (tree: ReactNode, label: string) =>
	walk(tree).find((element) => element.type === Button && text(element.props.children) === label)!;

const fact: MemoryEntry = {
	id: 'entry-0001',
	kind: 'place',
	text: 'Releases go to #qa',
	source: { kind: 'chat', chat: 'c1', turn: 2 },
	created: '2026-12-08T09:00:00.000Z',
	updated: '2026-12-08T09:00:00.000Z',
	seen: false,
};
const calls: unknown[] = [];
let answer: () => Promise<unknown> = async () => null;
(globalThis as { window?: unknown }).window = {
	brigadir: {
		memoryAction: (action: unknown) => {
			calls.push(action);
			return answer();
		},
	},
};
afterEach(() => {
	calls.splice(0);
	toast.errors.splice(0);
	answer = async () => null;
});

describe('the notice after a turn (spec/settings-modules-and-onboarding#memory-notices)', () => {
	it('says what was remembered with Undo and Open memory', () => {
		const html = renderToStaticMarkup(<MemoryNotice entry={fact} locale="en" onOpen={() => {}} />);
		expect(html).toContain('data-memory-notice="saved"');
		expect(html).toContain('data-glyph="brain"');
		expect(html).toContain('Remembered:');
		expect(html).toContain('Releases go to #qa');
		expect(html).toContain('>Undo<');
		expect(html).toContain('>Open memory<');
		expect(html).not.toContain('data-memory-updated');
	});
	it('has the old text on a second line when the fact was updated', () => {
		const html = renderToStaticMarkup(
			<MemoryNotice
				entry={{ ...fact, text: 'Releases go to #qa-releases', previous: 'Releases go to #qa' }}
				locale="uk"
				onOpen={() => {}}
			/>
		);
		expect(html).toContain('data-memory-updated');
		expect(html).toContain('data-memory-notice="updated"');
		expect(html).toContain('Запамʼятав:');
		expect(html).toContain('було Releases go to #qa');
		expect(html).toContain('>Скасувати<');
		expect(html).toContain('>Відкрити памʼять<');
	});
	it('reads struck through with Undone once taken back, without buttons', () => {
		const removed = renderToStaticMarkup(
			<MemoryNotice
				entry={{ ...fact, undone: { text: 'Releases go to #qa', removed: true } }}
				locale="en"
				onOpen={() => {}}
			/>
		);
		expect(removed).toContain('data-memory-notice="undone"');
		expect(removed).toContain('<s>Releases go to #qa</s>');
		expect(removed).toContain('Undone');
		expect(removed).not.toContain('<button');
		// An update taken back shows the text it took back, not the old one that is back.
		const reverted = renderToStaticMarkup(
			<MemoryNotice
				entry={{
					...fact,
					text: 'Releases go to #qa',
					undone: { text: 'Releases go to #qa-releases' },
				}}
				locale="en"
				onOpen={() => {}}
			/>
		);
		expect(reverted).toContain('<s>Releases go to #qa-releases</s>');
		expect(reverted).not.toContain('data-memory-updated');
	});
	it('asks main to undo with the text it shows, and opens memory at the fact', async () => {
		const opened: string[] = [];
		const tree = MemoryNotice({ entry: fact, locale: 'en', onOpen: (id) => opened.push(id) });
		button(tree, 'Undo').props.onClick!();
		expect(calls).toEqual([{ kind: 'undo', id: 'entry-0001', text: 'Releases go to #qa' }]);
		button(tree, 'Open memory').props.onClick!();
		expect(opened).toEqual(['entry-0001']);
		expect(calls).toHaveLength(1);
	});
	it('says why Undo was refused, in the interface language', async () => {
		answer = async () => {
			throw new Error(
				"Error invoking remote method 'memory:action': Error: The fact changed since. Undo is off."
			);
		};
		const tree = MemoryNotice({ entry: fact, locale: 'uk', onOpen: () => {} });
		button(tree, 'Скасувати').props.onClick!();
		await vi.waitFor(() =>
			expect(toast.errors).toEqual(['Факт уже змінився. Скасувати не можна.'])
		);
		answer = async () => {
			throw new Error('EACCES');
		};
		button(tree, 'Скасувати').props.onClick!();
		await vi.waitFor(() => expect(toast.errors.at(-1)).toBe('Не вдалося змінити памʼять.'));
	});
});
