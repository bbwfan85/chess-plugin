import type { NotesEditState } from '../src/types';
import type { NotesEditor } from '../src/notes/api';
import { createNotesEditor } from '../src/notes';
import { assert, test } from './_harness';

// Just enough DOM for the component; layout and caret hit testing are not simulated.

type Listener = (event: FakeEvent) => void;
interface FakeEvent {
  target?: FakeElement;
  stopped?: boolean;
  prevented?: boolean;
  [key: string]: unknown;
}

class FakeTarget {
  listeners: { type: string; fn: Listener }[] = [];
  addEventListener(type: string, fn: Listener): void {
    this.listeners.push({ type, fn });
  }
  removeEventListener(type: string, fn: Listener): void {
    this.listeners = this.listeners.filter((l) => l.type !== type || l.fn !== fn);
  }
  emit(type: string, event: FakeEvent = {}): void {
    for (const l of this.listeners.filter((entry) => entry.type === type)) l.fn(event);
  }
}

class FakeWindow extends FakeTarget {
  setTimeout = (fn: () => void, ms: number): NodeJS.Timeout => setTimeout(fn, ms);
  clearTimeout = (id: NodeJS.Timeout): void => clearTimeout(id);
}

class FakeDocument extends FakeTarget {
  defaultView = new FakeWindow();
  hidden = false;
  windowFocused = true;
  documentElement = null;
  body = new FakeElement('body', this);
  activeElement: FakeElement = this.body;
  hasFocus(): boolean {
    return this.windowFocused;
  }
  getSelection(): null {
    return null;
  }
}

interface FakeOptions {
  cls?: string | string[];
  text?: string;
  href?: string;
}

class FakeElement extends FakeTarget {
  children: FakeElement[] = [];
  parentNode: FakeElement | null = null;
  classes: string[] = [];
  text = '';
  href: string | null = null;
  value = '';
  selectionStart = 0;
  selectionEnd = 0;
  scrollTop = 0;
  classList = { contains: (name: string): boolean => this.classes.includes(name) };
  constructor(readonly tag: string, readonly ownerDocument: FakeDocument) {
    super();
  }
  createEl(tag: string, o: FakeOptions = {}): FakeElement {
    const child = new FakeElement(tag, this.ownerDocument);
    child.classes = (Array.isArray(o.cls) ? o.cls : (o.cls ?? '').split(' ')).filter(Boolean);
    child.text = o.text ?? '';
    child.href = o.href ?? null;
    this.append(child);
    return child;
  }
  createDiv(o?: FakeOptions): FakeElement {
    return this.createEl('div', o);
  }
  createSpan(o?: FakeOptions): FakeElement {
    return this.createEl('span', o);
  }
  append(child: FakeElement): void {
    child.remove();
    child.parentNode = this;
    this.children.push(child);
  }
  remove(): void {
    const doc = this.ownerDocument;
    if (this.contains(doc.activeElement)) doc.activeElement.blur();
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
    this.parentNode = null;
  }
  empty(): void {
    for (const child of [...this.children]) child.remove();
  }
  contains(node: FakeElement | null): boolean {
    for (let n = node; n; n = n.parentNode) if (n === this) return true;
    return false;
  }
  get isConnected(): boolean {
    return this.ownerDocument.body.contains(this);
  }
  focus(): void {
    if (!this.isConnected || this.ownerDocument.activeElement === this) return;
    this.ownerDocument.activeElement.blur();
    this.ownerDocument.activeElement = this;
    this.emit('focus');
  }
  blur(): void {
    if (this === this.ownerDocument.body || this.ownerDocument.activeElement !== this) return;
    this.ownerDocument.activeElement = this.ownerDocument.body;
    this.emit('blur');
  }
  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }
  closest(selector: string): FakeElement | null {
    assert.equal(selector, 'a.chess-notes-link');
    for (let n: FakeElement | null = this; n; n = n.parentNode) {
      if (n.tag === 'a' && n.classes.includes('chess-notes-link')) return n;
    }
    return null;
  }
  getAttribute(name: string): string | null {
    return name === 'href' ? this.href : null;
  }
  getBoundingClientRect(): { bottom: number } {
    return { bottom: 0 };
  }
  find(match: (el: FakeElement) => boolean): FakeElement | null {
    if (match(this)) return this;
    for (const child of this.children) {
      const found = child.find(match);
      if (found) return found;
    }
    return null;
  }
  get textContent(): string {
    return this.text + this.children.map((c) => c.textContent).join('');
  }
}

interface Fixture {
  doc: FakeDocument;
  host: FakeElement;
  editor: NotesEditor;
  root: FakeElement;
  log: string[];
  states: (NotesEditState | null)[];
  textarea(): FakeElement;
  click(target?: FakeElement, extra?: FakeEvent): FakeEvent;
  type(text: string): void;
}

function setup(): Fixture {
  const doc = new FakeDocument();
  const host = doc.body.createDiv();
  const log: string[] = [];
  const states: (NotesEditState | null)[] = [];
  const editor = createNotesEditor(host as unknown as HTMLElement, {
    onOpenLink: (target, newLeaf) => log.push(`open ${target} ${newLeaf}`),
    onEditStateChange: (state) => states.push(state),
    onCommit: (ply, text) => log.push(`commit ${ply} ${text}`),
  });
  const root = editor.el as unknown as FakeElement;
  const area = root.find((el) => el.classes.includes('chess-notes-editor')) as FakeElement;
  const textarea = (): FakeElement => {
    const found = root.find((el) => el.tag === 'textarea');
    assert.ok(found, 'textarea expected');
    return found;
  };
  return {
    doc, host, editor, root, log, states, textarea,
    click(target = area, extra = {}) {
      const event: FakeEvent = {
        target, button: 0, ctrlKey: false, metaKey: false, clientX: 0, clientY: 1,
        preventDefault: () => (event.prevented = true),
        stopPropagation: () => (event.stopped = true),
        ...extra,
      };
      area.emit(event.button === 1 ? 'auxclick' : 'click', event);
      return event;
    },
    type(text) {
      textarea().value = text;
      textarea().emit('input');
    },
  };
}

function key(name: string, extra: FakeEvent = {}): FakeEvent {
  const event: FakeEvent = {
    key: name,
    preventDefault: () => (event.prevented = true),
    stopPropagation: () => (event.stopped = true),
    ...extra,
  };
  return event;
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 40));

test('shows the note or a placeholder without firing callbacks', () => {
  const f = setup();
  assert.ok(f.root.textContent.includes('Click to add notes'));
  f.editor.show(3, '# Title\n- [x] **done**');
  assert.ok(f.root.find((el) => el.classes.includes('chess-notes-h1')));
  assert.ok(f.root.find((el) => el.classes.includes('chess-notes-bold') && el.text === 'done'));
  f.editor.show(3, '');
  assert.ok(f.root.textContent.includes('Click to add notes'));
  assert.deepEqual([f.log, f.states], [[], []]);
});

test('clicking opens the textarea, blur saves', async () => {
  const f = setup();
  f.editor.show(2, 'abc');
  f.click();
  assert.equal(f.doc.activeElement, f.textarea());
  assert.deepEqual(f.states, [
    { ply: 2, text: 'abc', selectionStart: 3, selectionEnd: 3, scrollTop: 0, focused: true },
  ]);
  f.type('abcd');
  f.textarea().blur();
  await settle();
  assert.deepEqual(f.log, ['commit 2 abcd']);
  assert.equal(f.states[f.states.length - 1], null);
  assert.ok(!f.editor.isEditing);
  assert.ok(f.root.textContent.includes('abcd'));
});

test('ending an unchanged edit does not commit', () => {
  const f = setup();
  f.editor.show(0, 'a\r\nb');
  f.click();
  f.textarea().emit('keydown', key('Escape'));
  assert.ok(!f.editor.isEditing);
  assert.deepEqual(f.log, []);
});

test('keyboard: Ctrl+Enter commits, caret and letter keys stay inside, shortcuts pass', () => {
  const f = setup();
  f.click();
  const send = (event: FakeEvent): FakeEvent => {
    f.textarea().emit('keydown', event);
    return event;
  };
  assert.ok(send(key('ArrowLeft')).stopped);
  assert.ok(send(key('f')).stopped);
  assert.ok(!send(key('p', { ctrlKey: true })).stopped);
  send(key('Escape', { isComposing: true }));
  assert.ok(f.editor.isEditing);
  f.type('x');
  assert.ok(send(key('Enter', { ctrlKey: true })).prevented);
  assert.deepEqual(f.log, ['commit -1 x']);
});

test('show commits an edit of another ply and ignores the same ply', () => {
  const f = setup();
  f.editor.show(1, 'one');
  f.click();
  f.type('one!');
  f.editor.show(1, 'external');
  assert.equal(f.textarea().value, 'one!');
  f.editor.show(2, 'two');
  assert.deepEqual(f.log, ['commit 1 one!']);
  assert.ok(f.root.textContent.includes('two'));
});

test('the text shown during an edit becomes what the edit is compared with', () => {
  const f = setup();
  f.editor.show(1, '');
  f.click();
  f.type('abc');
  f.editor.show(1, 'abc'); // A draft saved in the background.
  f.type('');
  f.editor.commit();
  assert.deepEqual(f.log, ['commit 1 ']);
});

test('an edit without changes takes over new text', () => {
  const f = setup();
  f.editor.show(1, 'old');
  f.click();
  f.editor.show(1, 'from the phone');
  assert.equal(f.textarea().value, 'from the phone');
  assert.equal(f.states[f.states.length - 1]?.text, 'from the phone');
  f.editor.commit();
  assert.deepEqual(f.log, []);
  assert.ok(f.root.textContent.includes('from the phone'));
});

test('losing window focus keeps the edit and returning restores the focus', async () => {
  const f = setup();
  f.click();
  f.type('draft');
  const textarea = f.textarea();
  f.doc.windowFocused = false;
  textarea.blur();
  await settle();
  assert.ok(f.editor.isEditing);
  f.doc.windowFocused = true;
  f.doc.defaultView.emit('focus');
  assert.equal(f.doc.activeElement, textarea);
  assert.deepEqual(f.log, []);
});

test('moving or detaching the element keeps the edit; resume continues it', async () => {
  const f = setup();
  f.click();
  f.type('draft');
  const textarea = f.textarea();
  textarea.scrollTop = 30;
  textarea.emit('scroll');
  f.root.remove();
  textarea.scrollTop = 0;
  await settle();
  const state = f.editor.getEditState();
  assert.equal(state?.scrollTop, 30);
  assert.equal(state?.focused, true);

  f.doc.body.createDiv().append(f.root);
  assert.ok(state);
  f.editor.resume(state);
  assert.equal(f.textarea(), textarea);
  assert.equal(textarea.scrollTop, 30);
  assert.equal(f.doc.activeElement, textarea);

  f.doc.body.createDiv().append(f.root);
  await settle();
  assert.ok(f.editor.isEditing, 'a synchronous move must not end the edit');
  assert.deepEqual(f.log, []);
});

test('resume in a new component restores the draft silently and commits it later', () => {
  const f = setup();
  const state: NotesEditState = { ply: 4, text: 'new', selectionStart: 1, selectionEnd: 2, scrollTop: 5, focused: true };
  f.editor.show(4, 'old');
  f.editor.resume(state);
  f.textarea().emit('scroll');
  assert.deepEqual(f.editor.getEditState(), state);
  assert.deepEqual([f.log, f.states], [[], []]);
  f.editor.commit();
  assert.deepEqual(f.log, ['commit 4 new']);
});

test('resume does not take the focus from another element', () => {
  const f = setup();
  const other = f.host.createEl('input');
  other.focus();
  f.editor.resume({ ply: 0, text: 'x', selectionStart: 0, selectionEnd: 0, scrollTop: 0, focused: true });
  assert.ok(f.editor.isEditing);
  assert.equal(f.doc.activeElement, other);
});

test('links open through the callback and do not start an edit', () => {
  const f = setup();
  f.editor.show(0, '[[Note|n]] [web](https://a.b)');
  const internal = f.root.find((el) => el.classes.includes('internal-link')) as FakeElement;
  const external = f.root.find((el) => el.classes.includes('external-link')) as FakeElement;
  const event = f.click(internal);
  assert.ok(event.prevented && event.stopped);
  f.click(internal, { ctrlKey: true });
  f.click(internal, { button: 1 });
  assert.ok(!f.click(external).prevented);
  assert.deepEqual(f.log, ['open Note false', 'open Note true', 'open Note true']);
  assert.ok(!f.editor.isEditing);
});

test('destroy discards the edit and releases every listener', async () => {
  const f = setup();
  f.click();
  f.type('gone');
  const reported = f.states.length;
  f.editor.destroy();
  await settle();
  assert.deepEqual(f.log, []);
  assert.equal(f.states.length, reported);
  assert.equal(f.host.children.length, 0);
  assert.equal(f.doc.listeners.length + f.doc.defaultView.listeners.length, 0);
});
