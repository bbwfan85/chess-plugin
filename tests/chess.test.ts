import { test, assert } from './_harness';
import * as impl from '../src/chess';
import type { ChessModule } from '../src/chess';
import type { GameModel, Ply, PositionNode, PromotionRole } from '../src/types';
import { START_FEN, START_PLY } from '../src/constants';
import { algebraicToCoords, coordsToAlgebraic } from '../src/squares';

const chess: ChessModule = impl;

function sq(name: string): readonly [number, number] {
  const coords = algebraicToCoords(name);
  if (!coords) throw new Error(`bad square ${name}`);
  return [coords[0], coords[1]];
}

function game(text: string): GameModel {
  const result = chess.parseGame(text);
  if (!result.ok) throw new Error(result.error);
  return result.game;
}

function clean(text: string): GameModel {
  const parsed = game(text);
  assert.equal(parsed.warning, null);
  return parsed;
}

function errorOf(text: string): string {
  const result = chess.parseGame(text);
  if (result.ok) throw new Error(`expected an error for ${text}`);
  return result.error;
}

const sans = (g: GameModel): string[] => g.plies.map((ply) => ply.san);
const at = (node: PositionNode, name: string): string | null => node.board[sq(name)[0]][sq(name)[1]];
const targets = (node: PositionNode, from: string): string[] =>
  chess.legalTargets(node, sq(from)).map((t) => coordsToAlgebraic(t.to)).sort();

function play(node: PositionNode, from: string, to: string, promotion?: PromotionRole): Ply {
  const ply = chess.playMove(node, sq(from), sq(to), 0, promotion);
  if (!ply) throw new Error(`${from}${to} rejected`);
  return ply;
}

test('a pinned knight is not considered for an undisambiguated move', () => {
  const g = clean('1. d4 e6 2. Nc3 Bb4 3. e4 Nf6 4. Ne2');
  const last = g.plies[6];
  assert.deepEqual(last.lastMove, { from: sq('g1'), to: sq('e2') });
  assert.equal(at(last, 'c3'), 'N');
  assert.equal(at(last, 'g1'), null);
});

test('checkmate, stalemate and check are flagged', () => {
  const mate = clean('1. f3 e5 2. g4 Qh4#');
  assert.equal(mate.plies[3].status, 'checkmate');
  assert.equal(mate.plies[2].status, 'active');
  assert.deepEqual(targets(mate.plies[3], 'e1'), []);
  assert.equal(clean('1. f3 e5 2. g4 Qh4').plies[3].san, 'Qh4#');
  assert.equal(clean('1. e4 f5 2. Qh5+').plies[2].status, 'check');
  assert.equal(clean('[FEN "7k/8/5KQ1/8/8/8/8/8 w - - 0 1"]\n1. Qf7').plies[0].status, 'stalemate');
  assert.equal(clean('[FEN "7k/8/8/8/8/8/6q1/7K w - - 0 1"]\n1. Kxg2').plies[0].status, 'draw');
});

test('a tagless PGN is not mistaken for a FEN', () => {
  const text = '1. e4 e5 2. Nf3 Nc6 1/2-1/2';
  assert.equal(chess.detectInputKind(text), 'pgn');
  const g = clean(text);
  assert.equal(g.kind, 'pgn');
  assert.deepEqual(sans(g), ['e4', 'e5', 'Nf3', 'Nc6']);
  assert.equal(chess.detectInputKind('1. e4 {a/b/c/d/e/f/g/h} e5'), 'pgn');
  assert.equal(chess.detectInputKind(''), 'pgn');
  assert.equal(chess.detectInputKind(`\n ${START_FEN} \n`), 'fen');
  assert.equal(chess.detectInputKind(START_FEN.split(' ')[0]), 'fen');
});

test('empty input is a playable board', () => {
  for (const text of ['', '  \n', '[White "A"]\n\n*']) {
    const g = clean(text);
    assert.equal(g.start.fen, START_FEN);
    assert.equal(g.plies.length, 0);
    assert.deepEqual(targets(g.start, 'e2'), ['e3', 'e4']);
  }
});

test('castling with zeros or letters', () => {
  for (const castle of ['0-0', 'O-O', 'o-o', '0-0!', 'O–O']) {
    const g = clean(`1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. ${castle} Nf6`);
    assert.equal(g.plies.length, 8);
    assert.equal(g.plies[6].san, 'O-O');
    assert.deepEqual(g.plies[6].lastMove, { from: sq('e1'), to: sq('g1') });
    assert.equal(at(g.plies[6], 'f1'), 'R');
  }
  assert.equal(clean('[FEN "r3k3/8/8/8/8/8/8/4K3 b q - 0 1"]\n1... 0-0-0+').plies[0].san, 'O-O-O');
});

test('reading stops with a warning at the first token that is not a legal move', () => {
  const garbage = game('1. e4 e5 2. blah Nc6 3. Bb5');
  assert.deepEqual(sans(garbage), ['e4', 'e5']);
  assert.match(garbage.warning ?? '', /"blah".*move 2, White/);

  const illegal = game('1. e4 e5 2. Nf3 Nf3 3. Bb5');
  assert.equal(illegal.plies.length, 3);
  assert.match(illegal.warning ?? '', /"Nf3".*move 2, Black/);

  for (const token of ['--', ')', '}', '[x]', 'Nd2e4x', 'e4e5e6']) {
    const g = game(`1. e4 ${token} e5`);
    assert.equal(g.plies.length, 1, token);
    assert.ok(g.warning, token);
  }
});

test('an ambiguous move is rejected instead of guessed', () => {
  const g = game('1. Nf3 a6 2. d3 a5 3. Nd2');
  assert.equal(g.plies.length, 4);
  assert.ok(g.warning);
});

test('comments, variations, NAGs, glyphs and move numbers are skipped', () => {
  const g = clean([
    '% escaped line Qxz9',
    '[White "Bob \\"B\\" O\'Neil"]', '[Black "The "Big" one"]', '[WhiteElo "2100"]', '[Annotator ""]', '',
    '{intro} 1.e4! {has ) and ( } (1. d4 {a ) in a comment} (1. c4 e5) d5) 1... e5?! $14 ; rest Nh9',
    '2 Nf3 +/= … Nc6!? 3. Bb5+- a6 ± 1-0 {the end}',
  ].join('\r\n'));
  assert.deepEqual(sans(g), ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
  assert.deepEqual(g.white, { name: 'Bob "B" O\'Neil', elo: '2100' });
  assert.deepEqual(g.black, { name: 'The "Big" one', elo: null });
  assert.deepEqual(Object.keys(g.tags), ['White', 'Black', 'WhiteElo']);
});

test('unclosed comments, unreadable tags and further games are reported', () => {
  assert.match(game('1. e4 {oops e5 2. Nf3').warning ?? '', /comment/);
  assert.match(game('1. e4 (1. d4 e5 2. Nf3').warning ?? '', /variation/);
  assert.match(game('[White "Bob]\n1. e4').warning ?? '', /tag/);
  const two = game('[White "A"]\n1. e4 1-0\n\n[White "B"]\n1. d4 0-1');
  assert.deepEqual(sans(two), ['e4']);
  assert.equal(two.white.name, 'A');
  assert.match(two.warning ?? '', /first game/);
  assert.match(game('1. e4 * 1. d4').warning ?? '', /result/);
});

test('promotions with and without the equals sign, and long notation', () => {
  const tag = '[FEN "3r3k/4P3/8/8/8/8/8/4K3 w - - 0 1"]\n';
  for (const [text, san, role] of [
    ['e8=Q', 'e8=Q+', 'q'], ['e8Q+', 'e8=Q+', 'q'], ['exd8N', 'exd8=N', 'n'], ['e8=r', 'e8=R+', 'r'],
    ['e7e8q', 'e8=Q+', 'q'], ['e7xd8=B', 'exd8=B', 'b'],
  ]) {
    const g = clean(`${tag}1. ${text}`);
    assert.equal(g.plies[0].promotion, role);
    assert.ok(g.plies[0].san.startsWith(san.replace('+', '')), g.plies[0].san);
  }
  for (const text of ['e8', 'e7e8']) {
    const g = game(`${tag}1. ${text} Rd1+`);
    assert.equal(g.plies.length, 0);
    assert.match(g.warning ?? '', /move 1, White/);
  }
  assert.deepEqual(sans(clean('1. e2-e4 e7e5 2. Ng1-f3 Nb8c6 3. N1c3')), ['e4', 'e5', 'Nf3', 'Nc6', 'Nc3']);
});

test('a FEN tag with Black to move sets the start position', () => {
  const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 12';
  const g = clean(`[SetUp "1"]\n[FEN "${fen}"]\n\n12... Nc6 13. Bb5 a6`);
  assert.equal(g.start.fen, fen);
  assert.equal(g.start.turn, 'b');
  assert.deepEqual(g.plies.map((p) => [p.index, p.san, p.color, p.moveNumber]),
    [[0, 'Nc6', 'b', 12], [1, 'Bb5', 'w', 13], [2, 'a6', 'b', 13]]);
  assert.match(errorOf('[FEN "8/8/8 w - - 0 1"]\n1. e4'), /FEN/);
});

test('FEN fields survive a round trip', () => {
  for (const fen of [
    START_FEN,
    'r3k2r/8/8/8/8/8/8/R3K2R b Kq - 4 20',
    'rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 3',
    'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1',
  ]) {
    const g = clean(fen);
    assert.equal(g.kind, 'fen');
    assert.equal(g.start.fen, fen);
    assert.equal(clean(g.start.fen).start.fen, fen);
  }
  assert.equal(clean('4k3/8/8/8/8/8/8/4K2R').start.fen, '4k3/8/8/8/8/8/8/4K2R w - - 0 1');
  assert.equal(clean('4k3/8/8/8/8/8/8/4K2R w KQkq e6 0 0').start.fen, '4k3/8/8/8/8/8/8/4K2R w K - 0 1');
});

test('an unusable FEN is an error', () => {
  for (const fen of [
    'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1',
    'rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'rnbqkbnr/ppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    'rnbqkbnr/ppppxppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
    '4k3/8/8/8/8/8/8/4K3 x - - 0 1',
    '4k3/8/8/8/8/8/8/4K3 w what - 0 1',
    '4k3/8/8/8/8/8/8/4K3 w - z9 0 1',
    '4k3/8/8/8/8/8/8/4K3 w - - 0 1 1. Ke2',
  ]) assert.match(errorOf(fen), /^Invalid FEN: /, fen);
});

test('a diagram that breaks the rules is shown but not playable', () => {
  for (const placement of [
    '8/pppppppp/8/8/8/8/PPPPPPPP/8',
    '8/8/8/4N3/8/8/8/8',
    '4k3/8/8/8/8/8/8/3KK3',
    'P3k3/8/8/8/8/8/8/4K3',
  ]) {
    for (const text of [placement, `[FEN "${placement} w - - 0 1"]\n1. e4`]) {
      const g = game(text);
      assert.equal(g.start.fen, `${placement} w - - 0 1`);
      assert.equal(g.start.status, 'illegal');
      assert.match(g.warning ?? '', /cannot be played/);
      assert.equal(g.plies.length, 0);
    }
  }
  const knight = game('8/8/8/4N3/8/8/8/8').start;
  assert.equal(knight.board[3][4], 'N');
  assert.deepEqual(targets(knight, 'e5'), []);
});

test('a position with the wrong king in check is shown but not playable', () => {
  const g = game('4k3/8/8/8/8/8/4R3/4K3 w - - 0 1');
  assert.equal(g.start.status, 'illegal');
  assert.ok(g.warning);
  assert.deepEqual(targets(g.start, 'e2'), []);
  assert.equal(chess.playMove(g.start, sq('e2'), sq('e3'), 0), null);
});

test('clocks follow the side that moved', () => {
  const g = clean('[TimeControl "300+2"]\n1. e4 {[%eval 0.3] [%clk 0:04:58]} (1. d4 {[%clk 0:00:01]}) '
    + 'e5 { [%clk 0:04:50.5] } 2. Nf3 Nc6 {[%clk 0:04:40]}');
  assert.deepEqual(chess.clockAt(g, START_PLY), { white: 300, black: 300 });
  assert.deepEqual(g.plies.map((p) => p.clock), [
    { white: 298, black: 300 }, { white: 298, black: 290.5 },
    { white: 298, black: 290.5 }, { white: 298, black: 280 },
  ]);
  const black = clean('[FEN "4k3/8/8/8/8/8/8/4K2R b - - 0 1"]\n[TimeControl "40/9000:3600"]\n1... Kd7 {[%clk 1:00:00]}');
  assert.deepEqual(black.plies[0].clock, { white: 9000, black: 3600 });
  const noTag = clean('1. e4 [%clk 0:09:59] e5');
  assert.deepEqual(noTag.startClock, { white: 600, black: 600 });
  assert.equal(noTag.plies[1].clock?.white, 599);
});

test('games without clock data have no clocks', () => {
  const g = clean('[TimeControl "300"]\n1. e4 e5');
  assert.equal(g.startClock, null);
  assert.equal(chess.clockAt(g, 1), null);
});

test('parseClock', () => {
  assert.ok(Math.abs((chess.parseClock('1:02:03.4') ?? 0) - 3723.4) < 1e-9);
  assert.equal(chess.parseClock('2:03'), 123);
  assert.equal(chess.parseClock('45'), 45);
  for (const text of ['', 'abc', '1:2:3:4', '-1:00', '1:']) assert.equal(chess.parseClock(text), null, text);
});

test('exploration rejects illegal moves and the wrong side', () => {
  const g = clean('1. e4');
  const node = chess.positionAt(g, 0);
  assert.equal(chess.playMove(node, sq('d2'), sq('d4'), 1), null);
  assert.equal(chess.playMove(node, sq('e7'), sq('e4'), 1), null);
  assert.equal(chess.playMove(node, sq('e5'), sq('e6'), 1), null);
  assert.equal(chess.playMove(node, [-1, 4], [9, 9], 1), null);
  assert.deepEqual(targets(node, 'd2'), []);
  const ply = chess.playMove(node, sq('e7'), sq('e5'), 1);
  assert.equal(ply?.index, 1);
  assert.equal(ply?.san, 'e5');
  assert.equal(ply?.moveNumber, 1);
  assert.equal(ply?.clock, null);
});

test('exploration: a line can be played, reset and replayed from the base', () => {
  const base = chess.positionAt(clean('1. e4 e5'), 1);
  const before = JSON.stringify(base);
  const first = play(base, 'g1', 'f3');
  assert.equal(play(first, 'b8', 'c6').san, 'Nc6');
  assert.equal(JSON.stringify(base), before);
  assert.deepEqual(targets(base, 'g1'), ['e2', 'f3', 'h3']);
  assert.deepEqual(play(base, 'g1', 'f3'), first);
  assert.equal(chess.playMove(base, sq('b8'), sq('c6'), 0), null);
});

test('exploration: promotion', () => {
  const { start } = clean('3r3k/4P3/8/8/8/8/8/4K3 w - - 0 1');
  const options = chess.legalTargets(start, sq('e7'));
  assert.equal(options.length, 2);
  assert.ok(options.every((option) => option.isPromotion));
  assert.deepEqual(options.map((option) => option.isCapture).sort(), [false, true]);
  assert.equal(at(play(start, 'e7', 'e8'), 'e8'), 'Q');
  const knight = play(start, 'e7', 'd8', 'n');
  assert.equal(at(knight, 'd8'), 'N');
  assert.equal(knight.promotion, 'n');
  assert.equal(play(start, 'e1', 'e2', 'n').promotion, null);
});

test('exploration: en passant', () => {
  const node = chess.positionAt(clean('1. e4 a6 2. e5 d5'), 3);
  const target = chess.legalTargets(node, sq('e5')).find((t) => coordsToAlgebraic(t.to) === 'd6');
  assert.equal(target?.isCapture, true);
  const ply = play(node, 'e5', 'd6');
  assert.equal(ply.san, 'exd6');
  assert.equal(at(ply, 'd5'), null);
  assert.deepEqual(sans(clean('1. e4 a6 2. e5 d5 3. exd6e.p. cxd6')).slice(-2), ['exd6', 'cxd6']);
  assert.equal(clean('1. e4 a6 2. e5 d5 3. exd6 e.p. cxd6').plies.length, 6);
});

test('exploration: castling by moving the king onto its rook', () => {
  const { start } = clean('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
  const castles = chess.legalTargets(start, sq('e1')).filter((t) => t.castlingRook);
  assert.deepEqual(castles.map((t) => [coordsToAlgebraic(t.to), coordsToAlgebraic(t.castlingRook ?? [0, 0])]).sort(),
    [['c1', 'a1'], ['g1', 'h1']]);
  const short = play(start, 'e1', 'h1');
  assert.deepEqual(short, play(start, 'e1', 'g1'));
  assert.equal(short.san, 'O-O');
  assert.equal(at(short, 'f1'), 'R');
  assert.deepEqual(short.lastMove, { from: sq('e1'), to: sq('g1') });
  assert.equal(play(start, 'e1', 'a1').san, 'O-O-O');
  const noRights = clean('4k3/8/8/8/8/8/8/R3K2R w - - 0 1').start;
  assert.equal(chess.playMove(noRights, sq('e1'), sq('h1'), 0), null);
});

test('positionAt clamps and never replays', () => {
  const g = clean('1. e4 e5');
  assert.equal(chess.positionAt(g, START_PLY), g.start);
  assert.equal(chess.positionAt(g, -50), g.start);
  assert.equal(chess.positionAt(g, Number.NaN), g.start);
  assert.equal(chess.positionAt(g, 1), g.plies[1]);
  assert.equal(chess.positionAt(g, 99), g.plies[1]);
});

test('a long game parses quickly', () => {
  // Random but reproducible legal play keeps many pieces on the board, the slow case.
  let seed = 7;
  const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  let node: PositionNode = clean('').start;
  const moves: string[] = [];
  while (moves.length < 240) {
    const options: [readonly [number, number], readonly [number, number]][] = [];
    for (let row = 0; row < 8; row++) {
      for (let col = 0; col < 8; col++) {
        for (const t of chess.legalTargets(node, [row, col])) options.push([[row, col], [t.to[0], t.to[1]]]);
      }
    }
    if (options.length === 0) break;
    const [from, to] = options[random(options.length)];
    const ply = chess.playMove(node, from, to, moves.length);
    if (!ply) throw new Error('legal target rejected');
    moves.push(ply.san);
    node = ply;
  }
  assert.ok(moves.length >= 200, `only ${moves.length} plies`);
  const text = moves.join(' ');
  const times: number[] = [];
  for (let i = 0; i < 5; i++) {
    const started = process.hrtime.bigint();
    const g = clean(text);
    times.push(Number(process.hrtime.bigint() - started) / 1e6);
    assert.deepEqual(sans(g), moves);
    assert.equal(g.plies[g.plies.length - 1].fen, node.fen);
  }
  console.log(`        ${moves.length} plies, ms per parse: ${times.map((t) => t.toFixed(1)).join(', ')}`);
  // Typically 25-30 ms; the margin is for a machine that is busy with something else.
  assert.ok(Math.min(...times) < 150, `${times}`);
});
