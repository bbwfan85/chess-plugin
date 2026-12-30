import { MODERN_ENGINE_SCRIPT, MODERN_ENGINE_WASM, STOCKFISH_CACHE_FILE, STOCKFISH_URL } from '../src/constants';
import { createStockfishLoader } from '../src/engine';
import { STOCKFISH_LENGTH } from '../src/engine/loader';
import { assert, test } from './_harness';

const SOURCE = 'uci_command'.padEnd(STOCKFISH_LENGTH, ' ');
const PATH = `plugins/chess/${STOCKFISH_CACHE_FILE}`;

let blobs: unknown[][] = [];
let revoked: string[] = [];
let workers: FakeDomWorker[] = [];

class FakeDomWorker {
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: ((event: { message: string }) => void) | null = null;
  terminated = false;
  constructor(readonly url: string) {
    workers.push(this);
  }
  posted: string[] = [];
  postMessage(command: string): void {
    this.posted.push(command);
    if (command === 'uci' && modernAnswers && this.url.includes('#')) {
      setTimeout(() => this.onmessage?.({ data: 'uciok' }), 0);
    }
  }
  terminate(): void {
    this.terminated = true;
  }
}

/** Whether the fake WebAssembly engine answers "uci". */
let modernAnswers = true;

class FakeBlob {
  constructor(parts: unknown[]) {
    blobs.push(parts);
  }
}

Object.assign(globalThis, { Worker: FakeDomWorker, Blob: FakeBlob });
let urlCount = 0;
Object.assign(URL, { createObjectURL: () => (legacyUrls ? 'blob:engine' : `blob:engine-${++urlCount}`), revokeObjectURL: (url: string) => revoked.push(url) });

/** The older tests compare against one fixed URL. */
let legacyUrls = true;

function setup(
  files: Record<string, string>,
  fetchText: (url: string) => Promise<string>,
  writable = true,
  binaries: Record<string, ArrayBuffer> = {},
) {
  blobs = [];
  revoked = [];
  workers = [];
  const store = new Map(Object.entries(files));
  const fetched: string[] = [];
  const load = createStockfishLoader({
    pluginDir: 'plugins/chess',
    adapter: {
      exists: async (path) => store.has(path) || path in binaries,
      readBinary: async (path) => binaries[path],
      read: async (path) => store.get(path) ?? '',
      write: async (path, data) => {
        if (!writable) throw new Error('disk full');
        store.set(path, data);
      },
      remove: async (path) => void store.delete(path),
    },
    modernStartTimeoutMs: 30,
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

const MODERN_JS = `plugins/chess/${MODERN_ENGINE_SCRIPT}`;
const MODERN_WASM = `plugins/chess/${MODERN_ENGINE_WASM}`;
function wasmFile(): ArrayBuffer {
  const bytes = new Uint8Array(200_000);
  bytes.set([0x00, 0x61, 0x73, 0x6d]);
  return bytes.buffer;
}

test('prefers the WebAssembly engine and passes its file in the URL fragment', async () => {
  modernAnswers = true;
  legacyUrls = false;
  const { load, fetched } = setup({ [MODERN_JS]: 'onmessage=uci' }, async () => SOURCE, true, { [MODERN_WASM]: wasmFile() });
  const engine = await load();
  assert.equal(workers.length, 1);
  const [script, wasm] = workers[0].url.split('#');
  assert.ok(script.startsWith('blob:') && decodeURIComponent(wasm).startsWith('blob:') && script !== decodeURIComponent(wasm));
  assert.deepEqual(fetched, []);
  assert.equal(engine.onmessage, null);
  engine.terminate();
  assert.equal(revoked.length, 2);
  legacyUrls = true;
});

test('falls back to the old engine when the WebAssembly engine does not start, and stays there', async () => {
  modernAnswers = false;
  const { load, fetched } = setup({ [MODERN_JS]: 'onmessage=uci' }, async () => SOURCE, true, { [MODERN_WASM]: wasmFile() });
  await load();
  assert.equal(workers.length, 2);
  assert.ok(workers[0].terminated && !workers[1].terminated);
  assert.ok(!workers[1].url.includes('#'));
  assert.deepEqual(fetched, [STOCKFISH_URL]);
  await load();
  assert.equal(workers.length, 3);
  modernAnswers = true;
});

test('uses the old engine when the WebAssembly files are missing or damaged', async () => {
  const missing = setup({}, async () => SOURCE);
  await missing.load();
  assert.ok(!workers[0].url.includes('#'));
  const damaged = setup({ [MODERN_JS]: 'onmessage=uci' }, async () => SOURCE, true, { [MODERN_WASM]: new ArrayBuffer(50) });
  await damaged.load();
  assert.equal(workers.length, 1);
  assert.ok(!workers[0].url.includes('#'));
});
