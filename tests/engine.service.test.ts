import * as impl from '../src/engine';
import type { AnalysisEnd, AnalysisRequest, EngineModule, EngineServiceOptions, EngineWorker, Schedule } from '../src/engine';
import { START_TIMEOUT_MS, STOP_TIMEOUT_MS } from '../src/engine/service';
import type { EngineResult, PositionStatus } from '../src/types';
import { assert, test } from './_harness';

const api: EngineModule = impl;

class Clock {
  private now = 0;
  private timers: { at: number; callback: () => void }[] = [];

  readonly schedule: Schedule = (callback, delayMs) => {
    const timer = { at: this.now + delayMs, callback };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((other) => other !== timer);
    };
  };

  get pending(): number {
    return this.timers.length;
  }

  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const next = this.timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.timers = this.timers.filter((timer) => timer !== next);
      this.now = next.at;
      next.callback();
    }
    this.now = end;
  }
}

class FakeWorker implements EngineWorker {
  onmessage: ((line: string) => void) | null = null;
  onerror: ((message: string) => void) | null = null;
  readonly sent: string[] = [];
  terminated = false;

  constructor(private readonly answersHandshake = true) {}

  postMessage(command: string): void {
    assert.equal(this.terminated, false, 'no message after terminate');
    this.sent.push(command);
    if (!this.answersHandshake) return;
    if (command === 'uci') void Promise.resolve().then(() => this.onmessage?.('uciok'));
    if (command === 'isready') this.onmessage?.('readyok');
  }

  terminate(): void {
    this.terminated = true;
  }

  get searches(): string[] {
    return this.sent.filter((command) => command.startsWith('position fen ')).map((command) => command.slice(13));
  }

  finish(score = 'cp 10'): void {
    this.onmessage?.(`info depth 12 score ${score} pv e2e4`);
    this.onmessage?.('bestmove e2e4');
  }
}

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function request(fen: string, status: PositionStatus = 'active', turn: 'w' | 'b' = 'w', depth = 12): AnalysisRequest {
  return { position: { fen, turn, status }, depth };
}

function observe() {
  const results: EngineResult[] = [];
  const ends: AnalysisEnd[] = [];
  return {
    results,
    ends,
    onResult: (result: EngineResult) => void results.push(result),
    onEnd: (reason: AnalysisEnd) => void ends.push(reason),
  };
}

function setup(options: Partial<EngineServiceOptions> = {}) {
  const clock = new Clock();
  const workers: FakeWorker[] = [];
  const service = api.createEngineService({
    createWorker: async () => {
      const worker = new FakeWorker();
      workers.push(worker);
      return worker;
    },
    debounceMs: 100,
    idleMs: 60_000,
    schedule: clock.schedule,
    ...options,
  });
  const states: string[] = [];
  service.onStateChange((state) => states.push(state.status));
  const run = async (fen: string) => {
    const observer = observe();
    const handle = service.analyse(request(fen), observer);
    clock.advance(100);
    await settle();
    return { observer, handle };
  };
  return { clock, workers, service, states, run };
}

test('requests in quick succession reach the engine once', async () => {
  const { clock, workers, service, states } = setup();
  const observers = ['a', 'b', 'c'].map((fen) => {
    const observer = observe();
    service.analyse(request(fen), observer);
    clock.advance(50);
    return observer;
  });
  assert.equal(workers.length, 0);
  clock.advance(50);
  await settle();
  assert.equal(workers.length, 1);
  assert.deepEqual(workers[0].searches, ['c']);
  workers[0].finish();
  assert.deepEqual(observers.map((observer) => observer.ends), [['superseded'], ['superseded'], ['complete']]);
  assert.deepEqual(observers[2].results.map((result) => result.final), [false, true]);
  assert.deepEqual(states, ['loading', 'analysing', 'ready']);
});

test('late output of the previous search never reaches the new request', async () => {
  const { workers, run } = setup();
  const first = await run('a');
  const second = await run('b');
  const [worker] = workers;
  assert.equal(worker.sent[worker.sent.length - 1], 'stop');
  worker.finish('cp 900');
  assert.equal(first.observer.results.length + second.observer.results.length, 0);
  assert.deepEqual(worker.searches, ['a', 'b']);
  worker.finish('cp 5');
  assert.deepEqual(second.observer.results.map((result) => result.score), [
    { type: 'cp', value: 5 },
    { type: 'cp', value: 5 },
  ]);
});

test('finished positions are answered from the cache without disturbing the engine', async () => {
  const { workers, service, run } = setup();
  await run('a');
  workers[0].finish();
  const running = await run('b');
  const cached = observe();
  service.analyse(request('a'), cached);
  assert.equal(cached.results.length, 0, 'delivery is asynchronous');
  await settle();
  assert.deepEqual(cached.ends, ['complete']);
  assert.equal(cached.results[0].final, true);
  assert.deepEqual(running.observer.ends, []);
  assert.equal(service.lookup(request('a', 'active', 'w', 20)), null, 'depth is part of the key');
});

test('the cache is bounded', async () => {
  const { workers, service, run } = setup({ cacheSize: 2 });
  for (const fen of ['a', 'b', 'c']) {
    await run(fen);
    workers[0].finish();
  }
  assert.equal(service.lookup(request('a')), null);
  assert.ok(service.lookup(request('b')));
  assert.ok(service.lookup(request('c')));
});

test('finished and illegal positions never start the engine', async () => {
  const { clock, workers, service } = setup();
  assert.deepEqual(service.lookup(request('m', 'checkmate', 'w'))?.score, { type: 'mate', moves: 0, winner: 'b' });
  assert.deepEqual(service.lookup(request('m', 'checkmate', 'b'))?.score, { type: 'mate', moves: 0, winner: 'w' });
  assert.deepEqual(service.lookup(request('s', 'stalemate'))?.score, { type: 'cp', value: 0 });
  const mate = observe();
  const illegal = observe();
  const cancelled = observe();
  service.analyse(request('m', 'checkmate'), mate);
  service.analyse(request('i', 'illegal'), illegal);
  service.analyse(request('m', 'checkmate'), cancelled).cancel();
  clock.advance(1000);
  await settle();
  assert.deepEqual([mate.ends, illegal.ends, cancelled.ends], [['complete'], ['unavailable'], []]);
  assert.equal(illegal.results.length + cancelled.results.length, 0);
  assert.equal(workers.length, 0);
});

test('a failed load reports the message and the next request retries', async () => {
  let attempts = 0;
  const worker = new FakeWorker();
  const { service, run } = setup({
    createWorker: async () => {
      if (attempts++ === 0) throw new Error('No connection.');
      return worker;
    },
  });
  const first = await run('a');
  assert.deepEqual(first.observer.ends, ['error']);
  assert.deepEqual(service.state, { status: 'error', message: 'No connection.' });
  const second = await run('a');
  worker.finish();
  assert.deepEqual(second.observer.ends, ['complete']);
  assert.deepEqual(service.state, { status: 'ready', message: null });
});

test('a crashed worker is dropped and recreated on demand', async () => {
  const { workers, service, run } = setup();
  const first = await run('a');
  workers[0].onerror?.('Crashed.');
  assert.deepEqual(first.observer.ends, ['error']);
  assert.equal(service.state.message, 'Crashed.');
  assert.ok(workers[0].terminated);
  assert.equal(workers.length, 1);
  await run('b');
  assert.deepEqual(workers[1].searches, ['b']);
});

test('destroy while loading terminates the worker once it arrives', async () => {
  let deliver: (worker: EngineWorker) => void = () => undefined;
  const { clock, service, run } = setup({ createWorker: () => new Promise((resolve) => (deliver = resolve)) });
  const { observer } = await run('a');
  service.destroy();
  const worker = new FakeWorker();
  deliver(worker);
  await settle();
  assert.ok(worker.terminated);
  assert.deepEqual(worker.sent, []);
  assert.deepEqual(observer.ends, []);
  assert.equal(clock.pending, 0);
  service.analyse(request('b'), observer);
  assert.equal(clock.pending, 0);
});

test('suspend and resume while loading shares one load', async () => {
  const deliveries: ((worker: EngineWorker) => void)[] = [];
  const { service, run } = setup({ createWorker: () => new Promise((resolve) => deliveries.push(resolve)) });
  const first = await run('a');
  service.suspend();
  assert.deepEqual(first.observer.ends, ['superseded']);
  assert.equal(service.state.status, 'idle');
  await run('b');
  assert.equal(deliveries.length, 1);
  assert.equal(service.state.status, 'loading');
  const worker = new FakeWorker();
  deliveries[0](worker);
  await settle();
  assert.deepEqual(worker.searches, ['b']);
});

test('cancel stops the search silently; the idle worker is released later', async () => {
  const { clock, workers, service, run } = setup();
  const { observer, handle } = await run('a');
  handle.cancel();
  handle.cancel();
  assert.equal(workers[0].sent.filter((command) => command === 'stop').length, 1);
  workers[0].finish();
  assert.deepEqual([observer.results.length, observer.ends.length], [0, 0]);
  assert.equal(service.state.status, 'ready');
  clock.advance(59_000);
  assert.equal(workers[0].terminated, false);
  clock.advance(1_000);
  assert.ok(workers[0].terminated);
  assert.equal(service.state.status, 'idle');
  assert.equal(clock.pending, 0);
});

test('an engine that ignores stop is replaced', async () => {
  const { clock, workers, run } = setup();
  await run('a');
  const second = await run('b');
  clock.advance(STOP_TIMEOUT_MS);
  await settle();
  assert.ok(workers[0].terminated);
  assert.deepEqual(workers[1].searches, ['b']);
  workers[1].finish();
  assert.deepEqual(second.observer.ends, ['complete']);
});

test('an engine that never answers the handshake is an error', async () => {
  const silent = new FakeWorker(false);
  const { clock, service, run } = setup({ createWorker: async () => silent });
  const { observer } = await run('a');
  clock.advance(START_TIMEOUT_MS);
  assert.deepEqual(observer.ends, ['error']);
  assert.equal(service.state.status, 'error');
  assert.ok(silent.terminated);
});

test('an observer may start a new request from onEnd', async () => {
  const { clock, workers, service, run } = setup();
  const retry = observe();
  service.analyse(request('a'), {
    onResult: () => undefined,
    onEnd: () => void service.analyse(request('c'), retry),
  });
  const second = await run('b');
  clock.advance(100);
  assert.deepEqual(second.observer.ends, ['superseded']);
  assert.deepEqual(workers[0].searches, ['c']);
  workers[0].finish();
  assert.deepEqual(retry.ends, ['complete']);
});
