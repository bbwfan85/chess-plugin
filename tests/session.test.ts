import { blockKeyOf, SessionRegistry } from '../src/session';
import type { BlockHandle, BoardEntry, BoardUi } from '../src/session';
import { serializeBoardData } from '../src/storage';
import type { BlockStore, SaveRequest } from '../src/storage/api';
import type { BoardData } from '../src/types';
import { readSettings, toPluginData } from '../src/settings';
import { DEFAULT_SETTINGS } from '../src/types';
import { assert, test } from './_harness';

const GAME = '1. e4 e5';
const HIGHLIGHT: BoardData = { annotations: { 0: { arrows: [], highlights: ['4-4'] } } };

function setup() {
  const queued = new Map<string, SaveRequest>();
  const store = {
    queueSave: (key: string, request: SaveRequest) => void queued.set(key, request),
    hasPending: (key: string) => queued.has(key),
    flush: () => Promise.resolve(),
  } as unknown as BlockStore;
  const registry = new SessionRegistry(store);

  /** Stands in for a pane; the block counts as connected. */
  const openBlock = (): BlockHandle => {
    const pane = {} as Element;
    const containerEl = { isConnected: true, closest: () => pane } as unknown as HTMLElement;
    return { containerEl, sourcePath: 'a.md', occurrence: 0, getSection: () => null, boardTaken: () => undefined };
  };
  const openBoard = (block: BlockHandle, data: BoardData = {}, twin?: BoardEntry) => {
    const entry = registry.create(block, GAME, { data, json: serializeBoardData(data), ply: -1, twin });
    registry.bind(entry, block);
    const calls: string[] = [];
    entry.ui = new Proxy({} as BoardUi, { get: (_, name) => () => void calls.push(String(name)) });
    return { entry, calls };
  };
  /** Does what the store does when the debounce expires. */
  const write = (entry: BoardEntry): string | null => {
    const request = queued.get(entry.session.key);
    if (!request) throw new Error('Nothing queued');
    queued.delete(entry.session.key);
    const json = serializeBoardData(request.getData());
    request.onBeforeWrite(json);
    return json;
  };
  return { registry, queued, openBlock, openBoard, write };
}

const parse = (json: string | null): BoardData => (json === null ? {} : (JSON.parse(json) as BoardData));

test('a re-render caused by our own save changes nothing', () => {
  const { registry, openBlock, openBoard, write } = setup();
  const { entry, calls } = openBoard(openBlock());
  entry.session.ply = 1;
  registry.update(entry, HIGHLIGHT);
  const first = write(entry);
  assert.deepEqual(parse(first), { ...HIGHLIGHT, currentMove: 1 });

  const newer: BoardData = { ...HIGHLIGHT, notes: { 0: 'newer' } };
  registry.update(entry, newer);
  registry.reconcile(entry, parse(first), first);
  assert.equal(entry.session.data, newer);

  const second = write(entry);
  // The render of the first save may arrive after the second one was written.
  registry.reconcile(entry, parse(first), first);
  registry.reconcile(entry, parse(second), second);
  assert.equal(entry.session.data, newer);
  assert.deepEqual(calls, []);
});

test('an external edit wins but keeps the position', () => {
  const { registry, openBlock, openBoard } = setup();
  const { entry, calls } = openBoard(openBlock(), HIGHLIGHT);
  entry.session.ply = 1;
  const edited: BoardData = { notes: { 1: 'from the phone' }, currentMove: 0 };
  registry.reconcile(entry, edited, serializeBoardData(edited));
  assert.deepEqual(entry.session.data, edited);
  assert.equal(entry.session.ply, 1);
  assert.deepEqual(calls, ['dataReplaced']);
});

test('an external edit keeps changes that are not saved yet, and saves them', () => {
  const { registry, openBlock, openBoard, write } = setup();
  const { entry } = openBoard(openBlock(), { notes: { 0: 'old' } });
  registry.update(entry, { ...entry.session.data, ...HIGHLIGHT });
  const edited: BoardData = { notes: { 0: 'from the phone' } };
  registry.reconcile(entry, edited, serializeBoardData(edited));
  assert.deepEqual(entry.session.data, { ...edited, ...HIGHLIGHT });
  assert.deepEqual(parse(write(entry)), { ...edited, ...HIGHLIGHT });
});

test('a flip reaches the other panes and survives their saves', () => {
  const { registry, openBlock, openBoard, write } = setup();
  const a = openBoard(openBlock());
  const b = openBoard(openBlock(), {}, a.entry);
  registry.update(a.entry, { ...a.entry.session.data, flipped: true });
  write(a.entry);
  registry.update(b.entry, { ...b.entry.session.data, notes: { 0: 'n' } });
  assert.deepEqual(parse(write(b.entry)), { notes: { 0: 'n' }, flipped: true });
});

test('the view of a block is noted once the block is in the document, and remembered when it leaves', () => {
  const { registry, openBoard } = setup();
  const pane = {} as Element;
  const el = { isConnected: false, closest: () => pane };
  const block: BlockHandle = {
    containerEl: el as unknown as HTMLElement, sourcePath: 'a.md', occurrence: 0, getSection: () => null, boardTaken: () => undefined,
  };
  const { entry } = openBoard(block);
  assert.equal(entry.host, null);
  el.isConnected = true;
  assert.equal(registry.find(entry.blockKey)[0].host, pane);
  el.isConnected = false;
  assert.equal(registry.find(entry.blockKey)[0].host, pane);
});

test('a block is told when another one takes its board', () => {
  const { registry, openBlock, openBoard } = setup();
  let taken = 0;
  const old = { ...openBlock(), boardTaken: () => taken++ };
  const { entry } = openBoard(old);
  registry.bind(entry, old);
  assert.equal(taken, 0);
  registry.bind(entry, openBlock());
  assert.equal(taken, 1);
});

test('panes share the data of a block, but not the position', () => {
  const { registry, openBlock, openBoard, write } = setup();
  const a = openBoard(openBlock());
  const b = openBoard(openBlock(), {}, a.entry);
  a.entry.session.ply = 1;
  registry.update(a.entry, HIGHLIGHT);
  assert.equal(b.entry.session.data, HIGHLIGHT);
  assert.equal(b.entry.session.ply, -1);
  assert.deepEqual(b.calls, ['dataReplaced']);
  assert.equal(write(a.entry), b.entry.session.lastSavedJson);
});

test('a board opened while an older change is still unsaved adopts it afterwards', () => {
  const { registry, openBlock, openBoard, write } = setup();
  const a = openBoard(openBlock());
  registry.update(a.entry, HIGHLIGHT);
  const b = openBoard(openBlock(), {}, a.entry);
  const json = write(a.entry);
  registry.reconcile(b.entry, parse(json), json);
  assert.deepEqual(b.entry.session.data, HIGHLIGHT);
});

test('identical blocks in one view do not share data', () => {
  const { registry, openBlock, openBoard } = setup();
  const block = openBlock();
  const a = openBoard(block);
  const b = openBoard({ ...block });
  registry.update(a.entry, HIGHLIGHT);
  assert.deepEqual(b.entry.session.data, {});
});

test('a released board is announced and can be taken over; a stale block cannot release it', () => {
  const { registry, openBlock, openBoard } = setup();
  const old = openBlock();
  const { entry, calls } = openBoard(old);
  let releases = 0;
  registry.onRelease(() => releases++);
  const next = openBlock();
  registry.bind(entry, next);
  registry.release(entry, old);
  assert.equal(entry.block, next);
  registry.release(entry, next);
  assert.equal(releases, 1);
  assert.deepEqual(calls, ['pause']);
  assert.deepEqual(registry.find(blockKeyOf('a.md', GAME, 0)), [entry]);
  registry.bind(entry, openBlock());
});

test('destroy commits open edits before removing the boards', () => {
  const { registry, openBlock, openBoard } = setup();
  const { calls } = openBoard(openBlock());
  registry.destroy();
  assert.deepEqual(calls, ['commitEdits', 'destroy']);
});

test('boards in data.json are kept until they are migrated', () => {
  const settings = DEFAULT_SETTINGS;
  assert.deepEqual(toPluginData({ settings: {}, boardData: { notes: {} } }, settings), { boardData: { notes: {} }, settings });
  assert.deepEqual(toPluginData(null, settings), { settings });
});

test('settings fall back to defaults', () => {
  assert.deepEqual(readSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(readSettings({ settings: { engineDepth: 'x', enableEngine: false } }), {
    ...DEFAULT_SETTINGS,
    enableEngine: false,
  });
});
