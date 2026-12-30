import { TFile } from 'obsidian';
import { algebraicToCoords, coordsToAlgebraic, parseSquareKey, squareKey } from '../src/squares';
import { assert, test } from './_harness';

test('runs synchronous and asynchronous tests', async () => {
  const value = await new Promise<number>((resolve) => setTimeout(() => resolve(42), 1));
  assert.equal(value, 42);
});

test('resolves runtime imports from obsidian to the stub', () => {
  assert.equal(typeof TFile, 'function');
});

test('square helpers follow the row 0 = rank 8 convention', () => {
  assert.deepEqual(algebraicToCoords('a8'), [0, 0]);
  assert.deepEqual(algebraicToCoords('h1'), [7, 7]);
  assert.equal(algebraicToCoords('i1'), null);
  assert.equal(algebraicToCoords('a0'), null);
  assert.equal(coordsToAlgebraic([4, 4]), 'e4');
  assert.equal(squareKey([6, 4]), '6-4');
  assert.deepEqual(parseSquareKey('6-4'), [6, 4]);
  assert.equal(parseSquareKey('8-0'), null);
});
