import { assert, test } from './_harness';
import type { GestureHandlers } from '../src/board/gestures';
import { GestureRecognizer } from '../src/board/gestures';
import { LONG_PRESS_MS } from '../src/constants';
import type { Coords } from '../src/types';

type Listener = (event: unknown) => void;

class FakeTarget {
  readonly listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    this.listeners.set(type, set.add(listener));
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  emit(type: string, event: unknown): void {
    for (const listener of [...(this.listeners.get(type) ?? [])]) listener(event);
  }
  get listenerCount(): number {
    return [...this.listeners.values()].reduce((sum, set) => sum + set.size, 0);
  }
}

/** Squares are 10 px wide; only the bottom two rows hold draggable pieces. */
function setup() {
  const log: string[] = [];
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; ms: number }>();
  const frames = new Map<number, () => void>();
  const win = {
    setTimeout: (fn: () => void, ms: number) => (timers.set(nextId, { fn, ms }), nextId++),
    clearTimeout: (id: number) => timers.delete(id),
    requestAnimationFrame: (fn: () => void) => (frames.set(nextId, fn), nextId++),
    cancelAnimationFrame: (id: number) => frames.delete(id),
  };
  const doc = Object.assign(new FakeTarget(), { defaultView: win });
  const captured = new Set<number>();
  const target = Object.assign(new FakeTarget(), {
    ownerDocument: doc,
    setPointerCapture: (id: number) => captured.add(id),
    hasPointerCapture: (id: number) => captured.has(id),
    releasePointerCapture: (id: number) => captured.delete(id),
  });
  const handlers: GestureHandlers = {
    squareAt: (x, y): Coords | null => (x >= 0 && y >= 0 && x < 80 && y < 80 ? [Math.floor(y / 10), Math.floor(x / 10)] : null),
    canDrag: ([row]) => row >= 6,
    onTap: (square, pointer) => log.push(`tap ${square} ${pointer}`),
    onDragStart: (from) => log.push(`drag ${from}`),
    onDragMove: (_x, _y, over) => log.push(`over ${over}`),
    onDragEnd: (from, to) => log.push(`drop ${from} ${to}`),
    onAnnotateMove: (from, to) => log.push(`annotate ${from} ${to}`),
    onAnnotateEnd: () => log.push('annotate end'),
    onHighlight: (square) => log.push(`highlight ${square}`),
    onArrow: (from, to) => log.push(`arrow ${from} ${to}`),
  };
  const recognizer = new GestureRecognizer(target as unknown as HTMLElement, handlers);
  const flush = (map: Map<number, unknown>, run: () => void): void => {
    run();
    map.clear();
  };
  return {
    recognizer, target, doc, log, timers, frames, captured,
    pointer(type: string, x: number, y: number, extra: Record<string, unknown> = {}): void {
      const event = {
        type, target, clientX: x, clientY: y, pointerId: 1, isPrimary: true, pointerType: 'mouse',
        button: 0, buttons: type === 'pointerup' ? 0 : 1, ...extra,
      };
      target.emit(type, event);
      if (type === 'pointerup') doc.emit(type, event);
    },
    touch(type: string): { prevented: boolean; stopped: boolean } {
      const result = { prevented: false, stopped: false };
      target.emit(type, {
        type, cancelable: true,
        preventDefault: () => (result.prevented = true),
        stopPropagation: () => (result.stopped = true),
      });
      return result;
    },
    runFrame: () => flush(frames, () => [...frames.values()].forEach((fn) => fn())),
    runTimers: () => flush(timers, () => [...timers.values()].forEach(({ fn }) => fn())),
  };
}

const RIGHT = { button: 2, buttons: 2 };
const TOUCH = { pointerType: 'touch' };

test('mouse click is a tap, even when it wobbles inside a square', () => {
  const t = setup();
  t.pointer('pointerdown', 5, 5);
  t.pointer('pointermove', 9, 9);
  t.pointer('pointerup', 9, 9);
  t.pointer('pointerdown', 5, 75);
  t.pointer('pointermove', 7, 75);
  t.pointer('pointerup', 7, 75);
  assert.deepEqual(t.log, ['tap 0,0 mouse', 'tap 7,0 mouse']);
  assert.equal(t.captured.size, 0);
});

test('pressing one square and releasing on another does nothing without a piece', () => {
  const t = setup();
  t.pointer('pointerdown', 5, 5);
  t.pointer('pointermove', 45, 5);
  t.pointer('pointerup', 45, 5);
  assert.deepEqual(t.log, []);
});

test('mouse drag reports at most one move per frame and drops on the final square', () => {
  const t = setup();
  t.pointer('pointerdown', 45, 65);
  t.pointer('pointermove', 45, 60);
  t.pointer('pointermove', 45, 55);
  t.pointer('pointermove', 45, 50);
  assert.equal(t.frames.size, 1);
  t.runFrame();
  t.pointer('pointermove', 45, 45);
  t.pointer('pointerup', 45, 45);
  assert.deepEqual(t.log, ['drag 6,4', 'over 6,4', 'over 5,4', 'drop 6,4 4,4']);
  assert.equal(t.frames.size, 0);
});

test('a drag released outside the board is dropped nowhere', () => {
  const t = setup();
  t.pointer('pointerdown', 45, 65);
  t.pointer('pointermove', 45, 200);
  t.pointer('pointerup', 45, 200);
  assert.deepEqual(t.log, ['drag 6,4', 'over null', 'drop 6,4 null']);
});

for (const [name, abort] of [
  ['pointercancel', (t: ReturnType<typeof setup>) => t.pointer('pointercancel', 45, 45)],
  ['lost capture', (t: ReturnType<typeof setup>) => t.pointer('lostpointercapture', 45, 45)],
  ['another button', (t: ReturnType<typeof setup>) => t.pointer('pointermove', 45, 45, { buttons: 3 })],
  ['a second finger', (t: ReturnType<typeof setup>) => t.pointer('pointerdown', 5, 5, { pointerId: 2, isPrimary: false })],
  ['Escape', (t: ReturnType<typeof setup>) => t.doc.emit('keydown', { key: 'Escape', preventDefault() {}, stopPropagation() {} })],
] as const) {
  test(`${name} cancels a drag`, () => {
    const t = setup();
    t.pointer('pointerdown', 45, 65);
    t.pointer('pointermove', 45, 45);
    abort(t);
    t.pointer('pointerup', 45, 45);
    assert.deepEqual(t.log, ['drag 6,4', 'over 4,4', 'drop 6,4 null']);
    assert.equal(t.doc.listenerCount, 0);
  });
}

test('right click highlights, right drag draws an arrow, returning to the start aborts', () => {
  const t = setup();
  t.pointer('pointerdown', 5, 5, RIGHT);
  t.pointer('pointerup', 5, 5, { button: 2 });
  t.pointer('pointerdown', 5, 5, RIGHT);
  t.pointer('pointermove', 25, 5, RIGHT);
  t.runFrame();
  t.pointer('pointerup', 25, 5, { button: 2 });
  assert.deepEqual(t.log, ['annotate end', 'highlight 0,0', 'annotate 0,0 0,2', 'annotate end', 'arrow 0,0 0,2']);

  t.log.length = 0;
  t.pointer('pointerdown', 5, 5, RIGHT);
  t.pointer('pointermove', 25, 5, RIGHT);
  t.runFrame();
  t.pointer('pointerup', 5, 5, { button: 2 });
  assert.deepEqual(t.log, ['annotate 0,0 0,2', 'annotate end']);

  t.runTimers();
  assert.equal(t.doc.listenerCount, 0);
});

test('touch: tap, and a swipe on an empty square leaves scrolling to the browser', () => {
  const t = setup();
  t.pointer('pointerdown', 5, 5, TOUCH);
  assert.deepEqual(t.touch('touchstart'), { prevented: false, stopped: false });
  assert.deepEqual(t.touch('touchmove'), { prevented: false, stopped: false });
  t.pointer('pointerup', 7, 5, TOUCH);
  assert.deepEqual(t.log, ['tap 0,0 touch']);
  assert.equal(t.timers.size, 0);

  t.pointer('pointerdown', 5, 5, TOUCH);
  t.pointer('pointermove', 5, 15, TOUCH);
  assert.equal(t.timers.size, 0);
  assert.deepEqual(t.touch('touchmove'), { prevented: false, stopped: false });
  t.pointer('pointerup', 5, 15, TOUCH);
  assert.equal(t.log.length, 1);
});

test('touch: dragging a piece keeps the page and sidebars still', () => {
  const t = setup();
  t.pointer('pointerdown', 45, 65, TOUCH);
  assert.deepEqual(t.touch('touchstart'), { prevented: false, stopped: true });
  t.pointer('pointermove', 45, 58, TOUCH);
  assert.deepEqual(t.log, []);
  t.pointer('pointermove', 45, 45, TOUCH);
  assert.deepEqual(t.touch('touchmove'), { prevented: true, stopped: true });
  assert.equal(t.timers.size, 0);
  t.pointer('pointerup', 45, 45, TOUCH);
  assert.deepEqual(t.log, ['drag 6,4', 'over 4,4', 'drop 6,4 4,4']);
});

test('touch: long-press highlights, long-press then drag draws an arrow and blocks scrolling', () => {
  const t = setup();
  t.pointer('pointerdown', 5, 5, TOUCH);
  assert.deepEqual([...t.timers.values()].map(({ ms }) => ms), [LONG_PRESS_MS]);
  t.runTimers();
  t.pointer('pointerup', 5, 5, TOUCH);
  assert.deepEqual(t.log, ['annotate 0,0 0,0', 'annotate end', 'highlight 0,0']);

  t.log.length = 0;
  t.pointer('pointerdown', 5, 5, TOUCH);
  t.runTimers();
  assert.deepEqual(t.touch('touchmove'), { prevented: true, stopped: true });
  t.pointer('pointermove', 5, 35, TOUCH);
  t.runFrame();
  t.pointer('pointerup', 5, 35, TOUCH);
  assert.deepEqual(t.log, ['annotate 0,0 0,0', 'annotate 0,0 3,0', 'annotate end', 'arrow 0,0 3,0']);
});

test('destroy releases listeners, timers and frames', () => {
  const t = setup();
  t.pointer('pointerdown', 5, 5, RIGHT);
  t.pointer('pointermove', 25, 5, RIGHT);
  t.recognizer.destroy();
  assert.equal(t.target.listenerCount, 0);
  assert.equal(t.doc.listenerCount, 0);
  assert.equal(t.timers.size, 0);
  assert.equal(t.frames.size, 0);
  assert.equal(t.captured.size, 0);
  assert.deepEqual(t.log, ['annotate end']);
});
