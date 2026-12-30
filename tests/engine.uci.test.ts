import { LruCache } from '../src/engine/lru';
import { parseInfo, parseUciMove, SearchJob, toWhiteScore, UciSession } from '../src/engine/uci';
import type { EngineResult } from '../src/types';
import { assert, test } from './_harness';

const WHITE: SearchJob = { fen: 'white-fen', turn: 'w', depth: 10 };
const BLACK: SearchJob = { fen: 'black-fen', turn: 'b', depth: 10 };

function open(job?: SearchJob) {
  const sent: string[] = [];
  const results: EngineResult[] = [];
  const finished: (EngineResult | null)[] = [];
  const session = new UciSession((command) => sent.push(command), {
    onResult: (result) => results.push(result),
    onFinished: (result) => finished.push(result),
  });
  session.start();
  session.receive('uciok');
  session.receive('readyok');
  if (job) session.search(job);
  return { session, sent, results, finished };
}

function scoreOf(job: SearchJob, score: string) {
  const { session, results } = open(job);
  session.receive(`info depth 5 seldepth 7 multipv 1 score ${score} nodes 100 nps 9 time 1 pv e2e4 e7e5`);
  return results[0].score;
}

test('cp scores are reported from White', () => {
  assert.deepEqual(scoreOf(WHITE, 'cp 35'), { type: 'cp', value: 35 });
  assert.deepEqual(scoreOf(WHITE, 'cp -35'), { type: 'cp', value: -35 });
  assert.deepEqual(scoreOf(BLACK, 'cp 35'), { type: 'cp', value: -35 });
  assert.deepEqual(scoreOf(BLACK, 'cp -35'), { type: 'cp', value: 35 });
  assert.ok(Object.is((scoreOf(BLACK, 'cp 0') as { value: number }).value, 0));
});

test('mate scores name the winner', () => {
  assert.deepEqual(scoreOf(WHITE, 'mate 3'), { type: 'mate', moves: 3, winner: 'w' });
  assert.deepEqual(scoreOf(WHITE, 'mate -3'), { type: 'mate', moves: 3, winner: 'b' });
  assert.deepEqual(scoreOf(BLACK, 'mate 3'), { type: 'mate', moves: 3, winner: 'b' });
  assert.deepEqual(scoreOf(BLACK, 'mate -3'), { type: 'mate', moves: 3, winner: 'w' });
});

test('mate 0 is won by the side that is not to move', () => {
  assert.deepEqual(toWhiteScore({ type: 'mate', value: 0 }, 'w'), { type: 'mate', moves: 0, winner: 'b' });
  assert.deepEqual(toWhiteScore({ type: 'mate', value: 0 }, 'b'), { type: 'mate', moves: 0, winner: 'w' });
  const { session, finished } = open(BLACK);
  session.receive('info depth 0 score mate 0');
  session.receive('bestmove (none)');
  assert.deepEqual(finished[0]?.score, { type: 'mate', moves: 0, winner: 'w' });
  assert.equal(finished[0]?.bestMove, null);
});

test('info lines without a usable evaluation are skipped', () => {
  assert.equal(parseInfo('info depth 1 currmove e2e4 currmovenumber 1'), null);
  assert.equal(parseInfo('info string depth 3 score cp 4'), null);
  assert.equal(parseInfo('info depth 9 score cp 80 lowerbound nodes 3 pv e2e4')?.isBound, true);
  const { session, results } = open(WHITE);
  session.receive('info depth 9 score cp 80 lowerbound nodes 3 pv e2e4');
  session.receive('info depth 9 score cp 10 upperbound nodes 3 pv e2e4');
  assert.equal(results.length, 0);
  session.receive('info depth 9 seldepth 12 score cp 20 nodes 3 pv e2e4');
  session.receive('info depth 8 score cp 99 nodes 3 pv d2d4');
  assert.deepEqual(results.map((result) => result.depth), [9]);
});

test('the first pv move is extracted, including promotions', () => {
  assert.deepEqual(parseInfo('info depth 4 multipv 1 score cp 1 pv g1f3 g8f6')?.bestMove, { from: [7, 6], to: [5, 5] });
  assert.deepEqual(parseInfo('info depth 4 score mate 2 pv e7e8q a7a6')?.bestMove, { from: [1, 4], to: [0, 4] });
  assert.equal(parseInfo('info depth 4 score cp 1')?.bestMove, null);
  assert.equal(parseUciMove('(none)'), null);
  assert.equal(parseUciMove('e9e4'), null);
});

test('bestmove finishes the search with the last evaluation', () => {
  const { session, sent, finished } = open(WHITE);
  session.receive('info depth 10 score cp 20 pv d2d4');
  session.receive('bestmove e2e4 ponder e7e5');
  assert.deepEqual(sent, ['uci', 'isready', 'position fen white-fen', 'go depth 10']);
  assert.deepEqual(finished, [
    { fen: 'white-fen', score: { type: 'cp', value: 20 }, depth: 10, bestMove: { from: [6, 4], to: [4, 4] }, final: true },
  ]);
  assert.equal(session.phase, 'ready');
});

test('a search without evaluation finishes with null', () => {
  const { session, finished } = open(WHITE);
  session.receive('bestmove (none)');
  assert.deepEqual(finished, [null]);
});

test('output of a superseded search is discarded until its bestmove', () => {
  const { session, sent, results, finished } = open(WHITE);
  session.search({ fen: 'skipped', turn: 'w', depth: 10 });
  session.search(BLACK);
  assert.deepEqual(sent.slice(4), ['stop']);
  session.receive('info depth 7 score cp 500 pv e2e4');
  session.receive('bestmove e2e4');
  assert.equal(results.length + finished.length, 0);
  assert.deepEqual(sent.slice(5), ['position fen black-fen', 'go depth 10']);
  session.receive('info depth 1 score cp 10 pv e7e5');
  assert.deepEqual(results.map((result) => result.fen), ['black-fen']);
});

test('a job given before the handshake waits for readyok', () => {
  const sent: string[] = [];
  const session = new UciSession((command) => sent.push(command), { onResult: () => undefined, onFinished: () => undefined });
  session.start();
  session.search(WHITE);
  session.receive('id name Stockfish');
  session.receive('uciok');
  assert.deepEqual(sent, ['uci', 'isready']);
  session.receive('readyok');
  assert.equal(sent[2], 'position fen white-fen');
});

test('the LRU cache evicts the entry unused for longest', () => {
  const cache = new LruCache<number>(2);
  cache.set('a', 1);
  cache.set('b', 2);
  assert.equal(cache.get('a'), 1);
  cache.set('c', 3);
  assert.equal(cache.get('b'), undefined);
  assert.equal(cache.get('a'), 1);
  assert.equal(cache.get('c'), 3);
});
