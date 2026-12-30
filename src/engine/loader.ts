import { requestUrl } from 'obsidian';
import { STOCKFISH_CACHE_FILE, STOCKFISH_URL } from '../constants';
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

function startWorker(source: string): EngineWorker {
  const url = URL.createObjectURL(new Blob([source], { type: 'application/javascript' }));
  let worker: Worker;
  try {
    worker = new Worker(url);
  } catch {
    URL.revokeObjectURL(url);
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
      URL.revokeObjectURL(url);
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

export function createStockfishLoader(options: StockfishLoaderOptions): () => Promise<EngineWorker> {
  const { adapter, pluginDir, fetchText = fetchWithObsidian } = options;
  const path = `${pluginDir}/${STOCKFISH_CACHE_FILE}`;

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

  return async () => startWorker((await readCache()) ?? (await download()));
}
