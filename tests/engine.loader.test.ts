import { STOCKFISH_CACHE_FILE, STOCKFISH_URL } from '../src/constants';
import { createStockfishLoader } from '../src/engine';
import { STOCKFISH_LENGTH } from '../src/engine/loader';
import { assert, test } from './_harness';

const SOURCE = 'uci_command'.padEnd(STOCKFISH_LENGTH, ' ');
const PATH = `plugins/chess/${STOCKFISH_CACHE_FILE}`;

let blobs: string[][] = [];
let revoked: string[] = [];
let workers: FakeDomWorker[] = [];

class FakeDomWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  terminated = false;
  constructor(readonly url: string) {
    workers.push(this);
  }
  postMessage(): void {}
  terminate(): void {
    this.terminated = true;
  }
}

class FakeBlob {
  constructor(parts: string[]) {
    blobs.push(parts);
  }
}

Object.assign(globalThis, { Worker: FakeDomWorker, Blob: FakeBlob });
Object.assign(URL, { createObjectURL: () => 'blob:engine', revokeObjectURL: (url: string) => revoked.push(url) });

function setup(files: Record<string, string>, fetchText: (url: string) => Promise<string>, writable = true) {
  blobs = [];
  revoked = [];
  workers = [];
  const store = new Map(Object.entries(files));
  const fetched: string[] = [];
  const load = createStockfishLoader({
    pluginDir: 'plugins/chess',
    adapter: {
      exists: async (path) => store.has(path),
      read: async (path) => store.get(path) ?? '',
      write: async (path, data) => {
        if (!writable) throw new Error('disk full');
        store.set(path, data);
      },
      remove: async (path) => void store.delete(path),
    },
    fetchText: (url) => {
      fetched.push(url);
      return fetchText(url);
    },
  });
  return { load, store, fetched };
}

test('downloads once, then starts from the cached file', async () => {
  const { load, store, fetched } = setup({}, async () => SOURCE);
  await load();
  assert.equal(store.get(PATH), SOURCE);
  await load();
  assert.deepEqual(fetched, [STOCKFISH_URL]);
  assert.equal(blobs[1][0], SOURCE);
});

test('replaces a truncated cache file', async () => {
  const { load, store, fetched } = setup({ [PATH]: SOURCE.slice(0, 5000) }, async () => SOURCE);
  await load();
  assert.equal(fetched.length, 1);
  assert.equal(store.get(PATH), SOURCE);
});

test('runs even when the cache cannot be written', async () => {
  const { load } = setup({}, async () => SOURCE, false);
  await load();
  assert.equal(workers.length, 1);
});

test('rejects with a sentence when offline or given the wrong file', async () => {
  await assert.rejects(setup({}, () => Promise.reject(new Error('ENOTFOUND'))).load(), /Could not download/);
  const portal = setup({}, async () => '<html>Sign in</html>');
  await assert.rejects(portal.load(), /incomplete or damaged/);
  assert.equal(portal.store.size, 0);
  assert.equal(workers.length, 0);
});

test('forwards text lines and errors, and releases the Blob URL on terminate', async () => {
  const engine = await setup({ [PATH]: SOURCE }, async () => SOURCE).load();
  const lines: string[] = [];
  const errors: string[] = [];
  engine.onmessage = (line) => lines.push(line);
  engine.onerror = (message) => errors.push(message);
  const [worker] = workers;
  worker.onmessage?.({ data: 'uciok' });
  worker.onmessage?.({ data: { target: 'main-loop' } });
  worker.onerror?.({ message: 'boom' });
  assert.deepEqual(lines, ['uciok']);
  assert.deepEqual(errors, ['The chess engine stopped: boom']);
  assert.deepEqual(revoked, []);
  engine.terminate();
  assert.ok(worker.terminated);
  assert.equal(worker.onmessage, null);
  assert.deepEqual(revoked, ['blob:engine']);
});
