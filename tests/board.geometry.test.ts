import { assert, test } from './_harness';
import * as impl from '../src/board';
import type { BoardModule } from '../src/board/api';
import { arrowShape, glideTransform, squareCenter, toDisplay } from '../src/board/geometry';
import { pieceBackground } from '../src/board/pieces';
import { algebraicToCoords } from '../src/squares';
import type { BoardMatrix, Coords, PieceCode } from '../src/types';

const api: BoardModule = impl;

function sq(name: string): Coords {
  const coords = algebraicToCoords(name);
  if (!coords) throw new Error(`Bad square ${name}`);
  return coords;
}

function board(placement: string): BoardMatrix {
  return placement.split('/').map((row) =>
    [...row].flatMap((char): (PieceCode | null)[] =>
      /\d/.test(char) ? new Array<null>(Number(char)).fill(null) : [char as PieceCode],
    ),
  );
}

function glides(before: string, after: string): string[] {
  return api.findGlides(api.diffBoards(board(before), board(after))).map(({ from, to, piece }) => `${piece} ${from} ${to}`);
}

/** Checks a move in both directions. */
function assertGlides(before: string, after: string, forwards: [string, string, string][], backwards = forwards): void {
  const format = (list: [string, string, string][], reverse: boolean): string[] =>
    list.map(([piece, from, to]) => (reverse ? `${piece} ${sq(to)} ${sq(from)}` : `${piece} ${sq(from)} ${sq(to)}`));
  assert.deepEqual(glides(before, after), format(forwards, false));
  assert.deepEqual(glides(after, before), format(backwards, true));
}

test('squareAtPoint maps corners in both orientations', () => {
  assert.deepEqual(api.squareAtPoint(0, 0, 400, false), sq('a8'));
  assert.deepEqual(api.squareAtPoint(399, 399, 400, false), sq('h1'));
  assert.deepEqual(api.squareAtPoint(225, 225, 400, false), sq('e4'));
  assert.deepEqual(api.squareAtPoint(0, 0, 400, true), sq('h1'));
  assert.deepEqual(api.squareAtPoint(399, 399, 400, true), sq('a8'));
  assert.deepEqual(api.squareAtPoint(225, 225, 400, true), sq('d5'));
});

test('squareAtPoint rejects points outside and an unmeasured board', () => {
  for (const [x, y] of [[-0.1, 5], [5, -0.1], [400, 5], [5, 400], [NaN, 5]]) {
    assert.equal(api.squareAtPoint(x, y, 400, false), null);
  }
  assert.equal(api.squareAtPoint(0, 0, 0, false), null);
});

test('squareAtPoint inverts toDisplay for fractional sizes', () => {
  const size = 333.3;
  for (const flipped of [false, true]) {
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        const [r, c] = toDisplay([row, col], flipped);
        assert.deepEqual(api.squareAtPoint(((c + 0.5) * size) / 8, ((r + 0.5) * size) / 8, size, flipped), [row, col]);
      }
    }
  }
});

test('diffBoards lists changed squares in row-major order', () => {
  const before = board('8/8/8/8/8/8/4P3/4K3');
  assert.deepEqual(api.diffBoards(before, before), []);
  assert.deepEqual(api.diffBoards(before, board('8/8/8/8/4P3/8/8/4K3')), [
    { square: sq('e4'), before: null, after: 'P' },
    { square: sq('e2'), before: 'P', after: null },
  ]);
});

test('findGlides handles quiet moves and captures', () => {
  assertGlides('8/8/8/8/8/8/4P3/4K3', '8/8/8/8/4P3/8/8/4K3', [['P', 'e2', 'e4']]);
  assertGlides('8/8/8/3p4/4P3/8/8/8', '8/8/8/3P4/8/8/8/8', [['P', 'e4', 'd5']]);
  assertGlides('8/8/8/3p4/4P3/8/8/8', '8/8/8/8/4p3/8/8/8', [['p', 'd5', 'e4']]);
});

test('findGlides handles promotions, showing the piece that ends up on the target', () => {
  assertGlides('8/4P3/8/8/8/8/8/8', '4Q3/8/8/8/8/8/8/8', [['Q', 'e7', 'e8']], [['P', 'e7', 'e8']]);
  assertGlides('8/8/8/8/8/8/3p4/4R3', '8/8/8/8/8/8/8/4n3', [['n', 'd2', 'e1']], [['p', 'd2', 'e1']]);
});

test('findGlides handles en passant', () => {
  assertGlides('8/8/8/3pP3/8/8/8/8', '8/8/3P4/8/8/8/8/8', [['P', 'e5', 'd6']]);
  assertGlides('8/8/8/8/3pP3/8/8/8', '8/8/8/8/8/4p3/8/8', [['p', 'd4', 'e3']]);
});

test('findGlides moves king and rook when castling', () => {
  assertGlides('8/8/8/8/8/8/8/4K2R', '8/8/8/8/8/8/8/5RK1', [['K', 'e1', 'g1'], ['R', 'h1', 'f1']]);
  assertGlides('r3k3/8/8/8/8/8/8/8', '2kr4/8/8/8/8/8/8/8', [['k', 'e8', 'c8'], ['r', 'a8', 'd8']]);
});

test('findGlides gives up on anything that is not one move', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
  assert.deepEqual(glides(start, start), []);
  assert.deepEqual(glides(start, 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR'), []);
  assert.deepEqual(glides(start, '8/8/8/8/8/8/8/8'), []);
  assert.deepEqual(glides('8/8/8/8/8/8/4P3/8', '8/8/8/8/8/8/8/8'), []);
  assert.deepEqual(glides('8/8/8/8/8/8/4P3/8', '8/8/8/8/4N3/8/8/8'), []);
});

test('glideTransform follows the orientation', () => {
  assert.equal(glideTransform(sq('e2'), sq('e4'), false), 'translate(0%, 200%)');
  assert.equal(glideTransform(sq('e2'), sq('e4'), true), 'translate(0%, -200%)');
  assert.equal(glideTransform(sq('a1'), sq('c1'), false), 'translate(-200%, 0%)');
});

test('arrowShape puts the tip on the target and the head behind it', () => {
  const shape = arrowShape(sq('a1'), sq('a4'));
  assert.ok(shape);
  assert.deepEqual(shape.start, [50, 750]);
  assert.deepEqual(shape.neck, [50, 476]);
  assert.deepEqual(shape.head, [[50, 450], [72, 476], [28, 476]]);
  assert.equal(arrowShape(sq('a1'), sq('a1')), null);
});

test('a half turn of the arrow layer matches the flipped board', () => {
  for (const name of ['a1', 'e4', 'h7']) {
    const [x, y] = squareCenter(sq(name));
    assert.deepEqual([800 - x, 800 - y], squareCenter(toDisplay(sq(name), true)));
  }
});

test('piece images are embedded and safe inside a CSS url', () => {
  for (const piece of 'PNBRQKpnbrqk') {
    assert.match(pieceBackground(piece as PieceCode), /^url\("data:image\/svg\+xml[^"\n]+"\)$/);
  }
});
