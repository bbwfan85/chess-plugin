import { TFile } from 'obsidian';
import type { App } from 'obsidian';
import { DATA_DELIMITER } from '../src/constants';
import { createBlockStore, legacyBoardId } from '../src/storage';
import type { BlockTarget, SectionRange } from '../src/storage';
import type { BoardData } from '../src/types';
import { assert, test } from './_harness';

const FOLDER = 'config/plugins/chess-analysis/annotations';
const BLOCK = '```chess\n1. e4\n```\n';
const saved = (json: string): string => `\`\`\`chess\n1. e4\n${DATA_DELIMITER}\n${json}\n\`\`\`\n`;
const FLIPPED = saved('{"flipped":true}');

// Failures are provoked on purpose below.
const logError = console.error;
console.error = (...args: unknown[]) => {
  if (!String(args[0]).startsWith('Chess analysis:')) logError(...args);
};

function setup(notes: Record<string, string> = {}, sidecars: Record<string, string> = {}, local: Record<string, unknown> = {}) {
  const files = new Map<string, TFile>();
  const contents = new Map<TFile, string>();
  const disk = new Map(Object.entries(sidecars).map(([id, text]) => [`${FOLDER}/${id}.json`, text]));
  const errors: string[] = [];
  const control = { writes: 0, failWrites: false, active: 0, maxActive: 0 };
  const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 1));

  for (const [path, text] of Object.entries(notes)) {
    const file = new TFile();
    file.path = path;
    file.extension = path.slice(path.lastIndexOf('.') + 1);
    files.set(path, file);
    contents.set(file, text);
  }
  const adapter = {
    exists: async (path: string) => disk.has(path) || [...disk.keys()].some((key) => key.startsWith(`${path}/`)),
    list: async () => ({ files: [...disk.keys()], folders: [] }),
    mkdir: async () => undefined,
    read: async (path: string) => disk.get(path) ?? '',
    write: async (path: string, text: string) => {
      if (control.failWrites) throw new Error('disk full');
      disk.set(path, text);
    },
    remove: async (path: string) => void disk.delete(path),
    rename: async (from: string, to: string) => {
      disk.set(to, disk.get(from) ?? '');
      disk.delete(from);
    },
  };
  const app = {
    vault: {
      configDir: 'config',
      adapter,
      getAbstractFileByPath: (path: string) => files.get(path) ?? null,
      read: async (file: TFile) => contents.get(file) ?? '',
      process: async (file: TFile, change: (text: string) => string) => {
        control.maxActive = Math.max(control.maxActive, ++control.active);
        await tick();
        control.active--;
        if (control.failWrites) throw new Error('disk full');
        contents.set(file, change(contents.get(file) ?? ''));
        control.writes++;
      },
    },
    loadLocalStorage: (key: string) => local[key] ?? null,
    saveLocalStorage: (key: string, value: unknown) => {
      if (value === null) delete local[key];
      else local[key] = value;
    },
  };
  const store = createBlockStore({ app: app as unknown as App, debounceMs: 20, onError: (message) => errors.push(message) });
  return {
    store, disk, errors, control, files, local,
    note: (path: string) => contents.get(files.get(path) as TFile),
    edit: (path: string, text: string) => contents.set(files.get(path) as TFile, text),
    rename: (from: string, to: string) => {
      const file = files.get(from) as TFile;
      files.delete(from);
      file.path = to;
      files.set(to, file);
    },
  };
}

function target(sourcePath = 'a.md', gameText = '1. e4', occurrence = 0, section: SectionRange | null = null): BlockTarget {
  return { sourcePath, gameText, occurrence, getSection: () => section };
}

function request(blockTarget: BlockTarget, data: BoardData, seen: (string | null)[] = []) {
  return { target: blockTarget, getData: () => data, onBeforeWrite: (json: string | null) => void seen.push(json) };
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test('debounces and writes the newest state once', async () => {
  const { store, note, control } = setup({ 'a.md': BLOCK });
  const seen: (string | null)[] = [];
  store.queueSave('k', request(target(), { flipped: false }, seen));
  store.queueSave('k', request(target(), { flipped: true }, seen));
  assert.equal(store.hasPending('k'), true);
  assert.equal(note('a.md'), BLOCK);
  await wait(80);
  assert.equal(store.hasPending('k'), false);
  assert.equal(note('a.md'), FLIPPED);
  assert.equal(control.writes, 1);
  assert.deepEqual(seen, ['{"flipped":true}']);
});

test('a held save waits, except for a flush', async () => {
  const { store, note } = setup({ 'a.md': BLOCK });
  let held = true;
  const save = { ...request(target(), { flipped: true }), isHeld: () => held };
  store.queueSave('k', save);
  await wait(80);
  assert.equal(store.hasPending('k'), true);
  assert.equal(note('a.md'), BLOCK);
  held = false;
  await wait(80);
  assert.equal(note('a.md'), FLIPPED);

  held = true;
  store.queueSave('k', { ...save, getData: () => ({}) });
  await store.flush();
  assert.equal(note('a.md'), BLOCK);
});

test('does not write when nothing changed', async () => {
  const { store, control } = setup({ 'a.md': FLIPPED });
  const seen: (string | null)[] = [];
  store.queueSave('k', request(target(), { flipped: true }, seen));
  await store.flush('k');
  assert.equal(control.writes, 0);
  assert.deepEqual(seen, ['{"flipped":true}']);
});

test('saves of one note run one after another', async () => {
  const other = '```chess\n1. d4\n```\n';
  const { store, note, control } = setup({ 'a.md': BLOCK + other });
  store.queueSave('1', request(target(), { flipped: true }));
  store.queueSave('2', request(target('a.md', '1. d4'), { flipped: true }));
  await store.flush();
  assert.equal(control.maxActive, 1);
  assert.equal(note('a.md'), FLIPPED + FLIPPED.replace('e4', 'd4'));
});

test('a stale section still finds the right one of two identical blocks', async () => {
  const text = BLOCK + BLOCK;
  const { store, note, edit } = setup({ 'a.md': text });
  store.queueSave('k', request(target('a.md', '1. e4', 0, { text, lineStart: 3, lineEnd: 5 }), { flipped: true }));
  edit('a.md', `intro\n\n${text}`);
  await store.flush();
  assert.equal(note('a.md'), `intro\n\n${BLOCK}${FLIPPED}`);
});

test('follows a renamed note, also for later saves with the old path', async () => {
  const { store, note, rename, disk } = setup({ 'a.md': BLOCK });
  store.queueSave('k', request(target(), { flipped: true }));
  rename('a.md', 'b.md');
  await store.flush();
  assert.equal(note('b.md'), FLIPPED);
  store.queueSave('k', request(target(), { flipped: false }));
  await store.flush();
  assert.equal(note('b.md'), saved('{"flipped":false}'));
  assert.equal(disk.size, 0);
});

test('uses the annotations folder outside editable notes', async () => {
  const { store, note, disk } = setup({ 'c.canvas': BLOCK });
  const seen: (string | null)[] = [];
  await store.initialise(null);
  store.queueSave('k', request(target('c.canvas'), { notes: { 0: 'hi' } }, seen));
  await store.flush();
  assert.equal(note('c.canvas'), BLOCK);
  assert.deepEqual(seen, []);
  assert.equal(store.hasSidecar(target('c.canvas')), true);
  assert.deepEqual(await store.loadSidecar(target('c.canvas')), { notes: { 0: 'hi' } });
  store.queueSave('k', request(target('c.canvas'), {}));
  await store.flush();
  assert.equal(store.hasSidecar(target('c.canvas')), false);
  assert.equal(disk.size, 0);
});

test('old board data moves into the note and does not come back', async () => {
  const id = legacyBoardId('a.md', '1. e4', 0);
  const text = JSON.stringify({ sizes: { boardWidth: 400, infoWidth: 200 }, notes: { '0': 'old' } }, null, 2);
  const { store, note, disk } = setup({ 'a.md': BLOCK }, { [id]: text });
  await store.initialise({ settings: {} });
  const data = await store.loadSidecar(target());
  assert.deepEqual(data, { sizes: { boardWidth: 400 }, notes: { 0: 'old' } });
  store.queueSave('k', request(target(), data ?? {}));
  await store.flush();
  assert.equal(note('a.md'), saved('{"sizes":{"boardWidth":400},"notes":{"0":"old"}}'));
  assert.equal(store.hasSidecar(target()), false);
  assert.equal(disk.get(`${FOLDER}/${id}.json.migrated`), text);
});

test('reports failures and keeps working', async () => {
  const { store, note, control, errors } = setup({ 'a.md': BLOCK });
  control.failWrites = true;
  store.queueSave('k', request(target(), { flipped: true }));
  await store.flush();
  assert.equal(errors.length, 1);
  assert.equal(store.hasPending('k'), false);
  control.failWrites = false;
  store.queueSave('k', request(target(), { flipped: true }));
  await store.flush();
  assert.equal(note('a.md'), FLIPPED);
});

test('an unreadable annotations file is reported', async () => {
  const { store, errors } = setup({ 'a.md': BLOCK }, { [legacyBoardId('a.md', '1. e4', 0)]: '{oops' });
  await store.initialise(null);
  assert.equal(await store.loadSidecar(target()), null);
  assert.equal(errors.length, 1);
});

test('destroy flushes and rejects further saves', async () => {
  const { store, note } = setup({ 'a.md': BLOCK });
  store.queueSave('k', request(target(), { flipped: true }));
  const done = store.destroy();
  store.queueSave('k', request(target(), { flipped: false }));
  await done;
  assert.equal(note('a.md'), FLIPPED);
  assert.equal(store.hasPending('k'), false);
});

test('migrates data.json and local storage without overwriting', async () => {
  const boardData = { sizes: { 'chess-a-b': { boardWidth: 400 }, 'chess-x-y': { boardWidth: 300 } }, notes: { 'chess-a-b': { '1': 'n' } } };
  const local: Record<string, unknown> = {
    'chess-board-notes': JSON.stringify({ 'chess-c-d': { '-1': 'start' }, 'chess-a-b': { '1': 'later' } }),
    'chess-board-sizes': { 'chess-e-f': { boardWidth: 500 } },
  };
  const { store, disk } = setup({}, { 'chess-x-y': 'keep' }, local);
  assert.equal(await store.initialise({ settings: {}, boardData }), true);
  assert.equal(disk.get(`${FOLDER}/chess-a-b.json`), '{"sizes":{"boardWidth":400},"notes":{"1":"n"}}');
  assert.equal(disk.get(`${FOLDER}/chess-x-y.json`), 'keep');
  assert.equal(disk.get(`${FOLDER}/chess-c-d.json`), '{"notes":{"-1":"start"}}');
  assert.equal(disk.get(`${FOLDER}/chess-e-f.json`), '{"sizes":{"boardWidth":500}}');
  assert.deepEqual(local, {});
});

test('a failed migration keeps its sources', async () => {
  const local: Record<string, unknown> = { 'chess-board-notes': '{"chess-c-d":{"0":"x"}}' };
  const { store, control } = setup({}, {}, local);
  control.failWrites = true;
  assert.equal(await store.initialise({ boardData: { notes: { 'chess-a-b': { '0': 'x' } } } }), false);
  assert.equal(Object.keys(local).length, 1);
});

test('no migration is reported without old data', async () => {
  for (const data of [null, undefined, 'x', { settings: {} }]) {
    assert.equal(await setup().store.initialise(data), false);
  }
});
