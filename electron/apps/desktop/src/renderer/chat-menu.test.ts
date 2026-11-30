import type { MouseEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { chatLogLinkClick, openChatMenu } from './chat-menu';

const opened: string[] = [],
	copied: string[] = [];
let action: string | null = null;
let shown: unknown = null;
vi.stubGlobal('window', {
	brigadir: {
		openWebLink: async (url: string) => void opened.push(url),
		copyText: async (text: string) => void copied.push(text),
		chatMenu: async (state: unknown) => ((shown = state), action),
	},
});
vi.stubGlobal('getSelection', () => null);

/** A node inside a `role="log"` that is (or sits in) an anchor with `href`, or no anchor at all. */
const node = (href: string | null) => {
	const anchor = href === null ? null : { getAttribute: () => href };
	return {
		closest: (selector: string) =>
			selector === 'a' ? anchor : selector === '[role="log"]' ? {} : null,
	};
};
const event = (target: unknown, prevented = false) => {
	const fake = {
		target,
		defaultPrevented: prevented,
		nativeEvent: { defaultPrevented: prevented },
		preventDefault: () => {
			fake.defaultPrevented = true;
		},
	};
	return fake;
};

afterEach(() => {
	opened.length = 0;
	copied.length = 0;
	action = shown = null;
});

describe('spec/chat#web-links a log without a task', () => {
	it('opens an http(s) link in the system browser and never lets the window navigate', () => {
		const click = event(node('https://api.slack.com/apps'));
		chatLogLinkClick(click as unknown as MouseEvent);
		expect(click.defaultPrevented).toBe(true);
		expect(opened).toEqual(['https://api.slack.com/apps']);
	});
	it('blocks a link the system may not open without opening it', () => {
		const click = event(node('javascript:alert(1)'));
		chatLogLinkClick(click as unknown as MouseEvent);
		expect(click.defaultPrevented).toBe(true);
		expect(opened).toEqual([]);
	});
	it('leaves a click a link already handled (WebLink) and a click off a link alone', () => {
		chatLogLinkClick(event(node('https://a.example'), true) as unknown as MouseEvent);
		const plain = event(node(null));
		chatLogLinkClick(plain as unknown as MouseEvent);
		expect(plain.defaultPrevented).toBe(false);
		expect(opened).toEqual([]);
	});
});

describe('spec/chat#context-menu a log without a task', () => {
	const menu = async (href: string, chosen: string) => {
		action = chosen;
		await openChatMenu(
			event(node(href)) as unknown as MouseEvent,
			null,
			() => null,
			() => {}
		);
	};
	it('shows a web link, even for a GitHub PR address, and copies it', async () => {
		await menu('https://github.com/o/r/pull/1', 'copy-link');
		expect(shown).toMatchObject({ link: 'web', image: false });
		expect(copied).toEqual(['https://github.com/o/r/pull/1']);
	});
	it('opens the link in the system browser', async () => {
		await menu('https://docs.slack.dev/', 'open-link');
		expect(opened).toEqual(['https://docs.slack.dev/']);
	});
});
