import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BrigadirChatMeta, MemoryDoc, MemoryEntry, Project } from '@brigadir/core';
import { MemoryScreen } from './MemoryScreen';

/** The screen reads memory through one hook; the test hands it the document (null — still loading). */
const memory = vi.hoisted(() => ({ doc: null as MemoryDoc | null }));
vi.mock('./brigadir-data', () => ({ useBrigadirMemory: () => memory.doc }));

const entry = (patch: Partial<MemoryEntry> & Pick<MemoryEntry, 'id' | 'text'>): MemoryEntry => ({
	kind: 'fact',
	source: { kind: 'manual' },
	created: '2026-12-08T09:00:00.000Z',
	updated: '2026-12-08T09:00:00.000Z',
	seen: true,
	...patch,
});
const projects = [{ id: 'p1', name: 'b2c', path: '/p/b2c' }] as unknown as Project[];
const chats = [{ id: 'c1', title: 'Release plan' }] as unknown as BrigadirChatMeta[];
function render(doc: MemoryDoc | null, locale: 'en' | 'uk' = 'en') {
	memory.doc = doc;
	return renderToStaticMarkup(
		<MemoryScreen
			locale={locale}
			lit={null}
			projects={projects}
			chats={chats}
			tasks={[]}
			onOpenChat={() => {}}
			onOpenTask={() => {}}
		/>
	);
}

describe('the memory screen (spec/settings-modules-and-onboarding#memory-screen)', () => {
	it('shows loading rows while memory loads, and the empty state when there is none', () => {
		const loading = render(null);
		expect(loading).toContain('data-memory-screen');
		expect(loading).not.toContain('role="listbox"');
		expect(loading).not.toContain('No memories yet');
		const empty = render({ schemaVersion: 1, entries: [] }, 'uk');
		expect(empty).toContain('Ще нічого не запамʼятав');
		expect(empty).toContain('data-memory-count="true">0 фактів<');
		expect(empty).not.toContain('role="listbox"');
	});
	it('groups the facts by kind in the spec’s order, an empty group left out, the count in four forms', () => {
		const html = render(
			{
				schemaVersion: 1,
				entries: [
					entry({ id: 'entry-0001', text: 'Answer in Ukrainian', kind: 'preference' }),
					entry({
						id: 'entry-0002',
						text: 'Olia leads QA',
						kind: 'person',
						person: { name: 'Olia', slackId: 'U3QA' },
						source: { kind: 'slack', channel: 'qa', permalink: 'https://acme.slack.com/x' },
					}),
					entry({
						id: 'entry-0003',
						text: 'Ship on Tuesdays',
						kind: 'procedure',
						project: 'p1',
						source: { kind: 'chat', chat: 'c1' },
					}),
					entry({
						id: 'entry-0004',
						text: 'Read the runbook first',
						kind: 'procedure',
						seen: false,
					}),
					// A taken-back new fact is not on the screen.
					entry({
						id: 'entry-0005',
						text: 'taken back',
						undone: { text: 'taken back', removed: true },
					}),
				],
			},
			'uk'
		);
		expect([...html.matchAll(/data-memory-group="([a-z]+)"/g)].map((match) => match[1])).toEqual([
			'person',
			'procedure',
			'preference',
		]);
		expect(html).toContain('data-memory-count="true">4 факти<');
		expect(html).toContain('Процедури · 2');
		expect(html).not.toContain('taken back');
		// Each row: the fact, its project, its source.
		expect(html).toContain('data-memory-row="entry-0003"');
		expect(html).toContain('b2c');
		expect(html).toContain('Slack · #qa');
		expect(html).toContain('Release plan');
		expect(html).toContain('Додано тобою');
		// Only the fact not seen yet carries the dot.
		expect(html.match(/data-new="true"/g)).toHaveLength(1);
		expect(html).toMatch(/data-memory-row="entry-0004"[^>]*data-new="true"/);
	});
});
