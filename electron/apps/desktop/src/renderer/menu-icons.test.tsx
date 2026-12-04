import { menuIconNames } from '@brigadir/core';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { menuIconSvgs } from './menu-icons';

const escape = (value: string) =>
	value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
/**
 * Vitest runs in node with no DOM library, so React draws into a stand-in: elements that keep their attributes and
 * children and print them as `innerHTML`. It holds only what `menuIconSvgs` and react-dom's client renderer touch.
 */
class FakeElement {
	readonly nodeType = 1;
	readonly children: FakeElement[] = [];
	private readonly attributes = new Map<string, string>();
	private text = '';
	constructor(
		readonly ownerDocument: unknown,
		readonly tagName: string,
		readonly namespaceURI: string
	) {}
	get nodeName() {
		return this.tagName;
	}
	get textContent() {
		return this.text;
	}
	set textContent(text: string) {
		this.children.length = 0;
		this.text = text;
	}
	get innerHTML(): string {
		return escape(this.text) + this.children.map((child) => child.outerHTML).join('');
	}
	get outerHTML(): string {
		const attributes = [...this.attributes]
			.map(([name, value]) => ` ${name}="${escape(value)}"`)
			.join('');
		return `<${this.tagName}${attributes}>${this.innerHTML}</${this.tagName}>`;
	}
	setAttribute(name: string, value: string) {
		this.attributes.set(name, String(value));
	}
	setAttributeNS(_namespace: string, name: string, value: string) {
		this.setAttribute(name, value);
	}
	removeAttribute(name: string) {
		this.attributes.delete(name);
	}
	appendChild(child: FakeElement) {
		this.children.push(child);
		return child;
	}
	insertBefore(child: FakeElement, before: FakeElement) {
		this.children.splice(this.children.indexOf(before), 0, child);
		return child;
	}
	removeChild(child: FakeElement) {
		this.children.splice(this.children.indexOf(child), 1);
		return child;
	}
	addEventListener() {}
	removeEventListener() {}
}
const fakeDocument = () => {
	const document: Record<string, unknown> = {
		nodeType: 9,
		activeElement: null,
		createElement: (tag: string) => new FakeElement(document, tag, 'http://www.w3.org/1999/xhtml'),
		createElementNS: (namespace: string, tag: string) => new FakeElement(document, tag, namespace),
		addEventListener() {},
		removeEventListener() {},
	};
	document.defaultView = { document, HTMLIFrameElement: class {} };
	return document;
};
beforeAll(() => {
	const document = fakeDocument();
	vi.stubGlobal('document', document);
	vi.stubGlobal('window', document.defaultView);
});
// React's development build reads `window.event` in a task it schedules after a commit; let that task run first.
afterAll(async () => {
	await new Promise((resolve) => setImmediate(resolve));
	vi.unstubAllGlobals();
});

/** The names whose image fails a check, so a failure says which glyphs broke. */
const failing = (check: (svg: string) => boolean) =>
	[...menuIconSvgs()].filter(([, svg]) => !check(svg)).map(([name]) => name);

// spec/search-menus-and-commands#menu-glyphs: one glyph that fails to draw leaves every native menu without icons.
it('draws every glyph a native menu names, the one that uses a hook included', () => {
	const svgs = menuIconSvgs();
	expect(svgs.size).toBe(new Set(menuIconNames).size);
	expect(menuIconNames.filter((name) => !svgs.has(name))).toEqual([]);
	expect(svgs.has('helmet-chat')).toBe(true);
});
it('makes each glyph a standalone image with a drawing inside', () => {
	expect(failing((svg) => svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'))).toEqual([]);
	expect(
		failing((svg) => /<(path|rect|circle|ellipse|line|polyline|polygon|use)\b/.test(svg))
	).toEqual([]);
});
it('leaves no colour that only the page can resolve', () => {
	expect(failing((svg) => !svg.includes('currentColor') && !svg.includes('var('))).toEqual([]);
});
it('keeps the mask of helmet-chat pointing at its own mask element', () => {
	const svg = menuIconSvgs().get('helmet-chat') ?? '',
		id = /\bmask="url\(#([^)"]+)\)"/.exec(svg)?.[1];
	expect(id).toBeTruthy();
	expect(svg).toMatch(new RegExp(`<mask\\b[^>]*\\bid="${id}"`));
});
