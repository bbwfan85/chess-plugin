import { Chess } from 'chess.js';
import type { ClockPair, GameModel, ParseGameResult, PlayerInfo, Ply, PositionNode } from '../types';
import { START_FEN, START_PLY } from '../constants';
import { initialClock } from './clock';
import { detectInputKind, normaliseFen, resemblesFen } from './fen';
import { readPgn } from './pgn';
import type { PgnMove } from './pgn';
import { createPly, playSan, statusAfter, statusOfSetup } from './rules';

const ILLEGAL_POSITION = 'This position is not legal: the side that just moved is in check.';
const UNKNOWN_PLAYER: PlayerInfo = { name: null, elo: null };
const MAX_QUOTED_TOKEN = 20;

const CASTLING = /^[O0o]-[O0o](-[O0o])?$/;
const PIECE_MOVE = /^P?([KQRBN]?[a-h]?[1-8]?x?[a-h][1-8])(?:=?([QRBNqrbn]))?(?:e\.?p\.?)?$/;
const SUFFIX = /(?:[+#!?=±∓∞⩲⩱□]|\+-|-\+|\+\/[-=]|[-=]\/\+)+$/;

export function parseGame(text: string): ParseGameResult {
  return detectInputKind(text) === 'fen' || resemblesFen(text) ? parseFenGame(text) : parsePgnGame(text);
}

function startPosition(fenText: string): { start: PositionNode; warning: string | null } | { error: string } {
  const result = normaliseFen(fenText);
  if (!result.ok) return { error: result.error };
  const { fen, board, turn, unplayable } = result;
  const status = unplayable ? 'illegal' : statusOfSetup(fen, board, turn);
  const warning = unplayable ? `This position cannot be played: ${unplayable}.` : ILLEGAL_POSITION;
  return {
    start: { fen, board, turn, status, lastMove: null },
    warning: status === 'illegal' ? warning : null,
  };
}

function parseFenGame(text: string): ParseGameResult {
  const setup = startPosition(text);
  if ('error' in setup) return { ok: false, error: setup.error };
  return {
    ok: true,
    game: {
      kind: 'fen',
      tags: {},
      white: UNKNOWN_PLAYER,
      black: UNKNOWN_PLAYER,
      start: setup.start,
      startClock: null,
      plies: [],
      warning: setup.warning,
    },
  };
}

function parsePgnGame(text: string): ParseGameResult {
  const pgn = readPgn(text);
  const { tags } = pgn;
  const setup = startPosition(tags.FEN ?? START_FEN);
  if ('error' in setup) return { ok: false, error: `The FEN tag cannot be used. ${setup.error}` };

  const { start } = setup;
  const line = start.status === 'illegal'
    ? { plies: [], warning: setup.warning }
    : playMoves(start.fen, pgn.moves);
  const clocks = addClocks(line.plies, pgn.moves, tags.TimeControl);
  return {
    ok: true,
    game: {
      kind: 'pgn',
      tags,
      white: { name: tags.White ?? null, elo: tags.WhiteElo ?? null },
      black: { name: tags.Black ?? null, elo: tags.BlackElo ?? null },
      start,
      startClock: clocks.startClock,
      plies: clocks.plies,
      warning: line.warning ?? pgn.warning,
    },
  };
}

function playMoves(startFen: string, moves: readonly PgnMove[]): { plies: Ply[]; warning: string | null } {
  const chess = new Chess(startFen);
  const plies: Ply[] = [];
  for (const { text } of moves) {
    const moveNumber = chess.moveNumber();
    const san = readSan(text);
    const move = san && playSan(chess, san.san, san.hasPromotion);
    if (!move) {
      const side = chess.turn() === 'w' ? 'White' : 'Black';
      const token = text.length > MAX_QUOTED_TOKEN ? `${text.slice(0, MAX_QUOTED_TOKEN)}…` : text;
      return {
        plies: settleLastStatus(plies, chess),
        warning: `Stopped reading at "${token}" (move ${moveNumber}, ${side}): not a legal move.`,
      };
    }
    plies.push(createPly(move, plies.length, moveNumber, statusAfter(chess, move.san, false)));
  }
  return { plies: settleLastStatus(plies, chess), warning: null };
}

/** Only the last position can be stalemate, so that costly check is made once. */
function settleLastStatus(plies: Ply[], chess: Chess): Ply[] {
  const last = plies[plies.length - 1];
  if (last) plies[plies.length - 1] = { ...last, status: statusAfter(chess, last.san, true) };
  return plies;
}

/** Rewrites common notations to what chess.js reads; null when the token is not a move at all. */
function readSan(text: string): { san: string; hasPromotion: boolean } | null {
  const token = text.replace(/[‐‑–—−]/g, '-').replace(SUFFIX, '');
  const castling = CASTLING.exec(token);
  if (castling) return { san: castling[1] ? 'O-O-O' : 'O-O', hasPromotion: false };

  // Long notation such as e2-e4 is understood without its hyphen.
  const pieceMove = PIECE_MOVE.exec(token.replace(/^([KQRBNP]?[a-h][1-8])-/, '$1'));
  if (!pieceMove) return null;
  const [, move, promotion] = pieceMove;
  return promotion
    ? { san: `${move}=${promotion.toUpperCase()}`, hasPromotion: true }
    : { san: move, hasPromotion: false };
}

function addClocks(
  plies: readonly Ply[], moves: readonly PgnMove[], timeControl: string | undefined,
): { startClock: ClockPair | null; plies: readonly Ply[] } {
  if (!plies.some((ply) => moves[ply.index].clock !== null)) return { startClock: null, plies };
  const seconds = initialClock(timeControl);
  const startClock: ClockPair = { white: seconds, black: seconds };
  let clock = startClock;
  return {
    startClock,
    plies: plies.map((ply) => {
      const remaining = moves[ply.index].clock;
      if (remaining !== null) {
        clock = ply.color === 'w' ? { ...clock, white: remaining } : { ...clock, black: remaining };
      }
      return { ...ply, clock };
    }),
  };
}

function plyAt(game: GameModel, ply: number): Ply | null {
  const index = Math.min(Math.trunc(ply), game.plies.length - 1);
  return index > START_PLY ? game.plies[index] : null;
}

export function positionAt(game: GameModel, ply: number): PositionNode {
  return plyAt(game, ply) ?? game.start;
}

export function clockAt(game: GameModel, ply: number): ClockPair | null {
  const node = plyAt(game, ply);
  return node ? node.clock : game.startClock;
}
