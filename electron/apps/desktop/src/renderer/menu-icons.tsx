import { menuIconNames, type MenuIconImages } from '@brigadir/core';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Glyph, type GlyphName } from './ui/Glyph';

/** Every icon a native menu names is one of our glyphs (spec/search-menus-and-commands#menu-glyphs); this assignment fails to compile otherwise. */
const names: readonly GlyphName[] = menuIconNames;
/**
 * Each glyph's SVG as a standalone black image. React draws them off screen: a glyph may use hooks (`helmet-chat` takes its
 * mask id from `useId`), which static markup cannot run, and one glyph that fails would leave every menu without icons.
 * A token colour means nothing outside the page, so it becomes black like `currentColor` (macOS tints template images itself);
 * the backdrop a glyph cuts a badge out with (`--bgdot`) has nothing behind it here and is left unpainted.
 */
const token = /var\((--[\w-]+)(?:\s*,\s*(?:var\([^()]*\)|[^()]*))?\)/g;
export function menuIconSvgs(): Map<GlyphName, string> {
	const host = document.createElement('div'),
		root = createRoot(host);
	flushSync(() =>
		root.render(
			names.map((name) => (
				<span key={name}>
					<Glyph name={name} size={16} />
				</span>
			))
		)
	);
	const svgs = new Map(
		names.map((name, index) => [
			name,
			host.children[index]!.innerHTML.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"')
				.replaceAll('currentColor', '#000')
				.replace(token, (_, variable: string) => (variable === '--bgdot' ? 'none' : '#000')),
		])
	);
	root.unmount();
	return svgs;
}
async function png(svg: string, size: number) {
	const image = new Image();
	image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	await image.decode();
	const canvas = document.createElement('canvas');
	canvas.width = canvas.height = size;
	canvas.getContext('2d')!.drawImage(image, 0, 0, size, size);
	return canvas.toDataURL('image/png');
}
/**
 * spec/search-menus-and-commands#menu-glyphs: the native menu takes no SVG, so the glyphs of every native menu go to main once, as black PNGs at 1× and 2×;
 * main makes them template images and macOS tints them for the theme and the highlighted row. Only macOS has template
 * images, so the other platforms draw nothing.
 */
export async function sendMenuIcons() {
	if (window.brigadir.chromePlatform !== 'darwin') return;
	const entries = await Promise.all(
		[...menuIconSvgs()].map(
			async ([name, svg]) => [name, { x1: await png(svg, 16), x2: await png(svg, 32) }] as const
		)
	);
	await window.brigadir.setMenuIcons(Object.fromEntries(entries) as MenuIconImages);
}
