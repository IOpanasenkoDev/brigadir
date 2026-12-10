import { codeWordAt } from '@brigadir/core';
import { markRanges } from './code-highlight';
import { primaryKey } from './ui/primary-key';
/**
 * spec/editor-code-intelligence#diff-cmd-click: ⌘ (Ctrl) over a name on the new side of a diff underlines it and turns the
 * pointer into a hand, as the editor does. A CSS custom highlight (`::highlight(diff-definition)`) paints the name, so rows
 * neither move nor re-render; one pointer means one painted name for the whole window.
 */
const NAME = 'diff-definition';
type Spot = {
	cell: HTMLElement;
	x: number;
	y: number;
	line: number;
	text: string;
	language: string | null;
};
let spot: Spot | null = null,
	painted: { cell: HTMLElement; key: string } | null = null,
	listening = false;
/** The UTF-16 column (1-based) under the point within the cell's code line, or null outside it. */
export function diffColumn(cell: HTMLElement, x: number, y: number) {
	const text = cell.querySelector<HTMLElement>('[data-code-line]');
	const caret = document.caretPositionFromPoint?.(x, y);
	if (!text || !caret || !text.contains(caret.offsetNode)) return null;
	const range = document.createRange();
	range.setStart(text, 0);
	range.setEnd(caret.offsetNode, caret.offset);
	return range.toString().length + 1;
}
export function clearDefinitionLink() {
	if (!painted) return;
	painted.cell.style.cursor = '';
	painted = null;
	if (typeof CSS !== 'undefined') CSS.highlights?.delete(NAME);
}
function paint() {
	if (!spot || !spot.cell.isConnected) return clearDefinitionLink();
	const column = diffColumn(spot.cell, spot.x, spot.y);
	const word = column === null ? null : codeWordAt(spot.text, column - 1, spot.language);
	if (!word) return clearDefinitionLink();
	const key = `${spot.line}:${word.from}:${word.to}`;
	if (painted?.cell === spot.cell && painted.key === key) return;
	clearDefinitionLink();
	const ranges = markRanges(spot.cell, [{ side: 'new', line: spot.line, ...word }]);
	if (!ranges.length) return;
	if (typeof CSS !== 'undefined') CSS.highlights?.set(NAME, new Highlight(...ranges));
	spot.cell.style.cursor = 'pointer';
	painted = { cell: spot.cell, key };
}
function listen() {
	if (listening) return;
	listening = true;
	const key = (event: KeyboardEvent) => {
		if (event.key !== 'Meta' && event.key !== 'Control') return;
		if (primaryKey(event)) paint();
		else clearDefinitionLink();
	};
	window.addEventListener('keydown', key);
	window.addEventListener('keyup', key);
	window.addEventListener('blur', clearDefinitionLink);
	// Scrolling moves other text under a still pointer; the next move paints again.
	window.addEventListener('scroll', clearDefinitionLink, true);
}
/** `onMouseMove` of a new-side code line that can go to a definition. */
export function hoverDefinitionLink(
	event: {
		clientX: number;
		clientY: number;
		currentTarget: HTMLElement;
		metaKey: boolean;
		ctrlKey: boolean;
	},
	line: number,
	text: string,
	language: string | null
) {
	listen();
	spot = { cell: event.currentTarget, x: event.clientX, y: event.clientY, line, text, language };
	if (primaryKey(event)) paint();
	else clearDefinitionLink();
}
/** `onMouseLeave` of that line. */
export function leaveDefinitionLink(cell: HTMLElement) {
	if (spot?.cell === cell) spot = null;
	if (painted?.cell === cell) clearDefinitionLink();
}
