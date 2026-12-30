import type { EngineResult, EngineState, PositionNode } from '../types';

/** Minimal worker surface, so tests can supply a scripted engine. */
export interface EngineWorker {
  postMessage(command: string): void;
  /** Set once by the service. One UCI line per call. */
  onmessage: ((line: string) => void) | null;
  onerror: ((message: string) => void) | null;
  /** Terminates the worker and revokes its Blob URL. */
  terminate(): void;
}

/** Runs a callback once after a delay; returns a function that cancels it. */
export type Schedule = (callback: () => void, delayMs: number) => () => void;

export interface EngineServiceOptions {
  /** Called lazily, at most once at a time, and again after the worker was terminated or failed. */
  readonly createWorker: () => Promise<EngineWorker>;
  readonly debounceMs?: number;
  readonly idleMs?: number;
  readonly cacheSize?: number;
  /** Defaults to setTimeout; tests inject a manual clock. */
  readonly schedule?: Schedule;
}

export interface AnalysisRequest {
  /** Its status decides whether the engine is needed at all; a PositionNode fits. */
  readonly position: Pick<PositionNode, 'fen' | 'turn' | 'status'>;
  readonly depth: number;
}

/**
 * - complete: a result with final = true was delivered
 * - superseded: a newer request, possibly from another board, took the engine
 * - unavailable: the position is illegal
 * - error: the engine failed; see EngineService.state
 */
export type AnalysisEnd = 'complete' | 'superseded' | 'unavailable' | 'error';

export interface AnalysisObserver {
  /** At most once per engine info line, only for the requested position, with non-decreasing depth. */
  onResult(result: EngineResult): void;
  /** Exactly once unless the request is cancelled. */
  onEnd(reason: AnalysisEnd): void;
}

export interface AnalysisHandle {
  /** Stops caring about the request. No observer method runs afterwards. Idempotent. */
  cancel(): void;
}

/** One instance per plugin, shared by all boards; at most one worker. */
export interface EngineService {
  readonly state: EngineState;
  /** Does not call the listener immediately. Returns the unsubscribe function. */
  onStateChange(listener: (state: EngineState) => void): () => void;
  /** Finished result for a position, or one derived from the rules (mate, stalemate, draw). Synchronous. */
  lookup(request: AnalysisRequest): EngineResult | null;
  /**
   * Supersedes any earlier request. A result that lookup() can answer is delivered
   * asynchronously (microtask) and without superseding or starting the engine.
   * After an error, the next call tries to start the engine again.
   */
  analyse(request: AnalysisRequest, observer: AnalysisObserver): AnalysisHandle;
  /** Ends the current request as superseded and terminates the worker; the service stays usable. */
  suspend(): void;
  /** Like suspend, without notifying anyone, and final. */
  destroy(): void;
}

/** The parts of DataAdapter that are used. */
export interface EngineFileAdapter {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, data: string): Promise<void>;
  remove(path: string): Promise<void>;
  /** Needed for the WebAssembly engine; without it only the fallback engine is used. */
  readBinary?(path: string): Promise<ArrayBuffer>;
}

export interface StockfishLoaderOptions {
  readonly adapter: EngineFileAdapter;
  /** Vault-relative plugin directory (manifest.dir); it exists. */
  readonly pluginDir: string;
  /** Rejects on network errors and non-2xx answers. Defaults to Obsidian's requestUrl. */
  readonly fetchText?: (url: string) => Promise<string>;
  /** How long the WebAssembly engine may take to answer "uci" before the fallback is used. */
  readonly modernStartTimeoutMs?: number;
}

export interface EngineModule {
  createEngineService(options: EngineServiceOptions): EngineService;
  /**
   * Returns the createWorker function for the service. It prefers the WebAssembly engine
   * (MODERN_ENGINE_SCRIPT + MODERN_ENGINE_WASM in the plugin folder) and returns it only after it
   * has answered "uci". If those files are missing or the engine does not start, it falls back,
   * for the rest of the session, to STOCKFISH_CACHE_FILE, downloading that from STOCKFISH_URL when
   * missing or implausible. Both run from Blob URLs. Failure to write the cache is not an error.
   * Rejections carry a sentence suitable for the user.
   */
  createStockfishLoader(options: StockfishLoaderOptions): () => Promise<EngineWorker>;
}
