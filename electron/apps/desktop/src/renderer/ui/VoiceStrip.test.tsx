import { describe, expect, it, vi } from 'vitest';
import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
	mcpVerb,
	t,
	type BrigadirCard,
	type Locale,
	type McpCall,
	type VoiceCard,
	type VoiceProblem,
	type VoiceState,
} from '@brigadir/core';
import { Button, IconButton } from './Controls';
import { Glyph } from './Glyph';
import { Spinner } from './Loading';
import { PopupClose } from './PopupClose';
import { VoiceStrip, type VoiceStripSize } from './VoiceStrip';
import s from './VoiceStrip.module.css';

type Live = Extract<VoiceState, { kind: 'live' }>;
type Props = Record<string, unknown> & { children?: ReactNode };
type El = ReactElement<Props>;

const live = (patch: Partial<Omit<Live, 'kind'>> = {}): VoiceState => ({
	kind: 'live',
	chat: 'c1',
	phase: 'listening',
	muted: false,
	line: '',
	tool: null,
	cards: [],
	...patch,
});
const problem = (which: VoiceProblem, resetSeconds: number | null = null): VoiceState => ({
	kind: 'problem',
	problem: which,
	resetSeconds,
});

/** Every element of a tree as VoiceStrip returns it (child components are elements, not rendered). */
function walk(node: ReactNode, out: El[] = []): El[] {
	if (Array.isArray(node)) node.forEach((item: ReactNode) => walk(item, out));
	else if (isValidElement(node)) {
		out.push(node as El);
		walk((node.props as Props).children, out);
	}
	return out;
}
const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');

function strip(
	state: VoiceState,
	options: { size?: VoiceStripSize; locale?: Locale; compact?: boolean; shortcut?: string } = {}
) {
	const onCommand = vi.fn(),
		onCard = vi.fn(),
		onCardHover = vi.fn();
	const props = {
		state,
		size: options.size ?? 'window',
		locale: options.locale ?? 'en',
		compact: options.compact ?? false,
		shortcut: options.shortcut,
		onCommand,
		onCard,
		onCardHover,
	} as const;
	const tree = VoiceStrip(props) as ReactNode;
	const elements = walk(tree);
	const html = renderToStaticMarkup(<VoiceStrip {...props} />);
	const of = (type: unknown) => elements.filter((element) => element.type === type);
	const byClass = (name: string | undefined) =>
		elements.find((element) => name && element.props.className === name);
	return { tree, elements, html, of, byClass, onCommand, onCard, onCardHover };
}
const glyphs = (elements: El[]) =>
	elements.filter((element) => element.type === Glyph).map((element) => element.props.name);
const capsule = (elements: El[]) =>
	elements.find((element) => element.props.className === s.capsule)!;
const lineOf = (view: ReturnType<typeof strip>) => view.byClass(s.line);
const wordOf = (view: ReturnType<typeof strip>) =>
	text(renderToStaticMarkup(<>{view.byClass(s.word)!.props.children}</>));
const mic = (view: ReturnType<typeof strip>) => view.of(IconButton)[0]!;
const end = (view: ReturnType<typeof strip>) =>
	view.of(Button).find((element) => element.props.className === s.end)!;
const click = (element: El) => (element.props.onClick as () => void)();

describe('the voice strip (spec/voice#voice-strip)', () => {
	it('renders nothing while voice is off', () => {
		const view = strip({ kind: 'off' });
		expect(view.tree).toBeNull();
		expect(view.html).toBe('');
	});

	it('connecting: `Connecting…` with a spinner, no line, the microphone inactive', () => {
		const view = strip(live({ phase: 'connecting' }));
		expect(wordOf(view)).toBe('Connecting…');
		expect(view.of(Spinner)).toHaveLength(1);
		expect(lineOf(view)?.props.children ?? null).toBeNull();
		expect(view.html).toContain('data-source="still"');
		const button = mic(view);
		expect(button.props['aria-disabled']).toBe(true);
		click(button);
		expect(view.onCommand).not.toHaveBeenCalled();
	});

	it('connecting and working: a spinner by the state word, the helmet stays', () => {
		// spec/voice#voice-strip: `Connecting…` — «a spinner by the state word, the helmet stays; flat bars»; `Working` — «a spinner by the state word».
		for (const phase of ['connecting', 'working'] as const) {
			const view = strip(live({ phase }));
			const word = view.byClass(s.word)!;
			expect(
				walk(word.props.children).filter((element) => element.type === Spinner),
				phase
			).toHaveLength(1);
			expect(view.of(Spinner), phase).toHaveLength(1);
			expect(glyphs(view.elements), phase).toContain('helmet');
		}
		expect(strip(live({ phase: 'connecting' })).html).toContain('data-source="still"');
		for (const phase of ['listening', 'speaking', 'needs'] as const)
			expect(strip(live({ phase })).of(Spinner), phase).toHaveLength(0);
	});

	it('listening: bars follow the microphone, the line is empty or what the person says', () => {
		const quiet = strip(live({ phase: 'listening' }));
		expect(wordOf(quiet)).toBe('Listening');
		expect(quiet.html).toContain('data-source="input"');
		expect(lineOf(quiet)!.props.children ?? null).toBeNull();
		expect(quiet.of(Spinner)).toHaveLength(0);
		const heard = strip(live({ phase: 'listening', line: 'open the socket task' }));
		expect(text(heard.html)).toContain('open the socket task');
		expect(lineOf(heard)!.props['data-dim']).toBeUndefined();
	});

	it('speaking: bars follow the voice, the line is what Brigadir says', () => {
		const view = strip(live({ phase: 'speaking', line: 'Two tasks wait for you.' }));
		expect(wordOf(view)).toBe('Speaking');
		expect(view.html).toContain('data-source="output"');
		expect(text(view.html)).toContain('Two tasks wait for you.');
	});

	it("working: the line names the running tool as the chat's tool row does", () => {
		const call: McpCall = {
			server: 'brigadir',
			tool: 'ask_task',
			args: { task: 'Fix socket path' },
		};
		const view = strip(live({ phase: 'working', tool: call }));
		expect(wordOf(view)).toBe('Working');
		const line = text(renderToStaticMarkup(<>{lineOf(view)!.props.children}</>));
		expect(line).toContain(mcpVerb('en', call, 'running'));
		expect(line).toContain('Fix socket path');
	});

	it('muted: the microphone button is pressed with `mic-muted`, bars still, the line dimmed', () => {
		const view = strip(live({ phase: 'speaking', muted: true, line: 'One moment.' }));
		expect(wordOf(view)).toBe('Muted');
		const button = mic(view);
		expect(button.props['aria-pressed']).toBe(true);
		expect(button.props.held).toBe(true);
		expect(button.props.label).toBe('Unmute microphone');
		expect(glyphs(walk(button))).toContain('mic-muted');
		expect(view.html).toContain('data-source="still"');
		expect(lineOf(view)!.props['data-dim']).toBe(true);
		click(button);
		expect(view.onCommand).toHaveBeenCalledWith('mute');
	});

	it('the microphone listens: `Mute microphone`, not pressed, glyph `mic`, a click mutes', () => {
		const view = strip(live());
		const button = mic(view);
		expect(button.props.label).toBe('Mute microphone');
		expect(button.props['aria-pressed']).toBe(false);
		expect(button.props.held).toBeFalsy();
		expect(glyphs(walk(button))).toEqual(['mic']);
		click(button);
		expect(view.onCommand).toHaveBeenCalledWith('mute');
	});

	it('needs you: the state word in amber', () => {
		const view = strip(live({ phase: 'needs' }));
		expect(wordOf(view)).toBe('Needs you');
		expect(view.byClass(s.word)!.props['data-amber']).toBe(true);
		expect(strip(live()).byClass(s.word)!.props['data-amber']).toBeUndefined();
	});

	it('a narrow strip drops the line and keeps the helmet, bars, state, microphone and End', () => {
		const view = strip(live({ line: 'open the socket task' }), { compact: true });
		expect(lineOf(view)).toBeUndefined();
		expect(text(view.html)).not.toContain('open the socket task');
		expect(glyphs(view.elements)).toContain('helmet');
		expect(view.html).toContain('data-source="input"');
		expect(wordOf(view)).toBe('Listening');
		expect(mic(view)).toBeDefined();
		expect(end(view)).toBeDefined();
	});

	it('End ends the session and carries the command key in its hint', () => {
		const view = strip(live(), { shortcut: '⌃⌥⌘Space' });
		const button = end(view);
		expect(button.props.children).toBe('End');
		expect(button.props.title).toBe('End · ⌃⌥⌘Space');
		click(button);
		expect(view.onCommand).toHaveBeenCalledWith('end');
	});

	it('is not modal: End and no `Esc` (rule 14); the row sets the size and its controls none (rule 16)', () => {
		for (const size of ['window', 'screen'] as const) {
			const view = strip(live(), { size });
			expect(view.of(PopupClose)).toHaveLength(0);
			expect(capsule(view.elements).props['data-size']).toBeTruthy();
			for (const control of [mic(view), end(view)]) expect(control.props.size).toBeUndefined();
		}
	});

	it('comes in two places: `window` and `screen`, one control size each', () => {
		const window = capsule(strip(live(), { size: 'window' }).elements),
			screen = capsule(strip(live(), { size: 'screen' }).elements);
		expect(window.props['data-place']).toBe('window');
		expect(screen.props['data-place']).toBe('screen');
		expect(window.props['data-size']).toBe('s');
		expect(screen.props['data-size']).toBe('m');
	});

	it('names its buttons through the catalog in English and Ukrainian (rule 8)', () => {
		const en = strip(live()),
			uk = strip(live(), { locale: 'uk' });
		expect(capsule(en.elements).props['aria-label']).toBe('Voice');
		expect(capsule(uk.elements).props['aria-label']).toBe(t('uk', 'Voice'));
		expect(mic(uk).props.label).toBe(t('uk', 'Mute microphone'));
		expect(mic(strip(live({ muted: true }), { locale: 'uk' })).props.label).toBe(
			t('uk', 'Unmute microphone')
		);
		expect(end(uk).props.children).toBe(t('uk', 'End (voice)'));
		expect(wordOf(uk)).toBe(t('uk', 'Listening'));
		expect(t('uk', 'Mute microphone')).not.toBe('Mute microphone');
		expect(t('uk', 'End (voice)')).not.toBe('End');
	});
});

describe('problems (spec/voice#voice-problems)', () => {
	const table: { problem: VoiceProblem; text: string | RegExp; action: string | null }[] = [
		{ problem: 'microphone', text: 'Microphone access is off', action: 'Open System Settings' },
		{ problem: 'signIn', text: 'Codex sign-in needed', action: 'Sign in to Codex…' },
		{ problem: 'unavailable', text: 'Voice is not available for this Codex account', action: null },
		{ problem: 'limit', text: /^Voice limit reached · resets in \S.*/, action: null },
		{ problem: 'connection', text: 'Connection lost. Voice ended.', action: 'Retry' },
	];
	for (const row of table)
		it(`${row.problem}: its text, ${row.action ?? 'no action'} and Esc; no microphone button, no End`, () => {
			const view = strip(problem(row.problem, row.problem === 'limit' ? 3600 : null));
			const body = text(renderToStaticMarkup(<>{view.byClass(s.problemText)!.props.children}</>));
			if (typeof row.text === 'string') expect(body).toBe(row.text);
			else expect(body).toMatch(row.text);
			expect(capsule(view.elements).props.role).toBe('alert');
			const buttons = view.of(Button);
			expect(buttons.map((button) => button.props.children)).toEqual(
				row.action ? [row.action] : []
			);
			if (row.action) {
				click(buttons[0]!);
				expect(view.onCommand).toHaveBeenLastCalledWith('fix');
			}
			expect(view.of(IconButton)).toHaveLength(0);
			expect(glyphs(view.elements)).not.toContain('mic');
			expect(text(view.html)).not.toContain('End');
			const close = view.of(PopupClose);
			expect(close).toHaveLength(1);
			expect(view.html).toContain('>Esc<');
			(close[0]!.props.close as () => void)();
			expect(view.onCommand).toHaveBeenLastCalledWith('dismiss');
		});

	it("each problem row shows the problem's glyph in its tone", () => {
		// spec/voice#voice-problems: «amber warning for the microphone, the sign-in and an account without voice; an hourglass for the
		// limit; a red error for a lost connection».
		const seen = table.map((row) => {
			const view = strip(problem(row.problem, 60));
			const slot = view.byClass(s.problemGlyph)!;
			return {
				problem: row.problem,
				glyph: glyphs(walk(slot.props.children))[0],
				tone: slot.props['data-tone'],
			};
		});
		expect(seen).toEqual([
			{ problem: 'microphone', glyph: 'toast-warning', tone: 'amber' },
			{ problem: 'signIn', glyph: 'toast-warning', tone: 'amber' },
			{ problem: 'unavailable', glyph: 'toast-warning', tone: 'amber' },
			{ problem: 'limit', glyph: 'agent-hourglass', tone: expect.anything() },
			{ problem: 'connection', glyph: 'toast-error', tone: 'red' },
		]);
	});

	it('Escape dismisses the row and goes no further; another key does nothing', () => {
		const view = strip(problem('connection'));
		const keyDown = capsule(view.elements).props.onKeyDown as (event: unknown) => void;
		const stop = vi.fn();
		keyDown({ key: 'Enter', stopPropagation: stop });
		expect(view.onCommand).not.toHaveBeenCalled();
		keyDown({ key: 'Escape', stopPropagation: stop });
		expect(view.onCommand).toHaveBeenCalledWith('dismiss');
		expect(stop).toHaveBeenCalled();
	});

	it('the limit without a reset time still names the limit', () => {
		const body = text(strip(problem('limit')).html);
		expect(body).toContain('Voice limit reached');
	});

	it('reads the problems in Ukrainian', () => {
		const view = strip(problem('signIn'), { locale: 'uk' });
		expect(text(view.html)).toContain(
			t('uk', '{agent} sign-in needed').replace('{agent}', 'Codex')
		);
		expect(view.of(Button)[0]!.props.children).toBe(
			t('uk', 'Sign in to {agent}…').replace('{agent}', 'Codex')
		);
		expect(view.of(PopupClose)[0]!.props.locale).toBe('uk');
	});

	it('is the same row in the screen panel', () => {
		const view = strip(problem('microphone'), { size: 'screen' });
		expect(capsule(view.elements).props['data-place']).toBe('screen');
		expect(text(view.html)).toContain('Microphone access is off');
		expect(view.of(PopupClose)).toHaveLength(1);
	});
});

describe('result cards (spec/voice#voice-cards)', () => {
	const chat = (id: string, card: BrigadirCard): VoiceCard => ({
		id,
		chat: 'c1',
		kind: 'chat',
		card,
	});
	const taskCard = (state: 'proposed' | 'started', base: string | null = 'main'): BrigadirCard => ({
		type: 'task',
		id: 'k1',
		project: 'brigadir',
		title: 'Fix socket path',
		prompt: 'Fix it.',
		base,
		state,
		...(state === 'started' ? { task: { projectId: 'p1', id: 't1' } } : {}),
	});
	const settingCard = (state: 'pending' | 'done'): BrigadirCard => ({
		type: 'setting',
		id: 'g1',
		key: 'appearance.codeFontSize',
		place: 'Settings ▸ Appearance ▸ Code font size',
		before: 13,
		after: 14,
		state,
		...(state === 'pending' ? { fact: 'Every editor reflows.' } : {}),
	});
	/** Each card element rendered as Card renders it (Card has no hooks). */
	function cards(view: ReturnType<typeof strip>) {
		return view.elements
			.filter((element) => element.props.card !== undefined)
			.map((element) => {
				const tree = (element.type as (props: Props) => ReactNode)(element.props) as El;
				const all = walk(tree);
				return {
					root: tree,
					html: renderToStaticMarkup(element),
					buttons: all.filter((item) => item.type === Button),
				};
			});
	}
	const labels = (card: ReturnType<typeof cards>[number]) =>
		card.buttons.map((button) => button.props.children);

	it('sent to a task: `Sent to the task` · title, `Open`', () => {
		const view = strip(
			live({
				cards: [
					{
						id: 's1',
						chat: 'c1',
						kind: 'sent',
						task: { projectId: 'p1', id: 't1' },
						title: 'Fix socket path',
					},
				],
			})
		);
		const [card] = cards(view);
		expect(text(card!.html)).toContain('Sent to the task');
		expect(text(card!.html)).toContain('Fix socket path');
		expect(labels(card!)).toEqual(['Open']);
		click(card!.buttons[0]!);
		expect(view.onCard).toHaveBeenCalledWith('s1', 'open');
	});

	it('task created: `Task created` · title · project, `Open`', () => {
		const view = strip(live({ cards: [chat('a', taskCard('started'))] }));
		const [card] = cards(view);
		const body = text(card!.html);
		expect(body).toContain('Task created');
		expect(body).toContain('Fix socket path');
		expect(body).toContain('brigadir');
		expect(labels(card!)).toEqual(['Open']);
		expect(card!.root.props['data-waiting']).toBeUndefined();
		click(card!.buttons[0]!);
		expect(view.onCard).toHaveBeenCalledWith('a', 'open');
	});

	it('consent for a new task: `New task` · title · project · base, `Decline` · `Start`, waiting', () => {
		const view = strip(
			live({ phase: 'needs', cards: [chat('n', taskCard('proposed', 'release/1.20'))] })
		);
		const [card] = cards(view);
		const body = text(card!.html);
		expect(body).toContain('New task');
		expect(body).toContain('Fix socket path');
		expect(body).toContain('brigadir');
		expect(body).toContain('release/1.20');
		expect(labels(card!)).toEqual(['Decline', 'Start']);
		expect(card!.root.props['data-waiting']).toBe(true);
		expect(card!.root.props.role).toBe('alertdialog');
		click(card!.buttons[0]!);
		expect(view.onCard).toHaveBeenLastCalledWith('n', 'decline');
		click(card!.buttons[1]!);
		expect(view.onCard).toHaveBeenLastCalledWith('n', 'start');
	});

	it('note saved: `Note saved` · its title, `Open`', () => {
		const view = strip(
			live({
				cards: [
					chat('o', { type: 'note', id: 'x', note: 'n1', title: 'Socket notes', project: null }),
				],
			})
		);
		const [card] = cards(view);
		expect(text(card!.html)).toContain('Note saved');
		expect(text(card!.html)).toContain('Socket notes');
		expect(labels(card!)).toEqual(['Open']);
		click(card!.buttons[0]!);
		expect(view.onCard).toHaveBeenCalledWith('o', 'open');
	});

	it('setting changed: `Setting changed` · label and new value, `Undo`', () => {
		const view = strip(live({ cards: [chat('g', settingCard('done'))] }));
		const [card] = cards(view);
		const body = text(card!.html);
		expect(body).toContain('Setting changed');
		expect(body).toContain('Code font size');
		expect(body).toContain('14');
		expect(labels(card!)).toEqual(['Undo']);
		expect(card!.root.props['data-waiting']).toBeUndefined();
		click(card!.buttons[0]!);
		expect(view.onCard).toHaveBeenCalledWith('g', 'undo');
	});

	it('consent for a setting: label · old → new and the consequence, `Cancel` · `Apply`, waiting', () => {
		const view = strip(live({ phase: 'needs', cards: [chat('p', settingCard('pending'))] }));
		const [card] = cards(view);
		const body = text(card!.html);
		expect(body).toContain('Code font size');
		expect(body).toContain('13 → 14');
		expect(body).toContain('Every editor reflows.');
		expect(labels(card!)).toEqual(['Cancel', 'Apply']);
		expect(card!.root.props['data-waiting']).toBe(true);
		expect(card!.root.props.role).toBe('alertdialog');
		click(card!.buttons[0]!);
		expect(view.onCard).toHaveBeenLastCalledWith('p', 'cancel');
		click(card!.buttons[1]!);
		expect(view.onCard).toHaveBeenLastCalledWith('p', 'apply');
	});

	it('only a consent card has the waiting look', () => {
		const view = strip(
			live({
				phase: 'needs',
				cards: [
					chat('a', taskCard('started')),
					chat('n', taskCard('proposed')),
					chat('g', settingCard('done')),
				],
			})
		);
		expect(cards(view).map((card) => card.root.props['data-waiting'] ?? false)).toEqual([
			false,
			true,
			false,
		]);
	});

	it('hovering a card keeps it: pointer and focus report the card', () => {
		const view = strip(live({ cards: [chat('a', taskCard('started'))] }));
		const [card] = cards(view);
		(card!.root.props.onPointerEnter as () => void)();
		expect(view.onCardHover).toHaveBeenLastCalledWith('a', true);
		(card!.root.props.onPointerLeave as () => void)();
		expect(view.onCardHover).toHaveBeenLastCalledWith('a', false);
		(card!.root.props.onFocus as () => void)();
		expect(view.onCardHover).toHaveBeenLastCalledWith('a', true);
		const blur = card!.root.props.onBlur as (event: unknown) => void;
		view.onCardHover.mockClear();
		blur({ currentTarget: { contains: () => true }, relatedTarget: {} });
		expect(view.onCardHover).not.toHaveBeenCalled();
		blur({ currentTarget: { contains: () => false }, relatedTarget: null });
		expect(view.onCardHover).toHaveBeenLastCalledWith('a', false);
	});

	it('stands by the strip in both places and reads in Ukrainian', () => {
		for (const size of ['window', 'screen'] as const)
			expect(
				cards(strip(live({ cards: [chat('a', taskCard('started'))] }), { size }))
			).toHaveLength(1);
		const uk = cards(
			strip(live({ cards: [chat('n', taskCard('proposed'))] }), { locale: 'uk' })
		)[0]!;
		expect(text(uk.html)).toContain(t('uk', 'New task'));
		expect(labels(uk)).toEqual([t('uk', 'Decline'), t('uk', 'Start')]);
	});

	it('a strip without cards has no card stack', () => {
		const view = strip(live());
		expect(view.byClass(s.cards)).toBeUndefined();
	});
});
