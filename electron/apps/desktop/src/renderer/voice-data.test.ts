import { describe, expect, it, vi } from 'vitest';
import type { VoiceState } from '@brigadir/core';

/** useVoiceAutoOpen is called as a plain function with a small hooks harness in place of React's: a ref that lasts and effects that run when their deps change. */
const hooks = vi.hoisted(() => ({
	refs: [] as { current: unknown }[],
	deps: [] as (readonly unknown[] | undefined)[],
	r: 0,
	e: 0,
}));
vi.mock('react', async (load) => {
	const react = await load<typeof import('react')>();
	const useRef = (initial: unknown) => {
		const index = hooks.r++;
		if (!(index in hooks.refs)) hooks.refs[index] = { current: initial };
		return hooks.refs[index];
	};
	const useEffect = (effect: () => unknown, deps?: readonly unknown[]) => {
		const index = hooks.e++,
			old = hooks.deps[index];
		hooks.deps[index] = deps;
		if (!old || !deps || deps.some((value, at) => !Object.is(value, old[at]))) effect();
	};
	return { ...react, useRef, useEffect };
});

import { useVoiceAutoOpen, voiceWaits } from './voice-data';

type Live = Extract<VoiceState, { kind: 'live' }>;
const live = (patch: Partial<Omit<Live, 'kind'>> = {}): VoiceState => ({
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
const problem = (seen = false): VoiceState => ({
	kind: 'problem',
	problem: 'connection',
	resetSeconds: null,
	seen,
});
const off: VoiceState = { kind: 'off' };

/** A component that uses the hook, rendered with each state in turn; what it was told to do with the popover. */
function popover(startOpens = true) {
	// Each component has its own hooks.
	hooks.refs = [];
	hooks.deps = [];
	const open = vi.fn();
	const render = (state: VoiceState) => {
		hooks.r = 0;
		hooks.e = 0;
		useVoiceAutoOpen(state, open, () => startOpens);
		return open.mock.calls.map(([value]) => value as boolean);
	};
	return { render, open };
}

describe('the popover opens by itself (spec/voice#voice-strip)', () => {
	it('when a consent card arrives', () => {
		const view = popover(false);
		view.render(live());
		expect(view.render(live({ phase: 'needs' }))).toEqual([true]);
		// Still waiting: no second open, so the person can close it.
		expect(view.render(live({ phase: 'needs', line: 'It waits for you.' }))).toEqual([true]);
		// Answered, and a new one comes.
		view.render(live());
		expect(view.render(live({ phase: 'needs' }))).toEqual([true, true]);
	});
	it('when a problem ends the session', () => {
		const view = popover(false);
		view.render(live());
		expect(view.render(problem())).toEqual([true]);
		expect(view.render(problem(true))).toEqual([true]);
	});
	it('not for a result card: that gives the tile its dot', () => {
		const view = popover(false);
		view.render(live());
		expect(view.render(live({ unseen: true, cards: [] }))).toEqual([]);
		expect(view.render(live({ phase: 'speaking', unseen: true }))).toEqual([]);
	});
	it('when a session starts while this window is in front, and only then', () => {
		const front = popover(true);
		front.render(off);
		expect(front.render(live({ phase: 'connecting' }))).toEqual([true]);
		expect(front.render(live())).toEqual([true]);
		const behind = popover(false);
		behind.render(off);
		expect(behind.render(live({ phase: 'connecting' }))).toEqual([]);
	});
	it('closes when voice is off, once', () => {
		const view = popover(false);
		view.render(live());
		expect(view.render(off)).toEqual([false]);
		expect(view.render(off)).toEqual([false]);
	});
	it('a first render with voice off does nothing', () => {
		expect(popover(true).render(off)).toEqual([]);
	});
});

describe('something waits for the person (spec/voice#voice-strip-background)', () => {
	it('a consent card, or a problem no popover has shown', () => {
		expect(voiceWaits(live({ phase: 'needs' }))).toBe(true);
		expect(voiceWaits(problem())).toBe(true);
		expect(voiceWaits(problem(true))).toBe(false);
		expect(voiceWaits(live({ unseen: true }))).toBe(false);
		expect(voiceWaits(live({ phase: 'speaking' }))).toBe(false);
		expect(voiceWaits(off)).toBe(false);
	});
});
