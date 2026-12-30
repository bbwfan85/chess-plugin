import { createEvalBar, createHeader, createMoveList, createResizer } from '../src/panels';
import type { Color, GameModel, Ply } from '../src/types';
import { assert, test } from './_harness';

/** Just enough DOM for components that need no layout. */
class FakeWindow {
  private frames = new Map<number, () => void>();
  private nextHandle = 1;
  requestAnimationFrame(callback: () => void): number {
    this.frames.set(this.nextHandle, callback);
    return this.nextHandle++;
  }
  cancelAnimationFrame(handle: number): void {
    this.frames.delete(handle);
  }
  runFrames(): number {
    const callbacks = [...this.frames.values()];
    this.frames.clear();
    for (const callback of callbacks) callback();
    return callbacks.length;
  }
}

interface FakeOptions {
  cls?: string;
  text?: string;
  attr?: Record<string, string>;
}

class FakeElement {
  children: FakeElement[] = [];
  parent: FakeElement | null = null;
  textContent = '';
  clientHeight = 100;
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  style: Record<string, string> = {};
  classes = new Set<string>();
  classList = {
    add: (name: string): void => void this.classes.add(name),
    remove: (name: string): void => void this.classes.delete(name),
    toggle: (name: string, on: boolean): void => void (on ? this.classes.add(name) : this.classes.delete(name)),
  };
  private listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(readonly ownerDocument: { body: { style: Record<string, string> }; defaultView: FakeWindow }) {}

  createEl(_tag: string, options: FakeOptions = {}): FakeElement {
    const child = new FakeElement(this.ownerDocument);
    child.parent = this;
    child.textContent = options.text ?? '';
    for (const name of (options.cls ?? '').split(' ')) if (name) child.classes.add(name);
    for (const [name, value] of Object.entries(options.attr ?? {})) child.setAttribute(name, value);
    this.children.push(child);
    return child;
  }
  createDiv(options?: FakeOptions): FakeElement {
    return this.createEl('div', options);
  }
  createSpan(options?: FakeOptions): FakeElement {
    return this.createEl('span', options);
  }
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'data-ply') this.dataset.ply = value;
  }
  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }
  remove(): void {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = null;
  }
  closest(selector: string): FakeElement | null {
    if (this.classes.has(selector.slice(1))) return this;
    return this.parent?.closest(selector) ?? null;
  }
  setPointerCapture(): void {}
  addEventListener(type: string, handler: (event: unknown) => void): void {
    const handlers = this.listeners.get(type) ?? new Set();
    this.listeners.set(type, handlers.add(handler));
  }
  removeEventListener(type: string, handler: (event: unknown) => void): void {
    this.listeners.get(type)?.delete(handler);
  }
  dispatch(type: string, event: Record<string, unknown> = {}): void {
    for (const handler of [...(this.listeners.get(type) ?? [])]) {
      handler({ target: this, preventDefault() {}, stopPropagation() {}, ...event });
    }
  }
  listenerCount(): number {
    return [...this.listeners.values()].reduce((sum, handlers) => sum + handlers.size, 0);
  }
  find(name: string): FakeElement[] {
    return this.children.flatMap((child) => [...(child.classes.has(name) ? [child] : []), ...child.find(name)]);
  }
}

function createRoot(): { root: FakeElement; parent: HTMLElement; view: FakeWindow; body: { style: Record<string, string> } } {
  const view = new FakeWindow();
  const body = { style: { cursor: '' } };
  const root = new FakeElement({ body, defaultView: view });
  return { root, parent: root as unknown as HTMLElement, view, body };
}

function setUpResizer(size: number) {
  const context = createRoot();
  const sizes: number[] = [];
  const commits: number[] = [];
  const resizer = createResizer(context.parent, {
    cls: 'chess-resizer',
    axis: 'x',
    range: { min: 250, max: 1000 },
    getSize: () => size,
    onResize: (value) => sizes.push(value),
    onCommit: (value) => commits.push(value),
  });
  const el = context.root.children[0];
  const fire = (type: string, clientX: number, pointerId = 1): void =>
    el.dispatch(type, { clientX, clientY: 0, pointerId, button: 0, isPrimary: true });
  return { ...context, resizer, el, sizes, commits, fire };
}

test('resizer reports once per frame, clamps, and commits once', () => {
  const { view, body, sizes, commits, fire } = setUpResizer(500);
  fire('pointerdown', 100);
  assert.equal(body.style.cursor, 'ew-resize');
  fire('pointermove', 110);
  fire('pointermove', 150);
  assert.equal(view.runFrames(), 1);
  assert.deepEqual(sizes, [550]);
  fire('pointermove', 5000);
  fire('pointerup', 5000);
  fire('lostpointercapture', 5000);
  assert.deepEqual(sizes, [550, 1000]);
  assert.deepEqual(commits, [1000]);
  assert.equal(body.style.cursor, '');
  assert.equal(view.runFrames(), 0);
});

test('resizer ignores other pointers and does not commit an unchanged size', () => {
  const { sizes, commits, fire } = setUpResizer(500);
  fire('pointermove', 300);
  fire('pointerdown', 100);
  fire('pointermove', 300, 2);
  fire('pointerup', 300, 2);
  fire('pointerup', 100);
  assert.deepEqual(sizes, []);
  assert.deepEqual(commits, []);
});

test('resizer commits when the browser cancels the pointer', () => {
  const { body, commits, fire } = setUpResizer(500);
  fire('pointerdown', 100);
  fire('pointermove', 0);
  fire('pointercancel', 0);
  assert.deepEqual(commits, [400]);
  assert.equal(body.style.cursor, '');
});

test('destroying a resizer during a drag restores the cursor and stays silent', () => {
  const { view, body, el, resizer, sizes, commits, fire } = setUpResizer(500);
  fire('pointerdown', 100);
  fire('pointermove', 200);
  resizer.destroy();
  fire('pointerup', 200);
  view.runFrames();
  assert.deepEqual([sizes, commits], [[], []]);
  assert.equal(body.style.cursor, '');
  assert.equal(el.listenerCount(), 0);
});

test('the clear button keeps its place in the header', () => {
  const { root, parent } = createRoot();
  let cleared = 0;
  const header = createHeader(parent, { onFlip() {}, onReset() {}, onClearAnnotations: () => cleared++ });
  const controls = root.find('chess-header-controls')[0];
  const [button] = root.find('chess-clear-annotations-btn') as (FakeElement & { disabled?: boolean })[];
  const before = [...controls.children];
  assert.equal(button.disabled, true);
  header.update({ showClear: true, exploring: false });
  assert.equal(button.disabled, false);
  button.dispatch('click');
  assert.equal(cleared, 1);
  header.update({ showClear: false, exploring: true });
  assert.equal(button.disabled, true);
  assert.deepEqual(controls.children, before);
});

test('eval bar renders only the last update of a frame', () => {
  const { root, parent, view } = createRoot();
  const bar = createEvalBar(parent);
  const el = root.children[0];
  const [text] = el.find('chess-eval-text');
  const [fill] = el.find('chess-eval-bar-fill');
  assert.equal(text.textContent, '...');
  bar.update({ kind: 'score', score: { type: 'cp', value: 30 }, depth: 3 });
  bar.update({ kind: 'score', score: { type: 'mate', moves: 2, winner: 'b' }, depth: 9 });
  assert.equal(text.textContent, '...');
  assert.equal(view.runFrames(), 1);
  assert.equal(text.textContent, '-M2');
  assert.equal(fill.style.height, '0.0%');
  assert.equal(el.attributes.get('aria-label'), 'Evaluation -M2, depth 9');
  bar.update({ kind: 'error', message: 'Could not download the engine.' });
  view.runFrames();
  assert.ok(el.classes.has('chess-eval-error'));
  assert.equal(el.attributes.get('aria-label'), 'Could not download the engine.');
  bar.update({ kind: 'pending' });
  bar.destroy();
  assert.equal(view.runFrames(), 0);
});

function gameOf(...moves: [color: Color, moveNumber: number, san: string][]): GameModel {
  const plies = moves.map(([color, moveNumber, san], index) => ({ color, moveNumber, san, index } as unknown as Ply));
  return { plies } as unknown as GameModel;
}

function rowTexts(root: FakeElement): string[][] {
  return root.find('chess-move-row').map((row) =>
    row.children.map((cell) => (cell.classes.has('chess-move-placeholder') ? '-' : cell.children[0]?.textContent ?? cell.textContent)),
  );
}

test('move list pairs moves and fills gaps with placeholders', () => {
  const white = createRoot();
  createMoveList(white.parent, { game: gameOf(['w', 1, 'e4'], ['b', 1, 'e5'], ['w', 2, 'Nf3']), onSelect() {} });
  assert.deepEqual(rowTexts(white.root), [['', 'Start', '-'], ['1.', 'e4', 'e5'], ['2.', 'Nf3', '-']]);

  const black = createRoot();
  createMoveList(black.parent, { game: gameOf(['b', 12, 'Kd7'], ['w', 13, 'a4']), onSelect() {} });
  assert.deepEqual(rowTexts(black.root), [['', 'Start', '-'], ['12.', '-', 'Kd7'], ['13.', 'a4', '-']]);
});

test('move list selection, active move and marks', () => {
  const { root, parent } = createRoot();
  const selected: number[] = [];
  const list = createMoveList(parent, {
    game: gameOf(['w', 1, 'e4'], ['b', 1, 'e5']),
    onSelect: (ply) => selected.push(ply),
  });
  const [moves] = root.find('chess-moves');
  const [start, , e4, e5] = root.find('chess-move-item');
  const [placeholder] = root.find('chess-move-placeholder');

  moves.dispatch('click', { target: e5.children[0] });
  moves.dispatch('click', { target: start });
  moves.dispatch('click', { target: placeholder });
  moves.dispatch('click', { target: moves });
  assert.deepEqual(selected, [1, -1]);

  list.setActive(-1, 'none');
  list.setActive(0, 'none');
  list.setActive(99, 'none');
  assert.deepEqual(root.find('active'), [e4]);

  list.setMark(0, 'annotations');
  list.setMark(0, 'notes');
  assert.ok(e4.classes.has('has-annotation'));
  assert.deepEqual(e4.find('chess-move-indicator').map((dot) => dot.attributes.get('aria-label')), ['Has notes']);
  list.setMark(0, null);
  assert.ok(!e4.classes.has('has-annotation'));
  assert.equal(e4.find('chess-move-indicator').length, 0);
  assert.equal(selected.length, 2);

  list.destroy();
  assert.equal(root.children.length, 0);
  assert.equal(moves.listenerCount(), 0);
});
