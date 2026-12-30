import { Chess } from 'chess.js';
import type { Move, Square } from 'chess.js';
import type {
  BoardMatrix, Color, Coords, LegalTarget, Ply, PositionNode, PositionStatus, PromotionRole,
} from '../types';
import { algebraicToCoords, coordsToAlgebraic, isOnBoard, sameSquare } from '../squares';
import { boardFromFen } from './fen';

/** The most recently used position, so that selecting pieces does not reload chess.js each time. */
interface LoadedPosition {
  readonly fen: string;
  readonly chess: Chess;
  readonly targets: Map<string, readonly LegalTarget[]>;
}

let loaded: LoadedPosition | null = null;

function load(fen: string): LoadedPosition {
  if (loaded?.fen !== fen) loaded = { fen, chess: new Chess(fen), targets: new Map() };
  return loaded;
}

const NO_TARGETS: readonly LegalTarget[] = [];

function isPlayable(position: PositionNode): boolean {
  return position.status === 'active' || position.status === 'check';
}

function toCoords(square: Square): Coords {
  const coords = algebraicToCoords(square);
  if (!coords) throw new Error(`Unexpected square ${square}`);
  return coords;
}

function toTarget(move: Move): LegalTarget {
  const to = toCoords(move.to);
  let castlingRook: Coords | null = null;
  if (move.isKingsideCastle()) castlingRook = [to[0], 7];
  else if (move.isQueensideCastle()) castlingRook = [to[0], 0];
  return { to, isCapture: move.captured !== undefined, isPromotion: move.promotion !== undefined, castlingRook };
}

export function legalTargets(position: PositionNode, from: Coords): readonly LegalTarget[] {
  if (!isPlayable(position) || !isOnBoard(from[0], from[1])) return NO_TARGETS;
  const { chess, targets } = load(position.fen);
  const square = coordsToAlgebraic(from);
  let result = targets.get(square);
  if (!result) {
    // chess.js lists a promotion once per piece.
    const byDestination = new Map<Square, LegalTarget>();
    for (const move of chess.moves({ square: square as Square, verbose: true })) {
      if (!byDestination.has(move.to)) byDestination.set(move.to, toTarget(move));
    }
    result = [...byDestination.values()];
    targets.set(square, result);
  }
  return result;
}

export function playMove(
  position: PositionNode, from: Coords, to: Coords, index: number, promotion: PromotionRole = 'q',
): Ply | null {
  const target = legalTargets(position, from)
    .find((option) => sameSquare(option.to, to) || (option.castlingRook && sameSquare(option.castlingRook, to)));
  if (!target) return null;

  const { chess } = load(position.fen);
  const moveNumber = chess.moveNumber();
  const move = chess.move({ from: coordsToAlgebraic(from), to: coordsToAlgebraic(target.to), promotion });
  const played: PlayedMove = {
    fen: move.after,
    san: move.san,
    color: move.color,
    lastMove: { from, to: target.to },
    promotion: target.isPromotion ? promotion : null,
  };
  const ply = createPly(played, index, moveNumber, statusAfter(chess, move.san, true));
  // The instance now holds the new position, which is the one the user will play from next.
  loaded = { fen: ply.fen, chess, targets: new Map() };
  return ply;
}

type PlayedMove = Pick<Ply, 'fen' | 'san' | 'color' | 'lastMove' | 'promotion'>;

export function createPly(move: PlayedMove, index: number, moveNumber: number, status: PositionStatus): Ply {
  return {
    fen: move.fen,
    board: boardFromFen(move.fen),
    turn: move.color === 'w' ? 'b' : 'w',
    status,
    lastMove: move.lastMove,
    index,
    san: move.san,
    color: move.color,
    moveNumber,
    promotion: move.promotion,
    clock: null,
  };
}

/** chess.js's own move record; squares are 0x88 indices (row * 16 + column). */
interface InternalMove {
  readonly from: number;
  readonly to: number;
  readonly piece: string;
  readonly promotion?: PromotionRole;
}

interface ChessInternals {
  _moveFromSan(san: string): InternalMove | null;
  _moves(options: { piece: string }): InternalMove[];
  _moveToSan(move: InternalMove, moves: InternalMove[]): string;
  _makeMove(move: InternalMove): void;
}

/**
 * Plays a SAN move on `chess`, or returns null and leaves it unchanged when the move is not legal.
 *
 * Same steps as the public chess.move(), without its generation of every legal move in the
 * position, which more than doubles the time needed to read a game. These methods are private to
 * chess.js, so re-run the tests, which compare the outcome with chess.move(), when updating it.
 */
export function playSan(chess: Chess, san: string, hasPromotion: boolean): PlayedMove | null {
  const internals = chess as unknown as ChessInternals;
  const move = internals._moveFromSan(san);
  // Given "e7e8" chess.js picks an arbitrary promotion piece instead of rejecting the move.
  if (!move || (move.promotion && !hasPromotion)) return null;
  const color = chess.turn();
  const normalised = internals._moveToSan(move, internals._moves({ piece: move.piece }));
  internals._makeMove(move);
  return {
    fen: chess.fen(),
    san: normalised,
    color,
    lastMove: { from: [move.from >> 4, move.from & 7], to: [move.to >> 4, move.to & 7] },
    promotion: move.promotion ?? null,
  };
}

/**
 * Status after a move, using the check suffix chess.js put on the SAN. Looking for stalemate
 * generates all moves, so skip it (`mayBeStalemate` false) when a legal move is known to follow.
 */
export function statusAfter(chess: Chess, san: string, mayBeStalemate: boolean): PositionStatus {
  if (san.endsWith('#')) return 'checkmate';
  const isCheck = san.endsWith('+');
  if (mayBeStalemate && !isCheck && chess.isStalemate()) return 'stalemate';
  if (chess.isInsufficientMaterial() || chess.isDrawByFiftyMoves()) return 'draw';
  return isCheck ? 'check' : 'active';
}

/** Status of a position that was set up rather than reached by a move. */
export function statusOfSetup(fen: string, board: BoardMatrix, turn: Color): PositionStatus {
  const chess = new Chess(fen);
  const waitingKing = turn === 'w' ? 'k' : 'K';
  const row = board.findIndex((rank) => rank.includes(waitingKing));
  const kingSquare = coordsToAlgebraic([row, board[row].indexOf(waitingKing)]) as Square;
  if (chess.isAttacked(kingSquare, turn)) return 'illegal';
  if (chess.isCheckmate()) return 'checkmate';
  return statusAfter(chess, chess.isCheck() ? '+' : '', true);
}
