import { ENGINE_CACHE_SIZE, ENGINE_DEBOUNCE_MS, ENGINE_IDLE_MS } from '../constants';
import type { EngineResult, EngineState } from '../types';
import type {
  AnalysisEnd,
  AnalysisHandle,
  AnalysisObserver,
  AnalysisRequest,
  EngineService,
  EngineServiceOptions,
  EngineWorker,
  Schedule,
} from './api';
import { LruCache } from './lru';
import { opponent, UciPhase, UciSession } from './uci';

/** Compiling the engine can take many seconds on a phone. */
export const START_TIMEOUT_MS = 30_000;
/** Stockfish.js only notices "stop" between iterations; past this, a new worker is quicker. */
export const STOP_TIMEOUT_MS = 5_000;

const IDLE: EngineState = { status: 'idle', message: null };

const scheduleTimeout: Schedule = (callback, delayMs) => {
  const id = setTimeout(callback, delayMs);
  return () => clearTimeout(id);
};

/** A timer that can be pending at most once. */
class Timer {
  private cancelPending: (() => void) | null = null;

  constructor(private readonly schedule: Schedule) {}

  get pending(): boolean {
    return this.cancelPending !== null;
  }

  start(delayMs: number, callback: () => void): void {
    this.clear();
    this.cancelPending = this.schedule(() => {
      this.cancelPending = null;
      callback();
    }, delayMs);
  }

  clear(): void {
    this.cancelPending?.();
    this.cancelPending = null;
  }
}

class Task {
  private open = true;

  constructor(readonly request: AnalysisRequest, private readonly observer: AnalysisObserver) {}

  result(result: EngineResult): void {
    if (this.open) this.observer.onResult(result);
  }

  end(reason: AnalysisEnd): void {
    if (!this.open) return;
    this.open = false;
    this.observer.onEnd(reason);
  }

  close(): void {
    this.open = false;
  }
}

interface Connection {
  readonly worker: EngineWorker;
  readonly session: UciSession;
}

function searchDepth(request: AnalysisRequest): number {
  return Math.max(1, Math.round(request.depth) || 1);
}

function cacheKey(request: AnalysisRequest): string {
  return `${searchDepth(request)}|${request.position.fen}`;
}

function resultFromRules({ fen, turn, status }: AnalysisRequest['position']): EngineResult | null {
  switch (status) {
    case 'checkmate':
      return { fen, score: { type: 'mate', moves: 0, winner: opponent(turn) }, depth: 0, bestMove: null, final: true };
    case 'stalemate':
    case 'draw':
      return { fen, score: { type: 'cp', value: 0 }, depth: 0, bestMove: null, final: true };
    default:
      return null;
  }
}

class SharedEngineService implements EngineService {
  private currentState = IDLE;
  private readonly listeners = new Set<(state: EngineState) => void>();
  private readonly cache: LruCache<EngineResult>;

  /** The request that owns the engine; it may still be waiting for the debounce or the worker. */
  private task: Task | null = null;
  private connection: Connection | null = null;
  private loading = false;
  /** The worker being loaded is no longer wanted. */
  private discardLoad = false;
  private destroyed = false;

  private readonly debounce: Timer;
  private readonly idle: Timer;
  private readonly watchdog: Timer;
  private watchedPhase: UciPhase | null = null;

  constructor(private readonly options: EngineServiceOptions) {
    const schedule = options.schedule ?? scheduleTimeout;
    this.cache = new LruCache(options.cacheSize ?? ENGINE_CACHE_SIZE);
    this.debounce = new Timer(schedule);
    this.idle = new Timer(schedule);
    this.watchdog = new Timer(schedule);
  }

  get state(): EngineState {
    return this.currentState;
  }

  onStateChange(listener: (state: EngineState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  lookup(request: AnalysisRequest): EngineResult | null {
    if (request.position.status === 'illegal') return null;
    return resultFromRules(request.position) ?? this.cache.get(cacheKey(request)) ?? null;
  }

  analyse(request: AnalysisRequest, observer: AnalysisObserver): AnalysisHandle {
    const task = new Task(request, observer);
    const handle: AnalysisHandle = { cancel: () => this.cancel(task) };
    if (this.destroyed) {
      task.close();
      return handle;
    }

    const known = this.lookup(request);
    if (known || request.position.status === 'illegal') {
      void Promise.resolve().then(() => {
        if (this.destroyed) return;
        if (known) task.result(known);
        task.end(known ? 'complete' : 'unavailable');
      });
      return handle;
    }

    const previous = this.task;
    this.task = task;
    this.idle.clear();
    this.connection?.session.stop();
    this.debounce.start(this.options.debounceMs ?? ENGINE_DEBOUNCE_MS, () => this.launch());
    this.refresh();
    // Last, because the observer may call back into the service.
    previous?.end('superseded');
    return handle;
  }

  suspend(): void {
    const task = this.release();
    this.setState(IDLE);
    task?.end('superseded');
  }

  destroy(): void {
    this.destroyed = true;
    this.listeners.clear();
    this.release()?.close();
    this.cache.clear();
    this.currentState = IDLE;
  }

  private cancel(task: Task): void {
    task.close();
    if (this.task !== task) return;
    this.task = null;
    this.debounce.clear();
    this.connection?.session.stop();
    this.refresh();
  }

  /** Frees the engine and returns the request that was using it, still open. */
  private release(): Task | null {
    const task = this.task;
    this.task = null;
    this.debounce.clear();
    this.discardLoad = this.loading;
    this.disconnect();
    return task;
  }

  private launch(): void {
    if (!this.task) return;
    if (!this.connection) {
      void this.connect();
      return;
    }
    const { position } = this.task.request;
    this.connection.session.search({ fen: position.fen, turn: position.turn, depth: searchDepth(this.task.request) });
    this.refresh();
  }

  private async connect(): Promise<void> {
    this.discardLoad = false;
    this.setState({ status: 'loading', message: null });
    if (this.loading) return;

    this.loading = true;
    let worker: EngineWorker;
    try {
      worker = await this.options.createWorker();
    } catch (error) {
      this.loading = false;
      if (!this.discardLoad) this.fail(error instanceof Error ? error.message : 'The chess engine could not be loaded.');
      return;
    }
    this.loading = false;
    if (this.discardLoad) {
      worker.terminate();
      return;
    }
    this.attach(worker);
  }

  private attach(worker: EngineWorker): void {
    const session = new UciSession((command) => worker.postMessage(command), {
      onResult: (result) => this.task?.result(result),
      onFinished: (result) => this.finish(result),
    });
    this.connection = { worker, session };
    worker.onmessage = (line) => {
      if (this.connection?.worker !== worker) return;
      session.receive(line);
      this.refresh();
    };
    worker.onerror = (message) => {
      if (this.connection?.worker === worker) this.fail(message);
    };
    session.start();
    // A request that is still being debounced launches itself.
    if (this.task && !this.debounce.pending) this.launch();
    else this.refresh();
  }

  private disconnect(): void {
    this.idle.clear();
    this.watchdog.clear();
    this.watchedPhase = null;
    const worker = this.connection?.worker;
    this.connection = null;
    if (!worker) return;
    worker.onmessage = null;
    worker.onerror = null;
    worker.terminate();
  }

  private finish(result: EngineResult | null): void {
    if (!result) {
      this.fail('The chess engine returned no evaluation.');
      return;
    }
    const task = this.task;
    this.task = null;
    if (!task) return;
    this.cache.set(cacheKey(task.request), result);
    this.refresh();
    task.result(result);
    task.end('complete');
  }

  private fail(message: string): void {
    const task = this.release();
    // Without a request there is nobody to tell, and the next one starts a new worker anyway.
    this.setState(task ? { status: 'error', message } : IDLE);
    task?.end('error');
  }

  /** Brings timers and public state in line with the connection. */
  private refresh(): void {
    if (!this.connection) {
      if (this.loading && !this.discardLoad) this.setState({ status: 'loading', message: null });
      return;
    }
    const { phase } = this.connection.session;
    this.watch(phase);

    if (this.task || phase === 'starting') this.idle.clear();
    else if (!this.idle.pending) {
      this.idle.start(this.options.idleMs ?? ENGINE_IDLE_MS, () => {
        this.disconnect();
        this.setState(IDLE);
      });
    }

    const status = phase === 'starting' ? 'loading' : this.task ? 'analysing' : 'ready';
    this.setState({ status, message: null });
  }

  private watch(phase: UciPhase): void {
    if (phase === this.watchedPhase) return;
    this.watchedPhase = phase;
    this.watchdog.clear();
    if (phase === 'starting') {
      this.watchdog.start(START_TIMEOUT_MS, () => this.fail('The chess engine did not start.'));
    } else if (phase === 'stopping') {
      this.watchdog.start(STOP_TIMEOUT_MS, () => {
        this.disconnect();
        this.setState(IDLE);
        if (!this.debounce.pending) this.launch();
      });
    }
  }

  private setState(state: EngineState): void {
    if (state.status === this.currentState.status && state.message === this.currentState.message) return;
    this.currentState = state;
    for (const listener of [...this.listeners]) listener(state);
  }
}

export function createEngineService(options: EngineServiceOptions): EngineService {
  return new SharedEngineService(options);
}
