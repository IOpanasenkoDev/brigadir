import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VoicePanelLayout, VoiceScreenPlace } from '@brigadir/core';

/** Just enough of Electron for the panel on the screen: displays with work areas, and a window that records its bounds and what it is sent. */
const electron = vi.hoisted(() => {
	type Listener = (...args: unknown[]) => unknown;
	type Rect = { x: number; y: number; width: number; height: number };
	type Display = { id: number; workArea: Rect };
	const state = {
		displays: [] as Display[],
		cursor: { x: 0, y: 0 },
		windows: [] as FakeWindow[],
	};
	const inside = (point: { x: number; y: number }, area: Rect) =>
		point.x >= area.x &&
		point.x < area.x + area.width &&
		point.y >= area.y &&
		point.y < area.y + area.height;
	class FakeWindow {
		destroyed = false;
		visible = false;
		bounds: Rect | null = null;
		sent: [string, unknown][] = [];
		events = new Map<string, Listener>();
		webContents = {
			handlers: new Map<string, Listener>(),
			session: { setPermissionRequestHandler: (_: Listener) => {} },
			setWindowOpenHandler: (_: Listener) => {},
			on: (event: string, listener: Listener) => this.webContents.handlers.set(event, listener),
			send: (channel: string, value: unknown) => this.sent.push([channel, value]),
		};
		constructor(public options: Record<string, unknown>) {
			state.windows.push(this);
		}
		setAlwaysOnTop() {}
		setVisibleOnAllWorkspaces() {}
		on(event: string, listener: Listener) {
			this.events.set(event, listener);
		}
		loadURL() {
			return Promise.resolve();
		}
		loadFile() {
			return Promise.resolve();
		}
		isDestroyed() {
			return this.destroyed;
		}
		isVisible() {
			return this.visible;
		}
		showInactive() {
			this.visible = true;
		}
		hide() {
			this.visible = false;
		}
		destroy() {
			this.destroyed = true;
		}
		setBounds(bounds: Rect) {
			this.bounds = bounds;
		}
		/** The page loaded: the panel sends its first layout and shows. */
		load() {
			this.webContents.handlers.get('did-finish-load')?.();
		}
		layouts() {
			return this.sent
				.filter(([channel]) => channel === 'voice:panel-layout')
				.map(([, value]) => value as VoicePanelLayout);
		}
	}
	return {
		state,
		module: {
			BrowserWindow: FakeWindow,
			screen: {
				getCursorScreenPoint: () => state.cursor,
				getDisplayNearestPoint: (point: { x: number; y: number }) =>
					state.displays.find((display) => inside(point, display.workArea)) ?? state.displays[0]!,
			},
		},
	};
});
vi.mock('electron', () => electron.module);

import { VoicePanel, popoverBox } from './voice-panel';

const primary = { id: 1, workArea: { x: 0, y: 25, width: 1440, height: 875 } },
	secondary = { id: 69733632, workArea: { x: 1440, y: 0, width: 1920, height: 1080 } };
type Fake = (typeof electron.state.windows)[number];

function panel(places: Record<string, VoiceScreenPlace> = {}) {
	const kept: [string, VoiceScreenPlace][] = [];
	const voice = new VoicePanel({
		preload: '/app/preload/voice-panel.cjs',
		page: { url: 'http://localhost:5173/voice-panel.html' },
		entry: 'http://localhost:5173/voice-panel.html',
		development: true,
		addClient: () => () => {},
		places: () => places,
		keep: (display, place) => kept.push([display, place]),
	});
	const window = () => electron.state.windows.at(-1) as Fake;
	/** The circle's centre on the screen, from the window's bounds and the layout the page was sent. */
	const centre = () => {
		const win = window(),
			layout = win.layouts().at(-1)!;
		return { x: win.bounds!.x + layout.circle.x + 22, y: win.bounds!.y + layout.circle.y + 22 };
	};
	return { voice, kept, window, centre };
}

beforeEach(() => {
	electron.state.displays = [primary, secondary];
	electron.state.cursor = { x: 700, y: 400 };
	electron.state.windows = [];
});

describe('popoverBox (spec/voice#voice-strip-background)', () => {
	const area = { x: 0, y: 25, width: 1440, height: 875 },
		size = { width: 340, height: 220 };
	it('over the circle when there is room above it, centred on it', () => {
		const box = popoverBox({ x: 720, y: 600 }, size, area);
		expect(box).toEqual({ x: 550, y: 600 - 22 - 8 - 220, width: 340, height: 220, side: 'top' });
	});
	it('under the circle when there is no room above it', () => {
		const box = popoverBox({ x: 720, y: 80 }, size, area);
		expect(box).toMatchObject({ y: 80 + 22 + 8, side: 'bottom' });
	});
	it('kept inside the work area at its sides', () => {
		expect(popoverBox({ x: 30, y: 600 }, size, area).x).toBe(0);
		expect(popoverBox({ x: 1430, y: 600 }, size, area).x).toBe(1440 - 340);
	});
	it('with room neither above nor below: on the side with more room, kept inside the work area', () => {
		const tall = { width: 340, height: 700 };
		const high = popoverBox({ x: 720, y: 300 }, tall, area),
			low = popoverBox({ x: 720, y: 700 }, tall, area);
		expect(high.side).toBe('bottom');
		expect(low.side).toBe('top');
		for (const box of [high, low]) {
			expect(box.y).toBeGreaterThanOrEqual(area.y);
			expect(box.y + box.height).toBeLessThanOrEqual(area.y + area.height);
		}
	});
});

describe('the circle on the screen (spec/voice#voice-strip-background)', () => {
	it('a display with no kept place: centred, 24 px over the bottom of the work area of the display with the pointer', () => {
		const test = panel();
		test.voice.show();
		test.window().load();
		expect(test.window().visible).toBe(true);
		expect(test.window().options).toMatchObject({
			focusable: false,
			skipTaskbar: true,
			alwaysOnTop: true,
		});
		expect(test.centre()).toEqual({ x: 720, y: 25 + 875 - 24 - 22 });
		expect(test.window().layouts().at(-1)).toMatchObject({ popover: null, fresh: true });

		electron.state.cursor = { x: 2000, y: 500 };
		const other = panel();
		other.voice.show();
		other.window().load();
		expect(other.centre()).toEqual({ x: 1440 + 960, y: 1080 - 24 - 22 });
	});
	it('a kept place is the circle’s centre as fractions of that display’s work area', () => {
		const test = panel({ '1': { x: 0.25, y: 0.4 }, '69733632': { x: 0.9, y: 0.1 } });
		test.voice.show();
		test.window().load();
		expect(test.centre()).toEqual({ x: 360, y: 25 + 350 });
	});
	it('a kept place at the very edge keeps the circle whole inside the work area', () => {
		const test = panel({ '1': { x: 1, y: 0 } });
		test.voice.show();
		test.window().load();
		expect(test.centre()).toEqual({ x: 1440 - 22, y: 25 + 22 });
	});
	it('a drop keeps the place for that display, as fractions of its work area', () => {
		const test = panel();
		test.voice.show();
		test.window().load();
		test.voice.drag('move', -360, -200);
		expect(test.kept).toEqual([]);
		expect(test.centre()).toEqual({ x: 360, y: 854 - 200 });
		test.voice.drag('end', -360, -414.5);
		expect(test.kept).toEqual([['1', { x: 0.25, y: (854 - 414.5 - 25) / 875 }]]);
		const [, place] = test.kept[0]!;
		expect(place.x).toBeGreaterThanOrEqual(0);
		expect(place.y).toBeLessThanOrEqual(1);
	});
	it('a drag past the edge stops at it, and the kept fractions stay within 0…1', () => {
		const test = panel();
		test.voice.show();
		test.window().load();
		test.voice.drag('end', -5000, 5000);
		const [[display, place]] = test.kept as [[string, VoiceScreenPlace]];
		expect(display).toBe('1');
		expect(test.centre()).toEqual({ x: 22, y: 25 + 875 - 22 });
		expect(place.x).toBeCloseTo(22 / 1440);
		expect(place.y).toBeCloseTo((875 - 22) / 875);
	});
	it('dragged onto another display, the place is kept for that one', () => {
		const test = panel();
		test.voice.show();
		test.window().load();
		test.voice.drag('end', 1680, -300);
		expect(test.kept.map(([display]) => display)).toEqual(['69733632']);
		expect(test.kept[0]![1]).toEqual({ x: (720 + 1680 - 1440) / 1920, y: (854 - 300) / 1080 });
	});
	it('a second drag starts from where the first one dropped the circle', () => {
		const test = panel();
		test.voice.show();
		test.window().load();
		test.voice.drag('end', -100, 0);
		test.voice.drag('move', -100, 0);
		expect(test.centre()).toEqual({ x: 520, y: 854 });
	});
	it('the open popover goes over the circle and the window grows to hold both; a drag closes it', () => {
		const test = panel();
		test.voice.show();
		test.window().load();
		test.voice.setPopover({ width: 339.4, height: 219.2 });
		const layout = test.window().layouts().at(-1)!;
		expect(layout.popover).toMatchObject({ side: 'top' });
		expect(layout.fresh).toBe(false);
		const bounds = test.window().bounds!;
		expect(bounds.width).toBeGreaterThanOrEqual(340);
		expect(bounds.height).toBeGreaterThanOrEqual(44 + 8 + 220);
		test.voice.drag('move', 10, 0);
		expect(test.window().layouts().at(-1)!.popover).toBeNull();
	});
	it('shown again, the panel starts fresh at the kept or default place', () => {
		const test = panel();
		test.voice.show();
		test.window().load();
		test.voice.setPopover({ width: 340, height: 220 });
		test.voice.hide();
		expect(test.window().visible).toBe(false);
		test.voice.show();
		expect(test.window().visible).toBe(true);
		expect(test.window().layouts().at(-1)).toMatchObject({ popover: null, fresh: true });
		expect(test.centre()).toEqual({ x: 720, y: 854 });
	});
});
