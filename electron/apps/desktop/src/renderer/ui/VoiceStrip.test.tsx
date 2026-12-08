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
import {
	VoiceBars,
	VoiceCircle,
	VoiceStrip,
	VoiceTileFace,
	VoiceTitle,
	voiceProblemText,
	voiceTileLook,
} from './VoiceStrip';
import s from './VoiceStrip.module.css';

type Live = Extract<VoiceState, { kind: 'live' }>;
type Problem = Extract<VoiceState, { kind: 'problem' }>;
type Props = Record<string, unknown> & { children?: ReactNode };
type El = ReactElement<Props>;

const live = (patch: Partial<Omit<Live, 'kind'>> = {}): Live => ({
	kind: 'live',
	chat: 'c1',
	phase: 'listening',
	muted: false,
	line: '',
	tool: null,
	cards: [],
	unseen: false,
	...patch,
});
const problem = (
	which: VoiceProblem,
	resetSeconds: number | null = null,
	seen = false
): Problem => ({ kind: 'problem', problem: which, resetSeconds, seen });

/** Every element of a tree as a component returns it (child components are elements, not rendered). */
function walk(node: ReactNode, out: El[] = []): El[] {
	if (Array.isArray(node)) node.forEach((item: ReactNode) => walk(item, out));
	else if (isValidElement(node)) {
		out.push(node as El);
		walk((node.props as Props).children, out);
	}
	return out;
}
const text = (html: string) =>
	html
		.replace(/<[^>]+>/g, '')
		.replace(/&amp;/g, '&')
		.replace(/&quot;/g, '"')
		.replace(/&#x27;/g, "'");

function strip(state: Live | Problem, options: { locale?: Locale; shortcut?: string } = {}) {
	const onCommand = vi.fn(),
		onCard = vi.fn();
	const props = {
		state,
		locale: options.locale ?? 'en',
		shortcut: options.shortcut,
		onCommand,
		onCard,
	} as const;
	const tree = VoiceStrip(props) as ReactNode;
	const elements = walk(tree);
	const html = renderToStaticMarkup(<VoiceStrip {...props} />);
	const of = (type: unknown) => elements.filter((element) => element.type === type);
	const byClass = (name: string | undefined) =>
		elements.find((element) => name && element.props.className === name);
	return { tree, elements, html, of, byClass, onCommand, onCard };
}
const glyphs = (elements: El[]) =>
	elements.filter((element) => element.type === Glyph).map((element) => element.props.name);
const root = (view: ReturnType<typeof strip>) => view.tree as El;
const lineOf = (view: ReturnType<typeof strip>) => view.byClass(s.line);
const wordOf = (view: ReturnType<typeof strip>) =>
	text(renderToStaticMarkup(<>{view.byClass(s.word)!.props.children}</>));
const barsOf = (view: ReturnType<typeof strip>) => view.of(VoiceBars)[0]!;
const footer = (view: ReturnType<typeof strip>) => view.byClass(s.footer);
const mic = (view: ReturnType<typeof strip>) =>
	view.of(Button).find((element) => element.props.className === s.mic)!;
const end = (view: ReturnType<typeof strip>) =>
	view.of(Button).find((element) => element.props.className !== s.mic && element.props.title)!;
const click = (element: El) => (element.props.onClick as () => void)();

describe('the voice popover (spec/voice#voice-strip)', () => {
	it('connecting: `Connecting…` with a spinner by the word, flat grey bars, no line; the microphone inactive, `End` works', () => {
		const view = strip(live({ phase: 'connecting' }));
		expect(wordOf(view)).toBe('Connecting…');
		expect(lineOf(view)).toBeUndefined();
		expect(walk(view.byClass(s.word)!.props.children).map((element) => element.type)).toContain(
			Spinner
		);
		expect(barsOf(view).props).toMatchObject({ size: 'popover', tone: 'still' });
		const button = mic(view);
		expect(button.props['aria-disabled']).toBe(true);
		click(button);
		expect(view.onCommand).not.toHaveBeenCalled();
		click(end(view));
		expect(view.onCommand).toHaveBeenCalledWith('end');
	});

	it('listening: the bars follow the microphone in the accent; the line is empty, or what the person says as it is heard', () => {
		const quiet = strip(live());
		expect(wordOf(quiet)).toBe('Listening');
		expect(barsOf(quiet).props).toMatchObject({ size: 'popover', tone: 'accent', source: 'input' });
		expect(lineOf(quiet)).toBeUndefined();
		expect(quiet.of(Spinner)).toHaveLength(0);
		const heard = strip(live({ line: 'open the socket task' }));
		expect(text(heard.html)).toContain('“open the socket task”');
		expect(lineOf(heard)!.props['data-dim']).toBeUndefined();
	});

	it('speaking: the bars follow the voice in --fg; the line is what Brigadir says', () => {
		const view = strip(live({ phase: 'speaking', line: 'Two tasks wait for you.' }));
		expect(wordOf(view)).toBe('Speaking');
		expect(barsOf(view).props).toMatchObject({ tone: 'fg', source: 'output' });
		expect(text(view.html)).toContain('Two tasks wait for you.');
		expect(view.of(Spinner)).toHaveLength(0);
	});

	it("working: a spinner by the word; the line names the running tool as the chat's tool row does", () => {
		const call: McpCall = {
			server: 'brigadir',
			tool: 'ask_task',
			args: { task: 'Fix socket path' },
		};
		const view = strip(live({ phase: 'working', tool: call }));
		expect(wordOf(view)).toBe('Working');
		expect(view.of(Spinner)).toHaveLength(1);
		const line = text(renderToStaticMarkup(<>{lineOf(view)!.props.children}</>));
		expect(line).toBe(`${mcpVerb('en', call, 'running')} Fix socket path`);
		expect(lineOf(view)!.props['data-quote']).toBeUndefined();
		// Working with no tool yet: no line.
		expect(lineOf(strip(live({ phase: 'working' })))).toBeUndefined();
	});

	it('muted: flat bars, the microphone button pressed with `mic-muted` and `Unmute microphone`, the line dimmed; a click unmutes', () => {
		const view = strip(live({ phase: 'speaking', muted: true, line: 'One moment.' }));
		expect(wordOf(view)).toBe('Muted');
		expect(barsOf(view).props.tone).toBe('still');
		const button = mic(view);
		expect(button.props['aria-pressed']).toBe(true);
		expect(button.props.held).toBe(true);
		expect(glyphs(walk(button.props.children))).toEqual(['mic-muted']);
		expect(text(renderToStaticMarkup(button))).toBe('Unmute microphone');
		expect(lineOf(view)!.props['data-dim']).toBe(true);
		click(button);
		expect(view.onCommand).toHaveBeenCalledWith('mute');
	});

	it('the microphone listens: `Mute microphone` with glyph `mic`, not pressed; a click mutes', () => {
		const view = strip(live());
		const button = mic(view);
		expect(button.props['aria-pressed']).toBe(false);
		expect(button.props.held).toBe(false);
		expect(button.props['aria-disabled']).toBeUndefined();
		expect(glyphs(walk(button.props.children))).toEqual(['mic']);
		expect(text(renderToStaticMarkup(button))).toBe('Mute microphone');
		click(button);
		expect(view.onCommand).toHaveBeenCalledWith('mute');
	});

	it('needs you: the bars and the state word in amber', () => {
		const view = strip(live({ phase: 'needs' }));
		expect(wordOf(view)).toBe('Needs you');
		expect(view.byClass(s.word)!.props['data-amber']).toBe(true);
		expect(barsOf(view).props.tone).toBe('amber');
		expect(strip(live()).byClass(s.word)!.props['data-amber']).toBeUndefined();
	});

	it('needs you while muted: a waiting card wins over Muted — amber word and bars; the microphone stays pressed and the line dimmed', () => {
		const view = strip(live({ phase: 'needs', muted: true, line: 'Start the task?' }));
		expect(wordOf(view)).toBe('Needs you');
		expect(view.byClass(s.word)!.props['data-amber']).toBe(true);
		expect(barsOf(view).props.tone).toBe('amber');
		const button = mic(view);
		expect(button.props['aria-pressed']).toBe(true);
		expect(button.props.held).toBe(true);
		expect(glyphs(walk(button.props.children))).toEqual(['mic-muted']);
		expect(text(renderToStaticMarkup(button))).toBe('Unmute microphone');
		expect(lineOf(view)!.props['data-dim']).toBe(true);
		click(button);
		expect(view.onCommand).toHaveBeenCalledWith('mute');
	});

	it('muted in every phase but connecting and needs you: the word Muted and flat bars', () => {
		for (const phase of ['listening', 'working', 'speaking'] as const) {
			const view = strip(live({ phase, muted: true }));
			expect(wordOf(view), phase).toBe('Muted');
			expect(barsOf(view).props.tone, phase).toBe('still');
			expect(view.byClass(s.word)!.props['data-amber'], phase).toBeUndefined();
		}
	});

	it('the footer: the microphone and `End` at the right end, hint `End · <key>`; the row sets the size and its controls none (rule 16)', () => {
		const view = strip(live(), { shortcut: '⌃⌥⌘Space' });
		const row = footer(view)!;
		expect(row.props['data-size']).toBeTruthy();
		const buttons = walk(row.props.children).filter((element) => element.type === Button);
		expect(buttons).toEqual([mic(view), end(view)]);
		for (const button of buttons) expect(button.props.size).toBeUndefined();
		expect(end(view).props.children).toBe('End');
		expect(end(view).props.title).toBe('End · ⌃⌥⌘Space');
		click(end(view));
		expect(view.onCommand).toHaveBeenLastCalledWith('end');
		expect(strip(live()).html).not.toContain('·');
	});

	it('the body has no `Esc` of its own: the popover shell has it (rule 14)', () => {
		for (const state of [live(), problem('connection')])
			expect(strip(state).of(PopupClose)).toEqual([]);
	});

	it('is a polite status while live', () => {
		const view = strip(live());
		expect(root(view).props.role).toBe('status');
		expect(root(view).props['aria-live']).toBe('polite');
	});

	it('reads in English and Ukrainian through the catalog (rule 8)', () => {
		const uk = strip(live(), { locale: 'uk' });
		expect(wordOf(uk)).toBe(t('uk', 'Listening'));
		expect(text(renderToStaticMarkup(mic(uk)))).toBe(t('uk', 'Mute microphone'));
		expect(end(uk).props.children).toBe(t('uk', 'End (voice)'));
		expect(text(renderToStaticMarkup(mic(strip(live({ muted: true }), { locale: 'uk' }))))).toBe(
			t('uk', 'Unmute microphone')
		);
		for (const phase of ['connecting', 'working', 'speaking', 'needs'] as const)
			expect(wordOf(strip(live({ phase }), { locale: 'uk' })), phase).not.toBe(
				wordOf(strip(live({ phase })))
			);
	});

	it('the header’s name: the helmet in its circle and `Voice`', () => {
		const html = renderToStaticMarkup(<VoiceTitle locale="en" />);
		expect(text(html)).toBe('Voice');
		expect(glyphs(walk(VoiceTitle({ locale: 'en' }) as ReactNode))).toEqual(['helmet']);
		expect(text(renderToStaticMarkup(<VoiceTitle locale="uk" />))).toBe(t('uk', 'Voice'));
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
		it(`${row.problem}: its text, ${row.action ?? 'no action'}; no state, no microphone, no footer`, () => {
			const view = strip(problem(row.problem, row.problem === 'limit' ? 3600 : null));
			const body = text(renderToStaticMarkup(<>{view.byClass(s.problem)!.props.children}</>));
			if (typeof row.text === 'string') expect(body).toBe(row.text);
			else expect(body).toMatch(row.text);
			expect(
				voiceProblemText('en', problem(row.problem, row.problem === 'limit' ? 3600 : null))
			).toBe(body);
			expect(root(view).props.role).toBe('alert');
			const buttons = view.of(Button);
			expect(buttons.map((button) => button.props.children)).toEqual(
				row.action ? [row.action] : []
			);
			if (row.action) {
				click(buttons[0]!);
				expect(view.onCommand).toHaveBeenLastCalledWith('fix');
			}
			expect(footer(view)).toBeUndefined();
			expect(view.of(VoiceBars)).toEqual([]);
			expect(glyphs(view.elements)).not.toContain('mic');
			expect(text(view.html)).not.toContain('End');
		});

	it("each problem shows the problem's glyph in its tone", () => {
		// spec/voice#voice-problems: «amber warning for the microphone, the sign-in and an account without voice; an hourglass for the
		// limit; a red error for a lost connection».
		const seen = table.map((row) => {
			const slot = strip(problem(row.problem, 60)).byClass(s.problemGlyph)!;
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

	it('the action stands under the text in a row that sets its size', () => {
		const view = strip(problem('connection'));
		const row = view.byClass(s.problemAction)!;
		expect(row.props['data-size']).toBeTruthy();
		expect(walk(row.props.children).filter((element) => element.type === Button)).toHaveLength(1);
		expect(view.of(Button)[0]!.props.size).toBeUndefined();
	});

	it('the limit without a reset time still names the limit', () => {
		expect(text(strip(problem('limit')).html)).toContain('Voice limit reached');
	});

	it('reads the problems in Ukrainian', () => {
		const view = strip(problem('signIn'), { locale: 'uk' });
		expect(text(view.html)).toContain(
			t('uk', '{agent} sign-in needed').replace('{agent}', 'Codex')
		);
		expect(view.of(Button)[0]!.props.children).toBe(
			t('uk', 'Sign in to {agent}…').replace('{agent}', 'Codex')
		);
	});
});

describe('cards (spec/voice#voice-cards)', () => {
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
					glyph: glyphs(all)[0],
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
		expect(card!.root.props['data-waiting']).toBeUndefined();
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
		expect(card!.buttons.map((button) => button.props.appearance)).toEqual(['neutral', 'primary']);
		expect(card!.root.props['data-waiting']).toBe(true);
		expect(card!.root.props.role).toBe('group');
		expect(card!.root.props['aria-label']).toBe('New task');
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
		expect(body).toContain('13 → 14');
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
		click(card!.buttons[0]!);
		expect(view.onCard).toHaveBeenLastCalledWith('p', 'cancel');
		click(card!.buttons[1]!);
		expect(view.onCard).toHaveBeenLastCalledWith('p', 'apply');
	});

	it('a glyph per card', () => {
		const view = strip(
			live({
				cards: [
					{ id: 's', chat: 'c1', kind: 'sent', task: { projectId: 'p1', id: 't1' }, title: 'x' },
					chat('a', taskCard('started')),
					chat('o', { type: 'note', id: 'x', note: 'n1', title: 'n', project: null }),
					chat('g', settingCard('done')),
				],
			})
		);
		expect(cards(view).map((card) => card.glyph)).toEqual([
			'send',
			'task-new',
			'note',
			'search-setting',
		]);
	});

	it('stand under the line in the order main gives — newest first — and only a consent card has the waiting look', () => {
		const view = strip(
			live({
				phase: 'needs',
				line: 'One moment.',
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
		const html = view.html;
		expect(html.indexOf('One moment.')).toBeLessThan(html.indexOf('Task created'));
		expect(html.indexOf('Task created')).toBeLessThan(html.indexOf('New task'));
		expect(html.indexOf('New task')).toBeLessThan(html.indexOf('Setting changed'));
		expect(html.indexOf('Setting changed')).toBeLessThan(html.indexOf('Mute microphone'));
	});

	it('read in Ukrainian', () => {
		const uk = cards(
			strip(live({ cards: [chat('n', taskCard('proposed'))] }), { locale: 'uk' })
		)[0]!;
		expect(text(uk.html)).toContain(t('uk', 'New task'));
		expect(labels(uk)).toEqual([t('uk', 'Decline'), t('uk', 'Start')]);
	});

	it('a popover without cards has no card stack', () => {
		expect(strip(live()).byClass(s.cards)).toBeUndefined();
	});
});

describe('the tile (spec/voice#voice-tile)', () => {
	type Look = ReturnType<typeof voiceTileLook>;
	/** spec/voice#voice-tile's table: the face, the dot, the held fill and the hint's state word. */
	const table: { name: string; state: VoiceState; face: string; look: Look }[] = [
		{
			name: 'no session',
			state: { kind: 'off' },
			face: 'mic',
			look: { dot: null, held: false, word: null },
		},
		{
			name: 'connecting',
			state: live({ phase: 'connecting' }),
			face: 'spinner',
			look: { dot: null, held: false, word: 'Connecting…' },
		},
		{
			name: 'working',
			state: live({ phase: 'working' }),
			face: 'spinner',
			look: { dot: null, held: false, word: 'Working' },
		},
		{
			name: 'listening',
			state: live(),
			face: 'bars accent input',
			look: { dot: null, held: false, word: 'Listening' },
		},
		{
			name: 'speaking',
			state: live({ phase: 'speaking' }),
			face: 'bars fg output',
			look: { dot: null, held: false, word: 'Speaking' },
		},
		{
			name: 'needs you',
			state: live({ phase: 'needs' }),
			face: 'bars amber input',
			look: { dot: 'var(--amber)', held: false, word: 'Needs you' },
		},
		{
			name: 'a card not yet seen',
			state: live({ unseen: true }),
			face: 'bars accent input',
			look: { dot: 'var(--accent)', held: false, word: 'Listening' },
		},
		{
			name: 'needs you with a card not yet seen: amber wins',
			state: live({ phase: 'needs', unseen: true }),
			face: 'bars amber input',
			look: { dot: 'var(--amber)', held: false, word: 'Needs you' },
		},
		{
			name: 'muted',
			state: live({ muted: true, unseen: true }),
			face: 'mic-muted',
			look: { dot: null, held: true, word: 'Muted' },
		},
		{
			name: 'muted while speaking',
			state: live({ phase: 'speaking', muted: true }),
			face: 'mic-muted',
			look: { dot: null, held: true, word: 'Muted' },
		},
		{
			name: 'muted while working',
			state: live({ phase: 'working', muted: true }),
			face: 'mic-muted',
			look: { dot: null, held: true, word: 'Muted' },
		},
		{
			name: 'needs you while muted: the waiting card wins over Muted',
			state: live({ phase: 'needs', muted: true }),
			face: 'bars amber input',
			look: { dot: 'var(--amber)', held: false, word: 'Needs you' },
		},
		{
			name: 'needs you while muted with a card not yet seen: amber',
			state: live({ phase: 'needs', muted: true, unseen: true }),
			face: 'bars amber input',
			look: { dot: 'var(--amber)', held: false, word: 'Needs you' },
		},
		{
			name: 'a problem not yet seen',
			state: problem('connection'),
			face: 'mic',
			look: { dot: 'var(--amber)', held: false, word: null },
		},
		{
			name: 'a problem seen',
			state: problem('connection', null, true),
			face: 'mic',
			look: { dot: null, held: false, word: null },
		},
	];
	const face = (state: VoiceState): string => {
		const element = VoiceTileFace({ state }) as El;
		if (element.type === Glyph) return element.props.name as string;
		if (element.type === VoiceBars)
			return `bars ${element.props.tone as string} ${element.props.source as string}`;
		if (walk(element).some((item) => item.type === Spinner)) return 'spinner';
		return 'unknown';
	};
	for (const row of table)
		it(`${row.name}: ${row.face}, dot ${row.look.dot ?? 'none'}${row.look.held ? ', held' : ''}`, () => {
			expect(face(row.state)).toBe(row.face);
			expect(voiceTileLook('en', row.state)).toEqual(row.look);
		});

	it('the face is 18 px: the glyphs, the spinner and the bars', () => {
		for (const state of [{ kind: 'off' } as const, live({ muted: true })])
			expect((VoiceTileFace({ state }) as El).props.size).toBe(18);
		const spinner = walk(VoiceTileFace({ state: live({ phase: 'working' }) }) as El).find(
			(item) => item.type === Spinner
		)!;
		expect(spinner.props.size).toBe(18);
		expect((VoiceTileFace({ state: live() }) as El).props.size).toBe('tile');
	});

	it('the hint’s state word reads in Ukrainian', () => {
		expect(voiceTileLook('uk', live({ phase: 'speaking' })).word).toBe(t('uk', 'Speaking'));
		expect(voiceTileLook('uk', live({ muted: true })).word).toBe(t('uk', 'Muted (microphone)'));
	});

	it('the bars pass the level subscription on', () => {
		const subscribe = vi.fn(() => () => {});
		expect((VoiceTileFace({ state: live(), subscribe }) as El).props.subscribe).toBe(subscribe);
	});
});

describe('the level bars (spec/voice#voice-tile, #voice-strip)', () => {
	it('five bars at rest height, with their size and tone for CSS', () => {
		for (const [size, rest] of [
			['tile', 4],
			['sample', 3],
			['popover', 4],
		] as const) {
			const html = renderToStaticMarkup(<VoiceBars size={size} tone="accent" source="input" />);
			expect(html.match(/<i /g)).toHaveLength(5);
			expect(html).toContain(`data-size="${size}"`);
			expect(html).toContain('data-tone="accent"');
			expect(html).toContain(`height:${rest}px`);
			expect(html).toContain('aria-hidden="true"');
		}
	});
});

describe('the circle on the screen (spec/voice#voice-strip-background)', () => {
	const circle = (
		state: VoiceState,
		extra: { open?: boolean; dragging?: boolean; locale?: Locale } = {}
	) => {
		const tree = VoiceCircle({
			locale: extra.locale ?? 'en',
			state,
			open: extra.open ?? false,
			dragging: extra.dragging ?? false,
		}) as El;
		const button = walk(tree).find((element) => element.type === IconButton)!;
		return { tree, button };
	};
	it('is the tile on a glass circle: the same face, dot and held fill; its name carries the state', () => {
		const needs = circle(live({ phase: 'needs' }));
		expect(needs.tree.props.className).toBe(s.circle);
		expect(needs.button.props.size).toBe('xl');
		expect(needs.button.props.dot).toBe('var(--amber)');
		expect(needs.button.props.held).toBe(false);
		expect(needs.button.props.label).toBe('Talk to Brigadir · Needs you');
		expect((needs.button.props.children as El).type).toBe(VoiceTileFace);
		const muted = circle(live({ muted: true }));
		expect(muted.button.props.held).toBe(true);
		expect(muted.button.props.dot).toBeNull();
		const mutedNeeds = circle(live({ phase: 'needs', muted: true }));
		expect(mutedNeeds.button.props.held).toBe(false);
		expect(mutedNeeds.button.props.dot).toBe('var(--amber)');
		expect(mutedNeeds.button.props.label).toBe('Talk to Brigadir · Needs you');
		const seen = circle(problem('limit', 60, true));
		expect(seen.button.props.label).toBe('Talk to Brigadir');
		expect(seen.button.props.dot).toBeNull();
		expect(circle(problem('limit')).button.props.dot).toBe('var(--amber)');
		expect(circle(live(), { locale: 'uk' }).button.props.label).toBe(
			`${t('uk', 'Talk to Brigadir')} · ${t('uk', 'Listening')}`
		);
	});
	it('pressed while its popover is open; dragged, it says so for the closed hand', () => {
		const closed = circle(live());
		expect(closed.button.props['aria-expanded']).toBe(false);
		expect(closed.button.props['aria-haspopup']).toBe('dialog');
		expect(closed.button.props.opensPopover).toBe(true);
		expect(closed.tree.props['data-dragging']).toBeUndefined();
		expect(circle(live(), { open: true }).button.props['aria-expanded']).toBe(true);
		expect(circle(live(), { dragging: true }).tree.props['data-dragging']).toBe(true);
	});
});
