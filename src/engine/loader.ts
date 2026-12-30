import { requestUrl } from 'obsidian';
import { MODERN_ENGINE_SCRIPT, MODERN_ENGINE_WASM, STOCKFISH_CACHE_FILE, STOCKFISH_URL } from '../constants';
import type { EngineWorker, StockfishLoaderOptions } from './api';

/**
 * Size of the pinned Stockfish.js 10.0.2 build, which is pure ASCII. Comparing it catches
 * interrupted writes, half-synced files and captive-portal pages.
 */
export const STOCKFISH_LENGTH = 1_579_948;

function isPlausible(source: string): boolean {
  return source.length === STOCKFISH_LENGTH && source.includes('uci_command');
}

async function fetchWithObsidian(url: string): Promise<string> {
  return (await requestUrl({ url })).text;
}

/** Phones compile the 1.8 MB module in a second or two; past this the fallback is the better bet. */
const MODERN_START_TIMEOUT_MS = 15_000;
const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];

function isWasm(binary: ArrayBuffer): boolean {
  const head = new Uint8Array(binary, 0, Math.min(4, binary.byteLength));
  return binary.byteLength > 100_000 && WASM_MAGIC.every((byte, index) => head[index] === byte);
}

/**
 * @param wasm When given, its Blob URL goes into the fragment of the worker URL, which is where
 *   Stockfish.js looks for its WebAssembly file before trying the script's own location.
 */
/**
 * Obsidian's desktop app gives workers Node's globals, and Stockfish.js then starts as a command
 * line program reading stdin instead of as a worker. Hiding them makes it take the browser path.
 */
const HIDE_NODE = `["process","require","module","exports","global"].forEach(function(n){try{Object.defineProperty(self,n,{value:undefined,configurable:true,writable:true})}catch(e){try{self[n]=undefined}catch(e){}}});\n`;

function startWorker(source: string, wasm?: ArrayBuffer): EngineWorker {
  const urls = [URL.createObjectURL(new Blob([wasm ? HIDE_NODE + source : source], { type: 'application/javascript' }))];
  if (wasm) urls.push(URL.createObjectURL(new Blob([wasm], { type: 'application/wasm' })));
  const release = (): void => urls.forEach((url) => URL.revokeObjectURL(url));
  let worker: Worker;
  try {
    worker = new Worker(wasm ? `${urls[0]}#${encodeURIComponent(urls[1])}` : urls[0]);
  } catch {
    release();
    throw new Error('The chess engine cannot run on this device.');
  }

  const engine: EngineWorker = {
    onmessage: null,
    onerror: null,
    postMessage: (command) => worker.postMessage(command),
    terminate: () => {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      release();
    },
  };
  worker.onmessage = (event: MessageEvent<unknown>) => {
    if (typeof event.data === 'string') engine.onmessage?.(event.data);
  };
  worker.onerror = (event) => {
    engine.onerror?.(event.message ? `The chess engine stopped: ${event.message}` : 'The chess engine stopped unexpectedly.');
  };
  return engine;
}

/** Resolves once the engine has answered "uci"; a second "uci" from the service is harmless. */
function answersUci(engine: EngineWorker, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const settle = (ok: boolean): void => {
      clearTimeout(timer);
      engine.onmessage = null;
      engine.onerror = null;
      resolve(ok);
    };
    const timer = setTimeout(() => settle(false), timeoutMs);
    engine.onmessage = (line) => {
      if (line.trim() === 'uciok') settle(true);
    };
    engine.onerror = () => settle(false);
    engine.postMessage('uci');
  });
}

export function createStockfishLoader(options: StockfishLoaderOptions): () => Promise<EngineWorker> {
  const { adapter, pluginDir, fetchText = fetchWithObsidian, modernStartTimeoutMs = MODERN_START_TIMEOUT_MS } = options;
  const path = `${pluginDir}/${STOCKFISH_CACHE_FILE}`;
  const modernScript = `${pluginDir}/${MODERN_ENGINE_SCRIPT}`;
  const modernWasm = `${pluginDir}/${MODERN_ENGINE_WASM}`;
  /** Set once the WebAssembly engine has failed to start here; it is not tried again this session. */
  let modernFailed = false;

  async function startModern(): Promise<EngineWorker | null> {
    if (modernFailed || !adapter.readBinary || typeof WebAssembly === 'undefined') return null;
    let source: string;
    let wasm: ArrayBuffer;
    try {
      // Missing files are the normal case for an install without the engine files, so no flag.
      if (!(await adapter.exists(modernScript)) || !(await adapter.exists(modernWasm))) return null;
      source = await adapter.read(modernScript);
      wasm = await adapter.readBinary(modernWasm);
    } catch {
      return null;
    }
    // A half-synced file must not be judged for the whole session.
    if (!source.includes('uci') || !isWasm(wasm)) return null;

    let engine: EngineWorker;
    try {
      engine = startWorker(source, wasm);
    } catch {
      modernFailed = true;
      return null;
    }
    if (await answersUci(engine, modernStartTimeoutMs)) return engine;
    engine.terminate();
    modernFailed = true;
    return null;
  }

  async function readCache(): Promise<string | null> {
    try {
      if (!(await adapter.exists(path))) return null;
      const source = await adapter.read(path);
      return isPlausible(source) ? source : null;
    } catch {
      return null;
    }
  }

  async function writeCache(source: string): Promise<void> {
    try {
      await adapter.write(path, source);
    } catch {
      // The engine still runs from memory; only a partial file is worth cleaning up.
      await adapter.remove(path).catch(() => undefined);
    }
  }

  async function download(): Promise<string> {
    let source: string;
    try {
      source = await fetchText(STOCKFISH_URL);
    } catch {
      throw new Error('Could not download the chess engine. Check your internet connection.');
    }
    if (!isPlausible(source)) throw new Error('The chess engine download was incomplete or damaged.');
    await writeCache(source);
    return source;
  }

  return async () => (await startModern()) ?? startWorker((await readCache()) ?? (await download()));
}
